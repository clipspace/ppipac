mod common;

use std::fs;
use std::io::{Cursor, Read};

use axum::http::{Method, StatusCode};
use common::*;
use orbit_server::{build_router, state::AppState};
use serde_json::{json, Value};

fn ids(body: &Value) -> Vec<String> {
    body["items"]
        .as_array()
        .expect("items array")
        .iter()
        .map(|item| item["id"].as_str().expect("item id").to_string())
        .collect()
}

// ---------------------------------------------------------------------------
// Health, errors, malformed JSON, body limit
// ---------------------------------------------------------------------------

#[tokio::test]
async fn health_errors_and_malformed_json() {
    let app = test_app();

    for uri in ["/api/v1/health", "/api/health", "/health"] {
        let (status, body) = json_request(&app, Method::GET, uri, None, None).await;
        assert_eq!(status, StatusCode::OK, "{uri}");
        assert_eq!(body["status"], "ok");
        assert_eq!(body["service"], "orbit-server");
        assert_eq!(body["openDemoMode"], true);
        assert_eq!(body["wsPath"], "/api/v1/ws");
        assert_eq!(body["apiBase"], "/api/v1");
        assert!(body["version"].is_string());
        assert!(body["uptimeSeconds"].is_number());
    }

    // Unknown API route stays JSON even when no web dir is configured.
    let (status, body) = json_request(&app, Method::GET, "/api/v1/nope", None, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body["error"]["code"], "not_found");
    assert_eq!(body["error"]["message"], "API route not found");
    assert_eq!(body["error"]["retryable"], false);

    let (status, _) = json_request(&app, Method::GET, "/", None, None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Malformed JSON -> validation_error envelope.
    let (status, _h, bytes) = request_raw(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        &[("content-type", "application/json")],
        Some("{not json".to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["error"]["code"], "validation_error");
    assert!(body["error"]["message"]
        .as_str()
        .unwrap()
        .contains("Invalid request body"));

    // Missing content type -> validation_error.
    let (status, body) = json_request(&app, Method::POST, "/api/v1/auth/login", None, None).await;
    // empty body with no content-type is rejected by extractor before auth
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "validation_error");

    // Oversized JSON body (>128 KiB) -> 413 payload_too_large.
    let huge = format!(
        r#"{{"clientId":"big","body":"{}","kind":"text"}}"#,
        "a".repeat(140 * 1024)
    );
    let (status, headers, bytes) = request_raw(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        &[("content-type", "application/json")],
        Some(huge),
    )
    .await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(
        header_str(&headers, "content-type"),
        Some("application/json")
    );
    let body: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(body["error"]["code"], "payload_too_large");
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

#[tokio::test]
async fn auth_demo_login_register_refresh_logout_and_require_auth() {
    let app = test_app();

    let (status, body) =
        json_request(&app, Method::GET, "/api/v1/auth/demo-users", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["demoPassword"], "demo1234");
    assert_eq!(body["items"].as_array().unwrap().len(), 8);
    assert_eq!(body["items"][0]["handle"], "mira");
    assert!(body["items"][0].get("email").is_none());
    assert!(body["items"][0].get("passwordHash").is_none());

    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "identifier": "mira", "password": "wrong" })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body["error"]["code"], "unauthorized");

    let token = login(&app, "mira").await;
    let auth = bearer(&token);
    let (status, me) = json_request(&app, Method::GET, "/api/v1/me", Some(&auth), None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(me["id"], "usr_mira");
    assert_eq!(me["email"], "mira@orbit.demo");

    // Strict session endpoints need a real token even in open demo mode.
    let (status, _) = json_request(&app, Method::POST, "/api/v1/auth/ws-ticket", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Refresh rotates tokens; new access token works, old refresh token cannot be reused.
    let (status, login_body) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/login",
        None,
        Some(json!({ "identifier": "tomas", "password": "demo1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let refresh = login_body["refreshToken"].as_str().unwrap().to_string();
    let (status, refreshed) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/refresh",
        None,
        Some(json!({ "refreshToken": refresh })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let new_access = refreshed["accessToken"].as_str().unwrap().to_string();
    let (status, tomas) = json_request(
        &app,
        Method::GET,
        "/api/v1/me",
        Some(&bearer(&new_access)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(tomas["id"], "usr_tomas");

    // Logout revokes the access token and optional refresh token.
    let new_refresh = refreshed["refreshToken"].as_str().unwrap().to_string();
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/logout",
        Some(&bearer(&new_access)),
        Some(json!({ "refreshToken": new_refresh })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["ok"], true);
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/api/v1/me",
        Some(&bearer(&new_access)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/refresh",
        None,
        Some(json!({ "refreshToken": new_refresh })),
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    // Register a fresh account; handle/email conflicts are rejected.
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "name": "Test Person", "handle": "tester", "email": "tester@orbit.demo", "password": "demo1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body["user"]["handle"], "tester");
    let tester = body["accessToken"].as_str().unwrap().to_string();
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/api/v1/me",
        Some(&bearer(&tester)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/auth/register",
        None,
        Some(json!({ "name": "Dup", "handle": "tester", "email": "other@orbit.demo", "password": "demo1234" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");

    // A fresh account cannot read someone else's DM.
    let (status, body) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_tomas/messages",
        Some(&bearer(&tester)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body["error"]["code"], "forbidden");
    let (status, body) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats",
        Some(&bearer(&tester)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["items"].as_array().unwrap().is_empty());

    // Strict auth mode rejects anonymous content requests.
    let strict = test_app_with(true);
    let (status, _) = json_request(&strict, Method::GET, "/api/v1/chats", None, None).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let token = login(&strict, "mira").await;
    let (status, _) = json_request(
        &strict,
        Method::GET,
        "/api/v1/chats",
        Some(&bearer(&token)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

// ---------------------------------------------------------------------------
// Feed, posts, comments, likes/saves/shares, stories, reels, media
// ---------------------------------------------------------------------------

#[tokio::test]
async fn feed_posts_comments_likes_saves_shares_and_pagination() {
    let app = test_app();

    let (status, page1) = json_request(&app, Method::GET, "/api/v1/feed?limit=2", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(page1["items"].as_array().unwrap().len(), 2);
    let next = page1["nextCursor"]
        .as_str()
        .expect("next cursor")
        .to_string();
    let (status, page2) = json_request(
        &app,
        Method::GET,
        &format!("/api/v1/feed?limit=2&cursor={next}"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let first_ids = ids(&page1);
    let second_ids = ids(&page2);
    assert!(first_ids.iter().all(|id| !second_ids.contains(id)));
    let (status, body) =
        json_request(&app, Method::GET, "/api/v1/feed?cursor=missing", None, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "validation_error");

    let (status, following) = json_request(
        &app,
        Method::GET,
        "/api/v1/feed?tab=following&limit=10",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(!following["items"].as_array().unwrap().is_empty());
    let (status, _) = json_request(&app, Method::GET, "/api/v1/feed?tab=bad", None, None).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let (status, post) = json_request(&app, Method::GET, "/api/v1/posts/post_1", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(post["id"], "post_1");
    assert_eq!(post["likes"], 6);
    assert_eq!(post["liked"], true);
    assert_eq!(post["comments"], 3);

    // Like / save toggle.
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts/post_2/like",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["liked"], false);
    assert_eq!(body["likes"], 4);
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts/post_2/like",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["liked"], true);
    assert_eq!(body["likes"], 5);

    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts/post_3/save",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["saved"], true);
    let (status, saved) =
        json_request(&app, Method::GET, "/api/v1/saved?type=posts", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(ids(&saved).contains(&"post_3".to_string()));

    // Share increments and returns canonical URL.
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts/post_1/share",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["shares"], 4);
    assert_eq!(body["url"], "/post/post_1");

    // Comments: list + create + count updates.
    let (status, comments) = json_request(
        &app,
        Method::GET,
        "/api/v1/posts/post_1/comments",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(comments["items"].as_array().unwrap().len(), 3);
    let (status, comment) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts/post_1/comments",
        None,
        Some(json!({ "body": "Nice shelf!" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(comment["body"], "Nice shelf!");
    assert_eq!(comment["postId"], "post_1");
    let (status, post) = json_request(&app, Method::GET, "/api/v1/posts/post_1", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(post["comments"], 4);

    // Create post with seeded media.
    let (status, post) = json_request(
        &app,
        Method::POST,
        "/api/v1/posts",
        None,
        Some(json!({ "caption": "Fresh from the test", "mediaIds": ["media_post_1a"] })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(post["caption"], "Fresh from the test");
    assert_eq!(post["media"][0]["id"], "media_post_1a");
}

#[tokio::test]
async fn stories_reels_media_gallery_voice_waveform_and_upload() {
    let app = test_app();

    // Stories grouped per user, own first.
    let (status, stories) = json_request(&app, Method::GET, "/api/v1/stories", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stories["items"].as_array().unwrap().len(), 8);
    assert_eq!(stories["items"][0]["userId"], "usr_mira");
    let (status, seen) = json_request(
        &app,
        Method::POST,
        "/api/v1/stories/story_usr_anna/seen",
        None,
        Some(json!({ "itemId": "story_item_anna_1" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(seen["seen"], true);
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/stories",
        None,
        Some(json!({ "items": [{ "mediaId": "media_story_david_1", "caption": "Test story", "durMs": 5000 }] })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(body["userId"], "usr_mira");
    assert!(body["items"].as_array().unwrap().len() >= 3);

    // Reels pagination + like/save/share/comments.
    let (status, reels) =
        json_request(&app, Method::GET, "/api/v1/reels?limit=2", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(reels["items"].as_array().unwrap().len(), 2);
    assert!(reels["nextCursor"].is_string());
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/reels/reel_1/like",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body["liked"].is_boolean());
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/reels/reel_3/save",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["saved"], true);
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/reels/reel_1/share",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["url"], "/reels/reel_1");
    assert!(body["shares"].as_u64().unwrap() >= 1);
    let (status, comment) = json_request(
        &app,
        Method::POST,
        "/api/v1/reels/reel_1/comments",
        None,
        Some(json!({ "body": "Great reel" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(comment["reelId"], "reel_1");
    let (status, saved) =
        json_request(&app, Method::GET, "/api/v1/saved?type=reels", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(saved["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["id"] == "reel_3"));

    // Voice note metadata carries duration + 28-bar waveform.
    let (status, voice) = json_request(
        &app,
        Method::GET,
        "/api/v1/media/media_chat_voice_1/meta",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(voice["kind"], "audio");
    assert_eq!(voice["durMs"], 12000);
    let waveform = voice["waveform"].as_array().expect("waveform array");
    assert_eq!(waveform.len(), 28);
    assert!(waveform.iter().all(|v| v.as_u64().unwrap() <= 100));
    let voice_msg = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_tomas/messages?limit=40",
        None,
        None,
    )
    .await
    .1;
    let voice_message = voice_msg["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["id"] == "msg_rt_07")
        .expect("voice message fixture");
    assert_eq!(voice_message["kind"], "voice");
    assert_eq!(
        voice_message["media"][0]["waveform"]
            .as_array()
            .unwrap()
            .len(),
        28
    );

    // SVG media / avatar / QR endpoints carry ETag + caching.
    let (status, headers, bytes) =
        request_raw(&app, Method::GET, "/api/v1/media/media_post_1a", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header_str(&headers, "content-type"),
        Some("image/svg+xml; charset=utf-8")
    );
    assert!(header_str(&headers, "etag").is_some());
    assert!(header_str(&headers, "cache-control")
        .unwrap()
        .contains("max-age"));
    assert!(String::from_utf8_lossy(&bytes).contains("<svg"));

    // Gallery pagination.
    let (status, gallery) = json_request(
        &app,
        Method::GET,
        "/api/v1/media/gallery?limit=2&kind=image",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(gallery["items"].as_array().unwrap().len(), 2);
    assert!(gallery["nextCursor"].is_string());
    let (status, chat_gallery) = json_request(
        &app,
        Method::GET,
        "/api/v1/media/gallery?chatId=chat_mira_tomas&limit=50",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(chat_gallery["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == "media_chat_voice_1"));

    // Upload an audio clip with explicit duration + waveform metadata.
    let boundary = "----orbit-test-boundary";
    let audio_bytes: Vec<u8> = (0..2048u32).map(|i| (i % 251) as u8).collect();
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"durMs\"\r\n\r\n2500\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"waveform\"\r\n\r\n10,40,80,60\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"note.wav\"\r\nContent-Type: audio/wav\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&audio_bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let content_type = format!("multipart/form-data; boundary={boundary}");
    let (status, _headers, bytes) = request_bytes(
        &app,
        Method::POST,
        "/api/v1/media",
        &[("content-type", &content_type)],
        body,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let uploaded: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(uploaded["kind"], "audio");
    assert_eq!(uploaded["durMs"], 2500);
    assert_eq!(uploaded["waveform"], json!([10, 40, 80, 60]));
    let media_id = uploaded["id"].as_str().unwrap();
    let (status, headers, served) = request_raw(
        &app,
        Method::GET,
        &format!("/api/v1/media/{media_id}"),
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header_str(&headers, "content-type"), Some("audio/wav"));
    assert_eq!(served, audio_bytes);

    // Upload a real 2x2 PNG and verify the server-generated JPEG thumbnail.
    let mut png = Vec::new();
    let image = image::RgbImage::from_pixel(2, 2, image::Rgb([36, 87, 245]));
    image
        .write_to(&mut Cursor::new(&mut png), image::ImageFormat::Png)
        .unwrap();
    let mut body = Vec::new();
    body.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"pixel.png\"\r\nContent-Type: image/png\r\n\r\n"
        )
        .as_bytes(),
    );
    body.extend_from_slice(&png);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let (status, _headers, bytes) = request_bytes(
        &app,
        Method::POST,
        "/api/v1/media",
        &[("content-type", &content_type)],
        body,
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let uploaded: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(uploaded["kind"], "image");
    assert_eq!(uploaded["width"], 2);
    assert_eq!(uploaded["height"], 2);
    assert_eq!(
        uploaded["poster"],
        format!("/api/v1/media/{}/thumb", uploaded["id"].as_str().unwrap())
    );
    let (status, headers, thumb) = request_raw(
        &app,
        Method::GET,
        uploaded["poster"].as_str().unwrap(),
        &[],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(header_str(&headers, "content-type"), Some("image/jpeg"));
    let decoded = image::load_from_memory(&thumb).expect("valid jpeg thumbnail");
    assert!(decoded.width() <= 512 && decoded.height() <= 512);
    let _ = Cursor::new(Vec::<u8>::new()).read(&mut []);
}

// ---------------------------------------------------------------------------
// Chats, messages, pagination, typing, polls, TTL
// ---------------------------------------------------------------------------

#[tokio::test]
async fn chats_messages_cursor_idempotency_actions_and_ttl() {
    let app = test_app();

    let (status, chats) = json_request(&app, Method::GET, "/api/v1/chats", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(chats["items"].as_array().unwrap().len(), 6);
    let (_, unread) =
        json_request(&app, Method::GET, "/api/v1/chats?filter=unread", None, None).await;
    assert_eq!(unread["items"].as_array().unwrap().len(), 3);
    let (_, groups) =
        json_request(&app, Method::GET, "/api/v1/chats?filter=groups", None, None).await;
    assert_eq!(groups["items"].as_array().unwrap().len(), 1);
    let (_, page) = json_request(&app, Method::GET, "/api/v1/chats?limit=2", None, None).await;
    assert_eq!(page["items"].as_array().unwrap().len(), 2);
    assert!(page["nextCursor"].is_string());

    // Capability flags are honest.
    let (_, klub) = json_request(&app, Method::GET, "/api/v1/chats/chat_klub", None, None).await;
    assert_eq!(klub["capabilities"]["poll"], false);
    let (_, ema) = json_request(&app, Method::GET, "/api/v1/chats/chat_mira_ema", None, None).await;
    assert_eq!(ema["capabilities"]["call"], false);
    let (_, david) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_david",
        None,
        None,
    )
    .await;
    assert_eq!(david["disappearingTtlSeconds"], 86400);

    // Message cursor pagination (older history) until exhausted.
    let (status, first) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_tomas/messages?limit=5",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let mut collected = ids(&first);
    let mut cursor = first["nextCursor"].as_str().map(str::to_string);
    let mut pages = 1;
    while let Some(next) = cursor.take() {
        let (status, page) = json_request(
            &app,
            Method::GET,
            &format!("/api/v1/chats/chat_mira_tomas/messages?limit=5&cursor={next}"),
            None,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let page_ids = ids(&page);
        assert!(page_ids.iter().all(|id| !collected.contains(id)));
        collected.extend(page_ids);
        cursor = page["nextCursor"].as_str().map(str::to_string);
        pages += 1;
        assert!(pages < 10);
    }
    assert!(
        collected.len() >= 12,
        "expected full rich conversation, got {}",
        collected.len()
    );
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_tomas/messages?cursor=nope",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Idempotent send on clientId.
    let payload =
        json!({ "clientId": "client-1", "kind": "text", "body": "Hello @tomas from the test" });
    let (status, sent) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(payload.clone()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(sent["body"], "Hello @tomas from the test");
    assert_eq!(sent["mentions"], json!(["usr_tomas"]));
    let (_, duplicate) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(payload),
    )
    .await;
    assert_eq!(duplicate["id"], sent["id"]);
    let msg_id = sent["id"].as_str().unwrap().to_string();

    // Edit + react toggle + read.
    let (status, edited) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/messages/{msg_id}"),
        None,
        Some(json!({ "body": "Edited body" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(edited["body"], "Edited body");
    assert!(edited["editedAt"].is_string());

    let (status, reacted) = json_request(
        &app,
        Method::PUT,
        &format!("/api/v1/messages/{msg_id}/reactions"),
        None,
        Some(json!({ "emoji": "🔥" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(reacted["reactions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["emoji"] == "🔥" && r["me"] == true));
    let (_, reacted) = json_request(
        &app,
        Method::PUT,
        &format!("/api/v1/messages/{msg_id}/reactions"),
        None,
        Some(json!({ "emoji": "🔥" })),
    )
    .await;
    assert!(reacted["reactions"].as_array().unwrap().is_empty());

    let (status, receipt) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/read",
        None,
        Some(json!({ "upTo": msg_id })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(receipt["unread"], 0);

    // Typing POST returns until 5s ahead and membership is enforced.
    let (status, typing) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/typing",
        None,
        Some(json!({ "isTyping": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(typing["chatId"], "chat_mira_tomas");
    assert_eq!(typing["userId"], "usr_mira");
    assert!(typing["until"].is_string());
    let order_token = login(&app, "anna").await;
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/typing",
        Some(&bearer(&order_token)),
        Some(json!({ "isTyping": true })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Delete for all + delete for me.
    let (status, deleted) = json_request(
        &app,
        Method::DELETE,
        &format!("/api/v1/messages/{msg_id}?for=all"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(deleted["message"]["kind"], "deleted");
    let (_, second) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(json!({ "clientId": "client-2", "kind": "text", "body": "delete me for myself" })),
    )
    .await;
    let second_id = second["id"].as_str().unwrap();
    let (status, body) = json_request(
        &app,
        Method::DELETE,
        &format!("/api/v1/messages/{second_id}?for=me"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["for"], "me");
    let (_, history) = json_request(
        &app,
        Method::GET,
        "/api/v1/chats/chat_mira_tomas/messages?limit=40",
        None,
        None,
    )
    .await;
    assert!(!ids(&history).contains(&second_id.to_string()));

    // Forward copies into another chat and is idempotent per clientId.
    let (status, forwarded) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_01/forward",
        None,
        Some(json!({ "chatId": "chat_mira_petra", "clientId": "fw-1" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(forwarded["chatId"], "chat_mira_petra");
    assert_eq!(forwarded["forwardedFrom"], "usr_tomas");
    let (_, again) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_01/forward",
        None,
        Some(json!({ "chatId": "chat_mira_petra", "clientId": "fw-1" })),
    )
    .await;
    assert_eq!(again["id"], forwarded["id"]);
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_10/forward",
        None,
        Some(json!({ "chatId": "chat_mira_petra" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Pin / save toggles.
    let (status, pinned) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_01/pin",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pinned["pinned"], true);
    let (_, pinned) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_01/pin",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(pinned["pinned"], false);
    let (status, saved) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/msg_rt_01/save",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["saved"], true);
    let (_, saved_list) =
        json_request(&app, Method::GET, "/api/v1/saved/messages", None, None).await;
    assert!(ids(&saved_list).contains(&"msg_rt_01".to_string()));

    // Disappearing TTL: patch, send gets expiresAt, 0 disables.
    let (status, patched) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/chats/chat_mira_tomas",
        None,
        Some(json!({ "disappearingTtlSeconds": 3600, "muted": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["disappearingTtlSeconds"], 3600);
    assert_eq!(patched["muted"], true);
    let (_, ephemeral) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(json!({ "clientId": "ttl-1", "kind": "text", "body": "self destructing" })),
    )
    .await;
    assert!(ephemeral["expiresAt"].is_string());
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/chats/chat_mira_tomas",
        None,
        Some(json!({ "disappearingTtlSeconds": 99999999u64 })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, patched) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/chats/chat_mira_tomas",
        None,
        Some(json!({ "disappearingTtlSeconds": 0 })),
    )
    .await;
    assert!(patched.get("disappearingTtlSeconds").is_none());

    // Kind-specific validation: poll disabled in Klub, location/contact attachments.
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_klub/messages",
        None,
        Some(json!({ "clientId": "p1", "kind": "poll", "poll": { "question": "Q?", "options": ["A", "B"] } })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, loc_msg) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(json!({ "clientId": "loc-msg", "kind": "location", "location": { "lat": 49.2, "lng": 16.6, "label": "Meet here" } })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(loc_msg["kind"], "location");
    assert_eq!(loc_msg["location"]["label"], "Meet here");
    let (status, contact_msg) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/messages",
        None,
        Some(json!({ "clientId": "contact-msg", "kind": "contact", "contact": { "handle": "tomas" } })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(contact_msg["contact"]["userId"], "usr_tomas");
    assert_eq!(contact_msg["contact"]["initials"], "TD");
}

#[tokio::test]
async fn polls_create_vote_close_and_validation() {
    let app = test_app();

    let (status, polls) = json_request(&app, Method::GET, "/api/v1/polls", None, None).await;
    assert_eq!(status, StatusCode::OK);
    let books = polls["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["id"] == "poll_books")
        .expect("seeded poll");
    assert_eq!(books["question"], "Which two books should we read next?");
    assert_eq!(books["options"].as_array().unwrap().len(), 4);
    let total: u64 = books["options"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| o["votes"].as_u64().unwrap())
        .sum();
    assert_eq!(total, 12);
    assert_eq!(books["multiple"], true);
    assert_eq!(books["closed"], false);

    // Create a single-choice poll.
    let (status, poll) = json_request(
        &app,
        Method::POST,
        "/api/v1/polls",
        None,
        Some(json!({ "chatId": "chat_mira_tomas", "question": "Coffee or tea?", "options": ["Coffee", "Tea"], "multiple": false })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let poll_id = poll["id"].as_str().unwrap().to_string();
    let option_a = poll["options"][0]["id"].as_str().unwrap().to_string();
    let option_b = poll["options"][1]["id"].as_str().unwrap().to_string();

    // Single-choice rejects multiple ids; unknown option rejected.
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/votes"),
        None,
        Some(json!({ "optionIds": [option_a, option_b] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/votes"),
        None,
        Some(json!({ "optionIds": ["nope"] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Vote, switch vote, verify counts and myVotes.
    let (status, voted) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/votes"),
        None,
        Some(json!({ "optionIds": [option_a] })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(voted["options"][0]["votes"], 1);
    assert_eq!(voted["myVotes"], json!([option_a]));
    let (_, voted) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/votes"),
        None,
        Some(json!({ "optionIds": [option_b] })),
    )
    .await;
    assert_eq!(voted["options"][0]["votes"], 0);
    assert_eq!(voted["options"][1]["votes"], 1);
    assert_eq!(voted["myVotes"], json!([option_b]));

    // Polls disabled where capability is false.
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/polls",
        None,
        Some(json!({ "chatId": "chat_klub", "question": "Q?", "options": ["A", "B"] })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Invalid poll shapes.
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/polls",
        None,
        Some(json!({ "question": "Q?", "options": ["Only one"] })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/polls",
        None,
        Some(
            json!({ "question": "Q?", "options": ["A", "B"], "closesAt": "2000-01-01T00:00:00Z" }),
        ),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Non-creator cannot close; creator closes; closed poll rejects votes; close is idempotent.
    let tomas = login(&app, "tomas").await;
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/close"),
        Some(&bearer(&tomas)),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, closed) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/close"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(closed["closed"], true);
    let (status, body) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/votes"),
        None,
        Some(json!({ "optionIds": [option_a] })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/polls/{poll_id}/close"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
}

// ---------------------------------------------------------------------------
// Channels, threads, pins, mentions, search
// ---------------------------------------------------------------------------

#[tokio::test]
async fn channels_threads_replies_mentions_pins_saved_and_search() {
    let app = test_app();

    let (status, channels) = json_request(&app, Method::GET, "/api/v1/channels", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(channels["items"].as_array().unwrap().len(), 4);
    let (_, joined) = json_request(
        &app,
        Method::GET,
        "/api/v1/channels?joined=true",
        None,
        None,
    )
    .await;
    assert_eq!(joined["items"].as_array().unwrap().len(), 3);
    let (_, search_chan) =
        json_request(&app, Method::GET, "/api/v1/channels?q=design", None, None).await;
    assert_eq!(search_chan["items"].as_array().unwrap().len(), 1);
    let (_, paged) = json_request(&app, Method::GET, "/api/v1/channels?limit=1", None, None).await;
    assert_eq!(paged["items"].as_array().unwrap().len(), 1);
    assert!(paged["nextCursor"].is_string());

    let (status, design) = json_request(
        &app,
        Method::GET,
        "/api/v1/channels/chan_design",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(design["name"], "design");
    assert_eq!(design["joined"], true);
    assert_eq!(design["unread"], 1);
    assert_eq!(design["mentions"], 1);
    assert_eq!(design["pinned"], true);
    assert_eq!(design["saved"], true);

    // Channel message history reuses the shared message endpoint; non-members are blocked.
    let (status, history) = json_request(
        &app,
        Method::GET,
        "/api/v1/channels/chan_design/messages?limit=2",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(history["items"].as_array().unwrap().len(), 2);
    let (status, _) = json_request(
        &app,
        Method::GET,
        "/api/v1/channels/chan_launch/messages",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    // Create channel, duplicate conflict, validation.
    let (status, created) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels",
        None,
        Some(json!({ "name": "rust-test", "topic": "Backend talk", "memberIds": ["tomas"] })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let channel_id = created["id"].as_str().unwrap().to_string();
    assert_eq!(created["joined"], true);
    assert_eq!(created["memberCount"], 2);
    let (status, body) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels",
        None,
        Some(json!({ "name": "rust-test" })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "conflict");
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels",
        None,
        Some(json!({ "name": "Bad Name!" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Patch flags + topic; join/leave with a different user.
    let (status, patched) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/channels/{channel_id}"),
        None,
        Some(json!({ "topic": "New topic", "pinned": true, "saved": true, "muted": true })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(patched["topic"], "New topic");
    assert_eq!(patched["pinned"], true);
    assert_eq!(patched["saved"], true);
    assert_eq!(patched["muted"], true);

    let david = login(&app, "david").await;
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/channels/chan_launch",
        Some(&bearer(&david)),
        Some(json!({ "topic": "Unauthorized edit" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, joined_ch) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels/chan_launch/join",
        Some(&bearer(&david)),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(joined_ch["joined"], true);
    let (status, left_ch) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels/chan_launch/leave",
        Some(&bearer(&david)),
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(left_ch["joined"], false);

    // Channel messages + mentions + thread replies.
    let (status, posted) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels/chan_design/messages",
        None,
        Some(json!({ "clientId": "chan-msg-1", "kind": "text", "body": "Ping @tomas about the thread" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(posted["mentions"], json!(["usr_tomas"]));
    let tomas = login(&app, "tomas").await;
    let (status, tomas_mentions) = json_request(
        &app,
        Method::GET,
        "/api/v1/mentions",
        Some(&bearer(&tomas)),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(tomas_mentions["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["channelId"] == "chan_design" && m["channelName"] == "#design"));
    let (status, mira_mentions) =
        json_request(&app, Method::GET, "/api/v1/mentions", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(mira_mentions["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["message"]["id"] == "ch_design_6"));

    let (status, thread) = json_request(
        &app,
        Method::GET,
        "/api/v1/messages/ch_design_1/thread",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(thread["root"]["id"], "ch_design_1");
    assert_eq!(thread["replies"].as_array().unwrap().len(), 2);
    assert_eq!(thread["root"]["replyCount"], 2);

    let (status, reply) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/ch_design_1/replies",
        None,
        Some(json!({ "body": "Replying in the thread @mira", "clientId": "thread-1" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(reply["threadRootId"], "ch_design_1");
    assert_eq!(reply["mentions"], json!(["usr_mira"]));
    let (_, again) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/ch_design_1/replies",
        None,
        Some(json!({ "body": "Replying in the thread @mira", "clientId": "thread-1" })),
    )
    .await;
    assert_eq!(again["id"], reply["id"]);

    // Also send a thread reply through the general send endpoint.
    let (status, thread_via_send) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels/chan_design/messages",
        None,
        Some(json!({ "clientId": "thread-2", "kind": "text", "body": "Thread via send", "threadRootId": "ch_design_1" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(thread_via_send["threadRootId"], "ch_design_1");
    let (_, paged_thread) = json_request(
        &app,
        Method::GET,
        "/api/v1/messages/ch_design_1/thread?limit=1",
        None,
        None,
    )
    .await;
    assert_eq!(paged_thread["replies"].as_array().unwrap().len(), 1);
    assert!(paged_thread["nextCursor"].is_string());
    let (_, full_thread) = json_request(
        &app,
        Method::GET,
        "/api/v1/messages/ch_design_1/thread",
        None,
        None,
    )
    .await;
    assert_eq!(full_thread["replies"].as_array().unwrap().len(), 4);
    assert_eq!(full_thread["root"]["replyCount"], 4);

    // Pins.
    let (status, pinned) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/ch_design_4/pin",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(pinned["pinned"], true);
    let (_, pins) = json_request(
        &app,
        Method::GET,
        "/api/v1/channels/chan_design/pins",
        None,
        None,
    )
    .await;
    let pin_ids = ids(&pins);
    assert!(pin_ids.contains(&"ch_design_1".to_string()));
    assert!(pin_ids.contains(&"ch_design_4".to_string()));
    let (_, pinned) = json_request(
        &app,
        Method::POST,
        "/api/v1/messages/ch_design_4/pin",
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(pinned["pinned"], false);

    // Read clears unread.
    let (status, read) = json_request(
        &app,
        Method::POST,
        "/api/v1/channels/chan_design/read",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(read["unread"], 0);

    // Search across all sections.
    let (status, results) = json_request(
        &app,
        Method::GET,
        "/api/v1/search?q=design&limit=3",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(results["people"]
        .as_array()
        .unwrap()
        .iter()
        .any(|u| u["handle"] == "mira"));
    assert!(results["channels"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["id"] == "chan_design"));
    assert!(!results["channels"].as_array().unwrap().is_empty());
    let (_, filtered) = json_request(
        &app,
        Method::GET,
        "/api/v1/search?q=design&types=channels",
        None,
        None,
    )
    .await;
    assert!(filtered["people"].as_array().unwrap().is_empty());
    assert!(filtered["channels"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["name"] == "design"));
    let (_, msg_search) = json_request(
        &app,
        Method::GET,
        "/api/v1/search?q=contrast&types=messages",
        None,
        None,
    )
    .await;
    assert!(msg_search["messages"]
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["id"] == "ch_design_1"));
    let (_, empty) = json_request(&app, Method::GET, "/api/v1/search?q=", None, None).await;
    assert!(empty["people"].as_array().unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// Locations, contacts, QR, calls, settings
// ---------------------------------------------------------------------------

#[tokio::test]
async fn locations_contacts_qr_calls_and_settings() {
    let app = test_app();

    // Seeded static + live fixtures.
    let (status, static_loc) = json_request(
        &app,
        Method::GET,
        "/api/v1/locations/loc_petra_static",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(static_loc["live"], false);
    assert_eq!(static_loc["active"], false);
    let (status, live_loc) = json_request(
        &app,
        Method::GET,
        "/api/v1/locations/loc_live_david",
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(live_loc["live"], true);
    assert_eq!(live_loc["active"], true);
    assert_eq!(live_loc["sharingId"], "loc_live_david");

    // Static share.
    let (status, shared) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/location",
        None,
        Some(json!({ "lat": 49.1951, "lng": 16.6068, "label": "Náměstí Svobody", "live": false })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(shared["chatId"], "chat_mira_tomas");
    assert_eq!(shared["location"]["live"], false);
    assert_eq!(shared["location"]["active"], false);
    let static_id = shared["sharingId"].as_str().unwrap().to_string();
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/locations/{static_id}"),
        None,
        Some(json!({ "lat": 49.2, "lng": 16.6 })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (status, _) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/locations/{static_id}/stop"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    // Live share -> move -> stop -> cannot move after stop; non-owner forbidden.
    let (status, live) = json_request(
        &app,
        Method::POST,
        "/api/v1/chats/chat_mira_tomas/location",
        None,
        Some(json!({ "lat": 49.2, "lng": 16.6, "label": "On the move", "live": true, "durationMinutes": 15 })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(live["location"]["live"], true);
    assert_eq!(live["location"]["active"], true);
    assert_eq!(live["location"]["sharingId"], live["sharingId"]);
    assert!(live["location"]["expiresAt"].is_string());
    let live_id = live["sharingId"].as_str().unwrap().to_string();

    let (status, moved) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/locations/{live_id}"),
        None,
        Some(json!({ "lat": 49.21, "lng": 16.61, "label": "Moved", "accuracyMeters": 9.5 })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(moved["lat"], 49.21);
    assert_eq!(moved["label"], "Moved");
    assert_eq!(moved["accuracyMeters"], 9.5);

    let tomas = login(&app, "tomas").await;
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/locations/{live_id}"),
        Some(&bearer(&tomas)),
        Some(json!({ "lat": 49.3, "lng": 16.7 })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);

    let (status, stopped) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/locations/{live_id}/stop"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stopped["active"], false);
    let (status, stopped_again) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/locations/{live_id}/stop"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stopped_again["active"], false);
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        &format!("/api/v1/locations/{live_id}"),
        None,
        Some(json!({ "lat": 49.3, "lng": 16.7 })),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);

    // Contacts + QR.
    let (status, contacts) = json_request(&app, Method::GET, "/api/v1/contacts", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(contacts["items"].as_array().unwrap().len(), 8);
    assert!(contacts["items"][0].get("passwordHash").is_none());
    let (status, contact) =
        json_request(&app, Method::GET, "/api/v1/contacts/tomas", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(contact["name"], "Tomáš Dvořák");
    let (status, qr) = json_request(&app, Method::GET, "/api/v1/me/qr", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(qr["handle"], "mira");
    assert_eq!(qr["payload"], "orbit://u/mira?id=usr_mira");
    assert_eq!(qr["qrUrl"], "/api/v1/media/qr/mira.svg");
    let (status, user_qr) =
        json_request(&app, Method::GET, "/api/v1/users/tomas/qr", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(user_qr["handle"], "tomas");
    let (status, headers, svg) =
        request_raw(&app, Method::GET, "/api/v1/media/qr/tomas.svg", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header_str(&headers, "content-type"),
        Some("image/svg+xml; charset=utf-8")
    );
    assert!(String::from_utf8_lossy(&svg).contains("<svg"));
    assert!(header_str(&headers, "cache-control")
        .unwrap()
        .contains("immutable"));
    let etag = header_str(&headers, "etag").unwrap().to_string();
    let (status, _h, body) = request_raw(
        &app,
        Method::GET,
        "/api/v1/media/qr/tomas.svg",
        &[("if-none-match", &etag)],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert!(body.is_empty());

    // Calls: seeded log, create, get, end, capability gate.
    let (status, calls) = json_request(&app, Method::GET, "/api/v1/calls", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(calls["items"].as_array().unwrap().len(), 6);
    assert!(calls["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["dir"] == "missed"));
    let (status, call) = json_request(
        &app,
        Method::POST,
        "/api/v1/calls",
        None,
        Some(json!({ "chatId": "chat_mira_petra" })),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(call["state"], "ringing");
    let call_id = call["id"].as_str().unwrap().to_string();
    let (status, fetched) = json_request(
        &app,
        Method::GET,
        &format!("/api/v1/calls/{call_id}"),
        None,
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(fetched["peerId"], "usr_petra");
    let (status, ended) = json_request(
        &app,
        Method::POST,
        &format!("/api/v1/calls/{call_id}/end"),
        None,
        Some(json!({})),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ended["state"], "ended");
    let (status, _) = json_request(
        &app,
        Method::POST,
        "/api/v1/calls",
        None,
        Some(json!({ "chatId": "chat_mira_ema" })),
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, ice) = json_request(&app, Method::GET, "/api/v1/calls/ice", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(!ice["iceServers"].as_array().unwrap().is_empty());

    // Settings persisted across requests.
    let (status, defaults) = json_request(&app, Method::GET, "/api/v1/settings", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(defaults["theme"], "system");
    let (status, updated) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/me/settings",
        None,
        Some(json!({ "theme": "dark", "bubbleDensity": "compact", "reduceMotion": true, "language": "cs" })),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["theme"], "dark");
    assert_eq!(updated["bubbleDensity"], "compact");
    assert_eq!(updated["reduceMotion"], true);
    assert_eq!(updated["language"], "cs");
    let (_, reread) = json_request(&app, Method::GET, "/api/v1/settings", None, None).await;
    assert_eq!(reread["theme"], "dark");
    let (status, _) = json_request(
        &app,
        Method::PATCH,
        "/api/v1/settings",
        None,
        Some(json!({ "theme": "neon" })),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
}

// ---------------------------------------------------------------------------
// Compression, ETag/304, Cache-Control, static immutable caching, CORS
// ---------------------------------------------------------------------------

fn decode_body(encoding: &str, bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    match encoding {
        "gzip" => {
            let mut decoder = flate2::read::GzDecoder::new(bytes);
            decoder.read_to_end(&mut out).expect("valid gzip");
        }
        "br" => {
            let mut decoder = brotli::Decompressor::new(bytes, 4096);
            decoder.read_to_end(&mut out).expect("valid brotli");
        }
        "deflate" => {
            let mut decoder = flate2::read::ZlibDecoder::new(bytes);
            if decoder.read_to_end(&mut out).is_err() || out.is_empty() {
                out.clear();
                let mut decoder = flate2::read::DeflateDecoder::new(bytes);
                decoder.read_to_end(&mut out).expect("valid deflate");
            }
        }
        other => panic!("unexpected encoding {other}"),
    }
    out
}

#[tokio::test]
async fn compression_gzip_brotli_deflate_etag_304_and_caching() {
    let app = test_app();

    // Extra headers to exercise the compression body-size threshold.
    let mut etag = String::new();
    for encoding in ["gzip", "br", "deflate"] {
        let (status, headers, bytes) = request_raw(
            &app,
            Method::GET,
            "/api/v1/feed?limit=5",
            &[("accept-encoding", encoding)],
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK, "{encoding}");
        assert_eq!(
            header_str(&headers, "content-encoding"),
            Some(encoding),
            "{encoding}"
        );
        assert!(
            header_str(&headers, "vary")
                .unwrap_or_default()
                .to_ascii_lowercase()
                .contains("accept-encoding"),
            "Vary must mention Accept-Encoding for {encoding}"
        );
        let tag = header_str(&headers, "etag")
            .expect("etag on compressed response")
            .to_string();
        assert!(tag.starts_with('"') && tag.ends_with('"'));
        if etag.is_empty() {
            etag = tag.clone();
        } else {
            assert_eq!(
                etag, tag,
                "ETag must be representation-independent across encodings"
            );
        }
        assert_eq!(
            header_str(&headers, "cache-control"),
            Some("private, max-age=0, must-revalidate")
        );
        let decoded = decode_body(encoding, &bytes);
        let json: Value = serde_json::from_slice(&decoded).expect("decompressed body is JSON");
        assert_eq!(json["items"].as_array().unwrap().len(), 5);
    }

    // Plain response has the same ETag and no content-encoding.
    let (status, headers, _bytes) =
        request_raw(&app, Method::GET, "/api/v1/feed?limit=5", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(header_str(&headers, "content-encoding").is_none());
    assert_eq!(header_str(&headers, "etag"), Some(etag.as_str()));

    // If-None-Match -> 304 with no body/encoding, ETag + Cache-Control preserved (even with gzip).
    for encoding in ["gzip", "br"] {
        let (status, headers, bytes) = request_raw(
            &app,
            Method::GET,
            "/api/v1/feed?limit=5",
            &[("accept-encoding", encoding), ("if-none-match", &etag)],
            None,
        )
        .await;
        assert_eq!(status, StatusCode::NOT_MODIFIED, "{encoding}");
        assert!(bytes.is_empty());
        assert!(header_str(&headers, "content-encoding").is_none());
        assert_eq!(header_str(&headers, "etag"), Some(etag.as_str()));
        assert_eq!(
            header_str(&headers, "cache-control"),
            Some("private, max-age=0, must-revalidate")
        );
    }
    // Weak / list If-None-Match also matches.
    let weak = format!("W/{etag}");
    let (status, _h, _b) = request_raw(
        &app,
        Method::GET,
        "/api/v1/feed?limit=5",
        &[("if-none-match", &format!("\"other\", {weak}"))],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    // Non-matching tag returns a normal 200.
    let (status, _h, _b) = request_raw(
        &app,
        Method::GET,
        "/api/v1/feed?limit=5",
        &[("if-none-match", "\"stale\"")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    // Static serving with SPA fallback and immutable caching for assets.
    let dir = std::env::temp_dir().join(format!("orbit-web-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(dir.join("assets")).unwrap();
    fs::write(
        dir.join("index.html"),
        "<!doctype html><title>orbit test</title>",
    )
    .unwrap();
    fs::write(dir.join("assets/app.js"), "console.log('orbit');").unwrap();
    let app = build_router(AppState::new(test_config(false, Some(dir.clone()))));
    let (status, headers, body) = request_raw(&app, Method::GET, "/", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&body).contains("orbit test"));
    assert_eq!(header_str(&headers, "cache-control"), Some("no-cache"));
    assert!(header_str(&headers, "etag").is_some());
    let (status, headers, body) = request_raw(&app, Method::GET, "/assets/app.js", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(String::from_utf8_lossy(&body), "console.log('orbit');");
    assert_eq!(
        header_str(&headers, "cache-control"),
        Some("public, max-age=31536000, immutable")
    );
    let asset_etag = header_str(&headers, "etag").unwrap().to_string();
    let (status, _h, body) = request_raw(
        &app,
        Method::GET,
        "/assets/app.js",
        &[("if-none-match", &asset_etag)],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert!(body.is_empty());
    // SPA fallback serves index for client-side routes with no-cache.
    let (status, headers, body) =
        request_raw(&app, Method::GET, "/chats/chat_mira_tomas", &[], None).await;
    assert_eq!(status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&body).contains("orbit test"));
    assert_eq!(header_str(&headers, "cache-control"), Some("no-cache"));
    // API routes still return JSON under static serving.
    let (status, body) = json_request(&app, Method::GET, "/api/v1/health", None, None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body["service"], "orbit-server");
    let _ = fs::remove_dir_all(&dir);

    // CORS preflight.
    let (status, headers, _body) = request_raw(
        &app,
        Method::OPTIONS,
        "/api/v1/chats",
        &[
            ("origin", "https://orbit.example"),
            ("access-control-request-method", "GET"),
            (
                "access-control-request-headers",
                "authorization,content-type",
            ),
        ],
        None,
    )
    .await;
    assert!(status == StatusCode::OK || status == StatusCode::NO_CONTENT);
    assert!(header_str(&headers, "access-control-allow-origin").is_some());
    let allow_methods = header_str(&headers, "access-control-allow-methods").unwrap_or_default();
    assert!(allow_methods.contains("GET"));
    // Simple request carries CORS header too.
    let (status, headers, _b) = request_raw(
        &app,
        Method::GET,
        "/api/v1/health",
        &[("origin", "https://orbit.example")],
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        header_str(&headers, "access-control-allow-origin"),
        Some("*")
    );
}
