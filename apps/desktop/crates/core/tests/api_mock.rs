use ppipac_desktop_core::api::ApiClient;
use ppipac_desktop_core::error::CoreError;
use serde_json::json;
use wiremock::matchers::{header, method, path, query_param};
use wiremock::{Mock, MockServer, ResponseTemplate};

fn user_json() -> serde_json::Value {
    json!({
        "id": "2f1c0000-0000-4000-8000-000000000001",
        "username": "alice",
        "storage_mode": "encrypted",
        "created_at": "2026-12-02T18:00:00Z"
    })
}

#[tokio::test]
async fn health_and_headers() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/health"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"status":"ok","version":"0.1.0"})),
        )
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let health = client.health().await.expect("health");
    assert_eq!(health.status, "ok");
    assert_eq!(health.version, "0.1.0");
}

#[tokio::test]
async fn bearer_token_is_sent_and_redacted_in_debug() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/chats"))
        .and(header("authorization", "Bearer pp_secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"chats": []})))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    client.set_token(Some("pp_secret".to_owned()));
    let debug = format!("{client:?}");
    assert!(!debug.contains("pp_secret"));
    assert!(debug.contains("<redacted>"));

    let chats = client.chats().await.expect("chats");
    assert!(chats.chats.is_empty());
}

#[tokio::test]
async fn maps_status_codes_to_typed_errors() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/api/v1/chats"))
        .respond_with(
            ResponseTemplate::new(401)
                .set_body_json(json!({"error": {"code": "unauthorized", "message": "sign in"}})),
        )
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/chats/c1/messages"))
        .respond_with(
            ResponseTemplate::new(423)
                .set_body_json(json!({"error": {"code": "locked", "message": "vault locked"}})),
        )
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/messages/m1"))
        .respond_with(
            ResponseTemplate::new(410)
                .set_body_json(json!({"error": {"code": "gone", "message": "viewed"}})),
        )
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    assert!(matches!(client.chats().await, Err(CoreError::Unauthorized)));
    assert!(matches!(
        client.messages("c1", None, 50, false).await,
        Err(CoreError::Locked)
    ));
}

#[tokio::test]
async fn bridge_unavailable_is_typed() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/chats/c1/messages"))
        .respond_with(
            ResponseTemplate::new(502)
                .set_body_json(json!({"error": {"code": "bad_gateway", "message": "bridge down"}})),
        )
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let input = ppipac_desktop_core::models::MessageCreate {
        text: Some("hello".to_owned()),
        media_ids: Vec::new(),
        reply_to: None,
        view_once: false,
    };
    assert!(matches!(
        client.send_message("c1", &input).await,
        Err(CoreError::BridgeUnavailable)
    ));
}

#[tokio::test]
async fn messages_use_before_and_limit_query() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/chats/c1/messages"))
        .and(query_param("limit", "50"))
        .and(query_param("before", "m9"))
        .and(query_param("include_deleted", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "messages": [],
            "has_more": false,
            "next_cursor": null
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let page = client
        .messages("c1", Some("m9"), 50, true)
        .await
        .expect("page");
    assert!(page.messages.is_empty());
}

#[tokio::test]
async fn bootstrap_falls_back_when_endpoint_is_missing() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/bootstrap"))
        .respond_with(
            ResponseTemplate::new(404).set_body_json(
                json!({"error": {"code": "not_found", "message": "route not found"}}),
            ),
        )
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/auth/session"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": user_json(),
            "expires_at": "2026-12-03T18:00:00Z",
            "locked": false
        })))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/chats"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chats": [{
                "id": "c1",
                "title": "Alice",
                "kind": "direct",
                "avatar_url": null,
                "last_message_at": "2026-12-02T18:00:00Z",
                "unread_count": 2,
                "archived": false,
                "muted": false,
                "source": "whatsapp",
                "last_message_preview": "Hello"
            }]
        })))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/whatsapp/status"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "state": "connected",
            "connected": true,
            "phone_number": "+15551234567",
            "last_error": null,
            "updated_at": "2026-12-02T18:00:00Z"
        })))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/whatsapp/contacts"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({"contacts": []})))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let bootstrap = client.bootstrap().await.expect("bootstrap fallback");
    assert_eq!(bootstrap.user.username, "alice");
    assert_eq!(bootstrap.chats.len(), 1);
    assert_eq!(bootstrap.chats[0].chat.source, "whatsapp");
    assert!(bootstrap.cursor.is_none());
    assert!(bootstrap.whatsapp.expect("status").connected);
}

#[tokio::test]
async fn bootstrap_fast_path_deserializes() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/bootstrap"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": user_json(),
            "chats": [],
            "contacts": [],
            "whatsapp": {
                "state": "disconnected",
                "connected": false,
                "phone_number": null,
                "last_error": null,
                "updated_at": "2026-12-02T18:00:00Z"
            },
            "cursor": "cursor-1",
            "server_time": "2026-12-02T18:00:00Z"
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let bootstrap = client.bootstrap().await.expect("bootstrap");
    assert_eq!(bootstrap.cursor.as_deref(), Some("cursor-1"));
}

#[tokio::test]
async fn sync_passes_cursor() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/sync"))
        .and(query_param("since", "cursor-1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chats": [],
            "messages": [],
            "contacts": [],
            "whatsapp": null,
            "cursor": "cursor-2",
            "has_more": false
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let sync = client.sync(Some("cursor-1")).await.expect("sync");
    assert_eq!(sync.cursor.as_deref(), Some("cursor-2"));
}

#[tokio::test]
async fn login_stores_token_and_returns_vault() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": user_json(),
            "token": "pp_new",
            "vault": {
                "version": 1,
                "mode": "encrypted",
                "kdf": {
                    "algo": "argon2id",
                    "salt_b64": "BwcHBwcHBwcHBwcHBwcHBw==",
                    "m_cost": 65536,
                    "t_cost": 3,
                    "p_cost": 1
                },
                "wrapped_dek_b64": "abc",
                "verifier_b64": "def"
            }
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let login = client.login("alice", "password").await.expect("login");
    assert_eq!(client.token().as_deref(), Some("pp_new"));
    assert!(login.vault.is_encrypted());
}
