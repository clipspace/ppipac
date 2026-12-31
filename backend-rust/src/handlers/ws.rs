use std::convert::Infallible;

use axum::{
    extract::{
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    http::HeaderMap,
    response::{
        sse::{Event, KeepAlive, Sse},
        Response,
    },
    Json,
};
use chrono::Utc;
use futures_util::{stream::Stream, SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::{broadcast::error::RecvError, mpsc};

use crate::auth::Actor;
use crate::error::ApiError;
use crate::models::{RealtimeEvent, SyncQuery, SyncResponse, User};
use crate::state::AppState;

#[derive(Debug, Default, Deserialize)]
pub struct WsQuery {
    /// Single-use short-lived ticket from `POST /api/v1/auth/ws-ticket`.
    pub ticket: Option<String>,
    /// Access token alternative (not required in open demo mode).
    pub token: Option<String>,
    /// Demo identity (user id, handle or email) when no ticket/token is used.
    #[serde(rename = "userId", alias = "user_id", alias = "user")]
    pub user_id: Option<String>,
    /// Resume events after this sequence number.
    pub since: Option<u64>,
}

fn resolve_since(query_since: Option<u64>, headers: &HeaderMap) -> u64 {
    if let Some(since) = query_since {
        return since;
    }
    headers
        .get("last-event-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.trim().parse::<u64>().ok())
        .unwrap_or(0)
}

/// WebSocket at `/api/v1/ws` (aliases `/ws`, `/api/ws`).
///
/// Frames are realtime envelopes `{seq, type, ts, chatId?, data}`:
/// `message.new|updated|deleted`, `reaction.updated`, `receipt.read`, `typing`,
/// `presence`, `poll.updated`, `story.seen`, `call.incoming|call.state`,
/// `sync.required`. Reconnect with `?since=<lastSeq>` (or `Last-Event-ID`).
/// Clients may send `{"type":"typing","chatId":"...","isTyping":true}` and
/// `{"type":"ping"}` (answered with a plain `{"type":"pong","timestamp":"..."}`).
pub async fn ws_handler(
    State(state): State<AppState>,
    Query(query): Query<WsQuery>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    let user = state.resolve_realtime_actor(
        &headers,
        query.ticket.as_deref(),
        query.token.as_deref(),
        query.user_id.as_deref(),
    )?;
    let since = resolve_since(query.since, &headers);
    tracing::debug!(user_id = %user.id, since, "websocket upgrade accepted");
    Ok(ws.on_upgrade(move |socket| handle_socket(socket, state, user, since)))
}

fn make_sync_required(since: u64, latest_seq: u64) -> RealtimeEvent {
    RealtimeEvent {
        seq: latest_seq,
        event_type: "sync.required".to_string(),
        ts: Utc::now(),
        chat_id: None,
        data: serde_json::json!({ "since": since }),
    }
}

async fn handle_socket(socket: WebSocket, state: AppState, user: User, since: u64) {
    let (mut sender, mut receiver) = socket.split();
    // Subscribe before taking the replay snapshot so no event can slip through
    // the gap between replay and live forwarding.
    let mut events = state.subscribe();
    let (replay, latest_seq, sync_required) = state.events_since(since, Some(&user.id));

    let (out_tx, mut out_rx) = mpsc::channel::<String>(32);
    let mut last_sent = since.min(latest_seq);

    if sync_required {
        let event = make_sync_required(since, latest_seq);
        if let Ok(json) = serde_json::to_string(&event) {
            if sender.send(WsMessage::Text(json.into())).await.is_err() {
                return;
            }
        }
        last_sent = latest_seq;
    } else {
        for event in &replay {
            let Ok(json) = serde_json::to_string(event) else {
                continue;
            };
            if sender.send(WsMessage::Text(json.into())).await.is_err() {
                return;
            }
            last_sent = last_sent.max(event.seq);
        }
    }

    // Presence: announce the first live connection of a user.
    if state.ws_connected(&user.id) {
        let payload = state.presence_payload(&user.id);
        state.publish("presence", None, payload);
    }

    let reader_state = state.clone();
    let reader_user_id = user.id.clone();
    let reader_task = tokio::spawn(async move {
        while let Some(Ok(message)) = receiver.next().await {
            match message {
                WsMessage::Close(_) => break,
                WsMessage::Text(text) => {
                    let Ok(value) = serde_json::from_str::<serde_json::Value>(&text) else {
                        continue;
                    };
                    match value.get("type").and_then(|kind| kind.as_str()) {
                        Some("ping") => {
                            let pong = serde_json::json!({
                                "type": "pong",
                                "timestamp": Utc::now(),
                            });
                            if out_tx.send(pong.to_string()).await.is_err() {
                                break;
                            }
                        }
                        Some("typing") => {
                            let chat_id = value
                                .get("chatId")
                                .or_else(|| value.get("chat_id"))
                                .and_then(|v| v.as_str())
                                .map(str::trim)
                                .filter(|v| !v.is_empty());
                            let Some(chat_id) = chat_id else {
                                continue;
                            };
                            let is_typing = value
                                .get("isTyping")
                                .or_else(|| value.get("is_typing"))
                                .or_else(|| value.get("typing"))
                                .and_then(|v| v.as_bool())
                                .unwrap_or(true);
                            let allowed = {
                                let store = reader_state.store.read().expect("store lock poisoned");
                                store.is_conversation_member(chat_id, &reader_user_id)
                            };
                            if allowed {
                                let now = Utc::now();
                                let until = if is_typing {
                                    now + chrono::Duration::seconds(5)
                                } else {
                                    now
                                };
                                reader_state.publish(
                                    "typing",
                                    Some(chat_id.to_string()),
                                    serde_json::json!({
                                        "chatId": chat_id,
                                        "userId": reader_user_id,
                                        "until": until,
                                    }),
                                );
                            }
                        }
                        _ => {}
                    }
                }
                _ => {}
            }
        }
    });

    loop {
        tokio::select! {
            result = events.recv() => {
                match result {
                    Ok(event) => {
                        if event.seq <= last_sent {
                            continue;
                        }
                        last_sent = event.seq;
                        if !state.event_visible(&event, &user.id) {
                            continue;
                        }
                        let Ok(json) = serde_json::to_string(&event) else {
                            continue;
                        };
                        if sender.send(WsMessage::Text(json.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(RecvError::Lagged(skipped)) => {
                        tracing::warn!(skipped, "websocket client lagged behind event stream");
                        continue;
                    }
                    Err(RecvError::Closed) => break,
                }
            }
            direct = out_rx.recv() => {
                match direct {
                    Some(json) => {
                        if sender.send(WsMessage::Text(json.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                }
            }
        }
    }

    reader_task.abort();
    if state.ws_disconnected(&user.id) {
        let payload = state.presence_payload(&user.id);
        state.publish("presence", None, payload);
    }
}

/// SSE fallback carrying the same realtime envelopes as the WebSocket.
pub async fn sse_events(
    State(state): State<AppState>,
    Query(query): Query<WsQuery>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let user = state.resolve_realtime_actor(
        &headers,
        query.ticket.as_deref(),
        query.token.as_deref(),
        query.user_id.as_deref(),
    )?;
    let since = resolve_since(query.since, &headers);
    let rx = state.subscribe();
    let (replay, latest_seq, sync_required) = state.events_since(since, Some(&user.id));
    let mut last_sent = since.min(latest_seq);
    let mut initial: Vec<Result<Event, Infallible>> = Vec::new();
    if sync_required {
        let event = make_sync_required(since, latest_seq);
        initial.push(Ok(sse_event(&event)));
        last_sent = latest_seq;
    } else {
        for event in &replay {
            initial.push(Ok(sse_event(event)));
            last_sent = last_sent.max(event.seq);
        }
    }

    let live =
        futures_util::stream::unfold((rx, last_sent), move |(mut rx, mut last_sent)| async move {
            loop {
                match rx.recv().await {
                    Ok(event) => {
                        if event.seq <= last_sent {
                            continue;
                        }
                        last_sent = event.seq;
                        return Some((Ok(sse_event(&event)), (rx, last_sent)));
                    }
                    Err(RecvError::Lagged(_)) => continue,
                    Err(RecvError::Closed) => {
                        let _ = &mut rx;
                        return None;
                    }
                }
            }
        });
    let stream = futures_util::stream::iter(initial).chain(live);
    Ok(Sse::new(stream).keep_alive(KeepAlive::default()))
}

fn sse_event(event: &RealtimeEvent) -> Event {
    let data = serde_json::to_string(event).unwrap_or_else(|_| "{}".to_string());
    Event::default()
        .id(event.seq.to_string())
        .event("message")
        .data(data)
}

/// `GET /api/v1/sync?since=<seq>` — replay truth for reconnect recovery.
pub async fn sync(
    State(state): State<AppState>,
    Actor(_actor): Actor,
    Query(query): Query<SyncQuery>,
) -> Json<SyncResponse> {
    let since = query.since.unwrap_or(0);
    let (events, latest_seq, sync_required) = state.events_since(since, Some(&_actor.id));
    Json(SyncResponse {
        events,
        latest_seq,
        has_more: false,
        sync_required,
    })
}
