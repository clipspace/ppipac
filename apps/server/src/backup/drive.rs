//! Google OAuth and Drive REST calls for per-user vault backups.
//!
//! Only the narrow `drive.file` scope is requested, so the app sees only the
//! `ppipac-backups` folder and files it created. Access tokens live in memory
//! only; refresh tokens are encrypted with `BACKUP_TOKEN_KEY` before they touch
//! the database. No request/response body or token is ever logged.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

use reqwest::header::{CONTENT_RANGE, CONTENT_TYPE, LOCATION, RANGE, RETRY_AFTER};
use reqwest::redirect::Policy;
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde::Deserialize;
use serde_json::{json, Value};
use url::Url;
use uuid::Uuid;

use crate::backup::archive::{ARCHIVE_VERSION, DEFAULT_CHUNK_SIZE};
use crate::config::Config;
use crate::crypto::{self, UserKey};

pub const DRIVE_SCOPE: &str = "openid email https://www.googleapis.com/auth/drive.file";
pub const BACKUP_FOLDER_NAME: &str = "ppipac-backups";
const MAX_ATTEMPTS: u32 = 3;
const MAX_RETRY_DELAY: Duration = Duration::from_secs(30);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// Google's simple upload limit is 5 MB; use a conservative 5 MiB threshold.
pub const MULTIPART_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// Resumable chunk size: a 256 KiB multiple as required by the Drive API.
pub const RESUMABLE_CHUNK_BYTES: usize = DEFAULT_CHUNK_SIZE;
const MAX_LIST_FILES: usize = 1000;
const USER_AGENT: &str = concat!("ppipac-server/", env!("CARGO_PKG_VERSION"));

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DriveError {
    InvalidGrant,
    Unauthorized,
    AuthFailed,
    RateLimited,
    Unavailable,
    FolderFailed,
    UploadFailed,
    DeleteFailed,
    ListFailed,
    Malformed,
}

impl DriveError {
    /// Stable client-facing error code; never contains upstream details.
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::InvalidGrant => "reconnect_required",
            Self::Unauthorized | Self::AuthFailed => "drive_auth_failed",
            Self::RateLimited => "drive_rate_limited",
            Self::Unavailable => "drive_unavailable",
            Self::FolderFailed => "drive_folder_failed",
            Self::UploadFailed => "drive_upload_failed",
            Self::DeleteFailed => "drive_delete_failed",
            Self::ListFailed => "drive_list_failed",
            Self::Malformed => "drive_malformed_response",
        }
    }
}

#[derive(Debug, Clone)]
pub struct OAuthTokenResponse {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: u64,
}

impl OAuthTokenResponse {
    pub fn expires_in(&self) -> u64 {
        self.expires_in.max(60)
    }
}

#[derive(Debug, Clone)]
pub struct UploadedFile {
    pub id: String,
    pub name: String,
    pub created_time: Option<String>,
}

#[derive(Debug, Clone)]
pub struct DriveFileMeta {
    pub id: String,
    pub name: String,
    pub size: Option<u64>,
    pub created_time: Option<String>,
    pub app_properties: HashMap<String, String>,
}

#[derive(Debug, Clone, Copy)]
pub struct UploadMetadata<'a> {
    pub name: &'a str,
    pub username: &'a str,
    pub includes_media: bool,
    pub sha256: &'a str,
}

pub(super) fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .redirect(Policy::none())
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .user_agent(USER_AGENT)
            .build()
            .unwrap_or_else(|_| Client::new())
    })
}

fn retry_delay(config: &Config, response: &Response, attempt: u32) -> Duration {
    if let Some(value) = response
        .headers()
        .get(RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
    {
        if let Ok(seconds) = value.trim().parse::<u64>() {
            return Duration::from_secs(seconds.min(MAX_RETRY_DELAY.as_secs()));
        }
        if let Ok(date) = httpdate::parse_http_date(value.trim()) {
            if let Ok(delay) = date.duration_since(SystemTime::now()) {
                return delay.min(MAX_RETRY_DELAY);
            }
            return Duration::ZERO;
        }
    }
    let base = config.backup_retry_base_ms.max(1);
    let factor = 1_u64.checked_shl(attempt).unwrap_or(1);
    Duration::from_millis(base.saturating_mul(factor)).min(MAX_RETRY_DELAY)
}

/// Send a request built fresh per attempt. Retries transport errors, 429 and
/// 5xx up to three attempts, honoring Retry-After and exponential backoff.
async fn send_with_retry<F>(config: &Config, mut make: F) -> Result<Response, DriveError>
where
    F: FnMut() -> RequestBuilder,
{
    for attempt in 0..MAX_ATTEMPTS {
        let response = match make().send().await {
            Ok(response) => response,
            Err(_) => {
                if attempt + 1 < MAX_ATTEMPTS {
                    let base = config.backup_retry_base_ms.max(1);
                    let delay = Duration::from_millis(
                        base.saturating_mul(1_u64.checked_shl(attempt).unwrap_or(1)),
                    )
                    .min(MAX_RETRY_DELAY);
                    tokio::time::sleep(delay).await;
                    continue;
                }
                return Err(DriveError::Unavailable);
            }
        };
        let status = response.status();
        if (status == StatusCode::TOO_MANY_REQUESTS || status.is_server_error())
            && attempt + 1 < MAX_ATTEMPTS
        {
            let delay = retry_delay(config, &response, attempt);
            tokio::time::sleep(delay).await;
            continue;
        }
        return Ok(response);
    }
    Err(DriveError::Unavailable)
}

fn map_retryable_status(status: StatusCode) -> Option<DriveError> {
    if status == StatusCode::UNAUTHORIZED {
        Some(DriveError::Unauthorized)
    } else if status == StatusCode::TOO_MANY_REQUESTS {
        Some(DriveError::RateLimited)
    } else if status.is_server_error() || status.is_redirection() {
        Some(DriveError::Unavailable)
    } else {
        None
    }
}

pub(super) fn drive_url(base: &str, segments: &[&str]) -> Result<Url, DriveError> {
    let mut url = Url::parse(base).map_err(|_| DriveError::Unavailable)?;
    {
        let mut path = url
            .path_segments_mut()
            .map_err(|_| DriveError::Unavailable)?;
        path.pop_if_empty();
        for segment in segments {
            path.push(segment);
        }
    }
    Ok(url)
}

pub(super) fn bearer(token: &str) -> String {
    format!("Bearer {token}")
}

pub(super) fn same_origin(left: &Url, right: &Url) -> bool {
    left.scheme() == right.scheme()
        && left.host_str() == right.host_str()
        && left.port_or_known_default() == right.port_or_known_default()
}

/// Parse the last accepted byte offset from a Drive `Range: bytes=0-N` header.
pub(super) fn parse_range_end(value: Option<&str>) -> Option<u64> {
    let raw = value?.trim().strip_prefix("bytes=")?;
    let first = raw.split(',').next()?.trim();
    let (_, end) = first.split_once('-')?;
    end.trim().parse::<u64>().ok()
}

/* ------------------------------------------------------------------------- */
/* Refresh-token encryption at rest                                          */
/* ------------------------------------------------------------------------- */

fn token_key(config: &Config) -> Result<&UserKey, crate::error::AppError> {
    config.backup_token_key.as_ref().ok_or_else(|| {
        crate::error::AppError::service_unavailable_code(
            "drive_not_configured",
            "Google Drive backups are not configured on this server",
        )
    })
}

fn token_aad(user_id: Uuid) -> String {
    format!("ppipac:v1:drive:refresh_token:{user_id}")
}

pub fn encrypt_refresh_token(
    config: &Config,
    user_id: Uuid,
    token: &str,
) -> Result<Vec<u8>, crate::error::AppError> {
    let key = token_key(config)?;
    let aad = token_aad(user_id);
    crypto::seal(key.as_bytes(), token.as_bytes(), aad.as_bytes())
        .map_err(|_| crate::error::AppError::internal("could not encrypt Google refresh token"))
}

pub fn decrypt_refresh_token(
    config: &Config,
    user_id: Uuid,
    encrypted: &[u8],
) -> Result<String, DriveError> {
    let Some(key) = config.backup_token_key.as_ref() else {
        return Err(DriveError::AuthFailed);
    };
    let aad = token_aad(user_id);
    let plaintext = crypto::open(key.as_bytes(), encrypted, aad.as_bytes())
        .map_err(|_| DriveError::AuthFailed)?;
    String::from_utf8(plaintext.to_vec()).map_err(|_| DriveError::AuthFailed)
}

/* ------------------------------------------------------------------------- */
/* OAuth                                                                     */
/* ------------------------------------------------------------------------- */

pub fn build_auth_url(config: &Config, state: &str) -> Result<String, crate::error::AppError> {
    let mut url = Url::parse(&config.google_oauth_url)
        .map_err(|_| crate::error::AppError::internal("invalid Google OAuth URL"))?;
    url.query_pairs_mut()
        .append_pair("client_id", &config.google_client_id)
        .append_pair("redirect_uri", &config.google_redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", DRIVE_SCOPE)
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("include_granted_scopes", "false")
        .append_pair("state", state);
    Ok(url.to_string())
}

async fn parse_token_response(response: Response) -> Result<OAuthTokenResponse, DriveError> {
    let status = response.status();
    if status != StatusCode::OK {
        let value: Option<Value> = response.json().await.ok();
        let oauth_error = value
            .as_ref()
            .and_then(|value| value.get("error"))
            .and_then(Value::as_str);
        if oauth_error == Some("invalid_grant") {
            return Err(DriveError::InvalidGrant);
        }
        if let Some(error) = map_retryable_status(status) {
            // 5xx/429 already exhausted retries; 401 is an auth failure.
            return Err(error);
        }
        return Err(DriveError::AuthFailed);
    }
    #[derive(Deserialize)]
    struct RawToken {
        access_token: Option<String>,
        refresh_token: Option<String>,
        expires_in: Option<u64>,
    }
    let raw: RawToken = response.json().await.map_err(|_| DriveError::Malformed)?;
    let access_token = raw.access_token.ok_or(DriveError::Malformed)?;
    Ok(OAuthTokenResponse {
        access_token,
        refresh_token: raw.refresh_token,
        expires_in: raw.expires_in.unwrap_or(3600),
    })
}

pub async fn exchange_oauth_code(
    config: &Config,
    code: &str,
) -> Result<OAuthTokenResponse, DriveError> {
    let form = vec![
        ("code", code.to_owned()),
        ("client_id", config.google_client_id.clone()),
        ("client_secret", config.google_client_secret.clone()),
        ("redirect_uri", config.google_redirect_uri.clone()),
        ("grant_type", "authorization_code".to_owned()),
    ];
    let response = send_with_retry(config, || {
        http_client().post(&config.google_token_url).form(&form)
    })
    .await?;
    parse_token_response(response).await
}

pub async fn refresh_access_token(
    config: &Config,
    refresh_token: &str,
) -> Result<OAuthTokenResponse, DriveError> {
    let form = vec![
        ("client_id", config.google_client_id.clone()),
        ("client_secret", config.google_client_secret.clone()),
        ("refresh_token", refresh_token.to_owned()),
        ("grant_type", "refresh_token".to_owned()),
    ];
    let response = send_with_retry(config, || {
        http_client().post(&config.google_token_url).form(&form)
    })
    .await?;
    parse_token_response(response).await
}

pub async fn fetch_google_email(
    config: &Config,
    access_token: &str,
) -> Result<Option<String>, DriveError> {
    let response = send_with_retry(config, || {
        http_client()
            .get(&config.google_userinfo_url)
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
    })
    .await?;
    let status = response.status();
    if status != StatusCode::OK {
        if let Some(error) = map_retryable_status(status) {
            return Err(error);
        }
        return Err(DriveError::AuthFailed);
    }
    let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
    let email = value
        .get("email")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|email| !email.is_empty() && email.len() <= 320 && email.contains('@'))
        .map(str::to_owned);
    Ok(email)
}

/* ------------------------------------------------------------------------- */
/* Drive API                                                                 */
/* ------------------------------------------------------------------------- */

/// Resolve the app folder id, reusing the cached id when it still exists and
/// recreating it when Drive reports 404 or trashed.
pub async fn ensure_folder(
    config: &Config,
    access_token: &str,
    cached_folder_id: Option<&str>,
) -> Result<String, DriveError> {
    if let Some(folder_id) = cached_folder_id {
        let url = drive_url(&config.google_drive_api_url, &["files", folder_id])?;
        let response = send_with_retry(config, || {
            http_client()
                .get(url.clone())
                .query(&[("fields", "id,trashed")])
                .header(reqwest::header::AUTHORIZATION, bearer(access_token))
        })
        .await?;
        match response.status() {
            StatusCode::OK => {
                let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
                let trashed = value
                    .get("trashed")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                if !trashed {
                    return Ok(folder_id.to_owned());
                }
            }
            StatusCode::NOT_FOUND => {}
            status => {
                if let Some(error) = map_retryable_status(status) {
                    return Err(error);
                }
                return Err(DriveError::FolderFailed);
            }
        }
    }

    // Find an existing app-created folder first.
    let list_url = drive_url(&config.google_drive_api_url, &["files"])?;
    let query = format!(
        "name='{BACKUP_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false"
    );
    let response = send_with_retry(config, || {
        http_client()
            .get(list_url.clone())
            .query(&[
                ("q", query.as_str()),
                ("spaces", "drive"),
                ("fields", "files(id,name)"),
                ("pageSize", "10"),
            ])
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
    })
    .await?;
    let status = response.status();
    if status != StatusCode::OK {
        return Err(map_retryable_status(status).unwrap_or(DriveError::FolderFailed));
    }
    let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
    if let Some(id) = value
        .get("files")
        .and_then(Value::as_array)
        .and_then(|files| files.first())
        .and_then(|file| file.get("id"))
        .and_then(Value::as_str)
    {
        return Ok(id.to_owned());
    }

    // Create it inside the app's own Drive scope.
    let create_url = drive_url(&config.google_drive_api_url, &["files"])?;
    let body = json!({
        "name": BACKUP_FOLDER_NAME,
        "mimeType": "application/vnd.google-apps.folder",
        "appProperties": {"ppipac_kind": "backup-folder"},
    });
    let response = send_with_retry(config, || {
        http_client()
            .post(create_url.clone())
            .query(&[("fields", "id,name")])
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
            .json(&body)
    })
    .await?;
    let status = response.status();
    if !matches!(status, StatusCode::OK | StatusCode::CREATED) {
        return Err(map_retryable_status(status).unwrap_or(DriveError::FolderFailed));
    }
    let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
    value
        .get("id")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or(DriveError::Malformed)
}

fn upload_body_metadata(
    folder_id: &str,
    metadata: UploadMetadata<'_>,
    owner_tag: Option<&str>,
) -> Value {
    let mut properties = serde_json::Map::new();
    // The tag stands for the owner without naming them; only an archive that
    // has none carries the username, as all of them used to.
    match owner_tag {
        Some(tag) => properties.insert(super::media_drive::PROP_OWNER.to_owned(), json!(tag)),
        None => properties.insert("ppipac_user".to_owned(), json!(metadata.username)),
    };
    properties.insert("ppipac_kind".to_owned(), json!("vault-backup"));
    properties.insert("version".to_owned(), json!(ARCHIVE_VERSION.to_string()));
    properties.insert(
        "includes_media".to_owned(),
        json!(if metadata.includes_media {
            "true"
        } else {
            "false"
        }),
    );
    properties.insert("sha256".to_owned(), json!(metadata.sha256));
    json!({
        "name": metadata.name,
        "parents": [folder_id],
        "mimeType": "application/octet-stream",
        "appProperties": properties,
    })
}

fn parse_uploaded_file(value: &Value) -> Result<UploadedFile, DriveError> {
    let id = value
        .get("id")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .ok_or(DriveError::Malformed)?;
    let name = value
        .get("name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned();
    let created_time = value
        .get("createdTime")
        .and_then(Value::as_str)
        .map(str::to_owned);
    Ok(UploadedFile {
        id,
        name,
        created_time,
    })
}

/// Upload an encrypted archive: simple multipart at ≤5 MiB, resumable
/// (256 KiB chunks) above that.
pub async fn upload_archive(
    config: &Config,
    access_token: &str,
    folder_id: &str,
    path: &Path,
    size: u64,
    metadata: UploadMetadata<'_>,
) -> Result<UploadedFile, DriveError> {
    upload_owned_archive(config, access_token, folder_id, path, size, metadata, None).await
}

/// [`upload_archive`] with the account's opaque owner tag, by which "delete
/// from Drive" recognises the archives of this very account.
pub async fn upload_owned_archive(
    config: &Config,
    access_token: &str,
    folder_id: &str,
    path: &Path,
    size: u64,
    metadata: UploadMetadata<'_>,
    owner_tag: Option<&str>,
) -> Result<UploadedFile, DriveError> {
    let body_metadata = upload_body_metadata(folder_id, metadata, owner_tag);
    if size <= MULTIPART_MAX_BYTES {
        let file_bytes = std::fs::read(path).map_err(|_| DriveError::UploadFailed)?;
        let boundary = format!("ppipac-{}", Uuid::new_v4());
        let mut body = Vec::with_capacity(file_bytes.len() + 512);
        body.extend_from_slice(format!("--{boundary}\r\n").as_bytes());
        body.extend_from_slice(b"Content-Type: application/json; charset=UTF-8\r\n\r\n");
        body.extend_from_slice(
            &serde_json::to_vec(&body_metadata).map_err(|_| DriveError::Malformed)?,
        );
        body.extend_from_slice(format!("\r\n--{boundary}\r\n").as_bytes());
        body.extend_from_slice(b"Content-Type: application/octet-stream\r\n\r\n");
        body.extend_from_slice(&file_bytes);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

        let url = drive_url(&config.google_drive_upload_url, &["files"])?;
        let content_type = format!("multipart/related; boundary={boundary}");
        let response = send_with_retry(config, || {
            http_client()
                .post(url.clone())
                .query(&[
                    ("uploadType", "multipart"),
                    ("fields", "id,name,size,createdTime"),
                ])
                .header(reqwest::header::AUTHORIZATION, bearer(access_token))
                .header(CONTENT_TYPE, content_type.clone())
                .body(body.clone())
        })
        .await?;
        let status = response.status();
        if !matches!(status, StatusCode::OK | StatusCode::CREATED) {
            return Err(map_retryable_status(status).unwrap_or(DriveError::UploadFailed));
        }
        let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
        return parse_uploaded_file(&value);
    }

    // Resumable upload for larger archives.
    let init_url = drive_url(&config.google_drive_upload_url, &["files"])?;
    let response = send_with_retry(config, || {
        http_client()
            .post(init_url.clone())
            .query(&[
                ("uploadType", "resumable"),
                ("fields", "id,name,size,createdTime"),
            ])
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
            .header("X-Upload-Content-Type", "application/octet-stream")
            .header("X-Upload-Content-Length", size.to_string())
            .json(&body_metadata)
    })
    .await?;
    let status = response.status();
    if !matches!(status, StatusCode::OK | StatusCode::CREATED) {
        return Err(map_retryable_status(status).unwrap_or(DriveError::UploadFailed));
    }
    let location = response
        .headers()
        .get(LOCATION)
        .and_then(|value| value.to_str().ok())
        .ok_or(DriveError::Malformed)?
        .to_owned();
    let base = Url::parse(&config.google_drive_upload_url).map_err(|_| DriveError::Malformed)?;
    let session_url = base.join(&location).map_err(|_| DriveError::Malformed)?;
    // Never send the bearer token to a different origin than the configured
    // Google upload endpoint, even if the Location header is malicious.
    if !same_origin(&session_url, &base) {
        return Err(DriveError::Malformed);
    }

    let mut file = File::open(path).map_err(|_| DriveError::UploadFailed)?;
    let mut offset = 0_u64;
    while offset < size {
        let chunk_len = (size - offset).min(RESUMABLE_CHUNK_BYTES as u64);
        let chunk_len_usize = usize::try_from(chunk_len).map_err(|_| DriveError::UploadFailed)?;
        file.seek(SeekFrom::Start(offset))
            .map_err(|_| DriveError::UploadFailed)?;
        let mut chunk = vec![0_u8; chunk_len_usize];
        file.read_exact(&mut chunk)
            .map_err(|_| DriveError::UploadFailed)?;
        let start = offset;
        let end = offset + chunk_len - 1;
        let range = format!("bytes {start}-{end}/{size}");
        let session = session_url.clone();
        let response = send_with_retry(config, || {
            http_client()
                .put(session.clone())
                .header(reqwest::header::AUTHORIZATION, bearer(access_token))
                .header(CONTENT_RANGE, range.clone())
                .header(CONTENT_TYPE, "application/octet-stream")
                .body(chunk.clone())
        })
        .await?;
        let status = response.status();
        if matches!(status, StatusCode::OK | StatusCode::CREATED) {
            let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
            return parse_uploaded_file(&value);
        }
        if status == StatusCode::PERMANENT_REDIRECT {
            // 308 Resume Incomplete: continue from the byte Drive actually
            // acknowledged (Range: bytes=0-N), or after this full chunk when
            // the header is absent.
            match parse_range_end(
                response
                    .headers()
                    .get(RANGE)
                    .and_then(|value| value.to_str().ok()),
            ) {
                Some(accepted_end) => {
                    let next = accepted_end.saturating_add(1);
                    if next <= offset || next > offset + chunk_len {
                        return Err(DriveError::Malformed);
                    }
                    offset = next;
                }
                None => offset += chunk_len,
            }
            if offset >= size {
                return Err(DriveError::UploadFailed);
            }
            continue;
        }
        return Err(map_retryable_status(status).unwrap_or(DriveError::UploadFailed));
    }
    Err(DriveError::UploadFailed)
}

pub async fn list_backups(
    config: &Config,
    access_token: &str,
    folder_id: &str,
) -> Result<Vec<DriveFileMeta>, DriveError> {
    let url = drive_url(&config.google_drive_api_url, &["files"])?;
    let escaped_folder = folder_id.replace('\\', "\\\\").replace('\'', "\\'");
    let query = format!(
        "'{escaped_folder}' in parents and trashed=false and appProperties has {{key='ppipac_kind' and value='vault-backup'}}"
    );
    let response = send_with_retry(config, || {
        http_client()
            .get(url.clone())
            .query(&[
                ("q", query.as_str()),
                ("orderBy", "createdTime desc"),
                ("fields", "files(id,name,size,createdTime,appProperties)"),
                ("pageSize", &MAX_LIST_FILES.to_string()),
            ])
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
    })
    .await?;
    let status = response.status();
    if status != StatusCode::OK {
        if status == StatusCode::NOT_FOUND {
            return Ok(Vec::new());
        }
        return Err(map_retryable_status(status).unwrap_or(DriveError::ListFailed));
    }
    let value: Value = response.json().await.map_err(|_| DriveError::Malformed)?;
    let files = value
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut result = Vec::new();
    for file in files {
        let Some(id) = file.get("id").and_then(Value::as_str) else {
            continue;
        };
        let name = file
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        let size = file.get("size").and_then(|value| {
            value
                .as_u64()
                .or_else(|| value.as_str().and_then(|s| s.parse::<u64>().ok()))
                .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))
        });
        let created_time = file
            .get("createdTime")
            .and_then(Value::as_str)
            .map(str::to_owned);
        let mut app_properties = HashMap::new();
        if let Some(object) = file.get("appProperties").and_then(Value::as_object) {
            for (key, value) in object {
                if let Some(value) = value.as_str() {
                    app_properties.insert(key.clone(), value.to_owned());
                }
            }
        }
        result.push(DriveFileMeta {
            id: id.to_owned(),
            name,
            size,
            created_time,
            app_properties,
        });
    }
    Ok(result)
}

pub async fn delete_file(
    config: &Config,
    access_token: &str,
    file_id: &str,
) -> Result<(), DriveError> {
    let url = drive_url(&config.google_drive_api_url, &["files", file_id])?;
    let response = send_with_retry(config, || {
        http_client()
            .delete(url.clone())
            .header(reqwest::header::AUTHORIZATION, bearer(access_token))
    })
    .await?;
    let status = response.status();
    if matches!(
        status,
        StatusCode::OK | StatusCode::NO_CONTENT | StatusCode::NOT_FOUND
    ) {
        return Ok(());
    }
    Err(map_retryable_status(status).unwrap_or(DriveError::DeleteFailed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_drive_errors_to_stable_codes() {
        assert_eq!(DriveError::InvalidGrant.code(), "reconnect_required");
        assert_eq!(DriveError::UploadFailed.code(), "drive_upload_failed");
        assert_eq!(DriveError::RateLimited.code(), "drive_rate_limited");
    }

    #[test]
    fn upload_session_helpers_check_origin_and_range() {
        let base = Url::parse("https://www.googleapis.com/upload/drive/v3").expect("base");
        let good = base.join("/upload-session/abc").expect("good");
        assert!(same_origin(&good, &base));
        let bad = Url::parse("https://evil.example/upload-session/abc").expect("bad");
        assert!(!same_origin(&bad, &base));
        let other_scheme =
            Url::parse("http://www.googleapis.com/upload-session/abc").expect("http");
        assert!(!same_origin(&other_scheme, &base));
        assert_eq!(parse_range_end(Some("bytes=0-262143")), Some(262_143));
        assert_eq!(parse_range_end(Some("bytes=0-0")), Some(0));
        assert_eq!(parse_range_end(None), None);
        assert_eq!(parse_range_end(Some("bytes=*")), None);
        assert_eq!(parse_range_end(Some("items 0-10")), None);
    }

    #[test]
    fn refresh_token_encryption_is_bound_to_user_and_key() {
        let mut config = Config::test(Path::new("/tmp/ppipac-backup-test"));
        config.backup_token_key = Some(UserKey::new([11_u8; crypto::KEY_LEN]));
        let user = Uuid::new_v4();
        let other = Uuid::new_v4();
        let sealed = encrypt_refresh_token(&config, user, "refresh-secret").expect("seal");
        assert!(!sealed
            .windows("refresh-secret".len())
            .any(|window| window == b"refresh-secret"));
        assert_eq!(
            decrypt_refresh_token(&config, user, &sealed).expect("open"),
            "refresh-secret"
        );
        assert!(decrypt_refresh_token(&config, other, &sealed).is_err());
        let mut other_key = config.clone();
        other_key.backup_token_key = Some(UserKey::new([12_u8; crypto::KEY_LEN]));
        assert!(decrypt_refresh_token(&other_key, user, &sealed).is_err());
    }
}
