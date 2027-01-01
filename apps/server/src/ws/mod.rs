//! Per-user WebSocket broadcast hub and the `/api/v1/ws` endpoint.
//!
//! Events are hints, not a durable log: clients refetch after reconnect. The
//! hub drops slow consumers (bounded broadcast channel) instead of letting them
//! block the bridge pipeline.

use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{FromRequestParts, Query, State};
use axum::http::request::Parts;
use axum::response::Response;
use serde::Deserialize;
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::error::AppError;
use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct WsQuery {
    pub token: Option<String>,
    /// `compact=1` strips provider `raw_metadata` from message events on this
    /// socket; other clients keep the full payload.
    pub compact: Option<String>,
}

/// Validate the query token before the upgrade requirements are checked, so a
/// caller without credentials gets `401` rather than `426`.
pub struct WsAuth {
    pub user_id: Uuid,
    pub token_hash: [u8; 32],
    pub compact: bool,
}

impl FromRequestParts<Arc<AppState>> for WsAuth {
    type Rejection = AppError;

    async fn from_request_parts(
        parts: &mut Parts,
        state: &Arc<AppState>,
    ) -> Result<Self, Self::Rejection> {
        let Query(query) = Query::<WsQuery>::from_request_parts(parts, state)
            .await
            .map_err(|_| AppError::bad_request("invalid query parameters"))?;
        let token = query
            .token
            .as_deref()
            .filter(|token| !token.is_empty())
            .ok_or_else(|| AppError::unauthorized("missing session token"))?;
        let session = state.auth.validate_token(token).await?;
        let compact = query
            .compact
            .as_deref()
            .is_some_and(|value| value == "1" || value.eq_ignore_ascii_case("true"));
        Ok(Self {
            user_id: session.user.id,
            token_hash: session.token_hash,
            compact,
        })
    }
}

/// One serialized event addressed to a single user.
#[derive(Debug, Clone)]
pub struct ServerEvent {
    pub user_id: Uuid,
    pub payload: String,
}

/// Fan-out point for real-time events. Cheap to clone (the sender is shared).
#[derive(Clone)]
pub struct WsHub {
    sender: broadcast::Sender<ServerEvent>,
    revoked: broadcast::Sender<RevokedSession>,
}

#[derive(Debug, Clone)]
pub struct RevokedSession {
    pub user_id: Uuid,
    pub token_hash: [u8; 32],
}

impl std::fmt::Debug for WsHub {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WsHub")
            .field("subscribers", &self.sender.receiver_count())
            .finish()
    }
}

impl WsHub {
    #[must_use]
    pub fn new(capacity: usize) -> Self {
        let (sender, _) = broadcast::channel(capacity.max(1));
        let (revoked, _) = broadcast::channel(capacity.max(1));
        Self { sender, revoked }
    }

    /// Serialize and publish an event. Events with no connected clients are
    /// dropped, which is expected: the WebSocket stream is not a durable log.
    #[allow(clippy::needless_pass_by_value)] // mirrors the documented hub API
    pub fn broadcast(&self, user_id: Uuid, payload: serde_json::Value) {
        let event = ServerEvent {
            user_id,
            payload: payload.to_string(),
        };
        // A send error only means there are no subscribers right now.
        let _ = self.sender.send(event);
    }

    #[must_use]
    pub fn subscribe(&self) -> broadcast::Receiver<ServerEvent> {
        self.sender.subscribe()
    }

    /// Close every socket opened with this session token (logout, lock,
    /// expiry). The socket loop also revalidates periodically as a fallback.
    pub fn revoke_session(&self, user_id: Uuid, token_hash: [u8; 32]) {
        let _ = self.revoked.send(RevokedSession {
            user_id,
            token_hash,
        });
    }

    #[must_use]
    pub fn subscribe_revocations(&self) -> broadcast::Receiver<RevokedSession> {
        self.revoked.subscribe()
    }
}

pub async fn handler(
    WsAuth {
        user_id,
        token_hash,
        compact,
    }: WsAuth,
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> Result<Response, AppError> {
    let hub = state.ws.clone();
    let boot_state = Arc::clone(&state);
    Ok(ws.on_upgrade(move |socket| {
        handle_socket(socket, hub, boot_state, user_id, token_hash, compact)
    }))
}

/// Filter `raw_metadata` on message event payloads for a compact socket using
/// the same allowlist as the REST `compact=1` endpoints. If no allowlisted key
/// remains, `raw_metadata` is set to `null` (never removed) so the message
/// keeps the same shape as REST responses. Other event types pass through
/// unchanged; malformed payloads are forwarded verbatim so a formatting change
/// cannot drop an event.
fn compact_event_payload(payload: &str) -> String {
    let Ok(mut value) = serde_json::from_str::<serde_json::Value>(payload) else {
        return payload.to_owned();
    };
    let kind = value.get("type").and_then(serde_json::Value::as_str);
    if matches!(kind, Some("message.new" | "message.updated")) {
        if let Some(message) = value
            .get_mut("data")
            .and_then(|data| data.get_mut("message"))
            .and_then(serde_json::Value::as_object_mut)
        {
            let Some(existing) = message.get("raw_metadata") else {
                return payload.to_owned();
            };
            let filtered =
                crate::models::compact_raw_metadata(existing).unwrap_or(serde_json::Value::Null);
            if filtered == *existing {
                return payload.to_owned();
            }
            message.insert("raw_metadata".to_owned(), filtered);
            return value.to_string();
        }
    }
    payload.to_owned()
}

async fn handle_socket(
    mut socket: WebSocket,
    hub: WsHub,
    state: Arc<AppState>,
    user_id: Uuid,
    token_hash: [u8; 32],
    compact: bool,
) {
    let ready = serde_json::json!({
        "type": "ready",
        "data": {
            "version": env!("CARGO_PKG_VERSION"),
            "protocol": 1,
            "user_id": user_id.to_string(),
        }
    });

    if send_json(&mut socket, &ready).await.is_err() {
        return;
    }

    let mut events = hub.subscribe();
    // Replay the current per-user pairing state/code after `ready`, so a
    // reloaded or reconnected client recovers a still-valid code without
    // opening a new bridge socket.
    match crate::api::whatsapp_pairing_replay_events(&state, user_id).await {
        Ok(replay) => {
            for payload in replay {
                if send_json(&mut socket, &payload).await.is_err() {
                    return;
                }
            }
        }
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                "could not replay WhatsApp pairing state on WebSocket connect"
            );
        }
    }
    let mut revocations = hub.subscribe_revocations();
    loop {
        tokio::select! {
            revocation = revocations.recv() => {
                match revocation {
                    Ok(revoked) if revoked.user_id == user_id && revoked.token_hash == token_hash => break,
                    Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(text))) => {
                        if is_ping(&text) && send_json(&mut socket, &serde_json::json!({"type": "pong"})).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if socket.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_)) | Err(_)) | None => break,
                    Some(Ok(Message::Binary(_) | Message::Pong(_))) => {}
                }
            }
            event = events.recv() => {
                match event {
                    Ok(event) if event.user_id == user_id => {
                        let payload = if compact {
                            compact_event_payload(&event.payload)
                        } else {
                            event.payload
                        };
                        if socket.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    // Another user's event, or a slow consumer that missed
                    // events: keep waiting without closing the socket.
                    Ok(_) | Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
}

async fn send_json(socket: &mut WebSocket, value: &serde_json::Value) -> Result<(), axum::Error> {
    socket.send(Message::Text(value.to_string().into())).await
}

fn is_ping(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text)
        .ok()
        .and_then(|value| {
            value
                .get("type")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        })
        .is_some_and(|kind| kind == "ping")
}

#[cfg(test)]
mod tests {
    use super::compact_event_payload;

    #[test]
    fn compact_event_payload_filters_message_raw_metadata_only_for_compact_sockets() {
        let payload = serde_json::json!({
            "type": "message.new",
            "data": {
                "message": {
                    "id": "m1",
                    "text": "hello",
                    "raw_metadata": {
                        "huge": "x".repeat(1024),
                        "media_group_id": "g1",
                        "mention_all": true,
                        "activity_type": " member_joined ",
                        "activity_id": "act-1",
                        "activity_actor_ids": ["7"],
                        "activity_target_ids": ["99"],
                        "activity_actor_names": [" Alice "],
                        "activity_target_names": ["Bob"],
                        "actor_name": "Alice",
                        "target_name": "Bob"
                    }
                }
            }
        })
        .to_string();
        let compacted: serde_json::Value =
            serde_json::from_str(&compact_event_payload(&payload)).expect("json");
        assert_eq!(
            compacted["data"]["message"]["raw_metadata"],
            serde_json::json!({
                "media_group_id": "g1",
                "mention_all": true,
                "activity_type": "member_joined",
                "activity_id": "act-1",
                "activity_actor_ids": ["7"],
                "activity_target_ids": ["99"],
                "activity_actor_names": ["Alice"],
                "activity_target_names": ["Bob"],
                "actor_name": "Alice",
                "target_name": "Bob"
            })
        );
        assert_eq!(compacted["data"]["message"]["text"], "hello");

        let provider_only = serde_json::json!({
            "type": "message.updated",
            "data": {
                "message": {
                    "id": "m2",
                    "raw_metadata": {"provider_blob": "x"}
                }
            }
        })
        .to_string();
        let compacted: serde_json::Value =
            serde_json::from_str(&compact_event_payload(&provider_only)).expect("json");
        assert!(compacted["data"]["message"]
            .as_object()
            .expect("message")
            .contains_key("raw_metadata"));
        assert!(compacted["data"]["message"]["raw_metadata"].is_null());

        let other = serde_json::json!({"type": "chat.updated", "data": {}}).to_string();
        assert_eq!(compact_event_payload(&other), other);
        assert_eq!(compact_event_payload("not json"), "not json");
    }
}
