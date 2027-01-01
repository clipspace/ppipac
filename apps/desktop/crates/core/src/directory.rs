//! Pure helpers behind the unified "New chat" view: query trimming, directory
//! grouping, direct-start payload precedence and safe error copy.

use crate::error::CoreError;
use crate::models::{DirectStartRequest, DirectoryContact};

pub const DIRECTORY_DEBOUNCE_MS: u64 = 280;
pub const NEW_CHAT_QUERY_MAX_LENGTH: usize = 256;

/// Trim and cap a search query to the server's accepted length.
#[must_use]
pub fn normalize_new_chat_query(query: &str) -> String {
    query
        .trim()
        .chars()
        .take(NEW_CHAT_QUERY_MAX_LENGTH)
        .collect()
}

/// Whether the query looks like a phone number (+, digits, spaces, dashes,
/// parens, dots) and has at least 4 digits.
#[must_use]
pub fn looks_like_phone_query(query: &str) -> bool {
    let trimmed = query.trim();
    if trimmed.is_empty()
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_digit() || matches!(ch, '+' | '-' | '(' | ')' | '.' | '/' | ' '))
    {
        return false;
    }
    trimmed.chars().filter(char::is_ascii_digit).count() >= 4
}

/// Best-effort E.164 for a phone-shaped query. Full international numbers
/// (`+420…`, `00420…`) are accepted; a bare national number needs at least 10
/// digits so the web client never invents a country from a 7-digit local
/// number. `00` is converted to `+`, and a leading zero after the
/// international prefix is rejected.
#[must_use]
pub fn query_sms_e164(query: &str) -> Option<String> {
    if !looks_like_phone_query(query) {
        return None;
    }
    let trimmed = query.trim();
    let international = trimmed.starts_with('+') || trimmed.starts_with("00");
    let digits: String = trimmed.chars().filter(char::is_ascii_digit).collect();
    let digits = if trimmed.starts_with("00") {
        digits.strip_prefix("00")?.to_owned()
    } else {
        digits
    };
    if !(7..=15).contains(&digits.len()) {
        return None;
    }
    if !international && digits.len() < 10 {
        return None;
    }
    if digits.starts_with('0') {
        return None;
    }
    Some(format!("+{digits}"))
}

/// Local ppipac username accepted by the legacy `POST /chats/direct` call.
#[must_use]
pub fn local_username_for_query(query: &str) -> Option<String> {
    if looks_like_phone_query(query) {
        return None;
    }
    let name = query.trim().trim_start_matches('@');
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_whitespace) {
        return None;
    }
    Some(name.to_owned())
}

fn trimmed(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// Whether a directory action can start a chat on this source.
#[must_use]
pub fn can_start_contact(contact: &DirectoryContact) -> bool {
    if contact.source == "sms" {
        return trimmed(&contact.phone).is_some();
    }
    trimmed(&contact.remote_id).is_some()
        || trimmed(&contact.user_id).is_some()
        || trimmed(&contact.username).is_some()
        || trimmed(&contact.thread_id).is_some()
        || trimmed(&contact.phone).is_some()
}

/// Resolve the server's `action`, with defensive fallbacks for incomplete rows.
#[must_use]
pub fn resolve_contact_action(contact: &DirectoryContact) -> &'static str {
    match contact.action.as_str() {
        "open" if trimmed(&contact.chat_id).is_some() => "open",
        "open" => "existing_only",
        "existing_only" => "existing_only",
        "create" if can_start_contact(contact) => "create",
        "create" => "existing_only",
        _ => {
            if trimmed(&contact.chat_id).is_some() {
                "open"
            } else if contact.source == "facebook" {
                "existing_only"
            } else if can_start_contact(contact) {
                "create"
            } else {
                "existing_only"
            }
        }
    }
}

/// Build `POST /chats/direct/start` for a directory row. SMS targets its phone
/// only; for other sources send-ready identifiers win together and `phone` is
/// only used when no other identifier exists.
#[must_use]
pub fn build_direct_start_payload(contact: &DirectoryContact) -> Option<DirectStartRequest> {
    let mut payload = DirectStartRequest {
        source: contact.source.trim().to_owned(),
        account_id: trimmed(&contact.account_id).map(str::to_owned),
        title: trimmed(&Some(contact.title.clone())).map(str::to_owned),
        ..DirectStartRequest::default()
    };
    if payload.source.is_empty() {
        return None;
    }
    if contact.source == "sms" {
        let phone = trimmed(&contact.phone)?;
        payload.phone = Some(phone.to_owned());
        return Some(payload);
    }
    let remote_id = trimmed(&contact.remote_id);
    let user_id = trimmed(&contact.user_id);
    let username = trimmed(&contact.username);
    let thread_id = trimmed(&contact.thread_id);
    if remote_id.is_some() || user_id.is_some() || username.is_some() || thread_id.is_some() {
        payload.remote_id = remote_id.map(str::to_owned);
        payload.user_id = user_id.map(str::to_owned);
        payload.username = username.map(str::to_owned);
        payload.thread_id = thread_id.map(str::to_owned);
        return Some(payload);
    }
    let phone = trimmed(&contact.phone)?;
    payload.phone = Some(phone.to_owned());
    Some(payload)
}

/// Subtitle line: `@username` and/or phone; empty means the UI falls back to
/// the source label.
#[must_use]
pub fn directory_contact_subtitle(contact: &DirectoryContact) -> Option<String> {
    let mut parts = Vec::new();
    if let Some(username) = trimmed(&contact.username) {
        let handle = username.trim_start_matches('@');
        parts.push(format!("@{handle}"));
    }
    let phone = trimmed(&contact.phone);
    if let Some(phone) = phone {
        parts.push(phone.to_owned());
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(" · "))
    }
}

/// Stable key for a directory row.
#[must_use]
pub fn directory_contact_key(contact: &DirectoryContact) -> String {
    [
        contact.source.as_str(),
        contact.account_id.as_deref().unwrap_or(""),
        contact
            .chat_id
            .as_deref()
            .or(contact.remote_id.as_deref())
            .or(contact.user_id.as_deref())
            .unwrap_or(""),
        contact.username.as_deref().unwrap_or(""),
        contact.phone.as_deref().unwrap_or(""),
        contact.title.as_str(),
    ]
    .join("|")
}

/// Group rows by source for display, keeping the server ranking order and the
/// order sources first appeared.
#[must_use]
pub fn group_directory_contacts(
    contacts: &[DirectoryContact],
) -> Vec<(String, Vec<DirectoryContact>)> {
    let mut sections: Vec<(String, Vec<DirectoryContact>)> = Vec::new();
    for contact in contacts {
        if let Some((_, rows)) = sections
            .iter_mut()
            .find(|(source, _)| source == &contact.source)
        {
            rows.push(contact.clone());
        } else {
            sections.push((contact.source.clone(), vec![contact.clone()]));
        }
    }
    sections
}

/// Map a directory/direct-start failure to one fixed sentence. Prefer the
/// server's code/status and never leak a raw provider message.
#[must_use]
pub fn new_chat_error_message(error: &CoreError) -> String {
    let (status, code) = match error {
        CoreError::Network(_) | CoreError::Io(_) => (0, "network_error"),
        CoreError::Locked => (423, "locked"),
        CoreError::Unauthorized => (401, "unauthorized"),
        CoreError::NotFound => (404, "not_found"),
        CoreError::Conflict { .. } => (409, "conflict"),
        CoreError::UnsupportedCapability(_) => (422, "unsupported_source"),
        CoreError::AccountNotFound => (404, "account_not_found"),
        CoreError::BridgeUnavailable => (502, "bridge_unavailable"),
        CoreError::Http {
            status,
            code,
            message: _,
        } => (*status, code.as_str()),
        CoreError::Gone => (410, "gone"),
        CoreError::EncryptedStorageRequired => (409, "encrypted_storage_required"),
        CoreError::Decode(_) => (500, "invalid_response"),
        CoreError::Url(_) => (400, "bad_request"),
        CoreError::Vault(_) => (423, "locked"),
        CoreError::Cache(_)
        | CoreError::PollClosed
        | CoreError::AlreadyVoted
        | CoreError::Unsupported(_) => (500, "generic"),
    };
    match code {
        "network_error" | "timeout" => "You're offline. Try again when you're connected.",
        "locked" => "That account's bridge session is locked. Reconnect the account and try again.",
        "forbidden" => "You don't have permission to do that.",
        "unauthorized" => "This source session expired. Reconnect that account and try again.",
        "conflict" => "That action conflicts with the current state.",
        "rate_limited" | "too_many_requests" | "throttled" => {
            "Too many attempts. Wait a moment and try again."
        }
        "account_required" => "Pick which account to use for this source.",
        "account_not_found" => "That account is no longer connected.",
        "unsupported_source" | "unsupported_capability" | "unsupported" => {
            "This source can't start a new chat."
        }
        "bridge_unavailable" | "bad_gateway" => "This source is not reachable right now.",
        "invalid_request" | "bad_request" => {
            "That request isn't valid. Check the contact and try again."
        }
        "not_found" => "We couldn't find that contact.",
        _ => match status {
            400 => "That request isn't valid. Check the contact and try again.",
            401 => "This source session expired. Reconnect that account and try again.",
            403 => "You don't have permission to do that.",
            404 => "We couldn't find that contact.",
            409 => "That action conflicts with the current state.",
            422 => "This source can't start a new chat.",
            423 => "That account's bridge session is locked. Reconnect the account and try again.",
            429 => "Too many attempts. Wait a moment and try again.",
            502..=504 => "This source is not reachable right now.",
            _ => "Couldn't start the chat. Try again.",
        },
    }
    .to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn contact(source: &str) -> DirectoryContact {
        DirectoryContact {
            source: source.to_owned(),
            account_id: None,
            remote_id: None,
            user_id: None,
            thread_id: None,
            title: "Alice".to_owned(),
            username: None,
            phone: None,
            avatar_url: None,
            existing_chat: false,
            action: "create".to_owned(),
            chat_id: None,
        }
    }

    #[test]
    fn trims_and_caps_queries() {
        assert_eq!(normalize_new_chat_query("  alice  "), "alice");
        let long = "a".repeat(400);
        assert_eq!(
            normalize_new_chat_query(&long).len(),
            NEW_CHAT_QUERY_MAX_LENGTH
        );
    }

    #[test]
    fn phone_queries_become_e164() {
        assert!(looks_like_phone_query("+420 777 123 456"));
        assert!(!looks_like_phone_query("alice"));
        assert_eq!(
            query_sms_e164("+420 777 123 456").as_deref(),
            Some("+420777123456")
        );
        assert_eq!(
            query_sms_e164("00420777123456").as_deref(),
            Some("+420777123456")
        );
        assert_eq!(query_sms_e164("1234"), None);
        assert_eq!(query_sms_e164("777123456"), None);
        assert_eq!(query_sms_e164("+0123456789"), None);
        assert_eq!(query_sms_e164("+420777"), None);
        assert_eq!(local_username_for_query("@alice").as_deref(), Some("alice"));
        assert_eq!(local_username_for_query("+420777123456"), None);
    }

    #[test]
    fn payload_precedence_matches_the_contract() {
        let mut sms = contact("sms");
        sms.phone = Some("+420777123456".to_owned());
        sms.remote_id = Some("+420777123456".to_owned());
        sms.username = Some("ignored".to_owned());
        let payload = build_direct_start_payload(&sms).expect("sms payload");
        assert_eq!(payload.phone.as_deref(), Some("+420777123456"));
        assert!(payload.remote_id.is_none());
        assert!(payload.username.is_none());

        let mut sms_without_phone = contact("sms");
        sms_without_phone.remote_id = Some("+420777123456".to_owned());
        assert!(build_direct_start_payload(&sms_without_phone).is_none());
        assert!(!can_start_contact(&sms_without_phone));

        let mut ig = contact("instagram");
        ig.remote_id = Some("pk1".to_owned());
        ig.user_id = Some("uid1".to_owned());
        ig.username = Some("alice".to_owned());
        ig.phone = Some("+420777123456".to_owned());
        let payload = build_direct_start_payload(&ig).expect("ig payload");
        assert_eq!(payload.remote_id.as_deref(), Some("pk1"));
        assert_eq!(payload.user_id.as_deref(), Some("uid1"));
        assert_eq!(payload.username.as_deref(), Some("alice"));
        assert!(payload.phone.is_none());

        let mut thread_only = contact("discord");
        thread_only.thread_id = Some("thread-1".to_owned());
        thread_only.phone = Some("+420777123456".to_owned());
        let payload = build_direct_start_payload(&thread_only).expect("thread payload");
        assert_eq!(payload.thread_id.as_deref(), Some("thread-1"));
        assert!(payload.phone.is_none());

        let mut phone_only = contact("telegram");
        phone_only.phone = Some("+420777123456".to_owned());
        let payload = build_direct_start_payload(&phone_only).expect("phone payload");
        assert_eq!(payload.phone.as_deref(), Some("+420777123456"));
        assert!(payload.remote_id.is_none());
    }

    #[test]
    fn groups_by_source_in_first_seen_order() {
        let mut first = contact("whatsapp");
        first.title = "A".to_owned();
        let mut second = contact("instagram");
        second.title = "B".to_owned();
        let mut third = contact("whatsapp");
        third.title = "C".to_owned();
        let sections = group_directory_contacts(&[first, second, third]);
        assert_eq!(sections.len(), 2);
        assert_eq!(sections[0].0, "whatsapp");
        assert_eq!(sections[0].1.len(), 2);
        assert_eq!(sections[1].0, "instagram");
    }

    #[test]
    fn resolves_actions_defensively() {
        let mut open = contact("whatsapp");
        open.action = "open".to_owned();
        open.chat_id = Some("c1".to_owned());
        assert_eq!(resolve_contact_action(&open), "open");
        open.chat_id = None;
        assert_eq!(resolve_contact_action(&open), "existing_only");

        let mut fb = contact("facebook");
        fb.action = String::new();
        assert_eq!(resolve_contact_action(&fb), "existing_only");
        fb.username = Some("alice".to_owned());
        assert_eq!(resolve_contact_action(&fb), "existing_only");

        let mut tg = contact("telegram");
        tg.action = String::new();
        assert_eq!(resolve_contact_action(&tg), "existing_only");
        tg.username = Some("alice".to_owned());
        assert_eq!(resolve_contact_action(&tg), "create");
    }

    #[test]
    fn maps_errors_without_raw_provider_text() {
        assert!(new_chat_error_message(&CoreError::Http {
            status: 400,
            code: "account_required".to_owned(),
            message: "secret provider detail".to_owned(),
        })
        .contains("Pick which account"));
        assert!(new_chat_error_message(&CoreError::BridgeUnavailable).contains("not reachable"));
        assert!(!new_chat_error_message(&CoreError::Http {
            status: 502,
            code: "bridge_unavailable".to_owned(),
            message: "raw provider message".to_owned(),
        })
        .contains("raw provider"));
        let unauthorized = new_chat_error_message(&CoreError::Unauthorized);
        assert!(unauthorized.contains("Reconnect"));
        assert!(!unauthorized.contains("Sign in"));
        let locked = new_chat_error_message(&CoreError::Locked);
        assert!(locked.contains("locked"));
        assert!(!locked.contains("vault"));
        assert!(!locked.contains("Unlock"));
        let bridge_401 = new_chat_error_message(&CoreError::Http {
            status: 401,
            code: "unauthorized".to_owned(),
            message: "bridge session expired".to_owned(),
        });
        assert!(bridge_401.contains("Reconnect"));
        assert!(!bridge_401.contains("Sign in"));
    }
}
