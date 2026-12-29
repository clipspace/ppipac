//! SMS gateway: device tokens, outgoing command queue, inbound ingestion.
//!
//! There is no bridge account for SMS. The signed-in user pairs an Android
//! phone as the account's gateway; the server queues outgoing texts in the
//! per-user database, the phone claims and sends them through Android's SMS
//! API, and inbound texts are uploaded back in batches. The phone authenticates
//! with a device token that lives hashed in the global database, so the
//! heartbeat keeps working while the vault is locked.

use std::collections::{HashMap, HashSet};

use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{
    now_ms, Chat, ChatKind, DeliveryStatus, Direction, Message, MessageKind, NewChat, NewMessage,
    NewSmsCommand, SmsCommand, SmsCommandStatus, Source, User,
};
use crate::state::AppState;
use crate::storage::UserStorage;

/// How long a queued command may wait for the phone before the message fails.
pub const SMS_COMMAND_TTL_MS: i64 = 10 * 60 * 1000;
/// How long a claim lease lasts before another poll may reclaim the command.
/// Generous on purpose: once the phone may have handed the SMS to the radio,
/// reclaiming it would send it twice, so a dead claimant blocks it for minutes
/// rather than seconds. Reclaim also requires that no provider id was acked.
pub const SMS_CLAIM_LEASE_MS: i64 = 5 * 60 * 1000;
/// Imported outgoing history reconciles against ppipac sends inside this window.
pub const SMS_RECONCILE_WINDOW_MS: i64 = 15 * 60 * 1000;
/// Plain SMS is concatenated by Android; keep a sane upper bound.
pub const SMS_MAX_CHARS: usize = 1600;
/// Native history import posts batches of 200; allow a little headroom.
pub const SMS_INBOUND_BATCH_MAX: usize = 500;
/// A concatenated SMS is small; this only stops a gateway from storing a
/// multi-megabyte blob per row.
pub const SMS_INBOUND_BODY_MAX: usize = 20_000;
/// Total character budget for one inbound batch (provider ids, bodies,
/// addresses). Sits under the router's 2 MiB body limit so the check is
/// actually reachable.
pub const SMS_INBOUND_PAYLOAD_MAX: usize = 1024 * 1024;

const SMS_DEVICE_TOKEN_PREFIX: &str = "pp_sms_";

/* ------------------------------------------------------------------------- */
/* Device rate limiting                                                      */
/* ------------------------------------------------------------------------- */

struct RateBucket {
    tokens: f64,
    updated: std::time::Instant,
}

/// In-memory token buckets for the device-token routes, keyed by device and
/// route group. A paired phone is the only caller, so this is a cheap guard
/// against a runaway receiver loop, not a security boundary.
static SMS_RATE_BUCKETS: std::sync::OnceLock<std::sync::Mutex<HashMap<String, RateBucket>>> =
    std::sync::OnceLock::new();

/// Refill `capacity` tokens over a minute; returns 429 when the bucket is dry.
pub fn check_device_rate_limit(
    key: &str,
    capacity: f64,
    refill_per_second: f64,
) -> Result<(), AppError> {
    let buckets = SMS_RATE_BUCKETS.get_or_init(|| std::sync::Mutex::new(HashMap::new()));
    let now = std::time::Instant::now();
    let mut buckets = buckets.lock().unwrap_or_else(|error| error.into_inner());
    if buckets.len() > 4096 {
        buckets.retain(|_, bucket| now.duration_since(bucket.updated).as_secs() < 600);
    }
    let bucket = buckets.entry(key.to_owned()).or_insert(RateBucket {
        tokens: capacity,
        updated: now,
    });
    let elapsed = now.duration_since(bucket.updated).as_secs_f64();
    bucket.tokens = (bucket.tokens + elapsed * refill_per_second).min(capacity);
    bucket.updated = now;
    if bucket.tokens < 1.0 {
        return Err(AppError::too_many_requests(
            "too many SMS gateway requests; retry shortly",
        ));
    }
    bucket.tokens -= 1.0;
    Ok(())
}

/* ------------------------------------------------------------------------- */
/* Phone normalization                                                       */
/* ------------------------------------------------------------------------- */

/// Canonical E.164-ish spelling for an SMS address. Phone numbers lose spaces,
/// dashes and parentheses; `00` and an explicit `+` international prefix are
/// kept as `+`. A bare national number is never given a made-up country code
/// (leading digits are not a country code); it stays digits-only until the
/// caller has a network country. Alphanumeric sender ids stay as trimmed
/// uppercase text so a shortcode/name never gets mangled.
#[must_use]
pub fn normalize_sms_address(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let phone_only = trimmed.chars().all(|character| {
        character.is_ascii_digit() || matches!(character, '+' | ' ' | '-' | '(' | ')' | '.')
    });
    if phone_only {
        let digits: String = trimmed.chars().filter(char::is_ascii_digit).collect();
        if digits.is_empty() || digits.len() > 15 {
            return None;
        }
        let international = trimmed.starts_with('+') || trimmed.starts_with("00");
        let digits = if trimmed.starts_with("00") {
            digits.strip_prefix("00").unwrap_or(&digits).to_owned()
        } else {
            digits
        };
        if digits.is_empty() || digits.len() > 15 {
            return None;
        }
        if international {
            if digits.starts_with('0') {
                // A malformed international prefix: keep the digits, no `+`.
                return Some(digits);
            }
            return Some(format!("+{digits}"));
        }
        return Some(digits);
    }
    if trimmed.len() <= 64
        && trimmed.chars().all(|character| {
            character.is_ascii_alphanumeric() || matches!(character, ' ' | '-' | '_' | '.')
        })
    {
        return Some(trimmed.to_ascii_uppercase());
    }
    None
}

/// Alphanumeric sender ids (shortcodes, brand names) cannot receive a reply.
#[must_use]
pub fn sms_address_is_replyable(raw: &str) -> bool {
    normalize_sms_address(raw).is_some_and(|address| {
        !address
            .chars()
            .any(|character| character.is_ascii_alphabetic())
    })
}

/// Strict E.164 validation for opening an SMS chat: `+` followed by 7-15
/// digits, starting with a non-zero country code digit. Formatting is
/// accepted on input and stripped into the canonical form.
pub fn validate_sms_e164(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if !(trimmed.starts_with('+') || trimmed.starts_with("00")) {
        return Err(AppError::bad_request(
            "phone must be an E.164 number like +420777123456",
        ));
    }
    let normalized = normalize_sms_address(raw)
        .ok_or_else(|| AppError::bad_request("phone must be an E.164 number"))?;
    let Some(digits) = normalized.strip_prefix('+') else {
        return Err(AppError::bad_request(
            "phone must be an E.164 number like +420777123456",
        ));
    };
    if !(7..=15).contains(&digits.len())
        || !digits.bytes().all(|byte| byte.is_ascii_digit())
        || digits.starts_with('0')
    {
        return Err(AppError::bad_request(
            "phone must be an E.164 number like +420777123456",
        ));
    }
    Ok(normalized)
}

/* ------------------------------------------------------------------------- */
/* Device registration and auth                                              */
/* ------------------------------------------------------------------------- */

fn create_device_token() -> (String, [u8; 32]) {
    let mut bytes = [0_u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let token = format!(
        "{SMS_DEVICE_TOKEN_PREFIX}{}",
        crate::crypto::b64url_encode_nopad(&bytes)
    );
    let hash = crate::crypto::sha256(token.as_bytes());
    (token, hash)
}

pub fn validate_device_id(raw: &str) -> Result<String, AppError> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.chars().count() > 128
        || trimmed
            .chars()
            .any(|character| character.is_control() || character.is_whitespace())
    {
        return Err(AppError::bad_request(
            "device_id must be 1-128 characters with no whitespace",
        ));
    }
    Ok(trimmed.to_owned())
}

fn validate_label(label: Option<&str>) -> Result<Option<String>, AppError> {
    let Some(label) = label.map(str::trim).filter(|value| !value.is_empty()) else {
        return Ok(None);
    };
    if label.chars().count() > 100 {
        return Err(AppError::bad_request(
            "label must be at most 100 characters",
        ));
    }
    Ok(Some(label.to_owned()))
}

/// Register or rotate the account's SMS phone. Returns the plaintext device
/// token once; only its SHA-256 hash is persisted.
pub async fn register_device(
    state: &AppState,
    user: &User,
    storage: &UserStorage,
    device_id: &str,
    label: Option<&str>,
) -> Result<(String, String), AppError> {
    let device_id = validate_device_id(device_id)?;
    let label = validate_label(label)?;
    let (token, hash) = create_device_token();
    state
        .db
        .register_sms_device_token(user.id, &device_id, &hash, label.as_deref())
        .await?;
    if let Err(error) = storage
        .upsert_sms_device(&device_id, &hash, label.as_deref())
        .await
    {
        let _ = state.db.revoke_sms_device_tokens(user.id, &device_id).await;
        return Err(error);
    }
    Ok((token, device_id))
}

pub async fn revoke_device(
    state: &AppState,
    user: &User,
    storage: &UserStorage,
    device_id: &str,
) -> Result<(), AppError> {
    let device_id = validate_device_id(device_id)?;
    storage.revoke_sms_device(&device_id).await?;
    state
        .db
        .revoke_sms_device_tokens(user.id, &device_id)
        .await?;
    Ok(())
}

/* ------------------------------------------------------------------------- */
/* Outgoing commands                                                         */
/* ------------------------------------------------------------------------- */

/// Wake the user's phones with a silent high-priority data message. The native
/// notification service sees `type=sms.command` and drains the command queue
/// without posting a banner.
async fn deliver_command_push(state: &AppState, user_id: Uuid, command_id: Uuid) {
    let Some(fcm) = state.fcm.as_ref() else {
        return;
    };
    let tokens = match state.db.list_push_tokens(user_id).await {
        Ok(tokens) => tokens,
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                "could not read push tokens for SMS command"
            );
            return;
        }
    };
    if tokens.is_empty() {
        return;
    }
    let fcm = std::sync::Arc::clone(fcm);
    let db = state.db.clone();
    let command_id = command_id.to_string();
    tokio::spawn(async move {
        let mut dead = Vec::new();
        for token in tokens {
            match fcm.send_sms_command(&token, &command_id).await {
                Ok(()) => {}
                Err(crate::push::PushError::InvalidToken) => dead.push(token),
                Err(error) => tracing::debug!(%error, "SMS command push failed"),
            }
        }
        if !dead.is_empty() {
            if let Err(error) = db.prune_push_tokens(user_id, &dead).await {
                tracing::debug!(code = error.code(), "could not prune dead push tokens");
            }
        }
    });
}

/// Queue one outgoing SMS for the active phone, broadcast the WebSocket hint,
/// and wake the phone over FCM. Returns an error when no phone is paired; the
/// caller turns that into a Failed message with `sms_error` metadata.
pub async fn queue_outgoing_command(
    state: &AppState,
    storage: &UserStorage,
    user: &User,
    chat: &Chat,
    message: &Message,
) -> Result<SmsCommand, AppError> {
    let phone = chat
        .remote_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| AppError::bad_request("SMS chat has no phone number"))?;
    if message.kind != MessageKind::Text || message.media.is_some() {
        return Err(AppError::unsupported_capability(
            "SMS only supports plain text",
        ));
    }
    let body = message.text.clone().unwrap_or_default();
    if body.trim().is_empty() {
        return Err(AppError::bad_request("a message needs text"));
    }
    if body.chars().count() > SMS_MAX_CHARS {
        return Err(AppError::bad_request(format!(
            "SMS messages are limited to {SMS_MAX_CHARS} characters"
        )));
    }
    if !sms_address_is_replyable(phone) {
        return Err(AppError::bad_request(
            "this SMS sender cannot receive replies",
        ));
    }
    let active = storage.active_sms_device().await?.ok_or_else(|| {
        AppError::conflict_code(
            "sms_not_configured",
            "no SMS phone is connected; pair a phone in SMS setup",
        )
    })?;
    let now = now_ms();
    // A claimed command may already be in the radio. Retrying now would send
    // the same text twice; wait for its ack or lease expiry.
    if storage
        .active_sms_command_for_message(message.id, now)
        .await?
        .is_some()
    {
        return Err(AppError::conflict_code(
            "sms_send_in_progress",
            "the SMS phone is still sending this message",
        ));
    }
    storage
        .supersede_sms_commands_for_message(message.id, "replaced_by_retry", now)
        .await?;
    let command = storage
        .create_sms_command(NewSmsCommand {
            id: Uuid::new_v4(),
            device_id: active.device_id.clone(),
            chat_id: chat.id,
            message_id: message.id,
            client_id: message.client_id.clone(),
            to: phone.to_owned(),
            body,
            subscription_id: None,
        })
        .await?;
    state.ws.broadcast(
        user.id,
        json!({
            "type": "sms.command",
            "data": {
                "command_id": command.id,
                "chat_id": chat.id,
                "message_id": message.id,
                "device_id": command.device_id,
            }
        }),
    );
    deliver_command_push(state, user.id, command.id).await;
    Ok(command)
}

async fn set_message_sms_error(
    storage: &UserStorage,
    message: &Message,
    error: Option<&str>,
) -> Result<Message, AppError> {
    let mut metadata = message
        .raw_metadata
        .clone()
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}));
    if let Some(map) = metadata.as_object_mut() {
        match error {
            Some(error) => {
                map.insert("sms_error".to_owned(), Value::String(error.to_owned()));
            }
            None => {
                map.remove("sms_error");
            }
        }
    }
    storage.set_raw_metadata(message.id, &metadata).await?;
    storage
        .get_message(message.id)
        .await?
        .ok_or_else(|| AppError::internal("SMS message disappeared"))
}

/// Mark an outgoing SMS Failed with a human-readable `sms_error` in metadata.
pub async fn fail_message(
    storage: &UserStorage,
    message: &Message,
    error: &str,
) -> Result<Message, AppError> {
    storage
        .promote_status(message.id, DeliveryStatus::Failed)
        .await?;
    let current = storage
        .get_message(message.id)
        .await?
        .unwrap_or_else(|| message.clone());
    set_message_sms_error(storage, &current, Some(error)).await
}

/// Apply a device ack to the command and its optimistic message. Returns `None`
/// when the command does not exist or belongs to another device (the handler
/// answers 404). Replayed acks are idempotent and only upgrade forward.
#[allow(clippy::too_many_arguments)]
pub async fn handle_ack(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    command_id: Uuid,
    device_id: &str,
    outcome: &str,
    error: Option<String>,
    provider_id: Option<String>,
) -> Result<Option<SmsCommand>, AppError> {
    let command_status = match outcome.trim() {
        "sent" => SmsCommandStatus::Sent,
        "delivered" => SmsCommandStatus::Delivered,
        "failed" => SmsCommandStatus::Failed,
        _ => {
            return Err(AppError::bad_request(
                "outcome must be sent, delivered, or failed",
            ));
        }
    };
    let error = error
        .map(|value| value.trim().chars().take(500).collect::<String>())
        .filter(|value| !value.is_empty());
    let provider_id = provider_id
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty() && value.chars().count() <= 256);
    let Some(existing) = storage.get_sms_command(command_id).await? else {
        return Ok(None);
    };
    if existing.device_id != device_id {
        return Ok(None);
    }
    let now = now_ms();
    storage
        .promote_sms_command_status(
            command_id,
            device_id,
            command_status,
            error.as_deref(),
            provider_id.as_deref(),
            now,
        )
        .await?;
    let command = storage
        .get_sms_command(command_id)
        .await?
        .unwrap_or(existing);

    if let Some(message) = storage.get_message(command.message_id).await? {
        // Use the stored command status, not the ack's: a late `failed` after
        // `sent`/`delivered` was ignored above and must not downgrade the
        // message either.
        let effective_status = command.status;
        let delivery_status = match effective_status {
            SmsCommandStatus::Sent => DeliveryStatus::Sent,
            SmsCommandStatus::Delivered => DeliveryStatus::Delivered,
            SmsCommandStatus::Failed => DeliveryStatus::Failed,
            _ => DeliveryStatus::Sent,
        };
        let late_failure = effective_status == SmsCommandStatus::Failed
            && matches!(
                message.status,
                DeliveryStatus::Sent | DeliveryStatus::Delivered | DeliveryStatus::Read
            );
        if !late_failure && storage.promote_status(message.id, delivery_status).await? {
            let updated = if effective_status == SmsCommandStatus::Failed {
                let text = error.as_deref().unwrap_or("send_failed");
                let current = storage.get_message(message.id).await?.unwrap_or(message);
                set_message_sms_error(storage, &current, Some(text)).await?
            } else if message
                .raw_metadata
                .as_ref()
                .and_then(|metadata| metadata.get("sms_error"))
                .is_some()
            {
                let current = storage.get_message(message.id).await?.unwrap_or(message);
                set_message_sms_error(storage, &current, None).await?
            } else {
                storage.get_message(message.id).await?.unwrap_or(message)
            };
            crate::api::broadcast_message_event(state, user_id, "message.updated", &updated);
        }
    }
    Ok(Some(command))
}

/// Expire pending/claimed commands older than the TTL and fail their still
/// pending messages so the user can retry. Safe to run repeatedly.
pub async fn expire_stale_for_storage(
    state: &AppState,
    storage: &UserStorage,
    user_id: Uuid,
    now_ms: i64,
) -> Result<usize, AppError> {
    let cutoff = now_ms.saturating_sub(SMS_COMMAND_TTL_MS);
    let expired = storage.expire_stale_sms_commands(cutoff, now_ms).await?;
    let mut failed = 0;
    for command in expired {
        let Some(message) = storage.get_message(command.message_id).await? else {
            continue;
        };
        if message.status != DeliveryStatus::Pending {
            continue;
        }
        let updated = fail_message(storage, &message, "SMS phone did not respond").await?;
        crate::api::broadcast_message_event(state, user_id, "message.updated", &updated);
        failed += 1;
    }
    Ok(failed)
}

/* ------------------------------------------------------------------------- */
/* Inbound ingestion                                                         */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Deserialize)]
pub struct SmsInboundMessage {
    #[serde(default)]
    pub provider_id: String,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub body: String,
    #[serde(default)]
    pub date_ms: Option<i64>,
    #[serde(default)]
    pub direction: String,
    #[serde(default)]
    pub status: Option<String>,
    /// History import, not live traffic: store quietly (no unread, no push,
    /// no per-message `message.new`). Kept per row so a queued import row that
    /// uploads later is still treated as history.
    #[serde(default, rename = "import")]
    pub is_import: bool,
}

#[derive(Debug, Deserialize)]
pub struct SmsInboundBatch {
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub messages: Vec<SmsInboundMessage>,
    /// Batch-level shorthand for a pure history import.
    #[serde(default, rename = "import")]
    pub is_import: bool,
}

#[derive(Debug, Default, Serialize)]
pub struct SmsInboundOutcome {
    pub received: usize,
    pub inserted: usize,
    pub reconciled: usize,
    pub duplicates: usize,
    pub skipped: usize,
}

fn imported_status(raw: Option<&str>) -> Option<DeliveryStatus> {
    match raw?.trim().to_ascii_lowercase().as_str() {
        "sent" => Some(DeliveryStatus::Sent),
        "delivered" => Some(DeliveryStatus::Delivered),
        "failed" => Some(DeliveryStatus::Failed),
        "read" => Some(DeliveryStatus::Read),
        _ => None,
    }
}

async fn ensure_sms_chat(storage: &UserStorage, phone: &str) -> Result<Chat, AppError> {
    let contact_name = storage.sms_contact_name(phone).await?;
    if let Some(chat) = storage
        .find_direct_chat_by_remote_id_scoped(phone, Source::Sms, None)
        .await?
    {
        if let Some(name) = contact_name
            .as_deref()
            .filter(|name| chat.title.trim() == phone && name.trim() != phone)
        {
            return storage
                .update_chat_meta(
                    chat.id,
                    Some(name),
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                )
                .await;
        }
        return Ok(chat);
    }
    let title = contact_name.unwrap_or_else(|| phone.to_owned());
    storage
        .upsert_chat(NewChat {
            id: None,
            remote_id: Some(phone.to_owned()),
            title,
            kind: ChatKind::Direct,
            avatar_url: None,
            source: Source::Sms,
            account_id: None,
        })
        .await
}

/// Ingest one batch of inbound/imported SMS rows. Idempotent by provider id;
/// imported outgoing rows first try to reconcile with the ppipac-sent message
/// already stored for the same chat, body, and rough timestamp.
pub async fn process_inbound(
    state: &AppState,
    storage: &UserStorage,
    user: &User,
    batch: SmsInboundBatch,
) -> Result<SmsInboundOutcome, AppError> {
    if batch.messages.len() > SMS_INBOUND_BATCH_MAX {
        return Err(AppError::bad_request(format!(
            "at most {SMS_INBOUND_BATCH_MAX} SMS messages per request"
        )));
    }
    let payload_chars: usize = batch
        .messages
        .iter()
        .map(|item| {
            item.provider_id.chars().count()
                + item.address.chars().count()
                + item.body.chars().count()
        })
        .sum();
    if payload_chars > SMS_INBOUND_PAYLOAD_MAX {
        return Err(AppError::payload_too_large(format!(
            "SMS batch is larger than {SMS_INBOUND_PAYLOAD_MAX} characters"
        )));
    }
    let mut outcome = SmsInboundOutcome {
        received: batch.messages.len(),
        ..SmsInboundOutcome::default()
    };
    let mut chats: HashMap<String, Chat> = HashMap::new();
    let mut dirty_chats: HashSet<Uuid> = HashSet::new();
    let mut imported_any = false;
    for item in batch.messages {
        // History import is not live traffic. The flag may arrive on the batch
        // or on a single row (queued import rows upload later, mixed with live
        // ones), so honour both.
        let is_import = batch.is_import || item.is_import;
        let provider_id = item.provider_id.trim().to_owned();
        if provider_id.is_empty() || provider_id.chars().count() > 256 {
            outcome.skipped += 1;
            continue;
        }
        let Some(phone) = normalize_sms_address(&item.address) else {
            outcome.skipped += 1;
            continue;
        };
        let direction = match item.direction.trim().to_ascii_lowercase().as_str() {
            "in" | "incoming" => Direction::Incoming,
            "out" | "outgoing" => Direction::Outgoing,
            _ => {
                outcome.skipped += 1;
                continue;
            }
        };
        let timestamp_ms = item
            .date_ms
            .filter(|value| *value > 0)
            .unwrap_or_else(now_ms);
        let Some(timestamp) = chrono::DateTime::from_timestamp_millis(timestamp_ms) else {
            outcome.skipped += 1;
            continue;
        };
        let chat = if let Some(chat) = chats.get(&phone) {
            chat.clone()
        } else {
            let chat = ensure_sms_chat(storage, &phone).await?;
            chats.insert(phone.clone(), chat.clone());
            chat
        };
        if storage
            .find_message_by_remote_id(chat.id, &provider_id)
            .await?
            .is_some()
        {
            outcome.duplicates += 1;
            continue;
        }
        if item.body.chars().count() > SMS_INBOUND_BODY_MAX {
            outcome.skipped += 1;
            continue;
        }
        // The live receiver ids a message by its content hash; history import
        // ids it by the provider row. An imported inbound row that matches a
        // stored live one (same chat, body and exact timestamp) is the same
        // message: tag it with the import id instead of duplicating it.
        if direction == Direction::Incoming && is_import {
            if let Some(existing) = storage
                .reconcile_sms_incoming(chat.id, &item.body, timestamp_ms)
                .await?
            {
                if storage.get_remote_id(existing.id).await?.is_none() {
                    storage.set_remote_id(existing.id, &provider_id).await?;
                }
                dirty_chats.insert(chat.id);
                outcome.duplicates += 1;
                continue;
            }
        }
        let body = item.body;
        if direction == Direction::Outgoing {
            let status = imported_status(item.status.as_deref()).unwrap_or(DeliveryStatus::Sent);
            if let Some(existing) = storage
                .reconcile_sms_outgoing(chat.id, &body, timestamp_ms, SMS_RECONCILE_WINDOW_MS)
                .await?
            {
                let mut changed = false;
                if storage.get_remote_id(existing.id).await?.is_none() {
                    storage.set_remote_id(existing.id, &provider_id).await?;
                    changed = true;
                }
                if storage.promote_status(existing.id, status).await? {
                    changed = true;
                }
                if changed {
                    if let Some(updated) = storage.get_message(existing.id).await? {
                        crate::api::index_message(state, user.id, storage, &updated).await;
                        crate::api::broadcast_message_event(
                            state,
                            user.id,
                            "message.updated",
                            &updated,
                        );
                    }
                }
                dirty_chats.insert(chat.id);
                outcome.reconciled += 1;
                continue;
            }
            let (message, inserted) = storage
                .claim_message(NewMessage {
                    client_id: None,
                    id: None,
                    chat_id: chat.id,
                    remote_id: Some(provider_id),
                    sender_id: Some(user.id.to_string()),
                    sender_name: Some(user.shown_name().to_owned()),
                    sender_avatar: None,
                    direction,
                    kind: MessageKind::Text,
                    text: Some(body),
                    media_id: None,
                    timestamp,
                    view_once: false,
                    reply_to: None,
                    status,
                    raw_metadata: None,
                    poll: None,
                    thread_id: None,
                    source: Source::Sms,
                    account_id: None,
                })
                .await?;
            if !inserted {
                outcome.duplicates += 1;
                continue;
            }
            crate::api::index_message(state, user.id, storage, &message).await;
            if is_import {
                imported_any = true;
            } else {
                crate::api::broadcast_message_event(state, user.id, "message.new", &message);
            }
            dirty_chats.insert(chat.id);
            outcome.inserted += 1;
        } else {
            let (message, inserted) = storage
                .claim_message(NewMessage {
                    client_id: None,
                    id: None,
                    chat_id: chat.id,
                    remote_id: Some(provider_id),
                    sender_id: Some(phone.clone()),
                    sender_name: Some(chat.title.clone()),
                    sender_avatar: None,
                    direction,
                    kind: MessageKind::Text,
                    text: Some(body),
                    media_id: None,
                    timestamp,
                    view_once: false,
                    reply_to: None,
                    status: DeliveryStatus::Delivered,
                    raw_metadata: None,
                    poll: None,
                    thread_id: None,
                    source: Source::Sms,
                    account_id: None,
                })
                .await?;
            if !inserted {
                outcome.duplicates += 1;
                continue;
            }
            crate::api::index_message(state, user.id, storage, &message).await;
            if is_import {
                // Imported history keeps the badge quiet and never pushes; a
                // coalesced sync hint below refreshes open clients instead.
                imported_any = true;
            } else {
                storage.increment_unread(chat.id).await?;
                crate::api::broadcast_message_event(state, user.id, "message.new", &message);
                crate::api::notify_incoming(state, user, chat.id, &message, &chat.title, None)
                    .await;
            }
            dirty_chats.insert(chat.id);
            outcome.inserted += 1;
        }
    }
    for chat_id in dirty_chats {
        if let Some(chat) = storage.get_chat(chat_id).await? {
            if let Err(error) =
                crate::api::broadcast_chat_update(state, storage, user.id, chat).await
            {
                tracing::debug!(
                    code = error.code(),
                    "could not broadcast an SMS chat update"
                );
            }
        }
    }
    if imported_any {
        // One delta-sync hint per imported batch instead of a message.new per
        // row: the same shape the bridge history import uses.
        state.ws.broadcast(
            user.id,
            json!({"type": "sync", "data": {"reason": "history"}}),
        );
    }
    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sms_addresses_normalize_to_e164_ish_forms() {
        assert_eq!(
            normalize_sms_address("+420 777 123 456").as_deref(),
            Some("+420777123456")
        );
        assert_eq!(
            normalize_sms_address("00420 777 123 456").as_deref(),
            Some("+420777123456")
        );
        // Leading digits are not a country code: no `+` is invented.
        assert_eq!(
            normalize_sms_address("420777123456").as_deref(),
            Some("420777123456")
        );
        assert_eq!(
            normalize_sms_address("(420) 777-123-456").as_deref(),
            Some("420777123456")
        );
        assert_eq!(normalize_sms_address("  "), None);
        assert_eq!(normalize_sms_address("+12345678901234567"), None);
        assert_eq!(normalize_sms_address("Google").as_deref(), Some("GOOGLE"));
        assert!(sms_address_is_replyable("+420777123456"));
        assert!(sms_address_is_replyable("420777123456"));
        assert!(!sms_address_is_replyable("Google"));
        assert!(!sms_address_is_replyable(""));
        assert_eq!(
            validate_sms_e164("+420 777 123 456").expect("valid"),
            "+420777123456"
        );
        assert!(validate_sms_e164("777123456").is_err());
        assert!(validate_sms_e164("+123").is_err());
        assert!(validate_sms_e164("Google").is_err());
        assert!(validate_sms_e164("+0123456789").is_err());
    }

    #[test]
    fn device_tokens_are_hashed_and_prefixed() {
        let (token, hash) = create_device_token();
        assert!(token.starts_with(SMS_DEVICE_TOKEN_PREFIX));
        assert_eq!(hash, crate::crypto::sha256(token.as_bytes()));
        let (second, second_hash) = create_device_token();
        assert_ne!(token, second);
        assert_ne!(hash, second_hash);
    }
}
