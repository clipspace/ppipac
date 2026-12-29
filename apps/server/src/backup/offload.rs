//! Old files that are kept only on the user's Google Drive.
//!
//! Off until the user turns it on. A local file goes away only after its copy
//! was proven good, and each of these is checked right before: the copy is
//! known, on Drive, not in the bin, and has the size and MD5 of what was sent;
//! the local content still has the recorded SHA-256; a random sample of the
//! round was downloaded, decrypted and compared; nothing uses the file; and
//! there is a recent archive that has its message. The row in
//! `drive_offloaded` is written first, so that a crash leaves a file too much
//! and never one too few.
//!
//! [`UserStorage::read_media_bytes`] is the only way to the content for all
//! readers. It asks [`Fetcher`] when the file is not here. What was fetched
//! stays in a small cache, encrypted like any other file.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, SystemTime};

use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use futures_util::future::{BoxFuture, FutureExt, Shared};
use rand::seq::SliceRandom;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;

use super::media::{authed, Ctx, Stop, PART_BYTES, SLICE_BYTES};
use super::media_crypto::{self, MediaKeys};
use super::media_drive::{self, CallError};
use super::media_store::{MediaRow, MediaSettings, MediaState};
use super::offload_store::{FetchBack, Offloaded};
use super::{current_token, restore, BackupRuntime, DriveBackupStatus};
use crate::api::AuthUser;
use crate::config::Config;
use crate::crypto::{self, UserKey};
use crate::db::{Database, DriveAccountRow};
use crate::error::AppError;
use crate::models::{from_ms, now_ms, User};
use crate::state::AppState;
use crate::storage::{self, MediaBackupVerdict, UserStorage};

const MINUTE: i64 = 60 * 1000;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
/// Files with a message newer than this stay.
pub(super) const OLDER_THAN_DAYS: i64 = 30;
/// The archive that has the messages must not be older.
const ARCHIVE_MAX_AGE: i64 = 7 * DAY;
/// How often to look for files that became old enough.
const LOOK_EVERY: i64 = HOUR;
const ROUND: usize = 50;
pub(super) const SAMPLES: usize = 3;
const FETCH_PER_PASS: usize = 20;
/// Space that bringing files back never uses up.
const DISK_RESERVE: u64 = 256 * 1024 * 1024;
const CACHE_DIR: &str = "media-cache";
const CACHE_MAX_AGE: Duration = Duration::from_secs(24 * 60 * 60);
/// Whole files are held in memory while they are checked.
const PARALLEL_FETCHES: usize = 3;

pub(super) type Content = zeroize::Zeroizing<Vec<u8>>;

/* ------------------------------------------------------------------------- */
/* Getting one copy                                                          */
/* ------------------------------------------------------------------------- */

/// Everything a request to the Drive of one account needs.
#[derive(Clone, Copy)]
pub(super) struct Link<'a> {
    pub config: &'a Config,
    pub backup: &'a BackupRuntime,
    pub account: &'a DriveAccountRow,
}

impl Link<'_> {
    async fn token(&self, renew: bool) -> Result<String, CallError> {
        Ok(current_token(self.config, self.backup, self.account, renew).await?)
    }
}

impl<'a> Ctx<'a> {
    fn link(&self) -> Link<'a> {
        Link {
            config: &self.state.config,
            backup: &self.state.backup,
            account: self.account,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum CopyError {
    Google(CallError),
    /// There is a copy, but it is not what it should be.
    Damaged,
}

impl From<CallError> for CopyError {
    fn from(error: CallError) -> Self {
        match error {
            // Google hands out the others, but not this one.
            CallError::Rejected | CallError::Conflict => Self::Damaged,
            error => Self::Google(error),
        }
    }
}

/// Download one copy completely and check id, length and SHA-256.
async fn fetch_copy(
    link: Link<'_>,
    keys: &MediaKeys,
    file: &Offloaded,
    copy: &str,
) -> Result<Content, CopyError> {
    let config = link.config;
    let size = media_crypto::encrypted_len(u64::try_from(file.plain_size).unwrap_or(0));
    let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
    while (bytes.len() as u64) < size {
        let from = bytes.len() as u64;
        let len = usize::try_from((size - from).min(PART_BYTES)).unwrap_or(0);
        let part = authed!(link, token => media_drive::download(config, &token, copy, from, len))?;
        if part.len() != len {
            // A broken connection, or a file that has never been longer?
            let now = authed!(link, token => media_drive::get_file(config, &token, copy))?;
            let expected = i64::try_from(size).ok();
            return Err(match now {
                None => CopyError::Google(CallError::NotFound),
                Some(now) if now.size != expected => CopyError::Damaged,
                Some(_) => CopyError::Google(CallError::Unavailable),
            });
        }
        bytes.extend_from_slice(&part);
    }
    let (keys, file) = (keys.clone(), file.clone());
    tokio::task::spawn_blocking(move || {
        let content = media_crypto::decrypt_media(&keys, file.media_id, &bytes).ok()?;
        let content = Content::new(content);
        let fits = i64::try_from(content.len()) == Ok(file.plain_size)
            && crypto::sha256_hex(&content) == file.sha256;
        fits.then_some(content)
    })
    .await
    .ok()
    .flatten()
    .ok_or(CopyError::Damaged)
}

/// Get the content from the known copy, or from another one if that is gone.
async fn obtain(
    link: Link<'_>,
    db: &Database,
    keys: &MediaKeys,
    file: &Offloaded,
) -> Result<Content, CopyError> {
    let mut failure = CopyError::Google(CallError::NotFound);
    // A second look tells a damaged copy from a damaged download.
    for _ in 0..2 {
        match fetch_copy(link, keys, file, &file.drive_file_id).await {
            Err(CopyError::Damaged) => failure = CopyError::Damaged,
            Err(CopyError::Google(CallError::NotFound)) => break,
            other => return other,
        }
    }
    let Some(sha256) = super::media::sha256_bytes(&file.sha256) else {
        return Err(CopyError::Damaged);
    };
    let (config, tag) = (link.config, keys.content_tag(file.media_id, &sha256));
    let others = authed!(link, token => media_drive::find_copies(config, &token, &tag))?;
    for other in others {
        if other.id == file.drive_file_id {
            continue;
        }
        match fetch_copy(link, keys, file, &other.id).await {
            Ok(content) => {
                let md5 = other.md5.as_deref().unwrap_or(&file.md5);
                let user_id = link.account.user_id;
                let noted = db
                    .repoint_offloaded(user_id, file.media_id, &other.id, md5, now_ms())
                    .await;
                if let Err(error) = noted {
                    tracing::debug!(%error, "could not note another copy");
                }
                return Ok(content);
            }
            Err(CopyError::Damaged) => failure = CopyError::Damaged,
            Err(CopyError::Google(CallError::NotFound)) => {}
            Err(error) => return Err(error),
        }
    }
    Err(failure)
}

/* ------------------------------------------------------------------------- */
/* Reading on demand                                                         */
/* ------------------------------------------------------------------------- */

/// Why a file that is only on Drive cannot be had right now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchError {
    /// Nothing says that this file is on Drive.
    Unknown,
    Unreachable(Duration),
    NoAccess,
    Lost,
    Damaged,
    Internal,
}

impl From<FetchError> for AppError {
    fn from(error: FetchError) -> Self {
        match error {
            FetchError::Unknown => {
                Self::not_found_code("media_missing", "the file is not available")
            }
            FetchError::Unreachable(wait) => Self::service_unavailable_code(
                "media_drive_unreachable",
                "the file is on Google Drive, which does not answer right now",
            )
            .with_retry_after(wait),
            FetchError::NoAccess => Self::service_unavailable_code(
                "media_drive_access",
                "the file is on Google Drive, which has to be connected again",
            ),
            FetchError::Lost => {
                Self::not_found_code("media_lost", "the file is not on Google Drive any more")
            }
            FetchError::Damaged => {
                Self::bad_gateway_code("media_damaged", "the copy on Google Drive is damaged")
            }
            FetchError::Internal => Self::internal("could not fetch a file from Google Drive"),
        }
    }
}

type Fetched = Result<Arc<Content>, FetchError>;
type Running = Shared<BoxFuture<'static, Fetched>>;

/// Gets files that are only on Drive for [`UserStorage`]. One per server.
pub struct Fetcher {
    config: Config,
    db: Arc<Database>,
    backup: Arc<BackupRuntime>,
    running: StdMutex<HashMap<(Uuid, Uuid), Running>>,
    slots: tokio::sync::Semaphore,
}

impl std::fmt::Debug for Fetcher {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Fetcher").finish_non_exhaustive()
    }
}

impl Fetcher {
    pub fn new(config: Config, db: Arc<Database>, backup: Arc<BackupRuntime>) -> Self {
        Self {
            config,
            db,
            backup,
            running: StdMutex::default(),
            slots: tokio::sync::Semaphore::new(PARALLEL_FETCHES),
        }
    }

    fn running(&self) -> std::sync::MutexGuard<'_, HashMap<(Uuid, Uuid), Running>> {
        self.running
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// The checked content. Everybody who asks for the same file at the same
    /// time waits for one download, which goes on when they lose patience.
    pub async fn fetch(
        self: &Arc<Self>,
        user_id: Uuid,
        username: &str,
        key: &UserKey,
        media_id: Uuid,
    ) -> Fetched {
        let place = (user_id, media_id);
        let running = {
            let mut running = self.running();
            if let Some(download) = running.get(&place) {
                download.clone()
            } else {
                let (this, username, key) = (Arc::clone(self), username.to_owned(), key.clone());
                let task = tokio::spawn(async move {
                    let result = this.fetch_alone(user_id, &username, &key, media_id).await;
                    this.running().remove(&place);
                    result
                });
                let download = async move { task.await.unwrap_or(Err(FetchError::Internal)) }
                    .boxed()
                    .shared();
                running.insert(place, download.clone());
                download
            }
        };
        let result = running.await;
        if matches!(result, Err(FetchError::Internal)) {
            // Also after a panic, which could not clean up itself.
            self.running().remove(&place);
        }
        result
    }

    async fn fetch_alone(
        &self,
        user_id: Uuid,
        username: &str,
        key: &UserKey,
        media_id: Uuid,
    ) -> Fetched {
        let internal = |error: AppError| {
            tracing::warn!(%error, "could not look up a file on Google Drive");
            FetchError::Internal
        };
        let Some(file) = self
            .db
            .get_offloaded(user_id, media_id)
            .await
            .map_err(internal)?
        else {
            return Err(FetchError::Unknown);
        };
        let cache = Cache::of(&self.config, user_id);
        let aad = crypto::aad(username, "media", &media_id.to_string());
        if let Some(content) = cache.read(media_id, key, &aad, &file.sha256) {
            return Ok(Arc::new(content));
        }
        if file.lost {
            return Err(FetchError::Lost);
        }
        let account = self.db.get_drive_account(user_id).await.map_err(internal)?;
        let Some(account) = account.filter(DriveAccountRow::token_present) else {
            return Err(FetchError::NoAccess);
        };
        let _slot = self
            .slots
            .acquire()
            .await
            .map_err(|_| FetchError::Internal)?;
        let link = Link {
            config: &self.config,
            backup: &self.backup,
            account: &account,
        };
        let keys = MediaKeys::new(key, username);
        match obtain(link, &self.db, &keys, &file).await {
            Ok(content) => {
                cache.write(media_id, key, &aad, &content);
                Ok(Arc::new(content))
            }
            Err(CopyError::Damaged) => Err(FetchError::Damaged),
            Err(CopyError::Google(error)) => Err(match error {
                CallError::NotFound => {
                    self.db
                        .mark_offloaded_lost(user_id, media_id, now_ms())
                        .await
                        .map_err(internal)?;
                    FetchError::Lost
                }
                CallError::Revoked => {
                    self.backup.clear_token(user_id);
                    self.db
                        .clear_drive_token_invalid(user_id, &account.refresh_token_enc, now_ms())
                        .await
                        .map_err(internal)?;
                    FetchError::NoAccess
                }
                CallError::Access | CallError::Unauthorized => FetchError::NoAccess,
                CallError::RateLimited(wait) => {
                    FetchError::Unreachable(wait.unwrap_or(Duration::from_secs(30)))
                }
                _ => FetchError::Unreachable(Duration::from_secs(10)),
            }),
        }
    }

    /// A deleted file must not live on in the cache.
    pub fn forget(&self, user_id: Uuid, media_id: Uuid) {
        let _ = fs::remove_file(Cache::of(&self.config, user_id).path(media_id));
    }
}

/// Files fetched lately. Every read checks key and SHA-256, so a stale or
/// broken entry is no worse than none.
struct Cache {
    root: PathBuf,
    dir: PathBuf,
    max_bytes: u64,
}

impl Cache {
    fn of(config: &Config, user_id: Uuid) -> Self {
        let root = config.data_dir.join(CACHE_DIR);
        Self {
            dir: root.join(user_id.to_string()),
            root,
            max_bytes: config.drive_cache_max_bytes,
        }
    }

    fn path(&self, media_id: Uuid) -> PathBuf {
        self.dir.join(media_id.to_string())
    }

    fn read(&self, media_id: Uuid, key: &UserKey, aad: &str, sha256: &str) -> Option<Content> {
        let path = self.path(media_id);
        let stored = fs::read(&path).ok()?;
        let content = crypto::decrypt_file(key, aad, &stored)
            .ok()
            .map(Content::new);
        match content.filter(|content| crypto::sha256_hex(content) == sha256) {
            Some(content) => {
                // The age counts from the last use.
                if let Ok(file) = fs::File::options().write(true).open(&path) {
                    let _ = file.set_modified(SystemTime::now());
                }
                Some(content)
            }
            None => {
                let _ = fs::remove_file(&path);
                None
            }
        }
    }

    /// Only a convenience: when it does not work the file is fetched again.
    fn write(&self, media_id: Uuid, key: &UserKey, aad: &str, content: &[u8]) {
        if content.len() as u64 > self.max_bytes {
            return;
        }
        let stored = crypto::encrypt_file(key, aad, content);
        let written = storage::create_dir_private(&self.root)
            .and_then(|()| storage::create_dir_private(&self.dir))
            .and_then(|()| storage::atomic_write_private(&self.path(media_id), &stored));
        if let Err(error) = written {
            tracing::debug!(%error, "could not keep a file fetched from Google Drive");
        }
        evict(&self.root, self.max_bytes, SystemTime::now());
    }
}

/// Remove what was not used for a day, then the longest unused until the rest
/// fits.
fn evict(root: &Path, max_bytes: u64, now: SystemTime) {
    let mut files: Vec<(SystemTime, u64, PathBuf)> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|user| fs::read_dir(user.path()).ok())
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let metadata = entry.metadata().ok()?;
            let used = metadata.modified().ok()?;
            Some((used, metadata.len(), entry.path()))
        })
        .collect();
    files.sort_by_key(|file| std::cmp::Reverse(file.0));
    let mut kept = 0;
    for (used, len, path) in files {
        let age = now.duration_since(used).unwrap_or_default();
        if age <= CACHE_MAX_AGE && kept + len <= max_bytes {
            kept += len;
        } else {
            let _ = fs::remove_file(path);
        }
    }
}

pub(super) fn evict_cache(config: &Config, now: i64) {
    let now = SystemTime::UNIX_EPOCH + Duration::from_millis(u64::try_from(now).unwrap_or(0));
    evict(
        &config.data_dir.join(CACHE_DIR),
        config.drive_cache_max_bytes,
        now,
    );
}

/// Everything fetched for this account, for example after its key changed.
pub(super) fn clear_cache(config: &Config, user_id: Uuid) {
    let _ = fs::remove_dir_all(Cache::of(config, user_id).dir);
}

/* ------------------------------------------------------------------------- */
/* Removing old files here                                                   */
/* ------------------------------------------------------------------------- */

/// When the worker looked last, and for which decision of the user.
pub(super) type Looked = Option<(i64, i64)>;

/// Remove one round of old files. Returns whether there may be more.
pub(super) async fn remove_old(
    ctx: &Ctx<'_>,
    looked: &mut Looked,
    storage: &Arc<UserStorage>,
    keys: &MediaKeys,
) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let settings = db.offload_settings(ctx.id()).await?;
    let now = ctx.clock.now();
    ctx.state.backup.media.set_removing(ctx.id(), false);
    if !settings.enabled
        || settings.stopped.is_some()
        || settings.fetch_back.is_some()
        || !has_recent_archive(ctx.account, now)
        || looked.is_some_and(|(at, changed)| {
            changed == settings.changed_at && now.saturating_sub(at) < LOOK_EVERY
        })
    {
        return Ok(false);
    }

    let inventory = storage.media_backup_inventory(None).await?;
    let known = db.list_offloaded(ctx.id()).await?;
    let mut round: Vec<Offloaded> = db
        .list_drive_media(ctx.id())
        .await?
        .into_iter()
        .filter(|row| {
            let item = inventory.items.get(&row.media_id);
            !known.contains_key(&row.media_id)
                && item.is_some_and(|item| is_old(item, now) && item.sha256 == row.sha256)
                // The archive was made with the message in the database.
                && row.uploaded_at < ctx.account.last_backup_at
                && storage.media_file_exists(row.media_id)
        })
        .filter_map(|row| candidate(&row))
        .collect();
    // In random order, so files that have to stay do not block the others.
    round.shuffle(&mut rand::thread_rng());
    let all = round.len();
    round.truncate(ROUND);
    ctx.state.backup.media.set_removing(ctx.id(), all > 0);

    for file in round.iter().take(SAMPLES) {
        may_go_on(ctx).await?;
        match fetch_copy(ctx.link(), keys, file, &file.drive_file_id).await {
            Ok(_) => {}
            Err(CopyError::Damaged | CopyError::Google(CallError::NotFound)) => {
                tracing::error!(
                    user_id = %ctx.id(), media_id = %file.media_id,
                    "a copy on Google Drive failed its trial download; no local file is removed"
                );
                ctx.state.backup.media.set_removing(ctx.id(), false);
                db.stop_offloading(ctx.id(), "sample_failed").await?;
                // The file is still here: upload it again.
                db.requeue_lost_drive_media(ctx.id(), file.media_id, now)
                    .await?;
                return Ok(true);
            }
            Err(CopyError::Google(error)) => return Err(Stop::Google(error)),
        }
    }

    let mut removed = 0;
    for file in &round {
        may_go_on(ctx).await?;
        if remove_one(ctx, storage, keys, file).await? {
            removed += 1;
        }
    }
    if removed > 0 {
        tracing::info!(user_id = %ctx.id(), files = removed, "old files are only on Drive now");
    }
    if removed > 0 && all > ROUND {
        return Ok(true);
    }
    ctx.state.backup.media.set_removing(ctx.id(), false);
    *looked = Some((now, settings.changed_at));
    // A copy that was not good goes to Drive again.
    Ok(db.next_drive_media(ctx.id(), now).await?.is_some())
}

fn has_recent_archive(account: &DriveAccountRow, now: i64) -> bool {
    account.last_backup_at.is_some_and(|at| {
        // One that went to another Google account does not count.
        at >= account.connected_at && now.saturating_sub(at) <= ARCHIVE_MAX_AGE
    })
}

fn is_old(item: &crate::storage::MediaBackupItem, now: i64) -> bool {
    item.verdict == MediaBackupVerdict::Allowed
        && now.saturating_sub(item.sort_at) > OLDER_THAN_DAYS * DAY
}

fn candidate(row: &MediaRow) -> Option<Offloaded> {
    if row.state != MediaState::Done {
        return None;
    }
    Some(Offloaded {
        media_id: row.media_id,
        drive_file_id: row.drive_file_id.clone()?,
        plain_size: row.plain_size,
        cipher_size: row.cipher_size?,
        local_bytes: 0,
        sha256: row.sha256.clone()?,
        md5: row.md5.clone()?,
        lost: false,
        want_back: false,
    })
}

async fn may_go_on(ctx: &Ctx<'_>) -> Result<(), Stop> {
    if ctx.linked().await? && ctx.state.unlocks.peek_key(ctx.id()).is_some() {
        Ok(())
    } else {
        Err(Stop::Interrupted)
    }
}

/// Check everything once more, then remove one local file.
async fn remove_one(
    ctx: &Ctx<'_>,
    storage: &Arc<UserStorage>,
    keys: &MediaKeys,
    file: &Offloaded,
) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let config = &ctx.state.config;
    let id = file.media_id;
    let content = {
        let (storage, sha256) = (Arc::clone(storage), file.sha256.clone());
        tokio::task::spawn_blocking(move || storage.read_media_for_backup(id, Some(&sha256)))
            .await
            .map_err(|error| AppError::internal(format_args!("read task: {error}")))?
    };
    let Ok(content) = content else {
        // Whatever is wrong with it here, removing it cannot be right.
        tracing::warn!(user_id = %ctx.id(), media_id = %id, "a local file differs from its record");
        return Ok(false);
    };
    storage.ensure_media_thumbnail(id, &content).await;
    drop(content);

    let copy = &file.drive_file_id;
    let remote = authed!(ctx, token => media_drive::get_file(config, &token, copy))?;
    let expected_tag =
        super::media::sha256_bytes(&file.sha256).map(|sha256| keys.content_tag(id, &sha256));
    let is_good = remote.is_some_and(|remote| {
        !remote.trashed
            && remote.size == Some(file.cipher_size)
            && remote.md5.as_deref() == Some(file.md5.as_str())
            && remote.name == keys.drive_name(id)
            && remote.owner_tag() == Some(keys.owner_tag().as_str())
            && remote.content_tag() == expected_tag.as_deref()
    });
    if !is_good {
        db.requeue_lost_drive_media(ctx.id(), id, ctx.clock.now())
            .await?;
        return Ok(false);
    }

    let now = ctx.clock.now();
    let inventory = storage.media_backup_inventory(Some(id)).await?;
    let still_old = inventory
        .items
        .get(&id)
        .is_some_and(|item| is_old(item, now) && item.sha256.as_deref() == Some(&*file.sha256));
    if !still_old || storage.media_in_use(id).await? {
        return Ok(false);
    }
    let Some(local_bytes) = storage.media_file_len(id) else {
        return Ok(false);
    };
    let file = Offloaded {
        local_bytes: i64::try_from(local_bytes).unwrap_or(i64::MAX),
        ..file.clone()
    };
    let recorded = db
        .record_offload(
            ctx.id(),
            &file,
            ctx.account.connected_at,
            now - ARCHIVE_MAX_AGE,
            now,
        )
        .await?;
    if !recorded {
        return Ok(false);
    }
    #[cfg(test)]
    restore::tests_hook::stop(&ctx.user.username, "recorded").await;
    if let Err(error) = storage.remove_local_media(id) {
        tracing::warn!(%error, "could not remove a local file");
        db.forget_offloaded(ctx.id(), id).await?;
        return Ok(false);
    }
    Ok(true)
}

/* ------------------------------------------------------------------------- */
/* Bringing files back                                                       */
/* ------------------------------------------------------------------------- */

/// Bring back the files that are wanted here. Returns whether there is more to
/// do right away. Trouble with Google holds everything, like for uploads.
pub(super) async fn bring_back(
    ctx: &Ctx<'_>,
    storage: &Arc<UserStorage>,
    keys: &MediaKeys,
) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let settings = db.offload_settings(ctx.id()).await?;
    let all = settings.fetch_back.is_some();
    let held = |at| at > ctx.clock.now();
    if all && settings.fetch_retry_at.is_some_and(held) {
        return Ok(false);
    }
    let mut bytes = 0;
    for _ in 0..FETCH_PER_PASS {
        let Some(file) = db.next_to_fetch(ctx.id(), all).await? else {
            return match db.offload_settings(ctx.id()).await?.fetch_back {
                Some(then) => finish_fetch_back(ctx, then).await,
                None => Ok(false),
            };
        };
        may_go_on(ctx).await?;
        let id = file.media_id;
        if !storage.media_file_exists(id) {
            let needed = u64::try_from(file.local_bytes).unwrap_or(0);
            if free_bytes(&ctx.state.config.data_dir)? < needed.saturating_add(DISK_RESERVE) {
                return disk_full(ctx, all).await;
            }
            if settings.fetch_reason.is_some() {
                db.hold_fetch_back(ctx.id(), None).await?;
            }
            let content = match obtain(ctx.link(), db, keys, &file).await {
                Ok(content) => content,
                Err(CopyError::Damaged | CopyError::Google(CallError::NotFound)) => {
                    let now = ctx.clock.now();
                    db.mark_offloaded_lost(ctx.id(), id, now).await?;
                    continue;
                }
                Err(CopyError::Google(error)) => {
                    // Let another file go first next time.
                    db.postpone_fetch(ctx.id(), id).await?;
                    return Err(Stop::Google(error));
                }
            };
            let written = {
                let (storage, sha256) = (Arc::clone(storage), file.sha256.clone());
                tokio::task::spawn_blocking(move || {
                    storage.restore_media_file(id, &content)?;
                    // Read back from the disk before the record goes.
                    storage
                        .read_media_for_backup(id, Some(&sha256))
                        .map(drop)
                        .map_err(|_| {
                            let _ = storage.remove_local_media(id);
                            std::io::Error::other("a file brought back cannot be read")
                        })
                })
                .await
                .map_err(|error| AppError::internal(format_args!("write task: {error}")))?
            };
            match written {
                Ok(()) => {}
                Err(error) if restore::is_disk_full(&error) => return disk_full(ctx, all).await,
                Err(error) => return Err(Stop::Internal(error.into())),
            }
        }
        db.forget_offloaded(ctx.id(), id).await?;
        bytes += u64::try_from(file.local_bytes).unwrap_or(0);
        if bytes >= SLICE_BYTES {
            break;
        }
    }
    Ok(true)
}

async fn disk_full(ctx: &Ctx<'_>, all: bool) -> Result<bool, Stop> {
    if all {
        let hold = Some(("server_disk_full", ctx.clock.now() + 10 * MINUTE));
        ctx.state.db.hold_fetch_back(ctx.id(), hold).await?;
    } else {
        tracing::warn!(user_id = %ctx.id(), "no space to bring a file back from Google Drive");
    }
    Ok(false)
}

/// Nothing is left to fetch.
async fn finish_fetch_back(ctx: &Ctx<'_>, then: FetchBack) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    if db.offload_totals(ctx.id()).await?.any() {
        // Going on now would seal their loss; that is for the user to say.
        let hold = Some(("files_lost", ctx.clock.now() + 6 * HOUR));
        db.hold_fetch_back(ctx.id(), hold).await?;
        return Ok(false);
    }
    db.end_fetch_back(ctx.id()).await?;
    match then {
        FetchBack::Keep => Ok(false),
        FetchBack::Disconnect => {
            super::unlink(ctx.state, ctx.id(), false).await?;
            Ok(false)
        }
        FetchBack::Remove => {
            db.set_drive_disconnecting(ctx.id(), false).await?;
            Ok(true)
        }
    }
}

/// Space an ordinary user may still use on the disk with the data.
fn free_bytes(path: &Path) -> Result<u64, AppError> {
    #[cfg(test)]
    if let Some(free) = tests_disk::free(path) {
        return Ok(free);
    }
    let disk = rustix::fs::statvfs(path)
        .map_err(|error| AppError::internal(format_args!("free disk space: {error}")))?;
    Ok(disk.f_bavail.saturating_mul(disk.f_frsize))
}

#[cfg(test)]
pub(in crate::backup) mod tests_disk {
    use std::collections::HashMap;
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    static FREE: Mutex<Option<HashMap<PathBuf, u64>>> = Mutex::new(None);

    pub fn set(path: &Path, bytes: Option<u64>) {
        let mut free = FREE.lock().unwrap();
        let free = free.get_or_insert_default();
        match bytes {
            Some(bytes) => free.insert(path.to_owned(), bytes),
            None => free.remove(path),
        };
    }

    pub fn free(path: &Path) -> Option<u64> {
        FREE.lock().unwrap().as_ref()?.get(path).copied()
    }
}

/* ------------------------------------------------------------------------- */
/* API                                                                       */
/* ------------------------------------------------------------------------- */

pub fn router() -> Router<Arc<AppState>> {
    Router::new()
        .route("/backup/drive/offload/fetch-back", post(fetch_back))
        .route("/backup/drive/offload/fetch-back/cancel", post(cancel))
        .route("/backup/drive/offload/resume", post(resume))
        .route("/backup/drive/offload/lost", get(lost))
}

#[derive(Debug, Clone, Serialize)]
pub struct OffloadStatus {
    enabled: bool,
    older_than_days: i64,
    state: &'static str,
    reason: Option<String>,
    files: i64,
    bytes: i64,
    lost_files: i64,
    lost_bytes: i64,
    fetch_back: Option<FetchBackStatus>,
}

#[derive(Debug, Clone, Serialize)]
struct FetchBackStatus {
    then: &'static str,
    remove_files: bool,
    state: &'static str,
    reason: Option<String>,
    retry_at: Option<DateTime<Utc>>,
    done_files: i64,
    total_files: i64,
    done_bytes: i64,
    total_bytes: i64,
    needed_bytes: i64,
    free_bytes: u64,
}

pub(super) async fn status(
    state: &AppState,
    user_id: Uuid,
    account: Option<&DriveAccountRow>,
    media: &MediaSettings,
    restoring: bool,
) -> Result<OffloadStatus, AppError> {
    let db = &state.db;
    let settings = db.offload_settings(user_id).await?;
    let totals = db.offload_totals(user_id).await?;
    let locked = state.unlocks.peek_key(user_id).is_none();
    // A full Drive is in the way of uploads only.
    let hold = media
        .hold
        .map(super::media_store::Hold::code)
        .filter(|hold| *hold != "drive_full");
    let (name, reason) = if !settings.enabled {
        ("off", None)
    } else if let Some(reason) = settings.stopped.clone() {
        ("stopped", Some(reason))
    } else if restoring {
        ("waiting", Some("restoring".to_owned()))
    } else if !account.is_some_and(DriveAccountRow::token_present) {
        ("waiting", Some("access_revoked".to_owned()))
    } else if !media.media_enabled || media.paused {
        ("waiting", Some("paused".to_owned()))
    } else if locked {
        ("waiting", Some("vault_locked".to_owned()))
    } else if let Some(hold) = hold {
        ("waiting", Some(hold.to_owned()))
    } else if !account.is_some_and(|account| has_recent_archive(account, now_ms())) {
        ("waiting", Some("no_recent_archive".to_owned()))
    } else if state.backup.media.is_removing(user_id) {
        ("running", None)
    } else {
        ("idle", None)
    };

    let fetch_back = match settings.fetch_back {
        None => None,
        Some(then) => {
            let own = settings.fetch_reason.clone().or(hold.map(str::to_owned));
            let retry_at = match settings.fetch_reason {
                Some(_) => settings.fetch_retry_at,
                None => media.hold_until,
            };
            let (name, reason) = if account.is_none() {
                ("blocked", Some("drive_not_connected".to_owned()))
            } else if !account.is_some_and(DriveAccountRow::token_present) {
                ("blocked", Some("access_revoked".to_owned()))
            } else if matches!(own.as_deref(), Some("access_revoked" | "files_lost")) {
                ("blocked", own.clone())
            } else if locked {
                ("waiting", Some("vault_locked".to_owned()))
            } else if own.is_some() {
                ("waiting", own.clone())
            } else {
                ("running", None)
            };
            let left = (
                totals.files + totals.lost_files,
                totals.bytes + totals.lost_bytes,
            );
            Some(FetchBackStatus {
                then: if then == FetchBack::Keep {
                    "keep"
                } else {
                    "disconnect"
                },
                remove_files: then == FetchBack::Remove,
                state: name,
                retry_at: retry_at
                    .filter(|at| reason.is_some() && reason == own && *at > now_ms())
                    .map(from_ms),
                reason,
                done_files: (settings.fetch_total_files - left.0).max(0),
                total_files: settings.fetch_total_files.max(left.0),
                done_bytes: (settings.fetch_total_bytes - left.1).max(0),
                total_bytes: settings.fetch_total_bytes.max(left.1),
                needed_bytes: totals.bytes,
                free_bytes: free_bytes(&state.config.data_dir)?,
            })
        }
    };
    Ok(OffloadStatus {
        enabled: settings.enabled,
        older_than_days: OLDER_THAN_DAYS,
        state: name,
        reason,
        files: totals.files,
        bytes: totals.bytes,
        lost_files: totals.lost_files,
        lost_bytes: totals.lost_bytes,
        fetch_back,
    })
}

/// Why Drive cannot simply be disconnected.
pub(super) async fn only_on_drive(state: &AppState, user_id: Uuid) -> Result<AppError, AppError> {
    let totals = state.db.offload_totals(user_id).await?;
    Ok(AppError::conflict_code(
        "files_only_on_drive",
        "some files are only on Google Drive; bring them back first",
    )
    .with_details(json!({
        "files": totals.files, "bytes": totals.bytes, "lost_files": totals.lost_files,
    })))
}

/// The user turns keeping old files only on Drive on or off.
pub(super) async fn choose(state: &AppState, user_id: Uuid, on: bool) -> Result<(), AppError> {
    let db = &state.db;
    if db.offload_settings(user_id).await?.enabled == on {
        return Ok(());
    }
    if on && !db.start_offloading(user_id).await? {
        return Err(AppError::conflict_code(
            "fetch_back_in_progress",
            "files are being brought back from Google Drive",
        ));
    }
    if !on {
        db.end_offloading(user_id).await?;
    }
    Ok(())
}

/// May this Google account be linked although files are only on Drive? The app
/// sees only its own files, so finding one of them proves the account.
pub(super) async fn is_same_drive(
    state: &AppState,
    user_id: Uuid,
    token: &str,
    email: Option<&str>,
) -> Result<bool, AppError> {
    let mut present = state.db.list_offloaded(user_id).await?;
    present.retain(|_, file| !file.lost);
    if present.is_empty() {
        return Ok(true);
    }
    let linked = state.db.get_drive_account(user_id).await?;
    let known = linked.and_then(|account| account.google_email);
    if let (Some(known), Some(email)) = (known, email) {
        if known.eq_ignore_ascii_case(email) {
            return Ok(true);
        }
    }
    for file in present.values().take(SAMPLES) {
        match media_drive::get_file(&state.config, token, &file.drive_file_id).await {
            Ok(Some(_)) => return Ok(true),
            Ok(None) => {}
            Err(error) => {
                return Err(AppError::bad_gateway(format!(
                    "Google Drive did not answer: {error:?}"
                )));
            }
        }
    }
    Ok(false)
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
struct FetchBackRequest {
    disconnect: bool,
    remove_files: bool,
}

async fn fetch_back(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
    Json(input): Json<FetchBackRequest>,
) -> Result<(StatusCode, Json<DriveBackupStatus>), AppError> {
    let user_id = ready(&state, &session.user).await?;
    let totals = state.db.offload_totals(user_id).await?;
    if !totals.any() {
        return Err(AppError::conflict_code(
            "nothing_to_fetch",
            "no file is only on Google Drive",
        ));
    }
    let needed = u64::try_from(totals.bytes + totals.lost_bytes).unwrap_or(0);
    let free = free_bytes(&state.config.data_dir)?;
    if free < needed.saturating_add(DISK_RESERVE) {
        return Err(AppError::conflict_code(
            "server_disk_full",
            "the server does not have enough space for these files",
        )
        .with_details(json!({
            "needed_bytes": needed.saturating_add(DISK_RESERVE), "free_bytes": free,
        })));
    }
    let then = match (input.disconnect, input.remove_files) {
        (true, true) => FetchBack::Remove,
        (true, false) => FetchBack::Disconnect,
        (false, _) => FetchBack::Keep,
    };
    state.db.start_fetch_back(user_id, then).await?;
    state.backup.wake_worker();
    let status = super::status_for(&state, user_id).await?;
    Ok((StatusCode::ACCEPTED, Json(status)))
}

/// Linked, and neither restoring nor disconnecting.
async fn ready(state: &AppState, user: &User) -> Result<Uuid, AppError> {
    let account = super::linked_user(state, user).await?;
    let linked = state.db.get_drive_account(account).await?;
    if !linked.is_some_and(|account| account.token_present()) {
        return Err(AppError::conflict_code(
            "drive_not_connected",
            "reconnect Google Drive first",
        ));
    }
    super::ensure_not_disconnecting(state, user.id).await?;
    restore::ensure_not_restoring(state, user.id).await?;
    Ok(user.id)
}

async fn cancel(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    super::ensure_encrypted(&session.user)?;
    state.db.end_fetch_back(session.user.id).await?;
    Ok(Json(super::status_for(&state, session.user.id).await?))
}

async fn resume(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<DriveBackupStatus>, AppError> {
    super::ensure_encrypted(&session.user)?;
    state.db.resume_offloading(session.user.id).await?;
    state.backup.wake_worker();
    Ok(Json(super::status_for(&state, session.user.id).await?))
}

async fn lost(
    State(state): State<Arc<AppState>>,
    AuthUser(session): AuthUser,
) -> Result<Json<Value>, AppError> {
    super::ensure_encrypted(&session.user)?;
    let files: Vec<Value> = state
        .db
        .lost_files(session.user.id, 100)
        .await?
        .into_iter()
        .map(|(id, size, since)| json!({"media_id": id, "size": size, "since": from_ms(since)}))
        .collect();
    Ok(Json(json!({ "files": files })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cache_is_bounded_by_age_and_size() {
        let dir = tempfile::tempdir().expect("dir");
        let user = dir.path().join("user");
        fs::create_dir(&user).expect("user");
        let now = SystemTime::now();
        for (name, hours, len) in [
            ("new", 1, 40),
            ("used", 2, 40),
            ("third", 3, 40),
            ("aged", 25, 1),
        ] {
            let path = user.join(name);
            fs::write(&path, vec![0; len]).expect("write");
            let file = fs::File::options().write(true).open(&path).expect("open");
            file.set_modified(now - Duration::from_secs(hours * 3600))
                .expect("age");
        }
        evict(dir.path(), 100, now);
        let mut left: Vec<_> = fs::read_dir(&user)
            .expect("list")
            .map(|entry| entry.expect("entry").file_name())
            .collect();
        left.sort();
        assert_eq!(left, ["new", "used"]);
    }

    #[test]
    fn the_cache_gives_only_what_it_was_given() {
        let dir = tempfile::tempdir().expect("dir");
        let key = UserKey::from_slice(&[7; 32]).expect("key");
        let id = Uuid::new_v4();
        let cache = |max_bytes| Cache {
            root: dir.path().to_owned(),
            dir: dir.path().join("user"),
            max_bytes,
        };
        let hash = crypto::sha256_hex(b"content");
        cache(3).write(id, &key, "aad", b"content");
        assert!(!cache(3).path(id).exists(), "too large to keep");
        cache(1000).write(id, &key, "aad", b"content");
        assert!(cache(1000).read(id, &key, "aad", "other").is_none());
        assert!(!cache(1000).path(id).exists(), "useless, so removed");
        cache(1000).write(id, &key, "aad", b"content");
        let content = cache(1000).read(id, &key, "aad", &hash).expect("hit");
        assert_eq!(*content, b"content");
    }
}
