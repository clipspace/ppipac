//! Offline outbox classification and retry scheduling for the desktop client.
//!
//! The pure helpers here decide whether a failed send should be queued for an
//! automatic retry, how long to wait before trying again, and how cached
//! server errors map to network/transient/auth/locked/permanent buckets.

use chrono::{DateTime, Utc};
use serde_json::Value;

use crate::error::CoreError;
use crate::models::Message;

pub const RETRY_BASE_BACKOFF_MS: u64 = 2_000;
pub const RETRY_MAX_BACKOFF_MS: u64 = 60_000;
/// A queued row older than this is stuck enough to surface in the UI.
pub const OUTBOX_STALLED_MS: i64 = 12_000;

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
        | "upload_aborted" | "aborted" | "abort" | "operation_aborted" | "request_aborted"
        | "fetch_failed" | "fetch_error" => return SendFailureKind::Network,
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

fn outbox_object(message: &Message) -> Option<&serde_json::Map<String, Value>> {
    metadata_object(message)
        .and_then(|metadata| metadata.get("outbox"))
        .and_then(Value::as_object)
}

fn send_error_code(message: &Message) -> Option<String> {
    metadata_object(message)
        .and_then(|metadata| metadata.get("send_error"))
        .and_then(Value::as_object)
        .and_then(|error| error.get("code"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|code| !code.is_empty())
        .map(str::to_ascii_lowercase)
}

/// Network id that proves the bridge dispatched the row, when exposed.
#[must_use]
pub fn message_remote_id(message: &Message) -> Option<&str> {
    if let Some(direct) = message
        .remote_id
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        return Some(direct);
    }
    metadata_object(message)
        .and_then(|metadata| metadata.get("remote_id"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn has_client_id(message: &Message) -> bool {
    message
        .client_id
        .as_deref()
        .is_some_and(|id| !id.trim().is_empty())
}

/// True when an outgoing server row is still `pending` without a bridge remote
/// id: the request was accepted but delivery is not confirmed yet.
#[must_use]
pub fn is_uncertain_pending(message: &Message) -> bool {
    message.direction == "outgoing"
        && !message.deleted
        && message.status == "pending"
        && has_client_id(message)
        && message_remote_id(message).is_none()
}

/// A pending row that already carries a bridge remote id was accepted by the
/// bridge, so it must not be retried or block the chat's FIFO head.
#[must_use]
pub fn is_accepted_pending(message: &Message) -> bool {
    message.status == "pending" && message_remote_id(message).is_some()
}

/// Present an accepted pending row as sent; other statuses stay untouched.
#[must_use]
pub fn accepted_server_message(mut message: Message) -> Message {
    if is_accepted_pending(&message) {
        message.status = "sent".to_owned();
    }
    message
}

fn outbox_since_ms(message: &Message) -> Option<i64> {
    outbox_object(message)
        .and_then(|outbox| outbox.get("at"))
        .and_then(Value::as_str)
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .map(|at| at.timestamp_millis())
        .or_else(|| {
            DateTime::parse_from_rfc3339(&message.timestamp)
                .ok()
                .map(|at| at.timestamp_millis())
        })
}

/// A queued (or uncertain pending) row still waiting after the calm threshold.
#[must_use]
pub fn queued_row_stalled(message: &Message, now: DateTime<Utc>) -> bool {
    if !is_queued(message) && !is_uncertain_pending(message) {
        return false;
    }
    let Some(since) = outbox_since_ms(message) else {
        return false;
    };
    now.timestamp_millis().saturating_sub(since) >= OUTBOX_STALLED_MS
}

/// Online, a healthy send stays quiet; offline, locked, failed or stalled rows
/// still show their queued copy and Send now action.
#[must_use]
pub fn outbox_wait_detail_visible(message: &Message, online: bool, now: DateTime<Utc>) -> bool {
    if message.is_failed() || is_paused(message) {
        return true;
    }
    if !online {
        return true;
    }
    queued_row_stalled(message, now)
}

/// True when an outgoing message is a queued grey bubble with a subtle wait reason.
#[must_use]
pub fn waiting_outbox_copy(message: &Message) -> &'static str {
    match queued_error_code(message) {
        None => "Queued · waiting to send",
        Some(code) if code.eq_ignore_ascii_case("unconfirmed") => {
            "Queued · waiting for confirmation"
        }
        Some(code) if classify_failure_code(Some(code), None) == SendFailureKind::Network => {
            "Queued · sends when online"
        }
        Some(_) => "Queued · will retry automatically",
    }
}

/// Normalized code of the last failure recorded on a queued row.
#[must_use]
pub fn queued_error_code(message: &Message) -> Option<&str> {
    outbox_object(message)
        .and_then(|outbox| outbox.get("code"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|code| !code.is_empty())
}

/// Error code for a failed outgoing row that should be auto-requeued.
/// Permanent/auth rejections and rows with a bridge remote id return `None`.
#[must_use]
pub fn retryable_failed_code(message: &Message) -> Option<String> {
    if message.direction != "outgoing"
        || message.deleted
        || message.status != "failed"
        || !has_client_id(message)
        || message_remote_id(message).is_some()
    {
        return None;
    }
    let outbox = outbox_object(message);
    let flag = outbox
        .and_then(|object| object.get("retryable"))
        .and_then(Value::as_bool);
    if let Some(retryable) = flag {
        if !retryable {
            return None;
        }
        let code = send_error_code(message)
            .or_else(|| {
                outbox
                    .and_then(|object| object.get("code"))
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|code| !code.is_empty())
                    .map(str::to_ascii_lowercase)
            })
            .unwrap_or_else(|| "network_error".to_owned());
        return Some(code);
    }
    let code = send_error_code(message)?;
    classify_failure_code(Some(&code), None)
        .is_retryable()
        .then_some(code)
}

/// Same as [`retryable_failed_code`] but skips rows the auto worker cannot
/// safely resend (polls, linked caption/media pairs and reserved client ids).
#[must_use]
pub fn requeueable_failure_code(message: &Message) -> Option<String> {
    if message.is_poll() || message.is_linked_caption() || message.is_linked_media() {
        return None;
    }
    let client_id = message.client_id.as_deref()?.trim();
    if client_id.is_empty() || client_id.starts_with("ppipac:") || client_id.starts_with("caption:")
    {
        return None;
    }
    retryable_failed_code(message)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SendResponseAction {
    Reconcile,
    Retry,
    Pause,
    Fail,
    Uncertain,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SendResponseDecision {
    pub action: SendResponseAction,
    pub code: String,
}

/// Decide what to do with the server row returned by a send request.
#[must_use]
pub fn decide_send_response(message: &Message) -> SendResponseDecision {
    if message.is_failed() {
        if message_remote_id(message).is_some() {
            return SendResponseDecision {
                action: SendResponseAction::Reconcile,
                code: String::new(),
            };
        }
        if let Some(code) = requeueable_failure_code(message) {
            return SendResponseDecision {
                action: SendResponseAction::Retry,
                code,
            };
        }
        let code = send_error_code(message).unwrap_or_else(|| "send_failed".to_owned());
        let action = if classify_failure_code(Some(&code), None).is_paused() {
            SendResponseAction::Pause
        } else {
            SendResponseAction::Fail
        };
        return SendResponseDecision { action, code };
    }
    if is_uncertain_pending(message) {
        return SendResponseDecision {
            action: SendResponseAction::Uncertain,
            code: "unconfirmed".to_owned(),
        };
    }
    SendResponseDecision {
        action: SendResponseAction::Reconcile,
        code: String::new(),
    }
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

/// Rows the retry handler accepts: failed, queued, paused, uncertain server
/// pending rows without a remote id, or a pending optimistic row left behind
/// by a crash/interruption.
#[must_use]
pub fn can_retry(message: &Message) -> bool {
    if message.direction != "outgoing" || message.deleted || is_accepted_pending(message) {
        return false;
    }
    message.is_failed()
        || is_queued(message)
        || is_paused(message)
        || is_uncertain_pending(message)
        || (message.status == "pending" && crate::sync::is_optimistic(message))
}

/// True when a failed outgoing message carries a retryable error code.
#[must_use]
pub fn message_auto_retryable(message: &Message) -> bool {
    retryable_failed_code(message).is_some()
}

/// Whether a cached row should be picked up by the automatic outbox worker.
#[must_use]
pub fn should_auto_retry(message: &Message) -> bool {
    if message.direction != "outgoing" || message.deleted || is_accepted_pending(message) {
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
        // or a crash was never settled; resend it idempotently. A server
        // pending row without a remote id is equally uncertain (no send
        // confirmation yet). An active in-process send is blocked by the app's
        // `send_in_flight` guard.
        return crate::sync::is_optimistic(message) || is_uncertain_pending(message);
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
                && !is_accepted_pending(message)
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
            remote_id: None,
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
        assert_eq!(
            classify_failure_code(Some("aborted"), None),
            SendFailureKind::Network
        );
        assert_eq!(
            classify_failure_code(Some("operation_aborted"), None),
            SendFailureKind::Network
        );
        assert_eq!(
            classify_failure_code(Some("http_504"), Some(504)),
            SendFailureKind::Transient
        );
        assert_eq!(
            classify_failure_code(Some("unconfirmed"), None),
            SendFailureKind::Transient
        );
    }

    #[test]
    fn send_response_decisions_cover_pending_and_failed_rows() {
        let mut pending = message();
        pending.id = "m1".to_owned();
        pending.raw_metadata = None;
        assert_eq!(
            decide_send_response(&pending),
            SendResponseDecision {
                action: SendResponseAction::Uncertain,
                code: "unconfirmed".to_owned()
            }
        );

        let mut dispatched = pending.clone();
        dispatched.remote_id = Some("wa-route".to_owned());
        assert_eq!(
            decide_send_response(&dispatched).action,
            SendResponseAction::Reconcile
        );

        let mut locked = pending.clone();
        locked.status = "failed".to_owned();
        locked.raw_metadata = Some(json!({
            "send_error": { "code": "locked", "message": "", "at": "x" }
        }));
        assert_eq!(
            decide_send_response(&locked).action,
            SendResponseAction::Pause
        );

        let mut permanent = locked.clone();
        permanent.raw_metadata = Some(json!({
            "send_error": { "code": "http_400", "message": "", "at": "x" }
        }));
        assert_eq!(
            decide_send_response(&permanent).action,
            SendResponseAction::Fail
        );
    }

    #[test]
    fn queued_copy_stays_subtle_for_uncertain_rows() {
        let mut queued = message();
        queued.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "code": "unconfirmed" }
        }));
        assert_eq!(
            waiting_outbox_copy(&queued),
            "Queued · waiting for confirmation"
        );

        let mut offline = queued.clone();
        offline.raw_metadata = Some(json!({
            "outbox": { "queued": true, "retryable": true, "code": "network_error" }
        }));
        assert_eq!(waiting_outbox_copy(&offline), "Queued · sends when online");

        let mut plain = queued.clone();
        plain.raw_metadata = Some(json!({
            "outbox": { "queued": true, "retryable": true }
        }));
        assert_eq!(waiting_outbox_copy(&plain), "Queued · waiting to send");
    }

    #[test]
    fn requeueable_failed_rows_skip_special_and_reserved_rows() {
        let mut failed = message();
        failed.id = "m1".to_owned();
        failed.status = "failed".to_owned();
        failed.raw_metadata = Some(json!({
            "send_error": { "code": "unconfirmed", "message": "", "at": "x" }
        }));
        assert_eq!(
            requeueable_failure_code(&failed).as_deref(),
            Some("unconfirmed")
        );

        let mut caption = failed.clone();
        caption.client_id = Some("caption:1".to_owned());
        assert!(requeueable_failure_code(&caption).is_none());

        let mut poll = failed.clone();
        poll.kind = "poll".to_owned();
        assert!(requeueable_failure_code(&poll).is_none());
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
        assert!(is_uncertain_pending(&server_pending));
        assert!(should_auto_retry(&server_pending));

        let mut dispatched = server_pending.clone();
        dispatched.remote_id = Some("wa-remote-1".to_owned());
        assert!(!is_uncertain_pending(&dispatched));
        assert!(!should_auto_retry(&dispatched));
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

        let mut unconfirmed = network_failed.clone();
        unconfirmed.raw_metadata = Some(json!({
            "send_error": { "code": "unconfirmed", "message": "no response", "at": "x" }
        }));
        assert!(should_auto_retry(&unconfirmed));
        assert_eq!(
            retryable_failed_code(&unconfirmed).as_deref(),
            Some("unconfirmed")
        );
        assert_eq!(
            decide_send_response(&unconfirmed),
            SendResponseDecision {
                action: SendResponseAction::Retry,
                code: "unconfirmed".to_owned()
            }
        );

        let mut dispatched_failed = unconfirmed.clone();
        dispatched_failed.remote_id = Some("wa-1".to_owned());
        assert!(!should_auto_retry(&dispatched_failed));
        assert_eq!(
            decide_send_response(&dispatched_failed).action,
            SendResponseAction::Reconcile
        );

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
        assert!(can_retry(&server_pending));
        assert!(should_auto_retry(&server_pending));

        let mut dispatched = server_pending.clone();
        dispatched.remote_id = Some("wa-remote-1".to_owned());
        assert!(!can_retry(&dispatched));
        assert!(!should_auto_retry(&dispatched));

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

    #[test]
    fn accepted_pending_with_remote_id_settles_as_sent() {
        let mut pending = message();
        pending.id = "m1".to_owned();
        pending.raw_metadata = None;
        pending.status = "pending".to_owned();
        pending.remote_id = Some("wa-remote-1".to_owned());
        assert!(is_accepted_pending(&pending));
        assert!(accepted_server_message(pending.clone()).status == "sent");
        assert!(!can_retry(&pending));
        assert!(!should_auto_retry(&pending));

        let mut failed = pending.clone();
        failed.status = "failed".to_owned();
        assert!(!is_accepted_pending(&failed));
        assert_eq!(accepted_server_message(failed.clone()).status, "failed");

        let mut uncertain = pending.clone();
        uncertain.remote_id = None;
        assert!(!is_accepted_pending(&uncertain));
        assert_eq!(accepted_server_message(uncertain).status, "pending");
    }

    #[test]
    fn accepted_pending_head_does_not_block_later_sends() {
        let mut accepted = message();
        accepted.id = "m1".to_owned();
        accepted.chat_id = "c1".to_owned();
        accepted.timestamp = "2026-12-27T10:00:00Z".to_owned();
        accepted.raw_metadata = None;
        accepted.remote_id = Some("wa-remote-1".to_owned());

        let mut later = message();
        later.id = "local-2".to_owned();
        later.chat_id = "c1".to_owned();
        later.client_id = Some("client-2".to_owned());
        later.timestamp = "2026-12-27T10:00:01Z".to_owned();
        later.raw_metadata = Some(json!({ "optimistic": true }));

        let rows = vec![accepted, later];
        let picked = select_auto_retry_head(&rows, should_auto_retry).expect("later row");
        assert_eq!(picked.id, "local-2");
    }

    #[test]
    fn queued_ui_stays_quiet_while_online_unless_stalled() {
        let now = DateTime::parse_from_rfc3339("2026-12-27T10:00:13Z")
            .expect("now")
            .with_timezone(&Utc);
        let mut queued = message();
        queued.raw_metadata = Some(json!({
            "optimistic": true,
            "outbox": { "queued": true, "retryable": true, "code": "network_error", "at": "2026-12-27T10:00:00Z" }
        }));
        assert!(!queued_row_stalled(
            &queued,
            now - chrono::Duration::seconds(5)
        ));
        assert!(!outbox_wait_detail_visible(
            &queued,
            true,
            now - chrono::Duration::seconds(5)
        ));
        assert!(queued_row_stalled(&queued, now));
        assert!(outbox_wait_detail_visible(&queued, true, now));
        assert!(outbox_wait_detail_visible(
            &queued,
            false,
            now - chrono::Duration::seconds(5)
        ));

        let mut paused = queued.clone();
        paused.raw_metadata = Some(json!({
            "outbox": { "queued": true, "paused": true, "code": "locked" }
        }));
        assert!(outbox_wait_detail_visible(
            &paused,
            true,
            now - chrono::Duration::seconds(5)
        ));
    }
}
