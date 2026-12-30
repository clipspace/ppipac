//! Background copy of single media files to the user's Google Drive.
//!
//! A worker of its own, so neither messages nor the small vault archive ever
//! wait for a long upload. One pass ([`tick`]) serves every linked user once:
//!
//! 1. finish "delete from Drive and disconnect" when the user asked for it;
//! 2. delete copies of files that no longer exist here (needs no vault key);
//! 3. with the vault open, compare the media table with the backup state;
//! 4. after a new link, and weekly, compare the state with what is on Drive;
//! 5. upload one file, the newest first.
//!
//! Each step is written down before the network is used, so the server may stop
//! at any point. No database transaction is open during a request.
//!
//! What may be uploaded is decided by
//! [`crate::storage::UserStorage::media_backup_inventory`] and asked again right
//! before a file starts and before its last byte is sent.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, Instant, UNIX_EPOCH};

use chrono::{DateTime, Utc};
use rand::Rng;
use serde::Serialize;
use uuid::Uuid;

use super::media_crypto::{self, MediaEncryptor, MediaKeys, SALT_LEN};
use super::media_drive::{self, CallError, NewFile, RateLimiter, RemoteFile, UploadAnswer};
use super::media_store::{Hold, MediaChange, MediaRow, MediaSettings, MediaState, UploadPlan};
use crate::crypto;
use crate::db::DriveAccountRow;
use crate::error::AppError;
use crate::models::{from_ms, now_ms, StorageMode, User};
use crate::state::AppState;
use crate::storage::{MediaBackupReadError, MediaBackupVerdict, UserPaths, UserStorage};

const WORKER_INTERVAL: Duration = Duration::from_secs(5);
/// Bytes per request; a multiple of 256 KiB as Drive requires.
pub(super) const PART_BYTES: u64 = 4 * 1024 * 1024;
/// With several users waiting, a large file makes room after this much.
pub(super) const SLICE_BYTES: u64 = 32 * 1024 * 1024;
const MEDIA_FOLDER_NAME: &str = "media";
const MAX_ATTEMPTS: i64 = 3;
const DELETIONS_PER_PASS: i64 = 50;
/// Google refused to delete a file this often: stop letting it block others.
const MAX_DELETE_ATTEMPTS: i64 = 5;

const SECOND: i64 = 1000;
const MINUTE: i64 = 60 * SECOND;
const HOUR: i64 = 60 * MINUTE;
const DAY: i64 = 24 * HOUR;
const COMPARE_EVERY: i64 = 30 * SECOND;
const COMPARE_AT_LEAST_EVERY: i64 = 10 * MINUTE;
const SCAN_EVERY: i64 = 7 * DAY;
const FOLDER_CHECK_EVERY: i64 = HOUR;
/// Replacing a message shortly leaves its file without a message row; only a
/// file that stays unused after a deletion counts as removed.
pub(super) const UNUSED_GRACE: i64 = 2 * MINUTE;
/// Longer than any copy of a vanished file was ever kept back; tests wait this
/// long to see that it is kept for good.
#[cfg(test)]
pub(super) const MASS_DELETE_WAIT: i64 = DAY;

/* ------------------------------------------------------------------------- */
/* Runtime and status                                                        */
/* ------------------------------------------------------------------------- */

#[derive(Default)]
pub struct MediaRuntime {
    /// Held for a whole pass: there is never more than one upload at a time.
    worker: tokio::sync::Mutex<HashMap<Uuid, UserMemory>>,
    pub(super) wake: tokio::sync::Notify,
    limiter: Arc<RateLimiter>,
    /// Users whose old files are being removed here right now.
    removing: std::sync::Mutex<std::collections::HashSet<Uuid>>,
}

/// What may be forgotten on restart.
#[derive(Default)]
pub(super) struct UserMemory {
    compared_at: Option<i64>,
    compared_files: Option<[(u64, u128); 2]>,
    unused_since: HashMap<Uuid, i64>,
    folder_checked_at: Option<i64>,
    looked_for_old: super::offload::Looked,
    pub(super) restore_listing: Option<super::restore_files::Listing>,
    /// What the user's clients were last told about an active restore.
    restore_outline: Option<(Uuid, &'static str, Option<String>)>,
}

/// The worker, kept from starting anything.
pub(super) struct Held<'a>(tokio::sync::MutexGuard<'a, HashMap<Uuid, UserMemory>>);

impl Held<'_> {
    pub(super) fn forget(&mut self, user_id: Uuid) {
        self.0.remove(&user_id);
    }
}

impl MediaRuntime {
    /// Wait for the running pass and keep the worker out while the result lives.
    pub(super) async fn hold(&self) -> Held<'_> {
        Held(self.worker.lock().await)
    }

    pub(super) fn set_removing(&self, user_id: Uuid, removing: bool) {
        let mut users = self
            .removing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if removing {
            users.insert(user_id);
        } else {
            users.remove(&user_id);
        }
    }

    pub(super) fn is_removing(&self, user_id: Uuid) -> bool {
        self.removing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .contains(&user_id)
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct MediaStatus {
    pub state: &'static str,
    pub reason: Option<&'static str>,
    pub retry_at: Option<DateTime<Utc>>,
    pub total_files: i64,
    pub done_files: i64,
    pub pending_files: i64,
    pub failed_files: i64,
    pub total_bytes: i64,
    pub done_bytes: i64,
    pub pending_bytes: i64,
    pub failed_bytes: i64,
    pub last_uploaded_at: Option<DateTime<Utc>>,
}

pub async fn status(
    state: &AppState,
    user_id: Uuid,
    account: Option<&DriveAccountRow>,
    settings: &MediaSettings,
) -> Result<MediaStatus, AppError> {
    let totals = match account {
        Some(_) => state.db.drive_media_totals(user_id).await?,
        None => Default::default(),
    };
    let locked = state.unlocks.peek_key(user_id).is_none();
    let (name, reason) = match account {
        None => ("off", None),
        Some(_) if !settings.media_enabled || settings.disconnecting => ("off", None),
        Some(account) if !account.token_present() => ("blocked", Some("access_revoked")),
        Some(_) if settings.hold == Some(Hold::AccessRevoked) => {
            ("blocked", Some("access_revoked"))
        }
        Some(_) if settings.paused => ("paused", None),
        Some(_) if totals.pending_files == 0 => {
            if settings.scan_needed && locked {
                // Not looked at yet: there may well be something to upload.
                ("waiting", Some("vault_locked"))
            } else if totals.total_files == 0 {
                ("idle", None)
            } else {
                ("done", None)
            }
        }
        Some(_) if settings.hold == Some(Hold::DriveFull) => ("blocked", Some("drive_full")),
        Some(_) if locked => ("waiting", Some("vault_locked")),
        Some(_) => match settings.hold {
            Some(hold) => ("waiting", Some(hold.code())),
            None => ("running", None),
        },
    };
    let held = reason.is_some() && reason == settings.hold.map(Hold::code);
    let done_bytes = totals.done_bytes + totals.partial_bytes;
    let pending_bytes = totals.pending_bytes - totals.partial_bytes;
    Ok(MediaStatus {
        state: name,
        reason,
        retry_at: settings
            .hold_until
            .filter(|until| held && *until > now_ms())
            .map(from_ms),
        total_files: totals.total_files,
        done_files: totals.done_files,
        pending_files: totals.pending_files,
        failed_files: totals.failed_files,
        total_bytes: done_bytes + pending_bytes + totals.failed_bytes,
        done_bytes,
        pending_bytes,
        failed_bytes: totals.failed_bytes,
        last_uploaded_at: account.and(settings.last_uploaded_at).map(from_ms),
    })
}

/* ------------------------------------------------------------------------- */
/* Worker                                                                    */
/* ------------------------------------------------------------------------- */

pub fn spawn(state: &AppState) {
    let worker = Arc::new(state.detached());
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(WORKER_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _ = ticker.tick() => {}
                () = worker.backup.media.wake.notified() => {}
            }
            loop {
                match tick(&worker, now_ms()).await {
                    Ok(true) => {}
                    Ok(false) => break,
                    Err(error) => {
                        tracing::debug!(code = error.code(), "Drive media pass failed");
                        break;
                    }
                }
            }
        }
    });
}

/// Time as the caller of [`tick`] sees it, moving on during a long pass.
#[derive(Clone, Copy)]
pub(super) struct Clock {
    pub(super) base: i64,
    pub(super) started: Instant,
}

impl Clock {
    pub(super) fn now(self) -> i64 {
        let passed = i64::try_from(self.started.elapsed().as_millis()).unwrap_or(0);
        self.base.saturating_add(passed)
    }
}

/// Why the work for a user ends early.
pub(super) enum Stop {
    /// Google or the network is in the way of everything.
    Google(CallError),
    /// Paused, switched off, disconnected, or the vault was locked.
    Interrupted,
    Internal(AppError),
}

impl From<AppError> for Stop {
    fn from(error: AppError) -> Self {
        Self::Internal(error)
    }
}

impl From<CallError> for Stop {
    fn from(error: CallError) -> Self {
        Self::Google(error)
    }
}

pub(super) struct Ctx<'a> {
    pub(super) state: &'a AppState,
    pub(super) account: &'a DriveAccountRow,
    pub(super) user: &'a User,
    pub(super) clock: Clock,
}

/// Run a Drive call with an access token; a refused token is renewed once.
macro_rules! authed {
    ($ctx:expr, $token:ident => $call:expr) => {{
        let $token = $ctx.token(false).await?;
        match $call.await {
            Err(CallError::Unauthorized) => {
                let $token = $ctx.token(true).await?;
                match $call.await {
                    Err(CallError::Unauthorized) => Err(CallError::Access),
                    answer => answer,
                }
            }
            answer => answer,
        }
    }};
}
pub(super) use authed;

impl Ctx<'_> {
    pub(super) fn id(&self) -> Uuid {
        self.user.id
    }

    pub(super) async fn token(&self, renew: bool) -> Result<String, CallError> {
        let state = self.state;
        Ok(super::access_token(state, self.account, renew).await?)
    }

    /// Still linked to the same Google account?
    pub(super) async fn linked(&self) -> Result<bool, AppError> {
        let account = self.state.db.get_drive_account(self.id()).await?;
        Ok(account.is_some_and(|account| {
            account.token_present() && account.connected_at == self.account.connected_at
        }))
    }

    /// The user may pause, lock or disconnect in the middle of a file.
    async fn may_upload(&self) -> Result<(), Stop> {
        let settings = self.state.db.drive_media_settings(self.id()).await?;
        let wanted = settings.media_enabled
            && !settings.paused
            && !settings.disconnecting
            && self.state.db.active_restore(self.id()).await?.is_none();
        if wanted && self.linked().await? && self.state.unlocks.peek_key(self.id()).is_some() {
            Ok(())
        } else {
            Err(Stop::Interrupted)
        }
    }
}

/// One pass over all users. Returns whether there is more to do right away.
/// Deterministic tests call this directly with a chosen time.
pub async fn tick(state: &AppState, now: i64) -> Result<bool, AppError> {
    let Ok(mut memory) = state.backup.media.worker.try_lock() else {
        return Ok(false);
    };
    let clock = Clock {
        base: now,
        started: Instant::now(),
    };
    let accounts: Vec<DriveAccountRow> = state
        .db
        .list_drive_accounts()
        .await?
        .into_iter()
        .filter(DriveAccountRow::token_present)
        .collect();
    memory.retain(|id, _| accounts.iter().any(|account| account.user_id == *id));
    super::restore::sweep_previous(state, now).await?;
    super::offload::evict_cache(&state.config, now);
    let mut more = false;
    for account in &accounts {
        let Some(user) = state.db.find_user_by_id(account.user_id).await? else {
            continue;
        };
        if !matches!(user.storage_mode, StorageMode::Encrypted) {
            continue;
        }
        let ctx = Ctx {
            state,
            account,
            user: &user,
            clock,
        };
        let memory = memory.entry(user.id).or_default();
        // The backup rests while the account is being restored.
        if let Some(restore) = state.db.active_restore(user.id).await? {
            match super::restore_files::serve(&ctx, memory, &restore).await {
                Ok(busy) => more |= busy,
                Err(error) => {
                    tracing::warn!(user_id = %user.id, code = error.code(), "restoring files failed");
                }
            }
            announce_restore(&ctx, memory).await?;
            continue;
        }
        match serve(&ctx, memory, accounts.len() > 1).await {
            Ok(busy) => more |= busy,
            Err(Stop::Interrupted) => {}
            Err(Stop::Google(error)) => note_google_error(&ctx, error).await?,
            // One user's broken database must not stop the others.
            Err(Stop::Internal(error)) => {
                tracing::warn!(user_id = %user.id, code = error.code(), "Drive media backup failed");
            }
        }
    }
    Ok(more)
}

/// Tell the user's clients when their restore begins or ends to wait.
async fn announce_restore(ctx: &Ctx<'_>, memory: &mut UserMemory) -> Result<(), AppError> {
    let outline = match ctx.state.db.active_restore(ctx.id()).await? {
        Some(restore) => {
            let id = restore.id;
            let (state, reason) = super::restore::outline(ctx.state, restore).await?;
            Some((id, state, reason))
        }
        None => None,
    };
    if outline.is_some() && outline != memory.restore_outline {
        super::restore::announce(ctx.state, ctx.id()).await;
    }
    memory.restore_outline = outline;
    Ok(())
}

async fn serve(ctx: &Ctx<'_>, memory: &mut UserMemory, others: bool) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let settings = db.drive_media_settings(ctx.id()).await?;
    let held = settings
        .hold_until
        .is_some_and(|until| until > ctx.clock.now());
    // A full Drive stops uploads only; deleting is what helps.
    let offline = held && settings.hold != Some(Hold::DriveFull);
    if settings.disconnecting {
        return if offline {
            Ok(false)
        } else {
            remove_everything(ctx, &settings).await
        };
    }
    let mut busy = !offline && delete_due(ctx, &settings).await?;

    // Never extends the idle unlock window.
    let Some(key) = ctx.state.unlocks.peek_key(ctx.id()) else {
        return Ok(busy);
    };
    let keys = MediaKeys::new(&key, &ctx.user.username);
    let storage = ctx.state.storage.open(ctx.user, Some(key)).await?;
    if ctx.state.unlocks.peek_key(ctx.id()).is_none() {
        // Locked while opening: do not leave a fresh handle behind.
        ctx.state.storage.invalidate(ctx.id()).await;
        return Ok(busy);
    }
    compare(ctx, memory, &storage, &settings).await?;
    if !offline {
        let back = super::offload::bring_back(ctx, &storage, &keys).await?;
        if back {
            // A copy may have waited for this to be deleted.
            memory.compared_at = None;
            clear_transient_hold(ctx, &settings).await?;
        }
        busy |= back;
        if !ctx.linked().await? {
            // Bringing back was the last step before disconnecting.
            return Ok(busy);
        }
    }
    // Bringing back may have turned into "delete everything".
    if db.drive_media_settings(ctx.id()).await?.disconnecting {
        return Ok(true);
    }
    if !settings.media_enabled || settings.paused || held {
        return Ok(busy);
    }
    let owner_tag = keys.owner_tag();
    if settings.owner_tag.as_deref() != Some(owner_tag.as_str()) {
        db.set_drive_owner_tag(ctx.id(), &owner_tag).await?;
    }
    let scan_due = settings
        .last_scan_at
        .is_none_or(|at| ctx.clock.now().saturating_sub(at) >= SCAN_EVERY);
    if settings.scan_needed || scan_due {
        scan(ctx, &storage, &keys, &owner_tag).await?;
        clear_transient_hold(ctx, &settings).await?;
    }
    if let Some(row) = db.next_drive_media(ctx.id(), ctx.clock.now()).await? {
        db.count_drive_media_attempt(ctx.id(), row.media_id, 1)
            .await?;
        let upload = Upload {
            ctx,
            keys: &keys,
            owner_tag: &owner_tag,
            storage: &storage,
            media_id: row.media_id,
            others,
        };
        let result = upload.run(&row, memory, &settings).await;
        if result.is_err() {
            // The file is not to blame.
            db.count_drive_media_attempt(ctx.id(), row.media_id, -1)
                .await?;
            if matches!(result, Err(Stop::Google(CallError::Unavailable)))
                && settings.hold == Some(Hold::Offline)
                && settings.hold_attempts >= 3
            {
                // Or maybe it is: let another file go first next time.
                db.postpone_drive_media(ctx.id(), row.media_id, ctx.clock.now() + 30 * MINUTE)
                    .await?;
            }
        }
        result?;
        return Ok(true);
    }
    let looked = &mut memory.looked_for_old;
    busy |= super::offload::remove_old(ctx, looked, &storage, &keys).await?;
    Ok(busy)
}

async fn clear_transient_hold(ctx: &Ctx<'_>, settings: &MediaSettings) -> Result<(), AppError> {
    if settings.hold.is_some_and(|hold| hold != Hold::DriveFull) {
        ctx.state.db.clear_drive_hold(ctx.id()).await?;
    }
    Ok(())
}

/// Wait time after the `n`th failure in a row (from 0), doubling up to `max`,
/// with some jitter so several servers do not return in step.
pub(super) fn backoff(first: i64, max: i64, n: i64) -> i64 {
    let factor = 1_i64 << n.clamp(0, 20);
    let wait = first.saturating_mul(factor).min(max);
    wait + rand::thread_rng().gen_range(0..=wait / 4)
}

async fn note_google_error(ctx: &Ctx<'_>, error: CallError) -> Result<(), AppError> {
    let db = &ctx.state.db;
    tracing::debug!(user_id = %ctx.id(), ?error, "Drive media backup has to wait");
    if !ctx.linked().await? {
        // The answer concerns a link that is gone already.
        return Ok(());
    }
    let settings = db.drive_media_settings(ctx.id()).await?;
    let hold = match error {
        CallError::Revoked => {
            ctx.state.backup.clear_token(ctx.id());
            db.clear_drive_token_invalid(ctx.id(), &ctx.account.refresh_token_enc, ctx.clock.now())
                .await?;
            if settings.disconnecting {
                db.abort_drive_removal(ctx.id()).await?;
            }
            return Ok(());
        }
        CallError::Access => Hold::AccessRevoked,
        CallError::DriveFull => Hold::DriveFull,
        CallError::RateLimited(_) => Hold::RateLimited,
        _ => Hold::Offline,
    };
    let repeats = if settings.hold == Some(hold) {
        settings.hold_attempts
    } else {
        0
    };
    let wait = match error {
        CallError::RateLimited(asked) => {
            let asked = asked.map_or(0, |wait| i64::try_from(wait.as_millis()).unwrap_or(DAY));
            backoff(30 * SECOND, HOUR, repeats).max(asked.min(DAY))
        }
        CallError::Access | CallError::DriveFull => 6 * HOUR,
        _ => backoff(15 * SECOND, 15 * MINUTE, repeats),
    };
    db.set_drive_hold(ctx.id(), hold, ctx.clock.now() + wait)
        .await
}

/* ------------------------------------------------------------------------- */
/* Deleting                                                                  */
/* ------------------------------------------------------------------------- */

/// Delete a batch of condemned copies. Returns whether there are more.
async fn delete_due(ctx: &Ctx<'_>, settings: &MediaSettings) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let due = db
        .due_drive_deletions(ctx.id(), ctx.clock.now(), DELETIONS_PER_PASS)
        .await?;
    let full = i64::try_from(due.len()).unwrap_or(0) == DELETIONS_PER_PASS;
    for (index, (file_id, attempts)) in due.iter().enumerate() {
        if !ctx.linked().await? {
            return Err(Stop::Interrupted);
        }
        let config = &ctx.state.config;
        match authed!(ctx, token => media_drive::delete_file(config, &token, file_id)) {
            Ok(()) => db.finish_drive_deletion(ctx.id(), file_id).await?,
            Err(CallError::Rejected | CallError::Conflict | CallError::NotFound) => {
                let wait = if *attempts + 1 >= MAX_DELETE_ATTEMPTS {
                    DAY
                } else {
                    MINUTE
                };
                db.postpone_drive_deletion(ctx.id(), file_id, ctx.clock.now() + wait)
                    .await?;
            }
            Err(error) => return Err(error.into()),
        }
        if index == 0 {
            clear_transient_hold(ctx, settings).await?;
        }
    }
    Ok(full)
}

/// "Delete from Drive and disconnect". Works with a locked vault. Only files
/// known by id or carrying this account's mark are touched, never a folder:
/// it may hold things of the user or of another ppipac account.
async fn remove_everything(ctx: &Ctx<'_>, settings: &MediaSettings) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    // An archive upload that is still running would be left behind.
    let lock = ctx.state.backup.user_lock(ctx.id());
    let Ok(_guard) = lock.try_lock() else {
        return Ok(false);
    };
    db.condemn_drive_files(ctx.id(), ctx.clock.now()).await?;
    if delete_due(ctx, settings).await? {
        return Ok(true);
    }
    let (waiting, given_up) = db.drive_deletions(ctx.id(), MAX_DELETE_ATTEMPTS).await?;
    if waiting > 0 {
        return Ok(false);
    }
    let owner_tag = settings.owner_tag.clone().or_else(|| {
        let key = ctx.state.unlocks.peek_key(ctx.id())?;
        Some(MediaKeys::new(&key, &ctx.user.username).owner_tag())
    });
    if let Some(tag) = owner_tag {
        let config = &ctx.state.config;
        let found: Vec<String> =
            authed!(ctx, token => media_drive::list_owned(config, &token, &tag))?
                .into_iter()
                .map(|file| file.id)
                .filter(|id| !given_up.contains(id))
                .collect();
        if !found.is_empty() {
            db.add_drive_deletions(ctx.id(), &found, true, ctx.clock.now())
                .await?;
            return Ok(true);
        }
    }
    // The user may have changed their mind and disconnected without deleting,
    // and even linked again, while the requests were running.
    let current = db.drive_media_settings(ctx.id()).await?;
    if !current.disconnecting || !ctx.linked().await? {
        return Err(Stop::Interrupted);
    }
    if !given_up.is_empty() {
        tracing::warn!(
            user_id = %ctx.id(),
            files = given_up.len(),
            "Google refused to delete some backup files"
        );
    }
    ctx.state.backup.clear_token(ctx.id());
    ctx.state.backup.remove_watch(ctx.id());
    db.finish_drive_removal(ctx.id()).await?;
    Ok(false)
}

/* ------------------------------------------------------------------------- */
/* Comparing                                                                 */
/* ------------------------------------------------------------------------- */

fn database_files(ctx: &Ctx<'_>) -> Option<[(u64, u128); 2]> {
    let paths = UserPaths::new(&ctx.state.config.data_dir, &ctx.user.username).ok()?;
    let main = paths.messages_db();
    let wal = main.with_file_name("messages.db-wal");
    Some([main, wal].map(|path| {
        std::fs::metadata(path).map_or((0, 0), |file| {
            let changed = file
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok());
            (file.len(), changed.map_or(0, |time| time.as_nanos()))
        })
    }))
}

/// Queue new files and condemn copies of files that are gone or must not be
/// kept. Runs only after the user's database was opened successfully.
async fn compare(
    ctx: &Ctx<'_>,
    memory: &mut UserMemory,
    storage: &UserStorage,
    settings: &MediaSettings,
) -> Result<(), AppError> {
    let now = ctx.clock.now();
    let files = database_files(ctx);
    if let Some(at) = memory.compared_at {
        let age = now.saturating_sub(at);
        let quiet = files == memory.compared_files && memory.unused_since.is_empty();
        if age < COMPARE_EVERY || (quiet && age < COMPARE_AT_LEAST_EVERY) {
            return Ok(());
        }
    }
    let db = &ctx.state.db;
    let inventory = storage.media_backup_inventory(None).await?;
    let rows: HashMap<Uuid, MediaRow> = db
        .list_drive_media(ctx.id())
        .await?
        .into_iter()
        .map(|row| (row.media_id, row))
        .collect();
    let offloaded = compare_offloaded(ctx, storage, &inventory).await?;
    let mut changes = Vec::new();
    for item in inventory.items.values() {
        let row = rows.get(&item.id);
        match item.verdict {
            MediaBackupVerdict::Allowed => match row {
                Some(row) => {
                    let is_replaced = matches!(
                        (&row.sha256, &item.sha256),
                        (Some(known), Some(current)) if known != current
                    );
                    let reappeared = row.state == MediaState::Failed
                        && row.last_error_code.as_deref() == Some("missing_local")
                        && storage.media_file_exists(item.id);
                    if (is_replaced && !offloaded.contains(&item.id)) || reappeared {
                        changes.push(queue(item));
                    }
                }
                None if settings.media_enabled => changes.push(queue(item)),
                None => {}
            },
            MediaBackupVerdict::Never | MediaBackupVerdict::Deleted => {
                if row.is_some() && !offloaded.contains(&item.id) {
                    changes.push(MediaChange::Remove { media_id: item.id });
                }
            }
            MediaBackupVerdict::Unreferenced | MediaBackupVerdict::Unknown => {}
        }
    }

    // A copy goes only with evidence of a deletion. Rows that merely vanished
    // point to a lost or replaced database, and then the copies on Drive are
    // all that is left: no number of missing files and no waiting time makes
    // it right to delete them.
    let deleted_but_listed = |id: &Uuid| {
        inventory.deleted.contains(id)
            && inventory
                .items
                .get(id)
                .is_some_and(|item| item.verdict == MediaBackupVerdict::Unreferenced)
    };
    memory.unused_since.retain(|id, _| deleted_but_listed(id));
    for (id, row) in &rows {
        if deleted_but_listed(id) {
            let since = *memory.unused_since.entry(*id).or_insert(now);
            if now.saturating_sub(since) >= UNUSED_GRACE && !offloaded.contains(id) {
                changes.push(MediaChange::Remove { media_id: *id });
            }
        } else if !inventory.items.contains_key(id) {
            if inventory.deleted.contains(id) {
                changes.push(MediaChange::Remove { media_id: *id });
            } else if row.state != MediaState::Done {
                changes.push(MediaChange::Forget { media_id: *id });
            }
        }
    }
    db.apply_drive_media_changes(ctx.id(), &changes, now)
        .await?;
    memory.compared_at = Some(now);
    memory.compared_files = files;
    Ok(())
}

/// Bring the records of files that are only on Drive in line with what is here.
/// Returns the files whose copy has to stay for now.
async fn compare_offloaded(
    ctx: &Ctx<'_>,
    storage: &UserStorage,
    inventory: &crate::storage::MediaBackupInventory,
) -> Result<std::collections::HashSet<Uuid>, AppError> {
    let db = &ctx.state.db;
    let mut only_there = std::collections::HashSet::new();
    for (id, file) in db.list_offloaded(ctx.id()).await? {
        let verdict = inventory.items.get(&id).map(|item| item.verdict);
        if storage.media_file_exists(id) {
            // Interrupted before the file was removed, or put back by hand.
            db.forget_offloaded(ctx.id(), id).await?;
        } else if verdict.is_none() && inventory.deleted.contains(&id) {
            // Deleted for good, so its copy goes as well.
            let copy = [file.drive_file_id];
            db.add_drive_deletions(ctx.id(), &copy, false, ctx.clock.now())
                .await?;
            db.forget_offloaded(ctx.id(), id).await?;
        } else {
            let unused = verdict == Some(MediaBackupVerdict::Unreferenced)
                && inventory.deleted.contains(&id);
            let must_leave_drive = unused
                || matches!(
                    verdict,
                    Some(MediaBackupVerdict::Never | MediaBackupVerdict::Deleted)
                );
            if must_leave_drive && file.lost {
                db.forget_offloaded(ctx.id(), id).await?;
                continue;
            }
            if must_leave_drive && !file.want_back {
                // The app keeps the content of deleted messages. Without this
                // the user would lose it by deleting the message.
                db.want_offloaded_back(ctx.id(), id).await?;
            }
            only_there.insert(id);
        }
    }
    Ok(only_there)
}

fn queue(item: &crate::storage::MediaBackupItem) -> MediaChange {
    MediaChange::Queue {
        media_id: item.id,
        size: item.size,
        sha256: item.sha256.clone(),
        sort_at: item.sort_at,
    }
}

pub(super) fn sha256_bytes(hex: &str) -> Option<[u8; 32]> {
    let mut bytes = [0_u8; 32];
    if hex.len() != 64 || !hex.is_ascii() {
        return None;
    }
    for (index, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&hex[index * 2..index * 2 + 2], 16).ok()?;
    }
    Some(bytes)
}

/// Recognise copies that are on Drive already and notice those that are not
/// there any more.
async fn scan(
    ctx: &Ctx<'_>,
    storage: &UserStorage,
    keys: &MediaKeys,
    owner_tag: &str,
) -> Result<(), Stop> {
    let db = &ctx.state.db;
    let config = &ctx.state.config;
    let started = ctx.clock.now();
    let mut remote: HashMap<String, Vec<RemoteFile>> = HashMap::new();
    for file in authed!(ctx, token => media_drive::list_owned(config, &token, owner_tag))? {
        if file.is_media() {
            remote.entry(file.name.clone()).or_default().push(file);
        }
    }
    let rows: HashMap<Uuid, MediaRow> = db
        .list_drive_media(ctx.id())
        .await?
        .into_iter()
        .map(|row| (row.media_id, row))
        .collect();
    let inventory = storage.media_backup_inventory(None).await?;
    let offloaded = db.list_offloaded(ctx.id()).await?;
    let damaged = db.damaged_in_last_restore(ctx.id()).await?;
    if !ctx.linked().await? {
        return Err(Stop::Interrupted);
    }

    let mut surplus = Vec::new();
    for item in inventory.items.values() {
        let copies = remote.remove(&keys.drive_name(item.id)).unwrap_or_default();
        let only_there = offloaded.get(&item.id);
        match item.verdict {
            MediaBackupVerdict::Never | MediaBackupVerdict::Deleted if only_there.is_some() => {
                // Its content comes back first, see `compare_offloaded`.
                continue;
            }
            MediaBackupVerdict::Never | MediaBackupVerdict::Deleted => {
                surplus.extend(copies.into_iter().map(|file| file.id));
                continue;
            }
            MediaBackupVerdict::Unreferenced | MediaBackupVerdict::Unknown => continue,
            MediaBackupVerdict::Allowed => {}
        }
        let Some(row) = rows.get(&item.id) else {
            continue;
        };
        let known = row.sha256.as_deref().or(item.sha256.as_deref());
        let size = u64::try_from(row.plain_size).unwrap_or(0);
        let expected_size = i64::try_from(media_crypto::encrypted_len(size)).unwrap_or(-1);
        let expected_tag = known
            .and_then(sha256_bytes)
            .map(|sha256| keys.content_tag(item.id, &sha256));
        let is_current = |file: &RemoteFile| {
            file.md5.is_some()
                && file.size == Some(expected_size)
                && expected_tag.is_some()
                && file.content_tag() == expected_tag.as_deref()
                // The very upload we remember must also have the bytes we sent.
                && (row.drive_file_id.as_deref() != Some(file.id.as_str())
                    || row.md5.is_none()
                    || row.md5 == file.md5)
        };
        let ours = copies
            .iter()
            .find(|file| row.drive_file_id.as_deref() == Some(file.id.as_str()) && is_current(file))
            .or_else(|| copies.iter().find(|file| is_current(file)));
        if let Some(file) = ours {
            if let (Some(_), Some(md5)) = (only_there, &file.md5) {
                db.repoint_offloaded(ctx.id(), item.id, &file.id, md5, started)
                    .await?;
            }
            if row.state != MediaState::Done || row.drive_file_id.as_deref() != Some(&file.id) {
                let md5 = file.md5.as_deref().unwrap_or_default();
                db.adopt_drive_media(ctx.id(), item.id, &file.id, expected_size, md5, started)
                    .await?;
            }
            if only_there.is_some() {
                // With nothing here a second copy is welcome.
                continue;
            }
            if !storage.media_file_exists(item.id) {
                // For example after a restore that was cancelled.
                if !damaged.contains(&item.id) {
                    db.note_only_on_drive(ctx.id(), item.id, started).await?;
                }
                continue;
            }
            surplus.extend(
                copies
                    .iter()
                    .filter(|other| other.id != file.id && is_current(other))
                    .map(|other| other.id.clone()),
            );
        } else if let Some(only_there) = only_there {
            look_for_offloaded(ctx, only_there).await?;
        } else if row.state == MediaState::Done {
            // A fresh upload may be missing from the listing for a moment.
            let fresh = row.uploaded_at.is_some_and(|at| at > started - HOUR);
            let there = match (&row.drive_file_id, fresh) {
                (Some(id), true) => {
                    authed!(ctx, token => media_drive::get_file(config, &token, id))?
                        .is_some_and(|file| !file.trashed && file.md5 == row.md5)
                }
                _ => false,
            };
            if !there {
                db.requeue_lost_drive_media(ctx.id(), item.id, started)
                    .await?;
            }
        }
    }
    // An upload may complete after its file was deleted here, or the file may
    // have been deleted while no Drive was linked.
    for id in &inventory.deleted {
        if !inventory.items.contains_key(id) {
            let copies = remote.remove(&keys.drive_name(*id)).unwrap_or_default();
            surplus.extend(copies.into_iter().map(|file| file.id));
        }
    }
    // Copies of files this server has never heard of stay: they may come from
    // a newer state than the one that was restored here.
    let unknown: usize = remote.values().map(Vec::len).sum();
    if unknown > 0 {
        tracing::info!(user_id = %ctx.id(), files = unknown, "unknown media copies on Drive");
    }
    db.add_drive_deletions(ctx.id(), &surplus, false, started)
        .await?;
    db.finish_drive_scan(ctx.id(), started).await?;
    Ok(())
}

/// The only copy of a file is not among the listed ones.
async fn look_for_offloaded(
    ctx: &Ctx<'_>,
    file: &super::offload_store::Offloaded,
) -> Result<(), Stop> {
    let db = &ctx.state.db;
    let config = &ctx.state.config;
    let copy = &file.drive_file_id;
    let found = authed!(ctx, token => media_drive::get_file(config, &token, copy))?;
    match found {
        Some(found) if found.md5.as_ref() == Some(&file.md5) => {
            if found.trashed {
                // Google empties the bin after 30 days.
                db.want_offloaded_back(ctx.id(), file.media_id).await?;
            }
        }
        _ => {
            db.mark_offloaded_lost(ctx.id(), file.media_id, ctx.clock.now())
                .await?;
        }
    }
    Ok(())
}

/* ------------------------------------------------------------------------- */
/* Uploading                                                                 */
/* ------------------------------------------------------------------------- */

struct Upload<'a> {
    ctx: &'a Ctx<'a>,
    keys: &'a MediaKeys,
    owner_tag: &'a str,
    storage: &'a Arc<UserStorage>,
    media_id: Uuid,
    others: bool,
}

/// A file ready to be sent: the bytes and the record they belong to.
struct Prepared {
    source: Arc<MediaEncryptor>,
    drive_file_id: String,
    sha256: [u8; 32],
    size: u64,
    md5: String,
}

impl Upload<'_> {
    /// Upload one file, or as much of it as possible. An error concerns the
    /// whole queue; trouble with this file alone is recorded and is `Ok`.
    async fn run(
        &self,
        row: &MediaRow,
        memory: &mut UserMemory,
        settings: &MediaSettings,
    ) -> Result<(), Stop> {
        let db = &self.ctx.state.db;
        if row.attempts >= MAX_ATTEMPTS {
            return self.fail(row, "unknown").await;
        }
        self.ctx.may_upload().await?;
        let Some(expected) = self.still_allowed().await? else {
            return Ok(());
        };
        let Some((prepared, resumable)) = self.prepare(row, expected).await? else {
            return Ok(());
        };
        let config = &self.ctx.state.config;

        let mut session = None;
        let mut offset = 0;
        if resumable {
            let stored = row.session_enc.as_deref().and_then(|sealed| {
                media_drive::open_session(config, self.ctx.id(), self.media_id, sealed)
            });
            if let Some(address) = stored {
                match authed!(self.ctx, token =>
                    media_drive::upload_offset(config, &token, &address, prepared.size))
                {
                    Ok(UploadAnswer::Incomplete(received)) => {
                        offset = received.min(prepared.size);
                        session = Some(address);
                    }
                    Ok(UploadAnswer::Complete(file)) => {
                        return self.finish(row, &prepared, Some(file)).await;
                    }
                    // The session is over; look for the file, then start again.
                    Err(CallError::NotFound | CallError::Rejected | CallError::Conflict) => {}
                    Err(error) => return Err(error.into()),
                }
            }
            if session.is_none() {
                if let Some(file) = self.on_drive(&prepared).await? {
                    return self.finish(row, &prepared, Some(file)).await;
                }
            }
        }

        let mut new_sessions = 0;
        let mut renewed = false;
        let mut stalled = 0;
        let mut sent = 0;
        loop {
            self.ctx.may_upload().await?;
            let address = match &session {
                Some(address) => address.clone(),
                None => {
                    new_sessions += 1;
                    if new_sessions > 2 {
                        db.set_drive_media_session(
                            self.ctx.id(),
                            self.media_id,
                            &prepared.drive_file_id,
                            None,
                            self.ctx.clock.now(),
                        )
                        .await?;
                        return self.fail(row, "upload_rejected").await;
                    }
                    match self.open_session(&prepared, memory, settings).await? {
                        Ok(address) => {
                            offset = 0;
                            session.insert(address).clone()
                        }
                        Err(CallError::Conflict) => {
                            // Uploaded before, but the answer got lost.
                            let file = self.on_drive(&prepared).await?;
                            return self.finish(row, &prepared, file).await;
                        }
                        Err(_) => return self.fail(row, "upload_rejected").await,
                    }
                }
            };
            if self.others && sent >= SLICE_BYTES {
                // The rest continues from here in the next round.
                return Err(Stop::Interrupted);
            }
            let len = PART_BYTES.min(prepared.size - offset);
            if offset + len == prepared.size && self.still_allowed().await?.is_none() {
                return Ok(());
            }
            let token = self.ctx.token(false).await?;
            let answer = if len == 0 {
                media_drive::upload_offset(config, &token, &address, prepared.size).await
            } else {
                media_drive::upload_part(
                    config,
                    &token,
                    &address,
                    &prepared.source,
                    &self.ctx.state.backup.media.limiter,
                    offset,
                    len,
                )
                .await
            };
            match answer {
                Ok(UploadAnswer::Complete(file)) => {
                    return self.finish(row, &prepared, Some(file)).await;
                }
                Ok(UploadAnswer::Incomplete(received)) => {
                    if received > prepared.size {
                        return self.fail(row, "upload_rejected").await;
                    }
                    if received <= offset {
                        stalled += 1;
                        if stalled > 2 {
                            return self.fail(row, "upload_rejected").await;
                        }
                    } else {
                        stalled = 0;
                        sent += received - offset;
                    }
                    offset = received;
                    db.set_drive_media_progress(
                        self.ctx.id(),
                        self.media_id,
                        &prepared.drive_file_id,
                        i64::try_from(received).unwrap_or(i64::MAX),
                        self.ctx.clock.now(),
                    )
                    .await?;
                    clear_transient_hold(self.ctx, settings).await?;
                }
                Err(CallError::Unauthorized) if !renewed => {
                    renewed = true;
                    let token = self.ctx.token(true).await?;
                    match media_drive::upload_offset(config, &token, &address, prepared.size).await
                    {
                        Ok(UploadAnswer::Incomplete(received)) => {
                            offset = received.min(prepared.size);
                        }
                        Ok(UploadAnswer::Complete(file)) => {
                            return self.finish(row, &prepared, Some(file)).await;
                        }
                        Err(CallError::Unauthorized) => return Err(CallError::Access.into()),
                        Err(CallError::NotFound | CallError::Rejected | CallError::Conflict) => {
                            session = None;
                        }
                        Err(error) => return Err(error.into()),
                    }
                }
                Err(CallError::Unauthorized) => return Err(CallError::Access.into()),
                Err(CallError::Conflict) => {
                    let file = self.on_drive(&prepared).await?;
                    return self.finish(row, &prepared, file).await;
                }
                Err(CallError::NotFound | CallError::Rejected) => session = None,
                Err(error) => return Err(error.into()),
            }
        }
    }

    /// Ask the user's database whether the file may still go to Drive; `None`
    /// means it may not and the backup state was adjusted. Otherwise the
    /// digest the database has for the content.
    async fn still_allowed(&self) -> Result<Option<Option<String>>, Stop> {
        let db = &self.ctx.state.db;
        let now = self.ctx.clock.now();
        let mut inventory = self
            .storage
            .media_backup_inventory(Some(self.media_id))
            .await?;
        let item = inventory.items.remove(&self.media_id);
        let media_id = self.media_id;
        let change = match item.as_ref().map(|item| item.verdict) {
            Some(MediaBackupVerdict::Allowed) => {
                return Ok(Some(item.and_then(|item| item.sha256)));
            }
            Some(MediaBackupVerdict::Never | MediaBackupVerdict::Deleted) => {
                Some(MediaChange::Remove { media_id })
            }
            None if inventory.deleted.contains(&media_id) => Some(MediaChange::Remove { media_id }),
            None => Some(MediaChange::Forget { media_id }),
            Some(MediaBackupVerdict::Unreferenced | MediaBackupVerdict::Unknown) => None,
        };
        if let Some(change) = change {
            db.apply_drive_media_changes(self.ctx.id(), &[change], now)
                .await?;
        } else {
            db.count_drive_media_attempt(self.ctx.id(), self.media_id, -1)
                .await?;
            db.postpone_drive_media(self.ctx.id(), self.media_id, now + 10 * MINUTE)
                .await?;
        }
        Ok(None)
    }

    /// Read and check the file and make sure its upload is on record. The flag
    /// tells whether an earlier upload of the same bytes can be continued.
    async fn prepare(
        &self,
        row: &MediaRow,
        expected: Option<String>,
    ) -> Result<Option<(Prepared, bool)>, Stop> {
        let storage = Arc::clone(self.storage);
        let media_id = self.media_id;
        let content = tokio::task::spawn_blocking(move || {
            storage
                .read_media_for_backup(media_id, expected.as_deref())
                .map(|content| (crypto::sha256(&content), content))
        })
        .await
        .map_err(|_| AppError::internal("reading a media file failed"))?;
        let (sha256, content) = match content {
            Ok(content) => content,
            Err(error) => {
                let code = match error {
                    MediaBackupReadError::Missing => "missing_local",
                    MediaBackupReadError::Unreadable => "read_failed",
                    MediaBackupReadError::Corrupt => "integrity",
                };
                self.fail(row, code).await?;
                return Ok(None);
            }
        };
        let plain_size = i64::try_from(content.len()).unwrap_or(i64::MAX);
        let sha256_hex = hex(&sha256);
        let planned = match (&row.drive_file_id, &row.salt, &row.md5) {
            (Some(id), Some(salt), Some(md5))
                if row.sha256.as_deref() == Some(sha256_hex.as_str()) =>
            {
                <[u8; SALT_LEN]>::try_from(salt.as_slice())
                    .ok()
                    .map(|salt| (id.clone(), salt, md5.clone()))
            }
            _ => None,
        };
        let salt = planned
            .as_ref()
            .map_or_else(media_crypto::new_salt, |(_, salt, _)| *salt);
        let source = Arc::new(MediaEncryptor::new(
            self.keys, media_id, &sha256, &salt, content,
        ));
        let size = source.encrypted_len();
        if let Some((drive_file_id, _, md5)) = planned {
            let prepared = Prepared {
                source,
                drive_file_id,
                sha256,
                size,
                md5,
            };
            return Ok(Some((prepared, true)));
        }

        let hashing = Arc::clone(&source);
        let md5 = tokio::task::spawn_blocking(move || hashing.md5())
            .await
            .map_err(|_| AppError::internal("hashing a media file failed"))?;
        let config = &self.ctx.state.config;
        let drive_file_id = match authed!(self.ctx, token => media_drive::generate_id(config, &token))
        {
            Ok(id) => id,
            Err(CallError::NotFound | CallError::Conflict | CallError::Rejected) => {
                self.fail(row, "upload_rejected").await?;
                return Ok(None);
            }
            Err(error) => return Err(error.into()),
        };
        // From here on the id is on record: whatever happens to the upload,
        // the next attempt finds this one instead of making a second copy.
        let plan = UploadPlan {
            drive_file_id: drive_file_id.clone(),
            salt: salt.to_vec(),
            plain_size,
            cipher_size: i64::try_from(size).unwrap_or(i64::MAX),
            sha256: sha256_hex,
            md5: md5.clone(),
        };
        self.ctx.may_upload().await?;
        let recorded = self
            .ctx
            .state
            .db
            .plan_drive_media(self.ctx.id(), media_id, &plan, self.ctx.clock.now())
            .await?;
        let prepared = Prepared {
            source,
            drive_file_id,
            sha256,
            size,
            md5,
        };
        Ok(recorded.then_some((prepared, false)))
    }

    /// Start a new upload session and store its address.
    async fn open_session(
        &self,
        prepared: &Prepared,
        memory: &mut UserMemory,
        settings: &MediaSettings,
    ) -> Result<Result<reqwest::Url, CallError>, Stop> {
        let config = &self.ctx.state.config;
        let name = self.keys.drive_name(self.media_id);
        let content_tag = self.keys.content_tag(self.media_id, &prepared.sha256);
        for attempt in 0..2 {
            let folder_id = self.folder(memory, settings, attempt > 0).await?;
            let file = NewFile {
                id: &prepared.drive_file_id,
                name: &name,
                folder_id: &folder_id,
                owner_tag: self.owner_tag,
                content_tag: &content_tag,
                size: prepared.size,
            };
            match authed!(self.ctx, token => media_drive::start_upload(config, &token, &file)) {
                Ok(address) => {
                    let sealed =
                        media_drive::seal_session(config, self.ctx.id(), self.media_id, &address);
                    self.ctx
                        .state
                        .db
                        .set_drive_media_session(
                            self.ctx.id(),
                            self.media_id,
                            &prepared.drive_file_id,
                            sealed.as_deref(),
                            self.ctx.clock.now(),
                        )
                        .await?;
                    return Ok(Ok(address));
                }
                // The folder was deleted since it was last checked.
                Err(CallError::NotFound) if attempt == 0 => {}
                Err(error @ (CallError::NotFound | CallError::Conflict | CallError::Rejected)) => {
                    return Ok(Err(error))
                }
                Err(error) => return Err(error.into()),
            }
        }
        Ok(Err(CallError::NotFound))
    }

    /// `ppipac-backups/media`, checked once in a while.
    async fn folder(
        &self,
        memory: &mut UserMemory,
        settings: &MediaSettings,
        check: bool,
    ) -> Result<String, Stop> {
        let db = &self.ctx.state.db;
        let now = self.ctx.clock.now();
        let recent = memory
            .folder_checked_at
            .is_some_and(|at| now.saturating_sub(at) < FOLDER_CHECK_EVERY);
        if let (Some(id), true, false) = (&settings.media_folder_id, recent, check) {
            return Ok(id.clone());
        }
        let config = &self.ctx.state.config;
        let root = authed!(self.ctx, token => media_drive::ensure_folder(
            config,
            &token,
            super::drive::BACKUP_FOLDER_NAME,
            "backup-folder",
            None,
            self.ctx.account.folder_id.as_deref(),
        ))?;
        if self.ctx.account.folder_id.as_deref() != Some(root.as_str()) {
            db.update_drive_folder(self.ctx.id(), Some(&root)).await?;
        }
        let folder = authed!(self.ctx, token => media_drive::ensure_folder(
            config,
            &token,
            MEDIA_FOLDER_NAME,
            "media-folder",
            Some(&root),
            settings.media_folder_id.as_deref(),
        ))?;
        db.set_drive_media_folder(self.ctx.id(), Some(&folder))
            .await?;
        memory.folder_checked_at = Some(now);
        Ok(folder)
    }

    async fn on_drive(&self, prepared: &Prepared) -> Result<Option<RemoteFile>, Stop> {
        let config = &self.ctx.state.config;
        let id = &prepared.drive_file_id;
        match authed!(self.ctx, token => media_drive::get_file(config, &token, id)) {
            Ok(file) => Ok(file),
            Err(CallError::Rejected | CallError::Conflict) => Ok(None),
            Err(error) => Err(error.into()),
        }
    }

    /// Google says the file is complete: believe it only when size and MD5
    /// match what was sent.
    async fn finish(
        &self,
        row: &MediaRow,
        prepared: &Prepared,
        file: Option<RemoteFile>,
    ) -> Result<(), Stop> {
        let db = &self.ctx.state.db;
        let file = match file {
            Some(file) if file.md5.is_some() && file.size.is_some() => Some(file),
            _ => self.on_drive(prepared).await?,
        };
        let good = file.is_some_and(|file| {
            file.id == prepared.drive_file_id
                && !file.trashed
                && file.size == i64::try_from(prepared.size).ok()
                && file.md5.as_deref() == Some(prepared.md5.as_str())
        });
        let now = self.ctx.clock.now();
        if good {
            // If the user disconnected during the last request, the record has
            // been reset and this changes nothing; the copy is found again
            // after the next link.
            db.finish_drive_media(self.ctx.id(), self.media_id, &prepared.drive_file_id, now)
                .await?;
            db.clear_drive_hold(self.ctx.id()).await?;
            return Ok(());
        }
        db.drop_drive_media_plan(self.ctx.id(), self.media_id, now)
            .await?;
        self.fail(row, "integrity").await
    }

    /// Trouble with this file alone: try it again later, but not forever.
    async fn fail(&self, row: &MediaRow, code: &str) -> Result<(), Stop> {
        let now = self.ctx.clock.now();
        let attempts = row.attempts + 1;
        let retry_at = match attempts {
            ..=1 => Some(now + MINUTE),
            2 => Some(now + 10 * MINUTE),
            _ => None,
        };
        tracing::debug!(user_id = %self.ctx.id(), code, attempts, "media file was not backed up");
        self.ctx
            .state
            .db
            .fail_drive_media(self.ctx.id(), self.media_id, code, attempts, retry_at, now)
            .await?;
        Ok(())
    }
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut out, byte| {
        let _ = write!(out, "{byte:02x}");
        out
    })
}
