//! The per-file media backup from end to end, against a small fake Drive that
//! can fail at any chosen request.

use md5::Md5;

use super::super::media::{self, MASS_DELETE_WAIT, PART_BYTES, UNUSED_GRACE};
use super::super::media_crypto::{decrypt_media, MediaKeys};
use super::*;
use crate::models::{
    ChatKind, DeliveryStatus, Direction, MediaKind, MessageKind, NewChat, NewMedia, NewMessage,
    Source,
};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;

/* ------------------------------------------------------------------------- */
/* Fake Drive                                                                */
/* ------------------------------------------------------------------------- */

#[derive(Default)]
struct Fake {
    files: HashMap<String, FakeFile>,
    /// Id to (metadata, received bytes, announced size, finished file).
    sessions: HashMap<String, FakeSession>,
    counter: u64,
    /// "POST start", "PUT part", "PUT ask", "GET list", "DELETE", ...
    log: Vec<String>,
    /// Answers to give instead of the real one, by request kind.
    faults: Vec<(&'static str, Fault)>,
    token_error: Option<&'static str>,
    /// Creation times other than the common one.
    created: HashMap<String, String>,
    /// Files in the bin: found by id, but not listed.
    trashed: std::collections::HashSet<String>,
    /// A file whose reported checksum is not that of its content.
    wrong_md5: Option<String>,
    /// Another Google account than the common one.
    email: Option<&'static str>,
}

#[derive(Clone)]
struct FakeFile {
    metadata: Value,
    bytes: Vec<u8>,
    folder: bool,
}

struct FakeSession {
    metadata: Value,
    bytes: Vec<u8>,
    size: usize,
    done: Option<String>,
}

#[derive(Clone, Copy)]
enum Fault {
    /// Refuse with this status and Google error reason.
    Status(u16, &'static str),
    /// Do what was asked, but let the answer get lost.
    LoseAnswer,
    /// Keep only the first bytes of the part, then break.
    KeepOnly(usize),
}

type SharedFake = Arc<Mutex<Fake>>;

fn google_error(status: u16, reason: &str) -> Response {
    json_response(
        StatusCode::from_u16(status).expect("status"),
        json!({"error": {"code": status, "errors": [{"reason": reason}]}}),
    )
}

impl Fake {
    fn fault(&mut self, kind: &'static str) -> Option<Fault> {
        self.log.push(kind.to_owned());
        let index = self.faults.iter().position(|(on, _)| *on == kind)?;
        Some(self.faults.remove(index).1)
    }

    fn describe(&self, id: &str) -> Option<Value> {
        let file = self.files.get(id)?;
        let mut value = json!({
            "id": id,
            "name": file.metadata["name"],
            "trashed": self.trashed.contains(id),
            "appProperties": file.metadata.get("appProperties").cloned().unwrap_or(json!({})),
            "createdTime": self.created.get(id).map_or("2026-01-01T00:00:00Z", String::as_str),
        });
        if !file.folder {
            value["size"] = json!(file.bytes.len().to_string());
            value["md5Checksum"] = json!(format!("{:x}", Md5::digest(&file.bytes)));
            if self.wrong_md5.as_deref() == Some(id) {
                value["md5Checksum"] = json!("0".repeat(32));
            }
        }
        Some(value)
    }

    fn media(&self) -> Vec<(&String, &FakeFile)> {
        self.files
            .iter()
            .filter(|(_, file)| file.metadata["appProperties"]["ppipac_kind"] == "media")
            .collect()
    }

    fn count(&self, kind: &str) -> usize {
        self.log.iter().filter(|entry| *entry == kind).count()
    }
}

async fn fake_drive(
    State(fake): State<SharedFake>,
    method: Method,
    uri: axum::http::Uri,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let mut fake = fake.lock().expect("fake");
    let path = uri.path().to_owned();
    if path == "/token" {
        if let Some(error) = fake.token_error {
            return json_response(StatusCode::BAD_REQUEST, json!({"error": error}));
        }
        return json_response(
            StatusCode::OK,
            json!({"access_token": "access", "expires_in": 3600, "refresh_token": "refresh"}),
        );
    }
    if path == "/userinfo" {
        let email = fake.email.unwrap_or("alice@example.com");
        return json_response(StatusCode::OK, json!({"email": email}));
    }
    if let Some(id) = path.strip_prefix("/session/") {
        return fake_session(&mut fake, id, &headers, &body);
    }
    if path == "/upload/drive/v3/files" {
        return fake_start(&mut fake, &query, &headers, &body);
    }
    if path == "/drive/v3/files/generateIds" {
        fake.counter += 1;
        return json_response(
            StatusCode::OK,
            json!({"ids": [format!("generated-{}", fake.counter)]}),
        );
    }
    if let Some(id) = path.strip_prefix("/drive/v3/files/") {
        if method == Method::DELETE {
            if let Some(Fault::Status(status, reason)) = fake.fault("DELETE") {
                return google_error(status, reason);
            }
            return match fake.files.remove(id) {
                Some(_) => StatusCode::NO_CONTENT.into_response(),
                None => google_error(404, "notFound"),
            };
        }
        if query.get("alt").map(String::as_str) == Some("media") {
            return fake_download(&mut fake, id, &headers);
        }
        return match fake.describe(id) {
            Some(file) => json_response(StatusCode::OK, file),
            None => google_error(404, "notFound"),
        };
    }
    assert_eq!(path, "/drive/v3/files", "unexpected request");
    if method == Method::POST {
        fake.counter += 1;
        let id = format!("folder-{}", fake.counter);
        let metadata = serde_json::from_slice(&body).expect("folder metadata");
        let folder = FakeFile {
            metadata,
            bytes: Vec::new(),
            folder: true,
        };
        fake.files.insert(id.clone(), folder);
        return json_response(StatusCode::OK, json!({"id": id}));
    }
    if let Some(Fault::Status(status, reason)) = fake.fault("GET list") {
        return google_error(status, reason);
    }
    let q = &query["q"];
    let wanted = |file: &FakeFile| {
        if q.contains("google-apps.folder") {
            file.folder
                && q.contains(&format!(
                    "name='{}'",
                    file.metadata["name"].as_str().unwrap()
                ))
        } else {
            // Owner searches name the tag, archive searches the kind.
            let marks = file.metadata["appProperties"].as_object();
            !file.folder
                && marks.is_some_and(|marks| {
                    marks
                        .values()
                        .any(|mark| q.contains(&format!("value='{}'", mark.as_str().unwrap())))
                })
        }
    };
    let files: Vec<Value> = fake
        .files
        .iter()
        .filter(|(id, file)| wanted(file) && !fake.trashed.contains(*id))
        .filter_map(|(id, _)| fake.describe(id))
        .collect();
    json_response(StatusCode::OK, json!({"files": files}))
}

fn fake_download(fake: &mut Fake, id: &str, headers: &HeaderMap) -> Response {
    let fault = fake.fault("GET media");
    if let Some(Fault::Status(status, reason)) = fault {
        return google_error(status, reason);
    }
    let Some(file) = fake.files.get(id) else {
        return google_error(404, "notFound");
    };
    let range = headers["range"].to_str().expect("range");
    let (from, to) = range["bytes=".len()..].split_once('-').expect("range");
    let from: usize = from.parse().expect("from");
    let to = to.parse::<usize>().expect("to").min(file.bytes.len() - 1);
    if from > to {
        return StatusCode::RANGE_NOT_SATISFIABLE.into_response();
    }
    let mut part = file.bytes[from..=to].to_vec();
    if let Some(Fault::KeepOnly(keep)) = fault {
        part.truncate(keep);
    }
    let range = format!("bytes {from}-{to}/{}", file.bytes.len());
    (
        StatusCode::PARTIAL_CONTENT,
        [("content-range", range)],
        part,
    )
        .into_response()
}

fn fake_start(
    fake: &mut Fake,
    query: &HashMap<String, String>,
    headers: &HeaderMap,
    body: &Bytes,
) -> Response {
    if query["uploadType"] == "multipart" {
        let boundary = headers[CONTENT_TYPE].to_str().expect("type");
        let boundary = boundary.split("boundary=").nth(1).expect("boundary");
        let (metadata, bytes) = parse_multipart_body(body, boundary).expect("multipart");
        fake.counter += 1;
        let id = format!("archive-{}", fake.counter);
        let file = FakeFile {
            metadata,
            bytes,
            folder: false,
        };
        fake.files.insert(id.clone(), file);
        return json_response(StatusCode::OK, fake.describe(&id).expect("stored"));
    }
    if let Some(Fault::Status(status, reason)) = fake.fault("POST start") {
        return google_error(status, reason);
    }
    let metadata: Value = serde_json::from_slice(body).expect("metadata");
    let id = metadata["id"].as_str().expect("pre-generated id");
    if fake.files.contains_key(id) {
        return google_error(409, "fileIdInUse");
    }
    fake.counter += 1;
    let session = format!("s{}", fake.counter);
    let size = headers["x-upload-content-length"].to_str().expect("size");
    fake.sessions.insert(
        session.clone(),
        FakeSession {
            metadata,
            bytes: Vec::new(),
            size: size.parse().expect("size"),
            done: None,
        },
    );
    (StatusCode::OK, [(LOCATION, format!("/session/{session}"))]).into_response()
}

fn fake_session(fake: &mut Fake, id: &str, headers: &HeaderMap, body: &Bytes) -> Response {
    let range = headers["content-range"].to_str().expect("range").to_owned();
    let asking = range.starts_with("bytes */");
    let fault = fake.fault(if asking { "PUT ask" } else { "PUT part" });
    if let Some(Fault::Status(status, reason)) = fault {
        return google_error(status, reason);
    }
    let Some(mut session) = fake.sessions.remove(id) else {
        return google_error(404, "notFound");
    };
    if session.done.is_none() && !asking {
        let start: usize = range["bytes ".len()..]
            .split('-')
            .next()
            .and_then(|start| start.parse().ok())
            .expect("start");
        assert_eq!(
            start,
            session.bytes.len(),
            "a part must continue the last one"
        );
        let keep = match fault {
            Some(Fault::KeepOnly(keep)) => keep.min(body.len()),
            _ => body.len(),
        };
        session.bytes.extend_from_slice(&body[..keep]);
        assert!(session.bytes.len() <= session.size);
        if session.bytes.len() == session.size {
            let file_id = session.metadata["id"].as_str().expect("id").to_owned();
            let file = FakeFile {
                metadata: session.metadata.clone(),
                bytes: session.bytes.clone(),
                folder: false,
            };
            let old = fake.files.insert(file_id.clone(), file);
            assert!(old.is_none(), "one id, one file");
            session.done = Some(file_id);
        }
    }
    let received = session.bytes.len();
    let done = session.done.clone();
    fake.sessions.insert(id.to_owned(), session);
    if matches!(fault, Some(Fault::LoseAnswer | Fault::KeepOnly(_))) {
        return google_error(503, "backendError");
    }
    if let Some(done) = done {
        return json_response(StatusCode::OK, fake.describe(&done).expect("file"));
    }
    let mut response = StatusCode::PERMANENT_REDIRECT.into_response();
    if received > 0 {
        let value = HeaderValue::from_str(&format!("bytes=0-{}", received - 1)).expect("range");
        response
            .headers_mut()
            .insert(HeaderName::from_static("range"), value);
    }
    response
}

/* ------------------------------------------------------------------------- */
/* Harness                                                                   */
/* ------------------------------------------------------------------------- */

struct Media {
    server: TestServer,
    fake: SharedFake,
    mock: MockHandle,
    now: std::cell::Cell<i64>,
}

struct Person {
    token: String,
    user: User,
    key: UserKey,
}

impl Person {
    fn keys(&self) -> MediaKeys {
        MediaKeys::new(&self.key, &self.user.username)
    }
}

impl Media {
    async fn new() -> Self {
        let fake = SharedFake::default();
        let app = Router::new()
            .fallback(fake_drive)
            .layer(axum::extract::DefaultBodyLimit::disable())
            .with_state(Arc::clone(&fake));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let mock = MockHandle {
            addr: listener.local_addr().expect("addr"),
            state: Arc::default(),
        };
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        Self {
            server: google_server(&mock).await,
            fake,
            mock,
            now: std::cell::Cell::new(now_ms()),
        }
    }

    fn fake(&self) -> std::sync::MutexGuard<'_, Fake> {
        self.fake.lock().expect("fake")
    }

    async fn person(&self, name: &str) -> Person {
        let (token, user, key) = self.server.register_encrypted(name).await;
        self.server.state.unlocks.unlock(user.id, key.clone());
        Person { token, user, key }
    }

    async fn linked(&self, name: &str) -> Person {
        let person = self.person(name).await;
        drive_connect(&self.server, &person.token, None).await;
        person
    }

    /// Add a photo with its message; `edit` may change both.
    async fn photo_with(
        &self,
        person: &Person,
        bytes: &[u8],
        edit: impl FnOnce(&mut NewMedia, &mut NewMessage),
    ) -> (Uuid, Uuid) {
        let storage = self
            .server
            .state
            .storage_for(&person.user)
            .await
            .expect("storage");
        let chat = storage
            .upsert_chat(NewChat {
                id: None,
                remote_id: Some("123@s.whatsapp.net".to_owned()),
                title: "Family".to_owned(),
                kind: ChatKind::Direct,
                avatar_url: None,
                source: Source::Whatsapp,
                account_id: None,
            })
            .await
            .expect("chat");
        let mut media = NewMedia {
            id: None,
            kind: MediaKind::Image,
            mime_type: "image/jpeg".to_owned(),
            file_name: Some("holiday-secret.jpg".to_owned()),
            width: None,
            height: None,
            duration_ms: None,
            view_once: false,
            ephemeral: false,
            expires_at: None,
            voice_note: false,
            waveform: None,
            transcription: None,
            transcription_status: None,
        };
        let mut message = NewMessage {
            id: None,
            chat_id: chat.id,
            remote_id: None,
            client_id: None,
            sender_id: None,
            sender_name: None,
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Image,
            text: None,
            media_id: None,
            timestamp: Utc::now(),
            view_once: false,
            reply_to: None,
            status: DeliveryStatus::Sent,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        };
        edit(&mut media, &mut message);
        let media = storage.insert_media(media, bytes).await.expect("media");
        message.media_id = Some(media.id);
        let message = storage.insert_message(message).await.expect("message");
        (media.id, message.id)
    }

    async fn photo(&self, person: &Person, bytes: &[u8]) -> (Uuid, Uuid) {
        self.photo_with(person, bytes, |_, _| {}).await
    }

    fn later(&self, by: i64) {
        self.now.set(self.now.get() + by);
    }

    /// Run the worker until it says there is nothing to do right now.
    async fn work(&self) {
        for _ in 0..200 {
            self.later(1);
            if !media::tick(&self.server.state, self.now.get())
                .await
                .expect("tick")
            {
                return;
            }
        }
        panic!("the worker never comes to rest");
    }

    async fn status(&self, person: &Person) -> Value {
        let (status, body) = self
            .server
            .json(get_request("/api/v1/backup/drive/status", &person.token))
            .await;
        assert_eq!(status, StatusCode::OK, "{body}");
        body
    }

    async fn post(&self, person: &Person, path: &str, body: Value) -> Value {
        let uri = format!("/api/v1/backup/drive/{path}");
        let request = json_request(Method::POST, &uri, &body, Some(&person.token));
        let (status, body) = self.server.json(request).await;
        assert!(status.is_success(), "{status} {body}");
        body
    }

    /// Exactly these files are on Drive, once each, and open to their content.
    fn assert_on_drive(&self, person: &Person, expected: &[(Uuid, &[u8])]) {
        let fake = self.fake();
        let keys = person.keys();
        let tag = keys.owner_tag();
        let mine: Vec<_> = fake
            .media()
            .into_iter()
            .filter(|(_, file)| file.metadata["appProperties"]["ppipac_owner"] == tag.as_str())
            .collect();
        assert_eq!(mine.len(), expected.len(), "number of copies on Drive");
        for (id, content) in expected {
            let name = keys.drive_name(*id);
            let (_, file) = mine
                .iter()
                .find(|(_, file)| file.metadata["name"] == name.as_str())
                .expect("copy on Drive");
            assert_eq!(
                decrypt_media(&keys, *id, &file.bytes).expect("decrypt"),
                *content
            );
        }
    }
}

fn big_file() -> Vec<u8> {
    let len = usize::try_from(PART_BYTES).expect("size") * 2 + 12_345;
    (0..len).map(|index| (index % 253) as u8).collect()
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn files_are_uploaded_once_encrypted_and_newest_first() {
    let media = Media::new().await;
    let person = media.person("alice").await;
    let at = |seconds| DateTime::from_timestamp(seconds, 0).expect("time");
    let (old, _) = media
        .photo_with(&person, b"old-plain-content", |_, message| {
            message.timestamp = at(1_700_000_000);
        })
        .await;
    let (new, _) = media
        .photo_with(&person, b"new-plain-content", |_, message| {
            message.timestamp = at(1_800_000_000);
        })
        .await;

    // Nothing leaves the server without a link.
    media.work().await;
    assert!(media.fake().log.is_empty());
    assert_eq!(media.status(&person).await["media"]["state"], "off");

    drive_connect(&media.server, &person.token, None).await;
    media.later(HOUR);
    media::tick(&media.server.state, media.now.get())
        .await
        .expect("tick");
    media.assert_on_drive(&person, &[(new, b"new-plain-content")]);
    media.work().await;
    media.assert_on_drive(
        &person,
        &[(new, b"new-plain-content"), (old, b"old-plain-content")],
    );

    let status = media.status(&person).await;
    assert_eq!(status["media_enabled"], true);
    assert_eq!(status["media"]["state"], "done", "{status}");
    assert_eq!(status["media"]["done_files"], 2);
    assert_eq!(status["media"]["pending_bytes"], 0);

    // Google learns neither content, name, type nor who is who.
    for (_, file) in media.fake().media() {
        let metadata = file.metadata.to_string();
        for secret in ["holiday", "jpg", "jpeg", "alice", "Family"] {
            assert!(!metadata.contains(secret), "{metadata}");
        }
        assert!(!metadata.contains(&old.to_string()) && !metadata.contains(&new.to_string()));
        assert!(find_bytes(&file.bytes, b"plain-content").is_none());
    }

    // Days of further passes, including the weekly comparison, add nothing.
    let starts = media.fake().count("POST start");
    for _ in 0..3 {
        media.later(8 * 24 * HOUR);
        media.work().await;
    }
    assert_eq!(media.fake().count("POST start"), starts);
}

#[tokio::test]
async fn a_large_file_continues_where_it_stopped() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let content = big_file();
    let (id, _) = media.photo(&person, &content).await;
    // The connection breaks in the middle of the second part.
    media.fake().faults = vec![("PUT part", Fault::KeepOnly(usize::MAX))];
    media.work().await;
    media.fake().faults = vec![("PUT part", Fault::KeepOnly(1_000_000))];
    let status = media.status(&person).await;
    assert_eq!(status["media"]["state"], "waiting", "{status}");
    assert_eq!(status["media"]["reason"], "offline");
    assert!(!status["media"]["retry_at"].is_null());

    media.later(HOUR);
    media.work().await;
    media.later(HOUR);
    media.work().await;
    media.assert_on_drive(&person, &[(id, &content)]);
    let fake = media.fake();
    assert_eq!(
        fake.count("POST start"),
        1,
        "one session for the whole file"
    );
}

#[tokio::test]
async fn a_lost_answer_never_makes_a_second_copy() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (id, _) = media.photo(&person, b"content").await;
    media.fake().faults = vec![("PUT part", Fault::LoseAnswer)];
    media.work().await;
    assert_eq!(media.fake().media().len(), 1);
    // Google also forgets the session, as if the server had been off for long.
    media.fake().sessions.clear();
    media.later(HOUR);
    media.work().await;
    media.assert_on_drive(&person, &[(id, b"content")]);
    assert_eq!(media.status(&person).await["media"]["done_files"], 1);
    assert_eq!(media.fake().count("POST start"), 1);
}

#[tokio::test]
async fn private_and_vanishing_files_are_never_uploaded() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    media
        .photo_with(&person, b"once", |file, message| {
            file.view_once = true;
            message.view_once = true;
        })
        .await;
    media
        .photo_with(&person, b"once-on-the-message", |_, message| {
            message.view_once = true;
        })
        .await;
    media
        .photo_with(&person, b"expires", |file, _| {
            file.expires_at = Some(Utc::now() + chrono::Duration::days(1));
        })
        .await;
    media
        .photo_with(&person, b"ephemeral", |file, _| file.ephemeral = true)
        .await;
    media
        .photo_with(&person, b"disappearing", |_, message| {
            message.raw_metadata = Some(json!({"ephemeral_seconds": 86_400}));
        })
        .await;
    media.work().await;
    media.assert_on_drive(&person, &[]);
    assert_eq!(media.fake().count("POST start"), 0);
    assert_eq!(media.status(&person).await["media"]["total_files"], 0);
}

#[tokio::test]
async fn a_deleted_message_takes_its_copy_with_it() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (_, message) = media.photo(&person, b"delete me").await;
    let (kept, _) = media.photo(&person, b"keep me").await;
    media.work().await;
    assert_eq!(media.fake().media().len(), 2);

    let storage = media
        .server
        .state
        .storage_for(&person.user)
        .await
        .expect("storage");
    storage.mark_deleted(message, None).await.expect("delete");
    media.fake().faults = vec![("DELETE", Fault::Status(503, "backendError")); 2];
    for _ in 0..4 {
        media.later(HOUR);
        media.work().await;
    }
    media.assert_on_drive(&person, &[(kept, b"keep me")]);
}

#[tokio::test]
async fn an_emptied_database_does_not_delete_the_backup() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (id, _) = media.photo(&person, b"precious").await;
    media.work().await;
    let storage = media
        .server
        .state
        .storage_for(&person.user)
        .await
        .expect("storage");
    drop(storage);
    // The vault database is replaced by an empty one.
    media.server.state.storage.invalidate(person.user.id).await;
    let paths = UserPaths::new(media.server.data_dir(), "alice").expect("paths");
    let db = paths.messages_db();
    for suffix in ["", "-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{suffix}", db.display()));
    }
    for _ in 0..3 {
        media.later(MASS_DELETE_WAIT + UNUSED_GRACE);
        media.work().await;
    }
    media.assert_on_drive(&person, &[(id, b"precious")]);
}

#[tokio::test]
async fn a_locked_vault_a_pause_and_a_switch_stop_uploads() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    media.photo(&person, b"first").await;
    media.server.state.unlocks.lock(person.user.id);
    media.work().await;
    assert_eq!(media.fake().media().len(), 0);
    let status = media.status(&person).await;
    assert_eq!(status["media"]["reason"], "vault_locked", "{status}");
    media
        .server
        .state
        .unlocks
        .unlock(person.user.id, person.key.clone());

    media.post(&person, "media/pause", json!({})).await;
    media.later(HOUR);
    media.work().await;
    assert_eq!(media.fake().media().len(), 0);
    assert_eq!(media.status(&person).await["media"]["state"], "paused");
    media.post(&person, "media/resume", json!({})).await;
    media.later(HOUR);
    media.work().await;
    assert_eq!(media.fake().media().len(), 1);

    let off = patch_json(
        "/api/v1/backup/drive/settings",
        &json!({"media_enabled": false}),
        &person.token,
    );
    assert_eq!(media.server.json(off).await.0, StatusCode::OK);
    media.photo(&person, b"second").await;
    media.later(HOUR);
    media.work().await;
    assert_eq!(media.fake().media().len(), 1);
    assert_eq!(media.status(&person).await["media"]["state"], "off");
}

#[tokio::test]
async fn trouble_with_google_is_explained_and_waited_out() {
    let cases = [
        (403, "storageQuotaExceeded", "blocked", "drive_full"),
        (403, "userRateLimitExceeded", "waiting", "rate_limited"),
        (429, "rateLimitExceeded", "waiting", "rate_limited"),
        (500, "backendError", "waiting", "offline"),
    ];
    for (code, reason, state, shown) in cases {
        let media = Media::new().await;
        let person = media.linked("alice").await;
        let (id, _) = media.photo(&person, b"content").await;
        media.fake().faults = vec![("POST start", Fault::Status(code, reason))];
        media.work().await;
        let status = media.status(&person).await;
        assert_eq!(status["media"]["state"], state, "{reason}: {status}");
        assert_eq!(status["media"]["reason"], shown, "{reason}");
        // It does not hammer Google in the meantime.
        media.work().await;
        assert_eq!(media.fake().count("POST start"), 1, "{reason}");
        media.later(7 * HOUR);
        media.work().await;
        media.assert_on_drive(&person, &[(id, b"content")]);
    }
}

#[tokio::test]
async fn revoked_access_asks_for_a_new_link_and_then_continues() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (first, _) = media.photo(&person, b"first").await;
    media.work().await;
    let (second, _) = media.photo(&person, b"second").await;
    media.fake().token_error = Some("invalid_grant");
    media.server.state.backup.clear_token(person.user.id);
    media.later(HOUR);
    media.work().await;
    let status = media.status(&person).await;
    assert_eq!(status["media"]["reason"], "access_revoked", "{status}");

    media.fake().token_error = None;
    drive_connect(&media.server, &person.token, None).await;
    media.later(HOUR);
    media.work().await;
    media.assert_on_drive(&person, &[(first, b"first"), (second, b"second")]);
    assert_eq!(media.fake().count("POST start"), 2, "nothing twice");
}

#[tokio::test]
async fn one_bad_file_does_not_stop_the_others() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (good, _) = media.photo(&person, b"good").await;
    let (bad, _) = media.photo(&person, b"bad").await;
    let paths = UserPaths::new(media.server.data_dir(), "alice").expect("paths");
    std::fs::write(paths.media_dir().join(bad.to_string()), b"damaged").expect("damage");
    for _ in 0..4 {
        media.work().await;
        media.later(HOUR);
    }
    media.assert_on_drive(&person, &[(good, b"good")]);
    let status = media.status(&person).await;
    assert_eq!(status["media"]["failed_files"], 1, "{status}");
    let (_, errors) = media
        .server
        .json(get_request(
            "/api/v1/backup/drive/media/errors",
            &person.token,
        ))
        .await;
    assert_eq!(errors["errors"][0]["media_id"], bad.to_string());
    assert_eq!(errors["errors"][0]["code"], "read_failed");
}

#[tokio::test]
async fn people_sharing_one_google_account_stay_apart() {
    let media = Media::new().await;
    let alice = media.linked("alice").await;
    let bob = media.linked("bob").await;
    let (hers, _) = media.photo(&alice, b"hers").await;
    let (his, _) = media.photo(&bob, b"his").await;
    media.work().await;
    media.assert_on_drive(&alice, &[(hers, b"hers")]);
    media.assert_on_drive(&bob, &[(his, b"his")]);
    {
        let fake = media.fake();
        let name = alice.keys().drive_name(hers);
        let (_, file) = fake
            .media()
            .into_iter()
            .find(|(_, file)| file.metadata["name"] == name.as_str())
            .expect("her file");
        assert!(decrypt_media(&bob.keys(), hers, &file.bytes).is_err());
        assert!(decrypt_media(&alice.keys(), his, &file.bytes).is_err());
    }

    // Deleting everything of one person leaves the other one alone, archive
    // included, and works while the vault is locked.
    media.post(&alice, "run", json!({})).await;
    media.post(&bob, "run", json!({})).await;
    media.server.state.unlocks.lock(alice.user.id);
    let status = media
        .post(&alice, "disconnect", json!({"remove_files": true}))
        .await;
    assert_eq!(status["disconnecting"], true, "{status}");
    media.later(HOUR);
    media.work().await;
    media.assert_on_drive(&alice, &[]);
    media.assert_on_drive(&bob, &[(his, b"his")]);
    let archives = media
        .fake()
        .files
        .values()
        .filter(|file| file.metadata["appProperties"]["ppipac_kind"] == "vault-backup")
        .count();
    assert_eq!(archives, 1);
    let status = media.status(&alice).await;
    assert_eq!(status["connected"], false, "{status}");
    assert_eq!(status["disconnecting"], false);
}

#[tokio::test]
async fn copies_left_on_drive_are_recognised_after_a_new_link() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (id, _) = media.photo(&person, b"content").await;
    media.work().await;
    media.post(&person, "disconnect", json!({})).await;
    media.later(HOUR);
    media.work().await;
    media.assert_on_drive(&person, &[(id, b"content")]);
    drive_connect(&media.server, &person.token, None).await;
    media.later(HOUR);
    media.work().await;
    assert_eq!(media.fake().count("POST start"), 1);
    // A copy the user threw away on Drive is made again.
    media.fake().files.retain(|_, file| file.folder);
    media.later(8 * 24 * HOUR);
    media.work().await;
    media.assert_on_drive(&person, &[(id, b"content")]);
}

#[tokio::test]
async fn dismissing_the_card_is_remembered() {
    let media = Media::new().await;
    let person = media.person("alice").await;
    assert_eq!(media.status(&person).await["prompt_dismissed"], false);
    media.post(&person, "prompt/dismiss", json!({})).await;
    drive_connect(&media.server, &person.token, None).await;
    media.post(&person, "disconnect", json!({})).await;
    assert_eq!(media.status(&person).await["prompt_dismissed"], true);
}

/* ------------------------------------------------------------------------- */
/* Copies outlive a damaged database                                         */
/* ------------------------------------------------------------------------- */

impl Media {
    async fn storage(&self, person: &Person) -> Arc<crate::storage::UserStorage> {
        self.server
            .state
            .storage_for(&person.user)
            .await
            .expect("storage")
    }

    /// The vault database as it is now, for [`Self::roll_back`].
    async fn snapshot(&self, person: &Person) -> Vec<u8> {
        let target = self.server.data_dir().join("snapshot.db");
        let _ = std::fs::remove_file(&target);
        sqlx::query("VACUUM INTO ?")
            .bind(target.to_string_lossy().into_owned())
            .execute(self.storage(person).await.pool())
            .await
            .expect("snapshot");
        std::fs::read(target).expect("read snapshot")
    }

    /// Replace the vault database behind the server's back; `None` loses it.
    async fn roll_back(&self, person: &Person, to: Option<&[u8]>) {
        self.storage(person).await.pool().close().await;
        self.server.state.storage.invalidate(person.user.id).await;
        let paths = UserPaths::new(self.server.data_dir(), &person.user.username).expect("paths");
        let db = paths.messages_db();
        for suffix in ["", "-wal", "-shm"] {
            let _ = std::fs::remove_file(format!("{}{suffix}", db.display()));
        }
        if let Some(bytes) = to {
            std::fs::write(&db, bytes).expect("write snapshot");
        }
    }

    async fn work_for_days(&self, days: i64) {
        for _ in 0..days {
            self.later(24 * HOUR);
            self.work().await;
            self.later(UNUSED_GRACE);
            self.work().await;
        }
    }
}

#[tokio::test]
async fn an_older_or_lost_database_never_deletes_copies() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let mut expected = Vec::new();
    for index in 0..30_u8 {
        let bytes: &'static [u8] = Box::leak(vec![index; 10].into_boxed_slice());
        expected.push((media.photo(&person, bytes).await.0, bytes));
    }
    media.work().await;
    let older = media.snapshot(&person).await;
    let newest: &[u8] = b"newer than the snapshot";
    expected.push((media.photo(&person, newest).await.0, newest));
    media.work_for_days(1).await;
    media.assert_on_drive(&person, &expected);

    // One of many is missing: far below any threshold.
    media.roll_back(&person, Some(&older)).await;
    media.work_for_days(9).await;
    media.assert_on_drive(&person, &expected);

    // Everything is gone and life goes on in a new database.
    media.roll_back(&person, None).await;
    let after: &[u8] = b"after the loss";
    expected.push((media.photo(&person, after).await.0, after));
    media.work_for_days(9).await;
    media.assert_on_drive(&person, &expected);
    assert_eq!(media.fake().count("DELETE"), 0);
}

#[tokio::test]
async fn every_deliberate_deletion_leaves_evidence() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let account = Uuid::new_v4();

    // Account removal, and the vault is locked before the worker sees it.
    media.photo(&person, b"of the account").await;
    media.work().await;
    let storage = media.storage(&person).await;
    sqlx::query("UPDATE chats SET account_id = ?")
        .bind(account.to_string())
        .execute(storage.pool())
        .await
        .expect("assign");
    storage
        .delete_account_chats_and_media(account)
        .await
        .expect("remove account");
    media.server.state.unlocks.lock(person.user.id);
    media.work_for_days(1).await;
    media
        .server
        .state
        .unlocks
        .unlock(person.user.id, person.key.clone());
    media.work_for_days(1).await;
    media.assert_on_drive(&person, &[]);

    // The server stops after the chats are gone, before the media rows are.
    media.photo(&person, b"half removed").await;
    media.work().await;
    let storage = media.storage(&person).await;
    sqlx::query("DELETE FROM chats")
        .execute(storage.pool())
        .await
        .expect("cascade");
    media.work_for_days(2).await;
    media.assert_on_drive(&person, &[]);

    // A single unused file.
    let (unused, message) = media.photo(&person, b"unused").await;
    media.work().await;
    let storage = media.storage(&person).await;
    sqlx::query("DELETE FROM messages WHERE id = ?")
        .bind(message.to_string())
        .execute(storage.pool())
        .await
        .expect("delete message");
    assert!(storage
        .delete_unreferenced_media(unused)
        .await
        .expect("delete media"));
    media.work_for_days(1).await;
    media.assert_on_drive(&person, &[]);
}

#[tokio::test]
async fn a_copy_completed_after_its_deletion_is_found_and_removed() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (id, _) = media.photo(&person, b"too late").await;
    media.work().await;
    let (file_id, late) = {
        let fake = media.fake();
        let (id, file) = fake.media()[0];
        (id.clone(), file.clone())
    };
    let storage = media.storage(&person).await;
    sqlx::query("DELETE FROM messages")
        .execute(storage.pool())
        .await
        .expect("delete message");
    storage
        .delete_unreferenced_media(id)
        .await
        .expect("delete media");
    media.work_for_days(1).await;
    media.assert_on_drive(&person, &[]);
    // Google finishes the upload although the answer to the deletion was 404.
    media.fake().files.insert(file_id, late);
    media.work_for_days(8).await;
    media.assert_on_drive(&person, &[]);
}

#[tokio::test]
async fn archives_from_before_a_database_loss_are_never_evicted() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    for index in 0..9_u8 {
        media.photo(&person, &[index]).await;
    }
    let uri = "/api/v1/backup/drive/settings";
    let request = patch_json(uri, &json!({"retention_keep": 1}), &person.token);
    assert_eq!(media.server.json(request).await.0, StatusCode::OK);
    media.post(&person, "run", json!({})).await;
    let archives = |media: &Media| -> Vec<String> {
        let fake = media.fake();
        let ids = fake.files.iter();
        ids.filter(|(_, file)| file.metadata["appProperties"]["ppipac_kind"] == "vault-backup")
            .map(|(id, _)| id.clone())
            .collect()
    };
    let good = archives(&media);
    assert_eq!(good.len(), 1);

    media.roll_back(&person, None).await;
    media.photo(&person, b"bridges go on").await;
    for _ in 0..5 {
        media.post(&person, "run", json!({})).await;
    }
    assert_eq!(archives(&media).len(), 6, "nothing goes on the first day");

    // Days later the poor archives make room for each other, not the good one.
    sqlx::query("UPDATE drive_backups SET created_at = created_at - 864000000")
        .execute(media.server.state.db.pool())
        .await
        .expect("age");
    sqlx::query("UPDATE settings SET value = '1' WHERE key = 'db_created_at'")
        .execute(media.storage(&person).await.pool())
        .await
        .expect("age");
    for _ in 0..3 {
        media.post(&person, "run", json!({})).await;
    }
    let left = archives(&media);
    assert!(left.contains(&good[0]) && left.len() <= 3, "{left:?}");
}

/* ------------------------------------------------------------------------- */
/* Vanishing content on side paths                                           */
/* ------------------------------------------------------------------------- */

/// An ordinary message showing `media_id`, as a forward would create it.
async fn forwarded(media: &Media, person: &Person, media_id: Uuid) {
    let storage = media.storage(person).await;
    let (_, message) = media.photo_with(person, b"-", |_, _| {}).await;
    storage
        .set_message_media(message, media_id)
        .await
        .expect("forward");
}

#[tokio::test]
async fn copies_of_vanishing_media_stay_out_of_the_backup() {
    let media = Media::new().await;
    let alice = media.linked("alice").await;
    let bob = media.linked("bob").await;
    let (once, _) = media
        .photo_with(&alice, b"once", |media, message| {
            media.view_once = true;
            message.view_once = true;
        })
        .await;
    let (timed, _) = media
        .photo_with(&alice, b"timed", |_, message| {
            message.raw_metadata = Some(json!({"network_ephemeral": true}));
        })
        .await;
    let (plain, _) = media.photo(&alice, b"plain").await;

    let storage = media.storage(&alice).await;
    let state = &media.server.state;
    for original in [once, timed] {
        let shown = storage.find_message_by_media_id(original).await;
        let source = shown.expect("db").expect("row").media.expect("media");
        let copy = storage
            .copy_media_reset_transient(&source, false)
            .await
            .expect("copy");
        assert!(!copy.view_once && !copy.ephemeral, "an ordinary file here");
        forwarded(&media, &alice, copy.id).await;
        // Forwarding the forward does not wash the mark off.
        let shown = storage.find_message_by_media_id(copy.id).await;
        let shown = shown.expect("db").expect("row").media.expect("media");
        let again = storage
            .copy_media_reset_transient(&shown, false)
            .await
            .expect("copy");
        forwarded(&media, &alice, again.id).await;
        // Into another account over a local room.
        let pending = crate::local::read_sender_media(state, &alice.user, again.id)
            .await
            .expect("read");
        let bobs = media.storage(&bob).await;
        let received = crate::local::copy_media_into_storage(&bobs, &bob.user, &pending)
            .await
            .expect("fan-out");
        forwarded(&media, &bob, received).await;
    }
    let pending = crate::local::read_sender_media(state, &alice.user, plain)
        .await
        .expect("read");
    let bobs = media.storage(&bob).await;
    let received = crate::local::copy_media_into_storage(&bobs, &bob.user, &pending)
        .await
        .expect("fan-out");
    forwarded(&media, &bob, received).await;

    media.work_for_days(1).await;
    media.assert_on_drive(&alice, &[(plain, b"plain")]);
    media.assert_on_drive(&bob, &[(received, b"plain")]);
}

#[tokio::test]
async fn a_replay_that_reports_vanishing_content_removes_the_copy() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let known = |remote: &'static str| {
        move |_: &mut NewMedia, message: &mut NewMessage| {
            message.remote_id = Some(remote.to_owned());
        }
    };
    media.photo_with(&person, b"live", known("live")).await;
    media.photo_with(&person, b"batch", known("batch")).await;
    media
        .photo_with(&person, b"echo", |_, message| {
            message.direction = Direction::Outgoing;
            message.client_id = Some("echo-client".to_owned());
        })
        .await;
    media
        .photo_with(&person, b"raven", |_, message| {
            message.raw_metadata = Some(json!({"item_type": "raven_media"}));
        })
        .await;
    let (kept, _) = media.photo_with(&person, b"kept", known("kept")).await;
    media.work().await;
    assert_eq!(
        media.fake().media().len(),
        4,
        "raven media never goes there"
    );

    let message = |remote: &str, extra: Value| {
        let mut message = json!({
            "remote_id": remote,
            "sender_remote_id": "123@s.whatsapp.net",
            "timestamp": "2026-12-02T18:00:00Z",
            "direction": "incoming",
            "kind": "image",
            "historical": true,
        });
        for (key, value) in extra.as_object().expect("object") {
            message[key] = value.clone();
        }
        json!({
            "chat": {"remote_id": "123@s.whatsapp.net", "title": "Family", "kind": "direct"},
            "message": message,
        })
    };
    let echo = json!({"client_id": "echo-client", "direction": "outgoing", "view_once": true});
    let events = [
        ("message", message("live", json!({"ephemeral": true}))),
        ("message", message("echo", echo)),
        ("message", message("kept", json!({}))),
        (
            "history",
            json!({"chats": [], "contacts": [], "messages": [
                message("batch", json!({"expires_at": "2026-12-03T18:00:00Z"})),
            ]}),
        ),
    ];
    for (kind, data) in events {
        let event = json!({
            "type": kind,
            "user_id": person.user.id,
            "event_id": Uuid::new_v4(),
            "timestamp": "2026-12-02T18:00:00Z",
            "data": data,
        });
        let token = media.server.state.config.bridge_token.clone();
        let request = json_request(
            Method::POST,
            "/internal/bridge/events",
            &event,
            Some(&token),
        );
        let (status, body) = media.server.json(request).await;
        assert_eq!(status, StatusCode::OK, "{body}");
    }
    media.work_for_days(2).await;
    media.assert_on_drive(&person, &[(kept, b"kept")]);
}

/* ------------------------------------------------------------------------- */
/* Links that change                                                         */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn taking_back_delete_everything_keeps_the_files() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let (gone, message) = media.photo(&person, b"deleted here").await;
    let (kept, _) = media.photo(&person, b"kept").await;
    media.work().await;
    media.post(&person, "run", json!({})).await;
    media
        .storage(&person)
        .await
        .mark_deleted(message, None)
        .await
        .expect("delete");
    media.fake().faults = vec![("DELETE", Fault::Status(503, "backendError")); 6];
    media.later(HOUR);
    media.work().await;
    media
        .post(&person, "disconnect", json!({"remove_files": true}))
        .await;
    media.later(HOUR);
    media.work().await;
    assert_eq!(media.fake().media().len(), 2, "Google refused so far");

    // The user changes their mind and links again later.
    media.post(&person, "disconnect", json!({})).await;
    media.fake().faults.clear();
    let starts = media.fake().count("POST start");
    drive_connect(&media.server, &person.token, None).await;
    media.work_for_days(2).await;
    media.assert_on_drive(&person, &[(kept, b"kept")]);
    assert_eq!(
        media.fake().count("POST start"),
        starts,
        "nothing is sent again"
    );
    assert!(media
        .fake()
        .files
        .keys()
        .any(|id| id.starts_with("archive-")));
    assert_ne!(gone, kept);
}

#[tokio::test]
async fn a_late_token_of_the_old_link_is_not_used_for_the_new_one() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let state = &media.server.state;
    let account = || async {
        let account = state.db.get_drive_account(person.user.id).await;
        account.expect("db").expect("linked")
    };
    let old = account().await;
    media.later(5);
    tokio::time::sleep(Duration::from_millis(5)).await;
    drive_connect(&media.server, &person.token, None).await;
    let new = account().await;
    assert_ne!(old.connected_at, new.connected_at);
    // The refresh for the old link answers only now.
    cache_access_token(state, person.user.id, old.connected_at, "stale", 3600);
    let token = access_token(state, &new, false).await.expect("token");
    assert_eq!(token, "access");
}

#[tokio::test]
async fn the_archive_list_shows_only_the_own_ones() {
    let media = Media::new().await;
    let alice = media.linked("alice").await;
    let bob = media.linked("bob").await;
    media.post(&alice, "run", json!({})).await;
    media.post(&bob, "run", json!({})).await;
    media.post(&bob, "run", json!({})).await;
    for (person, expected) in [(&alice, 1), (&bob, 2)] {
        for locked in [false, true] {
            if locked {
                media.server.state.unlocks.lock(person.user.id);
            }
            let request = get_request("/api/v1/backup/drive/backups", &person.token);
            let (status, body) = media.server.json(request).await;
            assert_eq!(status, StatusCode::OK, "{body}");
            assert_eq!(body["backups"].as_array().expect("list").len(), expected);
        }
    }
}

#[tokio::test]
async fn the_archive_leaves_out_what_is_meant_to_vanish() {
    let media = Media::new().await;
    let person = media.linked("alice").await;
    let text = |text: &'static str, metadata: Option<Value>| {
        move |_: &mut NewMedia, message: &mut NewMessage| {
            message.text = Some(text.to_owned());
            message.raw_metadata = metadata;
        }
    };
    let (_, once) = media
        .photo_with(&person, b"1", |media, message| {
            media.view_once = true;
            media.file_name = Some("only-once.jpg".to_owned());
            message.view_once = true;
            message.text = Some("once".to_owned());
        })
        .await;
    let timer = json!({"ephemeral_seconds": 86_400});
    let (_, timed) = media
        .photo_with(&person, b"2", text("timed", Some(timer)))
        .await;
    let (_, plain) = media
        .photo_with(&person, b"3", text("plain", Some(json!({"platform": "x"}))))
        .await;
    let (_, deleted) = media.photo_with(&person, b"4", text("deleted", None)).await;
    let live = media.storage(&person).await;
    live.mark_deleted(deleted, None).await.expect("delete");
    // The stored ciphertexts are what must not be found in the archive.
    let stored = |id: Uuid| {
        let pool = live.pool().clone();
        async move {
            sqlx::query_scalar::<_, String>("SELECT text FROM messages WHERE id = ?")
                .bind(id.to_string())
                .fetch_one(&pool)
                .await
                .expect("text")
        }
    };
    let secrets = [
        stored(once).await,
        stored(timed).await,
        "only-once.jpg".to_owned(),
    ];
    let kept = [stored(plain).await, stored(deleted).await];

    media.post(&person, "run", json!({})).await;
    let archive = {
        let fake = media.fake();
        let archives = fake.files.iter();
        let mut archives = archives.filter(|(id, _)| id.starts_with("archive-"));
        archives.next().expect("archive").1.clone()
    };
    let name = archive.metadata["name"].as_str().expect("name");
    assert!(
        !name.contains("alice") && name.ends_with(".ppbak"),
        "{name}"
    );
    assert!(!archive.metadata["appProperties"]
        .to_string()
        .contains("alice"));

    let opened = archive::decrypt_archive_bytes(&archive.bytes, &person.key, "alice");
    let database = &opened.expect("open").entries["messages.db"];
    let contains = |text: &str| {
        let text = text.as_bytes();
        database.windows(text.len()).any(|window| window == text)
    };
    for secret in &secrets {
        assert!(!contains(secret), "left in the archive");
    }
    for text in &kept {
        assert!(contains(text), "missing in the archive");
    }
    // Nothing changed here.
    let once = live.get_message(once).await.expect("db").expect("row");
    assert_eq!(once.text.as_deref(), Some("once"));
    assert!(once.viewed_at.is_none());
}

#[path = "restore_integration.rs"]
mod restore;
