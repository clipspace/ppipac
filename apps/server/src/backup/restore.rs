//! Restore of an account from the user's own Google Drive.
//!
//! The API is described in `docs/API.md`. One restore goes through four
//! phases, each written down before it begins:
//!
//! 1. `downloading`: the archive goes to a private file under
//!    `DATA/restore/<restore id>/`.
//! 2. `checking`: it is unpacked next to that, checked, and brought up to the
//!    schema of this version. The account has not been touched so far.
//! 3. `switching`: with the account's database closed, the user's directory
//!    moves aside and the new one takes its place. Two renames on one file
//!    system; [`settle_switch`] knows from what is there how far it got, after
//!    an error as well as after a crash.
//! 4. `files`: the account is in use again while [`super::restore_files`]
//!    brings the media back one by one.
//!
//! The backup of the account rests as long as a restore is active, so nothing
//! is uploaded, pruned or deleted on Drive in the meantime.
//!
//! The server gets the key (DEK) of the backup from the client, like for
//! unlocking, and never the password or PIN. Credentials of linked networks
//! are not taken from the archive: a session that runs on two servers breaks,
//! and those linked here must stay linked.

use std::collections::HashSet;
use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use futures_util::{StreamExt, TryStreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;
use uuid::Uuid;

use super::archive::{self, ArchiveError, ParsedHeader};
use super::media::{authed, Clock, Ctx, PART_BYTES};
use super::media_crypto::MediaKeys;
use super::media_drive::{self, CallError, RemoteFile};
use super::restore_store::{FileState, NewRestore, Phase, RestoreRow};
use super::{ensure_drive_configured, ensure_encrypted, ensure_not_disconnecting};
use crate::api::AuthUser;
use crate::auth;
use crate::crypto::{self, UserKey};
use crate::db::{Database, DriveAccountRow};
use crate::error::AppError;
use crate::models::{from_ms, now_ms, Source, StorageMode, User, Vault};
use crate::state::AppState;
use crate::storage::{self, StorageManager, UserPaths};

/// How long the replaced data stays on the server.
const KEEP_PREVIOUS: i64 = 7 * 24 * 60 * 60 * 1000;
/// Archives looked at for the list; the newest ones.
const LISTED: usize = 60;
const LIST_PARALLEL: usize = 6;
/// Enough for the header of any archive ppipac ever wrote.
const FIRST_LOOK: usize = 8 * 1024;
/// Failures in a row until the download is given up (about 15 minutes).
const DOWNLOAD_ATTEMPTS: u32 = 20;
const MAX_WAIT: Duration = Duration::from_secs(60);
/// Requests that are running get this long to finish before the switch.
const CLOSE_PATIENCE: Duration = Duration::from_secs(30);

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/backup/drive/restore/backups", get(list))
        .route("/backup/drive/restore/start", post(start))
        .route("/backup/drive/restore/status", get(get_status))
        .route("/backup/drive/restore/cancel", post(cancel))
        .route("/backup/drive/restore/retry", post(retry))
}

/* ------------------------------------------------------------------------- */
/* Status                                                                    */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Serialize)]
struct RestoreStatus {
    id: Uuid,
    active: bool,
    state: &'static str,
    phase: &'static str,
    reason: Option<String>,
    retry_at: Option<DateTime<Utc>>,
    backup_id: String,
    backup_created_at: Option<DateTime<Utc>>,
    replace_existing: bool,
    started_at: DateTime<Utc>,
    messages_restored_at: Option<DateTime<Utc>>,
    finished_at: Option<DateTime<Utc>>,
    download: Value,
    chats: i64,
    messages: i64,
    files: Value,
    previous_copy_until: Option<DateTime<Utc>>,
}

/// What an active restore in the phase `files` cannot go on without.
pub(super) fn obstacle(
    state: &AppState,
    restore: &RestoreRow,
    account: Option<&DriveAccountRow>,
) -> Option<(&'static str, &'static str)> {
    let Some(account) = account else {
        return Some(("blocked", "drive_not_connected"));
    };
    if !account.token_present() {
        return Some(("blocked", "access_revoked"));
    }
    if let (Some(then), Some(now)) = (&restore.google_email, &account.google_email) {
        if !then.eq_ignore_ascii_case(now) {
            return Some(("blocked", "other_google_account"));
        }
    }
    if state.unlocks.peek_key(restore.user_id).is_none() {
        return Some(("waiting", "vault_locked"));
    }
    None
}

async fn status_of(state: &AppState, restore: RestoreRow) -> Result<RestoreStatus, AppError> {
    let files = state.db.restore_file_totals(restore.id).await?;
    let (name, reason) = if restore.active {
        let account = state.db.get_drive_account(restore.user_id).await?;
        let obstacle = (restore.phase == Phase::Files)
            .then(|| obstacle(state, &restore, account.as_ref()))
            .flatten();
        match (obstacle, &restore.reason) {
            (Some((name, reason)), _) => (name, Some(reason.to_owned())),
            (None, Some(reason)) if reason == "access_revoked" => ("blocked", Some(reason.clone())),
            (None, Some(reason)) => ("waiting", Some(reason.clone())),
            (None, None) => ("running", None),
        }
    } else {
        let name = match restore.state.as_str() {
            "done" => "done",
            "cancelled" => "cancelled",
            _ => "failed",
        };
        (name, restore.reason.clone())
    };
    let held = restore.active && reason.is_some() && reason == restore.reason;
    Ok(RestoreStatus {
        id: restore.id,
        active: restore.active,
        state: name,
        phase: restore.phase.code(),
        reason,
        retry_at: restore
            .retry_at
            .filter(|at| held && *at > now_ms())
            .map(from_ms),
        backup_id: restore.backup_id,
        backup_created_at: restore.backup_created_at.map(from_ms),
        replace_existing: restore.replace_existing,
        started_at: from_ms(restore.started_at),
        messages_restored_at: restore.messages_restored_at.map(from_ms),
        finished_at: restore.finished_at.map(from_ms),
        download: json!({
            "done_bytes": restore.done_bytes, "total_bytes": restore.total_bytes,
        }),
        chats: restore.chats,
        messages: restore.messages,
        files: json!({
            "total": files.pending + files.done + files.missing + files.damaged,
            "done": files.done,
            "pending": files.pending,
            "failed": files.missing + files.damaged,
            "missing": files.missing,
            "damaged": files.damaged,
            "total_bytes": files.total_bytes,
            "done_bytes": files.done_bytes,
            "never_backed_up": restore.never_backed_up,
        }),
        previous_copy_until: restore.previous_until.map(from_ms),
    })
}

async fn latest(state: &AppState, user_id: Uuid) -> Result<Value, AppError> {
    Ok(match state.db.latest_restore(user_id).await? {
        Some(restore) => json!({ "restore": status_of(state, restore).await? }),
        None => json!({ "restore": null }),
    })
}

/// Tell the user's clients where their restore stands.
pub(super) async fn announce(state: &AppState, user_id: Uuid) {
    match latest(state, user_id).await {
        Ok(data) => state
            .ws
            .broadcast(user_id, json!({"type": "backup.restore", "data": data})),
        Err(error) => tracing::debug!(%error, "could not announce the restore"),
    }
}

/// State and reason as clients see them, to notice changes.
pub(super) async fn outline(
    state: &AppState,
    restore: RestoreRow,
) -> Result<(&'static str, Option<String>), AppError> {
    let status = status_of(state, restore).await?;
    Ok((status.state, status.reason))
}

/// Say so when a file that is not here is still to come from a restore.
pub(crate) async fn ensure_restored(
    state: &AppState,
    user_id: Uuid,
    media_id: Uuid,
) -> Result<(), AppError> {
    let Some(restore) = state.db.active_restore(user_id).await? else {
        return Ok(());
    };
    if restore.phase != Phase::Files {
        return Ok(());
    }
    let file = state.db.restore_file_state(restore.id, media_id).await?;
    if !restore.files_listed || file == Some(FileState::Pending) {
        return Err(AppError::not_found_code(
            "media_restoring",
            "the file is still being restored",
        ));
    }
    Ok(())
}

pub(super) async fn ensure_not_restoring(state: &AppState, user_id: Uuid) -> Result<(), AppError> {
    if state.db.active_restore(user_id).await?.is_some() {
        return Err(AppError::conflict_code(
            "restore_in_progress",
            "a restore from Google Drive is running",
        ));
    }
    Ok(())
}

async fn get_status(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    ensure_encrypted(&session.user)?;
    let user_id = session.user.id;
    if let Some(restore) = state.db.active_restore(user_id).await? {
        if restore.phase != Phase::Files {
            // Somebody is watching: do not lock the vault before the messages
            // are there. The files later wait for the next unlock.
            let _ = state.unlocks.key(user_id);
        }
    }
    Ok(Json(latest(&state, user_id).await?))
}

async fn cancel(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    ensure_encrypted(&session.user)?;
    let user_id = session.user.id;
    let Some(restore) = state.db.active_restore(user_id).await? else {
        return Err(not_active());
    };
    let now = now_ms();
    let keep = Some(now + KEEP_PREVIOUS);
    let ended = state
        .db
        .end_restore(restore.id, "cancelled", None, false, keep, now)
        .await?;
    if !ended {
        return match state.db.active_restore(user_id).await? {
            Some(_) => Err(AppError::conflict_code(
                "restore_switching",
                "the messages are being replaced right now",
            )),
            None => Err(not_active()),
        };
    }
    // Before the messages are there the job cleans up itself.
    if restore.messages_restored_at.is_some() && !restore.keep_previous {
        remove_dir(&restore_dir(&state.config.data_dir, restore.id));
    }
    announce(&state, user_id).await;
    state.backup.wake_worker();
    Ok(Json(latest(&state, user_id).await?))
}

async fn retry(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    let account = linked_account(&state, &session.user).await?;
    unlocked(&state, account.user_id)?;
    let user_id = session.user.id;
    let Some(restore) = state.db.latest_restore(user_id).await? else {
        return Err(not_active());
    };
    if !state.db.reopen_restore(restore.id).await? {
        return Err(not_active());
    }
    announce(&state, user_id).await;
    state.backup.wake_worker();
    Ok(Json(latest(&state, user_id).await?))
}

fn not_active() -> AppError {
    AppError::conflict_code("restore_not_active", "there is no restore to act on")
}

/* ------------------------------------------------------------------------- */
/* Looking at Drive                                                          */
/* ------------------------------------------------------------------------- */

async fn linked_account(state: &AppState, user: &User) -> Result<DriveAccountRow, AppError> {
    ensure_encrypted(user)?;
    ensure_drive_configured(&state.config)?;
    let account = state.db.get_drive_account(user.id).await?;
    let Some(account) = account.filter(DriveAccountRow::token_present) else {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "connect Google Drive first",
        ));
    };
    ensure_not_disconnecting(state, user.id).await?;
    Ok(account)
}

fn unlocked(state: &AppState, user_id: Uuid) -> Result<UserKey, AppError> {
    state
        .unlocks
        .key(user_id)
        .ok_or_else(|| AppError::locked("vault is locked; unlock to restore a backup"))
}

fn context<'a>(state: &'a AppState, account: &'a DriveAccountRow, user: &'a User) -> Ctx<'a> {
    Ctx {
        state,
        account,
        user,
        clock: Clock {
            base: now_ms(),
            started: Instant::now(),
        },
    }
}

async fn google_failure(ctx: &Ctx<'_>, error: CallError) -> AppError {
    let code = match error {
        CallError::Revoked => {
            forget_token(ctx).await;
            "reconnect_required"
        }
        CallError::Unauthorized | CallError::Access => "drive_auth_failed",
        CallError::RateLimited(_) => "drive_rate_limited",
        _ => "drive_unavailable",
    };
    AppError::bad_gateway_code(code, "Google Drive request failed")
}

pub(super) async fn forget_token(ctx: &Ctx<'_>) {
    ctx.state.backup.clear_token(ctx.id());
    let token = &ctx.account.refresh_token_enc;
    let cleared = ctx
        .state
        .db
        .clear_drive_token_invalid(ctx.id(), token, now_ms());
    if let Err(error) = cleared.await {
        tracing::debug!(%error, "could not clear invalid Google Drive token");
    }
}

/// Header of an archive on Drive, or why there is none.
async fn remote_header(
    ctx: &Ctx<'_>,
    id: &str,
) -> Result<Result<ParsedHeader, ArchiveError>, CallError> {
    let config = &ctx.state.config;
    let start = authed!(ctx, token => media_drive::download(config, &token, id, 0, FIRST_LOOK))?;
    match archive::parse_header(&start) {
        Err(ArchiveError::Malformed)
            if start.len() == FIRST_LOOK && start.starts_with(archive::ARCHIVE_MAGIC) =>
        {
            let len = archive::MAX_HEAD_LEN;
            let start = authed!(ctx, token => media_drive::download(config, &token, id, 0, len))?;
            Ok(archive::parse_header(&start))
        }
        parsed => Ok(parsed),
    }
}

fn problem(header: &Result<ParsedHeader, ArchiveError>, username: &str) -> Option<&'static str> {
    match header {
        Ok(parsed) if parsed.header.username != username => Some("other_username"),
        Ok(_) => None,
        Err(ArchiveError::Unsupported) => Some("unsupported"),
        Err(_) => Some("unreadable"),
    }
}

/// Chats, messages and files; only the last two are worth a question. Files
/// count also when only the disk knows them: with a lost database they may be
/// all that is left.
#[derive(Debug, Clone, Copy, Default, Serialize)]
struct Contents {
    chats: i64,
    messages: i64,
    files: i64,
}

impl Contents {
    async fn of(pool: &SqlitePool, media: &Path) -> Result<Self, AppError> {
        let (chats, messages) =
            sqlx::query_as("SELECT (SELECT COUNT(*) FROM chats), (SELECT COUNT(*) FROM messages)")
                .fetch_one(pool)
                .await?;
        let mut files: HashSet<Uuid> = sqlx::query_scalar::<_, String>("SELECT id FROM media")
            .fetch_all(pool)
            .await?
            .iter()
            .filter_map(|id| Uuid::parse_str(id).ok())
            .collect();
        files.extend(files_on_disk(media)?);
        Ok(Self {
            chats,
            messages,
            files: i64::try_from(files.len()).unwrap_or(i64::MAX),
        })
    }

    const fn is_empty(self) -> bool {
        self.messages == 0 && self.files == 0
    }
}

/// Attachments in a media directory, without previews and temporary files.
fn files_on_disk(media: &Path) -> std::io::Result<Vec<Uuid>> {
    let entries = match fs::read_dir(media) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        entries => entries?,
    };
    let mut files = Vec::new();
    for entry in entries {
        if let Ok(id) = Uuid::parse_str(&entry?.file_name().to_string_lossy()) {
            files.push(id);
        }
    }
    Ok(files)
}

/// Is there anything that a restore would take away for good? Only what comes
/// from elsewhere does not count: the vault, avatars, and an empty database.
async fn is_worth_keeping(paths: &UserPaths, contents: Contents) -> Result<bool, AppError> {
    if !contents.is_empty() || contents.chats > 0 {
        return Ok(true);
    }
    if paths.messages_db().exists() {
        let pool = single(&paths.messages_db()).await?;
        let rows = sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT 1 FROM contacts) OR EXISTS (SELECT 1 FROM rules)",
        )
        .fetch_one(&pool)
        .await;
        pool.close().await;
        if rows? {
            return Ok(true);
        }
    }
    let known = [paths.messages_db(), paths.vault(), paths.avatar_dir()];
    let mut dirs = vec![paths.root().to_owned()];
    while let Some(dir) = dirs.pop() {
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            let sidecar = ["messages.db-wal", "messages.db-shm"]
                .iter()
                .any(|name| entry.file_name() == *name);
            if known.contains(&path) || sidecar {
                continue;
            }
            if entry.file_type()?.is_dir() {
                dirs.push(path);
            } else {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn user_paths(state: &AppState, user: &User) -> Result<UserPaths, AppError> {
    UserPaths::new(&state.config.data_dir, &user.username)
        .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))
}

async fn list(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    let user = &session.user;
    let account = linked_account(&state, user).await?;
    let key = unlocked(&state, user.id)?;
    let paths = user_paths(&state, user)?;
    let contents = Contents::of(state.storage_for(user).await?.pool(), &paths.media_dir()).await?;
    let current_vault = storage::read_vault(&paths)?;
    let own_tag = MediaKeys::new(&key, &user.username).owner_tag();
    let ctx = context(&state, &account, user);

    let found: Result<Vec<_>, CallError> = async {
        let mut files = authed!(ctx, token => media_drive::list_archives(&state.config, &token))?;
        files.sort_by_key(|file| std::cmp::Reverse(file.created_at));
        files.truncate(LISTED);
        let ctx = &ctx;
        futures_util::stream::iter(files)
            .map(|file| async move {
                match remote_header(ctx, &file.id).await {
                    Ok(header) => Ok(Some((file, header))),
                    Err(CallError::NotFound) => Ok(None),
                    Err(error) => Err(error),
                }
            })
            .buffered(LIST_PARALLEL)
            .try_collect()
            .await
    }
    .await;
    let found = match found {
        Ok(found) => found,
        Err(error) => return Err(google_failure(&ctx, error).await),
    };
    let backups: Vec<Value> = found
        .into_iter()
        .flatten()
        .map(|(file, header)| describe_backup(&file, &header, &user.username, &own_tag))
        .collect();
    Ok(Json(json!({
        "current_vault": current_vault,
        "account": {
            "empty": contents.is_empty(),
            "chats": contents.chats,
            "messages": contents.messages,
            "files": contents.files,
        },
        "backups": backups,
    })))
}

fn describe_backup(
    file: &RemoteFile,
    header: &Result<ParsedHeader, ArchiveError>,
    username: &str,
    own_tag: &str,
) -> Value {
    let problem = problem(header, username);
    let parsed = header.as_ref().ok().map(|parsed| &parsed.header);
    let vault = parsed.filter(|_| problem.is_none()).map(|header| {
        json!({
            "version": 1,
            "mode": "encrypted",
            "kdf": header.kdf,
            "wrapped_dek_b64": header.wrapped_dek_b64,
        })
    });
    json!({
        "id": file.id,
        "created_at": file.created_at.map(from_ms),
        "size": file.size.unwrap_or(0),
        "username": parsed.map(|header| &header.username),
        "made_by_current_vault": file.owner_tag().map(|tag| tag == own_tag),
        "problem": problem,
        "vault": vault,
    })
}

/* ------------------------------------------------------------------------- */
/* Start                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Deserialize)]
struct StartRequest {
    backup_id: String,
    dek_b64: String,
    vault: Vault,
    #[serde(default)]
    replace_existing: bool,
}

/// What the running restore knows and a restarted server does not: without the
/// key an unfinished one cannot go on.
struct Job {
    restore: RestoreRow,
    user: User,
    key: UserKey,
    vault: Vault,
    /// The vault the client wrapped the key for; it must not have changed.
    current_vault: Value,
    dir: PathBuf,
}

fn kek_source(vault: &Vault) -> Option<&str> {
    match vault {
        // Vaults from before the field are opened with the PIN.
        Vault::Encrypted { kdf, .. } => Some(kdf.kek_source.as_deref().unwrap_or("pin")),
        Vault::Plain { .. } => None,
    }
}

async fn start(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<StartRequest>,
) -> Result<(StatusCode, Json<Value>), AppError> {
    let user = &session.user;
    let account = linked_account(&state, user).await?;
    let current_key = unlocked(&state, user.id)?;

    let bytes = zeroize::Zeroizing::new(
        crypto::b64_decode(&input.dek_b64)
            .map_err(|_| AppError::bad_request("dek_b64 is not valid base64"))?,
    );
    let key = UserKey::from_slice(&bytes)
        .map_err(|_| AppError::bad_request("DEK must be exactly 32 bytes"))?;
    let vault = auth::validate_vault(StorageMode::Encrypted, Some(input.vault))?;
    let paths = user_paths(&state, user)?;
    let current_vault = storage::read_vault(&paths)?;
    let verifies = matches!(&vault, Vault::Encrypted { verifier_b64, .. }
        if crypto::b64_decode(verifier_b64).is_ok_and(|verifier|
            crypto::constant_time_eq(&verifier, &crypto::verifier(&key, &user.username))));
    if !verifies || kek_source(&vault) != kek_source(&current_vault) {
        return Err(AppError::bad_request_code(
            "vault_mismatch",
            "the vault does not belong to this key and account",
        ));
    }
    ensure_not_restoring(&state, user.id).await?;

    let ctx = context(&state, &account, user);
    let (file, parsed) = match find_backup(&ctx, &input.backup_id, &key).await {
        Ok(found) => found?,
        Err(error) => return Err(google_failure(&ctx, error).await),
    };
    debug_assert_eq!(parsed.header.username, user.username);

    let contents = Contents::of(state.storage_for(user).await?.pool(), &paths.media_dir()).await?;
    if !contents.is_empty() && !input.replace_existing {
        return Err(AppError::conflict_code(
            "account_not_empty",
            "this account has messages or files already; confirm to replace them",
        )
        .with_details(json!(contents)));
    }

    let id = Uuid::new_v4();
    let created_at = file.created_at.or_else(|| {
        DateTime::parse_from_rfc3339(&parsed.header.created_at)
            .ok()
            .map(|time| time.timestamp_millis())
    });
    let new = NewRestore {
        id,
        user_id: user.id,
        backup_id: file.id,
        backup_created_at: created_at,
        total_bytes: file.size.unwrap_or(0),
        replace_existing: input.replace_existing,
        session_hash: session.token_hash,
        same_key: crypto::constant_time_eq(key.as_bytes(), current_key.as_bytes()),
        owner_tag: MediaKeys::new(&key, &user.username).owner_tag(),
        google_email: account.google_email.clone(),
    };
    if !state.db.create_restore(&new, now_ms()).await? {
        // Another request was faster.
        ensure_not_restoring(&state, user.id).await?;
        return Err(AppError::conflict("try again"));
    }
    let restore = state
        .db
        .get_restore(id)
        .await?
        .ok_or_else(|| AppError::internal("restore row disappeared"))?;
    let job = Job {
        dir: restore_dir(&state.config.data_dir, id),
        restore,
        user: user.clone(),
        key,
        vault,
        current_vault: json!(current_vault),
    };
    announce(&state, user.id).await;
    tokio::spawn(run(Arc::new(state.detached()), job));
    Ok((StatusCode::ACCEPTED, Json(latest(&state, user.id).await?)))
}

/// Find the archive and make sure that the key opens it. The inner error is
/// about the archive, the outer one about Google.
async fn find_backup(
    ctx: &Ctx<'_>,
    id: &str,
    key: &UserKey,
) -> Result<Result<(RemoteFile, ParsedHeader), AppError>, CallError> {
    let config = &ctx.state.config;
    let gone = || AppError::not_found_code("backup_not_found", "this backup is not on the Drive");
    let plausible = !id.is_empty()
        && id.len() <= 256
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if !plausible {
        return Ok(Err(gone()));
    }
    let file = authed!(ctx, token => media_drive::get_file(config, &token, id))?;
    let Some(file) = file.filter(|file| file.is_archive() && !file.trashed) else {
        return Ok(Err(gone()));
    };
    let header = remote_header(ctx, id).await?;
    if let Some(problem) = problem(&header, &ctx.user.username) {
        let code = match problem {
            "other_username" => "backup_other_username",
            "unsupported" => "backup_unsupported",
            _ => "backup_unreadable",
        };
        return Ok(Err(AppError::conflict_code(
            code,
            "this backup cannot be restored here",
        )));
    }
    let Ok(parsed) = header else {
        return Ok(Err(AppError::internal("archive header without a problem")));
    };
    let (from, len) = (parsed.body_at as u64, parsed.record_len());
    let record = authed!(ctx, token => media_drive::download(config, &token, id, from, len))?;
    if parsed.open_record(key, 0, &record).is_err() {
        return Ok(Err(AppError::forbidden_code(
            "backup_key_wrong",
            "the key does not open this backup",
        )));
    }
    Ok(Ok((file, parsed)))
}

/* ------------------------------------------------------------------------- */
/* The job: download, check, switch                                          */
/* ------------------------------------------------------------------------- */

/// Why the job ends before the messages are replaced.
#[derive(Debug)]
enum End {
    Cancelled,
    Failed(&'static str),
    /// Logged already; the client learns only that something went wrong.
    Internal,
}

impl From<AppError> for End {
    fn from(error: AppError) -> Self {
        tracing::warn!(%error, "restore from Google Drive failed");
        Self::Internal
    }
}

impl From<std::io::Error> for End {
    fn from(error: std::io::Error) -> Self {
        if is_disk_full(&error) {
            return Self::Failed("server_disk_full");
        }
        AppError::from(error).into()
    }
}

impl From<sqlx::Error> for End {
    fn from(error: sqlx::Error) -> Self {
        AppError::from(error).into()
    }
}

pub(super) fn is_disk_full(error: &std::io::Error) -> bool {
    matches!(
        error.kind(),
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded
    )
}

fn restore_dir(data_dir: &Path, id: Uuid) -> PathBuf {
    data_dir.join("restore").join(id.to_string())
}

/// The replaced user directory inside a restore's directory.
pub(super) fn previous_dir(data_dir: &Path, id: Uuid) -> PathBuf {
    restore_dir(data_dir, id).join("previous")
}

fn staged_root(dir: &Path) -> PathBuf {
    dir.join("staged")
}

fn remove_dir(path: &Path) {
    if let Err(error) = fs::remove_dir_all(path) {
        if error.kind() != std::io::ErrorKind::NotFound {
            tracing::warn!(%error, "could not remove a restore directory");
        }
    }
}

async fn run(state: Arc<AppState>, job: Job) {
    let (id, user_id, dir) = (job.restore.id, job.user.id, job.dir.clone());
    // A panic must not leave a restore that is never over.
    let result = {
        let state = Arc::clone(&state);
        tokio::spawn(async move { prepare_and_switch(&state, &job).await })
            .await
            .unwrap_or(Err(End::Internal))
    };
    let reason = match result {
        Ok(()) => None,
        Err(End::Cancelled) => {
            remove_dir(&dir);
            return;
        }
        Err(End::Failed(reason)) => Some(reason),
        Err(End::Internal) => Some("internal"),
    };
    if let Some(reason) = reason {
        // Not while switching: how that ended was settled where it happened.
        let ended = state
            .db
            .end_restore(id, "failed", Some(reason), false, None, now_ms())
            .await;
        if let Err(error) = &ended {
            tracing::warn!(%error, "could not record the end of a restore");
        }
        let over = state.db.get_restore(id).await;
        if matches!(over, Ok(Some(row)) if !row.active) {
            remove_dir(&dir);
        }
    }
    announce(&state, user_id).await;
    state.backup.wake_worker();
}

async fn go_on(state: &AppState, job: &Job, from: Phase, to: Phase) -> Result<(), End> {
    if !state.db.move_restore(job.restore.id, from, to).await? {
        return Err(End::Cancelled);
    }
    announce(state, job.user.id).await;
    Ok(())
}

async fn prepare_and_switch(state: &AppState, job: &Job) -> Result<(), End> {
    storage::create_dir_private(&state.config.data_dir.join("restore"))?;
    storage::create_dir_private(&job.dir)?;
    let archive = job.dir.join("archive.ppbak");
    download(state, job, &archive).await?;
    go_on(state, job, Phase::Downloading, Phase::Checking).await?;
    let staged = stage(state, job, &archive).await?;
    let _ = fs::remove_file(&archive);
    switch(state, job, &staged).await
}

async fn download(state: &AppState, job: &Job, target: &Path) -> Result<(), End> {
    let total = u64::try_from(job.restore.total_bytes).unwrap_or(0);
    let mut file = private_file(target)?;
    let mut done = 0;
    let mut failures = 0;
    while done < total {
        let active = state.db.active_restore(job.user.id).await?;
        if active.is_none_or(|active| active.id != job.restore.id) {
            return Err(End::Cancelled);
        }
        // Looked up each time: the user may link Google again meanwhile.
        let account = state.db.get_drive_account(job.user.id).await?;
        let Some(account) = account.filter(DriveAccountRow::token_present) else {
            return Err(End::Failed("access_revoked"));
        };
        let ctx = context(state, &account, &job.user);
        let len = usize::try_from((total - done).min(PART_BYTES)).unwrap_or(0);
        let part = async {
            let id = &job.restore.backup_id;
            let part = authed!(ctx, token =>
                media_drive::download(&state.config, &token, id, done, len))?;
            // Shorter than announced: the connection broke.
            if part.len() == len {
                Ok(part)
            } else {
                Err(CallError::Unavailable)
            }
        };
        let error = match part.await {
            Ok(part) => {
                file.write_all(&part)?;
                done += part.len() as u64;
                if failures > 0 {
                    failures = 0;
                    state.db.hold_restore(job.restore.id, None).await?;
                    announce(state, job.user.id).await;
                }
                let done = i64::try_from(done).unwrap_or(i64::MAX);
                state.db.set_restore_progress(job.restore.id, done).await?;
                continue;
            }
            Err(error) => error,
        };
        let (reason, asked) = match error {
            CallError::NotFound => return Err(End::Failed("backup_gone")),
            CallError::Access | CallError::Unauthorized => {
                return Err(End::Failed("access_revoked"));
            }
            CallError::Revoked => {
                forget_token(&ctx).await;
                return Err(End::Failed("access_revoked"));
            }
            CallError::RateLimited(asked) => ("rate_limited", asked.unwrap_or_default()),
            _ => ("offline", Duration::ZERO),
        };
        failures += 1;
        if failures >= DOWNLOAD_ATTEMPTS {
            return Err(End::Failed("offline"));
        }
        let wait = Duration::from_millis(state.config.backup_retry_base_ms)
            .saturating_mul(1 << failures.min(16))
            .max(asked)
            .min(MAX_WAIT.max(asked.min(MAX_WAIT * 10)));
        let until = now_ms() + i64::try_from(wait.as_millis()).unwrap_or(0);
        state
            .db
            .hold_restore(job.restore.id, Some((reason, until)))
            .await?;
        if failures == 1 {
            announce(state, job.user.id).await;
        }
        tokio::time::sleep(wait).await;
    }
    file.sync_all()?;
    Ok(())
}

fn private_file(path: &Path) -> std::io::Result<File> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}

/// Unpack the archive into a complete user directory of its own and check it.
async fn stage(state: &AppState, job: &Job, archive: &Path) -> Result<UserPaths, End> {
    let root = staged_root(&job.dir);
    let staged = UserPaths::new(&root, &job.user.username)
        .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
    staged.ensure()?;
    let unpacked = {
        let (archive, key) = (archive.to_owned(), job.key.clone());
        let (username, staged) = (job.user.username.clone(), staged.clone());
        tokio::task::spawn_blocking(move || {
            archive::unpack_archive(&archive, &key, &username, &staged)
        })
        .await
        .map_err(|_| End::Internal)?
    };
    match unpacked {
        Ok(()) => {}
        Err(ArchiveError::Io(error)) => return Err(error.into()),
        Err(error) => {
            tracing::warn!(%error, "an archive on Google Drive is damaged");
            return Err(End::Failed("backup_damaged"));
        }
    }
    if !is_sound(&staged.messages_db()).await {
        return Err(End::Failed("backup_damaged"));
    }
    storage::write_vault(&staged, &job.vault)?;

    // Opening migrates the database like that of any account after an update.
    let manager = StorageManager::new(root);
    let opened = manager
        .open(&job.user, Some(job.key.clone()))
        .await
        .map_err(|error| {
            tracing::warn!(%error, "an archived database cannot be opened");
            End::Failed("backup_damaged")
        })?;
    let contents = Contents::of(opened.pool(), &staged.media_dir()).await?;
    // Nothing that was waiting in the archive may be sent now, and previews
    // come back together with their files.
    for statement in [
        "UPDATE sms_commands SET status = 'failed', error = 'restored', lease_expires_at = NULL \
         WHERE status IN ('pending', 'claimed')",
        "UPDATE media SET thumbnail_available = 0 WHERE thumbnail_available != 0",
    ] {
        sqlx::query(statement).execute(opened.pool()).await?;
    }
    opened.pool().close().await;
    drop(opened);
    state
        .db
        .describe_restore(job.restore.id, contents.chats, contents.messages)
        .await?;
    Ok(staged)
}

async fn single(path: &Path) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::new()
        .filename(path)
        .busy_timeout(Duration::from_secs(5));
    SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
}

async fn is_sound(database: &Path) -> bool {
    let Ok(pool) = single(database).await else {
        return false;
    };
    let answer: Result<String, _> = sqlx::query_scalar("PRAGMA integrity_check(1)")
        .fetch_one(&pool)
        .await;
    pool.close().await;
    matches!(answer, Ok(answer) if answer == "ok")
}

/* ------------------------------------------------------------------------- */
/* The switch                                                                */
/* ------------------------------------------------------------------------- */

async fn switch(state: &AppState, job: &Job, staged: &UserPaths) -> Result<(), End> {
    let user_id = job.user.id;
    // An archive or a file on its way to Drive finishes first.
    let lock = state.backup.user_lock(user_id);
    let _archives = lock.lock().await;
    let mut media = state.backup.media.hold().await;
    // From here on no password or PIN can change until all is done.
    let _vaults = state.auth.hold_vaults().await;
    let paths = user_paths(state, &job.user)?;
    if json!(storage::read_vault(&paths)?) != job.current_vault {
        return Err(End::Failed("vault_changed"));
    }
    let preferences = state.db.user_preferences(user_id).await?;
    let idle = crate::prefs::auto_lock_idle(&crate::prefs::resolve(&preferences));
    // No request gets at the storage without the key.
    let Some(old_key) = state.unlocks.suspend(user_id) else {
        return Err(End::Failed("vault_locked"));
    };
    let result = switch_closed(state, job, &paths, staged, &old_key).await;
    media.forget(user_id);
    drop(media);
    match result {
        Ok(ended) => {
            state.search.drop_user(user_id).await;
            state.rules.invalidate(user_id).await;
            state.invalidate_local_directory(user_id);
            state.backup.remove_watch(user_id);
            for session in ended {
                state.ws.revoke_session(user_id, session);
            }
            state.unlocks.resume(user_id, job.key.clone(), idle);
            Ok(())
        }
        Err(error) => {
            state.unlocks.resume(user_id, old_key, idle);
            Err(error)
        }
    }
}

/// With the account closed: last checks, then the exchange itself.
async fn switch_closed(
    state: &AppState,
    job: &Job,
    paths: &UserPaths,
    staged: &UserPaths,
    old_key: &UserKey,
) -> Result<Vec<[u8; 32]>, End> {
    let id = job.restore.id;
    let Some(_closed) = state.storage.close_for(job.user.id, CLOSE_PATIENCE).await else {
        return Err(End::Failed("busy"));
    };
    let contents = if paths.messages_db().exists() {
        let pool = single(&paths.messages_db()).await?;
        let contents = Contents::of(&pool, &paths.media_dir()).await;
        pool.close().await;
        contents?
    } else {
        let files = files_on_disk(&paths.media_dir())?.len();
        Contents {
            files: i64::try_from(files).unwrap_or(i64::MAX),
            ..Contents::default()
        }
    };
    if !contents.is_empty() && !job.restore.replace_existing {
        return Err(End::Failed("account_not_empty"));
    }
    let keep_previous = is_worth_keeping(paths, contents).await?;
    if paths.messages_db().exists() {
        take_over_phones(paths, staged).await?;
    }
    take_over_credentials(state, job, paths, staged, old_key).await?;
    if !job.restore.same_key {
        let rows = state.db.export_keyed_rows(job.user.id).await?;
        storage::atomic_write_private(
            &job.dir.join("server-rows.json"),
            rows.to_string().as_bytes(),
        )?;
    }
    sync_tree(staged.root())?;
    sync_dir(&job.dir)?;
    state
        .db
        .set_restore_keep_previous(id, keep_previous)
        .await?;
    go_on(state, job, Phase::Checking, Phase::Switching).await?;

    #[cfg(test)]
    tests_hook::stop(&job.user.username, "before").await;
    let data_dir = &state.config.data_dir;
    let moved = exchange(&job.dir, paths, staged, &job.user.username).await;
    if let Err(error) = moved {
        tracing::warn!(%error, "could not exchange the user directories");
    }
    let restore = state.db.get_restore(id).await?.ok_or(End::Cancelled)?;
    let mut result = Err(End::Internal);
    for _ in 0..5 {
        match settle_switch(&state.db, data_dir, &job.user.username, &restore).await {
            Ok(Some(ended)) => return Ok(ended),
            Ok(None) => return Err(End::Failed("internal")),
            // The data is safe either way; the next start would settle it.
            Err(error) => result = Err(error.into()),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
    result
}

/// The phones that send SMS for this account are those registered here.
async fn take_over_phones(paths: &UserPaths, staged: &UserPaths) -> Result<(), End> {
    let pool = single(&staged.messages_db()).await?;
    let result = async {
        let current = paths.messages_db();
        sqlx::query("ATTACH DATABASE ? AS here")
            .bind(current.to_string_lossy().to_string())
            .execute(&pool)
            .await?;
        sqlx::query("DELETE FROM main.sms_devices")
            .execute(&pool)
            .await?;
        sqlx::query(
            "INSERT INTO main.sms_devices \
                (device_id, token_hash, label, created_at, last_seen_at, revoked_at) \
             SELECT device_id, token_hash, label, created_at, last_seen_at, revoked_at \
             FROM here.sms_devices",
        )
        .execute(&pool)
        .await?;
        sqlx::query("DETACH DATABASE here").execute(&pool).await?;
        Ok::<_, sqlx::Error>(())
    }
    .await;
    pool.close().await;
    Ok(result?)
}

/// Networks linked on this server stay linked: their credentials get the new
/// key. What cannot be read could not be used before either.
async fn take_over_credentials(
    state: &AppState,
    job: &Job,
    paths: &UserPaths,
    staged: &UserPaths,
    old_key: &UserKey,
) -> Result<(), End> {
    let username = &job.user.username;
    let move_file = |from: &Path, to: &Path, aad: &str| -> std::io::Result<()> {
        let Ok(stored) = fs::read(from) else {
            return Ok(());
        };
        let Ok(content) = crypto::decrypt_file(old_key, aad, &stored) else {
            tracing::warn!("credentials that cannot be read are left behind");
            return Ok(());
        };
        let content = zeroize::Zeroizing::new(content);
        storage::atomic_write_private(to, &crypto::encrypt_file(&job.key, aad, &content))
    };
    move_file(
        &paths.whatsapp_creds(),
        &staged.whatsapp_creds(),
        &crypto::aad(username, "whatsapp.creds", &job.user.id.to_string()),
    )?;
    let accounts: Vec<(Uuid, Source)> = state
        .db
        .list_bridge_accounts(job.user.id)
        .await?
        .into_iter()
        .map(|account| (account.id, account.source))
        .collect();
    for (id, source) in accounts {
        let from = paths.account_credentials(&id);
        if !from.exists() {
            continue;
        }
        staged.ensure_account_dir(&id)?;
        let field = format!("account.credentials.{}", source.as_str());
        let aad = crypto::aad(username, &field, &id.to_string());
        move_file(&from, &staged.account_credentials(&id), &aad)?;
    }
    Ok(())
}

fn sync_dir(path: &Path) -> std::io::Result<()> {
    File::open(path)?.sync_all()
}

fn sync_tree(path: &Path) -> std::io::Result<()> {
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            sync_tree(&entry.path())?;
        } else {
            File::open(entry.path())?.sync_all()?;
        }
    }
    sync_dir(path)
}

/// Move the account's directory aside and the staged one into its place.
async fn exchange(
    dir: &Path,
    paths: &UserPaths,
    staged: &UserPaths,
    username: &str,
) -> std::io::Result<()> {
    let previous = dir.join("previous");
    fs::rename(paths.root(), &previous)?;
    sync_parents(dir, paths)?;
    #[cfg(test)]
    tests_hook::stop(username, "between").await;
    put_in_place(dir, paths, staged)?;
    #[cfg(test)]
    tests_hook::stop(username, "after").await;
    let _ = username;
    Ok(())
}

fn sync_parents(dir: &Path, paths: &UserPaths) -> std::io::Result<()> {
    if let Some(users) = paths.root().parent() {
        sync_dir(users)?;
    }
    sync_dir(dir)
}

/// The staged directory becomes the user's. Something that writes an avatar in
/// this moment may have created a new empty one, which is in the way.
fn put_in_place(dir: &Path, paths: &UserPaths, staged: &UserPaths) -> std::io::Result<()> {
    let mut result = Ok(());
    for _ in 0..5 {
        if paths.root().exists() {
            fs::rename(paths.root(), dir.join(format!("stray-{}", Uuid::new_v4())))?;
        }
        result = fs::rename(staged.root(), paths.root());
        if result.is_ok() {
            sync_dir(&staged_root(dir).join("users"))?;
            return sync_parents(dir, paths);
        }
    }
    result
}

/// Bring a restore in the phase `switching` to an end, whatever happened to it.
/// Returns the ended sessions when the restored data is in place, and `None`
/// when the account is as it was before.
async fn settle_switch(
    db: &Database,
    data_dir: &Path,
    username: &str,
    restore: &RestoreRow,
) -> Result<Option<Vec<[u8; 32]>>, AppError> {
    let invalid = |error| AppError::internal(format_args!("invalid user path: {error}"));
    let dir = restore_dir(data_dir, restore.id);
    let paths = UserPaths::new(data_dir, username).map_err(invalid)?;
    let staged = UserPaths::new(&staged_root(&dir), username).map_err(invalid)?;
    let previous = dir.join("previous");
    if previous.exists() && staged.root().exists() {
        // Half way: go on, or else go back.
        if let Err(error) = put_in_place(&dir, &paths, &staged) {
            tracing::error!(%error, "could not put the restored data in place; going back");
            if paths.root().exists() {
                fs::rename(paths.root(), dir.join(format!("stray-{}", Uuid::new_v4())))?;
            }
            fs::rename(&previous, paths.root())?;
            sync_parents(&dir, &paths)?;
        }
    }
    if !previous.exists() {
        let now = now_ms();
        db.end_restore(restore.id, "failed", Some("interrupted"), true, None, now)
            .await?;
        return Ok(None);
    }
    let ended = db.finish_restore_switch(restore, now_ms()).await?;
    if !restore.keep_previous {
        remove_dir(&previous);
        let _ = fs::remove_file(dir.join("server-rows.json"));
    }
    remove_dir(&staged_root(&dir));
    Ok(Some(ended))
}

/// At startup, before anything opens an account: end what was interrupted and
/// remove what nobody needs any more.
pub async fn recover(db: &Database, data_dir: &Path) -> Result<(), AppError> {
    let mut needed = Vec::new();
    for restore in db.list_restores().await? {
        let mut keep = restore.previous_until.is_some();
        if restore.active {
            match restore.phase {
                Phase::Files => keep = true,
                Phase::Switching => {
                    let Some(user) = db.find_user_by_id(restore.user_id).await? else {
                        continue;
                    };
                    match settle_switch(db, data_dir, &user.username, &restore).await {
                        Ok(settled) => {
                            keep = settled.is_some();
                            tracing::warn!(user_id = %user.id, restored = keep, "settled an interrupted restore");
                        }
                        // One account must not keep the server from starting.
                        // Nothing is lost: the next start tries again, and
                        // without its vault the account cannot be opened.
                        Err(error) => {
                            keep = true;
                            tracing::error!(user_id = %user.id, %error, "could not settle an interrupted restore");
                        }
                    }
                }
                Phase::Downloading | Phase::Checking => {
                    let now = now_ms();
                    db.end_restore(restore.id, "failed", Some("interrupted"), false, None, now)
                        .await?;
                }
            }
        }
        if keep {
            needed.push(restore.id.to_string());
        }
    }
    let Ok(entries) = fs::read_dir(data_dir.join("restore")) else {
        return Ok(());
    };
    for entry in entries.flatten() {
        if !needed.contains(&entry.file_name().to_string_lossy().into_owned()) {
            remove_dir(&entry.path());
        }
    }
    Ok(())
}

/// Remove replaced data whose time is over.
pub(super) async fn sweep_previous(state: &AppState, now: i64) -> Result<(), AppError> {
    for restore in state.db.list_restores().await? {
        if !restore.active && restore.previous_until.is_some_and(|until| until <= now) {
            remove_dir(&restore_dir(&state.config.data_dir, restore.id));
            state.db.forget_restore_previous(restore.id).await?;
        }
    }
    Ok(())
}

/// All files are there or known to be lost.
pub(super) async fn finish(
    state: &AppState,
    restore: &RestoreRow,
    now: i64,
) -> Result<(), AppError> {
    let keep = Some(now + KEEP_PREVIOUS);
    state
        .db
        .end_restore(restore.id, "done", None, false, keep, now)
        .await?;
    if !restore.keep_previous {
        remove_dir(&restore_dir(&state.config.data_dir, restore.id));
    }
    announce(state, restore.user_id).await;
    Ok(())
}

/// Lets a test stop a restore at a point of the switch, as a crash would.
#[cfg(test)]
pub(super) mod tests_hook {
    use std::sync::Mutex;

    static STOPS: Mutex<Vec<(String, &'static str)>> = Mutex::new(Vec::new());

    pub fn arm(username: &str, point: &'static str) {
        STOPS.lock().unwrap().push((username.to_owned(), point));
    }

    pub fn reached(username: &str) -> bool {
        !STOPS
            .lock()
            .unwrap()
            .iter()
            .any(|(name, _)| name == username)
    }

    pub async fn stop(username: &str, point: &'static str) {
        let armed = {
            let mut stops = STOPS.lock().unwrap();
            let at = stops
                .iter()
                .position(|(name, at)| name == username && *at == point);
            at.map(|at| stops.remove(at)).is_some()
        };
        if armed {
            std::future::pending::<()>().await;
        }
    }
}
