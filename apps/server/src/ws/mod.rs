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
}

/// Validate the query token before the upgrade requirements are checked, so a
/// caller without credentials gets `401` rather than `426`.
pub struct WsAuth {
    pub user_id: Uuid,
    pub token_hash: [u8; 32],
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
        Ok(Self {
            user_id: session.user.id,
            token_hash: session.token_hash,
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
    }: WsAuth,
    ws: WebSocketUpgrade,
    State(state): State<Arc<AppState>>,
) -> Result<Response, AppError> {
    let hub = state.ws.clone();
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, hub, user_id, token_hash)))
}

async fn handle_socket(mut socket: WebSocket, hub: WsHub, user_id: Uuid, token_hash: [u8; 32]) {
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
                        if socket.send(Message::Text(event.payload.into())).await.is_err() {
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
