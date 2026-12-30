//! Durable state of the files that are only on Google Drive (`drive_offloaded`).
//!
//! A row is written before the local file goes away and removed after it is
//! back. It stands on its own: whatever happens to the upload state, the row
//! still says which copy on Drive is the only one and how to check it.

use std::collections::{HashMap, HashSet};

use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use uuid::Uuid;

use crate::db::Database;
use crate::error::AppError;

#[derive(Debug, Clone)]
pub struct Offloaded {
    pub media_id: Uuid,
    pub drive_file_id: String,
    pub plain_size: i64,
    pub cipher_size: i64,
    /// Space the file took here.
    pub local_bytes: i64,
    pub sha256: String,
    pub md5: String,
    /// The copy was not on Drive when somebody looked last.
    pub lost: bool,
    /// The file is needed here again, whatever the user chose for the others.
    pub want_back: bool,
}

/// What to do when all files are back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FetchBack {
    Keep,
    Disconnect,
    /// Delete everything on Drive, then disconnect.
    Remove,
}

impl FetchBack {
    const fn code(self) -> &'static str {
        match self {
            Self::Keep => "keep",
            Self::Disconnect => "disconnect",
            Self::Remove => "remove",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "disconnect" => Self::Disconnect,
            "remove" => Self::Remove,
            _ => Self::Keep,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct OffloadSettings {
    pub enabled: bool,
    /// Changes with every decision of the user, so the worker looks at once.
    pub changed_at: i64,
    /// Why nothing more is removed until the user says so.
    pub stopped: Option<String>,
    pub fetch_back: Option<FetchBack>,
    pub fetch_total_files: i64,
    pub fetch_total_bytes: i64,
    pub fetch_reason: Option<String>,
    pub fetch_retry_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct OffloadTotals {
    pub files: i64,
    pub bytes: i64,
    pub lost_files: i64,
    pub lost_bytes: i64,
}

impl OffloadTotals {
    pub const fn any(self) -> bool {
        self.files + self.lost_files > 0
    }
}

const COLUMNS: &str = "media_id, drive_file_id, plain_size, cipher_size, local_bytes, sha256, \
    md5, lost, want_back";

fn from_row(row: &SqliteRow) -> Result<Offloaded, AppError> {
    let id: String = row.try_get("media_id")?;
    Ok(Offloaded {
        media_id: Uuid::parse_str(&id)
            .map_err(|error| AppError::internal(format_args!("offloaded media id: {error}")))?,
        drive_file_id: row.try_get("drive_file_id")?,
        plain_size: row.try_get("plain_size")?,
        cipher_size: row.try_get("cipher_size")?,
        local_bytes: row.try_get("local_bytes")?,
        sha256: row.try_get("sha256")?,
        md5: row.try_get("md5")?,
        lost: row.try_get::<i64, _>("lost")? != 0,
        want_back: row.try_get::<i64, _>("want_back")? != 0,
    })
}

impl Database {
    pub async fn offload_settings(&self, user_id: Uuid) -> Result<OffloadSettings, AppError> {
        let row = sqlx::query(
            "SELECT keep_old_on_drive, offload_changed_at, offload_stopped, fetch_back, \
                fetch_total_files, fetch_total_bytes, fetch_reason, fetch_retry_at \
             FROM drive_media_settings WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_optional(self.pool())
        .await?;
        let Some(row) = row else {
            return Ok(OffloadSettings::default());
        };
        let fetch_back: Option<String> = row.try_get("fetch_back")?;
        Ok(OffloadSettings {
            enabled: row.try_get::<i64, _>("keep_old_on_drive")? != 0,
            changed_at: row.try_get("offload_changed_at")?,
            stopped: row.try_get("offload_stopped")?,
            fetch_back: fetch_back.as_deref().map(FetchBack::parse),
            fetch_total_files: row.try_get("fetch_total_files")?,
            fetch_total_bytes: row.try_get("fetch_total_bytes")?,
            fetch_reason: row.try_get("fetch_reason")?,
            fetch_retry_at: row.try_get("fetch_retry_at")?,
        })
    }

    /// The user's explicit choice; nothing else ever turns it on. `false` while
    /// files are being brought back.
    pub async fn start_offloading(&self, user_id: Uuid) -> Result<bool, AppError> {
        let changed = sqlx::query(
            "INSERT INTO drive_media_settings (user_id, keep_old_on_drive) VALUES (?, 1) \
             ON CONFLICT(user_id) DO UPDATE SET keep_old_on_drive = 1, offload_stopped = NULL, \
                offload_changed_at = offload_changed_at + 1 WHERE fetch_back IS NULL",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(changed.rows_affected() > 0)
    }

    pub async fn end_offloading(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET keep_old_on_drive = 0, offload_stopped = NULL, \
                offload_changed_at = offload_changed_at + 1 WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn stop_offloading(&self, user_id: Uuid, reason: &str) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_media_settings SET offload_stopped = ? WHERE user_id = ?")
            .bind(reason)
            .bind(user_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    pub async fn resume_offloading(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET offload_stopped = NULL, \
                offload_changed_at = offload_changed_at + 1 WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn offload_totals(&self, user_id: Uuid) -> Result<OffloadTotals, AppError> {
        let (files, bytes, lost_files, lost_bytes) = sqlx::query_as(
            "SELECT COALESCE(SUM(lost = 0), 0), \
                COALESCE(SUM(CASE WHEN lost = 0 THEN local_bytes END), 0), \
                COALESCE(SUM(lost != 0), 0), \
                COALESCE(SUM(CASE WHEN lost != 0 THEN local_bytes END), 0) \
             FROM drive_offloaded WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_one(self.pool())
        .await?;
        Ok(OffloadTotals {
            files,
            bytes,
            lost_files,
            lost_bytes,
        })
    }

    pub async fn list_offloaded(
        &self,
        user_id: Uuid,
    ) -> Result<HashMap<Uuid, Offloaded>, AppError> {
        let rows = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM drive_offloaded WHERE user_id = ?"
        ))
        .bind(user_id.to_string())
        .fetch_all(self.pool())
        .await?;
        rows.iter()
            .map(|row| from_row(row).map(|file| (file.media_id, file)))
            .collect()
    }

    pub async fn get_offloaded(
        &self,
        user_id: Uuid,
        media_id: Uuid,
    ) -> Result<Option<Offloaded>, AppError> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM drive_offloaded WHERE user_id = ? AND media_id = ?"
        ))
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .fetch_optional(self.pool())
        .await?;
        row.as_ref().map(from_row).transpose()
    }

    /// `(id, size, since)` of files that are neither here nor on Drive.
    pub async fn lost_files(
        &self,
        user_id: Uuid,
        limit: i64,
    ) -> Result<Vec<(String, i64, i64)>, AppError> {
        Ok(sqlx::query_as(
            "SELECT media_id, plain_size, changed_at FROM drive_offloaded \
             WHERE user_id = ? AND lost != 0 ORDER BY changed_at DESC, media_id LIMIT ?",
        )
        .bind(user_id.to_string())
        .bind(limit)
        .fetch_all(self.pool())
        .await?)
    }

    /// Record that the local file is about to go. The conditions that live in
    /// this database are checked by the very statement that writes the row, so
    /// no request can slip in between. `false` means: do not remove the file.
    pub async fn record_offload(
        &self,
        user_id: Uuid,
        file: &Offloaded,
        connected_at: i64,
        archive_after: i64,
        now: i64,
    ) -> Result<bool, AppError> {
        let written = sqlx::query(
            "INSERT OR REPLACE INTO drive_offloaded \
                (user_id, media_id, drive_file_id, plain_size, cipher_size, local_bytes, sha256, \
                 md5, changed_at) \
             SELECT f.user_id, f.media_id, f.drive_file_id, f.plain_size, f.cipher_size, ?3, \
                f.sha256, f.md5, ?4 \
             FROM drive_media f \
             JOIN drive_media_settings s ON s.user_id = f.user_id \
             JOIN drive_accounts a ON a.user_id = f.user_id \
             WHERE f.user_id = ?1 AND f.media_id = ?2 AND f.state = 'done' \
                AND f.drive_file_id = ?5 AND f.md5 = ?6 AND f.sha256 = ?7 \
                AND f.cipher_size = ?8 AND f.plain_size = ?9 \
                AND s.keep_old_on_drive = 1 AND s.media_enabled = 1 AND s.paused = 0 \
                AND s.disconnecting = 0 AND s.fetch_back IS NULL AND s.offload_stopped IS NULL \
                AND a.connected_at = ?10 AND length(a.refresh_token_enc) > 0 \
                AND a.last_backup_at >= ?11 \
                AND NOT EXISTS (SELECT 1 FROM drive_restores r \
                    WHERE r.user_id = ?1 AND r.active = 1) \
                AND NOT EXISTS (SELECT 1 FROM drive_media_deletions d \
                    WHERE d.user_id = ?1 AND d.drive_file_id = f.drive_file_id) \
                AND NOT EXISTS (SELECT 1 FROM scheduled_messages m \
                    WHERE m.user_id = ?1 AND m.status NOT IN ('sent', 'canceled') \
                        AND instr(m.media_ids_json, ?2) > 0)",
        )
        .bind(user_id.to_string())
        .bind(file.media_id.to_string())
        .bind(file.local_bytes)
        .bind(now)
        .bind(&file.drive_file_id)
        .bind(&file.md5)
        .bind(&file.sha256)
        .bind(file.cipher_size)
        .bind(file.plain_size)
        .bind(connected_at)
        .bind(archive_after)
        .execute(self.pool())
        .await?;
        Ok(written.rows_affected() == 1)
    }

    /// A file of the database that is not here turned out to be on Drive.
    pub async fn note_only_on_drive(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT OR IGNORE INTO drive_offloaded \
                (user_id, media_id, drive_file_id, plain_size, cipher_size, local_bytes, sha256, \
                 md5, changed_at) \
             SELECT user_id, media_id, drive_file_id, plain_size, cipher_size, plain_size, \
                sha256, md5, ? \
             FROM drive_media WHERE user_id = ? AND media_id = ? AND state = 'done' \
                AND drive_file_id IS NOT NULL AND sha256 IS NOT NULL AND md5 IS NOT NULL",
        )
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// The only copy is this one now (after a scan or a search).
    pub async fn repoint_offloaded(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        drive_file_id: &str,
        md5: &str,
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_offloaded SET drive_file_id = ?1, md5 = ?2, lost = 0, changed_at = ?3 \
             WHERE user_id = ?4 AND media_id = ?5 \
                AND (lost != 0 OR drive_file_id != ?1 OR md5 != ?2)",
        )
        .bind(drive_file_id)
        .bind(md5)
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn mark_offloaded_lost(
        &self,
        user_id: Uuid,
        media_id: Uuid,
        now: i64,
    ) -> Result<(), AppError> {
        let result = sqlx::query(
            "UPDATE drive_offloaded SET lost = 1, changed_at = ? \
             WHERE user_id = ? AND media_id = ? AND lost = 0",
        )
        .bind(now)
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        if result.rows_affected() > 0 {
            tracing::warn!(%user_id, %media_id, "the only copy of a file is not on Drive any more");
        }
        Ok(())
    }

    pub async fn want_offloaded_back(&self, user_id: Uuid, media_id: Uuid) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_offloaded SET want_back = 1 WHERE user_id = ? AND media_id = ?")
            .bind(user_id.to_string())
            .bind(media_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    /// The file is here again, or nobody needs it any more.
    pub async fn forget_offloaded(&self, user_id: Uuid, media_id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM drive_offloaded WHERE user_id = ? AND media_id = ?")
            .bind(user_id.to_string())
            .bind(media_id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    /// The next file to bring back. Lost ones only when `all` are wanted.
    pub async fn next_to_fetch(
        &self,
        user_id: Uuid,
        all: bool,
    ) -> Result<Option<Offloaded>, AppError> {
        let row = sqlx::query(&format!(
            "SELECT {COLUMNS} FROM drive_offloaded \
             WHERE user_id = ?1 AND lost = 0 AND (want_back = 1 OR ?2) \
             ORDER BY want_back DESC, tries, changed_at DESC, media_id LIMIT 1"
        ))
        .bind(user_id.to_string())
        .bind(all)
        .fetch_optional(self.pool())
        .await?;
        row.as_ref().map(from_row).transpose()
    }

    /// Files whose copy was not what it should be when the latest restore
    /// looked at it.
    pub async fn damaged_in_last_restore(&self, user_id: Uuid) -> Result<HashSet<Uuid>, AppError> {
        let ids: Vec<String> = sqlx::query_scalar(
            "SELECT media_id FROM drive_restore_media WHERE state = 'damaged' AND restore_id = \
                (SELECT id FROM drive_restores WHERE user_id = ? \
                 ORDER BY started_at DESC, rowid DESC LIMIT 1)",
        )
        .bind(user_id.to_string())
        .fetch_all(self.pool())
        .await?;
        Ok(ids
            .iter()
            .filter_map(|id| Uuid::parse_str(id).ok())
            .collect())
    }

    pub async fn postpone_fetch(&self, user_id: Uuid, media_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_offloaded SET tries = tries + 1 WHERE user_id = ? AND media_id = ?",
        )
        .bind(user_id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Bring everything back. Also gives lost files another chance.
    pub async fn start_fetch_back(&self, user_id: Uuid, then: FetchBack) -> Result<(), AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool().begin().await?;
        sqlx::query("UPDATE drive_offloaded SET lost = 0, tries = 0 WHERE user_id = ?")
            .bind(&user)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "UPDATE drive_media_settings SET keep_old_on_drive = 0, offload_stopped = NULL, \
                offload_changed_at = offload_changed_at + 1, fetch_back = ?1, \
                fetch_reason = NULL, fetch_retry_at = NULL, \
                fetch_total_files = (SELECT COUNT(*) FROM drive_offloaded WHERE user_id = ?2), \
                fetch_total_bytes = (SELECT COALESCE(SUM(local_bytes), 0) \
                    FROM drive_offloaded WHERE user_id = ?2) \
             WHERE user_id = ?2",
        )
        .bind(then.code())
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn end_fetch_back(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_media_settings SET fetch_back = NULL, fetch_reason = NULL, \
                fetch_retry_at = NULL WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    /// Why bringing back cannot go on; `None` when it does.
    pub async fn hold_fetch_back(
        &self,
        user_id: Uuid,
        hold: Option<(&str, i64)>,
    ) -> Result<(), AppError> {
        let (reason, until) = hold.unzip();
        sqlx::query(
            "UPDATE drive_media_settings SET fetch_reason = ?, fetch_retry_at = ? \
             WHERE user_id = ?",
        )
        .bind(reason)
        .bind(until)
        .bind(user_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }
}
