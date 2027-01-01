//! Pure private-reply gating, draft persistence and fallback copy.
//!
//! The server owns the group→DM peer resolver and the native cross-chat quote.
//! Everything here is deterministic: whether the action may be offered, what
//! quote card the composer shows, how the draft survives the outbox/retry path
//! in message metadata, and how a legacy/unsupported server falls back without
//! baking a raw `>` prefix into the sent text.

use ppipac_desktop_core::error::CoreError;
use ppipac_desktop_core::models::{
    Capabilities, Capability, Chat, Message, MessageReplyMedia, MessageReplyPreview,
};
use ppipac_desktop_core::sender::is_person_jid;
use serde_json::Value;

use super::reply_quote;

/// Message metadata key carrying the private-reply draft through the cache,
/// offline outbox and retry path.
pub const PRIVATE_REPLY_META_KEY: &str = "desktop_private_reply";

pub const UNSUPPORTED_OPEN_COPY: &str =
    "This source doesn't support private replies from this chat.";
pub const FALLBACK_TOAST: &str =
    "Private reply isn't supported here. Sending it as a normal message.";

const MAX_SENDER_NAME: usize = 80;
const MAX_GROUP_TITLE: usize = 80;
const MAX_SNIPPET: usize = 140;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrivateReplyDraft {
    pub source_chat_id: String,
    pub source_chat_title: String,
    pub source_sender_id: String,
    pub source_sender_name: String,
    pub source_message_id: String,
    pub source_kind: String,
    pub source_media_kind: Option<String>,
    pub source_text_snapshot: Option<String>,
    pub source_view_once: bool,
    pub source_remote_id: Option<String>,
}

/// Why the "Reply privately" action cannot be offered, or `None` when it can.
/// Mirrors the server/mobile gate: only a live incoming message from another
/// person in a group whose source advertises `private_reply`.
#[must_use]
pub fn private_reply_unavailable_reason(
    capabilities: &Capabilities,
    chat_kind: &str,
    source: &str,
    message: &Message,
    self_id: Option<&str>,
) -> Option<&'static str> {
    if chat_kind != "group" {
        return Some("not_group");
    }
    if message.deleted || message.kind == "system" {
        return Some("deleted");
    }
    if message.direction != "incoming" || message.is_outgoing() {
        return Some("not_incoming");
    }
    let sender = message.sender_id.trim();
    if sender.is_empty() {
        return Some("missing_sender");
    }
    if self_id.is_some_and(|self_id| !self_id.trim().is_empty() && sender == self_id.trim()) {
        return Some("self");
    }
    if source != "whatsapp"
        || !capabilities.allows(Capability::PrivateReply)
        || !capabilities.private_reply
    {
        return Some("unsupported_source");
    }
    if !is_person_jid(sender) {
        return Some("not_person");
    }
    None
}

#[must_use]
pub fn can_reply_privately(
    capabilities: &Capabilities,
    chat_kind: &str,
    source: &str,
    message: &Message,
    self_id: Option<&str>,
) -> bool {
    private_reply_unavailable_reason(capabilities, chat_kind, source, message, self_id).is_none()
}

fn sanitize_line(value: &str, limit: usize) -> String {
    let cleaned: String = value
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.chars().count() <= limit {
        collapsed
    } else {
        let mut out: String = collapsed.chars().take(limit.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

fn sanitize_snippet(value: &str) -> String {
    sanitize_line(value, MAX_SNIPPET)
}

fn media_placeholder(kind: Option<&str>) -> &'static str {
    match kind.unwrap_or("") {
        "image" => "Photo",
        "video" => "Video",
        "audio" | "voice" => "Voice message",
        "document" => "Document",
        "sticker" => "Sticker",
        "poll" => "Poll",
        "call" => "Call",
        _ => "Attachment",
    }
}

impl PrivateReplyDraft {
    /// Capture the source group message snapshot before navigating to the DM.
    /// Returns `None` for an unusable source (no ids, deleted or system row).
    #[must_use]
    pub fn from_message(message: &Message, chat: &Chat, sender_name: String) -> Option<Self> {
        let source_chat_id = chat.id.trim();
        let source_message_id = message.id.trim();
        let source_sender_id = message.sender_id.trim();
        if source_chat_id.is_empty()
            || source_message_id.is_empty()
            || source_sender_id.is_empty()
            || message.deleted
            || message.kind == "system"
        {
            return None;
        }
        let source_kind = message.kind.trim().to_owned();
        let source_media_kind = message.media.as_ref().map(|media| media.kind.clone());
        let sender_name = if sender_name.trim().is_empty() {
            "Unknown member".to_owned()
        } else {
            sanitize_line(&sender_name, MAX_SENDER_NAME)
        };
        // View-once content is never copied into the draft quote.
        let source_text_snapshot = if message.view_once {
            Some(reply_quote::view_once_label(Some(&source_kind)).to_owned())
        } else {
            message.text.as_deref().and_then(|text| {
                let sanitized = sanitize_snippet(text);
                (!sanitized.is_empty()).then_some(sanitized)
            })
        };
        Some(Self {
            source_chat_id: source_chat_id.to_owned(),
            source_chat_title: sanitize_line(&chat.title, MAX_GROUP_TITLE),
            source_sender_id: source_sender_id.to_owned(),
            source_sender_name: sender_name,
            source_message_id: source_message_id.to_owned(),
            source_kind,
            source_media_kind,
            source_text_snapshot,
            source_view_once: message.view_once,
            source_remote_id: message.remote_id.clone(),
        })
    }

    #[must_use]
    pub fn author_label(&self) -> String {
        let sender = sanitize_line(&self.source_sender_name, MAX_SENDER_NAME);
        let sender = if sender.is_empty() {
            "Unknown member".to_owned()
        } else {
            sender
        };
        let group = sanitize_line(&self.source_chat_title, MAX_GROUP_TITLE);
        if group.is_empty() || group == sender {
            sender
        } else {
            format!("{sender} · {group}")
        }
    }

    #[must_use]
    pub fn snippet(&self) -> String {
        if self.source_view_once {
            return reply_quote::view_once_label(Some(&self.source_kind)).to_owned();
        }
        if let Some(text) = self.source_text_snapshot.as_deref() {
            let sanitized = sanitize_snippet(text);
            if !sanitized.is_empty() {
                return sanitized;
            }
        }
        media_placeholder(
            self.source_media_kind
                .as_deref()
                .or(Some(self.source_kind.as_str())),
        )
        .to_owned()
    }

    /// Hydrated-looking preview used for the optimistic bubble while the send
    /// is queued/offline and before the server echoes the real cross-chat quote.
    #[must_use]
    pub fn reply_preview(&self) -> MessageReplyPreview {
        let text = if self.source_view_once {
            Some(reply_quote::view_once_label(Some(&self.source_kind)).to_owned())
        } else {
            self.source_text_snapshot.clone()
        };
        MessageReplyPreview {
            id: Some(self.source_message_id.clone()),
            direction: Some("incoming".to_owned()),
            sender_id: Some(self.source_sender_id.clone()),
            sender_name: Some(self.source_sender_name.clone()),
            kind: Some(self.source_kind.clone()),
            text,
            media: self
                .source_media_kind
                .as_ref()
                .map(|kind| MessageReplyMedia {
                    kind: kind.clone(),
                    mime_type: None,
                    width: None,
                    height: None,
                }),
            deleted: false,
            created_at: None,
            private_reply: true,
            source_chat_id: Some(self.source_chat_id.clone()),
            source_chat_title: Some(self.source_chat_title.clone()),
            source_sender_name: Some(self.source_sender_name.clone()),
            source_sender_id: Some(self.source_sender_id.clone()),
            source_message_id: Some(self.source_message_id.clone()),
            source_remote_id: self.source_remote_id.clone(),
            source_kind: Some(self.source_kind.clone()),
            source_text_snapshot: self.source_text_snapshot.clone(),
        }
    }

    #[must_use]
    pub fn metadata_value(&self) -> Value {
        serde_json::json!({
            "source_chat_id": &self.source_chat_id,
            "source_chat_title": &self.source_chat_title,
            "source_sender_id": &self.source_sender_id,
            "source_sender_name": &self.source_sender_name,
            "source_message_id": &self.source_message_id,
            "source_kind": &self.source_kind,
            "source_media_kind": &self.source_media_kind,
            "source_text_snapshot": &self.source_text_snapshot,
            "source_view_once": self.source_view_once,
            "source_remote_id": &self.source_remote_id,
        })
    }

    #[must_use]
    pub fn from_metadata(metadata: Option<&Value>) -> Option<Self> {
        let value = metadata?.get(PRIVATE_REPLY_META_KEY)?;
        if !value.is_object() {
            return None;
        }
        let text = |key: &str| -> String {
            value
                .get(key)
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim()
                .to_owned()
        };
        let optional = |key: &str| -> Option<String> {
            value
                .get(key)
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned)
        };
        let draft = Self {
            source_chat_id: text("source_chat_id"),
            source_chat_title: text("source_chat_title"),
            source_sender_id: text("source_sender_id"),
            source_sender_name: text("source_sender_name"),
            source_message_id: text("source_message_id"),
            source_kind: text("source_kind"),
            source_media_kind: optional("source_media_kind"),
            source_text_snapshot: optional("source_text_snapshot"),
            source_view_once: value
                .get("source_view_once")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            source_remote_id: optional("source_remote_id"),
        };
        if draft.source_message_id.is_empty()
            || draft.source_chat_id.is_empty()
            || draft.source_sender_id.is_empty()
        {
            return None;
        }
        Some(draft)
    }

    #[must_use]
    pub fn from_message_metadata(message: &Message) -> Option<Self> {
        Self::from_metadata(message.raw_metadata.as_ref())
    }

    #[must_use]
    pub fn private_reply_message_id(&self) -> &str {
        self.source_message_id.as_str()
    }

    /// Clean one-line fallback quote used when a server/bridge rejects native
    /// private replies. Matches mobile/web copy and never emits `>` literals.
    #[must_use]
    pub fn fallback_line(&self) -> String {
        let sender = sanitize_line(&self.source_sender_name, MAX_SENDER_NAME);
        let sender = if sender.is_empty() {
            "Group member".to_owned()
        } else {
            sender
        };
        let group = sanitize_line(&self.source_chat_title, MAX_GROUP_TITLE);
        let snippet = self.snippet();
        if group.is_empty() || group == sender {
            format!("↪︎ {sender}: {snippet}")
        } else {
            format!("↪︎ {sender} ({group}): {snippet}")
        }
    }

    /// Prefix the body with the fallback quote exactly once. Keeps the user's
    /// draft intact after it and avoids the legacy raw `>` prefix.
    #[must_use]
    pub fn fallback_text(&self, original: &str) -> String {
        let line = self.fallback_line();
        let body = original.trim();
        if body.is_empty() {
            return line;
        }
        if body.starts_with(&line) {
            return body.to_owned();
        }
        format!("{line}\n\n{body}")
    }
}

/// Friendly copy for a failed resolver request; keeps the source chat and
/// draft untouched.
#[must_use]
pub fn open_error_copy(error: &CoreError) -> String {
    match error {
        CoreError::UnsupportedCapability(_) => UNSUPPORTED_OPEN_COPY.to_owned(),
        CoreError::Conflict { code, message, .. }
            if matches!(
                code.as_str(),
                "private_reply_unsupported" | "unsupported_capability" | "unsupported_source"
            ) =>
        {
            let _ = message;
            UNSUPPORTED_OPEN_COPY.to_owned()
        }
        CoreError::Conflict { code, message, .. } if code == "cannot_open_direct" => {
            if message.trim().is_empty() {
                "This message can't start a private chat.".to_owned()
            } else {
                message.clone()
            }
        }
        CoreError::Http {
            status: 400 | 404,
            message,
            ..
        } => {
            if message.trim().is_empty() {
                "This message can't start a private chat.".to_owned()
            } else {
                message.clone()
            }
        }
        CoreError::NotFound => "That message is no longer available.".to_owned(),
        _ => error.user_message(),
    }
}

/// True when the send endpoint rejected the native `private_reply_message_id`.
#[must_use]
pub fn send_unsupported_code(code: &str) -> bool {
    let code = code.trim().to_ascii_lowercase();
    code == "unsupported_capability"
        || code.contains("private_reply")
        || code.contains("private-reply")
}

#[cfg(test)]
mod tests {
    use super::*;
    use ppipac_desktop_core::models::MediaRef;

    fn chat(kind: &str, source: &str) -> Chat {
        serde_json::from_value(serde_json::json!({
            "id": "group-1",
            "title": "Studio",
            "kind": kind,
            "source": source
        }))
        .expect("chat")
    }

    fn group_message(direction: &str) -> Message {
        serde_json::from_value(serde_json::json!({
            "id": "gm-1",
            "chat_id": "group-1",
            "sender_id": "alice@s.whatsapp.net",
            "direction": direction,
            "kind": "text",
            "text": "group secret",
            "timestamp": "2026-12-03T12:00:00Z",
            "source": "whatsapp"
        }))
        .expect("message")
    }

    #[test]
    fn gate_allows_only_live_incoming_group_whatsapp_person_messages() {
        let caps = Capabilities::for_source("whatsapp");
        let message = group_message("incoming");
        assert!(can_reply_privately(
            &caps,
            "group",
            "whatsapp",
            &message,
            Some("me")
        ));

        assert_eq!(
            private_reply_unavailable_reason(&caps, "direct", "whatsapp", &message, Some("me")),
            Some("not_group")
        );
        let outgoing = group_message("outgoing");
        assert_eq!(
            private_reply_unavailable_reason(&caps, "group", "whatsapp", &outgoing, Some("me")),
            Some("not_incoming")
        );
        let mut deleted = message.clone();
        deleted.deleted = true;
        assert_eq!(
            private_reply_unavailable_reason(&caps, "group", "whatsapp", &deleted, Some("me")),
            Some("deleted")
        );
        let mut system = message.clone();
        system.kind = "system".to_owned();
        assert_eq!(
            private_reply_unavailable_reason(&caps, "group", "whatsapp", &system, Some("me")),
            Some("deleted")
        );
        assert_eq!(
            private_reply_unavailable_reason(
                &caps,
                "group",
                "whatsapp",
                &message,
                Some("alice@s.whatsapp.net")
            ),
            Some("self")
        );
        let mut empty = message.clone();
        empty.sender_id.clear();
        assert_eq!(
            private_reply_unavailable_reason(&caps, "group", "whatsapp", &empty, Some("me")),
            Some("missing_sender")
        );
        let mut group_jid = message.clone();
        group_jid.sender_id = "12345@g.us".to_owned();
        assert_eq!(
            private_reply_unavailable_reason(&caps, "group", "whatsapp", &group_jid, Some("me")),
            Some("not_person")
        );

        let telegram = Capabilities::for_source("telegram");
        assert_eq!(
            private_reply_unavailable_reason(&telegram, "group", "telegram", &message, Some("me")),
            Some("unsupported_source")
        );
        let mut disabled = caps;
        disabled.private_reply = false;
        assert_eq!(
            private_reply_unavailable_reason(&disabled, "group", "whatsapp", &message, Some("me")),
            Some("unsupported_source")
        );
    }

    #[test]
    fn draft_sanitizes_metadata_and_builds_quote_preview() {
        let mut message = group_message("incoming");
        message.raw_metadata = Some(serde_json::json!({
            "desktop_sender_name": "Alice"
        }));
        let group = chat("group", "whatsapp");
        let draft = PrivateReplyDraft::from_message(&message, &group, "Alice\nAdmin".to_owned())
            .expect("draft");
        assert_eq!(draft.author_label(), "Alice Admin · Studio");
        assert_eq!(draft.snippet(), "group secret");
        assert_eq!(draft.private_reply_message_id(), "gm-1");

        let metadata = serde_json::json!({ PRIVATE_REPLY_META_KEY: draft.metadata_value() });
        let restored = PrivateReplyDraft::from_metadata(Some(&metadata)).expect("restored");
        assert_eq!(restored, draft);
        let preview = restored.reply_preview();
        assert!(preview.is_private_reply());
        assert_eq!(preview.source_chat_id.as_deref(), Some("group-1"));
        assert_eq!(preview.source_sender_name.as_deref(), Some("Alice Admin"));
        assert_eq!(
            preview.source_text_snapshot.as_deref(),
            Some("group secret")
        );
        assert_eq!(
            PrivateReplyDraft::from_message_metadata(&Message {
                raw_metadata: Some(metadata),
                ..message.clone()
            }),
            Some(draft.clone())
        );

        // Merged metadata keeps the draft alongside outbox markers.
        let combined = serde_json::json!({
            PRIVATE_REPLY_META_KEY: draft.metadata_value(),
            "outbox": { "queued": true }
        });
        assert_eq!(
            PrivateReplyDraft::from_metadata(Some(&combined)),
            Some(draft.clone())
        );
    }

    #[test]
    fn draft_redacts_view_once_and_labels_media() {
        let mut view_once = group_message("incoming");
        view_once.view_once = true;
        view_once.kind = "image".to_owned();
        view_once.text = Some("secret caption".to_owned());
        let draft = PrivateReplyDraft::from_message(
            &view_once,
            &chat("group", "whatsapp"),
            "Alice".to_owned(),
        )
        .expect("draft");
        assert_eq!(draft.snippet(), "View-once photo");
        assert!(!draft.snippet().contains("secret caption"));
        assert_eq!(
            draft.reply_preview().text.as_deref(),
            Some("View-once photo")
        );

        let mut voice = group_message("incoming");
        voice.kind = "audio".to_owned();
        voice.text = None;
        voice.media = Some(MediaRef {
            id: "m1".to_owned(),
            kind: "audio".to_owned(),
            mime_type: "audio/ogg".to_owned(),
            file_name: None,
            size_bytes: 1,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: false,
            voice_note: true,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        let draft =
            PrivateReplyDraft::from_message(&voice, &chat("group", "whatsapp"), "Alice".to_owned())
                .expect("voice draft");
        assert_eq!(draft.snippet(), "Voice message");
    }

    #[test]
    fn fallback_text_is_clean_and_has_no_raw_blockquote_marker() {
        let message = group_message("incoming");
        let draft = PrivateReplyDraft::from_message(
            &message,
            &chat("group", "whatsapp"),
            "Alice".to_owned(),
        )
        .expect("draft");
        let fallback = draft.fallback_text("  my answer  ");
        assert_eq!(fallback, "↪︎ Alice (Studio): group secret\n\nmy answer");
        assert!(!fallback.contains("> "));
        assert!(!fallback.starts_with('>'));
        assert_eq!(draft.fallback_text(""), "↪︎ Alice (Studio): group secret");
        assert_eq!(
            draft.fallback_text(&draft.fallback_line()),
            draft.fallback_line()
        );
    }

    #[test]
    fn open_errors_map_to_friendly_copy() {
        assert_eq!(
            open_error_copy(&CoreError::UnsupportedCapability("no".to_owned())),
            UNSUPPORTED_OPEN_COPY
        );
        assert_eq!(
            open_error_copy(&CoreError::Conflict {
                code: "private_reply_unsupported".to_owned(),
                message: "raw".to_owned()
            }),
            UNSUPPORTED_OPEN_COPY
        );
        assert_eq!(
            open_error_copy(&CoreError::Http {
                status: 400,
                code: "cannot_open_direct".to_owned(),
                message: "you cannot open a private chat with yourself".to_owned()
            }),
            "you cannot open a private chat with yourself"
        );
        assert_eq!(
            open_error_copy(&CoreError::NotFound),
            "That message is no longer available."
        );
        assert!(send_unsupported_code("private_reply_unsupported"));
        assert!(send_unsupported_code("unsupported_capability"));
        assert!(!send_unsupported_code("network_error"));
    }
}
