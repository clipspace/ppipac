use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Mutex};

use axum::body::{Body, Bytes};
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::header::{HeaderName, CONTENT_TYPE, LOCATION, RETRY_AFTER};
use axum::http::{HeaderMap, HeaderValue, Method, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use chrono::{DateTime, SecondsFormat, Utc};
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use tower::ServiceExt;

use super::*;
use crate::crypto::UserKey;
use crate::models::{Vault, VaultKdf};
use crate::storage::{atomic_write_private, UserPaths};

/* ------------------------------------------------------------------------- */
/* Harness                                                                   */
/* ------------------------------------------------------------------------- */

struct TestServer {
    _dir: tempfile::TempDir,
    state: Arc<AppState>,
    app: Router,
}

impl TestServer {
    async fn new() -> Self {
        Self::with_config(|_| {}).await
    }

    async fn with_config(configure: impl FnOnce(&mut Config)) -> Self {
        let dir = tempfile::tempdir().expect("tempdir");
        let mut config = Config::test(dir.path());
        config.scheduler_enabled = false;
        config.backup_worker_enabled = false;
        configure(&mut config);
        let state = Arc::new(AppState::new(config).await.expect("state"));
        let app = crate::api::router(Arc::clone(&state));
        Self {
            _dir: dir,
            state,
            app,
        }
    }

    fn data_dir(&self) -> &Path {
        &self.state.config.data_dir
    }

    async fn raw(&self, request: Request<Body>) -> (StatusCode, HeaderMap, Vec<u8>) {
        let response = self.app.clone().oneshot(request).await.expect("response");
        let status = response.status();
        let headers = response.headers().clone();
        let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
            .await
            .expect("body")
            .to_vec();
        (status, headers, bytes)
    }

    async fn json(&self, request: Request<Body>) -> (StatusCode, Value) {
        let (status, _headers, bytes) = self.raw(request).await;
        let value = serde_json::from_slice(&bytes)
            .unwrap_or_else(|_| Value::String(String::from_utf8_lossy(&bytes).into_owned()));
        (status, value)
    }

    async fn register_encrypted(&self, username: &str) -> (String, User, UserKey) {
        let key = UserKey::generate();
        let vault = Vault::Encrypted {
            version: 1,
            kdf: VaultKdf {
                algo: "argon2id".to_owned(),
                kek_source: None,
                salt_b64: crypto::b64_encode(&[7_u8; 16]),
                m_cost: 65_536,
                t_cost: 3,
                p_cost: 1,
            },
            wrapped_dek_b64: crypto::b64_encode(&[9_u8; 72]),
            verifier_b64: crypto::b64_encode(&crypto::verifier(&key, username)),
        };
        let (status, body) = self
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": username,
                    "password": "correct horse battery",
                    "storage_mode": "encrypted",
                    "vault": vault,
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let token = body["token"].as_str().expect("token").to_owned();
        let user: User = serde_json::from_value(body["user"].clone()).expect("user");
        (token, user, key)
    }

    async fn register_plain(&self, username: &str) -> (String, User) {
        let (status, body) = self
            .json(json_request(
                Method::POST,
                "/api/v1/auth/register",
                &json!({
                    "username": username,
                    "password": "correct horse battery",
                    "storage_mode": "plain",
                }),
                None,
            ))
            .await;
        assert_eq!(status, StatusCode::CREATED, "{body}");
        let token = body["token"].as_str().expect("token").to_owned();
        let user: User = serde_json::from_value(body["user"].clone()).expect("user");
        (token, user)
    }
}

fn json_request(method: Method, uri: &str, body: &Value, token: Option<&str>) -> Request<Body> {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header(CONTENT_TYPE, "application/json");
    if let Some(token) = token {
        builder = builder.header(axum::http::header::AUTHORIZATION, format!("Bearer {token}"));
    }
    builder.body(Body::from(body.to_string())).expect("request")
}

fn get_request(uri: &str, token: &str) -> Request<Body> {
    Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header(axum::http::header::AUTHORIZATION, format!("Bearer {token}"))
        .body(Body::empty())
        .expect("request")
}

fn post_empty(uri: &str, token: &str) -> Request<Body> {
    json_request(Method::POST, uri, &json!({}), Some(token))
}

fn patch_json(uri: &str, body: &Value, token: &str) -> Request<Body> {
    json_request(Method::PATCH, uri, body, Some(token))
}

/* ------------------------------------------------------------------------- */
/* Mock Google OAuth / Drive                                                 */
/* ------------------------------------------------------------------------- */

#[derive(Default)]
struct MockState {
    folders: HashMap<String, MockFolder>,
    files: HashMap<String, MockFile>,
    sessions: HashMap<String, UploadSession>,
    next_folder: u64,
    next_file: u64,
    next_session: u64,
    created_counter: u64,
    token_calls: Vec<HashMap<String, String>>,
    userinfo_calls: usize,
    folder_gets: usize,
    folder_lists: usize,
    folder_creates: usize,
    upload_attempts: usize,
    uploads_multipart: usize,
    uploads_resumable: usize,
    chunk_ranges: Vec<String>,
    deletes: Vec<String>,
    list_calls: usize,
    fail_next_upload_401: bool,
    fail_next_list_401: bool,
    fail_next_upload_statuses: VecDeque<u16>,
    fail_next_list_statuses: VecDeque<u16>,
    tamper_list_metadata_sha: bool,
    tamper_list_metadata_size: bool,
    token_error: Option<String>,
    token_fail_status: Option<u16>,
}

#[derive(Clone)]
struct MockFolder {
    id: String,
    name: String,
    trashed: bool,
    deleted: bool,
}

#[derive(Clone)]
struct MockFile {
    id: String,
    name: String,
    parent: String,
    size: u64,
    created_time: String,
    app_properties: HashMap<String, String>,
    bytes: Vec<u8>,
}

struct UploadSession {
    metadata: Value,
    bytes: Vec<u8>,
    total: u64,
}

#[derive(Clone)]
struct MockHandle {
    addr: std::net::SocketAddr,
    state: Arc<Mutex<MockState>>,
}

impl MockHandle {
    fn lock(&self) -> std::sync::MutexGuard<'_, MockState> {
        self.state.lock().expect("mock lock")
    }

    fn seed_folder(&self, id: &str) {
        let mut state = self.lock();
        state.folders.insert(
            id.to_owned(),
            MockFolder {
                id: id.to_owned(),
                name: drive::BACKUP_FOLDER_NAME.to_owned(),
                trashed: false,
                deleted: false,
            },
        );
    }

    fn uploaded_file(&self, id: &str) -> Option<MockFile> {
        self.lock().files.get(id).cloned()
    }
}

impl MockState {
    fn next_created_time(&mut self) -> String {
        self.created_counter += 1;
        let base = DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z")
            .expect("base")
            .with_timezone(&Utc);
        (base + chrono::Duration::seconds(self.created_counter as i64))
            .to_rfc3339_opts(SecondsFormat::Millis, true)
    }

    fn store_file(&mut self, metadata: &Value, bytes: Vec<u8>) -> Value {
        self.next_file += 1;
        let id = format!("drive-file-{}", self.next_file);
        let name = metadata
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("backup.ppbak")
            .to_owned();
        let parent = metadata
            .get("parents")
            .and_then(Value::as_array)
            .and_then(|parents| parents.first())
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let app_properties = metadata_properties(metadata);
        let created_time = self.next_created_time();
        let size = bytes.len() as u64;
        self.files.insert(
            id.clone(),
            MockFile {
                id: id.clone(),
                name: name.clone(),
                parent,
                size,
                created_time: created_time.clone(),
                app_properties,
                bytes,
            },
        );
        json!({
            "id": id,
            "name": name,
            "size": size.to_string(),
            "createdTime": created_time,
        })
    }
}

fn metadata_properties(metadata: &Value) -> HashMap<String, String> {
    metadata
        .get("appProperties")
        .and_then(Value::as_object)
        .map(|object| {
            object
                .iter()
                .filter_map(|(key, value)| {
                    value.as_str().map(|text| (key.clone(), text.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn parse_multipart_body(body: &[u8], boundary: &str) -> Result<(Value, Vec<u8>), String> {
    let h1 = find_bytes(body, b"\r\n\r\n").ok_or("no first header end")?;
    let metadata_start = h1 + 4;
    let separator = format!("\r\n--{boundary}\r\n");
    let metadata_end = metadata_start
        + find_bytes(&body[metadata_start..], separator.as_bytes()).ok_or("no second boundary")?;
    let metadata: Value =
        serde_json::from_slice(&body[metadata_start..metadata_end]).map_err(|e| e.to_string())?;
    let headers_end = metadata_end
        + find_bytes(&body[metadata_end..], b"\r\n\r\n").ok_or("no second header end")?
        + 4;
    let end_marker = format!("\r\n--{boundary}--");
    let payload_end = headers_end
        + find_bytes(&body[headers_end..], end_marker.as_bytes()).ok_or("no end boundary")?;
    Ok((metadata, body[headers_end..payload_end].to_vec()))
}

async fn spawn_mock_google() -> MockHandle {
    let state = Arc::new(Mutex::new(MockState::default()));
    let app = Router::new()
        .route("/oauth", get(|| async { StatusCode::OK }))
        .route("/token", post(mock_token))
        .route("/userinfo", get(mock_userinfo))
        .route(
            "/drive/v3/files",
            get(mock_files_list).post(mock_folder_create),
        )
        .route(
            "/drive/v3/files/{id}",
            get(mock_folder_get).delete(mock_file_delete),
        )
        .route("/upload/drive/v3/files", post(mock_upload))
        .route("/upload-session/{id}", put(mock_upload_chunk))
        .with_state(Arc::clone(&state));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    MockHandle { addr, state }
}

fn json_response(status: StatusCode, value: Value) -> Response {
    (status, Json(value)).into_response()
}

async fn mock_token(State(state): State<Arc<Mutex<MockState>>>, body: Bytes) -> Response {
    let form: HashMap<String, String> = url::form_urlencoded::parse(&body).into_owned().collect();
    let mut guard = state.lock().expect("mock");
    guard.token_calls.push(form.clone());
    if let Some(error) = guard.token_error.clone() {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": error}));
    }
    if let Some(status) = guard.token_fail_status {
        return json_response(
            StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST),
            json!({"error": "temporary"}),
        );
    }
    let call_index = guard.token_calls.len();
    let mut response = json!({
        "access_token": format!("access-token-{call_index}"),
        "expires_in": 3600,
        "token_type": "Bearer",
    });
    if form.get("grant_type").map(String::as_str) == Some("authorization_code") {
        response["refresh_token"] = json!("refresh-secret");
    }
    json_response(StatusCode::OK, response)
}

async fn mock_userinfo(State(state): State<Arc<Mutex<MockState>>>) -> Response {
    state.lock().expect("mock").userinfo_calls += 1;
    json_response(
        StatusCode::OK,
        json!({"email": "alice@example.com", "verified_email": true}),
    )
}

async fn mock_folder_create(
    State(state): State<Arc<Mutex<MockState>>>,
    Json(payload): Json<Value>,
) -> Response {
    let mut guard = state.lock().expect("mock");
    guard.next_folder += 1;
    let id = format!("folder-{}", guard.next_folder);
    let name = payload
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or(drive::BACKUP_FOLDER_NAME)
        .to_owned();
    guard.folder_creates += 1;
    guard.folders.insert(
        id.clone(),
        MockFolder {
            id: id.clone(),
            name: name.clone(),
            trashed: false,
            deleted: false,
        },
    );
    json_response(StatusCode::OK, json!({"id": id, "name": name}))
}

async fn mock_folder_get(
    State(state): State<Arc<Mutex<MockState>>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let mut guard = state.lock().expect("mock");
    guard.folder_gets += 1;
    match guard.folders.get(&id) {
        Some(folder) if !folder.deleted => json_response(
            StatusCode::OK,
            json!({"id": folder.id, "trashed": folder.trashed}),
        ),
        _ => json_response(
            StatusCode::NOT_FOUND,
            json!({"error": {"code": 404, "message": "not found"}}),
        ),
    }
}

async fn mock_files_list(
    State(state): State<Arc<Mutex<MockState>>>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    let mut guard = state.lock().expect("mock");
    guard.list_calls += 1;
    if guard.fail_next_list_401 {
        guard.fail_next_list_401 = false;
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({"error": {"message": "expired token"}}),
        );
    }
    if let Some(status) = guard.fail_next_list_statuses.pop_front() {
        let mut response = json_response(
            StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            json!({"error": {"message": "transient"}}),
        );
        response
            .headers_mut()
            .insert(RETRY_AFTER, HeaderValue::from_static("0"));
        return response;
    }
    let q = query.get("q").map(String::as_str).unwrap_or_default();
    if q.contains("mimeType='application/vnd.google-apps.folder'") {
        guard.folder_lists += 1;
        let files: Vec<Value> = guard
            .folders
            .values()
            .filter(|folder| {
                folder.name == drive::BACKUP_FOLDER_NAME && !folder.deleted && !folder.trashed
            })
            .map(|folder| json!({"id": folder.id, "name": folder.name}))
            .collect();
        return json_response(StatusCode::OK, json!({"files": files}));
    }
    if q.contains("vault-backup") {
        let folder_id = q.split('\'').nth(1).unwrap_or_default();
        let tamper_sha = std::mem::take(&mut guard.tamper_list_metadata_sha);
        let tamper_size = std::mem::take(&mut guard.tamper_list_metadata_size);
        let mut files: Vec<&MockFile> = guard
            .files
            .values()
            .filter(|file| {
                file.parent == folder_id
                    && file.app_properties.get("ppipac_kind").map(String::as_str)
                        == Some("vault-backup")
            })
            .collect();
        files.sort_by(|left, right| right.created_time.cmp(&left.created_time));
        let listed: Vec<Value> = files
            .into_iter()
            .map(|file| {
                let mut app_properties = file.app_properties.clone();
                if tamper_sha {
                    app_properties.insert("sha256".to_owned(), "0".repeat(64));
                }
                let size = if tamper_size {
                    file.size.saturating_add(1)
                } else {
                    file.size
                };
                json!({
                    "id": file.id,
                    "name": file.name,
                    "size": size.to_string(),
                    "createdTime": file.created_time,
                    "appProperties": app_properties,
                })
            })
            .collect();
        return json_response(StatusCode::OK, json!({"files": listed}));
    }
    json_response(StatusCode::OK, json!({"files": []}))
}

async fn mock_file_delete(
    State(state): State<Arc<Mutex<MockState>>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    let mut guard = state.lock().expect("mock");
    guard.deletes.push(id.clone());
    guard.files.remove(&id);
    StatusCode::NO_CONTENT.into_response()
}

async fn mock_upload(
    State(state): State<Arc<Mutex<MockState>>>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let mut guard = state.lock().expect("mock");
    guard.upload_attempts += 1;
    if guard.fail_next_upload_401 {
        guard.fail_next_upload_401 = false;
        return json_response(
            StatusCode::UNAUTHORIZED,
            json!({"error": {"message": "expired token"}}),
        );
    }
    if let Some(status) = guard.fail_next_upload_statuses.pop_front() {
        let mut response = json_response(
            StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            json!({"error": {"message": "transient"}}),
        );
        response
            .headers_mut()
            .insert(RETRY_AFTER, HeaderValue::from_static("0"));
        return response;
    }
    let upload_type = query
        .get("uploadType")
        .map(String::as_str)
        .unwrap_or_default();
    if upload_type == "multipart" {
        let content_type = headers
            .get(CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or_default();
        let boundary = content_type
            .split("boundary=")
            .nth(1)
            .unwrap_or_default()
            .trim();
        let Ok((metadata, bytes)) = parse_multipart_body(&body, boundary) else {
            return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad multipart"}));
        };
        guard.uploads_multipart += 1;
        let response = guard.store_file(&metadata, bytes);
        return json_response(StatusCode::OK, response);
    }
    if upload_type == "resumable" {
        guard.uploads_resumable += 1;
        let Ok(metadata) = serde_json::from_slice::<Value>(&body) else {
            return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad metadata"}));
        };
        let total = headers
            .get("x-upload-content-length")
            .and_then(|value| value.to_str().ok())
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0);
        guard.next_session += 1;
        let session_id = format!("session-{}", guard.next_session);
        guard.sessions.insert(
            session_id.clone(),
            UploadSession {
                metadata,
                bytes: Vec::new(),
                total,
            },
        );
        let mut response = StatusCode::OK.into_response();
        let location = format!("/upload-session/{session_id}");
        response.headers_mut().insert(
            LOCATION,
            HeaderValue::from_str(&location).expect("location"),
        );
        return response;
    }
    json_response(
        StatusCode::BAD_REQUEST,
        json!({"error": "unknown upload type"}),
    )
}

async fn mock_upload_chunk(
    State(state): State<Arc<Mutex<MockState>>>,
    AxumPath(id): AxumPath<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let mut guard = state.lock().expect("mock");
    let Some(mut session) = guard.sessions.remove(&id) else {
        return json_response(StatusCode::NOT_FOUND, json!({"error": "no session"}));
    };
    let range = headers
        .get("content-range")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let Some(rest) = range.strip_prefix("bytes ") else {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad range"}));
    };
    let Some((span, _total)) = rest.split_once('/') else {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad range"}));
    };
    let Some((start, end)) = span.split_once('-') else {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad range"}));
    };
    let (Ok(start), Ok(end)) = (start.parse::<usize>(), end.parse::<usize>()) else {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": "bad range"}));
    };
    if start != session.bytes.len() {
        return json_response(StatusCode::BAD_REQUEST, json!({"error": "offset mismatch"}));
    }
    session.bytes.extend_from_slice(&body);
    guard.chunk_ranges.push(range);
    let total = session.total.max(session.bytes.len() as u64);
    if (end as u64) + 1 < total {
        guard.sessions.insert(id, session);
        let mut response = StatusCode::PERMANENT_REDIRECT.into_response();
        response.headers_mut().insert(
            HeaderName::from_static("range"),
            HeaderValue::from_str(&format!("bytes=0-{end}")).expect("range"),
        );
        return response;
    }
    let metadata = session.metadata;
    let bytes = session.bytes;
    let response = guard.store_file(&metadata, bytes);
    json_response(StatusCode::OK, response)
}

fn configure_google(config: &mut Config, mock: &MockHandle) {
    let addr = mock.addr;
    config.google_client_id = "test-client-id".to_owned();
    config.google_client_secret = "test-client-secret".to_owned();
    config.backup_token_key = Some(UserKey::new([42_u8; crypto::KEY_LEN]));
    config.google_redirect_uri = "http://127.0.0.1:0/api/v1/backup/drive/callback".to_owned();
    config.google_oauth_url = format!("http://{addr}/oauth");
    config.google_token_url = format!("http://{addr}/token");
    config.google_userinfo_url = format!("http://{addr}/userinfo");
    config.google_drive_api_url = format!("http://{addr}/drive/v3");
    config.google_drive_upload_url = format!("http://{addr}/upload/drive/v3");
    config.backup_retry_base_ms = 1;
}

async fn google_server(mock: &MockHandle) -> TestServer {
    let mock = mock.clone();
    TestServer::with_config(move |config| configure_google(config, &mock)).await
}

async fn drive_connect(
    server: &TestServer,
    token: &str,
    return_to: Option<&str>,
) -> (String, String) {
    let body = match return_to {
        Some(value) => json!({"return_to": value}),
        None => json!({}),
    };
    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/drive/connect",
            &body,
            Some(token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let auth_url = body["auth_url"].as_str().expect("auth_url").to_owned();
    let parsed = url::Url::parse(&auth_url).expect("url");
    let oauth_state = parsed
        .query_pairs()
        .find(|(key, _)| key == "state")
        .expect("state")
        .1
        .into_owned();
    let callback_uri = format!("/api/v1/backup/drive/callback?code=test-code&state={oauth_state}");
    let (status, headers, _) = server
        .raw(
            Request::builder()
                .method(Method::GET)
                .uri(callback_uri)
                .body(Body::empty())
                .expect("callback"),
        )
        .await;
    assert_eq!(status, StatusCode::FOUND);
    let location = headers
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .expect("location")
        .to_owned();
    (auth_url, location)
}

async fn seed_user_files(server: &TestServer, user: &User) {
    let paths = UserPaths::new(server.data_dir(), &user.username).expect("paths");
    paths.ensure().expect("ensure paths");
    let options = SqliteConnectOptions::new()
        .filename(paths.messages_db())
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("messages db");
    sqlx::query("CREATE TABLE backup_probe (value TEXT)")
        .execute(&pool)
        .await
        .expect("probe table");
    sqlx::query("INSERT INTO backup_probe (value) VALUES (?)")
        .bind("vault-secret-marker")
        .execute(&pool)
        .await
        .expect("probe row");
    pool.close().await;

    atomic_write_private(&paths.whatsapp_creds(), b"wa-creds-secret").expect("wa creds");
    let account = Uuid::new_v4();
    paths.ensure_account_dir(&account).expect("account dir");
    atomic_write_private(
        &paths.account_credentials(&account),
        b"account-creds-secret",
    )
    .expect("account creds");

    std::fs::create_dir_all(paths.avatar_dir()).expect("avatar dir");
    std::fs::write(
        paths.avatar_dir().join("avatar-secret.jpg"),
        b"avatar-secret",
    )
    .expect("avatar");
    let media_id = Uuid::new_v4().to_string();
    std::fs::write(paths.media_dir().join(&media_id), b"media-secret-bytes").expect("media");
    // Thumbnail caches and backup-looking files must never enter an archive.
    std::fs::write(
        paths.media_dir().join(format!("{media_id}.thumb")),
        b"thumb-secret",
    )
    .expect("thumb");
    std::fs::write(paths.media_dir().join("legacy.bak-123"), b"bak-secret").expect("bak");
}

fn assert_temp_clean(server: &TestServer) {
    let tmp = server.data_dir().join("backup-tmp");
    if tmp.exists() {
        let entries: Vec<_> = std::fs::read_dir(&tmp)
            .expect("read tmp")
            .collect::<Result<_, _>>()
            .expect("entries");
        assert!(
            entries.is_empty(),
            "backup temp files left behind: {entries:?}"
        );
    }
}

/* ------------------------------------------------------------------------- */
/* Archive tests                                                             */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn archive_roundtrip_contains_vault_db_creds_and_excludes_media_avatars() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("archiveuser").await;
    seed_user_files(&server, &user).await;
    let paths = UserPaths::new(server.data_dir(), &user.username).expect("paths");

    // No media, no avatars, no cache files.
    let archive = archive::build_archive_file(&server.state.config, &user, &key)
        .await
        .expect("build archive");
    assert!(archive.size > 0);
    assert_eq!(archive.sha256.len(), 64);
    let encrypted_bytes = std::fs::read(&archive.path).expect("archive bytes");
    assert_eq!(
        &encrypted_bytes[..archive::ARCHIVE_MAGIC.len()],
        archive::ARCHIVE_MAGIC
    );
    assert!(!String::from_utf8_lossy(&encrypted_bytes).contains("vault-secret-marker"));
    let restored =
        archive::decrypt_archive_bytes(&encrypted_bytes, &key, &user.username).expect("decrypt");
    assert_eq!(restored.header.username, "archiveuser");
    assert_eq!(restored.header.cipher, archive::CIPHER_NAME);
    assert_eq!(restored.header.version, archive::ARCHIVE_VERSION);
    assert_eq!(restored.header.chunk_size, archive::DEFAULT_CHUNK_SIZE);
    assert!(restored.header.kdf.is_some());
    assert!(!restored.header.includes_media);
    assert_eq!(
        restored.header.wrapped_dek_b64,
        crypto::b64_encode(&[9_u8; 72])
    );
    let vault_json = restored.entries.get("vault.json").expect("vault.json");
    let vault_value: Value = serde_json::from_slice(vault_json).expect("vault json");
    assert_eq!(vault_value["mode"], "encrypted");
    assert!(vault_value.get("verifier_b64").is_none());
    let reconstructed = restored
        .reconstruct_vault(&key, &user.username)
        .expect("reconstruct");
    let original_vault: Value =
        serde_json::from_slice(&std::fs::read(paths.vault()).expect("original vault"))
            .expect("vault parse");
    assert_eq!(
        reconstructed["verifier_b64"],
        original_vault["verifier_b64"]
    );
    assert_eq!(
        reconstructed["wrapped_dek_b64"],
        original_vault["wrapped_dek_b64"]
    );

    let db_bytes = restored.entries.get("messages.db").expect("messages.db");
    assert!(db_bytes.starts_with(b"SQLite format 3\0"));
    assert!(db_bytes
        .windows(b"vault-secret-marker".len())
        .any(|window| window == b"vault-secret-marker"));
    assert_eq!(
        restored
            .entries
            .get("whatsapp/creds.enc")
            .map(Vec::as_slice),
        Some(&b"wa-creds-secret"[..])
    );
    assert!(restored
        .entries
        .keys()
        .any(|name| name.starts_with("accounts/") && name.ends_with("/credentials.enc")));
    assert!(!restored
        .entries
        .keys()
        .any(|name| name.starts_with("media/")));
    assert!(!restored
        .entries
        .keys()
        .any(|name| name.starts_with("avatars/")));
    assert!(!restored.entries.keys().any(|name| name.contains(".bak-")));

    // Wrong username, wrong key, and tampering all fail authentication.
    assert!(matches!(
        archive::decrypt_archive_bytes(&encrypted_bytes, &key, "bob"),
        Err(archive::ArchiveError::WrongUser)
    ));
    assert!(archive::decrypt_archive_bytes(
        &encrypted_bytes,
        &UserKey::new([8; 32]),
        "archiveuser"
    )
    .is_err());
    let mut tampered = encrypted_bytes.clone();
    let last = tampered.len() - 1;
    tampered[last] ^= 0xff;
    assert!(archive::decrypt_archive_bytes(&tampered, &key, &user.username).is_err());

    drop(archive);
    assert_temp_clean(&server);
    let _ = token;
}

/* ------------------------------------------------------------------------- */
/* Plain/unconfigured/auth tests                                             */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn plain_mode_and_unconfigured_endpoints_fail_closed() {
    let server = TestServer::new().await;
    let (plain_token, _) = server.register_plain("plainuser").await;
    for (method, path, body) in [
        (Method::GET, "/api/v1/backup/drive/status", None),
        (
            Method::POST,
            "/api/v1/backup/drive/connect",
            Some(json!({})),
        ),
        (Method::POST, "/api/v1/backup/drive/run", None),
        (Method::POST, "/api/v1/backup/drive/disconnect", None),
        (Method::GET, "/api/v1/backup/drive/backups", None),
        (
            Method::PATCH,
            "/api/v1/backup/drive/settings",
            Some(json!({"auto_enabled": false})),
        ),
    ] {
        let request = match body {
            Some(body) => json_request(method, path, &body, Some(&plain_token)),
            None if method == Method::GET => get_request(path, &plain_token),
            None => post_empty(path, &plain_token),
        };
        let (status, response) = server.json(request).await;
        assert_eq!(status, StatusCode::FORBIDDEN, "{path}: {response}");
        assert_eq!(response["error"]["code"], "plain_mode_unsupported");
    }

    let (token, _user, _key) = server.register_encrypted("unconfigured").await;
    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["configured"], false);
    assert_eq!(body["connected"], false);
    assert_eq!(body["retention_keep"], 10);
    assert_eq!(body["auto_enabled"], true);
    assert_eq!(body["include_media"], false);

    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/drive/connect",
            &json!({}),
            Some(&token),
        ))
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "drive_not_configured");
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "drive_not_configured");
    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "drive_not_configured");
    let (status, body) = server
        .json(get_request(
            "/api/v1/backup/drive/callback?code=x&state=y",
            "unused",
        ))
        .await;
    assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(body["error"]["code"], "drive_not_configured");

    // Every authenticated endpoint requires a bearer token.
    for (method, path) in [
        (Method::GET, "/api/v1/backup/drive/status"),
        (Method::GET, "/api/v1/backup/drive/backups"),
        (Method::POST, "/api/v1/backup/drive/connect"),
    ] {
        let request = match method {
            Method::GET => Request::builder()
                .method(method)
                .uri(path)
                .body(Body::empty())
                .expect("request"),
            _ => Request::builder()
                .method(method)
                .uri(path)
                .header(CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .expect("request"),
        };
        let (status, _) = server.json(request).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}");
    }
}

/* ------------------------------------------------------------------------- */
/* OAuth tests                                                               */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn oauth_connect_callback_state_validation_and_token_encryption() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, _key) = server.register_encrypted("oauthuser").await;

    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/drive/connect",
            &json!({}),
            Some(&token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let auth_url = body["auth_url"].as_str().expect("auth_url");
    let parsed = url::Url::parse(auth_url).expect("url");
    let params: HashMap<String, String> = parsed
        .query_pairs()
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    assert_eq!(
        params.get("client_id").map(String::as_str),
        Some("test-client-id")
    );
    assert_eq!(
        params.get("redirect_uri").map(String::as_str),
        Some("http://127.0.0.1:0/api/v1/backup/drive/callback")
    );
    assert_eq!(
        params.get("response_type").map(String::as_str),
        Some("code")
    );
    assert_eq!(
        params.get("scope").map(String::as_str),
        Some(drive::DRIVE_SCOPE)
    );
    assert_eq!(
        params.get("access_type").map(String::as_str),
        Some("offline")
    );
    assert_eq!(params.get("prompt").map(String::as_str), Some("consent"));
    assert_eq!(
        params.get("include_granted_scopes").map(String::as_str),
        Some("false")
    );
    // Wrong/unknown state and missing state are rejected without calling Google.
    for uri in [
        "/api/v1/backup/drive/callback?code=x&state=unknown".to_owned(),
        "/api/v1/backup/drive/callback?code=x".to_owned(),
        "/api/v1/backup/drive/callback?error=access_denied".to_owned(),
    ] {
        let (status, body) = server
            .json(
                Request::builder()
                    .method(Method::GET)
                    .uri(uri)
                    .body(Body::empty())
                    .expect("request"),
            )
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(body["error"]["code"], "invalid_oauth_state");
    }

    // Open redirect / unsafe return_to values are refused at connect time.
    for bad in [
        "https://evil.example/app/settings",
        "http://127.0.0.1:0/app/settings#fragment",
        "ppipac://settings/evil",
        "//evil.example/app/settings",
    ] {
        let (status, body) = server
            .json(json_request(
                Method::POST,
                "/api/v1/backup/drive/connect",
                &json!({"return_to": bad}),
                Some(&token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{bad}: {body}");
        assert_eq!(body["error"]["code"], "invalid_return_to");
    }

    // Expired state is rejected.
    let expired_raw = "expired-state-token";
    let expired_hash = crypto::sha256(expired_raw.as_bytes());
    server
        .state
        .db
        .create_drive_oauth_state(&expired_hash, user.id, "web", now_ms() - 1, now_ms())
        .await
        .expect("expired state");
    let (status, body) = server
        .json(
            Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/v1/backup/drive/callback?code=x&state={expired_raw}"
                ))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "invalid_oauth_state");

    // `error` from Google redirects safely to the app with a static reason.
    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/drive/connect",
            &json!({}),
            Some(&token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let auth_url = body["auth_url"].as_str().expect("auth_url");
    let denied_state = url::Url::parse(auth_url)
        .expect("url")
        .query_pairs()
        .find(|(key, _)| key == "state")
        .expect("state")
        .1
        .into_owned();
    let (status, headers, _) = server
        .raw(
            Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/v1/backup/drive/callback?error=access_denied&state={denied_state}"
                ))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::FOUND);
    let location = headers
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .expect("location");
    assert_eq!(
        location,
        "http://127.0.0.1:0/app/settings?drive=error&reason=oauth_denied"
    );
    // State is single-use: replaying it fails.
    let (status, body) = server
        .json(
            Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/v1/backup/drive/callback?code=x&state={denied_state}"
                ))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "invalid_oauth_state");

    // Happy path with a deep-link return target.
    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/drive/connect",
            &json!({"return_to": "ppipac://settings"}),
            Some(&token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let auth_url = body["auth_url"].as_str().expect("auth_url");
    let happy_state = url::Url::parse(auth_url)
        .expect("url")
        .query_pairs()
        .find(|(key, _)| key == "state")
        .expect("state")
        .1
        .into_owned();
    let (status, headers, _) = server
        .raw(
            Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/v1/backup/drive/callback?code=test-code&state={happy_state}"
                ))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::FOUND);
    assert_eq!(
        headers.get(LOCATION).and_then(|value| value.to_str().ok()),
        Some("ppipac://settings?drive=connected")
    );
    // Replay after success fails too.
    let (status, body) = server
        .json(
            Request::builder()
                .method(Method::GET)
                .uri(format!(
                    "/api/v1/backup/drive/callback?code=test-code&state={happy_state}"
                ))
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body["error"]["code"], "invalid_oauth_state");

    // Token is encrypted at rest and bound to the user.
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    assert!(account.token_present());
    assert_eq!(account.google_email.as_deref(), Some("alice@example.com"));
    assert!(account.folder_id.is_some());
    assert!(!account
        .refresh_token_enc
        .windows("refresh-secret".len())
        .any(|window| window == b"refresh-secret"));
    assert_eq!(
        drive::decrypt_refresh_token(&server.state.config, user.id, &account.refresh_token_enc)
            .expect("decrypt"),
        "refresh-secret"
    );
    assert!(drive::decrypt_refresh_token(
        &server.state.config,
        Uuid::new_v4(),
        &account.refresh_token_enc
    )
    .is_err());
    // The raw server database does not contain the plaintext refresh token.
    for path in [
        server.state.config.database_path(),
        Path::new(&format!(
            "{}-wal",
            server.state.config.database_path().display()
        ))
        .to_path_buf(),
    ] {
        if let Ok(bytes) = std::fs::read(&path) {
            assert!(!bytes
                .windows("refresh-secret".len())
                .any(|window| window == b"refresh-secret"));
        }
    }

    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["configured"], true);
    assert_eq!(body["connected"], true);
    assert_eq!(body["google_email"], "alice@example.com");
    assert_eq!(body["folder_id"].as_str(), account.folder_id.as_deref());
    assert_eq!(body["dirty"], true);
}

/* ------------------------------------------------------------------------- */
/* Manual run, endpoints, disconnect                                         */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn manual_run_uploads_archive_and_backups_list_and_disconnect() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("runuser").await;
    server.state.unlocks.unlock(user.id, key.clone());
    seed_user_files(&server, &user).await;
    drive_connect(&server, &token, None).await;

    let (folder_id, folder_creates) = {
        let guard = mock.lock();
        let id = guard.folders.keys().next().cloned().expect("folder");
        (id, guard.folder_creates)
    };
    assert_eq!(folder_creates, 1);

    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["connected"], true);
    assert_eq!(body["dirty"], false);
    assert_eq!(body["last_error_code"], Value::Null);
    assert_eq!(body["backup_count"], 1);
    assert!(body["last_backup_size"].as_i64().expect("size") > 0);
    assert_eq!(body["folder_id"], folder_id);

    let uploaded = {
        let guard = mock.lock();
        assert_eq!(guard.uploads_multipart, 1);
        assert_eq!(guard.uploads_resumable, 0);
        guard.files.values().next().cloned().expect("uploaded file")
    };
    assert_eq!(
        uploaded
            .app_properties
            .get("ppipac_kind")
            .map(String::as_str),
        Some("vault-backup")
    );
    // Google learns no username: the opaque owner tag stands for it.
    assert!(!uploaded.app_properties.contains_key("ppipac_user"));
    assert!(uploaded.app_properties.contains_key("ppipac_owner"));
    assert_eq!(
        uploaded.app_properties.get("version").map(String::as_str),
        Some("1")
    );
    assert_eq!(
        uploaded
            .app_properties
            .get("includes_media")
            .map(String::as_str),
        Some("false")
    );
    assert_eq!(uploaded.size, uploaded.bytes.len() as u64);
    let restored = archive::decrypt_archive_bytes(&uploaded.bytes, &key, &user.username)
        .expect("decrypt uploaded archive");
    assert!(restored.entries.contains_key("messages.db"));
    assert!(restored.entries.contains_key("vault.json"));
    assert!(restored.entries.contains_key("whatsapp/creds.enc"));
    assert!(!restored
        .entries
        .keys()
        .any(|name| name.starts_with("media/")));
    assert!(!restored
        .entries
        .keys()
        .any(|name| name.starts_with("avatars/")));

    let (status, list) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let backups = list["backups"].as_array().expect("backups");
    assert_eq!(backups.len(), 1);
    assert_eq!(backups[0]["id"], uploaded.id);
    assert_eq!(backups[0]["name"], uploaded.name);
    assert_eq!(backups[0]["size"].as_i64(), Some(uploaded.size as i64));
    assert_eq!(backups[0]["sha256"], uploaded.app_properties["sha256"]);
    assert!(backups[0]["created_at"].as_str().is_some());
    assert_temp_clean(&server);

    // include_media is the old name of media_enabled; the archive itself
    // never contains media.
    let (status, body) = server
        .json(patch_json(
            "/api/v1/backup/drive/settings",
            &json!({"include_media": true, "auto_enabled": false, "retention_keep": 5}),
            &token,
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["include_media"], true);
    assert_eq!(body["auto_enabled"], false);
    assert_eq!(body["retention_keep"], 5);

    let (status, body) = server
        .json(patch_json(
            "/api/v1/backup/drive/settings",
            &json!({"retention_keep": 0}),
            &token,
        ))
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{body}");

    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["backup_count"], 2);
    let newest = mock
        .lock()
        .files
        .values()
        .filter(|file| file.id != uploaded.id)
        .cloned()
        .next()
        .expect("second upload");
    let restored_media = archive::decrypt_archive_bytes(&newest.bytes, &key, &user.username)
        .expect("decrypt second archive");
    assert!(!restored_media.header.includes_media);
    assert!(!restored_media
        .entries
        .keys()
        .any(|name| name.starts_with("media/")));
    assert!(!restored_media
        .entries
        .keys()
        .any(|name| name.contains(".thumb") || name.contains(".bak-")));
    assert!(!restored_media
        .entries
        .keys()
        .any(|name| name.starts_with("avatars/")));

    // Locked vault rejects manual run with 423.
    server.state.unlocks.lock(user.id);
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::LOCKED, "{body}");
    assert_eq!(body["error"]["code"], "locked");
    server.state.unlocks.unlock(user.id, key.clone());

    // Disconnect clears local metadata/token but leaves Drive files.
    let files_before = mock.lock().files.len();
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/disconnect", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["connected"], false);
    assert_eq!(body["backup_count"], 0);
    assert_eq!(body["folder_id"], Value::Null);
    assert_eq!(mock.lock().files.len(), files_before);
    assert!(server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .is_none());

    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "drive_not_connected");
    let (status, body) = server
        .json(patch_json(
            "/api/v1/backup/drive/settings",
            &json!({"include_media": true}),
            &token,
        ))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "drive_not_connected");
    let (status, list) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert!(list["backups"].as_array().expect("backups").is_empty());
}

/* ------------------------------------------------------------------------- */
/* Auto trigger tests                                                        */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn auto_tick_tracks_changes_debounces_locked_and_resumes() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("autouser").await;
    server.state.unlocks.unlock(user.id, key.clone());
    seed_user_files(&server, &user).await;
    drive_connect(&server, &token, None).await;
    let paths = UserPaths::new(server.data_dir(), &user.username).expect("paths");
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    let dirty = account.dirty_since.expect("connect dirty");
    let base = now_ms().max(dirty);

    // Baseline scan; debounce timer starts from the connect moment.
    tick(&server.state, base).await.expect("tick");
    assert_eq!(mock.lock().uploads_multipart, 0);

    // Lock the vault and change a watched credential file: dirty is persisted
    // but no upload happens while locked.
    server.state.unlocks.lock(user.id);
    atomic_write_private(&paths.whatsapp_creds(), b"creds-change-1").expect("creds");
    tick(&server.state, base + DEBOUNCE_MS + 1_000)
        .await
        .expect("tick locked change");
    assert_eq!(mock.lock().uploads_multipart, 0);
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], true);
    let locked_account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    assert!(locked_account.dirty_since.is_some());

    tick(&server.state, base + DEBOUNCE_MS + 61_000)
        .await
        .expect("tick still locked");
    assert_eq!(mock.lock().uploads_multipart, 0);

    // Unlock: after the debounce window the next ticks upload and clear dirty.
    // The unlock listener reopens messages.db, which may bump the watcher once
    // and restart the debounce; allow a few debounce windows for it to settle.
    server.state.unlocks.unlock(user.id, key.clone());
    let mut unlock_tick = base + DEBOUNCE_MS + 62_000;
    for _ in 0..8 {
        tokio::time::sleep(Duration::from_millis(25)).await;
        tick(&server.state, unlock_tick)
            .await
            .expect("tick unlocked");
        if mock.lock().uploads_multipart == 1 {
            break;
        }
        unlock_tick += DEBOUNCE_MS + 1;
    }
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], false, "{status}");
    assert_eq!(status["backup_count"], 1);
    assert_eq!(mock.lock().uploads_multipart, 1);

    // No self-trigger: a quiet tick after the upload must not re-dirty the user
    // or upload again (the backup job refreshes its watch baseline).
    let quiet_tick = unlock_tick + DEBOUNCE_MS + 5_000;
    tick(&server.state, quiet_tick).await.expect("quiet tick");
    assert_eq!(mock.lock().uploads_multipart, 1);
    let (_, quiet_status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(quiet_status["dirty"], false, "{quiet_status}");

    // Debounce resets on each new change (60 s after the last change).
    let first_change_tick = quiet_tick + 200_000;
    atomic_write_private(&paths.whatsapp_creds(), b"creds-change-2-longer").expect("creds");
    tick(&server.state, first_change_tick)
        .await
        .expect("tick change");
    assert_eq!(mock.lock().uploads_multipart, 1);
    tick(&server.state, first_change_tick + 29_000)
        .await
        .expect("tick before debounce");
    assert_eq!(mock.lock().uploads_multipart, 1);
    atomic_write_private(&paths.whatsapp_creds(), b"creds-change-3-even-longer").expect("creds");
    let second_change_tick = first_change_tick + 30_000;
    tick(&server.state, second_change_tick)
        .await
        .expect("tick reset debounce");
    tick(&server.state, second_change_tick + 59_000)
        .await
        .expect("tick before reset debounce");
    assert_eq!(mock.lock().uploads_multipart, 1);
    tick(&server.state, second_change_tick + 60_000)
        .await
        .expect("tick after debounce");
    assert_eq!(mock.lock().uploads_multipart, 2);
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], false, "{status}");

    // auto_enabled=false records dirty but skips automatic upload.
    let (status, body) = server
        .json(patch_json(
            "/api/v1/backup/drive/settings",
            &json!({"auto_enabled": false}),
            &token,
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let t = second_change_tick + 120_000;
    atomic_write_private(&paths.whatsapp_creds(), b"creds-change-4-final").expect("creds");
    tick(&server.state, t).await.expect("tick disabled");
    tick(&server.state, t + DEBOUNCE_MS + 1_000)
        .await
        .expect("tick disabled later");
    assert_eq!(mock.lock().uploads_multipart, 2);
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], true);
}

#[tokio::test]
async fn auto_tick_max_wait_uploads_despite_recent_changes_and_manual_bypasses_debounce() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("waituser").await;
    server.state.unlocks.unlock(user.id, key.clone());
    drive_connect(&server, &token, None).await;
    let paths = UserPaths::new(server.data_dir(), &user.username).expect("paths");
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    let dirty = account.dirty_since.expect("dirty");
    tick(&server.state, dirty).await.expect("baseline tick");
    assert_eq!(mock.lock().uploads_multipart, 0);

    // A change right before the 5 min max-wait fires still uploads on the
    // max-wait deadline even though the 60 s debounce has not elapsed.
    let change_time = dirty + MAX_WAIT_MS - 5_000;
    atomic_write_private(&paths.whatsapp_creds(), b"max-wait-creds").expect("creds");
    tick(&server.state, change_time).await.expect("change tick");
    tick(&server.state, dirty + MAX_WAIT_MS)
        .await
        .expect("max wait tick");
    assert_eq!(mock.lock().uploads_multipart, 1);
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], false, "{status}");

    // Manual run bypasses the debounce immediately after a change is seen.
    let t = dirty + MAX_WAIT_MS + 100_000;
    atomic_write_private(&paths.whatsapp_creds(), b"manual-bypass-creds").expect("creds");
    tick(&server.state, t).await.expect("detect change");
    assert_eq!(mock.lock().uploads_multipart, 1);
    let (_, status) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status["dirty"], true);
    let (status_code, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status_code, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["dirty"], false);
    assert_eq!(mock.lock().uploads_multipart, 2);
}

/* ------------------------------------------------------------------------- */
/* Google API behavior tests                                                 */
/* ------------------------------------------------------------------------- */

#[tokio::test]
async fn drive_refreshes_on_401_and_reconnect_required_on_invalid_grant() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("tokenuser").await;
    server.state.unlocks.unlock(user.id, key.clone());
    seed_user_files(&server, &user).await;
    drive_connect(&server, &token, None).await;

    // First upload gets 401 -> refresh token grant -> retry succeeds.
    mock.lock().fail_next_upload_401 = true;
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["connected"], true);
    assert_eq!(body["last_error_code"], Value::Null);
    assert_eq!(body["backup_count"], 1);
    {
        let guard = mock.lock();
        assert_eq!(guard.uploads_multipart, 1);
        assert!(guard.upload_attempts >= 2);
        let refresh_calls = guard
            .token_calls
            .iter()
            .filter(|call| call.get("grant_type").map(String::as_str) == Some("refresh_token"))
            .count();
        assert_eq!(refresh_calls, 1, "{:?}", guard.token_calls);
        let refresh = guard
            .token_calls
            .iter()
            .find(|call| call.get("grant_type").map(String::as_str) == Some("refresh_token"))
            .expect("refresh");
        assert_eq!(
            refresh.get("refresh_token").map(String::as_str),
            Some("refresh-secret")
        );
        assert_eq!(
            refresh.get("client_id").map(String::as_str),
            Some("test-client-id")
        );
        assert_eq!(
            refresh.get("client_secret").map(String::as_str),
            Some("test-client-secret")
        );
    }

    // A 401 on Drive listing also refreshes once and retries.
    mock.lock().fail_next_list_401 = true;
    let (status, list) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    assert_eq!(list["backups"].as_array().expect("backups").len(), 1);
    assert_eq!(
        mock.lock()
            .token_calls
            .iter()
            .filter(|call| call.get("grant_type").map(String::as_str) == Some("refresh_token"))
            .count(),
        2
    );

    // invalid_grant clears the stored token and asks for reconnect.
    server.state.backup.clear_token(user.id);
    mock.lock().token_error = Some("invalid_grant".to_owned());
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(body["connected"], false, "{body}");
    assert_eq!(body["last_error_code"], "reconnect_required");
    assert_temp_clean(&server);
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    assert!(!account.token_present());
    assert!(account.refresh_token_enc.is_empty());
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert_eq!(body["error"]["code"], "drive_not_connected");

    // Reconnecting clears reconnect_required and stores a fresh token.
    mock.lock().token_error = None;
    drive_connect(&server, &token, None).await;
    let (_, body) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(body["connected"], true, "{body}");
    assert_eq!(body["last_error_code"], Value::Null);
}

#[tokio::test]
async fn drive_retries_transient_errors_and_honors_retry_after() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, _key) = server.register_encrypted("retryuser").await;
    drive_connect(&server, &token, None).await;
    let folder_id = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account")
        .folder_id
        .expect("folder");
    let (status, list) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let before = mock.lock().list_calls;
    mock.lock().fail_next_list_statuses = VecDeque::from([500, 429]);
    let files = drive::list_backups(&server.state.config, "token", &folder_id)
        .await
        .expect("retry list");
    assert!(files.is_empty());
    assert_eq!(mock.lock().list_calls, before + 3);

    // Persistent server errors surface as a stable code after three attempts.
    mock.lock().fail_next_list_statuses = VecDeque::from([500, 500, 500]);
    let error = drive::list_backups(&server.state.config, "token", &folder_id)
        .await
        .expect_err("persistent failure");
    assert_eq!(error.code(), "drive_unavailable");
}

#[tokio::test]
async fn drive_folder_find_reuse_and_recreate_after_404() {
    let mock = spawn_mock_google().await;
    mock.seed_folder("folder-existing");
    let server = google_server(&mock).await;
    let (token, user, _key) = server.register_encrypted("folderuser").await;
    drive_connect(&server, &token, None).await;
    {
        let guard = mock.lock();
        assert_eq!(guard.folder_creates, 0);
        assert_eq!(guard.folder_lists, 1);
    }
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    assert_eq!(account.folder_id.as_deref(), Some("folder-existing"));

    // Reuse cached folder: GET verify, no new lookup/creation.
    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    {
        let guard = mock.lock();
        assert_eq!(guard.folder_gets, 1);
        assert_eq!(guard.folder_lists, 1);
        assert_eq!(guard.folder_creates, 0);
    }

    // Deleted folder (404 on cached GET) is recreated.
    mock.lock()
        .folders
        .get_mut("folder-existing")
        .expect("folder")
        .trashed = true;
    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    let account = server
        .state
        .db
        .get_drive_account(user.id)
        .await
        .expect("db")
        .expect("account");
    assert_ne!(account.folder_id.as_deref(), Some("folder-existing"));
    assert!(account.folder_id.is_some());
    let guard = mock.lock();
    assert_eq!(guard.folder_creates, 1);
    assert!(guard.folder_gets >= 2);
}

#[tokio::test]
async fn drive_resumable_upload_streams_chunks_and_retries() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let config = server.state.config.clone();
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("large.ppbak");
    let content: Vec<u8> = (0..(6 * 1024 * 1024 + 123))
        .map(|index| (index % 251) as u8)
        .collect();
    std::fs::write(&path, &content).expect("large file");
    let size = content.len() as u64;
    let folder_id = drive::ensure_folder(&config, "token", None)
        .await
        .expect("folder");

    // Two transient failures during resumable init are retried.
    mock.lock().fail_next_upload_statuses = VecDeque::from([500, 429]);
    let uploaded = drive::upload_archive(
        &config,
        "token",
        &folder_id,
        &path,
        size,
        drive::UploadMetadata {
            name: "large.ppbak",
            username: "alice",
            includes_media: true,
            sha256: "abc123",
        },
    )
    .await
    .expect("resumable upload");
    assert_eq!(uploaded.name, "large.ppbak");
    let guard = mock.lock();
    assert_eq!(guard.uploads_resumable, 1);
    assert_eq!(guard.uploads_multipart, 0);
    assert_eq!(guard.upload_attempts, 3);
    let expected_chunks = size.div_ceil(drive::RESUMABLE_CHUNK_BYTES as u64) as usize;
    assert_eq!(guard.chunk_ranges.len(), expected_chunks);
    for (index, range) in guard.chunk_ranges.iter().enumerate() {
        let span = range
            .strip_prefix("bytes ")
            .expect("range")
            .split('/')
            .next()
            .expect("span");
        let (start, end) = span.split_once('-').expect("dash");
        let start: u64 = start.parse().expect("start");
        let end: u64 = end.parse().expect("end");
        assert_eq!(start, index as u64 * drive::RESUMABLE_CHUNK_BYTES as u64);
        assert!(end - start + 1 <= drive::RESUMABLE_CHUNK_BYTES as u64);
    }
    let stored = guard.files.get(&uploaded.id).expect("stored file");
    assert_eq!(stored.bytes, content);
    assert_eq!(
        stored.app_properties.get("ppipac_kind").map(String::as_str),
        Some("vault-backup")
    );
    assert_eq!(
        stored.app_properties.get("ppipac_user").map(String::as_str),
        Some("alice")
    );
    assert_eq!(
        stored
            .app_properties
            .get("includes_media")
            .map(String::as_str),
        Some("true")
    );
    assert_eq!(
        stored.app_properties.get("sha256").map(String::as_str),
        Some("abc123")
    );
}

#[tokio::test]
async fn retention_keeps_newest_and_deletes_oldest() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("retentionuser").await;
    server.state.unlocks.unlock(user.id, key.clone());
    seed_user_files(&server, &user).await;
    drive_connect(&server, &token, None).await;
    let (status, body) = server
        .json(patch_json(
            "/api/v1/backup/drive/settings",
            &json!({"retention_keep": 2}),
            &token,
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");

    let mut uploaded_ids = Vec::new();
    for _ in 0..3 {
        let (status, body) = server
            .json(post_empty("/api/v1/backup/drive/run", &token))
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{body}");
        let newest = mock
            .lock()
            .files
            .values()
            .filter(|file| !uploaded_ids.contains(&file.id))
            .max_by_key(|file| file.created_time.clone())
            .cloned()
            .expect("uploaded");
        uploaded_ids.push(newest.id);
    }
    let guard = mock.lock();
    assert_eq!(guard.deletes, vec![uploaded_ids[0].clone()]);
    assert_eq!(guard.files.len(), 2);
    assert!(guard.files.contains_key(&uploaded_ids[1]));
    assert!(guard.files.contains_key(&uploaded_ids[2]));
    drop(guard);

    let (status, body) = server
        .json(get_request("/api/v1/backup/drive/status", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["backup_count"], 2);
    assert_eq!(body["retention_keep"], 2);
    let (status, list) = server
        .json(get_request("/api/v1/backup/drive/backups", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{list}");
    let backups = list["backups"].as_array().expect("backups");
    assert_eq!(backups.len(), 2);
    assert_eq!(backups[0]["id"], uploaded_ids[2]);
    assert_eq!(backups[1]["id"], uploaded_ids[1]);
}

/* ------------------------------------------------------------------------- */
/* Legacy server-hosted backups                                              */
/* ------------------------------------------------------------------------- */

fn legacy_root(server: &TestServer, user: &User) -> std::path::PathBuf {
    let paths = UserPaths::new(server.data_dir(), &user.username).expect("paths");
    paths.ensure().expect("ensure paths");
    paths.root().to_owned()
}

fn seed_legacy_snapshots(server: &TestServer, user: &User, files: &[(&str, &[u8])]) {
    let root = legacy_root(server, user);
    for (name, bytes) in files {
        std::fs::write(root.join(name), bytes).expect("seed legacy snapshot");
    }
}

fn remaining_legacy_snapshots(server: &TestServer, user: &User) -> Vec<String> {
    let root = legacy_root(server, user);
    let mut names: Vec<String> = std::fs::read_dir(root)
        .expect("read user dir")
        .flatten()
        .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
        .filter(|name| {
            name.strip_prefix("messages.db.bak-").is_some_and(|suffix| {
                !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit())
            })
        })
        .collect();
    names.sort();
    names
}

async fn wait_for(mut condition: impl FnMut() -> bool) {
    for _ in 0..200 {
        if condition() {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }
    assert!(condition(), "condition was not met in time");
}

#[tokio::test]
async fn legacy_backups_status_only_lists_own_exact_snapshots_with_sizes() {
    let server = TestServer::new().await;
    let (alice_token, alice, _) = server.register_encrypted("alice").await;
    let (bob_token, bob, _) = server.register_encrypted("bob").await;
    seed_legacy_snapshots(
        &server,
        &alice,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-1700000000000", b"hello"),
            ("messages.db.bak-x", b"no"),
            ("messages.db.bak-1.tmp", b"no"),
            ("other.db", b"no"),
        ],
    );
    let root = legacy_root(&server, &alice);
    std::fs::create_dir(root.join("messages.db.bak-2")).expect("directory with matching name");
    seed_legacy_snapshots(&server, &bob, &[("messages.db.bak-99", b"bob-data")]);

    let (status, body) = server
        .json(get_request("/api/v1/backup/server/status", &alice_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["pending"], true);
    assert_eq!(body["total_bytes"], 8);
    assert_eq!(body["drive_configured"], false);
    assert_eq!(body["drive_connected"], false);
    assert_eq!(body["can_move"], false);
    assert_eq!(body["plain_mode"], false);
    assert_eq!(body["vault_locked"], true);
    let files = body["files"].as_array().expect("files");
    assert_eq!(files.len(), 2, "{body}");
    assert_eq!(files[0]["name"], "messages.db.bak-1");
    assert_eq!(files[0]["size_bytes"], 3);
    assert!(
        DateTime::parse_from_rfc3339(files[0]["modified_at"].as_str().expect("modified_at"))
            .is_ok()
    );
    assert_eq!(files[1]["name"], "messages.db.bak-1700000000000");
    assert_eq!(files[1]["size_bytes"], 5);

    // Another user's snapshots never leak into this user's listing.
    let (status, bob_body) = server
        .json(get_request("/api/v1/backup/server/status", &bob_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{bob_body}");
    assert_eq!(bob_body["pending"], true);
    assert_eq!(bob_body["total_bytes"], 8);
    assert_eq!(bob_body["files"].as_array().expect("files").len(), 1);
    assert_eq!(bob_body["files"][0]["name"], "messages.db.bak-99");

    // Plain mode reports the reason but still lets the user manage/delete.
    let (plain_token, plain) = server.register_plain("plainuser").await;
    seed_legacy_snapshots(&server, &plain, &[("messages.db.bak-5", b"plain")]);
    let (status, plain_body) = server
        .json(get_request("/api/v1/backup/server/status", &plain_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{plain_body}");
    assert_eq!(plain_body["pending"], true);
    assert_eq!(plain_body["plain_mode"], true);
    assert_eq!(plain_body["vault_locked"], false);
    assert_eq!(plain_body["can_move"], false);

    // All three legacy management endpoints require authentication.
    for (method, path) in [
        (Method::GET, "/api/v1/backup/server/status"),
        (Method::POST, "/api/v1/backup/server/move"),
        (Method::POST, "/api/v1/backup/server/delete"),
    ] {
        let request = Request::builder()
            .method(method)
            .uri(path)
            .header(CONTENT_TYPE, "application/json")
            .body(Body::from("{\"confirm\":true}"))
            .expect("request");
        let (status, body) = server.json(request).await;
        assert_eq!(status, StatusCode::UNAUTHORIZED, "{path}: {body}");
    }
}

#[tokio::test]
async fn legacy_backup_delete_requires_confirm_is_owned_and_idempotent() {
    let server = TestServer::new().await;
    let (alice_token, alice, _) = server.register_encrypted("alice").await;
    let (_bob_token, bob, _) = server.register_encrypted("bob").await;
    seed_legacy_snapshots(
        &server,
        &alice,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-2", b"hello"),
            ("messages.db.bak-x", b"keep"),
        ],
    );
    seed_legacy_snapshots(&server, &bob, &[("messages.db.bak-1", b"bob")]);

    for body in [json!({}), json!({"confirm": false})] {
        let (status, response) = server
            .json(json_request(
                Method::POST,
                "/api/v1/backup/server/delete",
                &body,
                Some(&alice_token),
            ))
            .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{response}");
        assert_eq!(response["error"]["code"], "confirm_required");
        assert_eq!(remaining_legacy_snapshots(&server, &alice).len(), 2);
    }
    let (status, response) = server
        .json(
            Request::builder()
                .method(Method::POST)
                .uri("/api/v1/backup/server/delete")
                .header(
                    axum::http::header::AUTHORIZATION,
                    format!("Bearer {alice_token}"),
                )
                .body(Body::empty())
                .expect("request"),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{response}");
    assert_eq!(response["error"]["code"], "confirm_required");

    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/server/delete",
            &json!({"confirm": true}),
            Some(&alice_token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["deleted_files"], 2);
    assert_eq!(body["bytes"], 8);
    assert!(remaining_legacy_snapshots(&server, &alice).is_empty());
    assert!(legacy_root(&server, &alice)
        .join("messages.db.bak-x")
        .exists());
    assert_eq!(
        remaining_legacy_snapshots(&server, &bob),
        vec!["messages.db.bak-1".to_owned()]
    );

    // Idempotent: deleting nothing succeeds with zero counts.
    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/server/delete",
            &json!({"confirm": true}),
            Some(&alice_token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["deleted_files"], 0);
    assert_eq!(body["bytes"], 0);
}

#[tokio::test]
async fn legacy_move_refusal_states() {
    // Plain mode is refused with 409 even on an unconfigured server.
    let plain_server = TestServer::new().await;
    let (plain_token, plain) = plain_server.register_plain("plainuser").await;
    seed_legacy_snapshots(&plain_server, &plain, &[("messages.db.bak-1", b"plain")]);
    let (status, body) = plain_server
        .json(post_empty("/api/v1/backup/server/move", &plain_token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "plain_mode_unsupported");

    // Drive not configured.
    let unconfigured = TestServer::new().await;
    let (token, user, key) = unconfigured.register_encrypted("unconfigured").await;
    seed_legacy_snapshots(&unconfigured, &user, &[("messages.db.bak-1", b"x")]);
    unconfigured.state.unlocks.unlock(user.id, key);
    let (status, body) = unconfigured
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "drive_not_configured");

    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;

    // Locked vault (Drive is already connected while locked).
    let (locked_token, locked_user, _locked_key) = server.register_encrypted("lockeduser").await;
    seed_legacy_snapshots(&server, &locked_user, &[("messages.db.bak-1", b"x")]);
    drive_connect(&server, &locked_token, None).await;
    let (status, body) = server
        .json(get_request("/api/v1/backup/server/status", &locked_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["drive_configured"], true);
    assert_eq!(body["drive_connected"], true);
    assert_eq!(body["vault_locked"], true);
    assert_eq!(body["can_move"], false);
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &locked_token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "vault_locked");

    // Drive connected, vault unlocked, but no pending snapshot.
    let (empty_token, empty_user, empty_key) = server.register_encrypted("emptyuser").await;
    server
        .state
        .unlocks
        .unlock(empty_user.id, empty_key.clone());
    drive_connect(&server, &empty_token, None).await;
    let (status, body) = server
        .json(get_request("/api/v1/backup/server/status", &empty_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["pending"], false);
    assert_eq!(body["can_move"], true);
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &empty_token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "no_pending_backup");

    // Drive not connected.
    let (disconnected_token, disconnected_user, disconnected_key) =
        server.register_encrypted("notlinked").await;
    seed_legacy_snapshots(&server, &disconnected_user, &[("messages.db.bak-1", b"x")]);
    server
        .state
        .unlocks
        .unlock(disconnected_user.id, disconnected_key);
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    let (status, body) = server
        .json(post_empty(
            "/api/v1/backup/server/move",
            &disconnected_token,
        ))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "drive_not_connected");
}

#[tokio::test]
async fn legacy_move_uploads_verifies_and_only_then_deletes() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("moveuser").await;
    seed_legacy_snapshots(
        &server,
        &user,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-2", b"hello"),
            ("messages.db.bak-x", b"keep"),
        ],
    );
    server.state.unlocks.unlock(user.id, key);
    // Unlock happened while Drive was not linked, so nothing moved yet.
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    drive_connect(&server, &token, None).await;

    let (status, body) = server
        .json(get_request("/api/v1/backup/server/status", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["pending"], true);
    assert_eq!(body["total_bytes"], 8);
    assert_eq!(body["drive_configured"], true);
    assert_eq!(body["drive_connected"], true);
    assert_eq!(body["vault_locked"], false);
    assert_eq!(body["plain_mode"], false);
    assert_eq!(body["can_move"], true);

    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["moved_files"], 2);
    assert_eq!(body["bytes"], 8);
    let backup_id = body["drive_backup_id"].as_str().expect("drive_backup_id");
    assert!(remaining_legacy_snapshots(&server, &user).is_empty());
    assert!(legacy_root(&server, &user)
        .join("messages.db.bak-x")
        .exists());

    let guard = mock.lock();
    assert_eq!(guard.uploads_multipart, 1);
    assert_eq!(guard.files.len(), 1);
    assert!(
        guard.list_calls >= 1,
        "fresh Drive metadata was not verified"
    );
    let uploaded = guard.files.values().next().expect("uploaded");
    assert_eq!(uploaded.id, backup_id);
    assert_eq!(
        uploaded
            .app_properties
            .get("ppipac_kind")
            .map(String::as_str),
        Some("vault-backup")
    );
    let sha = uploaded
        .app_properties
        .get("sha256")
        .expect("sha256 metadata")
        .clone();
    let size = uploaded.size;
    drop(guard);

    let records = server
        .state
        .db
        .list_drive_backup_records(user.id)
        .await
        .expect("records");
    assert_eq!(records.len(), 1);
    assert_eq!(records[0].drive_file_id, backup_id);
    assert_eq!(records[0].sha256, sha);
    assert_eq!(records[0].size, size as i64);

    // A second move after the set is gone is refused as no_pending_backup.
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "no_pending_backup");
}

#[tokio::test]
async fn legacy_move_is_single_flight() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("singleuser").await;
    seed_legacy_snapshots(
        &server,
        &user,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-2", b"hello"),
        ],
    );
    server.state.unlocks.unlock(user.id, key);
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    drive_connect(&server, &token, None).await;

    let first = server.json(post_empty("/api/v1/backup/server/move", &token));
    let second = server.json(post_empty("/api/v1/backup/server/move", &token));
    let (first, second) = tokio::join!(first, second);
    let mut statuses = vec![first.0, second.0];
    statuses.sort_by_key(|status| status.as_u16());
    assert_eq!(
        statuses,
        vec![StatusCode::OK, StatusCode::CONFLICT],
        "{first:?} {second:?}"
    );
    let loser = if first.0 == StatusCode::CONFLICT {
        &first.1
    } else {
        &second.1
    };
    assert_eq!(loser["error"]["code"], "no_pending_backup");
    assert_eq!(mock.lock().uploads_multipart, 1);
    assert!(remaining_legacy_snapshots(&server, &user).is_empty());
    assert_eq!(
        server
            .state
            .db
            .list_drive_backup_records(user.id)
            .await
            .expect("records")
            .len(),
        1
    );
}

#[tokio::test]
async fn legacy_move_failed_upload_or_verify_keeps_files_until_verified() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("failureuser").await;
    seed_legacy_snapshots(
        &server,
        &user,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-2", b"hello"),
        ],
    );
    server.state.unlocks.unlock(user.id, key);
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    drive_connect(&server, &token, None).await;

    // Upload failure.
    mock.lock().fail_next_upload_statuses = VecDeque::from([500, 500, 500]);
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
    assert_eq!(body["error"]["code"], "upload_failed");
    assert_eq!(remaining_legacy_snapshots(&server, &user).len(), 2);
    assert!(mock.lock().files.is_empty());
    assert!(server
        .state
        .db
        .list_drive_backup_records(user.id)
        .await
        .expect("records")
        .is_empty());

    // Fresh upload succeeds, but the Drive metadata SHA-256 does not match.
    mock.lock().tamper_list_metadata_sha = true;
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
    assert_eq!(body["error"]["code"], "verify_failed");
    assert_eq!(remaining_legacy_snapshots(&server, &user).len(), 2);
    assert_eq!(mock.lock().files.len(), 1);

    // Fresh upload succeeds, but the Drive metadata size does not match.
    mock.lock().tamper_list_metadata_size = true;
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY, "{body}");
    assert_eq!(body["error"]["code"], "verify_failed");
    assert_eq!(remaining_legacy_snapshots(&server, &user).len(), 2);
    assert_eq!(mock.lock().files.len(), 2);

    // A later verified upload removes the whole pending set.
    let (status, body) = server
        .json(post_empty("/api/v1/backup/server/move", &token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["moved_files"], 2);
    assert_eq!(body["bytes"], 8);
    assert!(remaining_legacy_snapshots(&server, &user).is_empty());
    assert_eq!(mock.lock().files.len(), 3);
}

#[tokio::test]
async fn vault_unlock_and_successful_archive_auto_move_legacy_backups() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("autouser").await;
    seed_legacy_snapshots(
        &server,
        &user,
        &[
            ("messages.db.bak-1", b"abc"),
            ("messages.db.bak-2", b"hello"),
        ],
    );
    server.state.unlocks.unlock(user.id, key.clone());
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    drive_connect(&server, &token, None).await;
    assert_eq!(remaining_legacy_snapshots(&server, &user).len(), 2);

    // Unlock with Drive connected triggers a fresh verified archive and move.
    let lists_before = mock.lock().list_calls;
    server.state.unlocks.unlock(user.id, key.clone());
    wait_for(|| remaining_legacy_snapshots(&server, &user).is_empty()).await;
    assert_eq!(mock.lock().uploads_multipart, 1);
    assert!(mock.lock().list_calls > lists_before);
    assert_eq!(
        server
            .state
            .db
            .list_drive_backup_records(user.id)
            .await
            .expect("records")
            .len(),
        1
    );

    // Another unlock without pending backups must not upload or move again.
    server.state.unlocks.unlock(user.id, key);
    tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    assert_eq!(mock.lock().uploads_multipart, 1);

    // A later successful Drive archive also moves a newly pending set.
    seed_legacy_snapshots(&server, &user, &[("messages.db.bak-3", b"later")]);
    let (status, body) = server
        .json(post_empty("/api/v1/backup/drive/run", &token))
        .await;
    assert_eq!(status, StatusCode::ACCEPTED, "{body}");
    assert_eq!(mock.lock().uploads_multipart, 2);
    assert!(remaining_legacy_snapshots(&server, &user).is_empty());
    assert_eq!(
        server
            .state
            .db
            .list_drive_backup_records(user.id)
            .await
            .expect("records")
            .len(),
        2
    );
}

#[tokio::test]
async fn unlock_auto_move_failure_leaves_pending_until_a_verified_retry() {
    let mock = spawn_mock_google().await;
    let server = google_server(&mock).await;
    let (token, user, key) = server.register_encrypted("autofail").await;
    seed_legacy_snapshots(&server, &user, &[("messages.db.bak-1", b"abc")]);
    server.state.unlocks.unlock(user.id, key.clone());
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    drive_connect(&server, &token, None).await;

    mock.lock().fail_next_upload_statuses = VecDeque::from([500, 500, 500]);
    server.state.unlocks.unlock(user.id, key.clone());
    wait_for(|| mock.lock().upload_attempts >= 3).await;
    tokio::time::sleep(std::time::Duration::from_millis(30)).await;
    assert_eq!(
        remaining_legacy_snapshots(&server, &user),
        vec!["messages.db.bak-1".to_owned()]
    );
    assert!(mock.lock().files.is_empty());

    // The next unlock retries with a verified archive and then deletes.
    server.state.unlocks.unlock(user.id, key);
    wait_for(|| remaining_legacy_snapshots(&server, &user).is_empty()).await;
    assert_eq!(mock.lock().files.len(), 1);
}

#[tokio::test]
async fn export_is_blocked_while_legacy_backup_is_pending() {
    let server = TestServer::new().await;
    let (alice_token, alice, alice_key) = server.register_encrypted("alice").await;
    let (bob_token, bob, bob_key) = server.register_encrypted("bob").await;
    server.state.unlocks.unlock(alice.id, alice_key);
    server.state.unlocks.unlock(bob.id, bob_key);
    seed_legacy_snapshots(&server, &alice, &[("messages.db.bak-1", b"abc")]);

    let (status, body) = server
        .json(get_request("/api/v1/export", &alice_token))
        .await;
    assert_eq!(status, StatusCode::CONFLICT, "{body}");
    assert_eq!(body["error"]["code"], "server_backup_pending");

    // Bob has no pending legacy backup, so his export is unchanged.
    let (status, body) = server.json(get_request("/api/v1/export", &bob_token)).await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["format"], "ppipac-backup");

    let (status, body) = server
        .json(json_request(
            Method::POST,
            "/api/v1/backup/server/delete",
            &json!({"confirm": true}),
            Some(&alice_token),
        ))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["deleted_files"], 1);

    let (status, body) = server
        .json(get_request("/api/v1/export", &alice_token))
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    assert_eq!(body["format"], "ppipac-backup");
}

#[path = "media_integration.rs"]
mod media_backup;
