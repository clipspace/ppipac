//! Application error type and the public JSON error envelope.
//!
//! Internal errors (SQL, I/O, crypto) are logged with their real cause but the
//! client only ever sees a stable code and a generic message. Never put
//! secrets, SQL, or message content in an `AppError` message.

#![allow(dead_code)]

use axum::http::header::RETRY_AFTER;
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;

/// Application error with the public JSON envelope used across the API:
/// `{"error":{"code":"...","message":"..."}}`.
#[derive(Debug)]
pub struct AppError {
    status: StatusCode,
    code: &'static str,
    message: String,
    retry_after_ms: Option<u64>,
    /// The underlying cause was a transient SQLite lock/busy error, so a
    /// caller retrying the whole transaction can succeed.
    busy: bool,
    /// Machine-readable facts a client needs to go on (never secrets).
    details: Option<Box<serde_json::Value>>,
}

impl AppError {
    fn new(status: StatusCode, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
            retry_after_ms: None,
            busy: false,
            details: None,
        }
    }

    #[must_use]
    pub fn with_details(mut self, details: serde_json::Value) -> Self {
        self.details = Some(Box::new(details));
        self
    }

    /// Tell the client (also with `Retry-After`) when another try makes sense.
    #[must_use]
    pub fn with_retry_after(mut self, wait: std::time::Duration) -> Self {
        self.retry_after_ms = Some(u64::try_from(wait.as_millis()).unwrap_or(u64::MAX));
        self
    }

    #[must_use]
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, "bad_request", message)
    }

    /// A 400 with a domain-specific stable code (for example
    /// `cannot_open_direct`).
    #[must_use]
    pub fn bad_request_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_REQUEST, code, message)
    }

    #[must_use]
    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", message)
    }

    /// A 401 with a domain-specific stable code (for example
    /// `instagram_session_expired`).
    #[must_use]
    pub fn unauthorized_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::UNAUTHORIZED, code, message)
    }

    #[must_use]
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, "forbidden", message)
    }

    /// A 403 with a domain-specific stable code (for example
    /// `registration_closed`).
    #[must_use]
    pub fn forbidden_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::FORBIDDEN, code, message)
    }

    #[must_use]
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "not_found", message)
    }

    /// A 404 with a domain-specific stable code (for example
    /// `media_restoring`).
    #[must_use]
    pub fn not_found_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, code, message)
    }

    #[must_use]
    pub fn conflict(message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, "conflict", message)
    }

    /// A 409 with a domain-specific stable code (for example `already_setup`).
    #[must_use]
    pub fn conflict_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::CONFLICT, code, message)
    }

    #[must_use]
    pub fn locked(message: impl Into<String>) -> Self {
        Self::new(StatusCode::LOCKED, "locked", message)
    }

    /// A 423 with a domain-specific stable code (for example `vault_locked`).
    #[must_use]
    pub fn locked_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::LOCKED, code, message)
    }

    /// The search index is still being built; retry after `retry_after_ms`.
    #[must_use]
    pub fn index_building(retry_after_ms: u64) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            code: "index_building",
            message: "the search index is building; retry shortly".to_owned(),
            retry_after_ms: Some(retry_after_ms),
            busy: false,
            details: None,
        }
    }

    #[must_use]
    pub fn gone(message: impl Into<String>) -> Self {
        Self::new(StatusCode::GONE, "gone", message)
    }

    #[must_use]
    pub fn payload_too_large(message: impl Into<String>) -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, "payload_too_large", message)
    }

    /// A 413 with a domain-specific stable code (for example `audio_too_large`).
    #[must_use]
    pub fn payload_too_large_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::PAYLOAD_TOO_LARGE, code, message)
    }

    #[must_use]
    pub fn too_many_requests(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "too_many_requests", message)
    }

    /// The upstream bridge/source is rate limiting requests. Uses the stable
    /// name shared with the bridge error envelopes (`rate_limited`).
    #[must_use]
    pub fn rate_limited(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "rate_limited", message)
    }

    /// The source cannot start a direct chat (for example Facebook Graph or a
    /// Telegram bot for an unknown chat). 422 keeps the envelope distinct from
    /// malformed input (400) and a server fault (500).
    #[must_use]
    pub fn unsupported_source(message: impl Into<String>) -> Self {
        Self::new(
            StatusCode::UNPROCESSABLE_ENTITY,
            "unsupported_source",
            message,
        )
    }

    #[must_use]
    pub fn not_implemented(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_IMPLEMENTED, "not_implemented", message)
    }

    /// The target of this event (chat or message row) does not exist *yet*.
    /// The bridge retries `425 Too Early`; a 404 is treated as final.
    #[must_use]
    pub fn retry_later(message: impl Into<String>) -> Self {
        Self::new(StatusCode::TOO_EARLY, "retry_later", message)
    }

    #[must_use]
    pub fn bad_gateway(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, "bad_gateway", message)
    }

    /// A 502 with a domain-specific stable code (for example
    /// `drive_unavailable`).
    #[must_use]
    pub fn bad_gateway_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, code, message)
    }

    /// A 503 with a domain-specific stable code (for example
    /// `drive_not_configured`).
    #[must_use]
    pub fn service_unavailable_code(code: &'static str, message: impl Into<String>) -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, code, message)
    }

    /// The source/account does not advertise this capability.
    #[must_use]
    pub fn unsupported_capability(message: impl Into<String>) -> Self {
        Self::conflict_code("unsupported_capability", message)
    }

    #[must_use]
    pub fn account_not_found(message: impl Into<String>) -> Self {
        Self::new(StatusCode::NOT_FOUND, "account_not_found", message)
    }

    #[must_use]
    pub fn bridge_unavailable(message: impl Into<String>) -> Self {
        Self::new(StatusCode::BAD_GATEWAY, "bridge_unavailable", message)
    }

    #[must_use]
    pub fn poll_closed(message: impl Into<String>) -> Self {
        Self::conflict_code("poll_closed", message)
    }

    #[must_use]
    pub fn already_voted(message: impl Into<String>) -> Self {
        Self::conflict_code("already_voted", message)
    }

    /// Log the real cause and return a generic 500. The detail is never sent to
    /// the client.
    #[must_use]
    pub fn internal(detail: impl std::fmt::Display) -> Self {
        tracing::error!(error = %detail, "internal server error");
        Self::new(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "internal server error",
        )
    }

    #[must_use]
    pub const fn status(&self) -> StatusCode {
        self.status
    }

    #[must_use]
    pub const fn code(&self) -> &'static str {
        self.code
    }

    #[must_use]
    pub fn message(&self) -> &str {
        &self.message
    }

    /// The cause was a transient SQLite lock; retrying the transaction is safe.
    #[must_use]
    pub const fn is_busy(&self) -> bool {
        self.busy
    }
}

impl std::fmt::Display for AppError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for AppError {}

impl From<sqlx::Error> for AppError {
    fn from(error: sqlx::Error) -> Self {
        let busy = sqlx_is_busy(&error);
        let mut app = Self::internal(format_args!("sqlx error: {error}"));
        app.busy = busy;
        app
    }
}

/// SQLite reports contention as BUSY/LOCKED (primary codes 5/6, extended
/// codes such as BUSY_SNAPSHOT 517): the statement may be retried.
fn sqlx_is_busy(error: &sqlx::Error) -> bool {
    let sqlx::Error::Database(database) = error else {
        return false;
    };
    if matches!(
        database.code().as_deref(),
        Some("5") | Some("6") | Some("261") | Some("262") | Some("517")
    ) {
        return true;
    }
    let message = database.message().to_ascii_lowercase();
    message.contains("database is locked")
        || message.contains("database table is locked")
        || message.contains("busy")
}

impl From<anyhow::Error> for AppError {
    fn from(error: anyhow::Error) -> Self {
        Self::internal(format_args!("{error:#}"))
    }
}

impl From<std::io::Error> for AppError {
    fn from(error: std::io::Error) -> Self {
        Self::internal(format_args!("io error: {error}"))
    }
}

#[derive(Debug, Serialize)]
pub struct ApiErrorBody {
    pub error: ApiErrorDetail,
}

#[derive(Debug, Serialize)]
pub struct ApiErrorDetail {
    pub code: &'static str,
    pub message: String,
    /// Present on `409 index_building` so clients know when to retry.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Box<serde_json::Value>>,
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        let retry_after = self.retry_after_ms;
        let body = ApiErrorBody {
            error: ApiErrorDetail {
                code: self.code,
                message: self.message,
                retry_after_ms: self.retry_after_ms,
                details: self.details,
            },
        };
        let mut response = (self.status, Json(body)).into_response();
        if let Some(milliseconds) = retry_after {
            let seconds = milliseconds.div_ceil(1000).max(1).to_string();
            if let Ok(value) = HeaderValue::from_str(&seconds) {
                response.headers_mut().insert(RETRY_AFTER, value);
            }
        }
        response
    }
}

pub type ApiResult<T> = Result<T, AppError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_statuses_and_codes() {
        assert_eq!(AppError::bad_request("x").status(), StatusCode::BAD_REQUEST);
        assert_eq!(AppError::bad_request("x").code(), "bad_request");
        assert_eq!(
            AppError::unauthorized("x").status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(AppError::forbidden("x").status(), StatusCode::FORBIDDEN);
        assert_eq!(AppError::not_found("x").status(), StatusCode::NOT_FOUND);
        assert_eq!(AppError::conflict("x").status(), StatusCode::CONFLICT);
        assert_eq!(AppError::locked("x").status(), StatusCode::LOCKED);
        assert_eq!(AppError::gone("x").status(), StatusCode::GONE);
        assert_eq!(
            AppError::payload_too_large("x").status(),
            StatusCode::PAYLOAD_TOO_LARGE
        );
        assert_eq!(AppError::bad_gateway("x").status(), StatusCode::BAD_GATEWAY);
    }

    #[test]
    fn internal_does_not_leak_details() {
        let error = AppError::internal("secret sql detail");
        assert_eq!(error.status(), StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(error.code(), "internal_error");
        assert_eq!(error.message(), "internal server error");
    }

    #[tokio::test]
    async fn serializes_error_envelope() {
        let response = AppError::not_found("no such chat").into_response();
        assert_eq!(response.status(), StatusCode::NOT_FOUND);
        let body = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body");
        let value: serde_json::Value = serde_json::from_slice(&body).expect("json");
        assert_eq!(value["error"]["code"], "not_found");
        assert_eq!(value["error"]["message"], "no such chat");
    }
}
