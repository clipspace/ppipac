//! Rule evaluation, action application, and the bounded retry queue.
//!
//! Evaluation happens on the request or bridge-event task with a hard
//! [`tokio::time::timeout`]. Failed actions are recorded in `rule_runs` and
//! retried in the background at most [`RETRY_ATTEMPTS`] times. Nothing here
//! runs for a locked vault: opening the user's storage fails with `423` and
//! the retry job is parked.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Arc, Weak};
use std::time::Duration;

use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::json;
use sha2::Sha256;
use tokio::sync::{Mutex, Notify, RwLock};
use uuid::Uuid;

use crate::auth::UnlockRegistry;
use crate::bridge::{
    AccountSendRequest, BridgeClient, BridgeMedia, SendMessageRequest, SendResult,
};
use crate::db::Database;
use crate::error::AppError;
use crate::models::{
    now, BridgeAccount, Capabilities, Chat, DeliveryStatus, Direction, Message, MessageKind,
    NewMessage, NotificationLevel, Source, StorageMode, User,
};
use crate::rules::{self, Action, ActionSet, ConditionSet, MatchContext, Rule, RuleRunInsert};
use crate::search::{SearchDocument, SearchIndexRegistry};
use crate::state::{AppState, PendingReceiptRegistry};
use crate::storage::{StorageManager, UserStorage};
use crate::ws::WsHub;

/// Maximum queued retry jobs across all users.
const RETRY_QUEUE_LIMIT: usize = 512;
/// Attempts per failed action set.
const RETRY_ATTEMPTS: u8 = 3;
/// Delay before a retry is considered (and before re-checking a locked vault).
const RETRY_DELAY: Duration = Duration::from_secs(2);
/// Hard cap for a webhook request, regardless of the ingest budget.
const WEBHOOK_TIMEOUT: Duration = Duration::from_secs(3);

/// Rule data after validation. Parsed values stay in memory only.
struct CompiledRule {
    rule: Rule,
    conditions: ConditionSet,
    actions: ActionSet,
}

/// Services needed to perform actions. The background worker builds the same
/// shape from clones, which keeps the evaluator independent of `AppState`.
pub struct ActionServices<'a> {
    pub db: &'a Database,
    pub ws: &'a WsHub,
    pub search: &'a SearchIndexRegistry,
    pub bridge: &'a BridgeClient,
    pub bridge_chat: &'a BridgeClient,
    pub bridge_meta: &'a BridgeClient,
    pub bridge_snapchat: &'a BridgeClient,
    /// Shared pending-receipt registry so rule-forward sends can apply a
    /// receipt that arrived before the send response assigned the remote id.
    pub pending_receipts: Option<&'a std::sync::Mutex<PendingReceiptRegistry>>,
    /// Historical imports/backfills still run local rule actions (labels,
    /// archives, local mute) but must not mutate the live network account.
    pub allow_network_mute: bool,
}

impl<'a> ActionServices<'a> {
    #[must_use]
    pub fn from_state(state: &'a AppState) -> Self {
        Self {
            db: &state.db,
            ws: &state.ws,
            search: &state.search,
            bridge: &state.bridge,
            bridge_chat: &state.bridge_chat,
            bridge_meta: &state.bridge_meta,
            bridge_snapchat: &state.bridge_snapchat,
            pending_receipts: Some(state.pending_receipts()),
            allow_network_mute: true,
        }
    }

    /// Historical/backfill evaluation context: keep local rule effects but
    /// skip bridge network propagation (a stale import must not mute the real
    /// account on the phone).
    #[must_use]
    pub const fn without_network_mute(mut self) -> Self {
        self.allow_network_mute = false;
        self
    }

    const fn bridge_for(&self, source: Source) -> &BridgeClient {
        match source {
            Source::Whatsapp => self.bridge,
            Source::Telegram | Source::Discord | Source::Slack | Source::Matrix => self.bridge_chat,
            Source::Instagram | Source::Facebook => self.bridge_meta,
            Source::Snapchat => self.bridge_snapchat,
            // SMS and local rooms never route through a bridge.
            Source::Sms | Source::Local => self.bridge_chat,
        }
    }
}

#[derive(Debug, Clone)]
struct RetryJob {
    user_id: Uuid,
    rule_id: Uuid,
    message_id: Uuid,
    /// Only the actions that failed; retrying the whole set could duplicate a
    /// forward or a webhook.
    actions: Vec<Action>,
    /// Audits that already succeeded; a retry must not erase them from the run.
    applied: Vec<String>,
    attempts: u8,
}

struct ActionResult {
    applied: Vec<String>,
    error: Option<String>,
    failed_actions: Vec<Action>,
    changed_chats: HashSet<Uuid>,
}

/// Decrypted rule cache plus the retry queue.
pub struct RuleEngine {
    cache: RwLock<HashMap<Uuid, Arc<Vec<CompiledRule>>>>,
    retry: Mutex<VecDeque<RetryJob>>,
    wake: Notify,
    timeout: Duration,
}

impl std::fmt::Debug for RuleEngine {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RuleEngine")
            .field("timeout", &self.timeout)
            .finish_non_exhaustive()
    }
}

impl RuleEngine {
    #[must_use]
    pub fn new(timeout_ms: u64) -> Self {
        Self {
            cache: RwLock::new(HashMap::new()),
            retry: Mutex::new(VecDeque::new()),
            wake: Notify::new(),
            timeout: Duration::from_millis(timeout_ms.clamp(100, 10_000)),
        }
    }

    /// Drop decrypted rules after lock/logout or any CRUD write.
    pub async fn invalidate(&self, user_id: Uuid) {
        self.cache.write().await.remove(&user_id);
    }

    pub async fn clear(&self) {
        self.cache.write().await.clear();
    }

    async fn compiled_rules(
        &self,
        storage: &UserStorage,
        user_id: Uuid,
    ) -> Result<Arc<Vec<CompiledRule>>, AppError> {
        if let Some(cached) = self.cache.read().await.get(&user_id) {
            return Ok(Arc::clone(cached));
        }
        let rules = storage.list_rules().await?;
        let mut compiled = Vec::with_capacity(rules.len());
        for rule in rules {
            match rules::validate_rule_document(&rule.conditions, &rule.actions) {
                Ok((conditions, actions)) => compiled.push(CompiledRule {
                    rule,
                    conditions,
                    actions,
                }),
                Err(error) => {
                    tracing::warn!(
                        rule_id = %rule.id,
                        code = error.code(),
                        "skipping a rule with invalid stored JSON"
                    );
                }
            }
        }
        let compiled = Arc::new(compiled);
        self.cache
            .write()
            .await
            .insert(user_id, Arc::clone(&compiled));
        Ok(compiled)
    }

    /// Evaluate every enabled rule against one newly inserted message.
    ///
    /// A bridge event or local send must never wait longer than the configured
    /// budget. On timeout the message is already stored and the rule simply
    /// does not run; it is not re-evaluated later because `rule_runs` is the
    /// once-only marker.
    pub async fn evaluate_message(
        &self,
        storage: &UserStorage,
        user: &User,
        message: &Message,
        services: &ActionServices<'_>,
    ) -> Result<(), AppError> {
        if let Ok(result) = tokio::time::timeout(
            self.timeout,
            self.evaluate_inner(storage, user, message, services),
        )
        .await
        {
            result
        } else {
            tracing::debug!("rule evaluation exceeded the ingest budget");
            Ok(())
        }
    }

    async fn evaluate_inner(
        &self,
        storage: &UserStorage,
        user: &User,
        message: &Message,
        services: &ActionServices<'_>,
    ) -> Result<(), AppError> {
        let Some(chat) = storage.get_chat(message.chat_id).await? else {
            return Ok(());
        };
        let compiled = self.compiled_rules(storage, user.id).await?;
        let origin = crate::rules::rule_origin(message);
        for compiled in compiled.iter() {
            if !compiled.rule.enabled || origin == Some(compiled.rule.id) {
                continue;
            }
            if storage
                .rule_run_exists(compiled.rule.id, message.id)
                .await?
            {
                continue;
            }
            let context = MatchContext {
                message,
                chat: &chat,
            };
            if !crate::rules::matches(&compiled.conditions, &context) {
                continue;
            }
            let inserted = storage
                .insert_rule_run(RuleRunInsert {
                    rule_id: compiled.rule.id,
                    message_id: message.id,
                    matched: true,
                })
                .await?;
            if !inserted {
                continue;
            }
            let outcome = self
                .apply_actions(
                    storage,
                    user,
                    &compiled.rule,
                    &compiled.actions.actions,
                    message,
                    &chat,
                    services,
                )
                .await;
            storage
                .finish_rule_run(
                    compiled.rule.id,
                    message.id,
                    &outcome.applied,
                    outcome.error.as_deref(),
                )
                .await?;
            if let Some(error) = &outcome.error {
                tracing::warn!(
                    rule_id = %compiled.rule.id,
                    code = %error,
                    "rule action failed"
                );
                self.enqueue_retry(RetryJob {
                    user_id: user.id,
                    rule_id: compiled.rule.id,
                    message_id: message.id,
                    actions: outcome.failed_actions.clone(),
                    applied: outcome.applied.clone(),
                    attempts: 0,
                })
                .await;
            }
            self.broadcast_changed(services, user.id, storage, outcome.changed_chats)
                .await;
        }
        Ok(())
    }

    async fn broadcast_changed(
        &self,
        services: &ActionServices<'_>,
        user_id: Uuid,
        storage: &UserStorage,
        chats: HashSet<Uuid>,
    ) {
        for chat_id in chats {
            if let Ok(Some(chat)) = storage.get_chat(chat_id).await {
                let mut value = serde_json::to_value(&chat).unwrap_or_else(|_| json!({}));
                if let Some(object) = value.as_object_mut() {
                    object.insert("source".to_owned(), json!(chat.source.as_str()));
                }
                services.ws.broadcast(
                    user_id,
                    json!({"type": "chat.updated", "data": {"chat": value}}),
                );
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn apply_actions(
        &self,
        storage: &UserStorage,
        user: &User,
        rule: &Rule,
        actions: &[Action],
        message: &Message,
        chat: &Chat,
        services: &ActionServices<'_>,
    ) -> ActionResult {
        let mut result = ActionResult {
            applied: Vec::new(),
            error: None,
            failed_actions: Vec::new(),
            changed_chats: HashSet::new(),
        };
        for action in actions {
            match self
                .apply_action(storage, user, rule, action, message, chat, services)
                .await
            {
                Ok(changed) => {
                    result.applied.push(action.audit());
                    result.changed_chats.extend(changed);
                }
                Err(code) => {
                    if result.error.is_none() {
                        result.error = Some(code.to_owned());
                    }
                    result.failed_actions.push(action.clone());
                }
            }
        }
        result
    }

    #[allow(clippy::too_many_arguments, clippy::too_many_lines)]
    async fn apply_action(
        &self,
        storage: &UserStorage,
        user: &User,
        rule: &Rule,
        action: &Action,
        message: &Message,
        chat: &Chat,
        services: &ActionServices<'_>,
    ) -> Result<HashSet<Uuid>, &'static str> {
        match action {
            Action::AddLabel(label) => {
                self.add_label(storage, chat, label)
                    .await
                    .map_err(|_| "label_failed")?;
                Ok(HashSet::from([chat.id]))
            }
            Action::RemoveLabel(label) => {
                let mut labels = chat.labels.clone();
                labels.retain(|existing| existing != label);
                storage
                    .update_chat_meta(
                        chat.id,
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                        Some(labels),
                        None,
                    )
                    .await
                    .map_err(|_| "label_failed")?;
                Ok(HashSet::from([chat.id]))
            }
            Action::Archive => {
                storage
                    .update_chat_meta(
                        chat.id,
                        None,
                        None,
                        Some(true),
                        None,
                        None,
                        None,
                        None,
                        None,
                    )
                    .await
                    .map_err(|_| "chat_update_failed")?;
                Ok(HashSet::from([chat.id]))
            }
            Action::Mute => {
                let updated = storage
                    .update_chat_meta(
                        chat.id,
                        None,
                        None,
                        None,
                        Some(true),
                        Some(NotificationLevel::None),
                        None,
                        None,
                        None,
                    )
                    .await
                    .map_err(|_| "chat_update_failed")?;
                if services.allow_network_mute {
                    // Propagate in the background: a slow or unreachable bridge
                    // must never consume the rule ingest budget, cancel the
                    // evaluation before `finish_rule_run`/`broadcast_changed`,
                    // or turn a locally applied mute into a retried failed
                    // action. Failure is logged best-effort.
                    let bridge = BridgeClient::clone(services.bridge);
                    let bridge_chat = BridgeClient::clone(services.bridge_chat);
                    let bridge_meta = BridgeClient::clone(services.bridge_meta);
                    let user_id = user.id;
                    let rule_id = rule.id;
                    let message_id = message.id;
                    let propagated_chat = updated.clone();
                    tokio::spawn(async move {
                        let result = crate::bridge::propagate_chat_mute(
                            &bridge,
                            &bridge_chat,
                            &bridge_meta,
                            user_id,
                            &propagated_chat,
                            NotificationLevel::None,
                        )
                        .await;
                        if !result.applied {
                            tracing::debug!(
                                %user_id,
                                %rule_id,
                                %message_id,
                                chat_id = %propagated_chat.id,
                                reason = result.reason.as_deref().unwrap_or("unknown"),
                                "rule mute was kept locally only"
                            );
                        }
                    });
                } else {
                    tracing::debug!(
                        rule_id = %rule.id,
                        message_id = %message.id,
                        chat_id = %updated.id,
                        "rule mute kept local for a historical/backfilled message"
                    );
                }
                Ok(HashSet::from([updated.id]))
            }
            Action::Pin => {
                storage
                    .update_chat_meta(
                        chat.id,
                        None,
                        None,
                        None,
                        None,
                        None,
                        Some(true),
                        None,
                        None,
                    )
                    .await
                    .map_err(|_| "chat_update_failed")?;
                Ok(HashSet::from([chat.id]))
            }
            Action::Star => {
                storage
                    .set_starred(message.id, true)
                    .await
                    .map_err(|_| "star_failed")?;
                services.search.set_starred(user.id, message.id, true).await;
                if let Ok(message) = storage
                    .get_message(message.id)
                    .await
                    .map_err(|_| "star_failed")?
                    .ok_or("star_failed")
                {
                    services.ws.broadcast(
                        user.id,
                        json!({"type": "message.updated", "data": {"message": message}}),
                    );
                }
                Ok(HashSet::new())
            }
            Action::MarkRead => {
                storage
                    .mark_read(chat.id)
                    .await
                    .map_err(|_| "read_failed")?;
                Ok(HashSet::from([chat.id]))
            }
            Action::Forward(target_id) => {
                self.forward(storage, user, rule, message, *target_id, services)
                    .await
            }
            Action::Webhook { url, secret } => {
                self.webhook(rule, message, chat, url, secret).await?;
                Ok(HashSet::new())
            }
            Action::Supersede(label) => {
                let mut labels = chat.labels.clone();
                if !labels.iter().any(|existing| existing == label) {
                    labels.push(label.clone());
                }
                storage
                    .update_chat_meta(
                        chat.id,
                        None,
                        None,
                        None,
                        Some(true),
                        None,
                        None,
                        Some(labels),
                        None,
                    )
                    .await
                    .map_err(|_| "supersede_failed")?;
                Ok(HashSet::from([chat.id]))
            }
        }
    }

    async fn add_label(
        &self,
        storage: &UserStorage,
        chat: &Chat,
        label: &str,
    ) -> Result<(), AppError> {
        let mut labels = chat.labels.clone();
        if !labels.iter().any(|existing| existing == label) {
            labels.push(label.to_owned());
        }
        storage
            .update_chat_meta(
                chat.id,
                None,
                None,
                None,
                None,
                None,
                None,
                Some(labels),
                None,
            )
            .await?;
        Ok(())
    }

    #[allow(clippy::too_many_lines)]
    async fn forward(
        &self,
        storage: &UserStorage,
        user: &User,
        rule: &Rule,
        message: &Message,
        target_id: Uuid,
        services: &ActionServices<'_>,
    ) -> Result<HashSet<Uuid>, &'static str> {
        if message.poll.is_some() || message.kind == MessageKind::Poll {
            return Err("unsupported");
        }
        let Some(target) = storage
            .get_chat(target_id)
            .await
            .map_err(|_| "forward_failed")?
        else {
            return Err("unsupported");
        };
        if target.id == message.chat_id {
            return Err("unsupported");
        }
        let (source, account, capabilities) = target_capabilities(services.db, user.id, &target)
            .await
            .map_err(|_| "forward_failed")?;
        if source == Source::Sms {
            // Rule forwards must not fall through to the legacy bridge with an
            // SMS phone number as if it were a WhatsApp remote id.
            return Err("unsupported");
        }
        // A split media row stores its text on a linked caption row; carry it
        // into the forward. Caption rows themselves are plain text and are not
        // re-split.
        let forward_text = if message.media.is_some() {
            match message.text.clone() {
                Some(text) => Some(text),
                None => crate::caption_split::linked_caption_text(storage, message)
                    .await
                    .map_err(|_| "forward_failed")?
                    .map(|text| text.trim().to_owned())
                    .filter(|text| !text.is_empty()),
            }
        } else {
            message.text.clone()
        };
        if forward_text.is_some() && !capabilities.text {
            return Err("unsupported");
        }
        if message.media.is_some() && !capabilities.media {
            return Err("unsupported");
        }
        let split_caption = if crate::caption_split::should_split_caption(
            source,
            capabilities,
            &target,
            message.media.is_some(),
            false,
            forward_text.as_deref(),
        ) {
            forward_text.clone()
        } else {
            None
        };
        let media_group_id = split_caption.as_ref().map(|_| Uuid::new_v4().to_string());
        let base_metadata = json!({
            "forwarded_from": message.id,
            "rule_origin": rule.id.to_string(),
            "rule_message_id": message.id,
        });
        let media_metadata = match media_group_id.as_deref() {
            Some(group) => crate::caption_split::media_split_metadata(group, Some(&base_metadata)),
            None => base_metadata.clone(),
        };
        let deterministic_client_id =
            format!("rule-forward:{}:{}:{}", rule.id, message.id, target.id);
        let mut forwarded_media = match message.media.as_ref() {
            Some(media) => match storage.copy_media_reset_transient(media, false).await {
                Ok(copied) => Some(copied),
                Err(_) => return Err("forward_failed"),
            },
            None => None,
        };
        let claimed = storage
            .claim_message(NewMessage {
                client_id: Some(deterministic_client_id),
                id: None,
                chat_id: target.id,
                remote_id: None,
                sender_id: Some(user.id.to_string()),
                sender_name: Some(user.username.clone()),
                sender_avatar: None,
                direction: Direction::Outgoing,
                kind: message.kind,
                text: if split_caption.is_some() {
                    None
                } else {
                    forward_text.clone()
                },
                media_id: forwarded_media.as_ref().map(|media| media.id),
                timestamp: now(),
                view_once: false,
                reply_to: None,
                status: DeliveryStatus::Pending,
                raw_metadata: Some(media_metadata),
                poll: None,
                thread_id: None,
                source,
                account_id: target.account_id,
            })
            .await;
        let (mut copy, inserted) = match claimed {
            Ok(pair) => pair,
            Err(_) => {
                if let Some(media) = forwarded_media.as_ref() {
                    let _ = storage.delete_unreferenced_media(media.id).await;
                }
                return Err("forward_failed");
            }
        };
        let mut media_already_sent = false;
        if !inserted {
            // Idempotent retry of the same rule forward: drop the freshly copied
            // media and reuse the surviving row/media instead of duplicating.
            if let Some(media) = forwarded_media.take() {
                let _ = storage.delete_unreferenced_media(media.id).await;
            }
            if copy.status == DeliveryStatus::Sent {
                if split_caption.is_some() {
                    // Media already went out; a previous attempt may have
                    // failed before/while sending the linked caption, so
                    // resume the caption without resending the visual row.
                    media_already_sent = true;
                } else {
                    return Ok(HashSet::from([target.id]));
                }
            } else if copy.status == DeliveryStatus::Failed {
                if !storage
                    .claim_failed_retry(copy.id)
                    .await
                    .map_err(|_| "forward_failed")?
                {
                    return Ok(HashSet::from([target.id]));
                }
                copy = storage
                    .get_message(copy.id)
                    .await
                    .map_err(|_| "forward_failed")?
                    .ok_or("forward_failed")?;
            } else {
                // Another worker owns the delivery right now.
                return Ok(HashSet::from([target.id]));
            }
            if !media_already_sent {
                if let Some(media_id) = copy.media.as_ref().map(|media| media.id) {
                    forwarded_media = storage
                        .get_media(media_id)
                        .await
                        .map_err(|_| "forward_failed")?;
                }
            }
        }

        let mut surviving = copy.id;
        let mut surviving_message = Some(copy.clone());
        if !media_already_sent {
            // Rule forwards bypass the HTTP send handler; index the copy so it
            // is searchable without waiting for a lock/unlock rebuild.
            if let Some(document) = SearchDocument::from_message(&copy, &target.title, target.kind)
            {
                services.search.upsert_message(user.id, document).await;
            } else {
                services.search.remove_message(user.id, copy.id).await;
            }

            let media_payload = forwarded_media.as_ref().map(|media| {
                let voice_note = media.kind == crate::models::MediaKind::Audio
                    && (media.voice_note || message.kind == crate::models::MessageKind::Voice);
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
                    view_once: copy.view_once,
                    voice_note,
                    duration_ms: media.duration_ms,
                }
            });
            let delivery_text = if split_caption.is_some() {
                None
            } else {
                forward_text.clone()
            };
            let delivery = if let (Some(account), Some(remote_id)) =
                (account.as_ref(), target.remote_id.as_deref())
            {
                // Rules engine retry worker deliberately has no AppState/User
                // storage handles here (OwnedServices only holds DB, WS, search
                // and bridges). Session self-heal is therefore wired on the
                // HTTP/scheduler/caption paths; follow-up: carry the storage
                // and account-session gates into RuleEngine retries if rule
                // forwards need lazy Meta resume too.
                services
                    .bridge_for(source)
                    .send_account(
                        account.id,
                        &AccountSendRequest {
                            remote_id: remote_id.to_owned(),
                            kind: message.kind.as_str().to_owned(),
                            text: delivery_text,
                            media: media_payload,
                            poll: None,
                            view_once: copy.view_once,
                            reply_to: None,
                            reply_to_chat_remote_id: None,
                            reply_to_participant: None,
                            reply_to_snapshot: None,
                            thread_id: None,
                            mentions: Vec::new(),
                            mention_all: false,
                            client_id: copy.client_id.clone(),
                        },
                    )
                    .await
            } else if let Some(remote_id) = target.remote_id.as_deref() {
                services
                    .bridge
                    .send_message(
                        user.id,
                        &SendMessageRequest {
                            remote_id: remote_id.to_owned(),
                            text: delivery_text,
                            reply_to_remote_id: None,
                            reply_to_chat_remote_id: None,
                            reply_to_participant: None,
                            reply_to_snapshot: None,
                            view_once: copy.view_once,
                            media: media_payload,
                            poll: None,
                            mentions: Vec::new(),
                            mention_all: false,
                            client_id: copy.client_id.clone(),
                        },
                    )
                    .await
            } else {
                Ok(SendResult {
                    remote_message_id: String::new(),
                    timestamp: now().to_rfc3339(),
                })
            };

            let mut send_failed = false;
            match delivery {
                Ok(result) => {
                    let remote_id = result.remote_message_id.trim();
                    let accept_status = crate::api::accepted_send_status(
                        source,
                        crate::local::is_local_chat(&target),
                        remote_id,
                    );
                    if !remote_id.is_empty() {
                        // A send/echo race drops the pending copy and keeps the
                        // echo row; every later write targets the surviving row.
                        if let Ok(owner) = storage.set_remote_id(copy.id, remote_id).await {
                            surviving = owner;
                        }
                    }
                    // Accepted sends are `sent` immediately; then pending
                    // receipts apply on top (failed still overrides, and an
                    // accepted delivered/read receipt is never downgraded).
                    if accept_status == DeliveryStatus::Sent {
                        let _ = storage
                            .promote_status(surviving, DeliveryStatus::Sent)
                            .await;
                    }
                    if !remote_id.is_empty() {
                        if let Some(pending_receipts) = services.pending_receipts {
                            if let Err(error) = crate::api::apply_pending_receipt_with(
                                services.db,
                                services.ws,
                                pending_receipts,
                                storage,
                                user.id,
                                copy.account_id,
                                surviving,
                                remote_id,
                            )
                            .await
                            {
                                tracing::warn!(
                                    code = error.code(),
                                    "could not apply pending receipt"
                                );
                            }
                        }
                    }
                }
                Err(error) => {
                    let error: AppError = error.into();
                    tracing::debug!(code = error.code(), "rule forward delivery failed");
                    send_failed = true;
                    let _ = storage.set_status(copy.id, DeliveryStatus::Failed).await;
                }
            }
            surviving_message = storage
                .get_message(surviving)
                .await
                .ok()
                .flatten()
                .or_else(|| (surviving == copy.id).then(|| copy.clone()));
            if let Some(ref copy) = surviving_message {
                services.ws.broadcast(
                    user.id,
                    json!({"type": "message.new", "data": {"message": copy}}),
                );
            }
            if send_failed {
                return Err("forward_failed");
            }
        }
        if split_caption.is_some() && surviving_message.is_none() {
            return Err("forward_failed");
        }
        if let (Some(caption_text), Some(owner_message)) =
            (split_caption.clone(), surviving_message.as_ref())
        {
            let context = crate::caption_split::CaptionContext {
                bridge: services.bridge_for(source),
                storage,
                user_id: user.id,
                chat: &target,
                source,
                account: account.as_ref(),
                // See the forward note above: RuleEngine retries have no
                // AppState session gates/storage manager, so self-heal is
                // intentionally skipped here (follow-up).
                state: None,
                user: None,
            };
            match crate::caption_split::ensure_linked_caption(
                &context,
                owner_message,
                &caption_text,
                Some(&base_metadata),
            )
            .await
            {
                Ok((caption, is_new)) => {
                    let caption_failed = caption.status == DeliveryStatus::Failed;
                    if let Some(document) =
                        SearchDocument::from_message(&caption, &target.title, target.kind)
                    {
                        services.search.upsert_message(user.id, document).await;
                    } else {
                        services.search.remove_message(user.id, caption.id).await;
                    }
                    services.ws.broadcast(
                        user.id,
                        json!({
                            "type": if is_new { "message.new" } else { "message.updated" },
                            "data": {"message": &caption},
                        }),
                    );
                    if caption_failed {
                        return Err("forward_failed");
                    }
                }
                Err(error) => {
                    tracing::debug!(code = error.code(), "rule forward caption failed");
                    return Err("forward_failed");
                }
            }
        }
        Ok(HashSet::from([target.id]))
    }

    async fn webhook(
        &self,
        rule: &Rule,
        message: &Message,
        chat: &Chat,
        url: &str,
        secret: &str,
    ) -> Result<(), &'static str> {
        let timestamp = Utc::now().timestamp().to_string();
        let audits: Vec<String> = rules::parse_actions(&rule.actions).map_or_else(
            |_| Vec::new(),
            |set| set.actions.iter().map(Action::audit).collect(),
        );
        let body = json!({
            "version": rules::RULES_VERSION,
            "rule": {"id": rule.id, "name": rule.name},
            "message": {
                "id": message.id,
                "chat_id": message.chat_id,
                "chat_title": chat.title,
                "source": message.source.as_str(),
                "kind": message.kind.as_str(),
                "sender": message.sender_id,
                "timestamp": message.timestamp.to_rfc3339(),
                "text": message.text,
                "has_media": message.media.is_some(),
            },
            "actions": audits,
        })
        .to_string();
        let signature = sign_webhook(secret, &timestamp, &body);
        let client = reqwest::Client::builder()
            .timeout(WEBHOOK_TIMEOUT.min(self.timeout))
            // A redirect could point at a private address after validation.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| "webhook_failed")?;
        let response = client
            .post(url)
            .header("content-type", "application/json")
            .header("x-ppipac-timestamp", &timestamp)
            .header("x-ppipac-signature", format!("sha256={signature}"))
            .header("x-ppipac-rule", rule.id.to_string())
            .body(body)
            .send()
            .await
            .map_err(|_| "webhook_failed")?;
        if !response.status().is_success() {
            tracing::debug!(status = response.status().as_u16(), "rule webhook rejected");
            return Err("webhook_failed");
        }
        Ok(())
    }

    async fn enqueue_retry(&self, job: RetryJob) {
        let mut queue = self.retry.lock().await;
        if queue.len() < RETRY_QUEUE_LIMIT {
            queue.push_back(job);
            drop(queue);
            self.wake.notify_one();
        }
    }

    /// Spawn the retry worker. It survives with a `Weak` engine reference and
    /// parks jobs while the vault is locked.
    pub fn spawn_retry_worker(
        self: &Arc<Self>,
        db: Arc<Database>,
        storage: Arc<StorageManager>,
        unlocks: Arc<UnlockRegistry>,
        services: OwnedServices,
    ) {
        let weak: Weak<Self> = Arc::downgrade(self);
        tokio::spawn(async move {
            while let Some(engine) = weak.upgrade() {
                let job = engine.retry.lock().await.pop_front();
                let Some(mut job) = job else {
                    engine.wake.notified().await;
                    continue;
                };
                let Ok(Some(user)) = db.find_user_by_id(job.user_id).await else {
                    continue;
                };
                let key = match user.storage_mode {
                    StorageMode::Plain => None,
                    StorageMode::Encrypted => {
                        let Some(key) = unlocks.key(user.id) else {
                            let mut queue = engine.retry.lock().await;
                            queue.push_front(job);
                            drop(queue);
                            tokio::time::sleep(RETRY_DELAY).await;
                            continue;
                        };
                        Some(key)
                    }
                };
                let Ok(storage) = storage.open(&user, key).await else {
                    let mut queue = engine.retry.lock().await;
                    queue.push_front(job);
                    drop(queue);
                    tokio::time::sleep(RETRY_DELAY).await;
                    continue;
                };
                let context = services.as_services();
                job.attempts = job.attempts.saturating_add(1);
                let retry = engine.retry_one(&storage, &user, &mut job, &context).await;
                if let Some(remaining) = retry {
                    if job.attempts < RETRY_ATTEMPTS {
                        job.actions = remaining;
                        tokio::time::sleep(RETRY_DELAY).await;
                        engine.enqueue_retry(job).await;
                    }
                } else {
                    tokio::time::sleep(RETRY_DELAY).await;
                }
            }
        });
    }

    async fn retry_one(
        &self,
        storage: &UserStorage,
        user: &User,
        job: &mut RetryJob,
        services: &ActionServices<'_>,
    ) -> Option<Vec<Action>> {
        let Some(rule) = storage.get_rule(job.rule_id).await.ok().flatten() else {
            return None;
        };
        let Some(message) = storage.get_message(job.message_id).await.ok().flatten() else {
            return None;
        };
        let Some(chat) = storage.get_chat(message.chat_id).await.ok().flatten() else {
            return None;
        };
        if job.actions.is_empty() {
            return None;
        }
        let outcome = self
            .apply_actions(
                storage,
                user,
                &rule,
                &job.actions,
                &message,
                &chat,
                services,
            )
            .await;
        job.applied.extend(outcome.applied.iter().cloned());
        let _ = storage
            .finish_rule_run(rule.id, message.id, &job.applied, outcome.error.as_deref())
            .await;
        self.broadcast_changed(services, user.id, storage, outcome.changed_chats)
            .await;
        (!outcome.failed_actions.is_empty()).then_some(outcome.failed_actions)
    }
}

/// Owned service handles used by the retry worker.
pub struct OwnedServices {
    db: Arc<Database>,
    ws: WsHub,
    search: Arc<SearchIndexRegistry>,
    bridge: BridgeClient,
    bridge_chat: BridgeClient,
    bridge_meta: BridgeClient,
    bridge_snapchat: BridgeClient,
    pending_receipts: Arc<std::sync::Mutex<PendingReceiptRegistry>>,
}

impl OwnedServices {
    #[must_use]
    pub fn new(
        db: Arc<Database>,
        ws: WsHub,
        search: Arc<SearchIndexRegistry>,
        bridge: BridgeClient,
        bridge_chat: BridgeClient,
        bridge_meta: BridgeClient,
        bridge_snapchat: BridgeClient,
        pending_receipts: Arc<std::sync::Mutex<PendingReceiptRegistry>>,
    ) -> Self {
        Self {
            db,
            ws,
            search,
            bridge,
            bridge_chat,
            bridge_meta,
            bridge_snapchat,
            pending_receipts,
        }
    }

    fn as_services(&self) -> ActionServices<'_> {
        ActionServices {
            db: &self.db,
            ws: &self.ws,
            search: &self.search,
            bridge: &self.bridge,
            bridge_chat: &self.bridge_chat,
            bridge_meta: &self.bridge_meta,
            bridge_snapchat: &self.bridge_snapchat,
            pending_receipts: Some(self.pending_receipts.as_ref()),
            allow_network_mute: true,
        }
    }
}

async fn target_capabilities(
    db: &Database,
    user_id: Uuid,
    chat: &Chat,
) -> Result<(Source, Option<BridgeAccount>, Capabilities), AppError> {
    if let Some(account_id) = chat.account_id {
        let account = db
            .get_bridge_account(user_id, account_id)
            .await?
            .ok_or_else(|| AppError::account_not_found("chat account not found"))?;
        Ok((account.source, Some(account.clone()), account.capabilities))
    } else {
        Ok((chat.source, None, chat.source.capabilities()))
    }
}

fn sign_webhook(secret: &str, timestamp: &str, body: &str) -> String {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key");
    mac.update(format!("{timestamp}.{body}").as_bytes());
    hex_bytes(mac.finalize().into_bytes().as_slice())
}

pub(crate) fn hex_bytes(bytes: &[u8]) -> String {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        output.push(char::from(DIGITS[usize::from(byte >> 4)]));
        output.push(char::from(DIGITS[usize::from(byte & 0x0f)]));
    }
    output
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webhook_signature_is_stable() {
        let signature = sign_webhook("0123456789abcdef", "1700000000", "{\"a\":1}");
        assert_eq!(signature.len(), 64);
        assert_eq!(
            signature,
            sign_webhook("0123456789abcdef", "1700000000", "{\"a\":1}")
        );
        assert_ne!(
            signature,
            sign_webhook("fedcba9876543210", "1700000000", "{\"a\":1}")
        );
    }
}
