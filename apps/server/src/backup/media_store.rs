//! Durable state of the per-file media backup (`drive_media*` tables).
//!
//! Every update of an upload in progress names the Drive id it belongs to, so
//! a worker that was overtaken by a disconnect or a changed file can never
//! write its result over newer state.

use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use uuid::Uuid;

use crate::db::Database;
use crate::error::AppError;

/// Forget the upload attempt of every unfinished file: its pre-generated id
/// and session belong to a Google account that may no longer be linked.
/// Binds: now, user id.
pub(crate) const RESET_UNFINISHED: &str = "UPDATE drive_media SET \
    drive_file_id = NULL, salt = NULL, session_enc = NULL, cipher_size = NULL, md5 = NULL, \
    uploaded_bytes = 0, attempts = 0, next_retry_at = NULL, updated_at = ? \
    WHERE user_id = ? AND state != 'done'";

/// Drop the deletions that only "delete from Drive and disconnect" asked for.
/// Binds: user id.
pub(crate) const FORGET_REMOVAL: &str =
    "DELETE FROM drive_media_deletions WHERE user_id = ? AND origin = 'removal'";

const MEDIA_COLUMNS: &str = "media_id, state, drive_file_id, salt, session_enc, plain_size, \
    cipher_size, uploaded_bytes, sha256, md5, attempts, next_retry_at, sort_at, uploaded_at, \
    last_error_code";

/// Why uploads of one user stand still although files are waiting.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hold {
    DriveFull,
    AccessRevoked,
    RateLimited,
    Offline,
}

impl Hold {
    #[must_use]
    pub const fn code(self) -> &'static str {
        match self {
            Self::DriveFull => "drive_full",
            Self::AccessRevoked => "access_revoked",
            Self::RateLimited => "rate_limited",
            Self::Offline => "offline",
        }
    }

    fn parse(value: &str) -> Option<Self> {
        match value {
            "drive_full" => Some(Self::DriveFull),
            "access_revoked" => Some(Self::AccessRevoked),
            "rate_limited" => Some(Self::RateLimited),
            "offline" => Some(Self::Offline),
            _ => None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct MediaSettings {
    pub prompt_dismissed: bool,
    pub media_enabled: bool,
    pub paused: bool,
    pub disconnecting: bool,
    pub media_folder_id: Option<String>,
    pub owner_tag: Option<String>,
    pub scan_needed: bool,
    pub last_scan_at: Option<i64>,
    pub hold: Option<Hold>,
    pub hold_until: Option<i64>,
    pub hold_attempts: i64,
    pub last_uploaded_at: Option<i64>,
}

impl Default for MediaSettings {
    fn default() -> Self {
        Self {
            prompt_dismissed: false,
            media_enabled: true,
            paused: false,
            disconnecting: false,
            media_folder_id: None,
            owner_tag: None,
            scan_needed: true,
            last_scan_at: None,
            hold: None,
            hold_until: None,
            hold_attempts: 0,
            last_uploaded_at: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaState {
    Pending,
    Done,
    Failed,
}

#[derive(Clone)]
pub struct MediaRow {
    pub media_id: Uuid,
    pub state: MediaState,
    pub drive_file_id: Option<String>,
    pub salt: Option<Vec<u8>>,
    pub session_enc: Option<Vec<u8>>,
    pub plain_size: i64,
    pub cipher_size: Option<i64>,
    pub uploaded_bytes: i64,
    pub sha256: Option<String>,
    pub md5: Option<String>,
    pub attempts: i64,
    pub next_retry_at: Option<i64>,
    pub sort_at: i64,
    pub uploaded_at: Option<i64>,
    pub last_error_code: Option<String>,
}

/// What is fixed about an upload before its first byte leaves the server.
#[derive(Debug, Clone)]
pub struct UploadPlan {
    pub drive_file_id: String,
    pub salt: Vec<u8>,
    pub plain_size: i64,
    pub cipher_size: i64,
    pub sha256: String,
    pub md5: String,
}

#[derive(Debug, Clone, Default)]
pub struct MediaTotals {
    pub total_files: i64,
    pub done_files: i64,
    pub pending_files: i64,
    pub failed_files: i64,
    pub done_bytes: i64,
    pub pending_bytes: i64,
    pub failed_bytes: i64,
    /// Plaintext-sized share of the pending bytes that Google already has.
    pub partial_bytes: i64,
}

#[derive(Debug, Clone)]
pub struct MediaErrorRow {
    pub media_id: Uuid,
    pub size: i64,
    pub code: String,
    pub at: i64,
}

/// One change found by comparing the media table with the backup state.
#[derive(Debug, Clone)]
pub enum MediaChange {
    /// New file, or a file whose content changed: (re)start its backup.
    Queue {
        media_id: Uuid,
        size: i64,
        sha256: Option<String>,
        sort_at: i64,
    },
    /// The file must not be on Drive (any more).
    Remove { media_id: Uuid },
    /// The file vanished without a trace before it was backed up. Whatever may
    /// be on Drive stays there.
    Forget { media_id: Uuid },
}

fn uuid_column(row: &SqliteRow, name: &str) -> Result<Uuid, AppError> {
    let value: String = row.try_get(name)?;
    Uuid::parse_str(&value).map_err(|_| AppError::internal("invalid id in drive_media"))
}

fn media_from_row(row: &SqliteRow) -> Result<MediaRow, AppError> {
    let state: String = row.try_get("state")?;
    Ok(MediaRow {
        media_id: uuid_column(row, "media_id")?,
        state: match state.as_str() {
            "done" => MediaState::Done,
            "failed" => MediaState::Failed,
            _ => MediaState::Pending,
        },
        drive_file_id: row.try_get("drive_file_id")?,
        salt: row.try_get("salt")?,
        session_enc: row.try_get("session_enc")?,
        plain_size: row.try_get("plain_size")?,
        cipher_size: row.try_get("cipher_size")?,
        uploaded_bytes: row.try_get("uploaded_bytes")?,
        sha256: row.try_get("sha256")?,
        md5: row.try_get("md5")?,
        attempts: row.try_get("attempts")?,
        next_retry_at: row.try_get("next_retry_at")?,
        sort_at: row.try_get("sort_at")?,
        uploaded_at: row.try_get("uploaded_at")?,
        last_error_code: row.try_get("last_error_code")?,
    })
}

/// Move the Drive copy of one file (finished or not) to the deletion list.
async fn tombstone_media(
    conn: &mut sqlx::SqliteConnection,
    user: &str,
    media_id: &str,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT OR IGNORE INTO drive_media_deletions (user_id, drive_file_id, created_at) \
         SELECT user_id, drive_file_id, ? FROM drive_media \
         WHERE user_id = ? AND media_id = ? AND drive_file_id IS NOT NULL",
    )
    .bind(now)
    .bind(user)
    .bind(media_id)
    .execute(&mut *conn)
    .await?;
    Ok(())
}

impl Database {
    pub async fn drive_media_settings(&self, user_id: Uuid) -> Result<MediaSettings, AppError> {
        let row = sqlx::query(
            "SELECT prompt_dismissed, media_enabled, paused, disconnecting, media_folder_id, \
                owner_tag, scan_needed, last_scan_at, hold_reason, hold_until, hold_attempts, \
                last_uploaded_at \
             FROM drive_media_settings WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_optional(self.pool())
        .await?;
        let Some(row) = row else {
            return Ok(MediaSettings::default());
        };
        let hold: Option<String> = row.try_get("hold_reason")?;
        Ok(MediaSettings {
            prompt_dismissed: row.try_get::<i64, _>("prompt_dismissed")? != 0,
            media_enabled: row.try_get::<i64, _>("media_enabled")? != 0,
            paused: row.try_get::<i64, _>("paused")? != 0,
            disconnecting: row.try_get::<i64, _>("disconnecting")? != 0,
            media_folder_id: row.try_get("media_folder_id")?,
            owner_tag: row.try_get("owner_tag")?,
            scan_needed: row.try_get::<i64, _>("scan_needed")? != 0,
            last_scan_at: row.try_get("last_scan_at")?,
            hold: hold.as_deref().and_then(Hold::parse),
            hold_until: row.try_get("hold_until")?,
            hold_attempts: row.try_get("hold_attempts")?,
            last_uploaded_at: row.try_get("last_uploaded_at")?,
        })
    }

    pub async fn dismiss_drive_prompt(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO drive_media_settings (user_id, prompt_dismissed) VALUES (?, 1) \
             ON CONFLICT(user_id) DO UPDATE SET prompt_dismissed = 1",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn set_drive_media_paused(
        &self,
        user_id: Uuid,
        paused: bool,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_media_settings SET paused = ? WHERE user_id = ?")
            .bind(i64::from(paused))
            .bind(user_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    /// Does nothing and returns `false` while files are only on Drive, unless
    /// the user gave them up with `discard_offloaded`.
    pub async fn set_drive_disconnecting(
        &self,
        user_id: Uuid,
        discard_offloaded: bool,
    ) -> Result<bool, AppError> {
        let changed = sqlx::query(
            "INSERT INTO drive_media_settings (user_id, disconnecting) \
             SELECT ?1, 1 WHERE ?2 OR NOT EXISTS \
                (SELECT 1 FROM drive_offloaded WHERE user_id = ?1) \
             ON CONFLICT(user_id) DO UPDATE SET disconnecting = 1, fetch_back = NULL, \
                hold_reason = NULL, hold_until = NULL, hold_attempts = 0",
        )
        .bind(user_id.to_string())
        .bind(discard_offloaded)
        .execute(self.pool())
        .await?;
        Ok(changed.rows_affected() > 0)
    }

    pub async fn set_drive_media_folder(
        &self,
        user_id: Uuid,
        folder_id: Option<&str>,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_media_settings SET media_folder_id = ? WHERE user_id = ?")
            .bind(folder_id)
            .bind(user_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    pub async fn set_drive_owner_tag(&self, user_id: Uuid, tag: &str) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_media_settings SET owner_tag = ? WHERE user_id = ?")
            .bind(tag)
            .bind(user_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    pub async fn finish_drive_scan(&self, user_id: Uuid, now: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET scan_needed = 0, last_scan_at = ? WHERE user_id = ?",
        )
        .bind(now)
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn set_drive_hold(
        &self,
        user_id: Uuid,
        hold: Hold,
        until: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET \
                hold_attempts = CASE WHEN hold_reason = ?1 THEN hold_attempts + 1 ELSE 1 END, \
                hold_reason = ?1, hold_until = ?2 WHERE user_id = ?3",
        )
        .bind(hold.code())
        .bind(until)
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn clear_drive_hold(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET \
                hold_reason = NULL, hold_until = NULL, hold_attempts = 0 \
             WHERE user_id = ? AND hold_reason IS NOT NULL",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn drive_media_totals(&self, user_id: Uuid) -> Result<MediaTotals, AppError> {
        let rows = sqlx::query(
            "SELECT state, COUNT(*) AS files, COALESCE(SUM(plain_size), 0) AS bytes, \
                COALESCE(SUM(CASE WHEN state = 'pending' AND cipher_size > 0 \
                    THEN CAST(plain_size * (1.0 * uploaded_bytes / cipher_size) AS INTEGER) \
                    ELSE 0 END), 0) AS partial \
             FROM drive_media WHERE user_id = ? GROUP BY state",
        )
        .bind(user_id.to_string())
        .fetch_all(self.pool())
        .await?;
        let mut totals = MediaTotals::default();
        for row in rows {
            let state: String = row.try_get("state")?;
            let files: i64 = row.try_get("files")?;
            let bytes: i64 = row.try_get("bytes")?;
            totals.total_files += files;
            match state.as_str() {
                "done" => {
                    totals.done_files = files;
                    totals.done_bytes = bytes;
                }
                "failed" => {
                    totals.failed_files = files;
                    totals.failed_bytes = bytes;
                }
                _ => {
                    totals.pending_files += files;
                    totals.pending_bytes += bytes;
                    totals.partial_bytes += row.try_get::<i64, _>("partial")?;
                }
            }
        }
        Ok(totals)
    }

    pub async fn drive_media_errors(
        &self,
        user_id: Uuid,
        limit: i64,
    ) -> Result<Vec<MediaErrorRow>, AppError> {
        let rows = sqlx::query(
            "SELECT media_id, plain_size, last_error_code, updated_at FROM drive_media \
             WHERE user_id = ? AND state = 'failed' \
             ORDER BY updated_at DESC, media_id LIMIT ?",
        )
        .bind(user_id.to_string())
        .bind(limit)
        .fetch_all(self.pool())
        .await?;
        rows.iter()
            .map(|row| {
                let code: Option<String> = row.try_get("last_error_code")?;
                Ok(MediaErrorRow {
                    media_id: uuid_column(row, "media_id")?,
                    size: row.try_get("plain_size")?,
                    code: code.unwrap_or_else(|| "unknown".to_owned()),
                    at: row.try_get("updated_at")?,
                })
            })
            .collect()
    }

    pub async fn list_drive_media(&self, user_id: Uuid) -> Result<Vec<MediaRow>, AppError> {
        let query = format!("SELECT {MEDIA_COLUMNS} FROM drive_media WHERE user_id = ?");
        let rows = sqlx::query(&query)
            .bind(user_id.to_string())
            .fetch_all(self.pool())
            .await?;
        rows.iter().map(media_from_row).collect()
    }

    pub async fn get_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
    ) -> Result<Option<MediaRow>, AppError> {
        let query =
            format!("SELECT {MEDIA_COLUMNS} FROM drive_media WHERE user_id = ? AND media_id = ?");
        let row = sqlx::query(&query)
            .bind(user_id.to_string())
            .bind(media_id.to_string())
            .fetch_optional(self.pool())
            .await?;
        row.as_ref().map(media_from_row).transpose()
    }

    /// The next file to upload: one that is already partly on Drive first (its
    /// session would expire), then the newest.
    pub async fn next_drive_media(
        &self,
        user_id: Uuid,
        now: i64,
    ) -> Result<Option<MediaRow>, AppError> {
        let query = format!(
            "SELECT {MEDIA_COLUMNS} FROM drive_media \
             WHERE user_id = ? AND state = 'pending' \
                AND (next_retry_at IS NULL OR next_retry_at <= ?) \
             ORDER BY session_enc IS NULL, sort_at DESC, media_id LIMIT 1"
        );
        let row = sqlx::query(&query)
            .bind(user_id.to_string())
            .bind(now)
            .fetch_optional(self.pool())
            .await?;
        row.as_ref().map(media_from_row).transpose()
    }

    /// Apply the outcome of one comparison in a single transaction.
    pub async fn apply_drive_media_changes(
        &self,
        user_id: Uuid,
        changes: &[MediaChange],
        now: i64,
    ) -> Result<(), AppError> {
        if changes.is_empty() {
            return Ok(());
        }
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        for change in changes {
            match change {
                MediaChange::Queue {
                    media_id,
                    size,
                    sha256,
                    sort_at,
                } => {
                    let media = media_id.to_string();
                    // A changed file gets a new copy; the old one goes away.
                    tombstone_media(&mut tx, &user, &media, now).await?;
                    sqlx::query(
                        "INSERT OR REPLACE INTO drive_media \
                            (user_id, media_id, state, plain_size, sha256, sort_at, updated_at) \
                         VALUES (?, ?, 'pending', ?, ?, ?, ?)",
                    )
                    .bind(&user)
                    .bind(&media)
                    .bind(size)
                    .bind(sha256.as_deref())
                    .bind(sort_at)
                    .bind(now)
                    .execute(&mut *tx)
                    .await?;
                }
                MediaChange::Forget { media_id } => {
                    sqlx::query(
                        "DELETE FROM drive_media \
                         WHERE user_id = ? AND media_id = ? AND state != 'done'",
                    )
                    .bind(&user)
                    .bind(media_id.to_string())
                    .execute(&mut *tx)
                    .await?;
                }
                MediaChange::Remove { media_id } => {
                    let media = media_id.to_string();
                    tombstone_media(&mut tx, &user, &media, now).await?;
                    sqlx::query("DELETE FROM drive_media WHERE user_id = ? AND media_id = ?")
                        .bind(&user)
                        .bind(&media)
                        .execute(&mut *tx)
                        .await?;
                }
            }
        }
        tx.commit().await?;
        Ok(())
    }

    /// Record the id, salt and digests of an upload before it starts. Returns
    /// false when the row vanished meanwhile.
    pub async fn plan_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        plan: &UploadPlan,
        now: i64,
    ) -> Result<bool, AppError> {
        let user = user_id.to_string();
        let media = media_id.to_string();
        let mut tx = self.pool().begin().await?;
        tombstone_media(&mut tx, &user, &media, now).await?;
        let result = sqlx::query(
            "UPDATE drive_media SET drive_file_id = ?, salt = ?, session_enc = NULL, \
                plain_size = ?, cipher_size = ?, uploaded_bytes = 0, sha256 = ?, md5 = ?, \
                updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND state = 'pending'",
        )
        .bind(&plan.drive_file_id)
        .bind(&plan.salt)
        .bind(plan.plain_size)
        .bind(plan.cipher_size)
        .bind(&plan.sha256)
        .bind(&plan.md5)
        .bind(now)
        .bind(&user)
        .bind(&media)
        .execute(&mut *tx)
        .await?;
        if result.rows_affected() == 0 {
            return Ok(false);
        }
        tx.commit().await?;
        Ok(true)
    }

    pub async fn set_drive_media_session(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        drive_file_id: &str,
        session_enc: Option<&[u8]>,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET session_enc = ?, uploaded_bytes = 0, updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND drive_file_id = ? AND state = 'pending'",
        )
        .bind(session_enc)
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .bind(drive_file_id)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Google confirmed `uploaded` bytes. Progress also proves the file is
    /// not what stops the queue, so its failure count starts over.
    pub async fn set_drive_media_progress(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        drive_file_id: &str,
        uploaded: i64,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET uploaded_bytes = ?, attempts = 0, updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND drive_file_id = ? AND state = 'pending'",
        )
        .bind(uploaded)
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .bind(drive_file_id)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Mark a file as safely on Drive.
    pub async fn finish_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        drive_file_id: &str,
        now: i64,
    ) -> Result<bool, AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        let result = sqlx::query(
            "UPDATE drive_media SET state = 'done', session_enc = NULL, \
                uploaded_bytes = cipher_size, attempts = 0, next_retry_at = NULL, \
                last_error_code = NULL, uploaded_at = ?, updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND drive_file_id = ? AND state = 'pending'",
        )
        .bind(now)
        .bind(now)
        .bind(&user)
        .bind(media_id.to_string())
        .bind(drive_file_id)
        .execute(&mut *tx)
        .await?;
        let finished = result.rows_affected() > 0;
        if finished {
            sqlx::query("UPDATE drive_media_settings SET last_uploaded_at = ? WHERE user_id = ?")
                .bind(now)
                .bind(&user)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(finished)
    }

    /// Take over a copy that is already on Drive.
    pub async fn adopt_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        drive_file_id: &str,
        cipher_size: i64,
        md5: &str,
        now: i64,
    ) -> Result<(), AppError> {
        let user = user_id.to_string();
        let media = media_id.to_string();
        let mut tx = self.pool().begin().await?;
        // Another id for the same file (planned, or a lost copy) is surplus.
        sqlx::query(
            "INSERT OR IGNORE INTO drive_media_deletions (user_id, drive_file_id, created_at) \
             SELECT user_id, drive_file_id, ? FROM drive_media \
             WHERE user_id = ? AND media_id = ? AND drive_file_id IS NOT NULL \
                AND drive_file_id != ?",
        )
        .bind(now)
        .bind(&user)
        .bind(&media)
        .bind(drive_file_id)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "UPDATE drive_media SET state = 'done', \
                salt = CASE WHEN drive_file_id = ?1 THEN salt ELSE NULL END, \
                drive_file_id = ?1, session_enc = NULL, cipher_size = ?2, uploaded_bytes = ?2, \
                md5 = ?3, attempts = 0, next_retry_at = NULL, last_error_code = NULL, \
                uploaded_at = COALESCE(uploaded_at, ?4), updated_at = ?4 \
             WHERE user_id = ?5 AND media_id = ?6",
        )
        .bind(drive_file_id)
        .bind(cipher_size)
        .bind(md5)
        .bind(now)
        .bind(&user)
        .bind(&media)
        .execute(&mut *tx)
        .await?;
        sqlx::query("DELETE FROM drive_media_deletions WHERE user_id = ? AND drive_file_id = ?")
            .bind(&user)
            .bind(drive_file_id)
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// The copy is not on Drive any more: back to the queue.
    pub async fn requeue_lost_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET state = 'pending', drive_file_id = NULL, salt = NULL, \
                session_enc = NULL, cipher_size = NULL, md5 = NULL, uploaded_bytes = 0, \
                attempts = 0, next_retry_at = NULL, uploaded_at = NULL, updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND state = 'done'",
        )
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Note a failure of one file. With `retry_at` it stays in the queue,
    /// without it the file is failed until the user asks for a retry.
    pub async fn fail_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        code: &str,
        attempts: i64,
        retry_at: Option<i64>,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET state = ?, last_error_code = ?, attempts = ?, \
                next_retry_at = ?, updated_at = ? \
             WHERE user_id = ? AND media_id = ? AND state = 'pending'",
        )
        .bind(if retry_at.is_some() {
            "pending"
        } else {
            "failed"
        })
        .bind(code)
        .bind(attempts)
        .bind(retry_at)
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Count an attempt before it starts, so a file that brings the server down
    /// is not tried forever.
    pub async fn count_drive_media_attempt(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        step: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET attempts = MAX(attempts + ?, 0) \
             WHERE user_id = ? AND media_id = ? AND state = 'pending'",
        )
        .bind(step)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn postpone_drive_media(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        retry_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET next_retry_at = ? \
             WHERE user_id = ? AND media_id = ? AND state = 'pending'",
        )
        .bind(retry_at)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// What is on Drive under the planned id is unusable: delete it and plan
    /// the upload again with a new id and salt.
    pub async fn drop_drive_media_plan(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        now: i64,
    ) -> Result<(), AppError> {
        let user = user_id.to_string();
        let media = media_id.to_string();
        let mut tx = self.pool().begin().await?;
        tombstone_media(&mut tx, &user, &media, now).await?;
        sqlx::query(
            "UPDATE drive_media SET drive_file_id = NULL, salt = NULL, session_enc = NULL, \
                md5 = NULL, uploaded_bytes = 0 \
             WHERE user_id = ? AND media_id = ? AND state = 'pending'",
        )
        .bind(&user)
        .bind(&media)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Put failed and postponed files back in the queue.
    pub async fn retry_drive_media(&self, user_id: Uuid, now: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media SET state = 'pending', attempts = 0, next_retry_at = NULL, \
                last_error_code = NULL, updated_at = ? \
             WHERE user_id = ? \
                AND (state = 'failed' OR (state = 'pending' AND next_retry_at IS NOT NULL))",
        )
        .bind(now)
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn add_drive_deletions(
        &self,
        user_id: Uuid,
        drive_file_ids: &[String],
        for_removal: bool,
        now: i64,
    ) -> Result<(), AppError> {
        let mut tx = self.pool().begin().await?;
        for id in drive_file_ids {
            sqlx::query(
                "INSERT OR IGNORE INTO drive_media_deletions \
                    (user_id, drive_file_id, origin, created_at) VALUES (?, ?, ?, ?)",
            )
            .bind(user_id.to_string())
            .bind(id)
            .bind(for_removal.then_some("removal"))
            .bind(now)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Before "delete from Drive and disconnect": every copy this account is
    /// known to have, archives included, moves to the deletion list.
    pub async fn condemn_drive_files(&self, user_id: Uuid, now: i64) -> Result<(), AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        // The user gave up files that are only there. Until here they were
        // protected, see `due_drive_deletions`.
        sqlx::query("UPDATE drive_offloaded SET lost = 1, changed_at = ? WHERE user_id = ?")
            .bind(now)
            .bind(&user)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT OR IGNORE INTO drive_media_deletions \
                (user_id, drive_file_id, created_at, origin) \
             SELECT user_id, drive_file_id, ?, 'removal' FROM drive_offloaded WHERE user_id = ?",
        )
        .bind(now)
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        for source in ["drive_media", "drive_backups"] {
            let query = format!(
                "INSERT OR IGNORE INTO drive_media_deletions \
                    (user_id, drive_file_id, created_at, origin) \
                 SELECT user_id, drive_file_id, ?, 'removal' FROM {source} \
                 WHERE user_id = ? AND drive_file_id IS NOT NULL"
            );
            sqlx::query(&query)
                .bind(now)
                .bind(&user)
                .execute(&mut *tx)
                .await?;
            sqlx::query(&format!("DELETE FROM {source} WHERE user_id = ?"))
                .bind(&user)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Whatever put it on the list: the only copy of a file is never due.
    pub async fn due_drive_deletions(
        &self,
        user_id: Uuid,
        now: i64,
        limit: i64,
    ) -> Result<Vec<(String, i64)>, AppError> {
        let rows = sqlx::query(
            "SELECT drive_file_id, attempts FROM drive_media_deletions d \
             WHERE user_id = ? AND (next_retry_at IS NULL OR next_retry_at <= ?) \
                AND NOT EXISTS (SELECT 1 FROM drive_offloaded o WHERE o.user_id = d.user_id \
                    AND o.drive_file_id = d.drive_file_id AND o.lost = 0) \
             ORDER BY created_at, drive_file_id LIMIT ?",
        )
        .bind(user_id.to_string())
        .bind(now)
        .bind(limit)
        .fetch_all(self.pool())
        .await?;
        rows.iter()
            .map(|row| Ok((row.try_get("drive_file_id")?, row.try_get("attempts")?)))
            .collect()
    }

    /// `(waiting, given up)`: deletions still being tried, and ids Google
    /// refused `limit` times or more.
    pub async fn drive_deletions(
        &self,
        user_id: Uuid,
        limit: i64,
    ) -> Result<(i64, Vec<String>), AppError> {
        let rows = sqlx::query(
            "SELECT drive_file_id, attempts FROM drive_media_deletions WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_all(self.pool())
        .await?;
        let mut waiting = 0;
        let mut given_up = Vec::new();
        for row in rows {
            if row.try_get::<i64, _>("attempts")? >= limit {
                given_up.push(row.try_get("drive_file_id")?);
            } else {
                waiting += 1;
            }
        }
        Ok((waiting, given_up))
    }

    pub async fn finish_drive_deletion(
        &self,
        user_id: Uuid,
        drive_file_id: &str,
    ) -> Result<(), AppError> {
        sqlx::query("DELETE FROM drive_media_deletions WHERE user_id = ? AND drive_file_id = ?")
            .bind(user_id.to_string())
            .bind(drive_file_id)
            .execute(self.pool())
            .await?;
        Ok(())
    }

    pub async fn postpone_drive_deletion(
        &self,
        user_id: Uuid,
        drive_file_id: &str,
        retry_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_deletions SET attempts = attempts + 1, next_retry_at = ? \
             WHERE user_id = ? AND drive_file_id = ?",
        )
        .bind(retry_at)
        .bind(user_id.to_string())
        .bind(drive_file_id)
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Everything is deleted on Drive: forget the state and then the link.
    pub async fn finish_drive_removal(&self, user_id: Uuid) -> Result<(), AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        for table in ["drive_media", "drive_media_deletions"] {
            sqlx::query(&format!("DELETE FROM {table} WHERE user_id = ?"))
                .bind(&user)
                .execute(&mut *tx)
                .await?;
        }
        sqlx::query(
            "UPDATE drive_media_settings SET last_uploaded_at = NULL, last_scan_at = NULL, \
                owner_tag = NULL WHERE user_id = ?",
        )
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        self.delete_drive_account(user_id, true).await?;
        Ok(())
    }

    /// Google took the access away before the deletion was finished. Nothing
    /// more can be deleted, so stop and say so. A new link does not go on with
    /// it by itself: the user has to ask again.
    pub async fn abort_drive_removal(&self, user_id: Uuid) -> Result<(), AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        sqlx::query("UPDATE drive_media_settings SET disconnecting = 0 WHERE user_id = ?")
            .bind(&user)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE drive_accounts SET last_error_code = 'remove_incomplete' WHERE user_id = ?",
        )
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
