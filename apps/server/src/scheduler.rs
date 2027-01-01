//! In-process scheduler for send-later messages and reminders.
//!
//! The worker shares the application's database, storage manager, unlock
//! registry and WebSocket hub. It never refreshes a vault's idle timer: queue
//! rows are decrypted with [`crate::auth::UnlockRegistry::peek_key`] and a
//! locked vault parks the row in `blocked_locked` instead of losing it.
//!
//! Delivery is at-least-once. The local message uses the scheduled id, so a
//! crash between the local insert and the bridge call is recovered without a
//! duplicate local row; bridges have no idempotency key, so a retry after a
//! transport timeout can still duplicate remotely. The remote id is reused
//! when it is already known.

use std::collections::HashSet;
use std::time::Duration;

use serde_json::json;
use uuid::Uuid;

use crate::bridge::{AccountSendRequest, BridgeError, BridgeMedia, SendMessageRequest};
use crate::db::ScheduledClaim;
use crate::error::AppError;
use crate::models::{
    from_ms, now, now_ms, Chat, DeliveryStatus, Direction, MediaKind, Message, MessageKind,
    NewMessage, ScheduledMessage, ScheduledStatus, Source, StorageMode, User,
};
use crate::state::AppState;
use crate::storage::UserStorage;

/// Claims older than this are assumed to belong to a dead process.
pub const STALE_CLAIM_MS: i64 = 5 * 60 * 1000;
/// How long an outgoing message that never got a bridge id may wait before it
/// is shown as failed. Rows that did get a bridge id are settled as `sent`
/// after this window; delayed receipts still promote them later. Kept above
/// the 60 s media send timeout so an in-flight upload is not expired early.
const ACK_TIMEOUT_MS: i64 = 120 * 1000;
/// How long a row parked by a locked vault waits before being retried.
const LOCKED_RETRY_MS: i64 = 30 * 1000;
const CLAIM_BATCH: u32 = 32;
const REMINDER_BATCH: u32 = 64;
/// Attempts before a row with a persistent transient error is marked failed.
const MAX_SEND_ATTEMPTS: i64 = 5;

/// Start the background worker. Called once from `AppState::new`.
pub fn spawn(state: &AppState) {
    let worker = std::sync::Arc::new(state.detached());
    tokio::spawn(async move {
        if let Err(error) = recover_stale(&worker, now_ms()).await {
            tracing::debug!(error = %error, "could not recover stale scheduled messages");
        }
        let mut ticker = tokio::time::interval(Duration::from_secs(1));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = ticker.tick() => {}
                () = worker.scheduler_wake.notified() => {}
            }
            if let Err(error) = tick(&worker).await {
                tracing::debug!(error = %error, "scheduler tick failed");
            }
        }
    });
}

/// Move rows left in `sending` by a crashed process back to the queue.
pub async fn recover_stale(state: &AppState, now: i64) -> Result<u64, AppError> {
    state
        .db
        .recover_stale_sending(now.saturating_sub(STALE_CLAIM_MS))
        .await
}

/// One scheduler pass. Deterministic tests call this directly.
pub async fn tick(state: &AppState) -> Result<(), AppError> {
    // A vault unlock must release parked rows even when the unlock listener
    // has not updated them yet. peek_key never extends the idle window.
    for user_id in state.db.blocked_scheduled_users().await? {
        if state.unlocks.peek_key(user_id).is_some() {
            state.db.requeue_blocked_scheduled(user_id).await?;
        }
    }

    let now = now_ms();
    // A process that panicked mid-send leaves the row in `sending`; reclaim it
    // once its claim is old. Running this every tick also covers a crash that
    // happened less than the cutoff before the next restart.
    recover_stale(state, now).await?;

    // Accepted sends are already `sent`; legacy pending rows settle to sent
    // when they carry a bridge id and expire as unconfirmed when they do not.
    expire_unacked(state, now).await?;

    let claims = state.db.claim_due_scheduled(now, CLAIM_BATCH).await?;
    for claim in claims {
        let id = claim.id;
        let user_id = claim.user_id;
        let send_at = claim.send_at;
        if let Err(error) = process(state, claim).await {
            let code = error.code();
            tracing::debug!(code, "scheduled message attempt failed");
            match state
                .db
                .requeue_scheduled(id, code, MAX_SEND_ATTEMPTS)
                .await
            {
                Ok(status) if status == "failed" => {
                    broadcast_scheduled(
                        state,
                        user_id,
                        id,
                        ScheduledStatus::Failed,
                        send_at,
                        Some(code),
                    );
                }
                Ok(_) => {}
                Err(error) => {
                    tracing::warn!(%error, "could not requeue a failed scheduled message");
                }
            }
        }
    }

    let reminders = state.db.claim_due_reminders(now, REMINDER_BATCH).await?;
    for reminder in reminders {
        state.ws.broadcast(
            reminder.user_id,
            json!({
                "type": "reminder.due",
                "data": {
                    "id": reminder.id,
                    "message_id": reminder.message_id,
                    "chat_id": reminder.chat_id,
                    "due_at": reminder.due_at,
                }
            }),
        );
    }
    Ok(())
}

/// Fail outgoing messages whose receipt never arrived.
///
/// Opens each user's storage the same way [`process`] does and skips a locked
/// encrypted vault: there is nothing to read or write for it, and parking is
/// for queued sends only. Every changed row is broadcast: pending rows that
/// never got a bridge id become "Not sent" with `unconfirmed`; legacy pending
/// rows that did get one settle to "sent" instead of flipping failed. Rows
/// already marked `sent` are never touched.
async fn expire_unacked(state: &AppState, now: i64) -> Result<(), AppError> {
    let cutoff = now.saturating_sub(ACK_TIMEOUT_MS);
    for user in state.db.list_users().await? {
        let key = match user.storage_mode {
            StorageMode::Plain => None,
            StorageMode::Encrypted => match state.unlocks.peek_key(user.id) {
                Some(key) => Some(key),
                None => continue,
            },
        };
        let storage = match &key {
            Some(key) => state.storage.open(&user, Some(key.clone())).await?,
            None => state.storage.open_plain(&user).await?,
        };
        for id in storage.expire_pending_outgoing(cutoff).await? {
            if let Some(message) = storage.get_message(id).await? {
                crate::api::broadcast_message_event(state, user.id, "message.updated", &message);
            }
        }
        for id in storage.promote_dispatched_outgoing(cutoff).await? {
            if let Some(message) = storage.get_message(id).await? {
                crate::api::broadcast_message_event(state, user.id, "message.updated", &message);
            }
        }
        if let Err(error) =
            crate::sms::expire_stale_for_storage(state, &storage, user.id, now).await
        {
            tracing::debug!(code = error.code(), "could not expire stale SMS commands");
        }
        // Platform mute deadlines lapse without a bridge event; normalize them
        // and tell open clients immediately. A locked encrypted vault is
        // skipped here and catches up through bootstrap/sync after unlock.
        for chat in storage.expire_platform_mutes(now).await? {
            if let Err(error) =
                crate::api::broadcast_chat_update(state, &storage, user.id, chat).await
            {
                tracing::debug!(
                    code = error.code(),
                    "could not broadcast an expired platform mute"
                );
            }
        }
        // Pinned messages whose timer lapsed are cleared server-side so every
        // client drops the banner even without a bridge event.
        let mut expired_pin_chats = HashSet::new();
        for message in storage.expire_message_pins(now).await? {
            crate::api::broadcast_message_event(state, user.id, "message.updated", &message);
            expired_pin_chats.insert(message.chat_id);
        }
        for chat_id in expired_pin_chats {
            if let Some(chat) = storage.get_chat(chat_id).await? {
                if let Err(error) =
                    crate::api::broadcast_chat_update(state, &storage, user.id, chat).await
                {
                    tracing::debug!(
                        code = error.code(),
                        "could not broadcast an expired message pin"
                    );
                }
            }
        }
    }
    Ok(())
}

#[allow(clippy::too_many_lines)]
async fn process(state: &AppState, claim: ScheduledClaim) -> Result<(), AppError> {
    let Some(user) = state.db.find_user_by_id(claim.user_id).await? else {
        return fail(state, &claim, "user_not_found").await;
    };

    // peek_key enforces expiry and emits the lock event, but does not extend
    // the unlock window.
    let key = match user.storage_mode {
        StorageMode::Plain => None,
        StorageMode::Encrypted => match state.unlocks.peek_key(user.id) {
            Some(key) => Some(key),
            None => return park_locked(state, &claim).await,
        },
    };
    let storage = match &key {
        Some(key) => state.storage.open(&user, Some(key.clone())).await?,
        None => state.storage.open_plain(&user).await?,
    };

    let Some(chat) = storage.get_chat(claim.chat_id).await? else {
        return fail(state, &claim, "chat_not_found").await;
    };
    let (source, account, capabilities) =
        crate::api::chat_capabilities(state, user.id, &chat).await?;

    if source == Source::Sms {
        return fail(state, &claim, "unsupported_capability").await;
    }
    if claim.thread_id.is_some() && !capabilities.threads {
        return fail(state, &claim, "unsupported_capability").await;
    }
    if claim.media_ids.len() > 1 {
        return fail(state, &claim, "too_many_attachments").await;
    }

    let text = crate::db::Database::decrypt_claim_text(&user, key.as_ref(), &claim)?
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());

    let media = match claim.media_ids.first().copied() {
        Some(media_id) => match storage.get_media(media_id).await? {
            Some(media) => Some(media),
            None => return fail(state, &claim, "media_not_found").await,
        },
        None => None,
    };
    if text.is_none() && media.is_none() {
        return fail(state, &claim, "empty_message").await;
    }

    let kind = media
        .as_ref()
        .map_or(MessageKind::Text, |media| match media.kind {
            MediaKind::Image => MessageKind::Image,
            MediaKind::Video => MessageKind::Video,
            MediaKind::Audio if media.voice_note => MessageKind::Voice,
            MediaKind::Audio => MessageKind::Audio,
            MediaKind::Document => MessageKind::Document,
            MediaKind::Sticker => MessageKind::Sticker,
        });

    let split_caption = if crate::caption_split::should_split_caption(
        source,
        capabilities,
        &chat,
        media.is_some(),
        false,
        text.as_deref(),
    ) {
        text.clone()
    } else {
        None
    };
    let media_group_id = split_caption.as_ref().map(|_| Uuid::new_v4().to_string());
    let private_reply = match claim.private_reply_message_id {
        Some(private_reply_message_id) => {
            match crate::api::resolve_private_reply(
                state,
                &user,
                &storage,
                &chat,
                source,
                capabilities,
                account.as_ref(),
                private_reply_message_id,
            )
            .await
            {
                Ok(resolved) => Some(resolved),
                Err(error) => return fail(state, &claim, error.code()).await,
            }
        }
        None => None,
    };
    let mut raw_metadata = media_group_id
        .as_deref()
        .map(|group| crate::caption_split::media_split_metadata(group, None));
    if let Some(private_reply) = private_reply.as_ref() {
        private_reply.apply_to_metadata(&mut raw_metadata);
    }
    let reply_to = private_reply
        .as_ref()
        .map(|private| private.source_message_id)
        .or(claim.reply_to);

    // The local row uses the scheduled id. A duplicate-id conflict means a
    // previous attempt already inserted it, which is exactly the idempotency
    // we want.
    let inserted = storage
        .insert_message(NewMessage {
            client_id: None,
            id: Some(claim.id),
            chat_id: chat.id,
            remote_id: None,
            sender_id: Some(user.id.to_string()),
            sender_name: Some(user.shown_name().to_owned()),
            sender_avatar: None,
            direction: Direction::Outgoing,
            kind,
            text: if split_caption.is_some() {
                None
            } else {
                text.clone()
            },
            media_id: media.as_ref().map(|media| media.id),
            timestamp: now(),
            view_once: media.as_ref().is_some_and(|media| media.view_once),
            reply_to,
            status: DeliveryStatus::Pending,
            raw_metadata,
            poll: None,
            thread_id: claim.thread_id.clone(),
            source,
            account_id: chat.account_id,
        })
        .await;
    let message = match inserted {
        Ok(message) => message,
        Err(error) if error.code() == "conflict" => match storage.get_message(claim.id).await? {
            Some(message) => message,
            None => return fail(state, &claim, "storage_conflict").await,
        },
        Err(error) => {
            tracing::debug!(code = error.code(), "scheduled local insert failed");
            return fail(state, &claim, "storage_error").await;
        }
    };

    // Scheduled sends bypass the HTTP send handler, so index them here too.
    crate::api::index_message(state, user.id, &storage, &message).await;

    // The remote send already succeeded on an earlier attempt. Reusing the
    // remote id is the only safe retry; a split caption half may still be
    // missing or failed and is resumed here without resending the media. A
    // failed row with no id is claimed back to pending before its retry.
    let remote_id_known = storage.get_remote_id(message.id).await?.is_some();
    if message.status == DeliveryStatus::Failed {
        let _ = storage.claim_failed_retry(message.id).await?;
    }
    let message = storage
        .get_message(message.id)
        .await?
        .ok_or_else(|| AppError::internal("scheduled message vanished"))?;
    if message.status == DeliveryStatus::Sent || remote_id_known {
        if let Some(caption_text) = split_caption.clone() {
            if ensure_scheduled_caption(
                state,
                &user,
                &storage,
                &chat,
                source,
                account.as_ref(),
                &message,
                &caption_text,
            )
            .await?
            {
                mark_caption_failed(state, &user, &claim).await?;
                return Ok(());
            }
        }
        finish_success(state, &user, &claim, &storage, &message, &chat).await?;
        return Ok(());
    }

    let reply_to_remote_id = match private_reply.as_ref() {
        Some(private) => Some(private.source_message_remote_id.clone()),
        None => match claim.reply_to {
            Some(reply_to) => storage.get_remote_id(reply_to).await?,
            None => None,
        },
    };
    let media_payload = media.as_ref().map(|media| {
        let voice_note = media.kind == MediaKind::Audio && media.voice_note;
        BridgeMedia {
            id: media.id,
            kind: if voice_note {
                "voice".to_owned()
            } else {
                media.kind.as_str().to_owned()
            },
            mime_type: media.mime_type.clone(),
            file_name: crate::models::media_file_name_for_ref(
                media.file_name.as_deref(),
                &media.mime_type,
            ),
            view_once: message.view_once,
            voice_note,
            duration_ms: media.duration_ms,
        }
    });

    let delivery_text = if split_caption.is_some() {
        None
    } else {
        text.clone()
    };
    let delivery = if crate::local::is_local_chat(&chat) {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    } else if let (Some(account), Some(remote_id)) = (account.as_ref(), chat.remote_id.as_deref()) {
        crate::api::send_account_with_self_heal(
            state,
            &user,
            account,
            &AccountSendRequest {
                remote_id: remote_id.to_owned(),
                kind: kind.as_str().to_owned(),
                text: delivery_text.clone(),
                media: media_payload,
                poll: None,
                view_once: message.view_once,
                reply_to: reply_to_remote_id,
                reply_to_chat_remote_id: private_reply
                    .as_ref()
                    .and_then(crate::api::ResolvedPrivateReply::reply_to_chat_remote_id),
                reply_to_participant: private_reply
                    .as_ref()
                    .and_then(crate::api::ResolvedPrivateReply::reply_to_participant),
                reply_to_snapshot: private_reply
                    .as_ref()
                    .and_then(crate::api::ResolvedPrivateReply::reply_to_snapshot),
                thread_id: claim.thread_id.clone(),
                mentions: Vec::new(),
                mention_all: false,
                client_id: message.client_id.clone(),
            },
        )
        .await
    } else if let Some(remote_id) = chat.remote_id.as_deref() {
        state
            .bridge_for(source)
            .send_message(
                user.id,
                &SendMessageRequest {
                    remote_id: remote_id.to_owned(),
                    text: delivery_text.clone(),
                    reply_to_remote_id,
                    reply_to_chat_remote_id: private_reply
                        .as_ref()
                        .and_then(crate::api::ResolvedPrivateReply::reply_to_chat_remote_id),
                    reply_to_participant: private_reply
                        .as_ref()
                        .and_then(crate::api::ResolvedPrivateReply::reply_to_participant),
                    reply_to_snapshot: private_reply
                        .as_ref()
                        .and_then(crate::api::ResolvedPrivateReply::reply_to_snapshot),
                    view_once: message.view_once,
                    media: media_payload,
                    poll: None,
                    mentions: Vec::new(),
                    mention_all: false,
                    client_id: message.client_id.clone(),
                },
            )
            .await
    } else {
        Ok(crate::bridge::SendResult {
            remote_message_id: String::new(),
            timestamp: now().to_rfc3339(),
        })
    };

    match delivery {
        Ok(result) => {
            let remote_id = result.remote_message_id.trim();
            let accept_status = crate::api::accepted_send_status(
                source,
                crate::local::is_local_chat(&chat),
                remote_id,
            );
            let owner = if remote_id.is_empty() {
                message.id
            } else {
                storage.set_remote_id(message.id, remote_id).await?
            };
            if accept_status == DeliveryStatus::Sent {
                let _ = storage.promote_status(owner, DeliveryStatus::Sent).await?;
            }
            if !remote_id.is_empty() {
                if let Err(error) = crate::api::apply_pending_receipt(
                    state,
                    user.id,
                    &storage,
                    message.account_id,
                    owner,
                    remote_id,
                )
                .await
                {
                    tracing::warn!(code = error.code(), "could not apply pending receipt");
                }
            }
            crate::api::clear_send_error(&storage, owner).await?;
            let message = storage
                .get_message(owner)
                .await?
                .ok_or_else(|| AppError::internal("scheduled message vanished"))?;
            if let Some(caption_text) = split_caption.clone() {
                if ensure_scheduled_caption(
                    state,
                    &user,
                    &storage,
                    &chat,
                    source,
                    account.as_ref(),
                    &message,
                    &caption_text,
                )
                .await?
                {
                    mark_caption_failed(state, &user, &claim).await?;
                    return Ok(());
                }
            }
            if let Err(error) =
                crate::local::deliver_local_message(state, &user, &chat, &message).await
            {
                tracing::debug!(
                    code = error.code(),
                    "could not fan out a scheduled local message"
                );
            }
            finish_success(state, &user, &claim, &storage, &message, &chat).await?;
        }
        Err(error) => {
            let code = bridge_error_code(&error);
            storage
                .set_status(message.id, DeliveryStatus::Failed)
                .await?;
            state.db.mark_scheduled_failed(claim.id, code).await?;
            broadcast_scheduled(
                state,
                user.id,
                claim.id,
                ScheduledStatus::Failed,
                claim.send_at,
                Some(code),
            );
            if let Some(message) = storage.get_message(message.id).await? {
                crate::api::broadcast_message_event(state, user.id, "message.updated", &message);
            }
            tracing::debug!(code, "scheduled bridge send failed");
        }
    }
    Ok(())
}

async fn ensure_scheduled_caption(
    state: &AppState,
    user: &User,
    storage: &UserStorage,
    chat: &Chat,
    source: Source,
    account: Option<&crate::models::BridgeAccount>,
    media: &Message,
    caption_text: &str,
) -> Result<bool, AppError> {
    let context = crate::caption_split::CaptionContext {
        bridge: state.bridge_for(source),
        storage,
        user_id: user.id,
        chat,
        source,
        account,
        state: Some(state),
        user: Some(user),
    };
    let (caption, is_new) =
        crate::caption_split::ensure_linked_caption(&context, media, caption_text, None).await?;
    let caption_failed = caption.status == DeliveryStatus::Failed;
    crate::api::index_message(state, user.id, storage, &caption).await;
    crate::api::broadcast_message_event(
        state,
        user.id,
        if is_new {
            "message.new"
        } else {
            "message.updated"
        },
        &caption,
    );
    Ok(caption_failed)
}

/// Mark a scheduled row failed when the media half was delivered but the
/// linked caption half failed. `retry_scheduled` accepts failed rows and a
/// retry resumes only the caption half.
async fn mark_caption_failed(
    state: &AppState,
    user: &User,
    claim: &ScheduledClaim,
) -> Result<(), AppError> {
    let code = "bridge_unavailable";
    state.db.mark_scheduled_failed(claim.id, code).await?;
    broadcast_scheduled(
        state,
        user.id,
        claim.id,
        ScheduledStatus::Failed,
        claim.send_at,
        Some(code),
    );
    Ok(())
}

async fn finish_success(
    state: &AppState,
    user: &User,
    claim: &ScheduledClaim,
    storage: &UserStorage,
    message: &Message,
    chat: &Chat,
) -> Result<(), AppError> {
    state.db.mark_scheduled_sent(claim.id, message.id).await?;
    crate::api::broadcast_message_event(state, user.id, "message.new", message);
    if let Some(chat) = storage.get_chat(chat.id).await? {
        crate::api::broadcast_chat_update(state, storage, user.id, chat).await?;
    }
    broadcast_scheduled(
        state,
        user.id,
        claim.id,
        ScheduledStatus::Sent,
        claim.send_at,
        None,
    );
    Ok(())
}

async fn park_locked(state: &AppState, claim: &ScheduledClaim) -> Result<(), AppError> {
    state
        .db
        .mark_scheduled_blocked(claim.id, now_ms() + LOCKED_RETRY_MS)
        .await?;
    broadcast_scheduled(
        state,
        claim.user_id,
        claim.id,
        ScheduledStatus::BlockedLocked,
        claim.send_at,
        Some("vault_locked"),
    );
    Ok(())
}

async fn fail(state: &AppState, claim: &ScheduledClaim, code: &str) -> Result<(), AppError> {
    state
        .db
        .fail_scheduled_any(claim.user_id, claim.id, code)
        .await?;
    broadcast_scheduled(
        state,
        claim.user_id,
        claim.id,
        ScheduledStatus::Failed,
        claim.send_at,
        Some(code),
    );
    Ok(())
}

fn bridge_error_code(error: &BridgeError) -> &'static str {
    match error {
        BridgeError::Config(_) => "bridge_config",
        BridgeError::Transport(_) => "bridge_unavailable",
        BridgeError::Status { status } => match status {
            401 | 403 => "bridge_auth",
            400..=499 => "bridge_rejected",
            _ => "bridge_unavailable",
        },
        BridgeError::Rejected { status, .. } => match status {
            401 | 403 => "bridge_auth",
            400..=499 => "bridge_rejected",
            _ => "bridge_unavailable",
        },
    }
}

/// Queue events never carry text or notes.
fn broadcast_scheduled(
    state: &AppState,
    user_id: Uuid,
    id: Uuid,
    status: ScheduledStatus,
    send_at: i64,
    last_error: Option<&str>,
) {
    state.ws.broadcast(
        user_id,
        json!({
            "type": "scheduled.updated",
            "data": {
                "id": id,
                "status": status.as_str(),
                "send_at": from_ms(send_at),
                "last_error": last_error,
            }
        }),
    );
}

/// Public view helper used by the API for the `scheduled.updated` event.
#[must_use]
pub fn scheduled_event_data(scheduled: &ScheduledMessage) -> serde_json::Value {
    json!({
        "id": scheduled.id,
        "status": scheduled.status.as_str(),
        "send_at": scheduled.send_at,
        "last_error": scheduled.last_error,
        "message_id": scheduled.message_id,
    })
}
