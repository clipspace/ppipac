//! WebSocket client with exponential backoff.
//!
//! Events are hints, not a durable log: the caller should run `GET /sync`
//! after every reconnect. The stream stops after an explicit WebSocket close
//! or an authentication failure; transport errors reconnect.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::{SinkExt, StreamExt};
use tokio::sync::mpsc::UnboundedSender;
use tokio_tungstenite::tungstenite::Error as WsError;
use tokio_tungstenite::tungstenite::Message;

use crate::api::websocket_url;
use crate::models::WsEvent;

const PING_INTERVAL: Duration = Duration::from_secs(25);
const MAX_BACKOFF: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RealtimeEvent {
    Connecting { attempt: u32 },
    Connected,
    Disconnected { reason: String },
    Reconnecting { attempt: u32, delay_secs: u64 },
    Fatal { reason: String },
    Event(Box<WsEvent>),
}

pub struct RealtimeHandle {
    stop: Arc<AtomicBool>,
}

impl Drop for RealtimeHandle {
    fn drop(&mut self) {
        self.stop();
    }
}

impl RealtimeHandle {
    pub fn stop(&self) {
        self.stop.store(true, Ordering::SeqCst);
    }

    #[must_use]
    pub fn is_running(&self) -> bool {
        !self.stop.load(Ordering::SeqCst)
    }
}

/// Spawn the connection loop. The returned handle stops the loop when dropped
/// or when [`RealtimeHandle::stop`] is called.
pub fn spawn(
    base_url: String,
    token: String,
    sender: UnboundedSender<RealtimeEvent>,
) -> RealtimeHandle {
    let stop = Arc::new(AtomicBool::new(false));
    let handle = RealtimeHandle {
        stop: Arc::clone(&stop),
    };

    tokio::spawn(async move {
        run(base_url, token, sender, stop).await;
    });

    handle
}

async fn run(
    base_url: String,
    token: String,
    sender: UnboundedSender<RealtimeEvent>,
    stop: Arc<AtomicBool>,
) {
    let mut attempt: u32 = 0;
    let mut backoff = Duration::from_secs(1);

    loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }

        let _ = sender.send(RealtimeEvent::Connecting { attempt });
        let url = match websocket_url(&base_url, &token) {
            Ok(url) => url,
            Err(error) => {
                let _ = sender.send(RealtimeEvent::Fatal {
                    reason: error.user_message(),
                });
                return;
            }
        };

        match tokio_tungstenite::connect_async(url.as_str()).await {
            Ok((stream, _response)) => {
                attempt = 0;
                backoff = Duration::from_secs(1);
                let _ = sender.send(RealtimeEvent::Connected);

                let closed_cleanly = pump(stream, &sender, &stop).await;

                if stop.load(Ordering::SeqCst) {
                    return;
                }
                let _ = sender.send(RealtimeEvent::Disconnected {
                    reason: "connection closed".to_owned(),
                });
                if closed_cleanly {
                    return;
                }
            }
            Err(error) => {
                if is_auth_failure(&error) {
                    let _ = sender.send(RealtimeEvent::Fatal {
                        reason: "Your session ended. Sign in again.".to_owned(),
                    });
                    return;
                }
                let _ = sender.send(RealtimeEvent::Disconnected {
                    reason: error.to_string(),
                });
            }
        }

        attempt = attempt.saturating_add(1);
        let delay_secs = backoff.as_secs().max(1);
        let _ = sender.send(RealtimeEvent::Reconnecting {
            attempt,
            delay_secs,
        });

        sleep_cancellable(backoff, &stop).await;
        backoff = (backoff * 2).min(MAX_BACKOFF);
    }
}

/// Returns `true` when the server closed the socket cleanly (stop reconnecting).
async fn pump(
    mut stream: tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
    sender: &UnboundedSender<RealtimeEvent>,
    stop: &Arc<AtomicBool>,
) -> bool {
    let mut ping = tokio::time::interval(PING_INTERVAL);
    ping.tick().await; // consume the immediate first tick
    ping.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    loop {
        if stop.load(Ordering::SeqCst) {
            let _ = stream.close(None).await;
            return true;
        }

        tokio::select! {
            _ = ping.tick() => {
                if stream.send(Message::text(r#"{"type":"ping"}"#)).await.is_err() {
                    return false;
                }
            }
            message = stream.next() => {
                match message {
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(event) = WsEvent::from_json_str(text.as_str()) {
                            let _ = sender.send(RealtimeEvent::Event(Box::new(event)));
                        }
                    }
                    Some(Ok(Message::Ping(payload))) => {
                        if stream.send(Message::Pong(payload)).await.is_err() {
                            return false;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => {
                        return true;
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) => return false,
                }
            }
        }
    }
}

async fn sleep_cancellable(duration: Duration, stop: &Arc<AtomicBool>) {
    let deadline = tokio::time::Instant::now() + duration;
    loop {
        if stop.load(Ordering::SeqCst) {
            return;
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return;
        }
        tokio::time::sleep((deadline - now).min(Duration::from_millis(250))).await;
    }
}

fn is_auth_failure(error: &WsError) -> bool {
    match error {
        WsError::Http(response) => matches!(response.status().as_u16(), 401 | 403),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ready_event() {
        let event = WsEvent::from_json_str(
            r#"{"type":"ready","data":{"version":"0.1.0","protocol":1,"user_id":"u1"}}"#,
        )
        .expect("event");
        assert_eq!(event.kind(), "ready");
    }

    #[test]
    fn unknown_events_do_not_break_the_client() {
        let event = WsEvent::from_json_str(r#"{"type":"future.thing","data":{}}"#).expect("event");
        assert!(matches!(event, WsEvent::Unknown { .. }));
    }

    #[test]
    fn pong_is_recognized() {
        let event = WsEvent::from_json_str(r#"{"type":"pong","data":{}}"#).expect("event");
        assert_eq!(event, WsEvent::Pong);
    }

    #[test]
    fn stop_handle_flips() {
        let stop = Arc::new(AtomicBool::new(false));
        let handle = RealtimeHandle {
            stop: Arc::clone(&stop),
        };
        assert!(handle.is_running());
        handle.stop();
        assert!(!handle.is_running());
    }
}
