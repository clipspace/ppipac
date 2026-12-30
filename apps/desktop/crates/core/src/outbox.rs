//! Offline outbox classification and retry scheduling for the desktop client.
//!
//! The pure helpers here decide whether a failed send should be queued for an
//! automatic retry, how long to wait before trying again, and how cached
//! server errors map to network/transient/auth/locked/permanent buckets.

use serde_json::Value;

use crate::error::CoreError;
use crate::models::Message;

pub const RETRY_BASE_BACKOFF_MS: u64 = 2_000;
pub const RETRY_MAX_BACKOFF_MS: u64 = 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendFailureKind {
    Network,
    Transient,
    Auth,
    Locked,
    Permanent,
}

impl SendFailureKind {
    #[must_use]
    pub fn is_retryable(self) -> bool {
        matches!(self, Self::Network | Self::Transient)
    }

    #[must_use]
    pub fn is_paused(self) -> bool {
        matches!(self, Self::Auth | Self::Locked)
    }

    #[must_use]
    pub fn code(self) -> &'static str {
        match self {
            Self::Network => "network_error",
            Self::Transient => "rate_limited",
            Self::Auth => "unauthorized",
            Self::Locked => "locked",
            Self::Permanent => "send_failed",
        }
    }
}

/// Classify a cached or wire `send_error.code` (plus optional HTTP status).
#[must_use]
pub fn classify_failure_code(code: Option<&str>, status: Option<u16>) -> SendFailureKind {
    let code = code.unwrap_or("").trim().to_ascii_lowercase();
    match code.as_str() {
        "unauthorized" | "http_401" => return SendFailureKind::Auth,
        "locked" | "http_423" => return SendFailureKind::Locked,
        "network_error" | "offline" | "timeout" | "econnrefused" | "server_unreachable"
        | "upload_aborted" => return SendFailureKind::Network,
        "rate_limited"
        | "rate_limit"
        | "too_many_requests"
        | "throttled"
        | "http_429"
        | "http_408"
        | "http_502"
        | "http_503"
        | "http_504"
        | "bridge_unavailable"
        | "bridge_error"
        | "bridge_down"
        | "bridge_timeout"
        | "not_connected"
        | "unconfirmed"
        | "connection_error"
        | "econnreset"
        | "econnaborted"
        | "internal_error"
        | "internal"
        | "server_error"
        | "overloaded"
        | "temporarily_unavailable"
        | "retry_later"
        | "service_unavailable"
        | "bad_gateway"
        | "gateway_timeout" => return SendFailureKind::Transient,
        "bridge_config" => return SendFailureKind::Permanent,
        _ => {}
    }
    if code.starts_with("http_5") {
        return SendFailureKind::Transient;
    }
    if code.starts_with("http_4") {
        return SendFailureKind::Permanent;
    }
    if let Some(status) = status {
        if status == 401 {
            return SendFailureKind::Auth;
        }
        if status == 423 {
            return SendFailureKind::Locked;
        }
        if status == 408 || status == 429 {
            return SendFailureKind::Transient;
        }
        if status >= 500 {
            return SendFailureKind::Transient;
        }
        if status >= 400 {
            return SendFailureKind::Permanent;
        }
    }
    SendFailureKind::Permanent
}

#[must_use]
pub fn classify_core_error(error: &CoreError) -> SendFailureKind {
    match error {
        CoreError::Network(_) | CoreError::Io(_) => SendFailureKind::Network,
        CoreError::Unauthorized => SendFailureKind::Auth,
        CoreError::Locked => SendFailureKind::Locked,
        CoreError::BridgeUnavailable => SendFailureKind::Transient,
        CoreError::Http { status, code, .. } => classify_failure_code(Some(code), Some(*status)),
        _ => SendFailureKind::Permanent,
    }
}

#[must_use]
pub fn failure_code(error: &CoreError) -> String {
    match error {
        CoreError::Network(_) | CoreError::Io(_) => "network_error".to_owned(),
        CoreError::Unauthorized => "unauthorized".to_owned(),
        CoreError::Locked => "locked".to_owned(),
        CoreError::BridgeUnavailable => "bridge_unavailable".to_owned(),
        CoreError::Http { status, code, .. } => {
            let code = code.trim().to_ascii_lowercase();
            if code.is_empty() {
                format!("http_{status}")
            } else {
                code
            }
        }
        _ => "send_failed".to_owned(),
    }
}

/// Exponential backoff: 2s, 4s, 8s … capped at 60s.
#[must_use]
pub fn retry_backoff(attempts: u32) -> std::time::Duration {
    let exponent = attempts.saturating_sub(1).min(10);
    let delay = RETRY_BASE_BACKOFF_MS
        .saturating_mul(1u64 << exponent)
        .min(RETRY_MAX_BACKOFF_MS);
    std::time::Duration::from_millis(delay)
}

fn metadata_object(message: &Message) -> Option<&serde_json::Map<String, Value>> {
    message.raw_metadata.as_ref().and_then(Value::as_object)
}

/// True when an outgoing queued row is paused until unlock/sign-in.
#[must_use]
pub fn is_paused(message: &Message) -> bool {
    if message.status != "pending" {
        return false;
    }
    metadata_object(message)
        .and_then(|metadata| metadata.get("outbox"))
        .and_then(Value::as_object)
        .and_then(|outbox| outbox.get("paused"))
        .and_then(Value::as_bool)
        == Some(true)
}

/// True when the row is an outgoing optimistic message waiting in the outbox.
#[must_use]
pub fn is_queued(message: &Message) -> bool {
    if message.status != "pending" || is_paused(message) {
        return false;
    }
    metadata_object(message)
        .and_then(|metadata| metadata.get("outbox"))
        .and_then(Value::as_object)
        .and_then(|outbox| outbox.get("queued"))
        .and_then(Value::as_bool)
        == Some(true)
}

/// Rows the retry handler accepts: failed, queued, paused, or a pending
/// optimistic row left behind by a crash/interruption.
#[must_use]
pub fn can_retry(message: &Message) -> bool {
    if message.direction != "outgoing" || message.deleted {
        return false;
    }
    message.is_failed()
        || is_queued(message)
        || is_paused(message)
        || (message.status == "pending" && crate::sync::is_optimistic(message))
}

/// True when a failed outgoing message carries a retryable error code.
#[must_use]
pub fn message_auto_retryable(message: &Message) -> bool {
    if message.direction != "outgoing" || message.deleted || message.status != "failed" {
        return false;
    }
    if message
        .client_id
        .as_deref()
        .is_none_or(|id| id.trim().is_empty())
    {
        return false;
    }
    let Some(metadata) = message.raw_metadata.as_ref().and_then(Value::as_object) else {
        return false;
    };
    if let Some(retryable) = metadata
        .get("outbox")
        .and_then(Value::as_object)
        .and_then(|outbox| outbox.get("retryable"))
        .and_then(Value::as_bool)
    {
        return retryable;
    }
    let Some(error) = metadata.get("send_error").and_then(Value::as_object) else {
        return false;
    };
    let code = error.get("code").and_then(Value::as_str);
    if code.is_none_or(|code| code.trim().is_empty()) {
        return false;
    }
    classify_failure_code(code, None).is_retryable()
}

/// Whether a cached row should be picked up by the automatic outbox worker.
#[must_use]
pub fn should_auto_retry(message: &Message) -> bool {
    if message.direction != "outgoing" || message.deleted {
        return false;
    }
    if message
        .client_id
        .as_deref()
        .is_none_or(|id| id.trim().is_empty())
    {
        return false;
    }
    if is_paused(message) {
        return false;
    }
    if is_queued(message) {
        return true;
    }
    if message.status == "pending" {
        // An optimistic pending row with a client_id that survived a restart
        // or a crash was never settled; resend it idempotently. An active
        // in-process send is blocked by the app's `send_in_flight` guard.
        return crate::sync::is_optimistic(message);
    }
    message_auto_retryable(message)
}

/// Pick the next eligible row while preserving strict FIFO per chat.
///
/// The oldest unsettled (pending/failed) outgoing row of each chat owns that
/// chat's head slot; paused, failed or retrying heads block newer rows in the
/// same chat, while other chats keep moving independently. Rows are ordered by
/// timestamp then id so the result is deterministic.
#[must_use]
pub fn select_auto_retry_head<'a, F>(
    messages: &'a [Message],
    mut eligible: F,
) -> Option<&'a Message>
where
    F: FnMut(&Message) -> bool,
{
    let mut ordered: Vec<&Message> = messages
        .iter()
        .filter(|message| {
            message.direction == "outgoing"
                && !message.deleted
                && (message.status == "pending" || message.status == "failed")
        })
        .collect();
    ordered.sort_by(|left, right| {
        left.timestamp
            .cmp(&right.timestamp)
            .then_with(|| left.id.cmp(&right.id))
    });
    let mut blocked_chats = std::collections::HashSet::new();
    for message in ordered {
        if blocked_chats.contains(&message.chat_id) {
            continue;
        }
        blocked_chats.insert(message.chat_id.clone());
        if eligible(message) {
            return Some(message);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::Message;
    use serde_json::json;

    fn message() -> Message {
        Message {
            id: "local-1".to_owned(),
            chat_id: "c1".to_owned(),
            client_id: Some("client-1".to_owned()),
            sender_id: "you".to_owned(),
            direction: "outgoing".to_owned(),
            kind: "text".to_owned(),
            text: Some("hi".to_owned()),
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-27T10:00:00Z".to_owned(),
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
            status: "pending".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: Some(json!({ "optimistic": true })),
        }
    }

    #[test]
    fn classifies_core_errors_into_retry_buckets() {
        assert_eq!(
            classify_core_error(&CoreError::Network("down".to_owned())),
            SendFailureKind::Network
        );
        assert_eq!(
            classify_core_error(&CoreError::Unauthorized),
            SendFailureKind::Auth
        );
        assert_eq!(
            classify_core_error(&CoreError::Locked),
            SendFailureKind::Locked
        );
        assert_eq!(
            classify_core_error(&CoreError::BridgeUnavailable),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_core_error(&CoreError::Http {
                status: 500,
                code: "internal_error".to_owned(),
                message: String::new(),
            }),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_core_error(&CoreError::Http {
                status: 400,
                code: "bad_request".to_owned(),
                message: String::new(),
            }),
            SendFailureKind::Permanent
        );
        assert_eq!(
            classify_core_error(&CoreError::Http {
                status: 413,
                code: "file_too_large".to_owned(),
                message: String::new(),
            }),
            SendFailureKind::Permanent
        );
    }

    #[test]
    fn classifies_cached_error_codes() {
        assert_eq!(
            classify_failure_code(Some("timeout"), None),
            SendFailureKind::Network
        );
        assert_eq!(
            classify_failure_code(Some("http_503"), Some(503)),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_failure_code(Some("forbidden"), Some(403)),
            SendFailureKind::Permanent
        );
        assert_eq!(
            classify_failure_code(Some("http_429"), None),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_failure_code(Some("unauthorized"), None),
            SendFailureKind::Auth
        );
        assert_eq!(
            classify_failure_code(Some("locked"), None),
            SendFailureKind::Locked
        );
        assert_eq!(
            classify_failure_code(Some("internal_error"), None),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_failure_code(Some("server_error"), None),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_failure_code(Some("bridge_config"), None),
            SendFailureKind::Permanent
        );
        assert_eq!(
            classify_failure_code(Some("bridge_config"), Some(502)),
            SendFailureKind::Permanent
        );
    }

    #[test]
    fn failure_codes_are_stable() {
        assert_eq!(
            failure_code(&CoreError::Network("x".to_owned())),
            "network_error"
        );
        assert_eq!(failure_code(&CoreError::Unauthorized), "unauthorized");
        assert_eq!(
            failure_code(&CoreError::Http {
                status: 502,
                code: String::new(),
                message: String::new(),
            }),
            "http_502"
        );
    }

    #[test]
    fn backoff_grows_exponentially_and_caps() {
        assert_eq!(retry_backoff(1).as_millis(), 2_000);
        assert_eq!(retry_backoff(2).as_millis(), 4_000);
        assert_eq!(retry_backoff(3).as_millis(), 8_000);
        assert_eq!(retry_backoff(6).as_millis(), 60_000);
        assert_eq!(retry_backoff(50).as_millis(), 60_000);
    }

    #[test]
    fn queued_pending_rows_are_candidates() {
        let mut queued = message();
        queued.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "code": "network_error" }
        }));
        assert!(is_queued(&queued));
        assert!(should_auto_retry(&queued));

        let mut interrupted = message();
        interrupted.raw_metadata = Some(json!({ "optimistic": true }));
        assert!(should_auto_retry(&interrupted));

        let mut server_pending = message();
        server_pending.id = "m1".to_owned();
        server_pending.raw_metadata = None;
        assert!(!should_auto_retry(&server_pending));
    }

    #[test]
    fn failed_rows_auto_retry_only_for_retryable_errors() {
        let mut network_failed = message();
        network_failed.id = "m1".to_owned();
        network_failed.status = "failed".to_owned();
        network_failed.raw_metadata = Some(json!({
            "send_error": { "code": "timeout", "message": "", "at": "2026-12-27T10:00:00Z" }
        }));
        assert!(should_auto_retry(&network_failed));

        let mut permanent_failed = network_failed.clone();
        permanent_failed.raw_metadata = Some(json!({
            "send_error": { "code": "http_400", "message": "", "at": "2026-12-27T10:00:00Z" }
        }));
        assert!(!should_auto_retry(&permanent_failed));

        let mut flagged = network_failed.clone();
        flagged.raw_metadata = Some(json!({
            "outbox": { "retryable": true, "queued": false }
        }));
        assert!(should_auto_retry(&flagged));

        let mut disabled = network_failed.clone();
        disabled.raw_metadata = Some(json!({
            "outbox": { "retryable": false }
        }));
        assert!(!should_auto_retry(&disabled));
    }

    #[test]
    fn incoming_deleted_and_keyless_rows_are_never_retried() {
        let mut incoming = message();
        incoming.direction = "incoming".to_owned();
        assert!(!should_auto_retry(&incoming));

        let mut deleted = message();
        deleted.deleted = true;
        deleted.status = "failed".to_owned();
        assert!(!should_auto_retry(&deleted));

        let mut keyless = message();
        keyless.client_id = None;
        assert!(!should_auto_retry(&keyless));
    }

    #[test]
    fn paused_rows_are_not_auto_retried_but_can_be_resumed() {
        let mut paused = message();
        paused.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": true, "code": "locked" }
        }));
        assert!(is_paused(&paused));
        assert!(!is_queued(&paused));
        assert!(can_retry(&paused));
        assert!(!should_auto_retry(&paused));

        let mut resumed = paused.clone();
        resumed.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": false, "code": "locked" }
        }));
        assert!(!is_paused(&resumed));
        assert!(is_queued(&resumed));
        assert!(should_auto_retry(&resumed));
    }

    #[test]
    fn retry_handler_accepts_interrupted_optimistic_and_queued_rows() {
        let mut interrupted = message();
        interrupted.raw_metadata = Some(json!({ "optimistic": true }));
        assert!(can_retry(&interrupted));
        assert!(should_auto_retry(&interrupted));

        let mut queued = message();
        queued.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true }
        }));
        assert!(can_retry(&queued));
        assert!(should_auto_retry(&queued));

        let mut failed = message();
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(json!({
            "send_error": { "code": "timeout", "message": "", "at": "2026-12-27T10:00:00Z" }
        }));
        assert!(can_retry(&failed));
        assert!(should_auto_retry(&failed));

        let mut server_pending = message();
        server_pending.id = "m1".to_owned();
        server_pending.raw_metadata = None;
        assert!(!can_retry(&server_pending));
        assert!(!should_auto_retry(&server_pending));

        let mut incoming = message();
        incoming.direction = "incoming".to_owned();
        assert!(!can_retry(&incoming));
    }

    #[test]
    fn per_chat_fifo_blocks_later_rows_behind_failed_or_paused_heads() {
        let mut head_failed = message();
        head_failed.id = "m1".to_owned();
        head_failed.chat_id = "c1".to_owned();
        head_failed.timestamp = "2026-12-27T10:00:00Z".to_owned();
        head_failed.status = "failed".to_owned();
        head_failed.raw_metadata = Some(json!({
            "send_error": { "code": "http_400", "message": "", "at": "x" }
        }));

        let mut later_same_chat = message();
        later_same_chat.id = "local-2".to_owned();
        later_same_chat.chat_id = "c1".to_owned();
        later_same_chat.client_id = Some("client-2".to_owned());
        later_same_chat.timestamp = "2026-12-27T10:00:01Z".to_owned();

        let mut other_chat = message();
        other_chat.id = "local-3".to_owned();
        other_chat.chat_id = "c2".to_owned();
        other_chat.client_id = Some("client-3".to_owned());
        other_chat.timestamp = "2026-12-27T10:00:02Z".to_owned();

        let rows = vec![
            head_failed.clone(),
            later_same_chat.clone(),
            other_chat.clone(),
        ];
        let picked = select_auto_retry_head(&rows, should_auto_retry).expect("candidate");
        assert_eq!(picked.id, "local-3");

        // Even after c2 is gone, a failed head blocks newer rows in c1.
        let only_c1 = vec![head_failed.clone(), later_same_chat.clone()];
        assert!(select_auto_retry_head(&only_c1, should_auto_retry).is_none());

        // A paused head blocks its chat too, but not other chats.
        let mut paused_head = message();
        paused_head.id = "local-4".to_owned();
        paused_head.chat_id = "c3".to_owned();
        paused_head.client_id = Some("client-4".to_owned());
        paused_head.timestamp = "2026-12-27T10:00:00Z".to_owned();
        paused_head.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "paused": true }
        }));
        let mut c3_later = paused_head.clone();
        c3_later.id = "local-5".to_owned();
        c3_later.client_id = Some("client-5".to_owned());
        c3_later.timestamp = "2026-12-27T10:00:01Z".to_owned();
        c3_later.raw_metadata = Some(json!({ "optimistic": true }));
        let rows = vec![paused_head, c3_later, other_chat];
        let picked = select_auto_retry_head(&rows, should_auto_retry).expect("other chat");
        assert_eq!(picked.id, "local-3");
    }
}
