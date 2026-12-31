//! Share payloads and desktop clipboard fallback.
//!
//! Desktop Linux has no native OS share sheet in this build, so Share copies a
//! deterministic, self-contained text payload (sender/chat context, content,
//! and a web chat/message permalink when the server origin is usable) to the
//! clipboard. Every builder here is pure and testable.

use url::Url;

use crate::models::{Contact, MediaRef, Message, Poll};

/// Maximum characters kept from a shared body before ellipsis.
pub const SHARE_MAX_BODY_CHARS: usize = 4000;
const SHARE_MAX_HEADER_CHARS: usize = 80;
const SHARE_MAX_URL_CHARS: usize = 2048;
const SHARE_MAX_OPTION_CHARS: usize = 160;
const SHARE_MAX_CONTACT_FIELD_CHARS: usize = 160;

/// Context attached to a shared item.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ShareContext<'a> {
    pub chat_id: &'a str,
    pub chat_title: &'a str,
    pub sender: &'a str,
    /// Server origin used to build the web chat/message permalink.
    pub base_url: Option<&'a str>,
    pub message_id: Option<&'a str>,
}

/// The platform outcome of a Share invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShareAction {
    /// The payload was written to the clipboard (desktop fallback).
    Copied,
    /// A native share sheet accepted the payload.
    Shared,
    /// There was no shareable content for this item.
    Unavailable,
    /// Sharing failed; the string carries a short friendly detail.
    Failed(String),
}

impl ShareAction {
    /// Concise user-facing confirmation or error copy.
    #[must_use]
    pub fn toast_text(&self) -> String {
        match self {
            Self::Copied => "Copied to clipboard — paste it to share.".to_owned(),
            Self::Shared => "Shared.".to_owned(),
            Self::Unavailable => "Nothing to share here.".to_owned(),
            Self::Failed(detail) => {
                let detail = detail.trim();
                if detail.is_empty() {
                    "Couldn't share — try copying instead.".to_owned()
                } else {
                    format!("Couldn't share: {detail}")
                }
            }
        }
    }

    #[must_use]
    pub fn is_error(&self) -> bool {
        matches!(self, Self::Failed(_))
    }

    #[must_use]
    pub fn is_confirmation(&self) -> bool {
        matches!(self, Self::Copied | Self::Shared)
    }
}

/// One shareable item. `clipboard_text` renders the final clipboard payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SharePayload {
    pub title: Option<String>,
    pub body: String,
    pub url: Option<String>,
}

impl SharePayload {
    /// Final clipboard text: body plus the link when it is not already there.
    #[must_use]
    pub fn clipboard_text(&self) -> String {
        let body = self.body.trim();
        let url = self
            .url
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        match url {
            Some(url) if body.is_empty() => url.to_owned(),
            Some(url) if !body.contains(url) => format!("{body}\n\n{url}"),
            Some(_) | None => body.to_owned(),
        }
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.clipboard_text().trim().is_empty()
    }
}

/// Clipboard fallback result for a payload, shared by desktop and tests.
#[must_use]
pub fn clipboard_share(payload: Option<&SharePayload>) -> ShareAction {
    match payload {
        Some(payload) if !payload.is_empty() => ShareAction::Copied,
        _ => ShareAction::Unavailable,
    }
}

/// Native share-sheet result when a platform supports one.
#[must_use]
pub fn native_share(payload: Option<&SharePayload>) -> ShareAction {
    match payload {
        Some(payload) if !payload.is_empty() => ShareAction::Shared,
        _ => ShareAction::Unavailable,
    }
}

/// Build the web permalink for a chat or one message. Returns `None` unless the
/// server origin is a valid `http(s)` URL and the chat id is non-empty.
#[must_use]
pub fn message_permalink(
    base_url: Option<&str>,
    chat_id: &str,
    message_id: Option<&str>,
) -> Option<String> {
    let chat_id = chat_id.trim();
    if chat_id.is_empty() {
        return None;
    }
    let mut url = Url::parse(base_url?.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return None;
    }
    url.set_query(None);
    url.set_fragment(None);
    {
        let mut segments = url.path_segments_mut().ok()?;
        segments.pop_if_empty();
        segments.extend(["app", "chat", chat_id]);
    }
    if let Some(message_id) = message_id.map(str::trim).filter(|value| !value.is_empty()) {
        url.query_pairs_mut().append_pair("message", message_id);
    }
    Some(url.to_string())
}

fn permalink_for(ctx: &ShareContext<'_>) -> Option<String> {
    message_permalink(ctx.base_url, ctx.chat_id, ctx.message_id)
}

fn context_header(ctx: &ShareContext<'_>) -> Option<String> {
    let sender = sanitize_line(ctx.sender, SHARE_MAX_HEADER_CHARS);
    let chat = sanitize_line(ctx.chat_title, SHARE_MAX_HEADER_CHARS);
    match (sender.is_empty(), chat.is_empty()) {
        (false, false) => Some(format!("{sender} in {chat}:")),
        (false, true) => Some(format!("{sender}:")),
        (true, false) => Some(format!("{chat}:")),
        (true, true) => None,
    }
}

fn with_header(header: Option<String>, body: &str) -> String {
    match header {
        Some(header) if !header.is_empty() => format!("{header}\n{body}"),
        _ => body.to_owned(),
    }
}

/// Trim, normalize newlines, strip non-printable controls (except newlines and
/// tabs), and cap at `max_chars` without splitting a UTF-8 character.
fn sanitize_body(raw: &str, max_chars: usize) -> Option<String> {
    let mut cleaned = String::with_capacity(raw.len().min(4096));
    let mut chars = raw.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    continue;
                }
                cleaned.push('\n');
            }
            '\n' | '\t' => cleaned.push(ch),
            c if c.is_control() => {}
            c => cleaned.push(c),
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(truncate_chars(trimmed, max_chars))
}

/// Single-line sanitized context/label: controls and newlines become spaces,
/// whitespace collapses, and long values are ellipsized.
fn sanitize_line(raw: &str, max_chars: usize) -> String {
    let cleaned: String = raw
        .chars()
        .map(|ch| {
            if ch.is_control() || ch == '\n' || ch == '\r' || ch == '\t' {
                ' '
            } else {
                ch
            }
        })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&collapsed, max_chars)
}

fn truncate_chars(value: &str, max_chars: usize) -> String {
    if max_chars == 0 || value.is_empty() {
        return String::new();
    }
    if value.chars().count() <= max_chars {
        return value.to_owned();
    }
    let mut out: String = value.chars().take(max_chars.saturating_sub(1)).collect();
    out.push('…');
    out
}

/// Share plain message text with sender/chat context and permalink.
#[must_use]
pub fn share_text(text: &str, ctx: &ShareContext<'_>) -> Option<SharePayload> {
    let body = sanitize_body(text, SHARE_MAX_BODY_CHARS)?;
    let header = context_header(ctx);
    let title = header
        .clone()
        .or_else(|| Some("Shared from ppipac".to_owned()));
    Some(SharePayload {
        title,
        body: with_header(header, &body),
        url: permalink_for(ctx),
    })
}

/// Share a wire message's text. Deleted, view-once and empty messages are not
/// shareable.
#[must_use]
pub fn share_text_message(message: &Message, ctx: &ShareContext<'_>) -> Option<SharePayload> {
    if message.deleted || message.view_once {
        return None;
    }
    share_text(message.text.as_deref()?, ctx)
}

fn media_label(kind: &str) -> &'static str {
    match kind.trim().to_ascii_lowercase().as_str() {
        "image" => "Photo",
        "video" => "Video",
        "audio" => "Audio",
        "sticker" => "Sticker",
        _ => "Document",
    }
}

/// Share a media message as a descriptive payload plus chat/message permalink.
/// The authenticated `/media/<id>` URL is never included.
#[must_use]
pub fn share_media_message(
    message: &Message,
    media: &MediaRef,
    caption: Option<&str>,
    ctx: &ShareContext<'_>,
) -> Option<SharePayload> {
    if message.deleted || message.view_once {
        return None;
    }
    let label = media_label(&media.kind);
    let name = media
        .file_name
        .as_deref()
        .map(|value| sanitize_line(value, SHARE_MAX_HEADER_CHARS))
        .filter(|value| !value.is_empty());
    let mut lines = Vec::new();
    match &name {
        Some(name) => lines.push(format!("{label}: {name}")),
        None => lines.push(label.to_owned()),
    }
    let context = context_header(ctx);
    if let Some(context) = context.clone() {
        lines.push(format!("Shared by {}", context.trim_end_matches(':')));
    }
    if let Some(caption) = caption.and_then(|value| sanitize_body(value, SHARE_MAX_BODY_CHARS)) {
        lines.push(caption);
    }
    let title = Some(match &name {
        Some(name) => format!("{label} · {name}"),
        None => label.to_owned(),
    });
    Some(SharePayload {
        title,
        body: lines.join("\n"),
        url: permalink_for(ctx),
    })
}

/// Share a machine transcript with context and permalink.
#[must_use]
pub fn share_transcript(transcript: &str, ctx: &ShareContext<'_>) -> Option<SharePayload> {
    let body = sanitize_body(transcript, SHARE_MAX_BODY_CHARS)?;
    let header = match context_header(ctx) {
        Some(context) => format!("Voice note transcript · {context}"),
        None => "Voice note transcript:".to_owned(),
    };
    Some(SharePayload {
        title: Some("Voice note transcript".to_owned()),
        body: format!("{header}\n{body}"),
        url: permalink_for(ctx),
    })
}

/// Escape a vCard text value per RFC 6350: backslash, comma, semicolon, and
/// newlines.
fn vcard_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\\' => out.push_str("\\\\"),
            ',' => out.push_str("\\,"),
            ';' => out.push_str("\\;"),
            '\n' => out.push_str("\\n"),
            '\r' => {
                if chars.peek() != Some(&'\n') {
                    out.push_str("\\n");
                }
            }
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out
}

/// Build a minimal vCard 3.0 text block from a display name and optional phone.
#[must_use]
pub fn contact_vcard(name: &str, phone: Option<&str>) -> Option<String> {
    let name = truncate_chars(name.trim(), SHARE_MAX_CONTACT_FIELD_CHARS);
    let phone = phone
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| truncate_chars(value, SHARE_MAX_CONTACT_FIELD_CHARS));
    if name.is_empty() && phone.is_none() {
        return None;
    }
    let display = if name.is_empty() {
        phone.clone().unwrap_or_default()
    } else {
        name.clone()
    };
    let mut lines = vec![
        "BEGIN:VCARD".to_owned(),
        "VERSION:3.0".to_owned(),
        format!("FN:{}", vcard_escape(&display)),
    ];
    if let Some(phone) = phone {
        lines.push(format!("TEL:{}", vcard_escape(&phone)));
    }
    lines.push("END:VCARD".to_owned());
    Some(lines.join("\n"))
}

/// Share a contact/profile as vCard text plus an optional chat permalink.
#[must_use]
pub fn share_contact(contact: &Contact, ctx: &ShareContext<'_>) -> Option<SharePayload> {
    let name = contact.name.as_deref().unwrap_or("");
    let phone = contact.phone_number.as_deref();
    let mut vcard = contact_vcard(name, phone)?;
    let title = Some(
        contact
            .name
            .as_deref()
            .map(|value| sanitize_line(value, SHARE_MAX_HEADER_CHARS))
            .filter(|value| !value.is_empty())
            .or_else(|| {
                contact
                    .phone_number
                    .as_deref()
                    .map(|value| sanitize_line(value, SHARE_MAX_HEADER_CHARS))
                    .filter(|value| !value.is_empty())
            })
            .unwrap_or_else(|| "Contact".to_owned()),
    );
    if let Some(link) = permalink_for(ctx) {
        if !vcard.contains(&link) {
            vcard.push_str("\n\n");
            vcard.push_str(&link);
        }
    }
    Some(SharePayload {
        title,
        body: vcard,
        url: None,
    })
}

/// Share a poll's question and options with context and permalink.
#[must_use]
pub fn share_poll(poll: &Poll, ctx: &ShareContext<'_>) -> Option<SharePayload> {
    let question = sanitize_line(&poll.question, SHARE_MAX_HEADER_CHARS);
    let options: Vec<String> = poll
        .options
        .iter()
        .map(|option| sanitize_line(&option.text, SHARE_MAX_OPTION_CHARS))
        .filter(|value| !value.is_empty())
        .collect();
    if question.is_empty() && options.is_empty() {
        return None;
    }
    let mut lines = Vec::new();
    if let Some(context) = context_header(ctx) {
        lines.push(format!("Poll from {}", context.trim_end_matches(':')));
    }
    if !question.is_empty() {
        lines.push(format!("Poll: {question}"));
    }
    for (index, option) in options.iter().enumerate() {
        lines.push(format!("{}. {option}", index + 1));
    }
    let title = if question.is_empty() {
        Some("Poll".to_owned())
    } else {
        Some(format!("Poll: {question}"))
    };
    Some(SharePayload {
        title,
        body: truncate_chars(&lines.join("\n"), SHARE_MAX_BODY_CHARS),
        url: permalink_for(ctx),
    })
}

fn normalize_http_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().count() > SHARE_MAX_URL_CHARS {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return None;
    }
    let parsed = Url::parse(trimmed).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    Some(parsed.to_string())
}

fn trim_url_candidate(raw: &str) -> &str {
    let mut value = raw;
    loop {
        let Some(last) = value.chars().last() else {
            break;
        };
        if matches!(
            last,
            '.' | ',' | ';' | ':' | '!' | '?' | '*' | '_' | '~' | '"' | '\'' | '»' | '…'
        ) {
            value = &value[..value.len() - last.len_utf8()];
            continue;
        }
        if (last == ')'
            && value.chars().filter(|ch| *ch == ')').count()
                > value.chars().filter(|ch| *ch == '(').count())
            || (last == ']'
                && value.chars().filter(|ch| *ch == ']').count()
                    > value.chars().filter(|ch| *ch == '[').count())
            || (last == '}'
                && value.chars().filter(|ch| *ch == '}').count()
                    > value.chars().filter(|ch| *ch == '{').count())
        {
            value = &value[..value.len() - last.len_utf8()];
            continue;
        }
        break;
    }
    value
}

/// Extract the first valid `http(s)` URL from message text for a link-share
/// action. Trailing sentence punctuation and unbalanced brackets are trimmed.
#[must_use]
pub fn first_link(text: &str) -> Option<String> {
    let lower = text.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(found) = lower[offset..].find("http") {
        let start = offset + found;
        let rest = &text[start..];
        let rest_lower = rest.to_ascii_lowercase();
        let is_http = rest_lower.starts_with("http://") || rest_lower.starts_with("https://");
        if !is_http {
            offset = start + 4;
            continue;
        }
        let end = rest
            .find(|ch: char| ch.is_whitespace() || matches!(ch, '<' | '>' | '"' | '\'' | '`'))
            .unwrap_or(rest.len());
        let candidate = trim_url_candidate(&rest[..end]);
        if let Some(url) = normalize_http_url(candidate) {
            return Some(url);
        }
        offset = start + 4;
    }
    None
}

/// Share a link URL with optional preview title and chat context.
#[must_use]
pub fn share_link_url(
    raw_url: &str,
    title: Option<&str>,
    ctx: &ShareContext<'_>,
) -> Option<SharePayload> {
    let url = normalize_http_url(raw_url)?;
    let title = title
        .map(|value| sanitize_line(value, SHARE_MAX_HEADER_CHARS))
        .filter(|value| !value.is_empty());
    let context =
        context_header(ctx).map(|header| format!("Link from {}", header.trim_end_matches(':')));
    let body = match (title.clone(), context) {
        (Some(title), Some(context)) => format!("{title}\n{context}"),
        (Some(title), None) => title,
        (None, Some(context)) => context,
        (None, None) => "Shared link".to_owned(),
    };
    Some(SharePayload {
        title,
        body,
        url: Some(url),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::PollOption;
    use serde_json::Value;

    fn message(id: &str, chat_id: &str, text: Option<&str>) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: chat_id.to_owned(),
            client_id: None,
            sender_id: "alice".to_owned(),
            direction: "incoming".to_owned(),
            kind: "text".to_owned(),
            text: text.map(str::to_owned),
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-31T12:00:00Z".to_owned(),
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
            raw_metadata: None::<Value>,
        }
    }

    fn media(kind: &str, file_name: Option<&str>) -> MediaRef {
        MediaRef {
            id: "media-1".to_owned(),
            kind: kind.to_owned(),
            mime_type: "image/jpeg".to_owned(),
            file_name: file_name.map(str::to_owned),
            size_bytes: 1024,
            width: None,
            height: None,
            duration_ms: None,
            thumbnail_available: false,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        }
    }

    fn poll() -> Poll {
        Poll {
            id: "poll-1".to_owned(),
            question: "Where should we eat?".to_owned(),
            options: vec![
                PollOption {
                    id: "o1".to_owned(),
                    text: "Thai".to_owned(),
                },
                PollOption {
                    id: "o2".to_owned(),
                    text: "Pizza".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
            counts_partial: false,
        }
    }

    fn ctx() -> ShareContext<'static> {
        ShareContext {
            chat_id: "chat 1",
            chat_title: "Team chat",
            sender: "Alice",
            base_url: Some("https://pp.example/"),
            message_id: Some("msg 1"),
        }
    }

    #[test]
    fn permalink_is_built_only_from_safe_http_origins_and_encodes_ids() {
        assert_eq!(
            message_permalink(Some("https://pp.example/"), "chat 1", Some("msg 1")).as_deref(),
            Some("https://pp.example/app/chat/chat%201?message=msg+1")
        );
        assert_eq!(
            message_permalink(Some("https://pp.example/base"), "c1", None).as_deref(),
            Some("https://pp.example/base/app/chat/c1")
        );
        assert!(message_permalink(Some("http://127.0.0.1:8080"), "c1", None).is_some());
        assert!(message_permalink(Some("javascript:alert(1)"), "c1", None).is_none());
        assert!(message_permalink(Some("ftp://pp.example"), "c1", None).is_none());
        assert!(message_permalink(Some("not a url"), "c1", None).is_none());
        assert!(message_permalink(None, "c1", None).is_none());
        assert!(message_permalink(Some("https://pp.example"), "   ", None).is_none());
    }

    #[test]
    fn text_share_includes_sender_chat_context_and_link() {
        let message = message("msg 1", "chat 1", Some("  Hello\nthere  "));
        let payload = share_text_message(&message, &ctx()).expect("payload");
        assert_eq!(
            payload.clipboard_text(),
            "Alice in Team chat:\nHello\nthere\n\nhttps://pp.example/app/chat/chat%201?message=msg+1"
        );
        assert_eq!(payload.title.as_deref(), Some("Alice in Team chat:"));
    }

    #[test]
    fn text_share_handles_missing_context_and_skips_deleted_or_view_once() {
        let wire = message("m", "c", Some("Hello"));
        let bare = ShareContext::default();
        let payload = share_text_message(&wire, &bare).expect("payload");
        assert_eq!(payload.clipboard_text(), "Hello");
        assert!(payload.url.is_none());

        let mut deleted = wire.clone();
        deleted.deleted = true;
        assert!(share_text_message(&deleted, &ctx()).is_none());
        let mut view_once = wire;
        view_once.view_once = true;
        assert!(share_text_message(&view_once, &ctx()).is_none());
        let empty = message("m", "c", Some("   \n\t"));
        assert!(share_text_message(&empty, &ctx()).is_none());
    }

    #[test]
    fn share_text_strips_controls_and_truncates_long_bodies() {
        let long = format!("a\u{0007}b{}", "x".repeat(SHARE_MAX_BODY_CHARS + 50));
        let payload = share_text(&long, &ShareContext::default()).expect("payload");
        let clipped = payload.clipboard_text();
        assert!(!clipped.contains('\u{0007}'));
        assert_eq!(clipped.chars().count(), SHARE_MAX_BODY_CHARS);
        assert!(clipped.ends_with('…'));

        let multiline_header = ShareContext {
            sender: "Alice\nEvil",
            chat_title: "Team\r\tchat",
            ..ShareContext::default()
        };
        let payload = share_text("hi", &multiline_header).expect("payload");
        assert!(payload
            .clipboard_text()
            .starts_with("Alice Evil in Team chat:\nhi"));
    }

    #[test]
    fn media_share_describes_attachment_without_exposing_media_url() {
        let wire = message("msg 1", "chat 1", None);
        let image = media("image", Some("  holiday\nphoto.jpg "));
        let payload = share_media_message(&wire, &image, Some("Day 1"), &ctx()).expect("payload");
        let text = payload.clipboard_text();
        assert!(text.contains("Photo: holiday photo.jpg"));
        assert!(text.contains("Shared by Alice in Team chat"));
        assert!(text.contains("Day 1"));
        assert!(text.contains("https://pp.example/app/chat/chat%201?message=msg+1"));
        assert!(!text.contains("media-1"));
        assert!(!text.contains("/media/"));

        let no_name =
            share_media_message(&wire, &media("video", None), None, &ctx()).expect("payload");
        assert!(no_name.clipboard_text().starts_with("Video"));

        let mut deleted = wire.clone();
        deleted.deleted = true;
        assert!(share_media_message(&deleted, &image, None, &ctx()).is_none());
        let mut view_once = wire;
        view_once.view_once = true;
        assert!(share_media_message(&view_once, &image, None, &ctx()).is_none());
    }

    #[test]
    fn transcript_share_includes_context_and_link() {
        let payload = share_transcript("Hello from voice", &ctx()).expect("payload");
        let text = payload.clipboard_text();
        assert!(text.starts_with("Voice note transcript · Alice in Team chat:\nHello from voice"));
        assert!(text.contains("?message=msg+1"));
        assert!(share_transcript("  ", &ctx()).is_none());
    }

    #[test]
    fn contact_vcard_escapes_fields_and_share_includes_link() {
        let vcard = contact_vcard("Doe, Jane; A\\B\nX", Some("+420 123")).expect("vcard");
        assert_eq!(
            vcard,
            "BEGIN:VCARD\nVERSION:3.0\nFN:Doe\\, Jane\\; A\\\\B\\nX\nTEL:+420 123\nEND:VCARD"
        );
        assert!(contact_vcard("  ", None).is_none());
        assert_eq!(
            contact_vcard("", Some("+420 123")).as_deref(),
            Some("BEGIN:VCARD\nVERSION:3.0\nFN:+420 123\nTEL:+420 123\nEND:VCARD")
        );

        let contact = Contact {
            id: "c1".to_owned(),
            name: Some("Alice".to_owned()),
            phone_number: Some("+420 123".to_owned()),
            avatar_url: None,
        };
        let payload = share_contact(&contact, &ctx()).expect("payload");
        let text = payload.clipboard_text();
        assert!(text.contains("FN:Alice"));
        assert!(text.contains("TEL:+420 123"));
        assert!(text.contains("https://pp.example/app/chat/chat%201?message=msg+1"));
    }

    #[test]
    fn poll_share_lists_question_and_options() {
        let payload = share_poll(&poll(), &ctx()).expect("payload");
        let text = payload.clipboard_text();
        assert!(text.contains("Poll from Alice in Team chat"));
        assert!(text.contains("Poll: Where should we eat?"));
        assert!(text.contains("1. Thai"));
        assert!(text.contains("2. Pizza"));
        assert!(text.contains("?message=msg+1"));

        let empty = Poll {
            question: "   ".to_owned(),
            options: Vec::new(),
            ..poll()
        };
        assert!(share_poll(&empty, &ctx()).is_none());
    }

    #[test]
    fn first_link_extracts_safe_urls_and_trims_punctuation() {
        assert_eq!(
            first_link("see (https://example.com/a_(b)).").as_deref(),
            Some("https://example.com/a_(b)")
        );
        assert_eq!(
            first_link("no link here then http://example.com/x, ok").as_deref(),
            Some("http://example.com/x")
        );
        assert_eq!(
            first_link("javascript:alert(1) http://ok.test/"),
            Some("http://ok.test/".to_owned())
        );
        assert!(first_link("no urls at all").is_none());
        assert!(first_link("https://").is_none());
    }

    #[test]
    fn link_share_validates_url_and_keeps_title_context() {
        let payload = share_link_url("https://example.com/post", Some("Example title"), &ctx())
            .expect("payload");
        let text = payload.clipboard_text();
        assert!(text.contains("Example title"));
        assert!(text.contains("Link from Alice in Team chat"));
        assert!(text.contains("https://example.com/post"));
        assert!(share_link_url("javascript:alert(1)", None, &ctx()).is_none());
        assert!(share_link_url("", None, &ctx()).is_none());

        let bare = share_link_url("https://example.com/", None, &ShareContext::default())
            .expect("payload");
        assert_eq!(bare.clipboard_text(), "Shared link\n\nhttps://example.com/");
    }

    #[test]
    fn clipboard_text_dedupes_link_and_actions_have_friendly_copy() {
        let payload = SharePayload {
            title: None,
            body: "Look https://example.com/x".to_owned(),
            url: Some("https://example.com/x".to_owned()),
        };
        assert_eq!(payload.clipboard_text(), "Look https://example.com/x");
        let empty = SharePayload {
            title: None,
            body: "  ".to_owned(),
            url: None,
        };
        assert!(empty.is_empty());

        assert_eq!(clipboard_share(Some(&payload)), ShareAction::Copied);
        assert_eq!(clipboard_share(Some(&empty)), ShareAction::Unavailable);
        assert_eq!(clipboard_share(None), ShareAction::Unavailable);
        assert_eq!(native_share(Some(&payload)), ShareAction::Shared);
        assert!(ShareAction::Copied.is_confirmation());
        assert!(ShareAction::Copied
            .toast_text()
            .contains("Copied to clipboard"));
        assert_eq!(ShareAction::Shared.toast_text(), "Shared.");
        assert_eq!(
            ShareAction::Unavailable.toast_text(),
            "Nothing to share here."
        );
        assert!(ShareAction::Failed("clipboard busy".to_owned()).is_error());
        assert_eq!(
            ShareAction::Failed("clipboard busy".to_owned()).toast_text(),
            "Couldn't share: clipboard busy"
        );
        assert!(ShareAction::Failed(" ".to_owned())
            .toast_text()
            .contains("try copying instead"));
    }
}
