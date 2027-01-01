use ppipac_desktop_core::api::ApiClient;
use ppipac_desktop_core::error::CoreError;
use serde_json::json;
use wiremock::matchers::{body_partial_json, header, method, path, query_param};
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
        ..Default::default()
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
async fn mute_is_a_patch_and_returns_the_chat() {
    let server = MockServer::start().await;
    let chat = json!({
        "id": "c1",
        "title": "Alice",
        "kind": "direct",
        "avatar_url": null,
        "last_message_at": "2026-12-02T18:00:00Z",
        "unread_count": 0,
        "archived": false,
        "muted": true,
        "source": "whatsapp",
        "last_message_preview": "Hello"
    });
    Mock::given(method("PATCH"))
        .and(path("/api/v1/chats/c1"))
        .and(body_partial_json(json!({ "muted": true })))
        .respond_with(ResponseTemplate::new(200).set_body_json(chat.clone()))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let patch = ppipac_desktop_core::models::ChatUpdateRequest {
        muted: Some(true),
        notification_level: None,
    };
    let updated = client.update_chat("c1", &patch).await.expect("mute");
    assert!(updated.chat.muted);
    assert_eq!(updated.chat.source, "whatsapp");
    assert!(updated.mute_result.is_none());
}

#[tokio::test]
async fn notification_level_patch_returns_mute_result() {
    let server = MockServer::start().await;
    let chat = json!({
        "id": "c1",
        "title": "Alice",
        "kind": "direct",
        "avatar_url": null,
        "last_message_at": "2026-12-02T18:00:00Z",
        "unread_count": 0,
        "archived": false,
        "muted": false,
        "notification_level": "mentions",
        "source": "whatsapp",
        "last_message_preview": "Hello",
        "mute_result": {
            "applied": false,
            "reason": "mentions_only_unsupported"
        }
    });
    Mock::given(method("PATCH"))
        .and(path("/api/v1/chats/c1"))
        .and(body_partial_json(
            json!({ "notification_level": "mentions", "muted": false }),
        ))
        .respond_with(ResponseTemplate::new(200).set_body_json(chat))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let patch = ppipac_desktop_core::models::ChatUpdateRequest {
        muted: Some(false),
        notification_level: Some(ppipac_desktop_core::models::NotificationLevel::Mentions),
    };
    let updated = client.update_chat("c1", &patch).await.expect("level");
    assert!(updated.has_notification_level);
    assert_eq!(
        updated.chat.notification_level,
        ppipac_desktop_core::models::NotificationLevel::Mentions
    );
    let result = updated.mute_result.expect("mute result");
    assert!(!result.applied);
    assert_eq!(result.reason.as_deref(), Some("mentions_only_unsupported"));
}

#[tokio::test]
async fn directory_search_and_direct_start_roundtrip() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/directory/search"))
        .and(query_param("q", "alice"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "status": "ok",
            "query": "alice",
            "partial": true,
            "contacts": [{
                "source": "instagram",
                "account_id": "a1",
                "remote_id": "pk1",
                "user_id": "uid1",
                "username": "alice",
                "title": "Alice",
                "existing_chat": false,
                "action": "create"
            }]
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let found = client
        .directory_search(Some(" alice "), None, None)
        .await
        .expect("search");
    assert!(found.partial);
    assert_eq!(found.contacts.len(), 1);
    assert_eq!(found.contacts[0].source, "instagram");

    Mock::given(method("POST"))
        .and(path("/api/v1/chats/direct/start"))
        .and(body_partial_json(json!({
            "source": "instagram",
            "account_id": "a1",
            "remote_id": "pk1",
            "user_id": "uid1",
            "username": "alice",
            "title": "Alice"
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "status": "ok",
            "chat": {
                "id": "c9",
                "title": "Alice",
                "kind": "direct",
                "avatar_url": null,
                "last_message_at": null,
                "unread_count": 0,
                "archived": false,
                "muted": false,
                "notification_level": "all",
                "source": "instagram",
                "last_message_preview": null
            },
            "chat_id": "c9",
            "created": true
        })))
        .mount(&server)
        .await;

    let payload = ppipac_desktop_core::directory::build_direct_start_payload(&found.contacts[0])
        .expect("payload");
    let started = client.start_direct_chat(&payload).await.expect("start");
    assert_eq!(started.chat_id, "c9");
    assert!(started.created);

    Mock::given(method("GET"))
        .and(path("/api/v1/chats/c9/participants"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "participants": [{
                "id": "p1",
                "name": "Alice",
                "phone_number": null,
                "admin": null
            }]
        })))
        .mount(&server)
        .await;
    let participants = client.chat_participants("c9").await.expect("participants");
    assert_eq!(participants.len(), 1);
    assert_eq!(participants[0].display_name(), "Alice");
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
            "has_more": false,
            "deleted_chat_ids": ["gone-1"]
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let sync = client.sync(Some("cursor-1")).await.expect("sync");
    assert_eq!(sync.cursor.as_deref(), Some("cursor-2"));
    assert_eq!(sync.deleted_chat_ids, vec!["gone-1".to_owned()]);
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

#[tokio::test]
async fn plain_login_and_session_responses_are_rejected_with_migration_guidance() {
    use ppipac_desktop_core::error::ENCRYPTED_STORAGE_REQUIRED;

    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/auth/login"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": {
                "id": "u-plain",
                "username": "legacy",
                "storage_mode": "plain",
                "created_at": "2026-12-02T18:00:00Z"
            },
            "token": "pp_plain",
            "vault": { "mode": "plain", "version": 1 }
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v1/auth/session"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": {
                "id": "u-plain",
                "username": "legacy",
                "storage_mode": "plain",
                "created_at": "2026-12-02T18:00:00Z"
            },
            "expires_at": "2026-12-31T10:00:00Z",
            "locked": false
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let login_error = client
        .login("legacy", "password")
        .await
        .expect_err("plain login must be refused");
    assert!(matches!(login_error, CoreError::EncryptedStorageRequired));
    assert_eq!(login_error.code(), Some("encrypted_storage_required"));
    assert!(login_error
        .user_message()
        .contains("Encrypted storage is required"));
    assert!(login_error.user_message().contains("migrate"));
    assert_eq!(client.token(), None, "rejected login must not keep a token");

    client.set_token(Some("pp_legacy".to_owned()));
    let session_error = client.session().await.expect_err("plain session refused");
    assert!(matches!(session_error, CoreError::EncryptedStorageRequired));
    assert_eq!(session_error.user_message(), ENCRYPTED_STORAGE_REQUIRED);
}

#[tokio::test]
async fn plain_storage_conflict_code_maps_to_encrypted_storage_required() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/auth/login"))
        .respond_with(ResponseTemplate::new(409).set_body_json(json!({
            "error": { "code": "plain_mode_unsupported", "message": "" }
        })))
        .mount(&server)
        .await;
    let client = ApiClient::new(&server.uri()).expect("client");
    let error = client.login("legacy", "password").await.expect_err("409");
    assert!(matches!(error, CoreError::EncryptedStorageRequired));
    assert!(error
        .user_message()
        .contains("Encrypted storage is required"));
}

#[tokio::test]
async fn sources_and_accounts_roundtrip() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/sources"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!([
            {
                "id": "discord",
                "label": "Discord",
                "capabilities": {
                    "text": true, "media": true, "threads": true,
                    "native_polls": true, "local_polls": true
                },
                "credential_fields": [{
                    "name": "bot_token", "label": "Bot token",
                    "type": "password", "required": true
                }],
                "docs_url": "https://example.invalid/discord"
            }
        ])))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/accounts"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "accounts": [{
                "id": "a1", "source": "discord", "display_name": "Studio",
                "status": "connected", "capabilities": {"text": true, "threads": true}
            }]
        })))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts"))
        .and(body_partial_json(json!({
            "source": "discord",
            "display_name": "Studio",
            "credentials": {"bot_token": "tok"}
        })))
        .respond_with(ResponseTemplate::new(201).set_body_json(json!({
            "id": "a2", "source": "discord", "display_name": "Studio",
            "status": "connecting", "capabilities": {}
        })))
        .mount(&server)
        .await;

    Mock::given(method("PATCH"))
        .and(path("/api/v1/accounts/a2"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "a2", "source": "discord", "display_name": "Renamed",
            "status": "connected"
        })))
        .mount(&server)
        .await;

    for action in ["start", "stop", "logout"] {
        Mock::given(method("POST"))
            .and(path(format!("/api/v1/accounts/a2/{action}")))
            .respond_with(ResponseTemplate::new(204))
            .mount(&server)
            .await;
    }
    Mock::given(method("DELETE"))
        .and(path("/api/v1/accounts/a2"))
        .respond_with(ResponseTemplate::new(204))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let sources = client.sources().await.expect("sources");
    let sources = sources.into_sources();
    assert_eq!(sources.len(), 1);
    assert!(sources[0].effective_capabilities().threads);
    assert!(sources[0].credential_fields[0].is_secret());

    let accounts = client.accounts().await.expect("accounts");
    assert_eq!(accounts.accounts[0].display_name, "Studio");

    let mut credentials = std::collections::BTreeMap::new();
    credentials.insert("bot_token".to_owned(), "tok".to_owned());
    let created = client
        .create_account(&ppipac_desktop_core::models::AccountCreateRequest {
            source: "discord".to_owned(),
            display_name: "Studio".to_owned(),
            credentials,
        })
        .await
        .expect("create");
    assert_eq!(created.id, "a2");
    assert_eq!(created.status, "connecting");

    let renamed = client
        .update_account(
            "a2",
            &ppipac_desktop_core::models::AccountUpdateRequest {
                display_name: Some("Renamed".to_owned()),
            },
        )
        .await
        .expect("rename");
    assert_eq!(renamed.display_name, "Renamed");

    client.start_account("a2").await.expect("start");
    client.stop_account("a2").await.expect("stop");
    client.logout_account("a2").await.expect("logout");
    client.delete_account("a2").await.expect("delete");
}

#[tokio::test]
async fn interactive_login_and_qr_endpoints_roundtrip() {
    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts/a2/login/start"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "state": "code_sent",
            "detail": "Discord wants the 6-digit code."
        })))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts/a2/login/verify"))
        .and(body_partial_json(json!({"code": "123456"})))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"state": "connected", "detail": null})),
        )
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts/a2/login/qr"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "state": "pending",
            "qr": "https://discord.com/ra/ticket",
            "expires_in": 120
        })))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/accounts/a2/login/qr"))
        .respond_with(
            ResponseTemplate::new(200).set_body_json(json!({"state": "pending", "detail": null})),
        )
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");

    let started = client.start_account_login("a2").await.expect("start");
    assert_eq!(
        ppipac_desktop_core::models::LoginPhase::from_state(&started.state),
        ppipac_desktop_core::models::LoginPhase::Code
    );

    let verified = client
        .verify_account_login(
            "a2",
            &ppipac_desktop_core::models::AccountLoginVerifyRequest {
                code: Some("123456".to_owned()),
                ..Default::default()
            },
        )
        .await
        .expect("verify");
    assert_eq!(
        ppipac_desktop_core::models::LoginPhase::from_state(&verified.state),
        ppipac_desktop_core::models::LoginPhase::Connected
    );

    let qr = client.start_login_qr("a2").await.expect("qr");
    assert_eq!(qr.state, "pending");
    assert_eq!(qr.qr.as_deref(), Some("https://discord.com/ra/ticket"));
    assert_eq!(qr.expires_in, Some(120));

    let status = client.login_qr_status("a2").await.expect("poll");
    assert_eq!(status.state, "pending");
    assert_eq!(
        ppipac_desktop_core::models::LoginQrPhase::from_state(&status.state),
        ppipac_desktop_core::models::LoginQrPhase::Pending
    );
}

#[tokio::test]
async fn snapchat_browser_login_endpoints_roundtrip() {
    use ppipac_desktop_core::models::{AccountLoginVerifyRequest, LoginPhase};

    let server = MockServer::start().await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts/snap/login/start"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "state": "browser_required",
            "detail": "Sign in to Snapchat in the browser.",
            "login_url": "https://accounts.snapchat.com/v2/login",
            "user_agent": "Mozilla/5.0 SnapWeb",
            "cookie_domains": ["accounts.snapchat.com", ".snapchat.com"]
        })))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/accounts/snap/login/verify"))
        .and(body_partial_json(json!({
            "cookies": "sc-main=abc; sc-aux=def",
            "user_agent": "Mozilla/5.0 SnapWeb"
        })))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "state": "connected",
            "detail": "Signed in to Snapchat"
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let started = client
        .start_account_login("snap")
        .await
        .expect("login start");
    assert_eq!(LoginPhase::from_state(&started.state), LoginPhase::Browser);
    assert_eq!(
        started.login_url.as_deref(),
        Some("https://accounts.snapchat.com/v2/login")
    );
    assert_eq!(started.user_agent.as_deref(), Some("Mozilla/5.0 SnapWeb"));
    assert_eq!(
        started.cookie_domains,
        vec!["accounts.snapchat.com", ".snapchat.com"]
    );

    let verified = client
        .verify_account_login(
            "snap",
            &AccountLoginVerifyRequest {
                cookies: Some(json!("sc-main=abc; sc-aux=def")),
                user_agent: Some("Mozilla/5.0 SnapWeb".to_owned()),
                ..Default::default()
            },
        )
        .await
        .expect("verify");
    assert_eq!(
        LoginPhase::from_state(&verified.state),
        LoginPhase::Connected
    );
}

#[tokio::test]
async fn chats_filter_by_source_and_account() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/chats"))
        .and(query_param("source", "discord"))
        .and(query_param("account_id", "a1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "chats": [{
                "id": "c1", "title": "Studio", "kind": "group",
                "source": "discord", "account_id": "a1"
            }]
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let chats = client
        .chats_filtered(Some("discord"), Some("a1"))
        .await
        .expect("chats");
    assert_eq!(chats.chats[0].source, "discord");
    assert_eq!(chats.chats[0].account_id.as_deref(), Some("a1"));
}

#[tokio::test]
async fn opens_a_direct_ppipac_room() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/chats/direct"))
        .and(body_partial_json(json!({"username": "bob"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "c9", "title": "bob", "kind": "direct",
            "source": "local", "account_id": null
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let chat = client.open_direct_chat("bob").await.expect("chat");
    assert_eq!(chat.id, "c9");
    assert_eq!(chat.kind, "direct");
    assert_eq!(chat.source, "local");
}

fn poll_message_json(closed: bool, native: bool) -> serde_json::Value {
    json!({
        "id": "m1",
        "chat_id": "c1",
        "sender_id": "you",
        "direction": "outgoing",
        "kind": "poll",
        "timestamp": "2026-12-03T12:00:00Z",
        "source": "discord",
        "account_id": "a1",
        "poll": {
            "id": "p1",
            "question": "Lunch?",
            "options": [
                {"id": "o1", "text": "Yes"},
                {"id": "o2", "text": "No"}
            ],
            "multiple": false,
            "anonymous": false,
            "closed": closed,
            "native": native,
            "votes": [{"option_id": "o1", "voter_id": "u1", "at": "2026-12-03T12:01:00Z"}],
            "totals": [{"option_id": "o1", "count": 1}]
        }
    })
}

#[tokio::test]
async fn poll_create_vote_and_close() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/chats/c1/polls"))
        .and(body_partial_json(json!({
            "question": "Lunch?",
            "options": ["Yes", "No"],
            "multiple": false,
            "anonymous": false
        })))
        .respond_with(ResponseTemplate::new(201).set_body_json(poll_message_json(false, false)))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/messages/m1/vote"))
        .and(body_partial_json(json!({"option_ids": ["o2"]})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "message": poll_message_json(false, false)
        })))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/messages/m1/poll/close"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "poll": {"id": "p1", "question": "Lunch?", "options": [], "closed": true}
        })))
        .mount(&server)
        .await;

    Mock::given(method("GET"))
        .and(path("/api/v1/messages/m1/poll"))
        .respond_with(ResponseTemplate::new(200).set_body_json(poll_message_json(true, false)))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let created = client
        .create_poll(
            "c1",
            &ppipac_desktop_core::models::PollCreateRequest {
                question: "Lunch?".to_owned(),
                options: vec!["Yes".to_owned(), "No".to_owned()],
                multiple: false,
                anonymous: false,
                expires_at: None,
            },
        )
        .await
        .expect("create");
    assert!(created.is_poll());

    let vote = client
        .vote_poll("m1", &["o2".to_owned()])
        .await
        .expect("vote");
    assert!(vote.into_message().expect("message").poll.is_some());

    let close = client.close_poll("m1").await.expect("close");
    assert!(close.into_poll().expect("poll").closed);

    let state = client.poll("m1").await.expect("state");
    assert!(state.into_message().expect("message").is_poll());
}

#[tokio::test]
async fn poll_capability_errors_are_typed() {
    let server = MockServer::start().await;
    for (endpoint, status, code) in [
        ("/api/v1/messages/m1/vote", 422, "unsupported_capability"),
        ("/api/v1/messages/m2/poll/close", 409, "poll_closed"),
        ("/api/v1/messages/m3/vote", 409, "already_voted"),
        ("/api/v1/accounts/nope/start", 404, "account_not_found"),
    ] {
        Mock::given(method("POST"))
            .and(path(endpoint))
            .respond_with(ResponseTemplate::new(status).set_body_json(json!({
                "error": {"code": code, "message": code}
            })))
            .mount(&server)
            .await;
    }

    let client = ApiClient::new(&server.uri()).expect("client");
    assert!(matches!(
        client.vote_poll("m1", &["o1".to_owned()]).await,
        Err(CoreError::UnsupportedCapability(_))
    ));
    assert!(matches!(
        client.close_poll("m2").await,
        Err(CoreError::PollClosed)
    ));
    assert!(matches!(
        client.vote_poll("m3", &["o1".to_owned()]).await,
        Err(CoreError::AlreadyVoted)
    ));
    assert!(matches!(
        client.start_account("nope").await,
        Err(CoreError::AccountNotFound)
    ));
}

#[tokio::test]
async fn reaction_endpoint_returns_the_message() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/messages/m1/react"))
        .and(body_partial_json(json!({"emoji": "👍"})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "id": "m1", "chat_id": "c1", "sender_id": "you",
            "direction": "outgoing", "kind": "text",
            "timestamp": "2026-12-03T12:00:00Z",
            "reactions": [{"emoji": "👍", "sender_id": "you", "timestamp": "2026-12-03T12:01:00Z"}]
        })))
        .mount(&server)
        .await;
    let client = ApiClient::new(&server.uri()).expect("client");
    let message = client.react("m1", "👍").await.expect("react");
    assert_eq!(message.reactions.len(), 1);
}

fn saved_message_json(starred: bool) -> serde_json::Value {
    json!({
        "id": "m1",
        "chat_id": "c1",
        "sender_id": "you",
        "direction": "outgoing",
        "kind": "text",
        "text": "Keep this",
        "timestamp": "2026-12-03T12:00:00Z",
        "source": "discord",
        "account_id": "a1",
        "starred": starred
    })
}

#[tokio::test]
async fn saved_messages_page_and_star_roundtrip() {
    let server = MockServer::start().await;

    Mock::given(method("GET"))
        .and(path("/api/v1/messages/starred"))
        .and(query_param("limit", "2"))
        .and(query_param("offset", "1"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "messages": [saved_message_json(true)],
            "has_more": true,
            "next_offset": 3
        })))
        .mount(&server)
        .await;

    Mock::given(method("POST"))
        .and(path("/api/v1/messages/m1/star"))
        .and(body_partial_json(json!({"starred": true})))
        .respond_with(ResponseTemplate::new(200).set_body_json(saved_message_json(true)))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");

    let page = client.saved_messages(2, 1).await.expect("saved");
    assert_eq!(page.messages.len(), 1);
    assert!(page.messages[0].starred);
    assert!(page.has_more);
    assert_eq!(page.next_offset, Some(3));

    let starred = client.set_starred("m1", true).await.expect("star");
    assert_eq!(starred.id, "m1");
    assert!(starred.starred);
}

#[tokio::test]
async fn server_backup_routes_and_conflict_code_roundtrip() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/backup/server/status"))
        .and(header("authorization", "Bearer pp_secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "pending": true,
            "files": [{"name":"messages.db.bak-1","size_bytes":42,"modified_at":"2026-12-30T10:00:00Z"}],
            "total_bytes": 42,
            "drive_configured": true,
            "drive_connected": true,
            "can_move": true,
            "vault_locked": false
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/server/move"))
        .and(header("authorization", "Bearer pp_secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "moved_files": 1,
            "bytes": 42,
            "drive_backup_id": "drive-1"
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/server/delete"))
        .and(header("authorization", "Bearer pp_secret"))
        .and(body_partial_json(json!({"confirm": true})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "deleted_files": 1,
            "bytes": 42
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    client.set_token(Some("pp_secret".to_owned()));
    let status = client.server_backup_status().await.expect("status");
    assert!(status.pending);
    assert_eq!(status.files.len(), 1);
    assert_eq!(status.signature(), "messages.db.bak-1:42");
    let moved = client.move_server_backups().await.expect("move");
    assert_eq!(moved.moved_files, 1);
    assert_eq!(moved.drive_backup_id.as_deref(), Some("drive-1"));
    let deleted = client.delete_server_backups().await.expect("delete");
    assert_eq!(deleted.deleted_files, 1);
}

#[tokio::test]
async fn server_backup_409_pending_and_502_codes_and_unsupported_404_are_typed() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/export"))
        .respond_with(ResponseTemplate::new(409).set_body_json(json!({
            "error": {"code": "server_backup_pending", "message": "pending"}
        })))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/api/v1/backup/server/status"))
        .respond_with(ResponseTemplate::new(404).set_body_json(json!({
            "error": {"code": "not_found", "message": "nope"}
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/server/move"))
        .respond_with(ResponseTemplate::new(502).set_body_json(json!({
            "error": {"code": "verify_failed", "message": "bad"}
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let status_error = client.server_backup_status().await.expect_err("404");
    assert!(ppipac_desktop_core::backup::is_server_backup_unsupported_error(&status_error));
    let move_error = client.move_server_backups().await.expect_err("502");
    assert!(matches!(move_error, CoreError::Http { status: 502, .. }));
    assert_eq!(move_error.code(), Some("verify_failed"));
    assert_eq!(
        ppipac_desktop_core::backup::server_backup_error_message(&move_error),
        "The uploaded backup could not be verified. Nothing was deleted; try again."
    );
}

#[tokio::test]
async fn drive_backup_connect_status_and_run_routes() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/backup/drive/status"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "configured": true,
            "connected": true,
            "google_email": "alice@example.com",
            "backup_count": 2,
            "last_backup_at": "2026-12-30T10:00:00Z",
            "last_error_code": null,
            "last_backup_size": 999,
            "auto_enabled": true,
            "include_media": false,
            "media_enabled": false,
            "retention_keep": 10,
            "dirty": true,
            "prompt_dismissed": true,
            "disconnecting": false,
            "restoring": false,
            "media": {"state": "idle"},
            "offload": {"state": "idle"}
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/drive/connect"))
        .and(body_partial_json(json!({})))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "auth_url": "https://accounts.google.com/o/oauth2/v2/auth?state=abc"
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/drive/run"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "configured": true,
            "connected": true,
            "backup_count": 3,
            "last_backup_at": "2026-12-30T11:00:00Z",
            "auto_enabled": true,
            "include_media": false,
            "media_enabled": false,
            "retention_keep": 10,
            "dirty": false,
            "prompt_dismissed": true,
            "disconnecting": false,
            "restoring": false
        })))
        .mount(&server)
        .await;

    let client = ApiClient::new(&server.uri()).expect("client");
    let status = client.drive_backup_status().await.expect("status");
    assert!(status.configured);
    assert!(status.connected);
    assert_eq!(status.google_email.as_deref(), Some("alice@example.com"));
    assert_eq!(status.backup_count, 2);
    assert!(status.dirty);
    let connect = client.drive_backup_connect().await.expect("connect");
    assert!(connect.auth_url.contains("accounts.google.com"));
    let run = client.drive_backup_run().await.expect("run");
    assert_eq!(run.backup_count, 3);
    assert!(!run.dirty);
}

#[tokio::test]
async fn server_backup_delete_requires_confirm_on_server_side_error_copy() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/api/v1/backup/server/delete"))
        .respond_with(ResponseTemplate::new(400).set_body_json(json!({
            "error": {"code": "confirm_required", "message": "confirm first"}
        })))
        .mount(&server)
        .await;
    let client = ApiClient::new(&server.uri()).expect("client");
    let error = client.delete_server_backups().await.expect_err("400");
    assert_eq!(error.code(), Some("confirm_required"));
    assert!(ppipac_desktop_core::backup::server_backup_error_message(&error).contains("Confirm"));
}

#[tokio::test]
async fn bounded_session_and_unlock_helpers_use_the_same_routes() {
    use std::time::Duration;
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/api/v1/auth/session"))
        .and(header("authorization", "Bearer pp_secret"))
        .respond_with(ResponseTemplate::new(200).set_body_json(json!({
            "user": user_json(),
            "expires_at": "2026-12-31T10:00:00Z",
            "locked": true
        })))
        .mount(&server)
        .await;
    Mock::given(method("POST"))
        .and(path("/api/v1/auth/unlock"))
        .and(body_partial_json(json!({"dek_b64": "AAAA"})))
        .respond_with(ResponseTemplate::new(200))
        .mount(&server)
        .await;
    let client = ApiClient::new(&server.uri()).expect("client");
    client.set_token(Some("pp_secret".to_owned()));
    let session = client
        .session_with_timeout(Duration::from_secs(1))
        .await
        .expect("session");
    assert!(session.locked);
    client
        .unlock_with_timeout("AAAA", Duration::from_secs(1))
        .await
        .expect("unlock");
}
