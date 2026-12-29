//! Google Drive calls of the per-file media backup.
//!
//! Unlike the archive calls in [`super::drive`], nothing here sleeps and
//! retries: every answer is sorted into a [`CallError`] and the worker decides
//! whether one file or the whole queue has to wait. Session addresses, tokens
//! and response bodies are never logged.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

use bytes::Bytes;
use reqwest::header::{
    AUTHORIZATION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, LOCATION, RANGE, RETRY_AFTER,
};
use reqwest::{RequestBuilder, Response, StatusCode};
use serde_json::{json, Value};
use url::Url;
use uuid::Uuid;

use super::drive::{bearer, drive_url, http_client, parse_range_end, same_origin};
use super::media_crypto::{MediaEncryptor, CHUNK_SIZE, FORMAT_VERSION};
use crate::config::Config;
use crate::crypto;

pub const MEDIA_KIND: &str = "media";
pub const ARCHIVE_KIND: &str = "vault-backup";
pub const PROP_KIND: &str = "ppipac_kind";
pub const PROP_OWNER: &str = "ppipac_owner";
const PROP_CONTENT: &str = "ppipac_content";
const PROP_VERSION: &str = "ppipac_format";
const FOLDER_MIME: &str = "application/vnd.google-apps.folder";
const FILE_FIELDS: &str = "id,name,size,md5Checksum,trashed,createdTime,appProperties";
const LIST_PAGE: &str = "1000";
const MAX_LIST_PAGES: usize = 1000;
/// Reserved up front for one downloaded part.
const PART_CAPACITY: usize = 4 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CallError {
    /// The refresh token is dead; only the user can reconnect.
    Revoked,
    /// The access token was refused; worth one refresh.
    Unauthorized,
    /// Google does not let the app work with this Drive at all.
    Access,
    DriveFull,
    RateLimited(Option<Duration>),
    /// No connection, or an error on Google's side.
    Unavailable,
    NotFound,
    Conflict,
    /// Google refused this one request.
    Rejected,
}

impl From<super::drive::DriveError> for CallError {
    fn from(error: super::drive::DriveError) -> Self {
        use super::drive::DriveError;
        match error {
            DriveError::InvalidGrant => Self::Revoked,
            DriveError::RateLimited => Self::RateLimited(None),
            _ => Self::Unavailable,
        }
    }
}

#[derive(Debug, Clone)]
pub struct RemoteFile {
    pub id: String,
    pub name: String,
    pub size: Option<i64>,
    pub md5: Option<String>,
    pub trashed: bool,
    pub created_at: Option<i64>,
    pub properties: HashMap<String, String>,
}

impl RemoteFile {
    pub fn content_tag(&self) -> Option<&str> {
        self.properties.get(PROP_CONTENT).map(String::as_str)
    }

    pub fn owner_tag(&self) -> Option<&str> {
        self.properties.get(PROP_OWNER).map(String::as_str)
    }

    pub fn is_archive(&self) -> bool {
        self.properties.get(PROP_KIND).map(String::as_str) == Some(ARCHIVE_KIND)
    }

    pub fn is_media(&self) -> bool {
        self.properties.get(PROP_KIND).map(String::as_str) == Some(MEDIA_KIND)
    }
}

pub enum UploadAnswer {
    /// Google has the first `n` bytes.
    Incomplete(u64),
    Complete(RemoteFile),
}

pub struct NewFile<'a> {
    pub id: &'a str,
    pub name: &'a str,
    pub folder_id: &'a str,
    pub owner_tag: &'a str,
    pub content_tag: &'a str,
    pub size: u64,
}

/// One speed limit for all media uploads of the server.
#[derive(Default)]
pub struct RateLimiter {
    free_at: tokio::sync::Mutex<Option<tokio::time::Instant>>,
}

impl RateLimiter {
    /// Unused time that may be caught up on, so short pauses do not slow the
    /// average down.
    const BURST: Duration = Duration::from_millis(250);

    /// Wait until `bytes` may be sent. `rate` 0 means no limit.
    pub async fn acquire(&self, rate: u64, bytes: usize) {
        if rate == 0 {
            return;
        }
        let start = {
            let mut free_at = self.free_at.lock().await;
            Self::reserve(&mut free_at, tokio::time::Instant::now(), rate, bytes)
        };
        tokio::time::sleep_until(start).await;
    }

    /// Book the next free slot and return when it starts.
    fn reserve(
        free_at: &mut Option<tokio::time::Instant>,
        now: tokio::time::Instant,
        rate: u64,
        bytes: usize,
    ) -> tokio::time::Instant {
        let start = free_at.map_or(now, |at| {
            now.checked_sub(Self::BURST)
                .map_or(at, |floor| at.max(floor))
        });
        *free_at = Some(start + Duration::from_secs_f64(bytes as f64 / rate as f64));
        start
    }
}

fn retry_after(response: &Response) -> Option<Duration> {
    let value = response.headers().get(RETRY_AFTER)?.to_str().ok()?.trim();
    if let Ok(seconds) = value.parse::<u64>() {
        return Some(Duration::from_secs(seconds));
    }
    let date = httpdate::parse_http_date(value).ok()?;
    Some(date.duration_since(SystemTime::now()).unwrap_or_default())
}

/// Sort an error answer. The reasons are those of
/// <https://developers.google.com/workspace/drive/api/guides/handle-errors>.
async fn classify(response: Response) -> CallError {
    let status = response.status();
    let wait = retry_after(&response);
    match status {
        StatusCode::UNAUTHORIZED => return CallError::Unauthorized,
        StatusCode::NOT_FOUND | StatusCode::GONE => return CallError::NotFound,
        StatusCode::CONFLICT => return CallError::Conflict,
        StatusCode::TOO_MANY_REQUESTS => return CallError::RateLimited(wait),
        status if status.is_server_error() || status.is_redirection() => {
            return CallError::Unavailable;
        }
        _ => {}
    }
    let body: Value = response.json().await.unwrap_or(Value::Null);
    let reasons: Vec<&str> = body
        .pointer("/error/errors")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|error| error.get("reason").and_then(Value::as_str))
        .collect();
    let has = |known: &[&str]| reasons.iter().any(|reason| known.contains(reason));
    if has(&[
        "userRateLimitExceeded",
        "rateLimitExceeded",
        "dailyLimitExceeded",
        "quotaExceeded",
    ]) {
        CallError::RateLimited(wait)
    } else if has(&[
        "storageQuotaExceeded",
        "activeItemCreationLimitExceeded",
        "numChildrenInNonRootLimitExceeded",
    ]) {
        CallError::DriveFull
    } else if has(&[
        "domainPolicy",
        "accessNotConfigured",
        "insufficientPermissions",
        "authError",
    ]) {
        CallError::Access
    } else {
        CallError::Rejected
    }
}

async fn send(request: RequestBuilder) -> Result<Response, CallError> {
    request.send().await.map_err(|_| CallError::Unavailable)
}

/// Send an idempotent request; one quick second try hides a dropped idle
/// connection.
async fn send_twice(
    config: &Config,
    make: impl Fn() -> RequestBuilder,
) -> Result<Response, CallError> {
    if let Ok(response) = make().send().await {
        if !response.status().is_server_error() {
            return Ok(response);
        }
    }
    tokio::time::sleep(Duration::from_millis(config.backup_retry_base_ms)).await;
    send(make()).await
}

fn api_url(config: &Config, segments: &[&str]) -> Result<Url, CallError> {
    drive_url(&config.google_drive_api_url, segments).map_err(|_| CallError::Unavailable)
}

async fn json_body(response: Response) -> Result<Value, CallError> {
    if !response.status().is_success() {
        return Err(classify(response).await);
    }
    response.json().await.map_err(|_| CallError::Unavailable)
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn parse_file(value: &Value) -> Option<RemoteFile> {
    Some(RemoteFile {
        id: text(value, "id")?,
        name: text(value, "name").unwrap_or_default(),
        // int64 values are strings in the JSON of Google APIs.
        size: value.get("size").and_then(|size| {
            size.as_i64()
                .or_else(|| size.as_str().and_then(|size| size.parse().ok()))
        }),
        md5: text(value, "md5Checksum"),
        trashed: value.get("trashed").and_then(Value::as_bool) == Some(true),
        created_at: text(value, "createdTime")
            .and_then(|time| chrono::DateTime::parse_from_rfc3339(&time).ok())
            .map(|time| time.timestamp_millis()),
        properties: value
            .get("appProperties")
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter_map(|(key, value)| Some((key.clone(), value.as_str()?.to_owned())))
            .collect(),
    })
}

pub async fn generate_id(config: &Config, token: &str) -> Result<String, CallError> {
    let url = api_url(config, &["files", "generateIds"])?;
    let response = send_twice(config, || {
        http_client()
            .get(url.clone())
            .query(&[("count", "1"), ("space", "drive"), ("type", "files")])
            .header(AUTHORIZATION, bearer(token))
    })
    .await?;
    json_body(response)
        .await?
        .pointer("/ids/0")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or(CallError::Unavailable)
}

pub async fn get_file(
    config: &Config,
    token: &str,
    id: &str,
) -> Result<Option<RemoteFile>, CallError> {
    let url = api_url(config, &["files", id])?;
    let response = send_twice(config, || {
        http_client()
            .get(url.clone())
            .query(&[("fields", FILE_FIELDS)])
            .header(AUTHORIZATION, bearer(token))
    })
    .await?;
    match json_body(response).await {
        Ok(value) => parse_file(&value).map(Some).ok_or(CallError::Unavailable),
        Err(CallError::NotFound) => Ok(None),
        Err(error) => Err(error),
    }
}

/// Read `len` bytes of a file from `from` on; fewer only at its end.
pub async fn download(
    config: &Config,
    token: &str,
    id: &str,
    from: u64,
    len: usize,
) -> Result<Vec<u8>, CallError> {
    if len == 0 {
        return Ok(Vec::new());
    }
    let url = api_url(config, &["files", id])?;
    let range = format!("bytes={from}-{}", from + len as u64 - 1);
    let mut response = send_twice(config, || {
        http_client()
            .get(url.clone())
            .query(&[("alt", "media")])
            .header(RANGE, range.clone())
            .header(AUTHORIZATION, bearer(token))
    })
    .await?;
    match response.status() {
        StatusCode::PARTIAL_CONTENT => {
            let start = response
                .headers()
                .get(CONTENT_RANGE)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| {
                    value
                        .strip_prefix("bytes ")?
                        .split('-')
                        .next()?
                        .parse()
                        .ok()
                });
            if start != Some(from) {
                return Err(CallError::Unavailable);
            }
        }
        // The whole file, whatever was asked for.
        StatusCode::OK if from == 0 => {}
        StatusCode::OK => return Err(CallError::Unavailable),
        StatusCode::RANGE_NOT_SATISFIABLE => return Ok(Vec::new()),
        _ => return Err(classify(response).await),
    }
    let mut bytes = Vec::with_capacity(len.min(PART_CAPACITY));
    while let Some(piece) = response.chunk().await.map_err(|_| CallError::Unavailable)? {
        let room = len - bytes.len();
        bytes.extend_from_slice(&piece[..piece.len().min(room)]);
        if bytes.len() == len {
            break;
        }
    }
    Ok(bytes)
}

/// Delete for good. A file that is not there counts as deleted.
pub async fn delete_file(config: &Config, token: &str, id: &str) -> Result<(), CallError> {
    let url = api_url(config, &["files", id])?;
    let response = send_twice(config, || {
        http_client()
            .delete(url.clone())
            .header(AUTHORIZATION, bearer(token))
    })
    .await?;
    if response.status().is_success() {
        return Ok(());
    }
    match classify(response).await {
        CallError::NotFound => Ok(()),
        error => Err(error),
    }
}

/// All files carrying this owner tag that are not in the bin, archives
/// included. An answer that cannot be read to its end is an error, never a
/// shorter list.
pub async fn list_owned(
    config: &Config,
    token: &str,
    owner_tag: &str,
) -> Result<Vec<RemoteFile>, CallError> {
    list_marked(config, token, PROP_OWNER, owner_tag).await
}

/// The archives of every ppipac account that uses this Google account.
pub async fn list_archives(config: &Config, token: &str) -> Result<Vec<RemoteFile>, CallError> {
    list_marked(config, token, PROP_KIND, ARCHIVE_KIND).await
}

/// Every copy of one file with one content.
pub async fn find_copies(
    config: &Config,
    token: &str,
    content_tag: &str,
) -> Result<Vec<RemoteFile>, CallError> {
    list_marked(config, token, PROP_CONTENT, content_tag).await
}

async fn list_marked(
    config: &Config,
    token: &str,
    property: &str,
    wanted: &str,
) -> Result<Vec<RemoteFile>, CallError> {
    let url = api_url(config, &["files"])?;
    let query =
        format!("trashed=false and appProperties has {{ key='{property}' and value='{wanted}' }}");
    let fields = format!("nextPageToken,incompleteSearch,files({FILE_FIELDS})");
    let mut files = Vec::new();
    let mut page: Option<String> = None;
    for _ in 0..MAX_LIST_PAGES {
        let response = send_twice(config, || {
            let mut request = http_client()
                .get(url.clone())
                .query(&[
                    ("q", query.as_str()),
                    ("spaces", "drive"),
                    ("fields", fields.as_str()),
                    ("pageSize", LIST_PAGE),
                ])
                .header(AUTHORIZATION, bearer(token));
            if let Some(page) = &page {
                request = request.query(&[("pageToken", page.as_str())]);
            }
            request
        })
        .await?;
        let value = json_body(response).await?;
        if value.get("incompleteSearch").and_then(Value::as_bool) == Some(true) {
            return Err(CallError::Unavailable);
        }
        let listed = value
            .get("files")
            .and_then(Value::as_array)
            .ok_or(CallError::Unavailable)?;
        files.extend(listed.iter().filter_map(parse_file).filter(|file| {
            // Never trust the search alone with files that may get deleted.
            file.properties.get(property).map(String::as_str) == Some(wanted)
        }));
        page = text(&value, "nextPageToken");
        if page.is_none() {
            return Ok(files);
        }
    }
    Err(CallError::Unavailable)
}

/// Find or create a folder, reusing `cached` while it exists.
pub async fn ensure_folder(
    config: &Config,
    token: &str,
    name: &str,
    kind: &str,
    parent: Option<&str>,
    cached: Option<&str>,
) -> Result<String, CallError> {
    if let Some(id) = cached {
        if get_file(config, token, id)
            .await?
            .is_some_and(|file| !file.trashed)
        {
            return Ok(id.to_owned());
        }
    }
    let url = api_url(config, &["files"])?;
    let mut query = format!("name='{name}' and mimeType='{FOLDER_MIME}' and trashed=false");
    if let Some(parent) = parent {
        let parent = parent.replace('\\', "\\\\").replace('\'', "\\'");
        query.push_str(&format!(" and '{parent}' in parents"));
    }
    let response = send_twice(config, || {
        http_client()
            .get(url.clone())
            .query(&[
                ("q", query.as_str()),
                ("spaces", "drive"),
                ("fields", "files(id,name)"),
                ("orderBy", "createdTime"),
                ("pageSize", "10"),
            ])
            .header(AUTHORIZATION, bearer(token))
    })
    .await?;
    if let Some(id) = json_body(response)
        .await?
        .pointer("/files/0/id")
        .and_then(Value::as_str)
    {
        return Ok(id.to_owned());
    }
    let mut body = json!({
        "name": name,
        "mimeType": FOLDER_MIME,
        "appProperties": {PROP_KIND: kind},
    });
    if let Some(parent) = parent {
        body["parents"] = json!([parent]);
    }
    let response = send(
        http_client()
            .post(url)
            .query(&[("fields", "id")])
            .header(AUTHORIZATION, bearer(token))
            .json(&body),
    )
    .await?;
    text(&json_body(response).await?, "id").ok_or(CallError::Unavailable)
}

/// Open an upload session and return its address.
pub async fn start_upload(
    config: &Config,
    token: &str,
    file: &NewFile<'_>,
) -> Result<Url, CallError> {
    let url = drive_url(&config.google_drive_upload_url, &["files"])
        .map_err(|_| CallError::Unavailable)?;
    let metadata = json!({
        "id": file.id,
        "name": file.name,
        "parents": [file.folder_id],
        "mimeType": "application/octet-stream",
        "appProperties": {
            PROP_KIND: MEDIA_KIND,
            PROP_OWNER: file.owner_tag,
            PROP_CONTENT: file.content_tag,
            PROP_VERSION: FORMAT_VERSION.to_string(),
        },
    });
    let response = send(
        http_client()
            .post(url)
            .query(&[("uploadType", "resumable"), ("fields", FILE_FIELDS)])
            .header(AUTHORIZATION, bearer(token))
            .header("X-Upload-Content-Type", "application/octet-stream")
            .header("X-Upload-Content-Length", file.size.to_string())
            .json(&metadata),
    )
    .await?;
    if !response.status().is_success() {
        return Err(classify(response).await);
    }
    let location = response
        .headers()
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(CallError::Unavailable)?;
    checked_session(config, location).ok_or(CallError::Unavailable)
}

/// The access token must never go anywhere but to the configured upload host.
fn checked_session(config: &Config, address: &str) -> Option<Url> {
    let base = Url::parse(&config.google_drive_upload_url).ok()?;
    let session = base.join(address).ok()?;
    same_origin(&session, &base).then_some(session)
}

async fn upload_answer(response: Response) -> Result<UploadAnswer, CallError> {
    if response.status() == StatusCode::PERMANENT_REDIRECT {
        // 308 Resume Incomplete. Without a Range header nothing has arrived.
        let received = parse_range_end(
            response
                .headers()
                .get(RANGE)
                .and_then(|value| value.to_str().ok()),
        )
        .map_or(0, |end| end.saturating_add(1));
        return Ok(UploadAnswer::Incomplete(received));
    }
    let value = json_body(response).await?;
    parse_file(&value)
        .map(UploadAnswer::Complete)
        .ok_or(CallError::Unavailable)
}

/// Ask how much of an interrupted upload Google has.
pub async fn upload_offset(
    config: &Config,
    token: &str,
    session: &Url,
    size: u64,
) -> Result<UploadAnswer, CallError> {
    let response = send_twice(config, || {
        http_client()
            .put(session.clone())
            .header(AUTHORIZATION, bearer(token))
            .header(CONTENT_RANGE, format!("bytes */{size}"))
            .header(CONTENT_LENGTH, "0")
    })
    .await?;
    upload_answer(response).await
}

/// Send `len` bytes from `offset`, encrypting and throttling while sending.
pub async fn upload_part(
    config: &Config,
    token: &str,
    session: &Url,
    source: &Arc<MediaEncryptor>,
    limiter: &Arc<RateLimiter>,
    offset: u64,
    len: u64,
) -> Result<UploadAnswer, CallError> {
    let end = offset + len;
    let rate = config.drive_media_bytes_per_sec;
    let source_parts = Arc::clone(source);
    let limiter = Arc::clone(limiter);
    let body = futures_util::stream::unfold(offset, move |at| {
        let source = Arc::clone(&source_parts);
        let limiter = Arc::clone(&limiter);
        async move {
            if at >= end {
                return None;
            }
            let max = usize::try_from(end - at)
                .unwrap_or(CHUNK_SIZE)
                .min(CHUNK_SIZE);
            let piece = source.read_at(at, max);
            limiter.acquire(rate, piece.len()).await;
            let next = at + piece.len() as u64;
            Some((Ok::<_, std::io::Error>(Bytes::from(piece)), next))
        }
    });
    let sending = len.saturating_mul(2).checked_div(rate).unwrap_or(0);
    let response = send(
        http_client()
            .put(session.clone())
            .timeout(REQUEST_TIMEOUT + Duration::from_secs(sending))
            .header(AUTHORIZATION, bearer(token))
            .header(CONTENT_TYPE, "application/octet-stream")
            .header(CONTENT_LENGTH, len.to_string())
            .header(
                CONTENT_RANGE,
                format!("bytes {offset}-{}/{}", end - 1, source.encrypted_len()),
            )
            .body(reqwest::Body::wrap_stream(body)),
    )
    .await?;
    upload_answer(response).await
}

fn session_aad(user_id: Uuid, media_id: Uuid) -> String {
    format!(
        "{}:drive:upload_session:{user_id}:{media_id}",
        crypto::AAD_PREFIX
    )
}

/// Whoever knows a session address can write to it, so it is stored like the
/// refresh token.
pub fn seal_session(
    config: &Config,
    user_id: Uuid,
    media_id: Uuid,
    session: &Url,
) -> Option<Vec<u8>> {
    let key = config.backup_token_key.as_ref()?;
    let aad = session_aad(user_id, media_id);
    crypto::seal(key.as_bytes(), session.as_str().as_bytes(), aad.as_bytes()).ok()
}

pub fn open_session(config: &Config, user_id: Uuid, media_id: Uuid, sealed: &[u8]) -> Option<Url> {
    let key = config.backup_token_key.as_ref()?;
    let aad = session_aad(user_id, media_id);
    let address = crypto::open(key.as_bytes(), sealed, aad.as_bytes()).ok()?;
    checked_session(config, std::str::from_utf8(&address).ok()?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_speed_limit_is_kept_over_time() {
        let send_100_kb = |free_at: &mut _, now: &mut tokio::time::Instant| {
            // Every piece waits for its slot, like a real upload.
            *now = RateLimiter::reserve(free_at, *now, 1_000_000, 100_000).max(*now);
        };
        let mut free_at = None;
        let begin = tokio::time::Instant::now();
        let mut now = begin;
        for _ in 0..50 {
            send_100_kb(&mut free_at, &mut now);
        }
        // 5 MB at 1 MB/s; the last piece starts after 4.9 s.
        let elapsed = now - begin;
        assert!(elapsed >= Duration::from_millis(4_890), "{elapsed:?}");
        assert!(elapsed <= Duration::from_millis(4_910), "{elapsed:?}");
        // An idle hour does not buy an hour of full speed.
        now += Duration::from_secs(3600);
        let begin = now;
        for _ in 0..20 {
            send_100_kb(&mut free_at, &mut now);
        }
        assert!(now - begin >= Duration::from_millis(1_640));
    }

    #[test]
    fn stored_sessions_are_bound_to_user_and_file() {
        let mut config = Config::test(std::path::Path::new("/tmp/ppipac-session-test"));
        config.backup_token_key = Some(crypto::UserKey::new([3; crypto::KEY_LEN]));
        let (user, media) = (Uuid::new_v4(), Uuid::new_v4());
        let session =
            Url::parse("https://www.googleapis.com/upload/drive/v3/files?upload_id=secret")
                .expect("url");
        let sealed = seal_session(&config, user, media, &session).expect("seal");
        assert!(!sealed.windows(6).any(|window| window == b"secret"));
        assert_eq!(open_session(&config, user, media, &sealed), Some(session));
        assert!(open_session(&config, Uuid::new_v4(), media, &sealed).is_none());
        assert!(open_session(&config, user, Uuid::new_v4(), &sealed).is_none());
        // A foreign address never gets the access token.
        let foreign = Url::parse("https://evil.example/upload").expect("url");
        let sealed = seal_session(&config, user, media, &foreign).expect("seal");
        assert!(open_session(&config, user, media, &sealed).is_none());
    }
}
