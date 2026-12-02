//! WebSocket endpoint stub.
//!
//! Phase 0 accepts the connection after a superficial token check and sends a
//! single `ready` event. Phase 1 adds session-token verification, a per-user
//! broadcast hub, and the event types documented in `docs/API.md`.

use std::sync::Arc;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::response::Response;
use serde::Deserialize;

use crate::state::AppState;

#[derive(Debug, Deserialize)]
pub struct WsQuery {
    pub token: Option<String>,
}

pub async fn handler(
    ws: WebSocketUpgrade,
    State(_state): State<Arc<AppState>>,
    Query(query): Query<WsQuery>,
) -> Response {
    // Authentication is deliberately not enforced in phase 0. Never treat this
    // as a security boundary: the feature agent must validate the token before
    // accepting the upgrade.
    if query.token.as_deref().is_none_or(str::is_empty) {
        tracing::debug!("websocket connection without a token (phase 0 accepts it)");
    }
    ws.on_upgrade(handle_socket)
}

async fn handle_socket(mut socket: WebSocket) {
    let ready = serde_json::json!({
        "type": "ready",
        "data": {
            "version": env!("CARGO_PKG_VERSION"),
            "protocol": 1
        }
    });

    if socket
        .send(Message::Text(ready.to_string().into()))
        .await
        .is_err()
    {
        return;
    }

    while let Some(Ok(message)) = socket.recv().await {
        match message {
            Message::Ping(payload) => {
                if socket.send(Message::Pong(payload)).await.is_err() {
                    break;
                }
            }
            Message::Text(text) => {
                let is_ping = serde_json::from_str::<serde_json::Value>(&text)
                    .ok()
                    .and_then(|value| {
                        value
                            .get("type")
                            .and_then(serde_json::Value::as_str)
                            .map(str::to_owned)
                    })
                    .is_some_and(|kind| kind == "ping");
                if is_ping
                    && socket
                        .send(Message::Text(r#"{"type":"pong"}"#.into()))
                        .await
                        .is_err()
                {
                    break;
                }
            }
            Message::Close(_) => break,
            Message::Binary(_) | Message::Pong(_) => {}
        }
    }
}
