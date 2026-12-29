//! Durable state of the restore from Google Drive (`drive_restore*` tables).
//!
//! Every change names the restore and the phase it expects, so a cancelled or
//! interrupted restore can never be moved on by a task that is still running.

use sqlx::sqlite::SqliteRow;
use sqlx::Row;
use uuid::Uuid;

use crate::db::Database;
use crate::error::AppError;
use crate::storage::MediaBackupItem;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Phase {
    Downloading,
    Checking,
    Switching,
    Files,
}

impl Phase {
    pub const fn code(self) -> &'static str {
        match self {
            Self::Downloading => "downloading",
            Self::Checking => "checking",
            Self::Switching => "switching",
            Self::Files => "files",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "checking" => Self::Checking,
            "switching" => Self::Switching,
            "files" => Self::Files,
            _ => Self::Downloading,
        }
    }
}

#[derive(Debug, Clone)]
pub struct RestoreRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub active: bool,
    /// `running`, `done`, `failed` or `cancelled`.
    pub state: String,
    pub phase: Phase,
    /// Why it failed, or what it is waiting for.
    pub reason: Option<String>,
    pub retry_at: Option<i64>,
    pub hold_attempts: i64,
    pub backup_id: String,
    pub backup_created_at: Option<i64>,
    pub replace_existing: bool,
    /// The replaced account had content that has to be kept for a while.
    pub keep_previous: bool,
    /// The session that started the restore and survives it.
    pub session_hash: Vec<u8>,
    /// The backup has the key the account had already.
    pub same_key: bool,
    pub owner_tag: String,
    pub google_email: Option<String>,
    pub done_bytes: i64,
    pub total_bytes: i64,
    pub chats: i64,
    pub messages: i64,
    pub files_listed: bool,
    pub never_backed_up: i64,
    pub started_at: i64,
    pub messages_restored_at: Option<i64>,
    pub finished_at: Option<i64>,
    pub previous_until: Option<i64>,
}

pub struct NewRestore {
    pub id: Uuid,
    pub user_id: Uuid,
    pub backup_id: String,
    pub backup_created_at: Option<i64>,
    pub total_bytes: i64,
    pub replace_existing: bool,
    pub session_hash: [u8; 32],
    pub same_key: bool,
    pub owner_tag: String,
    pub google_email: Option<String>,
}

#[derive(Debug, Clone)]
pub struct RestoreFile {
    pub media_id: Uuid,
    pub size: i64,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FileState {
    Pending,
    Done,
    /// There is no copy on Drive.
    Missing,
    /// There is one, but it is not what it should be.
    Damaged,
}

impl FileState {
    const fn code(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Done => "done",
            Self::Missing => "missing",
            Self::Damaged => "damaged",
        }
    }

    fn parse(value: &str) -> Self {
        match value {
            "done" => Self::Done,
            "missing" => Self::Missing,
            "damaged" => Self::Damaged,
            _ => Self::Pending,
        }
    }
}

#[derive(Debug, Default, Clone, Copy)]
pub struct FileTotals {
    pub pending: i64,
    pub done: i64,
    pub missing: i64,
    pub damaged: i64,
    pub total_bytes: i64,
    pub done_bytes: i64,
}

fn restore_from_row(row: &SqliteRow) -> Result<RestoreRow, AppError> {
    let uuid = |name: &str| -> Result<Uuid, AppError> {
        Uuid::parse_str(&row.try_get::<String, _>(name)?)
            .map_err(|error| AppError::internal(format_args!("invalid {name}: {error}")))
    };
    let flag = |name: &str| -> Result<bool, sqlx::Error> { Ok(row.try_get::<i64, _>(name)? != 0) };
    Ok(RestoreRow {
        id: uuid("id")?,
        user_id: uuid("user_id")?,
        active: flag("active")?,
        state: row.try_get("state")?,
        phase: Phase::parse(&row.try_get::<String, _>("phase")?),
        reason: row.try_get("reason")?,
        retry_at: row.try_get("retry_at")?,
        hold_attempts: row.try_get("hold_attempts")?,
        backup_id: row.try_get("backup_id")?,
        backup_created_at: row.try_get("backup_created_at")?,
        replace_existing: flag("replace_existing")?,
        keep_previous: flag("keep_previous")?,
        session_hash: row.try_get("session_hash")?,
        same_key: flag("same_key")?,
        owner_tag: row.try_get("owner_tag")?,
        google_email: row.try_get("google_email")?,
        done_bytes: row.try_get("done_bytes")?,
        total_bytes: row.try_get("total_bytes")?,
        chats: row.try_get("chats")?,
        messages: row.try_get("messages")?,
        files_listed: flag("files_listed")?,
        never_backed_up: row.try_get("never_backed_up")?,
        started_at: row.try_get("started_at")?,
        messages_restored_at: row.try_get("messages_restored_at")?,
        finished_at: row.try_get("finished_at")?,
        previous_until: row.try_get("previous_until")?,
    })
}

impl Database {
    /// Write down a new restore. `false` when one is active already.
    pub async fn create_restore(&self, new: &NewRestore, now: i64) -> Result<bool, AppError> {
        let mut tx = self.pool().begin().await?;
        let created = sqlx::query(
            "INSERT INTO drive_restores (id, user_id, backup_id, backup_created_at, total_bytes, \
                replace_existing, session_hash, same_key, owner_tag, google_email, started_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
        )
        .bind(new.id.to_string())
        .bind(new.user_id.to_string())
        .bind(&new.backup_id)
        .bind(new.backup_created_at)
        .bind(new.total_bytes)
        .bind(new.replace_existing)
        .bind(new.session_hash.as_slice())
        .bind(new.same_key)
        .bind(&new.owner_tag)
        .bind(new.google_email.as_deref())
        .bind(now)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            == 1;
        if created {
            // Older ones are of interest only while their replaced data exists.
            sqlx::query(
                "DELETE FROM drive_restores \
                 WHERE user_id = ? AND id <> ? AND previous_until IS NULL",
            )
            .bind(new.user_id.to_string())
            .bind(new.id.to_string())
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(created)
    }

    pub async fn active_restore(&self, user_id: Uuid) -> Result<Option<RestoreRow>, AppError> {
        let row = sqlx::query("SELECT * FROM drive_restores WHERE user_id = ? AND active = 1")
            .bind(user_id.to_string())
            .fetch_optional(self.pool())
            .await?;
        row.as_ref().map(restore_from_row).transpose()
    }

    pub async fn latest_restore(&self, user_id: Uuid) -> Result<Option<RestoreRow>, AppError> {
        let row = sqlx::query(
            "SELECT * FROM drive_restores WHERE user_id = ? \
             ORDER BY active DESC, started_at DESC, rowid DESC LIMIT 1",
        )
        .bind(user_id.to_string())
        .fetch_optional(self.pool())
        .await?;
        row.as_ref().map(restore_from_row).transpose()
    }

    pub async fn get_restore(&self, id: Uuid) -> Result<Option<RestoreRow>, AppError> {
        let row = sqlx::query("SELECT * FROM drive_restores WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(self.pool())
            .await?;
        row.as_ref().map(restore_from_row).transpose()
    }

    pub async fn list_restores(&self) -> Result<Vec<RestoreRow>, AppError> {
        let rows = sqlx::query("SELECT * FROM drive_restores")
            .fetch_all(self.pool())
            .await?;
        rows.iter().map(restore_from_row).collect()
    }

    pub async fn set_restore_progress(&self, id: Uuid, done_bytes: i64) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_restores SET done_bytes = ? WHERE id = ?")
            .bind(done_bytes)
            .bind(id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    /// Go from one phase to the next. `false` when the restore was cancelled.
    pub async fn move_restore(&self, id: Uuid, from: Phase, to: Phase) -> Result<bool, AppError> {
        let result = sqlx::query(
            "UPDATE drive_restores SET phase = ?, reason = NULL, retry_at = NULL, \
                hold_attempts = 0 \
             WHERE id = ? AND active = 1 AND phase = ?",
        )
        .bind(to.code())
        .bind(id.to_string())
        .bind(from.code())
        .execute(self.pool())
        .await?;
        Ok(result.rows_affected() == 1)
    }

    pub async fn describe_restore(
        &self,
        id: Uuid,
        chats: i64,
        messages: i64,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_restores SET chats = ?, messages = ? WHERE id = ?")
            .bind(chats)
            .bind(messages)
            .bind(id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    pub async fn set_restore_keep_previous(&self, id: Uuid, keep: bool) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_restores SET keep_previous = ? WHERE id = ?")
            .bind(keep)
            .bind(id.to_string())
            .execute(self.pool())
            .await?;
        Ok(())
    }

    /// Note what an active restore is waiting for; `None` when it goes on.
    pub async fn hold_restore(&self, id: Uuid, hold: Option<(&str, i64)>) -> Result<(), AppError> {
        let result = match hold {
            Some((reason, until)) => sqlx::query(
                "UPDATE drive_restores SET \
                    hold_attempts = CASE WHEN reason = ?1 THEN hold_attempts + 1 ELSE 1 END, \
                    reason = ?1, retry_at = ?2 WHERE id = ?3 AND active = 1",
            )
            .bind(reason)
            .bind(until),
            None => sqlx::query(
                "UPDATE drive_restores SET reason = NULL, retry_at = NULL, hold_attempts = 0 \
                 WHERE id = ? AND active = 1 AND reason IS NOT NULL",
            ),
        };
        result.bind(id.to_string()).execute(self.pool()).await?;
        Ok(())
    }

    /// End an active restore. The phase `switching` is only left with
    /// `after_switch`. Returns whether this call ended it.
    pub async fn end_restore(
        &self,
        id: Uuid,
        state: &str,
        reason: Option<&str>,
        after_switch: bool,
        previous_until: Option<i64>,
        now: i64,
    ) -> Result<bool, AppError> {
        let mut tx = self.pool().begin().await?;
        let ended = sqlx::query(
            "UPDATE drive_restores SET active = 0, state = ?, reason = ?, retry_at = NULL, \
                finished_at = ?, previous_until = CASE \
                    WHEN keep_previous = 1 AND messages_restored_at IS NOT NULL THEN ? END \
             WHERE id = ? AND active = 1 AND (phase <> 'switching' OR ?)",
        )
        .bind(state)
        .bind(reason)
        .bind(now)
        .bind(previous_until)
        .bind(id.to_string())
        .bind(after_switch)
        .execute(&mut *tx)
        .await?
        .rows_affected()
            == 1;
        if ended {
            // The backup has to look at everything anew.
            sqlx::query(
                "UPDATE drive_media_settings SET scan_needed = 1 \
                 WHERE user_id = (SELECT user_id FROM drive_restores \
                    WHERE id = ? AND messages_restored_at IS NOT NULL)",
            )
            .bind(id.to_string())
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(ended)
    }

    /// The restored data is in place: bring everything the server knows about
    /// the account in line with it. Safe to repeat. Returns the ended sessions.
    pub async fn finish_restore_switch(
        &self,
        restore: &RestoreRow,
        now: i64,
    ) -> Result<Vec<[u8; 32]>, AppError> {
        let user = restore.user_id.to_string();
        let mut tx = self.pool().begin().await?;
        let moved = sqlx::query(
            "UPDATE drive_restores SET phase = 'files', messages_restored_at = ?, reason = NULL, \
                retry_at = NULL, hold_attempts = 0 \
             WHERE id = ? AND active = 1 AND phase = 'switching'",
        )
        .bind(now)
        .bind(restore.id.to_string())
        .execute(&mut *tx)
        .await?;
        if moved.rows_affected() == 0 {
            return Err(AppError::internal("restore is not switching"));
        }
        // What was known about the copies of the replaced files. Deletions that
        // were still to be done belong to that state as well: the restored one
        // may need those very copies.
        for statement in [
            "DELETE FROM drive_media WHERE user_id = ?",
            "DELETE FROM drive_media_deletions WHERE user_id = ?",
            "DELETE FROM drive_offloaded WHERE user_id = ?",
            "INSERT OR IGNORE INTO drive_media_settings (user_id) VALUES (?)",
        ] {
            sqlx::query(statement).bind(&user).execute(&mut *tx).await?;
        }
        sqlx::query(
            "UPDATE drive_media_settings SET owner_tag = ?, restored_at = ?, scan_needed = 1, \
                last_scan_at = NULL, hold_reason = NULL, hold_until = NULL, hold_attempts = 0, \
                offload_changed_at = offload_changed_at + 1, offload_stopped = NULL, \
                fetch_back = NULL, fetch_reason = NULL, fetch_retry_at = NULL \
             WHERE user_id = ?",
        )
        .bind(&restore.owner_tag)
        .bind(now)
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        if !restore.same_key {
            // Encrypted with a key nobody has any more.
            for statement in [
                "DELETE FROM scheduled_messages WHERE user_id = ?",
                "DELETE FROM reminders WHERE user_id = ?",
            ] {
                sqlx::query(statement).bind(&user).execute(&mut *tx).await?;
            }
        }
        let ended = sqlx::query_scalar::<_, Vec<u8>>(
            "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? RETURNING token_hash",
        )
        .bind(&user)
        .bind(&restore.session_hash)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ended
            .into_iter()
            .filter_map(|hash| hash.try_into().ok())
            .collect())
    }

    /// When the account was last restored; archives from before are precious.
    pub async fn drive_restored_at(&self, user_id: Uuid) -> Result<Option<i64>, AppError> {
        let at: Option<Option<i64>> =
            sqlx::query_scalar("SELECT restored_at FROM drive_media_settings WHERE user_id = ?")
                .bind(user_id.to_string())
                .fetch_optional(self.pool())
                .await?;
        Ok(at.flatten())
    }

    /// Rows of the server's own database that depend on the account's key.
    pub async fn export_keyed_rows(&self, user_id: Uuid) -> Result<serde_json::Value, AppError> {
        let mut tables = serde_json::Map::new();
        for (table, columns) in [
            (
                "scheduled_messages",
                "'id', id, 'chat_id', chat_id, 'text_enc', text_enc, 'text_is_enc', text_is_enc, \
                 'media_ids_json', media_ids_json, 'reply_to', reply_to, 'thread_id', thread_id, \
                 'send_at', send_at, 'status', status, 'attempts', attempts, \
                 'idempotency_key', idempotency_key, 'message_id', message_id, \
                 'last_error', last_error, 'created_at', created_at, 'sent_at', sent_at",
            ),
            (
                "reminders",
                "'id', id, 'message_id', message_id, 'chat_id', chat_id, 'note_enc', note_enc, \
                 'note_is_enc', note_is_enc, 'due_at', due_at, 'done_at', done_at, \
                 'fired_at', fired_at, 'created_at', created_at",
            ),
        ] {
            let rows: Vec<String> = sqlx::query_scalar(&format!(
                "SELECT json_object({columns}) FROM {table} WHERE user_id = ?"
            ))
            .bind(user_id.to_string())
            .fetch_all(self.pool())
            .await?;
            let rows = rows
                .iter()
                .filter_map(|row| serde_json::from_str(row).ok())
                .collect();
            tables.insert(table.to_owned(), serde_json::Value::Array(rows));
        }
        Ok(serde_json::Value::Object(tables))
    }

    /* --------------------------------------------------------------------- */
    /* Files                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn list_restore_files(
        &self,
        id: Uuid,
        wanted: &[&MediaBackupItem],
        never_backed_up: i64,
    ) -> Result<(), AppError> {
        let mut tx = self.pool().begin().await?;
        for item in wanted {
            sqlx::query(
                "INSERT OR IGNORE INTO drive_restore_media \
                    (restore_id, media_id, size, sha256, sort_at) VALUES (?, ?, ?, ?, ?)",
            )
            .bind(id.to_string())
            .bind(item.id.to_string())
            .bind(item.size)
            .bind(item.sha256.as_deref())
            .bind(item.sort_at)
            .execute(&mut *tx)
            .await?;
        }
        sqlx::query("UPDATE drive_restores SET files_listed = 1, never_backed_up = ? WHERE id = ?")
            .bind(never_backed_up)
            .bind(id.to_string())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Newest first; one that gives trouble lets the others go ahead.
    pub async fn next_restore_file(&self, id: Uuid) -> Result<Option<RestoreFile>, AppError> {
        let row = sqlx::query(
            "SELECT media_id, size, sha256 FROM drive_restore_media \
             WHERE restore_id = ? AND state = 'pending' \
             ORDER BY tries, sort_at DESC, media_id LIMIT 1",
        )
        .bind(id.to_string())
        .fetch_optional(self.pool())
        .await?;
        row.map(|row| {
            let media_id: String = row.try_get("media_id")?;
            Ok(RestoreFile {
                media_id: Uuid::parse_str(&media_id)
                    .map_err(|error| AppError::internal(format_args!("media id: {error}")))?,
                size: row.try_get("size")?,
                sha256: row.try_get("sha256")?,
            })
        })
        .transpose()
    }

    pub async fn set_restore_file(
        &self,
        id: Uuid,
        media_id: Uuid,
        state: FileState,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_restore_media SET state = ? WHERE restore_id = ? AND media_id = ?",
        )
        .bind(state.code())
        .bind(id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn postpone_restore_file(&self, id: Uuid, media_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_restore_media SET tries = tries + 1 \
             WHERE restore_id = ? AND media_id = ?",
        )
        .bind(id.to_string())
        .bind(media_id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }

    pub async fn restore_file_state(
        &self,
        id: Uuid,
        media_id: Uuid,
    ) -> Result<Option<FileState>, AppError> {
        let state: Option<String> = sqlx::query_scalar(
            "SELECT state FROM drive_restore_media WHERE restore_id = ? AND media_id = ?",
        )
        .bind(id.to_string())
        .bind(media_id.to_string())
        .fetch_optional(self.pool())
        .await?;
        Ok(state.as_deref().map(FileState::parse))
    }

    pub async fn restore_file_totals(&self, id: Uuid) -> Result<FileTotals, AppError> {
        let rows = sqlx::query(
            "SELECT state, COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes \
             FROM drive_restore_media WHERE restore_id = ? GROUP BY state",
        )
        .bind(id.to_string())
        .fetch_all(self.pool())
        .await?;
        let mut totals = FileTotals::default();
        for row in rows {
            let files: i64 = row.try_get("files")?;
            let bytes: i64 = row.try_get("bytes")?;
            totals.total_bytes += bytes;
            match FileState::parse(&row.try_get::<String, _>("state")?) {
                FileState::Pending => totals.pending = files,
                FileState::Missing => totals.missing = files,
                FileState::Damaged => totals.damaged = files,
                FileState::Done => {
                    totals.done = files;
                    totals.done_bytes = bytes;
                }
            }
        }
        Ok(totals)
    }

    /// Continue the files of an ended restore. `false` when there is nothing
    /// to continue, or another restore is active.
    pub async fn reopen_restore(&self, id: Uuid) -> Result<bool, AppError> {
        let mut tx = self.pool().begin().await?;
        sqlx::query(
            "UPDATE drive_restore_media SET state = 'pending', tries = 0 \
             WHERE restore_id = ? AND state IN ('missing', 'damaged')",
        )
        .bind(id.to_string())
        .execute(&mut *tx)
        .await?;
        let opened = sqlx::query(
            "UPDATE OR IGNORE drive_restores SET active = 1, state = 'running', phase = 'files', \
                reason = NULL, retry_at = NULL, hold_attempts = 0, finished_at = NULL, \
                previous_until = NULL \
             WHERE id = ?1 AND messages_restored_at IS NOT NULL \
                AND (files_listed = 0 OR EXISTS (SELECT 1 FROM drive_restore_media \
                    WHERE restore_id = ?1 AND state = 'pending'))",
        )
        .bind(id.to_string())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(opened.rows_affected() == 1)
    }

    pub async fn forget_restore_previous(&self, id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_restores SET previous_until = NULL, keep_previous = 0 WHERE id = ?",
        )
        .bind(id.to_string())
        .execute(self.pool())
        .await?;
        Ok(())
    }
}
