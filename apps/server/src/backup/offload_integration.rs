//! Old files that are kept only on Drive, against the fake Drive of the media
//! backup.

use super::super::super::super::offload::tests_disk;
use super::*;
use crate::models::MediaRef;

const OLD: i64 = 40 * 24 * HOUR;

/// A real picture, so that there is a preview. Different for every `shade`.
fn picture(shade: u8) -> Vec<u8> {
    let image = image::RgbImage::from_fn(40, 30, |x, y| {
        image::Rgb([shade, u8::try_from(x).unwrap(), u8::try_from(y).unwrap()])
    });
    let mut bytes = std::io::Cursor::new(Vec::new());
    image
        .write_to(&mut bytes, image::ImageFormat::Png)
        .expect("png");
    bytes.into_inner()
}

impl Media {
    async fn old_photo(&self, person: &Person, bytes: &[u8]) -> (Uuid, Uuid) {
        self.photo_with(person, bytes, |_, message| {
            message.timestamp = from_ms(now_ms() - OLD);
        })
        .await
    }

    async fn try_post(&self, person: &Person, path: &str, body: Value) -> (StatusCode, Value) {
        let uri = format!("/api/v1/backup/drive/{path}");
        let request = json_request(Method::POST, &uri, &body, Some(&person.token));
        self.server.json(request).await
    }

    async fn keep_old_on_drive(&self, person: &Person, on: bool) -> (StatusCode, Value) {
        let body = json!({"keep_old_only_on_drive": on});
        let uri = "/api/v1/backup/drive/settings";
        let request = json_request(Method::PATCH, uri, &body, Some(&person.token));
        self.server.json(request).await
    }

    /// Everything uploaded, and an archive made after that.
    async fn archived(&self, person: &Person) {
        self.back_up(person).await;
        // The worker's clock is not the real one.
        self.now.set(self.now.get().max(now_ms()));
        sqlx::query("UPDATE drive_accounts SET last_backup_at = ? WHERE user_id = ?")
            .bind(self.now.get() + 1000)
            .bind(person.user.id.to_string())
            .execute(self.server.state.db.pool())
            .await
            .expect("archive time");
        self.later(2000);
    }

    /// Turn it on and let the worker do what there is to do.
    async fn offload(&self, person: &Person) {
        self.archived(person).await;
        let (status, body) = self.keep_old_on_drive(person, true).await;
        assert_eq!(status, StatusCode::OK, "{body}");
        self.work().await;
    }

    async fn is_here(&self, person: &Person, id: Uuid) -> bool {
        self.storage(person).await.media_file_exists(id)
    }

    async fn open(&self, person: &Person, id: Uuid) -> (StatusCode, HeaderMap, Vec<u8>) {
        let request = get_request(&format!("/api/v1/media/{id}"), &person.token);
        self.server.raw(request).await
    }

    async fn open_fails(&self, person: &Person, id: Uuid, status: u16, code: &str) {
        let (got, headers, body) = self.open(person, id).await;
        let body: Value = serde_json::from_slice(&body).expect("json");
        assert_eq!(body["error"]["code"], code, "{got} {body}");
        assert_eq!(got.as_u16(), status);
        if code == "media_drive_unreachable" {
            assert!(headers.contains_key(RETRY_AFTER));
            assert!(body["error"]["retry_after_ms"].is_u64());
        }
    }

    async fn offload_status(&self, person: &Person) -> Value {
        self.status(person).await["offload"].clone()
    }

    fn cached(&self, person: &Person, id: Uuid) -> std::path::PathBuf {
        self.server
            .data_dir()
            .join("media-cache")
            .join(person.user.id.to_string())
            .join(id.to_string())
    }

    fn forget_cache(&self) {
        let _ = std::fs::remove_dir_all(self.server.data_dir().join("media-cache"));
    }

    fn copy_of(&self, person: &Person, id: Uuid) -> Option<String> {
        let name = person.keys().drive_name(id);
        let fake = self.fake();
        let mut copies = fake.media().into_iter();
        copies
            .find(|(_, file)| file.metadata["name"] == name.as_str())
            .map(|(id, _)| id.clone())
    }

    /// Link again; returns where the browser is sent.
    async fn link(&self, person: &Person, allow_other_account: bool) -> String {
        let body = json!({"allow_other_account": allow_other_account});
        let answer = self.post(person, "connect", body).await;
        let url = url::Url::parse(answer["auth_url"].as_str().unwrap()).unwrap();
        let state = url.query_pairs().find(|(key, _)| key == "state").unwrap().1;
        let request = Request::builder()
            .uri(format!(
                "/api/v1/backup/drive/callback?code=c&state={state}"
            ))
            .body(Body::empty())
            .unwrap();
        let (_, headers, _) = self.server.raw(request).await;
        headers[LOCATION].to_str().unwrap().to_owned()
    }
}

#[tokio::test]
async fn nothing_is_removed_until_the_user_turns_it_on() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.archived(&person).await;
    let request = json_request(
        Method::PATCH,
        "/api/v1/backup/drive/settings",
        &json!({"media_enabled": true, "auto_enabled": true}),
        Some(&person.token),
    );
    let (status, _) = media.server.json(request).await;
    assert_eq!(status, StatusCode::OK);
    media.work_for_days(3).await;
    assert!(media.is_here(&person, old).await);
    let status = media.offload_status(&person).await;
    assert_eq!(
        status,
        json!({
            "enabled": false, "older_than_days": 30, "state": "off", "reason": null,
            "files": 0, "bytes": 0, "lost_files": 0, "lost_bytes": 0, "fetch_back": null,
        })
    );
}

#[tokio::test]
async fn old_files_leave_the_server_and_open_as_before() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let content = picture(1);
    let (old, _) = media.old_photo(&person, &content).await;
    let storage = media.storage(&person).await;
    // One without a preview gets it before the original goes.
    let thumbnail = storage.paths().media_thumbnail_file(&old.to_string());
    std::fs::remove_file(thumbnail.as_ref().unwrap()).expect("no preview");

    let (recent, _) = media.photo(&person, b"recent").await;
    let (forwarded_lately, _) = media.old_photo(&person, b"sent again").await;
    forwarded(&media, &person, forwarded_lately).await;
    let (starred, message) = media.old_photo(&person, b"starred").await;
    storage.set_starred(message, true).await.expect("star");
    let (drafted, _) = media.old_photo(&person, b"drafted").await;
    sqlx::query("UPDATE chats SET draft = ?")
        .bind(format!("[{drafted}]"))
        .execute(storage.pool())
        .await
        .expect("draft");
    let (scheduled, _) = media.old_photo(&person, b"scheduled").await;
    sqlx::query(
        "INSERT INTO scheduled_messages (id, user_id, chat_id, media_ids_json, send_at, status, \
            attempts, created_at) VALUES ('s', ?, 'c', ?, 0, 'pending', 0, 0)",
    )
    .bind(person.user.id.to_string())
    .bind(json!([scheduled]).to_string())
    .execute(media.server.state.db.pool())
    .await
    .expect("schedule");
    let sticker = media
        .photo_with(&person, b"sticker", |file, message| {
            file.kind = MediaKind::Sticker;
            message.kind = MessageKind::Sticker;
            message.timestamp = from_ms(now_ms() - OLD);
        })
        .await
        .0;
    let unsent = media
        .photo_with(&person, b"unsent", |_, message| {
            message.direction = Direction::Outgoing;
            message.status = DeliveryStatus::Failed;
            message.timestamp = from_ms(now_ms() - OLD);
        })
        .await
        .0;
    let vanishing = media
        .photo_with(&person, b"vanishing", |file, message| {
            file.ephemeral = true;
            message.timestamp = from_ms(now_ms() - OLD);
        })
        .await
        .0;

    media.offload(&person).await;
    assert!(!media.is_here(&person, old).await);
    for id in [
        recent,
        forwarded_lately,
        starred,
        drafted,
        scheduled,
        sticker,
        unsent,
        vanishing,
    ] {
        assert!(media.is_here(&person, id).await);
    }
    let status = media.offload_status(&person).await;
    assert_eq!(
        (&status["state"], &status["files"]),
        (&json!("idle"), &json!(1))
    );
    assert!(status["bytes"].as_i64().unwrap() >= i64::try_from(content.len()).unwrap());

    // The preview never left.
    media.fake().log.clear();
    assert!(thumbnail.unwrap().exists());
    let uri = format!("/api/v1/media/{old}/thumbnail");
    let request = get_request(&uri, &person.token);
    assert_eq!(media.server.raw(request).await.0, StatusCode::OK);
    assert_eq!(media.fake().count("GET media"), 0);

    // Whole, in parts, forwarded and exported.
    let (status, _, body) = media.open(&person, old).await;
    assert_eq!((status, &body), (StatusCode::OK, &content));
    let request = Request::builder()
        .uri(format!("/api/v1/media/{old}"))
        .header("authorization", format!("Bearer {}", person.token))
        .header("range", "bytes=5-14")
        .body(Body::empty())
        .unwrap();
    let (status, _, part) = media.server.raw(request).await;
    assert_eq!(status, StatusCode::PARTIAL_CONTENT);
    assert_eq!(part, content[5..15]);
    let row = storage.get_media(old).await.unwrap().unwrap();
    let reference: MediaRef = serde_json::from_value(json!({
        "id": old, "kind": "image", "mime_type": row.mime_type, "size_bytes": row.size_bytes,
        "view_once": false, "thumbnail_available": true, "ephemeral": false,
    }))
    .expect("media reference");
    let copy = storage
        .copy_media_reset_transient(&reference, false)
        .await
        .expect("forward");
    assert_eq!(storage.read_media_bytes(copy.id).await.unwrap().1, content);
    let request = get_request("/api/v1/export?include_media=1", &person.token);
    let (status, export) = media.server.json(request).await;
    assert_eq!(status, StatusCode::OK);
    let exported = export["media"].as_array().unwrap();
    assert!(exported.iter().any(|item| {
        item["id"] == json!(old) && item["bytes_base64"] == json!(crypto::b64_encode(&content))
    }));
    assert_eq!(export["media_errors"], json!([]));

    // One download for all of that, kept encrypted.
    assert_eq!(media.fake().count("GET media"), 1);
    let kept = std::fs::read(media.cached(&person, old)).expect("cached");
    assert!(!kept.windows(8).any(|bytes| bytes == &content[..8]));
}

#[tokio::test]
async fn files_stay_without_a_recent_archive() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.work().await;
    let (status, _) = media.keep_old_on_drive(&person, true).await;
    assert_eq!(status, StatusCode::OK);
    media.work().await;
    let status = media.offload_status(&person).await;
    assert_eq!(status["state"], "waiting");
    assert_eq!(status["reason"], "no_recent_archive");
    assert!(media.is_here(&person, old).await);

    media.archived(&person).await;
    media.later(8 * 24 * HOUR);
    media.work().await;
    assert!(media.is_here(&person, old).await, "the archive is too old");
}

#[tokio::test]
async fn a_crash_before_the_removal_leaves_the_file() {
    let media = Media::new().await;
    let name = format!("crash{}", Uuid::new_v4().simple());
    let person = media.linked(&name[..20]).await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.archived(&person).await;
    media.keep_old_on_drive(&person, true).await;
    tests_hook::arm(&person.user.username, "recorded");
    let _ = tokio::time::timeout(Duration::from_secs(5), media.work()).await;
    assert!(tests_hook::reached(&person.user.username));
    let db = &media.server.state.db;
    assert_eq!(db.list_offloaded(person.user.id).await.unwrap().len(), 1);
    assert!(media.is_here(&person, old).await);
    assert_eq!(media.open(&person, old).await.2, b"old");

    let media = media.restarted().await;
    media
        .server
        .state
        .unlocks
        .unlock(person.user.id, person.key.clone());
    media.work().await;
    assert!(!media.is_here(&person, old).await);
    assert_eq!(media.open(&person, old).await.2, b"old");
}

#[tokio::test]
async fn a_failed_trial_download_stops_everything() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (first, _) = media.old_photo(&person, b"first").await;
    let (second, _) = media.old_photo(&person, b"second").await;
    media.archived(&person).await;
    let copy = media.copy_of(&person, first).unwrap();
    media.fake().files.get_mut(&copy).unwrap().bytes[60] ^= 1;
    media.keep_old_on_drive(&person, true).await;
    media.work().await;
    let status = media.offload_status(&person).await;
    assert_eq!(status["state"], "stopped", "{status}");
    assert_eq!(status["reason"], "sample_failed");
    assert!(media.is_here(&person, first).await && media.is_here(&person, second).await);
    media.later(3 * HOUR);
    media.work().await;
    assert!(media.is_here(&person, second).await, "still stopped");

    // It was uploaded again, so the user may go on.
    media.archived(&person).await;
    media.post(&person, "offload/resume", json!({})).await;
    media.work().await;
    assert!(!media.is_here(&person, first).await && !media.is_here(&person, second).await);
    assert_eq!(media.open(&person, first).await.2, b"first");
}

#[tokio::test]
async fn a_copy_in_the_bin_or_a_changed_local_file_is_no_reason_to_remove() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (binned, _) = media.old_photo(&person, b"binned").await;
    let (broken, _) = media.old_photo(&person, b"broken").await;
    media.archived(&person).await;
    let copy = media.copy_of(&person, binned).unwrap();
    media.fake().trashed.insert(copy);
    let storage = media.storage(&person).await;
    let path = storage.paths().media_file(&broken.to_string()).unwrap();
    std::fs::write(&path, b"garbage").unwrap();
    media.keep_old_on_drive(&person, true).await;
    media.work().await;
    assert!(media.is_here(&person, binned).await);
    assert!(media.is_here(&person, broken).await);
    assert_eq!(media.offload_status(&person).await["files"], 0);
    // The one in the bin was uploaded again.
    assert_eq!(media.fake().media().len(), 3);
}

/// Even when the trial downloads were all good: every copy is looked at.
#[tokio::test]
async fn another_checksum_on_drive_keeps_the_local_file() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.archived(&person).await;
    let copy = media.copy_of(&person, old).unwrap();
    media.fake().wrong_md5 = Some(copy);
    media.keep_old_on_drive(&person, true).await;
    media.work().await;
    assert!(media.is_here(&person, old).await);
    assert_eq!(media.offload_status(&person).await["files"], 0);
}

#[tokio::test]
async fn trouble_while_opening_is_named_and_never_shortens_a_file() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"the old photo").await;
    media.offload(&person).await;
    let copy = media.copy_of(&person, old).unwrap();

    media.fake().faults = vec![("GET media", Fault::Status(503, "backendError")); 4];
    media
        .open_fails(&person, old, 503, "media_drive_unreachable")
        .await;
    let request = get_request("/api/v1/export?include_media=1", &person.token);
    let (_, export) = media.server.json(request).await;
    assert_eq!(
        export["media_errors"],
        json!([{"id": old, "code": "media_drive_unreachable"}])
    );
    media.fake().faults = vec![("GET media", Fault::Status(429, "rateLimitExceeded")); 4];
    media
        .open_fails(&person, old, 503, "media_drive_unreachable")
        .await;
    media.fake().faults = vec![("GET media", Fault::KeepOnly(7)); 4];
    media
        .open_fails(&person, old, 503, "media_drive_unreachable")
        .await;
    media.fake().faults.clear();

    media.fake().files.get_mut(&copy).unwrap().bytes[60] ^= 1;
    media.open_fails(&person, old, 502, "media_damaged").await;
    media.fake().files.get_mut(&copy).unwrap().bytes[60] ^= 1;

    // Deleted by somebody: reported, and noticed when it is there again.
    let file = media.fake().files.remove(&copy).unwrap();
    media.open_fails(&person, old, 404, "media_lost").await;
    let status = media.offload_status(&person).await;
    assert_eq!(
        (&status["files"], &status["lost_files"]),
        (&json!(0), &json!(1))
    );
    let uri = "/api/v1/backup/drive/offload/lost";
    let (_, lost) = media.server.json(get_request(uri, &person.token)).await;
    assert_eq!(lost["files"][0]["media_id"], json!(old));
    media.fake().files.insert("another-id".to_owned(), file);
    media.later(8 * 24 * HOUR);
    media.work().await;
    assert_eq!(media.offload_status(&person).await["lost_files"], 0);
    assert_eq!(media.open(&person, old).await.2, b"the old photo");

    // No access any more.
    media.forget_cache();
    media.fake().token_error = Some("invalid_grant");
    media.server.state.backup.clear_token(person.user.id);
    media
        .open_fails(&person, old, 503, "media_drive_access")
        .await;
    assert_eq!(media.status(&person).await["connected"], false);
}

#[tokio::test]
async fn many_readers_share_one_download() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"wanted by many").await;
    media.offload(&person).await;
    media.fake().log.clear();
    let opened = futures_util::future::join_all((0..8).map(|_| media.open(&person, old))).await;
    assert!(opened.iter().all(|(_, _, body)| body == b"wanted by many"));
    assert_eq!(media.fake().count("GET media"), 1);
    // A day later it is gone from the cache, and still opens.
    assert!(media.cached(&person, old).exists());
    media.later(25 * HOUR);
    media.work().await;
    assert!(!media.cached(&person, old).exists());
    assert_eq!(media.open(&person, old).await.2, b"wanted by many");
}

#[tokio::test]
async fn disconnecting_needs_a_decision_about_the_files() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.offload(&person).await;
    for body in [json!({}), json!({"remove_files": true})] {
        let (status, body) = media.try_post(&person, "disconnect", body).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(body["error"]["code"], "files_only_on_drive");
        assert_eq!(body["error"]["details"]["files"], 1);
        assert!(body["error"]["details"]["bytes"].as_i64().unwrap() > 0);
    }
    let status = media.status(&person).await;
    assert_eq!(status["connected"], true);
    assert_eq!(status["offload"]["enabled"], true);

    // Without deleting: the same account makes them readable again.
    let body = json!({"discard_offloaded": true});
    let status = media.post(&person, "disconnect", body).await;
    assert_eq!(status["connected"], false);
    assert_eq!(status["offload"]["enabled"], false);
    media
        .open_fails(&person, old, 503, "media_drive_access")
        .await;
    assert!(media.link(&person, false).await.contains("connected"));
    assert_eq!(media.open(&person, old).await.2, b"old");

    // With deleting they are lost for good.
    let body = json!({"discard_offloaded": true, "remove_files": true});
    media.post(&person, "disconnect", body).await;
    media.work().await;
    assert_eq!(media.fake().media().len(), 0);
    let status = media.status(&person).await;
    assert_eq!(status["connected"], false);
    assert_eq!(status["offload"]["lost_files"], 1);
    media.forget_cache();
    media.open_fails(&person, old, 404, "media_lost").await;
}

#[tokio::test]
async fn everything_comes_back_before_disconnecting() {
    for remove_files in [false, true] {
        let media = Media::new().await;
        let person = media.linked("alice").await;
        let mut files = Vec::new();
        for number in 0..4_u8 {
            let content = vec![number; 50_000];
            files.push((media.old_photo(&person, &content).await.0, content));
        }
        media.offload(&person).await;
        assert_eq!(media.offload_status(&person).await["files"], 4);

        let body = json!({"disconnect": true, "remove_files": remove_files});
        let path = "offload/fetch-back";
        tests_disk::set(media.server.data_dir(), Some(1000));
        let (status, answer) = media.try_post(&person, path, body.clone()).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(answer["error"]["code"], "server_disk_full");
        assert_eq!(answer["error"]["details"]["free_bytes"], 1000);
        tests_disk::set(media.server.data_dir(), None);
        let (status, answer) = media.try_post(&person, path, body).await;
        assert_eq!(status, StatusCode::ACCEPTED, "{answer}");
        assert_eq!(answer["offload"]["enabled"], false);
        let progress = &answer["offload"]["fetch_back"];
        assert_eq!(progress["then"], "disconnect");
        assert_eq!(progress["remove_files"], remove_files);
        assert_eq!(
            (&progress["done_files"], &progress["total_files"]),
            (&json!(0), &json!(4))
        );
        let (status, answer) = media.keep_old_on_drive(&person, true).await;
        assert_eq!(status, StatusCode::CONFLICT);
        assert_eq!(answer["error"]["code"], "fetch_back_in_progress");

        // The disk fills up, then Google is away, then the server restarts.
        tests_disk::set(media.server.data_dir(), Some(1000));
        media.work().await;
        let progress = media.offload_status(&person).await["fetch_back"].clone();
        assert_eq!(progress["reason"], "server_disk_full");
        assert_eq!(progress["state"], "waiting");
        tests_disk::set(media.server.data_dir(), None);
        media.later(HOUR);
        media.fake().faults = vec![("GET media", Fault::Status(503, "backendError")); 2];
        media.work().await;
        let progress = media.offload_status(&person).await["fetch_back"].clone();
        assert_eq!(progress["reason"], "offline", "{progress}");
        assert_eq!(media.status(&person).await["connected"], true);
        media.fake().faults.clear();

        let media = media.restarted().await;
        media
            .server
            .state
            .unlocks
            .unlock(person.user.id, person.key.clone());
        media.later(HOUR);
        media.work().await;
        let status = media.status(&person).await;
        assert_eq!(status["connected"], false, "{status}");
        assert_eq!(status["offload"]["fetch_back"], Value::Null);
        assert_eq!(status["offload"]["files"], 0);
        for (id, content) in &files {
            assert!(media.is_here(&person, *id).await);
            assert_eq!(&media.open(&person, *id).await.2, content);
        }
        let left = media.fake().media().len();
        assert_eq!(left, if remove_files { 0 } else { 4 });
    }
}

#[tokio::test]
async fn a_lost_file_keeps_drive_connected() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (lost, _) = media.old_photo(&person, b"lost").await;
    let (safe, _) = media.old_photo(&person, b"safe").await;
    media.offload(&person).await;
    let copy = media.copy_of(&person, lost).unwrap();
    media.fake().files.remove(&copy);
    media
        .post(&person, "offload/fetch-back", json!({"disconnect": true}))
        .await;
    media.work().await;
    assert!(media.is_here(&person, safe).await);
    let status = media.status(&person).await;
    assert_eq!(status["connected"], true);
    let progress = &status["offload"]["fetch_back"];
    assert_eq!(progress["state"], "blocked");
    assert_eq!(progress["reason"], "files_lost");
    assert_eq!(progress["done_files"], 1);
    let status = media
        .post(&person, "offload/fetch-back/cancel", json!({}))
        .await;
    assert_eq!(status["offload"]["fetch_back"], Value::Null);
    assert_eq!(status["offload"]["lost_files"], 1);
}

#[tokio::test]
async fn another_google_account_is_refused_unless_wanted() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.offload(&person).await;
    let first = std::mem::take(&mut media.fake().files);
    media.fake().email = Some("other@example.com");
    let location = media.link(&person, false).await;
    assert!(location.contains("other_google_account"), "{location}");
    assert_eq!(
        media.status(&person).await["google_email"],
        "alice@example.com"
    );

    let location = media.link(&person, true).await;
    assert!(!location.contains("error"), "{location}");
    media.work().await;
    assert_eq!(media.offload_status(&person).await["lost_files"], 1);
    media.open_fails(&person, old, 404, "media_lost").await;

    media.fake().files = first;
    media.fake().email = None;
    media.link(&person, false).await;
    media.work().await;
    assert_eq!(media.offload_status(&person).await["lost_files"], 0);
    assert_eq!(media.open(&person, old).await.2, b"old");
}

#[tokio::test]
async fn deleting_a_message_deletes_the_copy_but_not_the_kept_content() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (deleted, message) = media.old_photo(&person, b"deleted").await;
    let (purged, purged_message) = media.old_photo(&person, b"purged").await;
    media.offload(&person).await;
    let storage = media.storage(&person).await;
    storage.mark_deleted(message, None).await.expect("delete");
    media.open(&person, purged).await;
    assert!(media.cached(&person, purged).exists());
    sqlx::query("DELETE FROM messages WHERE id = ?")
        .bind(purged_message.to_string())
        .execute(storage.pool())
        .await
        .expect("purge message");
    sqlx::query("INSERT OR IGNORE INTO media_deletions (media_id, deleted_at) VALUES (?, 0)")
        .bind(purged.to_string())
        .execute(storage.pool())
        .await
        .expect("purge note");
    assert!(storage.delete_unreferenced_media(purged).await.unwrap());
    assert!(!media.cached(&person, purged).exists());
    for _ in 0..3 {
        media.later(25 * HOUR);
        media.work().await;
    }
    assert_eq!(media.fake().media().len(), 0);
    assert!(media.is_here(&person, deleted).await);
    assert_eq!(
        storage.read_media_bytes(deleted).await.unwrap().1,
        b"deleted"
    );
    let status = media.offload_status(&person).await;
    assert_eq!(
        (&status["files"], &status["lost_files"]),
        (&json!(0), &json!(0))
    );
}

#[tokio::test]
async fn no_cleaning_up_ever_touches_the_only_copy() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.offload(&person).await;
    let copy = media.copy_of(&person, old).unwrap();
    // Wherever such an entry came from.
    media
        .server
        .state
        .db
        .add_drive_deletions(person.user.id, &[copy.clone()], false, 0)
        .await
        .expect("condemn");
    media.work_for_days(3).await;
    assert!(media.fake().files.contains_key(&copy));
    // A second copy, a failed listing, a lost database.
    let twin = media.fake().files[&copy].clone();
    media.fake().files.insert("twin".to_owned(), twin);
    media.fake().faults = vec![("GET list", Fault::Status(503, "backendError")); 2];
    media.work_for_days(9).await;
    assert!(media.fake().files.contains_key("twin"));
    media.roll_back(&person, None).await;
    media.work_for_days(9).await;
    assert!(media.fake().files.contains_key(&copy));
}

#[tokio::test]
async fn a_copy_moved_to_the_bin_is_brought_back() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"old").await;
    media.offload(&person).await;
    let copy = media.copy_of(&person, old).unwrap();
    media.fake().trashed.insert(copy);
    media.keep_old_on_drive(&person, false).await;
    media.later(8 * 24 * HOUR);
    media.work().await;
    media.work().await;
    assert!(media.is_here(&person, old).await);
    assert_eq!(media.offload_status(&person).await["lost_files"], 0);
}

#[tokio::test]
async fn an_archive_made_meanwhile_restores_the_files_elsewhere() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.old_photo(&person, b"only on Drive").await;
    let (new, _) = media.photo(&person, b"also here").await;
    media.offload(&person).await;
    media
        .photo_with(&person, b"later", text("something new"))
        .await;
    media.later(HOUR);
    let archive = media.back_up(&person).await;

    let other = media.another().await;
    let target = other.linked("alice").await;
    let restore = other.replace(&target, &archive, &person.key).await;
    assert_eq!(restore["phase"], "files", "{restore}");
    let target = with_key(&target, &person.key);
    other.work().await;
    let restore = other.restore(&target).await;
    assert_eq!(restore["active"], false, "{restore}");
    assert_eq!(restore["files"]["missing"], 0, "{restore}");
    assert!(other.is_here(&target, old).await && other.is_here(&target, new).await);
    assert_eq!(other.offload_status(&target).await["files"], 0);
}

/// A restore that was cancelled leaves files on Drive that still open.
#[tokio::test]
async fn files_of_a_cancelled_restore_open_on_demand() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (old, _) = media.photo(&person, b"never fetched").await;
    let archive = media.back_up(&person).await;
    let other = media.another().await;
    let target = other.linked("alice").await;
    other.replace(&target, &archive, &person.key).await;
    let target = with_key(&target, &person.key);
    let (status, body) = other.call(&target, Method::POST, "cancel", json!({})).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert!(!other.is_here(&target, old).await);
    other.work().await;
    assert_eq!(other.offload_status(&target).await["files"], 1);
    assert_eq!(other.open(&target, old).await.2, b"never fetched");
    assert_eq!(other.fake().media().len(), 1);
}
