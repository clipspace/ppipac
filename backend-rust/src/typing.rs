//! Typing indicator expiry + broadcast helpers shared by REST, channels and WS.
//!
//! Typing is a transient hint: it is never persisted, carries an `until`
//! timestamp 5 seconds in the future and is re-broadcast as a `typing`
//! envelope on the same bus that carries `message.new` events.

use axum::body::Bytes;
use chrono::{Duration, Utc};

use crate::error::ApiError;
use crate::models::{RealtimeEvent, TypingResponse};
use crate::state::AppState;
use crate::store::TYPING_TTL_SECONDS;

/// Parses `{isTyping}` from an optional JSON body (empty body means `true`).
pub fn parse_is_typing(body: &Bytes) -> Result<bool, ApiError> {
    if body.is_empty() {
        return Ok(true);
    }
    let value: serde_json::Value = serde_json::from_slice(body)
        .map_err(|error| ApiError::validation(format!("Invalid request body: {error}")))?;
    if !value.is_object() {
        return Err(ApiError::validation("Typing body must be a JSON object"));
    }
    Ok(value
        .get("isTyping")
        .or_else(|| value.get("is_typing"))
        .or_else(|| value.get("typing"))
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(true))
}

/// Publishes a `typing` envelope and returns the REST response shape.
pub fn publish_typing(
    state: &AppState,
    conversation_id: &str,
    user_id: &str,
    is_typing: bool,
) -> (TypingResponse, RealtimeEvent) {
    let now = Utc::now();
    let until = if is_typing {
        now + Duration::seconds(TYPING_TTL_SECONDS)
    } else {
        now
    };
    let response = TypingResponse {
        chat_id: conversation_id.to_string(),
        user_id: user_id.to_string(),
        until,
    };
    let event = state.publish(
        "typing",
        Some(conversation_id.to_string()),
        serde_json::json!({
            "chatId": conversation_id,
            "userId": user_id,
            "until": until,
        }),
    );
    (response, event)
}
