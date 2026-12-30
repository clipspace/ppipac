//! Legacy server-hosted message database snapshots.
//!
//! Backups live only on the user's Google Drive. Older servers created
//! `messages.db.bak-<ms>` files next to the live database before a LID merge;
//! those files are still handled here so each user can move the pending set
//! into a verified fresh Drive archive or explicitly delete it. No new server
//! snapshot is ever created.

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::UNIX_EPOCH;

use axum::body::Bytes;
use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{restore, run_backup_job, BackupJobError};
use crate::api::AuthUser;
use crate::error::AppError;
use crate::models::StorageMode;
use crate::state::AppState;
use crate::storage::UserPaths;

const PREFIX: &str = "messages.db.bak-";

pub(super) fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/backup/server/status", get(get_status))
        .route("/backup/server/move", post(move_backups))
        .route("/backup/server/delete", post(delete_backups))
}

#[derive(Debug, Clone)]
struct SnapshotFile {
    name: String,
    path: PathBuf,
    size_bytes: u64,
    modified: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct ServerBackupFile {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: DateTime<Utc>,
}

#[derive(Debug, Serialize)]
pub struct ServerBackupStatus {
    pub pending: bool,
    pub files: Vec<ServerBackupFile>,
    pub total_bytes: u64,
    pub drive_configured: bool,
    pub drive_connected: bool,
    pub can_move: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault_locked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plain_mode: Option<bool>,
}

#[derive(Debug, Serialize)]
pub struct ServerBackupMoveResult {
    pub moved_files: usize,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drive_backup_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ServerBackupDeleteResult {
    pub deleted_files: usize,
    pub bytes: u64,
}

#[derive(Debug, Deserialize, Default)]
struct DeleteRequest {
    confirm: Option<bool>,
}

fn is_legacy_snapshot_name(name: &str) -> bool {
    name.strip_prefix(PREFIX).is_some_and(|suffix| {
        !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit())
    })
}

fn user_paths(state: &AppState, username: &str) -> Result<UserPaths, AppError> {
    UserPaths::new(&state.config.data_dir, username)
        .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))
}

fn list_snapshots(paths: &UserPaths) -> Result<Vec<SnapshotFile>, AppError> {
    let dir = paths.root();
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(AppError::internal(format_args!("read user dir: {error}"))),
    };
    let mut files = Vec::new();
    for entry in entries {
        let entry =
            entry.map_err(|error| AppError::internal(format_args!("read user dir: {error}")))?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if !is_legacy_snapshot_name(name) {
            continue;
        }
        let file_type = entry
            .file_type()
            .map_err(|error| AppError::internal(format_args!("stat legacy backup: {error}")))?;
        // Only regular files directly in the user's directory; never follow a
        // symlink or descend into a subdirectory.
        if !file_type.is_file() {
            continue;
        }
        let metadata = match entry.metadata() {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            Err(error) => {
                return Err(AppError::internal(format_args!(
                    "stat legacy backup: {error}"
                )))
            }
        };
        let modified = metadata
            .modified()
            .map(DateTime::<Utc>::from)
            .unwrap_or_else(|_| DateTime::<Utc>::from(UNIX_EPOCH));
        files.push(SnapshotFile {
            name: name.to_owned(),
            path: entry.path(),
            size_bytes: metadata.len(),
            modified,
        });
    }
    files.sort_by(|left, right| left.name.cmp(&right.name));
    Ok(files)
}

pub(crate) fn snapshots_for(
    state: &AppState,
    user: &crate::models::User,
) -> Result<Vec<(String, u64)>, AppError> {
    let paths = user_paths(state, &user.username)?;
    Ok(list_snapshots(&paths)?
        .into_iter()
        .map(|file| (file.name, file.size_bytes))
        .collect())
}

pub(super) fn delete_snapshots(
    state: &AppState,
    user: &crate::models::User,
) -> Result<(usize, u64), AppError> {
    let paths = user_paths(state, &user.username)?;
    let files = list_snapshots(&paths)?;
    let mut deleted = 0;
    let mut bytes = 0_u64;
    for file in files {
        match fs::remove_file(&file.path) {
            Ok(()) => {
                deleted += 1;
                bytes = bytes.saturating_add(file.size_bytes);
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(AppError::internal(format_args!(
                    "delete legacy backup: {error}"
                )))
            }
        }
    }
    Ok((deleted, bytes))
}

async fn get_status(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<ServerBackupStatus>, AppError> {
    let paths = user_paths(&state, &session.user.username)?;
    let snapshots = list_snapshots(&paths)?;
    let drive_configured = state.config.drive_configured();
    let account = state.db.get_drive_account(session.user.id).await?;
    let drive_connected = account
        .as_ref()
        .is_some_and(|account| account.token_present());
    let plain_mode = matches!(session.user.storage_mode, StorageMode::Plain);
    let vault_locked = !plain_mode && state.unlocks.peek_key(session.user.id).is_none();
    let can_move = drive_configured && drive_connected && !plain_mode && !vault_locked;
    let total_bytes = snapshots
        .iter()
        .fold(0_u64, |total, file| total.saturating_add(file.size_bytes));
    let files: Vec<ServerBackupFile> = snapshots
        .into_iter()
        .map(|file| ServerBackupFile {
            name: file.name,
            size_bytes: file.size_bytes,
            modified_at: file.modified,
        })
        .collect();
    Ok(Json(ServerBackupStatus {
        pending: !files.is_empty(),
        files,
        total_bytes,
        drive_configured,
        drive_connected,
        can_move,
        vault_locked: Some(vault_locked),
        plain_mode: Some(plain_mode),
    }))
}

fn move_preconditions(state: &AppState, user: &crate::models::User) -> Result<(), AppError> {
    if !matches!(user.storage_mode, StorageMode::Encrypted) {
        return Err(AppError::conflict_code(
            "plain_mode_unsupported",
            "Google Drive backups are only available for encrypted vaults",
        ));
    }
    if !state.config.drive_configured() {
        return Err(AppError::conflict_code(
            "drive_not_configured",
            "Google Drive backups are not configured on this server",
        ));
    }
    if state.unlocks.peek_key(user.id).is_none() {
        return Err(AppError::conflict_code(
            "vault_locked",
            "vault is locked; unlock to move server backups",
        ));
    }
    Ok(())
}

fn map_move_failure(error: BackupJobError) -> AppError {
    match error {
        BackupJobError::VerifyFailed => AppError::bad_gateway_code(
            "verify_failed",
            "the fresh Google Drive archive could not be verified; server backups were kept",
        ),
        BackupJobError::Failed(error) => {
            tracing::debug!(code = error.code(), "moving legacy server backups failed");
            AppError::bad_gateway_code(
                "upload_failed",
                "could not upload a fresh archive to Google Drive; server backups were kept",
            )
        }
    }
}

async fn move_backups(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<ServerBackupMoveResult>, AppError> {
    move_preconditions(&state, &session.user)?;
    let paths = user_paths(&state, &session.user.username)?;
    if list_snapshots(&paths)?.is_empty() {
        return Err(AppError::conflict_code(
            "no_pending_backup",
            "there is no legacy server backup to move",
        ));
    }
    let lock = state.backup.user_lock(session.user.id);
    let _guard = lock.lock().await;
    // Recheck everything under the per-user lock so concurrent moves share one
    // upload and only the first one can delete a non-empty set.
    move_preconditions(&state, &session.user)?;
    let account = state.db.get_drive_account(session.user.id).await?;
    if !account
        .as_ref()
        .is_some_and(|account| account.token_present())
    {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "connect Google Drive first",
        ));
    }
    if list_snapshots(&paths)?.is_empty() {
        return Err(AppError::conflict_code(
            "no_pending_backup",
            "there is no legacy server backup to move",
        ));
    }
    restore::ensure_not_restoring(&state, session.user.id).await?;
    let key = state.unlocks.peek_key(session.user.id).ok_or_else(|| {
        AppError::conflict_code(
            "vault_locked",
            "vault is locked; unlock to move server backups",
        )
    })?;
    let outcome = run_backup_job(&state, &session.user, key)
        .await
        .map_err(map_move_failure)?;
    Ok(Json(ServerBackupMoveResult {
        moved_files: outcome.moved_files,
        bytes: outcome.moved_bytes,
        drive_backup_id: Some(outcome.drive_file_id),
    }))
}

async fn delete_backups(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    body: Bytes,
) -> Result<Json<ServerBackupDeleteResult>, AppError> {
    let confirm_required = || {
        AppError::bad_request_code(
            "confirm_required",
            "deleting server backups requires {\"confirm\":true}",
        )
    };
    if body.iter().all(u8::is_ascii_whitespace) {
        return Err(confirm_required());
    }
    let input: DeleteRequest = serde_json::from_slice(&body)
        .map_err(|_| AppError::bad_request("invalid delete request"))?;
    if input.confirm != Some(true) {
        return Err(confirm_required());
    }
    let lock = state.backup.user_lock(session.user.id);
    let _guard = lock.lock().await;
    let (deleted_files, bytes) = delete_snapshots(&state, &session.user)?;
    Ok(Json(ServerBackupDeleteResult {
        deleted_files,
        bytes,
    }))
}

/// Best-effort auto-move after a vault unlock. If no fresh archive can be
/// uploaded or verified, the files stay pending for the user to move/delete.
/// The per-user backup lock is taken with `try_lock`, so an unlock never runs a
/// second concurrent move while a manual move or backup job is already working.
pub(crate) async fn auto_move_after_unlock(state: &AppState, user_id: Uuid) {
    let Ok(Some(user)) = state.db.find_user_by_id(user_id).await else {
        return;
    };
    if !matches!(user.storage_mode, StorageMode::Encrypted) || !state.config.drive_configured() {
        return;
    }
    let Ok(account) = state.db.get_drive_account(user_id).await else {
        return;
    };
    if !account.is_some_and(|account| account.token_present()) {
        return;
    }
    let Ok(paths) = user_paths(state, &user.username) else {
        return;
    };
    let Ok(snapshots) = list_snapshots(&paths) else {
        return;
    };
    if snapshots.is_empty() {
        return;
    }
    let Ok(active) = state.db.active_restore(user_id).await else {
        return;
    };
    if active.is_some() {
        return;
    }
    let lock = state.backup.user_lock(user_id);
    let Ok(_guard) = lock.try_lock() else {
        return;
    };
    // Recheck under the lock; a concurrent move or job may have finished.
    if !state.config.drive_configured() {
        return;
    }
    let Ok(Some(account)) = state.db.get_drive_account(user_id).await else {
        return;
    };
    if !account.token_present() {
        return;
    }
    let Some(key) = state.unlocks.peek_key(user_id) else {
        return;
    };
    let Ok(snapshots) = list_snapshots(&paths) else {
        return;
    };
    if snapshots.is_empty() {
        return;
    }
    if let Err(error) = run_backup_job(state, &user, key).await {
        tracing::debug!(
            code = error.code(),
            "auto-move of legacy server backups failed; files stay pending"
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_exact_legacy_snapshot_names_match() {
        for good in [
            "messages.db.bak-0",
            "messages.db.bak-1",
            "messages.db.bak-1700000000000",
        ] {
            assert!(is_legacy_snapshot_name(good), "{good}");
        }
        for bad in [
            "messages.db.bak-",
            "messages.db.bak-x",
            "messages.db.bak-1.tmp",
            "messages.db.bak--1",
            "messages.db.bak-1/../x",
            "../messages.db.bak-1",
            "messages.db",
            "messages.db.bak-1-wal",
        ] {
            assert!(!is_legacy_snapshot_name(bad), "{bad}");
        }
    }
}
