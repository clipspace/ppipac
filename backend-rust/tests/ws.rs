mod common;

use std::time::Duration;

use common::*;
use futures_util::{SinkExt, StreamExt};
use orbit_server::{build_router, state::AppState};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::{connect_async, MaybeTlsStream, WebSocketStream};

type Socket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

async fn spawn_server() -> String {
    let state = AppState::new(test_config(false, None));
    let app = build_router(state);
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    format!("127.0.0.1:{}", addr.port())
}

async fn http_json(
    addr: &str,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&str>,
) -> (u16, Value) {
    let mut stream = tokio::net::TcpStream::connect(addr)
        .await
        .expect("connect http");
    let payload = body.unwrap_or("");
    let mut request = format!(
        "{method} {path} HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
        payload.len()
    );
    if let Some(token) = token {
        request.push_str(&format!("Authorization: {token}\r\n"));
    }
    request.push_str("\r\n");
    request.push_str(payload);
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = Vec::new();
    stream.read_to_end(&mut response).await.unwrap();
    let text = String::from_utf8_lossy(&response);
    let (head, body) = text.split_once("\r\n\r\n").expect("http response split");
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .expect("status code");
    let value: Value = if body.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(body.trim()).unwrap_or_else(|_| Value::String(body.trim().to_string()))
    };
    (status, value)
}

async fn read_json(socket: &mut Socket) -> Value {
    let deadline = Duration::from_secs(3);
    loop {
        let message = timeout(deadline, socket.next())
            .await
            .expect("websocket frame within timeout")
            .expect("stream still open")
            .expect("valid websocket frame");
        match message {
            WsMessage::Text(text) => {
                return serde_json::from_str(text.as_str()).expect("JSON frame");
            }
            WsMessage::Ping(_) | WsMessage::Pong(_) => continue,
            other => panic!("unexpected websocket frame: {other:?}"),
        }
    }
}

async fn wait_for_event(
    socket: &mut Socket,
    kind: &str,
    predicate: impl Fn(&Value) -> bool,
) -> Value {
    for _ in 0..40 {
        let frame = read_json(socket).await;
        if frame["type"] == kind && predicate(&frame) {
            return frame;
        }
    }
    panic!("did not receive websocket event {kind}");
}

#[tokio::test]
async fn websocket_broadcasts_typing_and_messages_and_rest_typing() {
    let addr = spawn_server().await;
    let (mut socket, _response) = connect_async(format!("ws://{addr}/ws?userId=usr_tomas&since=0"))
        .await
        .expect("websocket connects via /ws alias");

    // WS -> broadcast typing event visible to the other member (Mira is default REST actor;
    // use a second socket for Mira to observe Tomáš's typing).
    let (mut mira_socket, _) =
        connect_async(format!("ws://{addr}/api/v1/ws?userId=usr_mira&since=0"))
            .await
            .expect("second websocket connects via canonical path");

    socket
        .send(WsMessage::Text(
            json!({ "type": "typing", "chatId": "chat_mira_tomas", "isTyping": true })
                .to_string()
                .into(),
        ))
        .await
        .expect("send typing frame");
    let typing = wait_for_event(&mut mira_socket, "typing", |frame| {
        frame["chatId"] == "chat_mira_tomas" && frame["data"]["userId"] == "usr_tomas"
    })
    .await;
    assert!(typing["seq"].as_u64().unwrap() >= 1);
    assert_eq!(typing["data"]["chatId"], "chat_mira_tomas");
    assert!(typing["data"]["until"].is_string());
    assert!(typing["ts"].is_string());

    // REST POST /chats/{id}/typing broadcasts the same envelope for usr_mira.
    let (status, body) = http_json(
        &addr,
        "POST",
        "/api/v1/chats/chat_mira_tomas/typing",
        None,
        Some(r#"{"isTyping":true}"#),
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(body["userId"], "usr_mira");
    let rest_typing = wait_for_event(&mut socket, "typing", |frame| {
        frame["chatId"] == "chat_mira_tomas" && frame["data"]["userId"] == "usr_mira"
    })
    .await;
    assert!(rest_typing["data"]["until"].is_string());

    // REST send message -> message.new broadcast on the websocket.
    let (status, sent) = http_json(
        &addr,
        "POST",
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(r#"{"clientId":"ws-msg-1","kind":"text","body":"websocket broadcast test"}"#),
    )
    .await;
    assert_eq!(status, 201);
    let sent_id = sent["id"].as_str().unwrap().to_string();
    let event = wait_for_event(&mut socket, "message.new", |frame| {
        frame["data"]["id"] == sent_id.as_str()
    })
    .await;
    assert_eq!(event["chatId"], "chat_mira_tomas");
    assert_eq!(event["data"]["body"], "websocket broadcast test");
    assert_eq!(event["data"]["authorId"], "usr_mira");
    // Mira also receives her own message event.
    let _own = wait_for_event(&mut mira_socket, "message.new", |frame| {
        frame["data"]["id"] == sent_id.as_str()
    })
    .await;
    // Framing check: private events in another conversation must not leak to Tomáš.
    socket
        .send(WsMessage::Text(
            json!({ "type": "typing", "chatId": "chat_mira_petra" })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    // Non-member typing frame is ignored (no error frame, no broadcast).
    socket
        .send(WsMessage::Text(
            json!({ "type": "ping" }).to_string().into(),
        ))
        .await
        .unwrap();
    loop {
        let frame = read_json(&mut socket).await;
        if frame["type"] == "pong" {
            assert!(frame["timestamp"].is_string());
            break;
        }
        assert_ne!(
            frame["type"], "typing",
            "non-member typing must not be broadcast"
        );
    }
    // ws-ticket auth flow works for a fresh connection.
    let (status, login_body) = http_json(
        &addr,
        "POST",
        "/api/v1/auth/login",
        None,
        Some(r#"{"identifier":"mira","password":"demo1234"}"#),
    )
    .await;
    assert_eq!(status, 200);
    let token = format!("Bearer {}", login_body["accessToken"].as_str().unwrap());
    let (status, ticket_body) = http_json(
        &addr,
        "POST",
        "/api/v1/auth/ws-ticket",
        Some(&token),
        Some("{}"),
    )
    .await;
    assert_eq!(status, 200);
    let ticket = ticket_body["ticket"].as_str().unwrap();
    let (mut ticketed, _) = connect_async(format!("ws://{addr}/ws?ticket={ticket}&since=0"))
        .await
        .expect("ticket websocket connects");
    ticketed
        .send(WsMessage::Text(
            json!({ "type": "ping" }).to_string().into(),
        ))
        .await
        .unwrap();
    loop {
        let frame = read_json(&mut ticketed).await;
        if frame["type"] == "pong" {
            break;
        }
    }
    // /sync exposes the replay log truth.
    let (status, sync_body) = http_json(&addr, "GET", "/api/v1/sync?since=0", None, None).await;
    assert_eq!(status, 200);
    assert!(sync_body["latestSeq"].as_u64().unwrap() >= 1);
    assert!(sync_body["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|event| event["type"] == "message.new"));
}
