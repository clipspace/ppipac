//! Pure reply-quote resolution and bounded lazy context planning.

use std::collections::HashSet;

use ppipac_desktop_core::models::{Message, MessageReplyMedia, MessageReplyPreview};

const REPLY_TEXT_MAX: usize = 140;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplyQuote {
    /// Author label ("You", a contact name, or "Them"); empty when redacted.
    pub author: String,
    pub snippet: String,
    pub timestamp: Option<String>,
    /// Loaded/local id the quote can jump to, when known.
    pub target_id: Option<String>,
    pub deleted: bool,
    /// True when only the honest "earlier message" placeholder is available.
    pub placeholder: bool,
}

impl ReplyQuote {
    #[must_use]
    pub fn display_text(&self) -> String {
        if self.author.is_empty() {
            self.snippet.clone()
        } else {
            format!("{} · {}", self.author, self.snippet)
        }
    }
}

fn clean_text(value: Option<&str>) -> Option<String> {
    let trimmed = value?.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_owned())
    }
}

fn truncate_chars(value: &str, limit: usize) -> String {
    let mut chars = value.chars();
    let mut out = String::new();
    for _ in 0..limit {
        let Some(character) = chars.next() else {
            return value.to_owned();
        };
        out.push(character);
    }
    if chars.next().is_some() {
        out.push('…');
    }
    out
}

fn bounded_snippet(value: &str) -> String {
    let collapsed = value.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&collapsed, REPLY_TEXT_MAX)
}

#[must_use]
pub fn view_once_label(kind: Option<&str>) -> &'static str {
    match kind {
        Some("image") => "View-once photo",
        Some("video") => "View-once video",
        Some("audio" | "voice") => "View-once audio",
        _ => "View-once media",
    }
}

fn media_label(kind: &str) -> &'static str {
    match kind {
        "image" => "Photo",
        "video" => "Video",
        "audio" | "voice" => "Voice message",
        "document" => "Document",
        "sticker" => "Sticker",
        _ => "Attachment",
    }
}

fn kind_label(kind: &str) -> &'static str {
    match kind {
        "text" => "Message",
        "image" => "Photo",
        "video" => "Video",
        "audio" | "voice" => "Voice message",
        "document" => "Document",
        "sticker" => "Sticker",
        "poll" => "Poll",
        "call" => "Call",
        "system" => "Notice",
        _ => "Attachment",
    }
}

/// Build the same bounded, redacted preview the server hydrates, for targets
/// already known on the client (older servers, cache, lazy context).
#[must_use]
pub fn preview_from_message(message: &Message) -> MessageReplyPreview {
    if message.deleted {
        return MessageReplyPreview {
            id: Some(message.id.clone()),
            direction: None,
            sender_id: None,
            sender_name: None,
            kind: None,
            text: None,
            media: None,
            deleted: true,
            created_at: Some(message.timestamp.clone()),
        };
    }
    if message.view_once {
        return MessageReplyPreview {
            id: Some(message.id.clone()),
            direction: Some(message.direction.clone()),
            sender_id: Some(message.sender_id.clone()).filter(|id| !id.trim().is_empty()),
            sender_name: None,
            kind: Some(message.kind.clone()),
            text: Some(view_once_label(Some(&message.kind)).to_owned()),
            media: None,
            deleted: false,
            created_at: Some(message.timestamp.clone()),
        };
    }
    let media = message.media.as_ref().map(|media| MessageReplyMedia {
        kind: media.kind.clone(),
        mime_type: Some(media.mime_type.clone()),
        width: media.width,
        height: media.height,
    });
    MessageReplyPreview {
        id: Some(message.id.clone()),
        direction: Some(message.direction.clone()),
        sender_id: Some(message.sender_id.clone()).filter(|id| !id.trim().is_empty()),
        sender_name: None,
        kind: Some(message.kind.clone()),
        text: clean_text(message.text.as_deref()).map(|text| bounded_snippet(&text)),
        media,
        deleted: false,
        created_at: Some(message.timestamp.clone()),
    }
}

fn quote_from_preview(
    preview: &MessageReplyPreview,
    target_id_override: Option<String>,
) -> ReplyQuote {
    let target_id = preview.id.clone().or(target_id_override);
    if preview.deleted {
        return ReplyQuote {
            author: String::new(),
            snippet: "Message deleted".to_owned(),
            timestamp: preview.created_at.clone(),
            target_id,
            deleted: true,
            placeholder: false,
        };
    }
    let author = if preview.direction.as_deref() == Some("outgoing") {
        "You".to_owned()
    } else if let Some(name) = clean_text(preview.sender_name.as_deref()) {
        name
    } else {
        "Them".to_owned()
    };
    let snippet = if let Some(text) = clean_text(preview.text.as_deref()) {
        bounded_snippet(&text)
    } else if let Some(media) = &preview.media {
        media_label(&media.kind).to_owned()
    } else if let Some(kind) = preview.kind.as_deref() {
        kind_label(kind).to_owned()
    } else {
        "Attachment".to_owned()
    };
    ReplyQuote {
        author,
        snippet,
        timestamp: preview.created_at.clone(),
        target_id,
        deleted: false,
        placeholder: false,
    }
}

/// Prefer the server-hydrated preview, then a loaded/cached/fetched target,
/// then an honest placeholder while unavailable or loading.
#[must_use]
pub fn resolve_reply_quote(
    message: &Message,
    loaded: Option<&Message>,
    cached: Option<&Message>,
    fetched: Option<&Message>,
) -> ReplyQuote {
    let target = loaded.or(cached).or(fetched);
    if let Some(preview) = &message.reply {
        return quote_from_preview(preview, target.map(|target| target.id.clone()));
    }
    if let Some(target) = target {
        return quote_from_preview(&preview_from_message(target), Some(target.id.clone()));
    }
    ReplyQuote {
        author: "Earlier message".to_owned(),
        snippet: "This reply points to a message outside the loaded history.".to_owned(),
        timestamp: None,
        target_id: None,
        deleted: false,
        placeholder: true,
    }
}

/// Select unique reply targets that have no hydrated preview, are not in the
/// loaded page, and were not already requested during this chat session.
/// Preserves message order and returns at most `limit` ids.
#[must_use]
pub fn plan_reply_context_targets(
    messages: &[Message],
    requested: &HashSet<String>,
    limit: usize,
) -> Vec<String> {
    if limit == 0 {
        return Vec::new();
    }
    let loaded_ids: HashSet<&str> = messages.iter().map(|message| message.id.as_str()).collect();
    let mut result = Vec::new();
    let mut queued = HashSet::new();
    for message in messages {
        if result.len() >= limit {
            break;
        }
        let Some(target_id) = message.reply_to.as_deref() else {
            continue;
        };
        if message.reply.is_some()
            || loaded_ids.contains(target_id)
            || requested.contains(target_id)
            || queued.contains(target_id)
            || target_id.starts_with("local:")
        {
            continue;
        }
        queued.insert(target_id.to_owned());
        result.push(target_id.to_owned());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use ppipac_desktop_core::models::MediaRef;

    fn message(id: &str, text: Option<&str>) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: "c1".to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: text.map(str::to_owned),
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-03T12:00:00Z".to_owned(),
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
            source: "local".to_owned(),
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

    fn preview(overrides: impl FnOnce(&mut MessageReplyPreview)) -> MessageReplyPreview {
        let mut preview = MessageReplyPreview {
            id: Some("target".to_owned()),
            direction: Some("incoming".to_owned()),
            sender_id: Some("alice".to_owned()),
            sender_name: Some("Alice".to_owned()),
            kind: Some("text".to_owned()),
            text: Some("Original".to_owned()),
            media: None,
            deleted: false,
            created_at: Some("2026-12-03T11:00:00Z".to_owned()),
        };
        overrides(&mut preview);
        preview
    }

    #[test]
    fn prefers_hydrated_preview_over_loaded_target() {
        let mut reply = message("reply", Some("my answer"));
        reply.reply_to = Some("target".to_owned());
        reply.reply = Some(preview(|p| {
            p.direction = Some("outgoing".to_owned());
            p.sender_name = None;
            p.text = Some("Preview text".to_owned());
        }));
        let loaded = message("target", Some("Loaded text"));
        let quote = resolve_reply_quote(&reply, Some(&loaded), None, None);
        assert_eq!(quote.author, "You");
        assert_eq!(quote.snippet, "Preview text");
        assert_eq!(quote.target_id.as_deref(), Some("target"));
        assert!(!quote.placeholder);
    }

    #[test]
    fn names_sender_and_redacts_deleted_and_view_once() {
        let mut reply = message("reply", Some("answer"));
        reply.reply_to = Some("target".to_owned());
        reply.reply = Some(preview(|_| {}));
        let quote = resolve_reply_quote(&reply, None, None, None);
        assert_eq!(quote.display_text(), "Alice · Original");

        reply.reply = Some(preview(|p| {
            p.direction = None;
            p.sender_id = None;
            p.sender_name = None;
            p.kind = None;
            p.text = Some("secret".to_owned());
            p.deleted = true;
        }));
        let deleted = resolve_reply_quote(&reply, None, None, None);
        assert_eq!(deleted.author, "");
        assert_eq!(deleted.snippet, "Message deleted");
        assert!(deleted.deleted);
        assert!(!deleted.snippet.contains("secret"));

        reply.reply = Some(preview(|p| {
            p.kind = Some("image".to_owned());
            p.text = Some("View-once photo".to_owned());
            p.media = None;
        }));
        let once = resolve_reply_quote(&reply, None, None, None);
        assert_eq!(once.snippet, "View-once photo");
    }

    #[test]
    fn falls_back_to_media_label_and_loaded_target() {
        let mut reply = message("reply", Some("answer"));
        reply.reply_to = Some("target".to_owned());
        reply.reply = Some(preview(|p| {
            p.text = None;
            p.media = Some(MessageReplyMedia {
                kind: "image".to_owned(),
                mime_type: Some("image/jpeg".to_owned()),
                width: Some(800),
                height: Some(600),
            });
        }));
        assert_eq!(
            resolve_reply_quote(&reply, None, None, None).snippet,
            "Photo"
        );

        reply.reply = None;
        let mut loaded = message("target", None);
        loaded.kind = "image".to_owned();
        loaded.media = Some(MediaRef {
            id: "m1".to_owned(),
            kind: "image".to_owned(),
            mime_type: "image/jpeg".to_owned(),
            file_name: Some("photo.jpg".to_owned()),
            size_bytes: 10,
            width: Some(1),
            height: Some(1),
            duration_ms: None,
            thumbnail_available: true,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        });
        let quote = resolve_reply_quote(&reply, Some(&loaded), None, None);
        assert_eq!(quote.author, "Them");
        assert_eq!(quote.snippet, "Photo");
        assert_eq!(quote.target_id.as_deref(), Some("target"));
    }

    #[test]
    fn uses_cached_or_fetched_target_before_placeholder() {
        let mut reply = message("reply", Some("answer"));
        reply.reply_to = Some("target".to_owned());
        let placeholder = resolve_reply_quote(&reply, None, None, None);
        assert!(placeholder.placeholder);
        assert_eq!(placeholder.author, "Earlier message");

        let mut fetched = message("target", Some("Fetched context"));
        fetched.direction = "outgoing".to_owned();
        let quote = resolve_reply_quote(&reply, None, None, Some(&fetched));
        assert_eq!(quote.display_text(), "You · Fetched context");
        assert!(!quote.placeholder);
    }

    #[test]
    fn preview_from_message_redacts_deleted_and_view_once() {
        let mut deleted = message("m1", Some("secret"));
        deleted.deleted = true;
        let preview = preview_from_message(&deleted);
        assert!(preview.deleted);
        assert_eq!(preview.text, None);
        assert_eq!(preview.media, None);

        let mut once = message("m2", Some("caption"));
        once.view_once = true;
        once.kind = "image".to_owned();
        let preview = preview_from_message(&once);
        assert_eq!(preview.text.as_deref(), Some("View-once photo"));
        assert_eq!(preview.media, None);
        assert_eq!(preview.sender_name, None);
    }

    #[test]
    fn plan_targets_dedupes_bounds_and_skips_known_sources() {
        let mut messages = Vec::new();
        let mut first = message("m1", Some("a"));
        first.reply_to = Some("a".to_owned());
        messages.push(first);
        let mut duplicate = message("m2", Some("b"));
        duplicate.reply_to = Some("a".to_owned());
        messages.push(duplicate);
        let mut hydrated = message("m3", Some("c"));
        hydrated.reply_to = Some("b".to_owned());
        hydrated.reply = Some(preview(|_| {}));
        messages.push(hydrated);
        let mut loaded = message("m4", Some("d"));
        loaded.reply_to = Some("m5".to_owned());
        messages.push(loaded);
        messages.push(message("m5", Some("loaded")));
        let mut requested = message("m6", Some("e"));
        requested.reply_to = Some("requested".to_owned());
        messages.push(requested);
        let mut local = message("m7", Some("f"));
        local.reply_to = Some("local:temp".to_owned());
        messages.push(local);
        let mut next = message("m8", Some("g"));
        next.reply_to = Some("c-target".to_owned());
        messages.push(next);
        let mut last = message("m9", Some("h"));
        last.reply_to = Some("d-target".to_owned());
        messages.push(last);

        let mut seen = HashSet::new();
        seen.insert("requested".to_owned());
        assert_eq!(
            plan_reply_context_targets(&messages, &seen, 2),
            vec!["a".to_owned(), "c-target".to_owned()]
        );
        assert!(plan_reply_context_targets(&messages, &seen, 0).is_empty());
    }
}
