//! Merge bootstrap, sync, and WebSocket payloads into the local cache.
//!
//! Every operation is idempotent by id: applying the same event twice is safe.
//! Events are hints, so callers still run `GET /sync?since=<cursor>` after a
//! reconnect.

use chrono::{DateTime, SecondsFormat, Utc};
use uuid::Uuid;

use crate::cache::Cache;
use crate::error::Result;
use crate::models::{
    whatsapp_is_down, BootstrapResponse, BridgeAccount, Chat, Message, SyncResponse,
    WhatsAppStatus, WsEvent,
};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct SyncReport {
    pub chats: usize,
    pub messages: usize,
    pub contacts: usize,
    pub accounts: usize,
    pub cursor_updated: bool,
}

impl SyncReport {
    fn merge(&mut self, other: Self) {
        self.chats += other.chats;
        self.messages += other.messages;
        self.contacts += other.contacts;
        self.accounts += other.accounts;
        self.cursor_updated |= other.cursor_updated;
    }
}

fn parse_timestamp_ms(value: &str) -> Option<i64> {
    if value.trim().is_empty() {
        return None;
    }
    DateTime::parse_from_rfc3339(value)
        .ok()
        .map(|parsed| parsed.timestamp_millis())
}

/// True when `incoming` is older than `current` and must not overwrite it.
/// Payloads without timestamps or sequences continue to apply as before.
#[must_use]
pub fn whatsapp_status_is_stale(current: &WhatsAppStatus, incoming: &WhatsAppStatus) -> bool {
    let same_content = current.state == incoming.state
        && current.connected == incoming.connected
        && current.phone_number == incoming.phone_number
        && current.last_error == incoming.last_error;
    let (Some(current_ms), Some(incoming_ms)) = (
        parse_timestamp_ms(&current.updated_at),
        parse_timestamp_ms(&incoming.updated_at),
    ) else {
        // Legacy payloads without a timestamp keep applying as before.
        return false;
    };
    if incoming_ms < current_ms {
        return true;
    }
    if incoming_ms > current_ms {
        return false;
    }
    let current_seq = current.sequence.unwrap_or(0);
    let incoming_seq = incoming.sequence.unwrap_or(0);
    if current_seq == 0 && incoming_seq == 0 {
        return false;
    }
    if incoming_seq < current_seq {
        return true;
    }
    if incoming_seq == current_seq {
        return !same_content;
    }
    false
}

#[must_use]
pub fn should_apply_whatsapp_status(
    current: Option<&WhatsAppStatus>,
    incoming: &WhatsAppStatus,
) -> bool {
    current.is_none_or(|status| !whatsapp_status_is_stale(status, incoming))
}

/// True when `incoming` is older than `current` and must not overwrite it.
#[must_use]
pub fn account_is_stale(current: &BridgeAccount, incoming: &BridgeAccount) -> bool {
    let same_content =
        current.status == incoming.status && current.last_error == incoming.last_error;
    if let (Some(current_ms), Some(incoming_ms)) = (
        parse_timestamp_ms(&current.updated_at),
        parse_timestamp_ms(&incoming.updated_at),
    ) {
        if incoming_ms < current_ms {
            return true;
        }
        if incoming_ms == current_ms {
            return !same_content;
        }
    }
    false
}

pub fn apply_bootstrap(cache: &Cache, bootstrap: &BootstrapResponse) -> Result<SyncReport> {
    let mut report = SyncReport::default();

    for entry in &bootstrap.chats {
        cache.upsert_chat_with_last(entry)?;
        report.chats += 1;
        if let Some(last_message) = &entry.last_message {
            let last_message = crate::outbox::accepted_server_message(last_message.clone());
            // A local paused optimistic row owns its client_id until unlock or
            // sign-in; do not let a failed server echo clear that state.
            if !(last_message.is_failed() && find_paused_optimistic(cache, &last_message).is_some())
            {
                cache.upsert_message(&last_message)?;
                if let Some(code) = crate::outbox::requeueable_failure_code(&last_message) {
                    let _ = mark_outbox_queued(cache, &last_message.id, &code)?;
                }
                report.messages += 1;
            }
        }
    }
    for contact in &bootstrap.contacts {
        cache.upsert_contact(contact)?;
        report.contacts += 1;
    }
    for account in &bootstrap.accounts {
        cache.upsert_account(account)?;
        report.accounts += 1;
    }
    if let Some(whatsapp) = &bootstrap.whatsapp {
        let current = cache.whatsapp_status()?;
        if should_apply_whatsapp_status(current.as_ref(), whatsapp) {
            cache.set_whatsapp_status(whatsapp)?;
        }
    }
    if let Some(cursor) = &bootstrap.cursor {
        cache.set_cursor(cursor)?;
        report.cursor_updated = true;
    }

    Ok(report)
}

/// Carry retry-only metadata (`pending_mentions`, `mention_all`) from the
/// optimistic row onto a server-owned failed row. The server does not store
/// the client's pending mention metadata, so without this a retry after the
/// failed echo would silently lose named mentions and `@all`.
fn preserve_pending_metadata(mut incoming: Message, optimistic: Option<&Message>) -> Message {
    if !incoming.is_failed() {
        return incoming;
    }
    let Some(source) = optimistic
        .and_then(|message| message.raw_metadata.as_ref())
        .and_then(serde_json::Value::as_object)
    else {
        return incoming;
    };
    let mut metadata = incoming
        .raw_metadata
        .clone()
        .unwrap_or_else(|| serde_json::json!({}));
    let Some(dest) = metadata.as_object_mut() else {
        return incoming;
    };
    for key in ["pending_mentions", "pending_mention_all", "mention_all"] {
        if dest.contains_key(key) {
            continue;
        }
        if let Some(value) = source.get(key) {
            dest.insert(key.to_owned(), value.clone());
        }
    }
    incoming.raw_metadata = Some(metadata);
    incoming
}

fn find_paused_optimistic(cache: &Cache, message: &Message) -> Option<Message> {
    let client_id = message.client_id.as_deref()?;
    cache
        .find_message_by_client_id(&message.chat_id, client_id)
        .ok()
        .flatten()
        .filter(|existing| is_optimistic(existing) && crate::outbox::is_paused(existing))
}

pub fn apply_sync(cache: &Cache, sync: &SyncResponse) -> Result<SyncReport> {
    let mut report = SyncReport::default();

    let upserted_ids: std::collections::HashSet<&str> =
        sync.chats.iter().map(|chat| chat.id.as_str()).collect();
    for chat in &sync.chats {
        cache.upsert_chat(chat)?;
        report.chats += 1;
    }
    for message in &sync.messages {
        let optimistic = message.client_id.as_deref().and_then(|client_id| {
            cache
                .find_message_by_client_id(&message.chat_id, client_id)
                .ok()
                .flatten()
                .filter(is_optimistic)
        });
        if message.is_failed()
            && optimistic
                .as_ref()
                .is_some_and(|existing| crate::outbox::is_paused(existing))
        {
            // Keep the paused local row; retrying after unlock/sign-in reuses
            // its client_id and server-side idempotency claims the row.
            continue;
        }
        let message = crate::outbox::accepted_server_message(preserve_pending_metadata(
            message.clone(),
            optimistic.as_ref(),
        ));
        if let Some(client_id) = message.client_id.as_deref() {
            cache.remove_optimistic_for_client_id(&message.chat_id, client_id, &message.id)?;
        }
        cache.upsert_message(&message)?;
        if let Some(code) = crate::outbox::requeueable_failure_code(&message) {
            let _ = mark_outbox_queued(cache, &message.id, &code)?;
        }
        report.messages += 1;
    }
    for deleted in &sync.deleted_chat_ids {
        if !upserted_ids.contains(deleted.as_str()) {
            cache.remove_chat(deleted)?;
        }
    }
    for contact in &sync.contacts {
        cache.upsert_contact(contact)?;
        report.contacts += 1;
    }
    for account in &sync.accounts {
        cache.upsert_account(account)?;
        report.accounts += 1;
    }
    if let Some(whatsapp) = &sync.whatsapp {
        let current = cache.whatsapp_status()?;
        if should_apply_whatsapp_status(current.as_ref(), whatsapp) {
            cache.set_whatsapp_status(whatsapp)?;
        }
    }
    if let Some(cursor) = &sync.cursor {
        cache.set_cursor(cursor)?;
        report.cursor_updated = true;
    }

    Ok(report)
}

/// Apply a single WebSocket event. Returns `true` when cached content changed.
pub fn apply_ws_event(cache: &Cache, event: &WsEvent) -> Result<bool> {
    match event {
        WsEvent::MessageNew(message) | WsEvent::MessageUpdated(message) => {
            let optimistic = message.client_id.as_deref().and_then(|client_id| {
                cache
                    .find_message_by_client_id(&message.chat_id, client_id)
                    .ok()
                    .flatten()
                    .filter(is_optimistic)
            });
            if message.is_failed()
                && optimistic
                    .as_ref()
                    .is_some_and(|existing| crate::outbox::is_paused(existing))
            {
                return Ok(false);
            }
            let message = crate::outbox::accepted_server_message(preserve_pending_metadata(
                message.clone(),
                optimistic.as_ref(),
            ));
            if let Some(client_id) = message.client_id.as_deref() {
                cache.remove_optimistic_for_client_id(&message.chat_id, client_id, &message.id)?;
            }
            cache.upsert_message(&message)?;
            if let Some(code) = crate::outbox::requeueable_failure_code(&message) {
                let _ = mark_outbox_queued(cache, &message.id, &code)?;
            }
            Ok(true)
        }
        WsEvent::MessageDeleted {
            message_id,
            deleted_at,
            deleted_reason,
            ..
        } => {
            cache.mark_message_deleted(message_id, deleted_at, deleted_reason.as_deref())?;
            Ok(true)
        }
        WsEvent::ChatUpdated(chat) => {
            cache.upsert_chat(chat)?;
            Ok(true)
        }
        WsEvent::ChatDeleted { chat_id, .. } => {
            cache.remove_chat(chat_id)?;
            Ok(true)
        }
        WsEvent::Receipt {
            message_ids,
            status,
            ..
        } => {
            cache.set_message_status(message_ids, status)?;
            Ok(true)
        }
        WsEvent::WhatsAppStatus(status) => {
            let current = cache.whatsapp_status()?;
            if !should_apply_whatsapp_status(current.as_ref(), status) {
                return Ok(false);
            }
            cache.set_whatsapp_status(status)?;
            Ok(true)
        }
        WsEvent::AccountUpdated(account) => {
            let current = cache
                .load_accounts()?
                .into_iter()
                .find(|entry| entry.id == account.id);
            if current
                .as_ref()
                .is_some_and(|entry| account_is_stale(entry, account))
            {
                return Ok(false);
            }
            cache.upsert_account(account)?;
            Ok(true)
        }
        WsEvent::AccountConnection {
            account_id,
            status,
            last_error,
            updated_at,
        } => {
            let changed = cache.update_account_connection(
                account_id,
                status,
                last_error.as_deref(),
                updated_at.as_deref(),
            )?;
            Ok(changed)
        }
        WsEvent::PollUpdated(update) => {
            let mut changed = false;
            if let Some(message) = &update.message {
                cache.upsert_message(message)?;
                changed = true;
            } else if let (Some(poll), false) = (&update.poll, update.message_id.is_empty()) {
                cache.apply_poll(&update.message_id, poll)?;
                changed = true;
            }
            if let Some(poll) = &update.poll {
                if let Some(chat_id) = &update.chat_id {
                    if !update.message_id.is_empty() {
                        cache.upsert_poll(&update.message_id, chat_id, poll)?;
                        changed = true;
                    }
                }
            }
            Ok(changed)
        }
        WsEvent::VaultLocked
        | WsEvent::VaultUnlocked
        | WsEvent::Ready { .. }
        | WsEvent::Presence { .. }
        | WsEvent::Typing { .. }
        | WsEvent::WhatsAppQr { .. }
        | WsEvent::Error { .. }
        | WsEvent::Pong
        | WsEvent::Unknown { .. } => Ok(false),
    }
}

/// Build a pending outgoing message for optimistic rendering.
#[must_use]
pub fn optimistic_message(
    chat_id: &str,
    text: &str,
    reply_to: Option<String>,
    view_once: bool,
) -> Message {
    Message {
        id: format!("local-{}", Uuid::new_v4()),
        chat_id: chat_id.to_owned(),
        client_id: None,
        sender_id: "you".to_owned(),
        direction: "outgoing".to_owned(),
        kind: "text".to_owned(),
        text: Some(text.to_owned()),
        mentions: Vec::new(),
        media: None,
        timestamp: Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
        edited_at: None,
        deleted: false,
        deleted_at: None,
        deleted_reason: None,
        view_once,
        viewed_at: None,
        expires_at: None,
        reply_to,
        reply: None,
        reactions: Vec::new(),
        poll: None,
        thread_id: None,
        source: "local".to_owned(),
        account_id: None,
        remote_id: None,
        status: "pending".to_owned(),
        starred: false,
        pinned_at: None,
        pinned_until: None,
        pinned_by: None,
        raw_metadata: Some(serde_json::json!({ "optimistic": true })),
    }
}

/// Optimistic message carrying source/account/thread context. The legacy
/// [`optimistic_message`] wrapper keeps older call sites and tests unchanged.
#[must_use]
pub fn optimistic_message_in(
    chat_id: &str,
    text: &str,
    reply_to: Option<String>,
    view_once: bool,
    source: &str,
    account_id: Option<String>,
    thread_id: Option<String>,
) -> Message {
    let mut message = optimistic_message(chat_id, text, reply_to, view_once);
    message.source = source.to_owned();
    message.account_id = account_id;
    message.thread_id = thread_id;
    if let Some(metadata) = message.raw_metadata.as_mut() {
        metadata["source"] = serde_json::Value::String(source.to_owned());
    }
    message
}

/// Replace an optimistic row with the server's canonical message.
pub fn reconcile_optimistic(cache: &Cache, local_id: &str, server_message: &Message) -> Result<()> {
    let optimistic = cache
        .get_message(local_id)?
        .filter(is_optimistic)
        .or_else(|| {
            server_message.client_id.as_deref().and_then(|client_id| {
                cache
                    .find_message_by_client_id(&server_message.chat_id, client_id)
                    .ok()
                    .flatten()
                    .filter(is_optimistic)
            })
        });
    let server_message = crate::outbox::accepted_server_message(preserve_pending_metadata(
        server_message.clone(),
        optimistic.as_ref(),
    ));
    cache.remove_message(local_id)?;
    if let Some(client_id) = server_message.client_id.as_deref() {
        cache.remove_optimistic_for_client_id(
            &server_message.chat_id,
            client_id,
            &server_message.id,
        )?;
    }
    cache.upsert_message(&server_message)?;
    cache.refresh_chat_last(&server_message.chat_id)?;
    Ok(())
}

/// Mark an optimistic message as failed, keeping it visible with a retry action.
pub fn mark_optimistic_failed(cache: &Cache, local_id: &str) -> Result<Option<Message>> {
    let Some(mut message) = cache.get_message(local_id)? else {
        return Ok(None);
    };
    message.status = "failed".to_owned();
    cache.upsert_message(&message)?;
    Ok(Some(message))
}

/// Queue an outgoing row for automatic retry after a network/transient
/// failure. The row stays pending with an `outbox` marker so a reload keeps
/// showing it as queued instead of hard failed.
pub fn mark_outbox_queued(cache: &Cache, local_id: &str, code: &str) -> Result<Option<Message>> {
    let Some(mut message) = cache.get_message(local_id)? else {
        return Ok(None);
    };
    message.status = "pending".to_owned();
    let mut metadata = message
        .raw_metadata
        .clone()
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(object) = metadata.as_object_mut() {
        object.remove("send_error");
        object.insert(
            "outbox".to_owned(),
            serde_json::json!({
                "queued": true,
                "retryable": true,
                "paused": false,
                "code": code,
                "at": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
            }),
        );
    }
    message.raw_metadata = Some(metadata);
    cache.upsert_message(&message)?;
    Ok(Some(message))
}

/// Pause an outgoing row after an auth/locked failure. It stays visible and
/// keeps its client id, but the automatic worker ignores it until unlock or
/// a fresh sign-in clears the paused marker.
pub fn mark_outbox_paused(cache: &Cache, local_id: &str, code: &str) -> Result<Option<Message>> {
    let Some(mut message) = cache.get_message(local_id)? else {
        return Ok(None);
    };
    message.status = "pending".to_owned();
    let mut metadata = message
        .raw_metadata
        .clone()
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(object) = metadata.as_object_mut() {
        object.remove("send_error");
        object.insert(
            "outbox".to_owned(),
            serde_json::json!({
                "queued": true,
                "retryable": true,
                "paused": true,
                "code": code,
                "at": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
            }),
        );
    }
    message.raw_metadata = Some(metadata);
    cache.upsert_message(&message)?;
    Ok(Some(message))
}

/// Clear paused markers after the vault is unlocked or a session is restored,
/// promoting rows back to the automatic queue. Returns how many rows resumed.
pub fn resume_outbox_paused(cache: &Cache) -> Result<usize> {
    let mut resumed = 0;
    for mut message in cache.load_outgoing_unsettled_messages()? {
        if !crate::outbox::is_paused(&message) {
            continue;
        }
        let Some(metadata) = message
            .raw_metadata
            .as_mut()
            .and_then(|v| v.as_object_mut())
        else {
            continue;
        };
        let Some(outbox) = metadata.get_mut("outbox").and_then(|v| v.as_object_mut()) else {
            continue;
        };
        outbox.insert("queued".to_owned(), serde_json::json!(true));
        outbox.insert("retryable".to_owned(), serde_json::json!(true));
        outbox.insert("paused".to_owned(), serde_json::json!(false));
        outbox.insert(
            "at".to_owned(),
            serde_json::json!(Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)),
        );
        cache.upsert_message(&message)?;
        resumed += 1;
    }
    Ok(resumed)
}

/// Mark an outgoing row permanently failed with a structured `send_error` so
/// the row shows a safe detail and stays available for manual retry/delete.
pub fn mark_outbox_failed(cache: &Cache, local_id: &str, code: &str) -> Result<Option<Message>> {
    let Some(mut message) = cache.get_message(local_id)? else {
        return Ok(None);
    };
    message.status = "failed".to_owned();
    let mut metadata = message
        .raw_metadata
        .clone()
        .unwrap_or_else(|| serde_json::json!({}));
    if let Some(object) = metadata.as_object_mut() {
        object.remove("outbox");
        if !object.contains_key("send_error") {
            object.insert(
                "send_error".to_owned(),
                serde_json::json!({
                    "code": code,
                    "message": "",
                    "at": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
                }),
            );
        }
    }
    message.raw_metadata = Some(metadata);
    cache.upsert_message(&message)?;
    Ok(Some(message))
}

/// Promote cached retryable/unconfirmed failed outgoing rows back into the
/// automatic queue (same client id). Used when the app opens or becomes visible
/// and a row failed while it was away. Returns how many rows requeued.
pub fn requeue_retryable_outbox_failed(cache: &Cache) -> Result<usize> {
    let mut requeued = 0;
    for message in cache.load_outgoing_unsettled_messages()? {
        if message.status != "failed" {
            continue;
        }
        let Some(code) = crate::outbox::requeueable_failure_code(&message) else {
            continue;
        };
        if mark_outbox_queued(cache, &message.id, &code)?.is_some() {
            requeued += 1;
        }
    }
    Ok(requeued)
}

/// Merge a page of messages (newest-first from the API) into the cache.
pub fn merge_page(cache: &Cache, messages: &[Message]) -> Result<usize> {
    cache.upsert_messages(messages)?;
    Ok(messages.len())
}

/// Sort key used by the UI: oldest first, id as a deterministic tiebreaker.
pub fn sort_messages(messages: &mut [Message]) {
    messages.sort_by(|left, right| {
        left.timestamp
            .cmp(&right.timestamp)
            .then_with(|| left.id.cmp(&right.id))
    });
}

/// Deduplicate messages by id, keeping the last occurrence.
#[must_use]
pub fn dedupe_messages(messages: Vec<Message>) -> Vec<Message> {
    let mut seen = std::collections::HashSet::new();
    let mut unique = Vec::with_capacity(messages.len());
    for message in messages.into_iter().rev() {
        if seen.insert(message.id.clone()) {
            unique.push(message);
        }
    }
    unique.reverse();
    unique
}

#[must_use]
pub fn is_optimistic(message: &Message) -> bool {
    message.id.starts_with("local-")
        || message
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("optimistic"))
            .and_then(serde_json::Value::as_bool)
            .unwrap_or(false)
}

/// Preview text for a chat row, matching the server's rule.
#[must_use]
pub fn preview_for(message: Option<&Message>) -> Option<String> {
    let message = message?;
    if message.deleted {
        return Some("Message deleted".to_owned());
    }
    if let Some(text) = &message.text {
        return Some(text.clone());
    }
    if let Some(poll) = &message.poll {
        return Some(format!("Poll · {}", poll.question));
    }
    if let Some(media) = &message.media {
        return Some(
            match media.kind.as_str() {
                "image" => "Photo",
                "video" => "Video",
                "audio" => "Audio",
                "sticker" => "Sticker",
                _ => "Document",
            }
            .to_owned(),
        );
    }
    None
}

impl SyncReport {
    pub fn absorbed(self, other: Self) -> Self {
        let mut merged = self;
        merged.merge(other);
        merged
    }
}

/// Convenience for UI code that only needs a chat and its latest message.
#[must_use]
pub fn chat_summary(chat: &Chat, last: Option<&Message>) -> String {
    preview_for(last)
        .or_else(|| chat.last_message_preview.clone())
        .unwrap_or_default()
}

#[must_use]
pub fn status_went_down(previous: Option<&WhatsAppStatus>, next: &WhatsAppStatus) -> bool {
    previous.is_some_and(|previous| previous.connected) && whatsapp_is_down(&next.state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{ChatWithLastMessage, Contact, User};

    fn chat(id: &str) -> Chat {
        Chat {
            id: id.to_owned(),
            title: format!("Chat {id}"),
            kind: "direct".to_owned(),
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            muted: false,
            notification_level: crate::models::NotificationLevel::All,
            muted_until: None,
            native_polls: None,
            snoozed_until: None,
            remote_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            last_message_preview: None,
            disappearing_seconds: None,
            pinned_messages: Vec::new(),
        }
    }

    fn message(id: &str, chat_id: &str, timestamp: &str, text: &str) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: chat_id.to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: Some(text.to_owned()),
            mentions: Vec::new(),
            media: None,
            timestamp: timestamp.to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reply: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            remote_id: None,
            status: "sent".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: None,
        }
    }

    fn bootstrap() -> BootstrapResponse {
        BootstrapResponse {
            user: User {
                id: "u1".to_owned(),
                username: "alice".to_owned(),
                storage_mode: crate::models::StorageMode::Encrypted,
                created_at: "2026-12-02T18:00:00Z".to_owned(),
            },
            chats: vec![ChatWithLastMessage {
                chat: chat("c1"),
                last_message: Some(message("m1", "c1", "2026-12-02T18:00:00Z", "hello")),
            }],
            contacts: vec![Contact {
                id: "c@wa".to_owned(),
                name: Some("Alice".to_owned()),
                phone_number: None,
                avatar_url: None,
            }],
            accounts: Vec::new(),
            whatsapp: Some(WhatsAppStatus {
                state: "connected".to_owned(),
                connected: true,
                phone_number: Some("+15551234567".to_owned()),
                last_error: None,
                updated_at: "2026-12-02T18:00:00Z".to_owned(),
                ..WhatsAppStatus::default()
            }),
            cursor: Some("2026-12-02T18:00:00Z".to_owned()),
            server_time: None,
        }
    }

    #[test]
    fn bootstrap_is_idempotent() {
        let cache = Cache::open_in_memory().expect("cache");
        let bootstrap = bootstrap();
        apply_bootstrap(&cache, &bootstrap).expect("first");
        apply_bootstrap(&cache, &bootstrap).expect("second");

        assert_eq!(cache.load_chats().expect("chats").len(), 1);
        assert_eq!(cache.load_all_messages("c1").expect("messages").len(), 1);
        assert_eq!(cache.load_contacts().expect("contacts").len(), 1);
        assert_eq!(
            cache.cursor().expect("cursor").as_deref(),
            Some("2026-12-02T18:00:00Z")
        );
    }

    #[test]
    fn sync_merges_chats_messages_and_cursor() {
        let cache = Cache::open_in_memory().expect("cache");
        let sync = SyncResponse {
            chats: vec![chat("c1")],
            messages: vec![message("m2", "c1", "2026-12-02T18:01:00Z", "newer")],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: Some("2026-12-02T18:01:00Z".to_owned()),
            has_more: false,
            deleted_chat_ids: Vec::new(),
        };
        apply_sync(&cache, &sync).expect("sync");
        apply_sync(&cache, &sync).expect("sync again");
        assert_eq!(cache.load_all_messages("c1").expect("messages").len(), 1);
        assert_eq!(
            cache.cursor().expect("cursor").as_deref(),
            Some("2026-12-02T18:01:00Z")
        );
    }

    #[test]
    fn sync_removes_deleted_chats_and_their_messages() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("alias")).expect("chat");
        cache.upsert_chat(&chat("canon")).expect("chat");
        cache
            .upsert_message(&message("m1", "alias", "2026-12-02T18:00:00Z", "old"))
            .expect("message");
        let mut server = chat("canon");
        server.title = "Survivor".to_owned();
        let sync = SyncResponse {
            chats: vec![server],
            messages: Vec::new(),
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: Some("cursor-2".to_owned()),
            has_more: false,
            // Even if the server repeats an upserted id, upserts win.
            deleted_chat_ids: vec!["alias".to_owned(), "canon".to_owned()],
        };
        apply_sync(&cache, &sync).expect("sync");
        assert!(cache.get_chat("alias").expect("chat").is_none());
        assert!(cache
            .load_all_messages("alias")
            .expect("messages")
            .is_empty());
        let survivor = cache.get_chat("canon").expect("chat").expect("some");
        assert_eq!(survivor.title, "Survivor");
    }

    #[test]
    fn chat_deleted_ws_event_drops_cached_chat() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("alias")).expect("chat");
        cache
            .upsert_message(&message("m1", "alias", "2026-12-02T18:00:00Z", "old"))
            .expect("message");
        let event = WsEvent::ChatDeleted {
            chat_id: "alias".to_owned(),
            canonical_chat_id: Some("canon".to_owned()),
        };
        assert!(apply_ws_event(&cache, &event).expect("apply"));
        assert!(cache.get_chat("alias").expect("chat").is_none());
        assert!(cache
            .load_all_messages("alias")
            .expect("messages")
            .is_empty());
    }

    #[test]
    fn ws_echo_reconciles_optimistic_by_client_id() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut local = optimistic_message("c1", "hello", None, false);
        local.client_id = Some("client-1".to_owned());
        cache.upsert_message(&local).expect("local");
        let mut server = message("m1", "c1", "2026-12-02T18:00:01Z", "hello");
        server.client_id = Some("client-1".to_owned());
        apply_ws_event(&cache, &WsEvent::MessageNew(server)).expect("apply");
        let messages = cache.load_all_messages("c1").expect("messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].id, "m1");
    }

    #[test]
    fn ws_message_new_updates_cache() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let event = WsEvent::MessageNew(message("m1", "c1", "2026-12-02T18:00:00Z", "hi"));
        assert!(apply_ws_event(&cache, &event).expect("apply"));
        assert!(cache.get_message("m1").expect("get").is_some());
        // Applying again must not duplicate.
        apply_ws_event(&cache, &event).expect("apply");
        assert_eq!(cache.load_all_messages("c1").expect("messages").len(), 1);
    }

    #[test]
    fn receipt_updates_status() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:00Z", "hi"))
            .expect("message");
        let event = WsEvent::Receipt {
            chat_id: "c1".to_owned(),
            message_ids: vec!["m1".to_owned()],
            status: "read".to_owned(),
            timestamp: "2026-12-02T18:01:00Z".to_owned(),
        };
        apply_ws_event(&cache, &event).expect("apply");
        assert_eq!(
            cache.get_message("m1").expect("get").expect("some").status,
            "read"
        );
    }

    #[test]
    fn deleted_event_redacts_content() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .upsert_message(&message("m1", "c1", "2026-12-02T18:00:00Z", "secret"))
            .expect("message");
        let event = WsEvent::MessageDeleted {
            message_id: "m1".to_owned(),
            chat_id: "c1".to_owned(),
            deleted_at: "2026-12-02T18:02:00Z".to_owned(),
            deleted_reason: Some("revoked".to_owned()),
        };
        apply_ws_event(&cache, &event).expect("apply");
        let stored = cache.get_message("m1").expect("get").expect("some");
        assert!(stored.deleted);
        assert!(stored.text.is_none());
    }

    #[test]
    fn optimistic_message_reconciles() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let local = optimistic_message("c1", "hello", None, false);
        assert!(is_optimistic(&local));
        cache.upsert_message(&local).expect("local");

        let server = message("m1", "c1", "2026-12-02T18:00:01Z", "hello");
        reconcile_optimistic(&cache, &local.id, &server).expect("reconcile");

        let messages = cache.load_all_messages("c1").expect("messages");
        assert_eq!(messages.len(), 1);
        assert_eq!(messages[0].id, "m1");
        let chats = cache.load_chats().expect("chats");
        assert_eq!(
            chats[0].last_message.as_ref().map(|m| m.id.as_str()),
            Some("m1")
        );
    }

    #[test]
    fn accepted_pending_rows_are_stored_as_sent() {
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut dispatched = message("m1", "c1", "2026-12-02T18:00:01Z", "hello");
        dispatched.direction = "outgoing".to_owned();
        dispatched.status = "pending".to_owned();
        dispatched.remote_id = Some("wa-remote-1".to_owned());
        apply_ws_event(&cache, &WsEvent::MessageNew(dispatched.clone())).expect("ws");
        let stored = cache.get_message("m1").expect("get").expect("row");
        assert_eq!(stored.status, "sent");

        let local = optimistic_message("c1", "second", None, false);
        cache.upsert_message(&local).expect("local");
        let mut pending = message("m2", "c1", "2026-12-02T18:00:02Z", "second");
        pending.direction = "outgoing".to_owned();
        pending.status = "pending".to_owned();
        pending.remote_id = Some("wa-remote-2".to_owned());
        reconcile_optimistic(&cache, &local.id, &pending).expect("reconcile");
        let stored = cache.get_message("m2").expect("get").expect("row");
        assert_eq!(stored.status, "sent");
    }

    #[test]
    fn failed_optimistic_message_stays_visible() {
        let cache = Cache::open_in_memory().expect("cache");
        let local = optimistic_message("c1", "hello", None, false);
        cache.upsert_message(&local).expect("local");
        let failed = mark_optimistic_failed(&cache, &local.id)
            .expect("mark")
            .expect("some");
        assert_eq!(failed.status, "failed");
    }

    #[test]
    fn dedupe_keeps_latest() {
        let mut first = message("m1", "c1", "2026-12-02T18:00:00Z", "old");
        let mut second = message("m1", "c1", "2026-12-02T18:00:00Z", "new");
        first.status = "sent".to_owned();
        second.status = "read".to_owned();
        let deduped = dedupe_messages(vec![first, second]);
        assert_eq!(deduped.len(), 1);
        assert_eq!(deduped[0].status, "read");
    }

    #[test]
    fn preview_matches_server_rules() {
        assert_eq!(
            preview_for(Some(&message("m1", "c1", "2026-12-02T18:00:00Z", "hi"))).as_deref(),
            Some("hi")
        );
        let mut deleted = message("m2", "c1", "2026-12-02T18:00:00Z", "hi");
        deleted.deleted = true;
        deleted.text = None;
        assert_eq!(
            preview_for(Some(&deleted)).as_deref(),
            Some("Message deleted")
        );
    }
    #[test]
    fn failed_echo_keeps_optimistic_pending_mentions() {
        use crate::models::SyncResponse;
        let cache = Cache::open_in_memory().expect("cache");
        let mut optimistic = optimistic_message("c1", "@Anna hi", None, false);
        optimistic.client_id = Some("client-1".to_owned());
        optimistic.status = "failed".to_owned();
        optimistic.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "pending_mentions": ["p1"],
            "mention_all": true
        }));
        cache.upsert_message(&optimistic).expect("optimistic");
        let mut failed = message("m1", "c1", "2026-12-03T12:00:00Z", "@Anna hi");
        failed.client_id = Some("client-1".to_owned());
        failed.direction = "outgoing".to_owned();
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(serde_json::json!({"send_error": {"code": "timeout"}}));
        let sync = SyncResponse {
            chats: Vec::new(),
            messages: vec![failed],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: None,
            has_more: false,
            deleted_chat_ids: Vec::new(),
        };
        apply_sync(&cache, &sync).expect("sync");
        let stored = cache.get_message("m1").expect("get").expect("row");
        assert_eq!(stored.pending_mentions(), vec!["p1"]);
        assert!(stored.pending_mention_all());
        assert!(!stored.is_failed());
        assert!(crate::outbox::is_queued(&stored));
        assert_eq!(stored.status, "pending");
        assert!(!stored
            .raw_metadata
            .as_ref()
            .is_some_and(|m| m.get("send_error").is_some()));
    }

    #[test]
    fn sync_and_ws_requeue_unconfirmed_but_keep_permanent_and_dispatched_failures() {
        use crate::models::SyncResponse;
        let cache = Cache::open_in_memory().expect("cache");

        let mut unconfirmed = message("m1", "c1", "2026-12-27T10:00:00Z", "hi");
        unconfirmed.client_id = Some("client-u".to_owned());
        unconfirmed.direction = "outgoing".to_owned();
        unconfirmed.status = "failed".to_owned();
        unconfirmed.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "unconfirmed", "message": "no response", "at": "x" }
        }));
        let sync = SyncResponse {
            chats: Vec::new(),
            messages: vec![unconfirmed.clone()],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: None,
            has_more: false,
            deleted_chat_ids: Vec::new(),
        };
        apply_sync(&cache, &sync).expect("sync");
        let stored = cache.get_message("m1").expect("get").expect("row");
        assert_eq!(stored.status, "pending");
        assert!(crate::outbox::is_queued(&stored));
        assert!(crate::outbox::should_auto_retry(&stored));
        assert_eq!(stored.client_id.as_deref(), Some("client-u"));

        let mut permanent = message("m2", "c1", "2026-12-27T10:01:00Z", "bad");
        permanent.client_id = Some("client-p".to_owned());
        permanent.direction = "outgoing".to_owned();
        permanent.status = "failed".to_owned();
        permanent.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "http_400", "message": "bad", "at": "x" }
        }));
        apply_ws_event(&cache, &WsEvent::MessageNew(permanent.clone())).expect("ws");
        let stored = cache.get_message("m2").expect("get").expect("row");
        assert!(stored.is_failed());

        let mut dispatched = unconfirmed.clone();
        dispatched.id = "m3".to_owned();
        dispatched.client_id = Some("client-d".to_owned());
        dispatched.remote_id = Some("wa-remote-1".to_owned());
        apply_ws_event(&cache, &WsEvent::MessageUpdated(dispatched)).expect("ws");
        let stored = cache.get_message("m3").expect("get").expect("row");
        assert!(stored.is_failed());
        assert!(!crate::outbox::should_auto_retry(&stored));
    }

    #[test]
    fn cached_unconfirmed_rows_requeue_on_visibility() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut failed = message("m1", "c1", "2026-12-27T10:00:00Z", "hi");
        failed.client_id = Some("client-1".to_owned());
        failed.direction = "outgoing".to_owned();
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "unconfirmed", "message": "", "at": "x" }
        }));
        cache.upsert_message(&failed).expect("upsert");
        assert_eq!(requeue_retryable_outbox_failed(&cache).expect("requeue"), 1);
        let stored = cache.get_message("m1").expect("get").expect("row");
        assert_eq!(stored.status, "pending");
        assert!(crate::outbox::is_queued(&stored));
        assert!(crate::outbox::should_auto_retry(&stored));
        assert_eq!(requeue_retryable_outbox_failed(&cache).expect("again"), 0);
    }

    #[test]
    fn queued_and_permanent_outbox_transitions_persist_metadata() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut local = optimistic_message_in("c1", "hi", None, false, "local", None, None);
        local.client_id = Some("client-1".to_owned());
        local.raw_metadata = Some(serde_json::json!({
            "optimistic": true,
            "pending_mentions": ["p1"]
        }));
        cache.upsert_message(&local).expect("local");

        let queued = mark_outbox_queued(&cache, &local.id, "network_error")
            .expect("queue")
            .expect("row");
        assert_eq!(queued.status, "pending");
        assert!(crate::outbox::is_queued(&queued));
        assert!(crate::outbox::should_auto_retry(&queued));
        let stored = cache.get_message(&local.id).expect("get").expect("row");
        assert_eq!(stored.pending_mentions(), vec!["p1"]);
        assert!(stored.raw_metadata.as_ref().is_some_and(|m| m
            .get("outbox")
            .and_then(|o| o.get("queued"))
            .and_then(serde_json::Value::as_bool)
            == Some(true)));

        let failed = mark_outbox_failed(&cache, &local.id, "http_400")
            .expect("fail")
            .expect("row");
        assert_eq!(failed.status, "failed");
        assert!(!crate::outbox::is_queued(&failed));
        assert!(!crate::outbox::should_auto_retry(&failed));
        assert!(failed.raw_metadata.as_ref().is_some_and(|m| m
            .get("send_error")
            .and_then(|e| e.get("code"))
            .and_then(serde_json::Value::as_str)
            == Some("http_400")));
        let unsettled = cache.load_outgoing_unsettled_messages().expect("list");
        assert_eq!(unsettled.len(), 1);
    }

    #[test]
    fn paused_outbox_row_resumes_without_auto_retrying_while_paused() {
        let cache = Cache::open_in_memory().expect("cache");
        let mut local = optimistic_message_in("c1", "hi", None, false, "local", None, None);
        local.client_id = Some("client-1".to_owned());
        cache.upsert_message(&local).expect("local");

        let paused = mark_outbox_paused(&cache, &local.id, "locked")
            .expect("pause")
            .expect("row");
        assert!(crate::outbox::is_paused(&paused));
        assert!(!crate::outbox::is_queued(&paused));
        assert!(!crate::outbox::should_auto_retry(&paused));

        let resumed = resume_outbox_paused(&cache).expect("resume");
        assert_eq!(resumed, 1);
        let stored = cache.get_message(&local.id).expect("get").expect("row");
        assert!(!crate::outbox::is_paused(&stored));
        assert!(crate::outbox::is_queued(&stored));
        assert!(crate::outbox::should_auto_retry(&stored));
        assert_eq!(resume_outbox_paused(&cache).expect("resume again"), 0);
    }

    #[test]
    fn sync_and_ws_failed_echoes_preserve_paused_optimistic_rows() {
        use crate::models::{ChatWithLastMessage, SyncResponse};
        let cache = Cache::open_in_memory().expect("cache");
        cache.upsert_chat(&chat("c1")).expect("chat");
        let mut local = optimistic_message_in("c1", "queued", None, false, "local", None, None);
        local.client_id = Some("client-1".to_owned());
        cache.upsert_message(&local).expect("local");
        let paused = mark_outbox_paused(&cache, &local.id, "unauthorized")
            .expect("pause")
            .expect("row");
        assert!(crate::outbox::is_paused(&paused));

        let mut failed = message("m1", "c1", "2026-12-27T10:00:00Z", "queued");
        failed.client_id = Some("client-1".to_owned());
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "unauthorized", "message": "", "at": "x" }
        }));

        let sync = SyncResponse {
            chats: Vec::new(),
            messages: vec![failed.clone()],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: None,
            has_more: false,
            deleted_chat_ids: Vec::new(),
        };
        apply_sync(&cache, &sync).expect("sync");
        let stored = cache.load_all_messages("c1").expect("messages");
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].id, local.id);
        assert!(crate::outbox::is_paused(&stored[0]));

        apply_ws_event(&cache, &WsEvent::MessageNew(failed.clone())).expect("ws");
        let stored = cache.load_all_messages("c1").expect("messages");
        assert_eq!(stored.len(), 1);
        assert!(crate::outbox::is_paused(&stored[0]));

        let bootstrap = crate::models::BootstrapResponse {
            user: crate::models::User {
                id: "u1".to_owned(),
                username: "user".to_owned(),
                storage_mode: crate::models::StorageMode::Plain,
                created_at: "2026-12-27T10:00:00Z".to_owned(),
            },
            chats: vec![ChatWithLastMessage {
                chat: chat("c1"),
                last_message: Some(failed),
            }],
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: None,
            cursor: None,
            server_time: None,
        };
        apply_bootstrap(&cache, &bootstrap).expect("bootstrap");
        let stored = cache.load_all_messages("c1").expect("messages");
        assert_eq!(stored.len(), 1);
        assert!(crate::outbox::is_paused(&stored[0]));
        assert_eq!(resume_outbox_paused(&cache).expect("resume"), 1);
        let resumed = cache.get_message(&local.id).expect("get").expect("row");
        assert!(crate::outbox::is_queued(&resumed));
    }

    fn status_for(state: &str, connected: bool, updated_at: &str) -> WhatsAppStatus {
        WhatsAppStatus {
            state: state.to_owned(),
            connected,
            updated_at: updated_at.to_owned(),
            ..WhatsAppStatus::default()
        }
    }

    #[test]
    fn reconnecting_is_not_an_alarm_but_disconnected_is() {
        let connected = status_for("connected", true, "2026-12-30T10:00:00Z");
        for state in ["reconnecting", "connecting"] {
            let next = status_for(state, false, "2026-12-30T10:00:01Z");
            assert!(!status_went_down(Some(&connected), &next));
            assert!(!whatsapp_is_down(&next.state));
            assert!(crate::models::whatsapp_is_linked(&next.state));
        }
        let disconnected = status_for("disconnected", false, "2026-12-30T10:00:02Z");
        let error = status_for("error", false, "2026-12-30T10:00:03Z");
        assert!(status_went_down(Some(&connected), &disconnected));
        assert!(status_went_down(Some(&connected), &error));
        assert!(whatsapp_is_down(&disconnected.state));
    }

    #[test]
    fn stale_whatsapp_ws_event_is_ignored() {
        let cache = Cache::open_in_memory().expect("cache");
        let fresh = status_for("connected", true, "2026-12-30T10:00:10Z");
        cache.set_whatsapp_status(&fresh).expect("seed");

        let stale = status_for("disconnected", false, "2026-12-30T10:00:00Z");
        assert!(!apply_ws_event(&cache, &WsEvent::WhatsAppStatus(stale)).expect("stale"));
        assert_eq!(
            cache
                .whatsapp_status()
                .expect("status")
                .expect("some")
                .state,
            "connected"
        );

        let reconnecting = status_for("reconnecting", false, "2026-12-30T10:00:11Z");
        assert!(apply_ws_event(&cache, &WsEvent::WhatsAppStatus(reconnecting)).expect("new"));
        assert_eq!(
            cache
                .whatsapp_status()
                .expect("status")
                .expect("some")
                .state,
            "reconnecting"
        );

        let late_connected = status_for("connected", true, "2026-12-30T10:00:05Z");
        assert!(!apply_ws_event(&cache, &WsEvent::WhatsAppStatus(late_connected)).expect("late"));
        assert_eq!(
            cache
                .whatsapp_status()
                .expect("status")
                .expect("some")
                .state,
            "reconnecting"
        );
    }

    #[test]
    fn timestamp_orders_first_and_sequence_breaks_ties() {
        let mut current = status_for("connected", true, "2026-12-30T10:00:10Z");
        current.sequence = Some(4);
        let mut newer_time_stale_seq = status_for("reconnecting", false, "2026-12-30T10:00:20Z");
        newer_time_stale_seq.sequence = Some(3);
        assert!(!whatsapp_status_is_stale(&current, &newer_time_stale_seq));
        let mut older_time_higher_seq = status_for("reconnecting", false, "2026-12-30T09:00:00Z");
        older_time_higher_seq.sequence = Some(5);
        assert!(whatsapp_status_is_stale(&current, &older_time_higher_seq));
        let mut same_time_stale = reconnecting_at("2026-12-30T10:00:10Z");
        same_time_stale.sequence = Some(3);
        assert!(whatsapp_status_is_stale(&current, &same_time_stale));
        let mut same_time_newer = reconnecting_at("2026-12-30T10:00:10Z");
        same_time_newer.sequence = Some(5);
        assert!(!whatsapp_status_is_stale(&current, &same_time_newer));

        let legacy = WhatsAppStatus {
            state: "reconnecting".to_owned(),
            connected: false,
            updated_at: String::new(),
            ..WhatsAppStatus::default()
        };
        assert!(!whatsapp_status_is_stale(&current, &legacy));
    }

    fn reconnecting_at(updated_at: &str) -> WhatsAppStatus {
        status_for("reconnecting", false, updated_at)
    }

    #[test]
    fn sync_and_bootstrap_ignore_older_whatsapp_status() {
        let cache = Cache::open_in_memory().expect("cache");
        let fresh = status_for("connected", true, "2026-12-30T10:00:10Z");
        let mut bootstrap = bootstrap();
        bootstrap.whatsapp = Some(fresh.clone());
        apply_bootstrap(&cache, &bootstrap).expect("bootstrap");

        let stale = status_for("disconnected", false, "2026-12-30T10:00:00Z");
        let sync = SyncResponse {
            chats: Vec::new(),
            messages: Vec::new(),
            contacts: Vec::new(),
            accounts: Vec::new(),
            whatsapp: Some(stale),
            cursor: None,
            has_more: false,
            deleted_chat_ids: Vec::new(),
        };
        apply_sync(&cache, &sync).expect("sync");
        assert_eq!(
            cache
                .whatsapp_status()
                .expect("status")
                .expect("some")
                .state,
            "connected"
        );
    }

    fn account(id: &str, status: &str, updated_at: &str) -> BridgeAccount {
        BridgeAccount {
            id: id.to_owned(),
            source: "discord".to_owned(),
            display_name: "Studio".to_owned(),
            remote_account_id: None,
            status: status.to_owned(),
            last_error: None,
            capabilities: crate::models::Capabilities::for_source("discord"),
            created_at: "2026-12-02T18:00:00Z".to_owned(),
            updated_at: updated_at.to_owned(),
        }
    }

    #[test]
    fn stale_account_connection_event_is_ignored() {
        let cache = Cache::open_in_memory().expect("cache");
        cache
            .replace_accounts(&[account("a1", "connected", "2026-12-30T10:00:10Z")])
            .expect("seed");

        let stale = WsEvent::AccountConnection {
            account_id: "a1".to_owned(),
            status: "disconnected".to_owned(),
            last_error: None,
            updated_at: Some("2026-12-30T10:00:00Z".to_owned()),
        };
        assert!(!apply_ws_event(&cache, &stale).expect("stale"));
        let stored = cache.load_accounts().expect("load");
        assert_eq!(stored[0].status, "connected");

        let fresh = WsEvent::AccountConnection {
            account_id: "a1".to_owned(),
            status: "reconnecting".to_owned(),
            last_error: None,
            updated_at: Some("2026-12-30T10:00:11Z".to_owned()),
        };
        assert!(apply_ws_event(&cache, &fresh).expect("fresh"));
        let stored = cache.load_accounts().expect("load");
        assert_eq!(stored[0].status, "reconnecting");
        assert_eq!(stored[0].updated_at, "2026-12-30T10:00:11Z");
    }
}
