//! Per-user encrypted vault backups to each user's own Google Drive.
//!
//! The server mediates OAuth: each user links their own Google account with
//! the narrow `drive.file` scope, encrypted archive uploads go to their own
//! `ppipac-backups` folder, and nothing backup-related is kept on the server
//! beyond transient temp files removed when the upload finishes.
//!
//! Auto backup watches file modification times in `DATA/users/<username>/`
//! (`messages.db` + WAL, `vault.json`, `whatsapp/creds.enc`, per-account
//! `credentials.enc`). Changes persist a `dirty_since` marker, debounce 60 s
//! after the last change with a 5 min max wait, skip while the vault is locked,
//! and resume when it unlocks. Manual `POST /backup/drive/run` bypasses the
//! debounce. Uploads are serialized per user.

#![allow(dead_code)]

pub mod archive;
pub mod drive;
pub mod media;
mod media_crypto;
mod media_drive;
pub(crate) mod media_store;
#[cfg(test)]
mod migration_tests;
pub(crate) mod offload;
pub(crate) mod offload_store;
pub(crate) mod restore;
mod restore_files;
pub(crate) mod restore_store;
mod retention;
pub(crate) mod server_backup;

use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, UNIX_EPOCH};

use sha2::{Digest, Sha256};

use axum::body::{Body, Bytes};
use axum::extract::{Query, State};
use axum::http::header::{CACHE_CONTROL, LOCATION};
use axum::http::{HeaderValue, StatusCode};
use axum::response::Response;
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex as AsyncMutex;
use uuid::Uuid;

use crate::api::AuthUser;
use crate::config::Config;
use crate::crypto;
use crate::db::{DriveAccountRow, DriveBackupRow};
use crate::error::AppError;
use crate::models::{from_ms, now, now_ms, StorageMode, User};
use crate::state::AppState;
use crate::storage::UserPaths;

pub const DEBOUNCE_MS: i64 = 60_000;
pub const MAX_WAIT_MS: i64 = 5 * 60_000;
pub const AUTO_RETRY_MS: i64 = 60_000;
pub const OAUTH_STATE_TTL_MS: i64 = 10 * 60_000;
const WORKER_INTERVAL: Duration = Duration::from_secs(5);
const ACCESS_TOKEN_SKEW_SECS: u64 = 60;
/// Archives from before a restore are not pruned for this long after it.
const KEEP_AFTER_RESTORE_MS: i64 = 30 * 24 * 60 * 60 * 1000;
pub const DEFAULT_RETENTION_KEEP: i64 = 10;
pub const MAX_RETENTION_KEEP: i64 = 100;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Fingerprint {
    max_mtime_ms: i64,
    total_size: u64,
    files: usize,
    /// Content digest of the small credential/vault files, so same-size
    /// same-millisecond rewrites are still detected.
    small_digest: u64,
}

#[derive(Debug, Clone)]
struct WatchState {
    fingerprint: Fingerprint,
    last_change_ms: i64,
}

#[derive(Debug, Clone)]
struct CachedToken {
    access_token: String,
    /// `connected_at` of the link the token belongs to. A refresh that was
    /// under way while the user linked another Google account must not put
    /// its token in place of the new one.
    link: i64,
    expires_at_ms: i64,
}

/// Per-user in-memory backup state. Tokens live only here, never on disk.
#[derive(Default)]
pub struct BackupRuntime {
    locks: StdMutex<HashMap<Uuid, Arc<AsyncMutex<()>>>>,
    watches: StdMutex<HashMap<Uuid, WatchState>>,
    tokens: StdMutex<HashMap<Uuid, CachedToken>>,
    wake: tokio::sync::Notify,
    /// Worker of the per-file media backup.
    pub(crate) media: media::MediaRuntime,
}

impl BackupRuntime {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    pub fn wake_worker(&self) {
        self.wake.notify_one();
        self.media.wake.notify_one();
    }

    pub fn user_lock(&self, user_id: Uuid) -> Arc<AsyncMutex<()>> {
        let mut locks = self
            .locks
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        locks
            .entry(user_id)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    fn cached_token(&self, user_id: Uuid, link: i64) -> Option<CachedToken> {
        self.tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&user_id)
            .filter(|token| token.link == link)
            .cloned()
    }

    fn store_token(&self, user_id: Uuid, link: i64, access_token: String, expires_at_ms: i64) {
        self.tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .insert(
                user_id,
                CachedToken {
                    access_token,
                    link,
                    expires_at_ms,
                },
            );
    }

    fn clear_token(&self, user_id: Uuid) {
        self.tokens
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&user_id);
    }

    fn remove_watch(&self, user_id: Uuid) {
        self.watches
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .remove(&user_id);
    }
}

/* ------------------------------------------------------------------------- */
/* API types and routes                                                      */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
pub struct DriveBackupStatus {
    pub configured: bool,
    pub connected: bool,
    pub google_email: Option<String>,
    pub folder_id: Option<String>,
    pub last_backup_at: Option<DateTime<Utc>>,
    pub last_attempt_at: Option<DateTime<Utc>>,
    pub last_error_code: Option<String>,
    pub backup_count: u32,
    pub last_backup_size: Option<i64>,
    pub auto_enabled: bool,
    /// Old name of `media_enabled`, for apps released before it.
    pub include_media: bool,
    /// Media files are backed up one by one next to the archive.
    pub media_enabled: bool,
    pub retention_keep: i64,
    pub dirty: bool,
    pub prompt_dismissed: bool,
    /// Files are being deleted from Drive; the link ends when that is done.
    pub disconnecting: bool,
    /// A restore from Drive is active; the backup rests meanwhile.
    pub restoring: bool,
    pub media: media::MediaStatus,
    /// Old files that are kept only on Drive.
    pub offload: offload::OffloadStatus,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
pub struct ConnectRequest {
    pub return_to: Option<String>,
    /// Link even an account that does not have the files which are only on
    /// Drive.
    pub allow_other_account: bool,
}

#[derive(Debug, Serialize)]
pub struct ConnectResponse {
    pub auth_url: String,
}

#[derive(Debug, Serialize)]
pub struct DriveBackupFile {
    pub id: String,
    pub name: String,
    pub size: i64,
    pub sha256: Option<String>,
    pub created_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct DriveBackupList {
    pub backups: Vec<DriveBackupFile>,
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
pub struct DriveSettingsPatch {
    pub auto_enabled: Option<bool>,
    /// Old name of `media_enabled`, for apps released before it.
    pub include_media: Option<bool>,
    pub media_enabled: Option<bool>,
    pub retention_keep: Option<i64>,
    pub keep_old_only_on_drive: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct CallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/backup/drive/status", get(get_status))
        .route("/backup/drive/connect", post(connect))
        .route("/backup/drive/callback", get(callback))
        .route("/backup/drive/disconnect", post(disconnect))
        .route("/backup/drive/run", post(run_backup))
        .route("/backup/drive/backups", get(list_backups))
        .route("/backup/drive/settings", patch(patch_settings))
        .route("/backup/drive/media/pause", post(pause_media))
        .route("/backup/drive/media/resume", post(resume_media))
        .route("/backup/drive/media/retry", post(retry_media))
        .route("/backup/drive/media/errors", get(media_errors))
        .route("/backup/drive/prompt/dismiss", post(dismiss_prompt))
        .merge(restore::router())
        .merge(offload::router())
        .merge(server_backup::router())
}

fn ensure_encrypted(user: &User) -> Result<(), AppError> {
    if matches!(user.storage_mode, StorageMode::Encrypted) {
        Ok(())
    } else {
        Err(AppError::forbidden_code(
            "plain_mode_unsupported",
            "Drive backups are only available for encrypted vaults",
        ))
    }
}

fn ensure_drive_configured(config: &Config) -> Result<(), AppError> {
    if config.drive_configured() {
        Ok(())
    } else {
        Err(AppError::service_unavailable_code(
            "drive_not_configured",
            "Google Drive backups are not configured on this server",
        ))
    }
}

async fn status_for(state: &AppState, user_id: Uuid) -> Result<DriveBackupStatus, AppError> {
    let configured = state.config.drive_configured();
    let account = state.db.get_drive_account(user_id).await?;
    let (backup_count, last_backup_size) = state.db.drive_backup_summary(user_id).await?;
    let settings = state.db.drive_media_settings(user_id).await?;
    // Without a connection nothing is uploaded, whatever was chosen before.
    let media_enabled = account.is_some() && settings.media_enabled;
    let prompt_dismissed = settings.prompt_dismissed;
    let disconnecting = settings.disconnecting;
    let restoring = state.db.active_restore(user_id).await?.is_some();
    let media = media::status(state, user_id, account.as_ref(), &settings).await?;
    let offload = offload::status(state, user_id, account.as_ref(), &settings, restoring).await?;
    Ok(match account {
        Some(account) => DriveBackupStatus {
            configured,
            connected: account.token_present(),
            google_email: account.google_email,
            folder_id: account.folder_id,
            last_backup_at: account.last_backup_at.map(from_ms),
            last_attempt_at: account.last_attempt_at.map(from_ms),
            last_error_code: account.last_error_code,
            backup_count,
            last_backup_size,
            auto_enabled: account.auto_enabled,
            include_media: media_enabled,
            media_enabled,
            retention_keep: account.retention_keep,
            dirty: account.dirty_since.is_some(),
            prompt_dismissed,
            disconnecting,
            restoring,
            media,
            offload,
        },
        None => DriveBackupStatus {
            configured,
            connected: false,
            google_email: None,
            folder_id: None,
            last_backup_at: None,
            last_attempt_at: None,
            last_error_code: None,
            backup_count,
            last_backup_size,
            auto_enabled: true,
            include_media: false,
            media_enabled: false,
            retention_keep: DEFAULT_RETENTION_KEEP,
            dirty: false,
            prompt_dismissed,
            disconnecting,
            restoring,
            media,
            offload,
        },
    })
}

async fn get_status(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    ensure_encrypted(&session.user)?;
    Ok(Json(status_for(&state, session.user.id).await?))
}

async fn connect(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<ConnectRequest>,
) -> Result<Json<ConnectResponse>, AppError> {
    ensure_encrypted(&session.user)?;
    ensure_drive_configured(&state.config)?;
    ensure_not_disconnecting(&state, session.user.id).await?;
    let return_to = validate_return_to(&state.config, input.return_to.as_deref())?;

    let mut raw = [0_u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut raw);
    let state_token = crypto::b64url_encode_nopad(&raw);
    let state_hash = crypto::sha256(state_token.as_bytes());
    let now = now_ms();
    state
        .db
        .create_drive_oauth_state(
            &state_hash,
            session.user.id,
            &return_to,
            now + OAUTH_STATE_TTL_MS,
            now,
        )
        .await?;
    if input.allow_other_account {
        state.db.allow_other_drive_account(&state_hash).await?;
    }
    let auth_url = drive::build_auth_url(&state.config, &state_token)?;
    Ok(Json(ConnectResponse { auth_url }))
}

async fn callback(
    State(state): State<Arc<AppState>>,
    Query(query): Query<CallbackQuery>,
) -> Result<Response, AppError> {
    ensure_drive_configured(&state.config)?;
    let raw_state = query
        .state
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            AppError::bad_request_code("invalid_oauth_state", "missing or expired OAuth state")
        })?;
    let state_hash = crypto::sha256(raw_state.as_bytes());
    let now = now_ms();
    let Some(row) = state.db.consume_drive_oauth_state(&state_hash, now).await? else {
        return Err(AppError::bad_request_code(
            "invalid_oauth_state",
            "invalid or expired OAuth state",
        ));
    };
    let Some(user) = state.db.find_user_by_id(row.user_id).await? else {
        return Err(AppError::bad_request_code(
            "invalid_oauth_state",
            "invalid or expired OAuth state",
        ));
    };
    ensure_encrypted(&user)?;

    if query.error.is_some() {
        return redirect_response(&state.config, &row.return_to, "error", Some("oauth_denied"));
    }
    let Some(code) = query
        .code
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    else {
        return redirect_response(&state.config, &row.return_to, "error", Some("missing_code"));
    };
    if state.db.drive_media_settings(user.id).await?.disconnecting {
        // A new link now would mix with the deletion that is still running.
        return redirect_response(
            &state.config,
            &row.return_to,
            "error",
            Some("drive_disconnecting"),
        );
    }
    let token = match drive::exchange_oauth_code(&state.config, code).await {
        Ok(token) => token,
        Err(error) => {
            tracing::warn!(code = error.code(), "Google OAuth code exchange failed");
            return redirect_response(&state.config, &row.return_to, "error", Some("oauth_failed"));
        }
    };
    let Some(refresh_token) = token
        .refresh_token
        .as_deref()
        .filter(|value| !value.is_empty())
    else {
        return redirect_response(
            &state.config,
            &row.return_to,
            "error",
            Some("no_refresh_token"),
        );
    };

    let google_email = drive::fetch_google_email(&state.config, &token.access_token)
        .await
        .ok()
        .flatten();
    if !row.allow_other_account {
        let access = &token.access_token;
        match offload::is_same_drive(&state, user.id, access, google_email.as_deref()).await {
            Ok(true) => {}
            Ok(false) => {
                return redirect_response(
                    &state.config,
                    &row.return_to,
                    "error",
                    Some("other_google_account"),
                );
            }
            Err(error) => {
                tracing::warn!(
                    code = error.code(),
                    "could not look for files on Google Drive"
                );
                return redirect_response(
                    &state.config,
                    &row.return_to,
                    "error",
                    Some("oauth_failed"),
                );
            }
        }
    }
    let folder_id = match drive::ensure_folder(&state.config, &token.access_token, None).await {
        Ok(folder_id) => Some(folder_id),
        Err(error) => {
            // The token is valid; folder creation can retry on the first backup.
            tracing::warn!(
                code = error.code(),
                "Google Drive folder setup failed during connect"
            );
            None
        }
    };
    let encrypted = drive::encrypt_refresh_token(&state.config, user.id, refresh_token)?;
    let connected_at = now_ms();
    state
        .db
        .upsert_drive_account(
            user.id,
            google_email.as_deref(),
            &encrypted,
            folder_id.as_deref(),
            connected_at,
        )
        .await?;
    let expires_in = token.expires_in();
    cache_access_token(
        &state,
        user.id,
        connected_at,
        &token.access_token,
        expires_in,
    );
    state.backup.wake_worker();
    redirect_response(&state.config, &row.return_to, "connected", None)
}

#[derive(Debug, Deserialize, Default)]
#[serde(default)]
struct DisconnectRequest {
    remove_files: bool,
    /// The user knows that files are only on Drive and disconnects anyway.
    discard_offloaded: bool,
}

/// End the Drive link. Copies stay on Drive unless `remove_files` is set; then
/// the worker deletes them first and the link ends when it is done. Older
/// clients send no body.
async fn disconnect(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    body: Bytes,
) -> Result<Json<DriveBackupStatus>, AppError> {
    ensure_encrypted(&session.user)?;
    ensure_drive_configured(&state.config)?;
    let input: DisconnectRequest = if body.iter().all(u8::is_ascii_whitespace) {
        DisconnectRequest::default()
    } else {
        serde_json::from_slice(&body)
            .map_err(|_| AppError::bad_request("invalid disconnect request"))?
    };
    let user_id = session.user.id;
    let linked = state
        .db
        .get_drive_account(user_id)
        .await?
        .is_some_and(|account| account.token_present());
    if input.remove_files && linked {
        restore::ensure_not_restoring(&state, user_id).await?;
        let discard = input.discard_offloaded;
        if !state.db.set_drive_disconnecting(user_id, discard).await? {
            return Err(offload::only_on_drive(&state, user_id).await?);
        }
        state.backup.wake_worker();
    } else {
        if !unlink(&state, user_id, input.discard_offloaded).await? {
            return Err(offload::only_on_drive(&state, user_id).await?);
        }
        if state.db.active_restore(user_id).await?.is_some() {
            restore::announce(&state, user_id).await;
        }
    }
    Ok(Json(status_for(&state, user_id).await?))
}

/// `false`: files are only on Drive and the user did not give them up.
async fn unlink(
    state: &AppState,
    user_id: Uuid,
    discard_offloaded: bool,
) -> Result<bool, AppError> {
    let unlinked = state
        .db
        .delete_drive_account(user_id, discard_offloaded)
        .await?;
    if unlinked {
        state.backup.clear_token(user_id);
        state.backup.remove_watch(user_id);
    }
    Ok(unlinked)
}

async fn ensure_not_disconnecting(state: &AppState, user_id: Uuid) -> Result<(), AppError> {
    if state.db.drive_media_settings(user_id).await?.disconnecting {
        return Err(AppError::conflict_code(
            "drive_disconnecting",
            "backup files are being deleted from Google Drive",
        ));
    }
    Ok(())
}

/// Common checks of the endpoints that steer the media backup.
async fn linked_user(state: &AppState, user: &User) -> Result<Uuid, AppError> {
    ensure_encrypted(user)?;
    ensure_drive_configured(&state.config)?;
    if state.db.get_drive_account(user.id).await?.is_none() {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "connect Google Drive first",
        ));
    }
    Ok(user.id)
}

async fn pause_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    let user_id = linked_user(&state, &session.user).await?;
    state.db.set_drive_media_paused(user_id, true).await?;
    Ok(Json(status_for(&state, user_id).await?))
}

async fn resume_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    let user_id = linked_user(&state, &session.user).await?;
    state.db.set_drive_media_paused(user_id, false).await?;
    state.backup.wake_worker();
    Ok(Json(status_for(&state, user_id).await?))
}

async fn retry_media(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    let user_id = linked_user(&state, &session.user).await?;
    state.db.retry_drive_media(user_id, now_ms()).await?;
    let hold = state.db.drive_media_settings(user_id).await?.hold;
    // Google asked for a break; a button press does not shorten it.
    if hold != Some(media_store::Hold::RateLimited) {
        state.db.clear_drive_hold(user_id).await?;
    }
    state.backup.wake_worker();
    Ok(Json(status_for(&state, user_id).await?))
}

#[derive(Debug, Serialize)]
struct MediaErrorItem {
    media_id: Uuid,
    size: i64,
    code: String,
    at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
struct MediaErrorList {
    errors: Vec<MediaErrorItem>,
}

async fn media_errors(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<MediaErrorList>, AppError> {
    ensure_encrypted(&session.user)?;
    let user_id = session.user.id;
    let errors = if state.db.get_drive_account(user_id).await?.is_some() {
        state.db.drive_media_errors(user_id, 100).await?
    } else {
        Vec::new()
    };
    Ok(Json(MediaErrorList {
        errors: errors
            .into_iter()
            .map(|row| MediaErrorItem {
                media_id: row.media_id,
                size: row.size,
                code: row.code,
                at: from_ms(row.at),
            })
            .collect(),
    }))
}

async fn dismiss_prompt(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    ensure_encrypted(&session.user)?;
    state.db.dismiss_drive_prompt(session.user.id).await?;
    Ok(Json(status_for(&state, session.user.id).await?))
}

async fn patch_settings(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<DriveSettingsPatch>,
) -> Result<Json<DriveBackupStatus>, AppError> {
    ensure_encrypted(&session.user)?;
    ensure_drive_configured(&state.config)?;
    if let Some(keep) = input.retention_keep {
        if !(1..=MAX_RETENTION_KEEP).contains(&keep) {
            return Err(AppError::bad_request(
                "retention_keep must be between 1 and 100",
            ));
        }
    }
    let Some(account) = state.db.get_drive_account(session.user.id).await? else {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "connect Google Drive first",
        ));
    };
    if !account.token_present() {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "reconnect Google Drive first",
        ));
    }
    if let Some(keep_old) = input.keep_old_only_on_drive {
        offload::choose(&state, session.user.id, keep_old).await?;
    }
    state
        .db
        .set_drive_settings(
            session.user.id,
            input.auto_enabled,
            input.media_enabled.or(input.include_media),
            input.retention_keep,
        )
        .await?;
    state.backup.wake_worker();
    Ok(Json(status_for(&state, session.user.id).await?))
}

async fn run_backup(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<(StatusCode, Json<DriveBackupStatus>), AppError> {
    ensure_encrypted(&session.user)?;
    ensure_drive_configured(&state.config)?;
    let account = state
        .db
        .get_drive_account(session.user.id)
        .await?
        .ok_or_else(|| {
            AppError::conflict_code("drive_not_connected", "connect Google Drive first")
        })?;
    if !account.token_present() {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "reconnect Google Drive first",
        ));
    }
    ensure_not_disconnecting(&state, session.user.id).await?;
    let lock = state.backup.user_lock(session.user.id);
    let _guard = lock.lock().await;
    restore::ensure_not_restoring(&state, session.user.id).await?;
    let Some(key) = state.unlocks.peek_key(session.user.id) else {
        return Err(AppError::locked("vault is locked; unlock to back up"));
    };
    if let Err(error) = run_backup_job(&state, &session.user, key).await {
        tracing::debug!(code = error.code(), "manual Google Drive backup failed");
    }
    let status = status_for(&state, session.user.id).await?;
    Ok((StatusCode::ACCEPTED, Json(status)))
}

async fn list_backups(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupList>, AppError> {
    ensure_encrypted(&session.user)?;
    ensure_drive_configured(&state.config)?;
    let Some(account) = state.db.get_drive_account(session.user.id).await? else {
        return Ok(Json(DriveBackupList {
            backups: Vec::new(),
        }));
    };
    if !account.token_present() {
        return Ok(Json(DriveBackupList {
            backups: Vec::new(),
        }));
    }
    let folder_id = match ensure_folder_authed(&state, &account).await {
        Ok(folder_id) => {
            if account.folder_id.as_deref() != Some(folder_id.as_str()) {
                state
                    .db
                    .update_drive_folder(session.user.id, Some(&folder_id))
                    .await?;
            }
            folder_id
        }
        Err(error) => return Err(record_drive_failure(&state, &account, error).await),
    };
    let files = match list_authed(&state, &account, &folder_id).await {
        Ok(files) => files,
        Err(error) => return Err(record_drive_failure(&state, &account, error).await),
    };
    let local = state.db.list_drive_backup_records(session.user.id).await?;
    let local_by_id: HashMap<&str, &crate::db::DriveBackupRow> = local
        .iter()
        .map(|row| (row.drive_file_id.as_str(), row))
        .collect();
    // Other ppipac accounts may keep their archives in the same Google account.
    let own_tag = match state.unlocks.peek_key(session.user.id) {
        Some(key) => Some(media_crypto::MediaKeys::new(&key, &session.user.username).owner_tag()),
        None => {
            let settings = state.db.drive_media_settings(session.user.id).await?;
            settings.owner_tag
        }
    };
    let is_own = |file: &drive::DriveFileMeta| {
        let mark = |name: &str| file.app_properties.get(name);
        local_by_id.contains_key(file.id.as_str())
            || match mark(media_drive::PROP_OWNER) {
                Some(owner) => own_tag.as_ref() == Some(owner),
                // From before the owner mark; those carry the username.
                None => mark("ppipac_user") == Some(&session.user.username),
            }
    };
    let mut backups = Vec::with_capacity(files.len());
    for file in files.into_iter().filter(is_own) {
        let local_row = local_by_id.get(file.id.as_str()).copied();
        let created_at = file
            .created_time
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .map(|value| value.with_timezone(&Utc))
            .or_else(|| local_row.map(|row| from_ms(row.created_at)))
            .unwrap_or_else(now);
        let sha256 = file
            .app_properties
            .get("sha256")
            .cloned()
            .or_else(|| local_row.map(|row| row.sha256.clone()));
        let size = file
            .size
            .and_then(|size| i64::try_from(size).ok())
            .or_else(|| local_row.map(|row| row.size))
            .unwrap_or(0);
        backups.push(DriveBackupFile {
            id: file.id,
            name: file.name,
            size,
            sha256,
            created_at,
        });
    }
    Ok(Json(DriveBackupList { backups }))
}

/* ------------------------------------------------------------------------- */
/* Return-to allowlist and redirects                                         */
/* ------------------------------------------------------------------------- */

fn validate_return_to(config: &Config, raw: Option<&str>) -> Result<String, AppError> {
    let Some(raw) = raw else {
        return Ok("web".to_owned());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 512 {
        return Err(invalid_return_to());
    }
    let Ok(url) = url::Url::parse(trimmed) else {
        return Err(invalid_return_to());
    };
    if url.scheme() == "ppipac" {
        let host = url.host_str().unwrap_or_default();
        let path_ok = url.path().is_empty() || url.path() == "/";
        if matches!(host, "settings" | "backup")
            && path_ok
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
        {
            return Ok(format!("ppipac://{host}"));
        }
        return Err(invalid_return_to());
    }
    if matches!(url.scheme(), "http" | "https")
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
        && url.path() == "/app/settings"
    {
        let Ok(base) = url::Url::parse(&config.public_url) else {
            return Err(AppError::internal("invalid PUBLIC_URL"));
        };
        if url.scheme() == base.scheme()
            && url.host_str() == base.host_str()
            && url.port_or_known_default() == base.port_or_known_default()
        {
            return Ok("web".to_owned());
        }
    }
    Err(invalid_return_to())
}

fn invalid_return_to() -> AppError {
    AppError::bad_request_code(
        "invalid_return_to",
        "return_to must be the ppipac settings URL or a ppipac:// deep link",
    )
}

fn build_return_url(
    config: &Config,
    return_to: &str,
    result: &str,
    reason: Option<&str>,
) -> Result<String, AppError> {
    let base = match return_to {
        "web" => format!("{}/app/settings", config.public_url.trim_end_matches('/')),
        link if link == "ppipac://settings" || link == "ppipac://backup" => link.to_owned(),
        _ => format!("{}/app/settings", config.public_url.trim_end_matches('/')),
    };
    let mut url =
        url::Url::parse(&base).map_err(|_| AppError::internal("invalid backup return URL"))?;
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("drive", result);
        if let Some(reason) = reason {
            query.append_pair("reason", reason);
        }
    }
    Ok(url.to_string())
}

fn redirect_response(
    config: &Config,
    return_to: &str,
    result: &str,
    reason: Option<&str>,
) -> Result<Response, AppError> {
    let target = build_return_url(config, return_to, result, reason)?;
    let location =
        HeaderValue::from_str(&target).map_err(|_| AppError::internal("invalid redirect URL"))?;
    let mut response = Response::new(Body::empty());
    *response.status_mut() = StatusCode::FOUND;
    response.headers_mut().insert(LOCATION, location);
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

/* ------------------------------------------------------------------------- */
/* Worker: change detection, debounce, auto upload                           */
/* ------------------------------------------------------------------------- */

/// Remove leftover transient archives/snapshots from a crashed previous run.
/// Called at startup; the directory is private to the server and never holds
/// anything that must survive a restart.
pub fn cleanup_stale_temp(data_dir: &Path) {
    let tmp = data_dir.join("backup-tmp");
    if tmp.exists() {
        if let Err(error) = std::fs::remove_dir_all(&tmp) {
            tracing::debug!(error = %error, "could not clean stale backup temp dir");
        }
    }
}

pub fn spawn(state: &AppState) {
    media::spawn(state);
    let worker = Arc::new(state.detached());
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(WORKER_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = ticker.tick() => {}
                () = worker.backup.wake.notified() => {}
            }
            if let Err(error) = tick(&worker, now_ms()).await {
                tracing::debug!(code = error.code(), "Google Drive backup tick failed");
            }
        }
    });
}

/// One backup worker pass. Deterministic tests call this directly with a
/// chosen `now_ms`.
pub async fn tick(state: &AppState, now_ms: i64) -> Result<(), AppError> {
    let accounts = state.db.list_drive_accounts().await?;
    for account in accounts {
        if !account.token_present() {
            continue;
        }
        let Some(user) = state.db.find_user_by_id(account.user_id).await? else {
            continue;
        };
        if !matches!(user.storage_mode, StorageMode::Encrypted) {
            continue;
        }
        let Ok(paths) = UserPaths::new(&state.config.data_dir, &user.username) else {
            continue;
        };
        let fingerprint = scan_fingerprint(&paths);

        let mut dirty_since = account.dirty_since;
        let mut mark_dirty = false;
        let mut last_change_ms;
        {
            let mut watches = state
                .backup
                .watches
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            match watches.get_mut(&account.user_id) {
                Some(watch) => {
                    if watch.fingerprint != fingerprint {
                        watch.fingerprint = fingerprint.clone();
                        watch.last_change_ms = now_ms;
                        mark_dirty = true;
                    }
                    last_change_ms = watch.last_change_ms;
                }
                None => {
                    if dirty_since.is_none()
                        && fingerprint.files > 0
                        && fingerprint.max_mtime_ms > account.last_backup_at.unwrap_or(0)
                    {
                        mark_dirty = true;
                    }
                    let last_change = if let Some(dirty) = dirty_since {
                        dirty.max(fingerprint.max_mtime_ms)
                    } else if mark_dirty {
                        now_ms
                    } else {
                        fingerprint
                            .max_mtime_ms
                            .max(now_ms.saturating_sub(MAX_WAIT_MS))
                    };
                    last_change_ms = last_change;
                    watches.insert(
                        account.user_id,
                        WatchState {
                            fingerprint,
                            last_change_ms,
                        },
                    );
                }
            }
        }
        if mark_dirty {
            state.db.mark_drive_dirty(account.user_id, now_ms).await?;
            dirty_since = Some(dirty_since.unwrap_or(now_ms));
            let mut watches = state
                .backup
                .watches
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner);
            if let Some(watch) = watches.get_mut(&account.user_id) {
                if dirty_since == Some(now_ms) {
                    watch.last_change_ms = now_ms;
                }
                last_change_ms = watch.last_change_ms;
            }
        }

        if !account.auto_enabled {
            continue;
        }
        let Some(dirty) = dirty_since else {
            continue;
        };
        let debounce_ready = now_ms.saturating_sub(last_change_ms) >= DEBOUNCE_MS;
        let max_wait_ready = now_ms.saturating_sub(dirty) >= MAX_WAIT_MS;
        if !debounce_ready && !max_wait_ready {
            continue;
        }
        if let Some(last_attempt) = account.last_attempt_at {
            if account.last_error_code.is_some()
                && now_ms.saturating_sub(last_attempt) < AUTO_RETRY_MS
            {
                continue;
            }
        }
        // Never extend the idle unlock window from a background job.
        let Some(key) = state.unlocks.peek_key(account.user_id) else {
            continue;
        };
        let lock = state.backup.user_lock(account.user_id);
        let Ok(_guard) = lock.try_lock() else {
            continue;
        };
        if state.db.active_restore(account.user_id).await?.is_some() {
            continue;
        }
        if let Err(error) = run_backup_job(state, &user, key).await {
            tracing::debug!(code = error.code(), "auto Google Drive backup failed");
        }
    }
    Ok(())
}

fn scan_fingerprint(paths: &UserPaths) -> Fingerprint {
    let mut fingerprint = Fingerprint::default();
    // Sorted so the small-file digest is deterministic across ticks.
    let mut watched: Vec<(PathBuf, bool)> = vec![
        (paths.vault(), true),
        (paths.messages_db(), false),
        (paths.messages_db().with_file_name("messages.db-wal"), false),
        (paths.whatsapp_creds(), true),
    ];
    if let Ok(entries) = std::fs::read_dir(paths.accounts_dir()) {
        for entry in entries.flatten() {
            watched.push((entry.path().join("credentials.enc"), true));
        }
    }
    watched.sort_by(|left, right| left.0.cmp(&right.0));
    let mut hasher = Sha256::new();
    for (path, hash_content) in watched {
        let Ok(metadata) = std::fs::metadata(&path) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        fingerprint.files += 1;
        fingerprint.total_size = fingerprint.total_size.saturating_add(metadata.len());
        if let Ok(modified) = metadata.modified() {
            if let Ok(duration) = modified.duration_since(UNIX_EPOCH) {
                let millis = i64::try_from(duration.as_millis()).unwrap_or(i64::MAX);
                if millis > fingerprint.max_mtime_ms {
                    fingerprint.max_mtime_ms = millis;
                }
            }
        }
        if hash_content {
            hasher.update(path.to_string_lossy().as_bytes());
            if let Ok(mut file) = File::open(&path) {
                let mut buffer = vec![0_u8; 8192];
                loop {
                    match file.read(&mut buffer) {
                        Ok(0) | Err(_) => break,
                        Ok(read) => hasher.update(&buffer[..read]),
                    }
                }
            }
        }
    }
    let digest = hasher.finalize();
    let mut small = [0_u8; 8];
    small.copy_from_slice(&digest[..8]);
    fingerprint.small_digest = u64::from_le_bytes(small);
    fingerprint
}

/* ------------------------------------------------------------------------- */
/* Backup job                                                                */
/* ------------------------------------------------------------------------- */

/// Result of a successful backup archive upload. When legacy server snapshots
/// existed, they were only deleted after this fresh archive was verified on
/// Drive and in `drive_backups`.
#[derive(Debug, Clone)]
pub(super) struct BackupJobSuccess {
    pub drive_file_id: String,
    pub moved_files: usize,
    pub moved_bytes: u64,
}

#[derive(Debug)]
pub(super) enum BackupJobError {
    Failed(AppError),
    VerifyFailed,
}

impl BackupJobError {
    pub(super) fn code(&self) -> &'static str {
        match self {
            Self::Failed(error) => error.code(),
            Self::VerifyFailed => "verify_failed",
        }
    }
}

/// Verify that a freshly uploaded archive is on Drive with the same size and
/// SHA-256, and that the local `drive_backups` metadata row records it.
async fn verify_fresh_backup(
    state: &AppState,
    account: &DriveAccountRow,
    folder_id: &str,
    uploaded: &drive::UploadedFile,
    archive: &archive::TempArchive,
    recorded_size: i64,
) -> Result<bool, AppError> {
    let files = match list_authed(state, account, folder_id).await {
        Ok(files) => files,
        Err(error) => {
            tracing::debug!(
                code = error.code(),
                "could not verify fresh archive on Drive"
            );
            return Ok(false);
        }
    };
    let Some(metadata) = files.into_iter().find(|file| file.id == uploaded.id) else {
        return Ok(false);
    };
    let drive_ok = metadata.size == Some(archive.size)
        && metadata.app_properties.get("sha256").map(String::as_str)
            == Some(archive.sha256.as_str())
        && metadata
            .app_properties
            .get("ppipac_kind")
            .map(String::as_str)
            == Some("vault-backup");
    if !drive_ok {
        return Ok(false);
    }
    let records = state.db.list_drive_backup_records(account.user_id).await?;
    let recorded = records.iter().any(|row| {
        row.drive_file_id == uploaded.id
            && row.size == recorded_size
            && row.sha256 == archive.sha256
    });
    Ok(recorded)
}

pub(super) async fn run_backup_job(
    state: &AppState,
    user: &User,
    key: crypto::UserKey,
) -> Result<BackupJobSuccess, BackupJobError> {
    ensure_drive_configured(&state.config).map_err(BackupJobError::Failed)?;
    let Some(account) = state
        .db
        .get_drive_account(user.id)
        .await
        .map_err(BackupJobError::Failed)?
    else {
        return Err(BackupJobError::Failed(AppError::conflict_code(
            "drive_not_connected",
            "connect Google Drive first",
        )));
    };
    if !account.token_present() {
        return Err(BackupJobError::Failed(AppError::conflict_code(
            "drive_not_connected",
            "reconnect Google Drive first",
        )));
    }
    // Checked under the user lock, which the deletion takes as well.
    ensure_not_disconnecting(state, user.id)
        .await
        .map_err(BackupJobError::Failed)?;
    let watched_paths = UserPaths::new(&state.config.data_dir, &user.username).ok();
    let pre_backup_fingerprint = watched_paths.as_ref().map(scan_fingerprint);
    let archive = match archive::build_archive_file(&state.config, user, &key).await {
        Ok(archive) => archive,
        Err(error) => {
            let _ = state
                .db
                .record_drive_attempt_error(user.id, now_ms(), "archive_failed")
                .await;
            return Err(BackupJobError::Failed(error));
        }
    };
    let owner_tag = media_crypto::MediaKeys::new(&key, &user.username).owner_tag();
    state
        .db
        .set_drive_owner_tag(user.id, &owner_tag)
        .await
        .map_err(BackupJobError::Failed)?;
    // Google sees the name; it says nothing about whose archive it is.
    let archive_name = format!("ppipac-{}.ppbak", Uuid::new_v4().simple());

    let folder_id = match ensure_folder_authed(state, &account).await {
        Ok(folder_id) => {
            if account.folder_id.as_deref() != Some(folder_id.as_str()) {
                state
                    .db
                    .update_drive_folder(user.id, Some(&folder_id))
                    .await
                    .map_err(BackupJobError::Failed)?;
            }
            folder_id
        }
        Err(error) => {
            return Err(BackupJobError::Failed(
                record_drive_failure(state, &account, error).await,
            ))
        }
    };
    let uploaded = match upload_authed(
        state,
        &account,
        &folder_id,
        &archive_name,
        &archive,
        &owner_tag,
    )
    .await
    {
        Ok(uploaded) => uploaded,
        Err(error) => {
            return Err(BackupJobError::Failed(
                record_drive_failure(state, &account, error).await,
            ))
        }
    };
    let stored_name = if uploaded.name.is_empty() {
        archive_name.clone()
    } else {
        uploaded.name.clone()
    };
    let now = now_ms();
    let size = i64::try_from(archive.size).unwrap_or(i64::MAX);
    state
        .db
        .record_drive_backup_success(
            user.id,
            &uploaded.id,
            &stored_name,
            size,
            &archive.sha256,
            archive.contents.messages,
            now,
        )
        .await
        .map_err(BackupJobError::Failed)?;
    // Advance the watch baseline to the pre-snapshot fingerprint so this job's
    // own snapshot/upload activity never re-dirties the user, while any change
    // arriving during or after the backup is still detected on the next tick.
    if let Some(fingerprint) = pre_backup_fingerprint {
        let mut watches = state
            .backup
            .watches
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        watches.insert(
            user.id,
            WatchState {
                fingerprint,
                last_change_ms: now,
            },
        );
    }

    // Legacy server backups may only go away after a fresh archive is verified
    // on Drive and present in the local metadata table.
    let pending = server_backup::snapshots_for(state, user).map_err(BackupJobError::Failed)?;
    let (moved_files, moved_bytes) = if pending.is_empty() {
        (0, 0)
    } else {
        let verified = verify_fresh_backup(state, &account, &folder_id, &uploaded, &archive, size)
            .await
            .map_err(BackupJobError::Failed)?;
        if !verified {
            return Err(BackupJobError::VerifyFailed);
        }
        server_backup::delete_snapshots(state, user).map_err(BackupJobError::Failed)?
    };

    // Retention is best effort after a successful upload; the new backup is
    // always kept even if listing/deleting older files fails.
    if let Err(error) = apply_retention(
        state,
        &account,
        &folder_id,
        &uploaded.id,
        &owner_tag,
        &archive,
    )
    .await
    {
        tracing::debug!(code = error.code(), "Google Drive backup retention failed");
    }
    Ok(BackupJobSuccess {
        drive_file_id: uploaded.id,
        moved_files,
        moved_bytes,
    })
}

fn cache_access_token(
    state: &AppState,
    user_id: Uuid,
    link: i64,
    access_token: &str,
    expires_in: u64,
) {
    keep_token(&state.backup, user_id, link, access_token, expires_in);
}

fn keep_token(
    backup: &BackupRuntime,
    user_id: Uuid,
    link: i64,
    access_token: &str,
    expires_in: u64,
) {
    let ttl = expires_in.saturating_sub(ACCESS_TOKEN_SKEW_SECS).max(1);
    let expires_at =
        now_ms().saturating_add(i64::try_from(ttl.saturating_mul(1000)).unwrap_or(i64::MAX));
    backup.store_token(user_id, link, access_token.to_owned(), expires_at);
}

async fn access_token(
    state: &AppState,
    account: &DriveAccountRow,
    force_refresh: bool,
) -> Result<String, drive::DriveError> {
    current_token(&state.config, &state.backup, account, force_refresh).await
}

/// Also for those who have no [`AppState`].
async fn current_token(
    config: &Config,
    backup: &BackupRuntime,
    account: &DriveAccountRow,
    force_refresh: bool,
) -> Result<String, drive::DriveError> {
    let now = now_ms();
    if !force_refresh {
        if let Some(cached) = backup.cached_token(account.user_id, account.connected_at) {
            if cached.expires_at_ms > now {
                return Ok(cached.access_token);
            }
        }
    }
    let refresh_token =
        drive::decrypt_refresh_token(config, account.user_id, &account.refresh_token_enc)?;
    let response = drive::refresh_access_token(config, &refresh_token).await?;
    keep_token(
        backup,
        account.user_id,
        account.connected_at,
        &response.access_token,
        response.expires_in(),
    );
    Ok(response.access_token)
}

async fn record_drive_failure(
    state: &AppState,
    account: &DriveAccountRow,
    error: drive::DriveError,
) -> AppError {
    let user_id = account.user_id;
    let now = now_ms();
    if matches!(
        error,
        drive::DriveError::InvalidGrant
            | drive::DriveError::Unauthorized
            | drive::DriveError::AuthFailed
    ) {
        state.backup.clear_token(user_id);
    }
    if matches!(error, drive::DriveError::InvalidGrant) {
        if let Err(db_error) = state
            .db
            .clear_drive_token_invalid(user_id, &account.refresh_token_enc, now)
            .await
        {
            tracing::debug!(error = %db_error, "could not clear invalid Google Drive token");
        }
    } else if let Err(db_error) = state
        .db
        .record_drive_attempt_error(user_id, now, error.code())
        .await
    {
        tracing::debug!(error = %db_error, "could not record Google Drive error");
    }
    tracing::debug!(code = error.code(), "Google Drive backup request failed");
    AppError::bad_gateway_code(error.code(), "Google Drive request failed")
}

async fn ensure_folder_authed(
    state: &AppState,
    account: &DriveAccountRow,
) -> Result<String, drive::DriveError> {
    let token = access_token(state, account, false).await?;
    match drive::ensure_folder(&state.config, &token, account.folder_id.as_deref()).await {
        Err(drive::DriveError::Unauthorized) => {
            let token = access_token(state, account, true).await?;
            drive::ensure_folder(&state.config, &token, account.folder_id.as_deref()).await
        }
        other => other,
    }
}

async fn upload_authed(
    state: &AppState,
    account: &DriveAccountRow,
    folder_id: &str,
    archive_name: &str,
    archive: &archive::TempArchive,
    owner_tag: &str,
) -> Result<drive::UploadedFile, drive::DriveError> {
    let metadata = drive::UploadMetadata {
        name: archive_name,
        username: &archive.header.username,
        includes_media: archive.header.includes_media,
        sha256: &archive.sha256,
    };
    let token = access_token(state, account, false).await?;
    match drive::upload_owned_archive(
        &state.config,
        &token,
        folder_id,
        &archive.path,
        archive.size,
        metadata,
        Some(owner_tag),
    )
    .await
    {
        Err(drive::DriveError::Unauthorized) => {
            let token = access_token(state, account, true).await?;
            drive::upload_owned_archive(
                &state.config,
                &token,
                folder_id,
                &archive.path,
                archive.size,
                metadata,
                Some(owner_tag),
            )
            .await
        }
        other => other,
    }
}

async fn list_authed(
    state: &AppState,
    account: &DriveAccountRow,
    folder_id: &str,
) -> Result<Vec<drive::DriveFileMeta>, drive::DriveError> {
    let token = access_token(state, account, false).await?;
    match drive::list_backups(&state.config, &token, folder_id).await {
        Err(drive::DriveError::Unauthorized) => {
            let token = access_token(state, account, true).await?;
            drive::list_backups(&state.config, &token, folder_id).await
        }
        other => other,
    }
}

async fn delete_authed(
    state: &AppState,
    account: &DriveAccountRow,
    file_id: &str,
) -> Result<(), drive::DriveError> {
    let token = access_token(state, account, false).await?;
    match drive::delete_file(&state.config, &token, file_id).await {
        Err(drive::DriveError::Unauthorized) => {
            let token = access_token(state, account, true).await?;
            drive::delete_file(&state.config, &token, file_id).await
        }
        other => other,
    }
}

async fn apply_retention(
    state: &AppState,
    account: &DriveAccountRow,
    folder_id: &str,
    uploaded_id: &str,
    owner_tag: &str,
    archive: &archive::TempArchive,
) -> Result<(), drive::DriveError> {
    // Several ppipac accounts may share one Google account and folder; only
    // archives of this one may be counted and deleted.
    let mut files = list_authed(state, account, folder_id).await?;
    files.retain(|file| {
        file.app_properties
            .get(media_drive::PROP_OWNER)
            .is_some_and(|owner| owner == owner_tag)
    });
    // Without the records it is not known which archives are worth more.
    let records: HashMap<String, DriveBackupRow> = state
        .db
        .list_drive_backup_records(account.user_id)
        .await
        .map_err(|_| drive::DriveError::DeleteFailed)?
        .into_iter()
        .map(|row| (row.drive_file_id.clone(), row))
        .collect();
    let failed = |_| drive::DriveError::DeleteFailed;
    if state
        .db
        .active_restore(account.user_id)
        .await
        .map_err(failed)?
        .is_some()
    {
        return Ok(());
    }
    // Whoever restored the wrong backup must be able to do it again.
    let restored_at = state
        .db
        .drive_restored_at(account.user_id)
        .await
        .map_err(failed)?
        .filter(|at| now_ms().saturating_sub(*at) < KEEP_AFTER_RESTORE_MS);
    let old: Vec<retention::Archive> = files
        .iter()
        .filter(|file| file.id != uploaded_id)
        .map(|file| {
            let record = records.get(&file.id);
            let created_time = file
                .created_time
                .as_deref()
                .and_then(|time| DateTime::parse_from_rfc3339(time).ok())
                .map(|time| time.timestamp_millis());
            let includes_media = file
                .app_properties
                .get("includes_media")
                .is_some_and(|value| value == "true");
            retention::Archive {
                id: &file.id,
                created_at: created_time,
                recorded_at: record.map(|row| row.created_at),
                messages: record.and_then(|row| row.messages),
                // Archives with files inside say nothing about the messages.
                size: file.size.filter(|_| !includes_media),
            }
        })
        .collect();
    let newest = retention::Newest {
        messages: archive.contents.messages,
        db_created_at: archive.contents.created_at,
        size: archive.size,
    };
    let from_before_the_restore = |id: &str| {
        restored_at.is_some_and(|restored_at| {
            old.iter()
                .find(|archive| archive.id == id)
                .and_then(|archive| archive.created_at)
                .is_none_or(|created_at| created_at <= restored_at)
        })
    };
    for id in retention::to_delete(&old, newest, account.retention_keep, now_ms()) {
        if from_before_the_restore(id) {
            continue;
        }
        delete_authed(state, account, id).await?;
        if let Err(error) = state
            .db
            .delete_drive_backup_record(account.user_id, id)
            .await
        {
            tracing::debug!(error = %error, "could not delete local backup record");
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn return_to_allowlist_rejects_open_redirects() {
        let config = Config::test(Path::new("/tmp/ppipac-return-test"));
        assert_eq!(validate_return_to(&config, None).expect("default"), "web");
        assert_eq!(
            validate_return_to(
                &config,
                Some("http://127.0.0.1:0/app/settings?drive=connected")
            )
            .expect("web"),
            "web"
        );
        assert_eq!(
            validate_return_to(&config, Some("ppipac://settings")).expect("deep"),
            "ppipac://settings"
        );
        for bad in [
            "https://evil.example/app/settings",
            "http://127.0.0.1:0/app/settings#frag",
            "http://user@127.0.0.1:0/app/settings",
            "ppipac://settings/evil",
            "javascript:alert(1)",
            "",
        ] {
            assert!(
                validate_return_to(&config, Some(bad)).is_err(),
                "{bad} should be rejected"
            );
        }
    }

    #[test]
    fn return_url_uses_static_reason_only() {
        let config = Config::test(Path::new("/tmp/ppipac-return-test"));
        let url = build_return_url(&config, "web", "error", Some("oauth_failed")).expect("url");
        assert_eq!(
            url,
            "http://127.0.0.1:0/app/settings?drive=error&reason=oauth_failed"
        );
        let deep = build_return_url(&config, "ppipac://settings", "connected", None).expect("url");
        assert_eq!(deep, "ppipac://settings?drive=connected");
    }

    #[test]
    fn stale_temp_cleanup_removes_leftover_jobs() {
        let dir = tempfile::tempdir().expect("tempdir");
        let job = dir.path().join("backup-tmp").join("job-crashed");
        std::fs::create_dir_all(&job).expect("job dir");
        std::fs::write(job.join("messages.db"), b"plaintext leftover").expect("leftover");
        cleanup_stale_temp(dir.path());
        assert!(!dir.path().join("backup-tmp").exists());
    }
}

#[cfg(test)]
#[path = "integration.rs"]
mod integration;
