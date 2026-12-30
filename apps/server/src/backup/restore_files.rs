//! Last phase of a restore: bring the media files back, newest first.
//!
//! The media worker does this instead of its usual work while a restore is
//! active. A file counts as restored only when its id, length and SHA-256 are
//! those that the restored database has for it. One that is missing or damaged
//! is counted and does not stop the others.

use std::collections::HashMap;
use std::fs;
use std::sync::Arc;

use uuid::Uuid;

use super::media::{authed, backoff, sha256_bytes, Ctx, Stop, UserMemory, PART_BYTES, SLICE_BYTES};
use super::media_crypto::{self, MediaKeys};
use super::media_drive::{self, CallError, RemoteFile};
use super::restore;
use super::restore_store::{FileState, Phase, RestoreFile, RestoreRow};
use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::storage::{MediaBackupVerdict, UserStorage};

const SECOND: i64 = 1000;
const MINUTE: i64 = 60 * SECOND;
const HOUR: i64 = 60 * MINUTE;
/// Files per pass; then other users have their turn.
const FILES_PER_PASS: usize = 20;
/// Look again what is on Drive when a listing is older than this.
const LISTING_AGE: i64 = HOUR;

/// The user's copies on Drive by name, so that not every file needs a search.
pub(super) struct Listing {
    restore_id: Uuid,
    made_at: i64,
    files: HashMap<String, Vec<RemoteFile>>,
}

/// One pass. Returns whether there is more to do right away.
pub(super) async fn serve(
    ctx: &Ctx<'_>,
    memory: &mut UserMemory,
    restore: &RestoreRow,
) -> Result<bool, AppError> {
    if restore.phase != Phase::Files
        || restore::obstacle(ctx.state, restore, Some(ctx.account)).is_some()
        || restore.retry_at.is_some_and(|at| at > ctx.clock.now())
    {
        return Ok(false);
    }
    match work(ctx, memory, restore).await {
        Ok(more) => Ok(more),
        Err(Stop::Interrupted) => Ok(false),
        Err(Stop::Google(error)) => {
            note_google_error(ctx, restore, error).await?;
            Ok(false)
        }
        Err(Stop::Internal(error)) => Err(error),
    }
}

async fn work(ctx: &Ctx<'_>, memory: &mut UserMemory, restore: &RestoreRow) -> Result<bool, Stop> {
    let db = &ctx.state.db;
    let Some(key) = ctx.state.unlocks.peek_key(ctx.id()) else {
        return Err(Stop::Interrupted);
    };
    let storage = ctx.state.storage.open(ctx.user, Some(key.clone())).await?;
    if ctx.state.unlocks.peek_key(ctx.id()).is_none() {
        // Locked while opening: do not leave a fresh handle behind.
        ctx.state.storage.invalidate(ctx.id()).await;
        return Err(Stop::Interrupted);
    }
    if !restore.files_listed {
        list_files(ctx, restore, &storage).await?;
    }
    let mut fetch = Fetch {
        ctx,
        restore,
        keys: MediaKeys::new(&key, &ctx.user.username),
        key: &key,
        storage: &storage,
        listing: &mut memory.restore_listing,
    };
    let mut bytes = 0;
    for _ in 0..FILES_PER_PASS {
        let Some(file) = db.next_restore_file(restore.id).await? else {
            restore::finish(ctx.state, restore, ctx.clock.now()).await?;
            memory.restore_listing = None;
            return Ok(false);
        };
        fetch.still_wanted().await?;
        let state = match fetch.run(&file).await {
            Ok(state) => state,
            Err(error) => {
                // Let another file go first next time.
                db.postpone_restore_file(restore.id, file.media_id).await?;
                return Err(error);
            }
        };
        db.set_restore_file(restore.id, file.media_id, state)
            .await?;
        db.hold_restore(restore.id, None).await?;
        bytes += u64::try_from(file.size).unwrap_or(0);
        if bytes >= SLICE_BYTES {
            break;
        }
    }
    Ok(true)
}

async fn list_files(
    ctx: &Ctx<'_>,
    restore: &RestoreRow,
    storage: &UserStorage,
) -> Result<(), AppError> {
    let inventory = storage.media_backup_inventory(None).await?;
    let of = |wanted: &[MediaBackupVerdict]| {
        inventory
            .items
            .values()
            .filter(|item| wanted.contains(&item.verdict))
            .collect::<Vec<_>>()
    };
    let files = of(&[MediaBackupVerdict::Allowed, MediaBackupVerdict::Unknown]);
    let never = of(&[MediaBackupVerdict::Never]).len();
    let never = i64::try_from(never).unwrap_or(i64::MAX);
    ctx.state
        .db
        .list_restore_files(restore.id, &files, never)
        .await
}

async fn note_google_error(
    ctx: &Ctx<'_>,
    restore: &RestoreRow,
    error: CallError,
) -> Result<(), AppError> {
    tracing::debug!(user_id = %ctx.id(), ?error, "the restore has to wait");
    if !ctx.linked().await? {
        // The answer concerns a link that is gone already.
        return Ok(());
    }
    let (reason, wait) = match error {
        CallError::Revoked => {
            restore::forget_token(ctx).await;
            restore::announce(ctx.state, ctx.id()).await;
            return Ok(());
        }
        CallError::Access | CallError::Unauthorized => ("access_revoked", 10 * MINUTE),
        CallError::RateLimited(asked) => {
            let asked = asked.map_or(0, |wait| i64::try_from(wait.as_millis()).unwrap_or(HOUR));
            let wait = backoff(30 * SECOND, HOUR, attempts(restore, "rate_limited"));
            ("rate_limited", wait.max(asked.min(24 * HOUR)))
        }
        _ => (
            "offline",
            backoff(10 * SECOND, 15 * MINUTE, attempts(restore, "offline")),
        ),
    };
    let until = ctx.clock.now() + wait;
    ctx.state
        .db
        .hold_restore(restore.id, Some((reason, until)))
        .await
}

fn attempts(restore: &RestoreRow, reason: &str) -> i64 {
    if restore.reason.as_deref() == Some(reason) {
        restore.hold_attempts
    } else {
        0
    }
}

struct Fetch<'a> {
    ctx: &'a Ctx<'a>,
    restore: &'a RestoreRow,
    keys: MediaKeys,
    key: &'a UserKey,
    storage: &'a Arc<UserStorage>,
    listing: &'a mut Option<Listing>,
}

impl Fetch<'_> {
    /// The user may cancel, lock or unlink in the middle of a file.
    async fn still_wanted(&self) -> Result<(), Stop> {
        let active = self.ctx.state.db.active_restore(self.ctx.id()).await?;
        let wanted = active.is_some_and(|active| active.id == self.restore.id)
            && self.ctx.linked().await?
            && self.ctx.state.unlocks.peek_key(self.ctx.id()).is_some();
        if wanted {
            Ok(())
        } else {
            Err(Stop::Interrupted)
        }
    }

    async fn run(&mut self, file: &RestoreFile) -> Result<FileState, Stop> {
        // Already here: from an archive with files, or from a pass whose
        // result could not be written down any more.
        let (storage, id, sha256) = (Arc::clone(self.storage), file.media_id, file.sha256.clone());
        let here = blocking(move || storage.read_media_for_backup(id, sha256.as_deref())).await?;
        let content = match here {
            Ok(content) => content,
            Err(_) => match self.read_previous(file).await? {
                Some(content) => content,
                None => match self.read_drive(file).await? {
                    Ok(content) => content,
                    Err(state) => return Ok(state),
                },
            },
        };
        let (storage, copy) = (Arc::clone(self.storage), content.clone());
        if let Err(error) = blocking(move || storage.restore_media_file(id, &copy)).await? {
            if restore::is_disk_full(&error) {
                let until = self.ctx.clock.now() + 10 * MINUTE;
                let hold = Some(("server_disk_full", until));
                let db = &self.ctx.state.db;
                db.hold_restore(self.restore.id, hold).await?;
                return Err(Stop::Interrupted);
            }
            return Err(Stop::Internal(error.into()));
        }
        self.storage.restore_media_thumbnail(id, &content).await;
        Ok(FileState::Done)
    }

    /// The replaced account had the same key: its transient directory may be
    /// read while the restore's files phase is active.
    async fn read_previous(&self, file: &RestoreFile) -> Result<Option<Content>, Stop> {
        if !self.restore.same_key {
            return Ok(None);
        }
        let data_dir = &self.ctx.state.config.data_dir;
        let path = restore::previous_dir(data_dir, self.restore.id)
            .join("media")
            .join(file.media_id.to_string());
        let aad = crypto::aad(&self.ctx.user.username, "media", &file.media_id.to_string());
        let (key, file) = (self.key.clone(), file.clone());
        blocking(move || {
            let stored = fs::read(path).ok()?;
            let content = crypto::decrypt_file(&key, &aad, &stored).ok()?;
            fits(&file, &content).then(|| Content::new(content))
        })
        .await
    }

    async fn read_drive(&mut self, file: &RestoreFile) -> Result<Result<Content, FileState>, Stop> {
        let copies = self.copies(file).await?;
        let mut state = FileState::Missing;
        for copy in copies {
            // A second look tells a damaged copy from a damaged download.
            for _ in 0..2 {
                match self.download(&copy, file).await {
                    Ok(Some(content)) => return Ok(Ok(content)),
                    Ok(None) => state = FileState::Damaged,
                    Err(Stop::Google(CallError::NotFound)) => {
                        // Deleted since it was listed.
                        *self.listing = None;
                        break;
                    }
                    Err(Stop::Google(CallError::Rejected)) => {
                        state = FileState::Damaged;
                        break;
                    }
                    Err(error) => return Err(error),
                }
            }
        }
        Ok(Err(state))
    }

    /// Candidates for the file, the most promising first.
    async fn copies(&mut self, file: &RestoreFile) -> Result<Vec<RemoteFile>, Stop> {
        let ctx = self.ctx;
        let now = ctx.clock.now();
        let is_fresh = self.listing.as_ref().is_some_and(|listing| {
            listing.restore_id == self.restore.id
                && now.saturating_sub(listing.made_at) < LISTING_AGE
        });
        if !is_fresh {
            let config = &ctx.state.config;
            let tag = self.keys.owner_tag();
            let mut files: HashMap<String, Vec<RemoteFile>> = HashMap::new();
            for file in authed!(ctx, token => media_drive::list_owned(config, &token, &tag))? {
                if file.is_media() {
                    files.entry(file.name.clone()).or_default().push(file);
                }
            }
            *self.listing = Some(Listing {
                restore_id: self.restore.id,
                made_at: now,
                files,
            });
        }
        let name = self.keys.drive_name(file.media_id);
        let mut copies = self
            .listing
            .as_ref()
            .and_then(|listing| listing.files.get(&name))
            .cloned()
            .unwrap_or_default();
        let wanted = file
            .sha256
            .as_deref()
            .and_then(sha256_bytes)
            .map(|sha256| self.keys.content_tag(file.media_id, &sha256));
        copies.sort_by_key(|copy| wanted.is_none() || copy.content_tag() != wanted.as_deref());
        Ok(copies)
    }

    /// `None` when the copy is not the file it should be.
    async fn download(
        &self,
        copy: &RemoteFile,
        file: &RestoreFile,
    ) -> Result<Option<Content>, Stop> {
        let ctx = self.ctx;
        let config = &ctx.state.config;
        // Known beforehand, so a wrong copy cannot fill the memory.
        let size = media_crypto::encrypted_len(u64::try_from(file.size).unwrap_or(0));
        if copy.size != i64::try_from(size).ok() {
            return Ok(None);
        }
        let mut bytes = Vec::with_capacity(usize::try_from(size).unwrap_or(0));
        while (bytes.len() as u64) < size {
            if !bytes.is_empty() {
                self.still_wanted().await?;
            }
            let from = bytes.len() as u64;
            let len = usize::try_from((size - from).min(PART_BYTES)).unwrap_or(0);
            let part =
                authed!(ctx, token => media_drive::download(config, &token, &copy.id, from, len))?;
            if part.len() != len {
                return Err(Stop::Google(CallError::Unavailable));
            }
            bytes.extend_from_slice(&part);
        }
        let (keys, file) = (self.keys.clone(), file.clone());
        blocking(move || {
            let content = media_crypto::decrypt_media(&keys, file.media_id, &bytes).ok()?;
            fits(&file, &content).then(|| Content::new(content))
        })
        .await
    }
}

type Content = zeroize::Zeroizing<Vec<u8>>;

fn fits(file: &RestoreFile, content: &[u8]) -> bool {
    i64::try_from(content.len()) == Ok(file.size)
        && file
            .sha256
            .as_deref()
            .is_none_or(|sha256| crypto::sha256_hex(content) == sha256)
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, Stop> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| Stop::Internal(AppError::internal(format_args!("restore task: {error}"))))
}
