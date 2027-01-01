//! SQLite access layer for the server database (`data/server.db`).
//!
//! All queries use sqlx's runtime API (`sqlx::query`); the compile-time
//! `query!` macros are forbidden because builds must not need a live database.
//!
//! SQL errors are converted to a generic [`AppError`] by `From<sqlx::Error>`;
//! callers never see raw SQL text or driver messages.

#![allow(dead_code)]

use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::config::{Config, DEFAULT_MAX_USERS};
use crate::crypto::{self, UserKey};
use crate::error::AppError;
use crate::models::{
    from_ms, now_ms, to_ms, AccountStatus, BridgeAccount, Capabilities, InstanceSettings, Reminder,
    ScheduledMessage, ScheduledStatus, Source, StorageMode, User, UserRole,
    WhatsAppConnectionState, WhatsAppPairing, WhatsAppPairingPhase, WhatsAppStatus,
};

/// Fallback public URL used by `connect_path` (tests and local tooling).
const DEFAULT_PUBLIC_URL: &str = "http://127.0.0.1:8080";

/// A rotated SMS device token keeps authenticating this long so a late ack for
/// a command the old phone already sent is not lost. Matches the command TTL.
const SMS_DEVICE_ROTATION_GRACE_MS: i64 = 10 * 60 * 1000;

/// Handle to the server database.
#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
}

/// Stored recovery state for one user's WhatsApp pairing attempt.
#[derive(Debug, Clone)]
pub struct StoredWhatsAppPairing {
    pub pairing: WhatsAppPairing,
    /// Server process that wrote the row; a mismatch means the server
    /// restarted and the sidecar socket must be reconciled.
    pub boot_id: String,
}

/// Input for [`Database::create_scheduled`].
#[derive(Debug, Clone)]
pub struct NewScheduled {
    pub id: Uuid,
    pub chat_id: Uuid,
    pub text: Option<String>,
    pub media_ids: Vec<Uuid>,
    pub reply_to: Option<Uuid>,
    pub private_reply_message_id: Option<Uuid>,
    pub thread_id: Option<String>,
    pub send_at: chrono::DateTime<chrono::Utc>,
    pub idempotency_key: Option<String>,
}

/// A claimed queue row. Text stays encrypted until the scheduler has a key.
#[derive(Debug, Clone)]
pub struct ScheduledClaim {
    pub id: Uuid,
    pub user_id: Uuid,
    pub chat_id: Uuid,
    pub text_enc: Option<String>,
    pub text_is_enc: i64,
    pub media_ids: Vec<Uuid>,
    pub reply_to: Option<Uuid>,
    pub private_reply_message_id: Option<Uuid>,
    pub thread_id: Option<String>,
    pub send_at: i64,
    pub attempts: i64,
}

/// Input for [`Database::create_reminder`].
#[derive(Debug, Clone)]
pub struct NewReminder {
    pub id: Uuid,
    pub message_id: Uuid,
    pub chat_id: Uuid,
    pub note: Option<String>,
    pub due_at: chrono::DateTime<chrono::Utc>,
}

/// A reminder that just became due. The `reminder.due` event carries only this
/// metadata, never the encrypted note.
#[derive(Debug, Clone)]
pub struct DueReminder {
    pub id: Uuid,
    pub user_id: Uuid,
    pub message_id: Uuid,
    pub chat_id: Uuid,
    pub due_at: chrono::DateTime<chrono::Utc>,
}

impl Database {
    /// Open (or create) `data/server.db`, enable WAL/foreign keys, and run the
    /// embedded schema migrations.
    pub async fn connect(config: &Config) -> anyhow::Result<Self> {
        config.ensure_data_dirs()?;
        Self::connect_with_defaults(
            &config.database_path(),
            &config.public_url,
            config.max_users,
        )
        .await
    }

    /// Open a database at an explicit path. Used by tests and by [`connect`].
    pub async fn connect_path(path: &Path) -> anyhow::Result<Self> {
        Self::connect_with_defaults(path, DEFAULT_PUBLIC_URL, DEFAULT_MAX_USERS).await
    }

    async fn connect_with_defaults(
        path: &Path,
        public_url: &str,
        max_users: u32,
    ) -> anyhow::Result<Self> {
        let options = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5))
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;
        let database = Self { pool };
        database.migrate(public_url, max_users).await?;
        harden_sqlite_permissions(path);
        Ok(database)
    }

    async fn migrate(&self, public_url: &str, max_users: u32) -> Result<(), sqlx::Error> {
        for statement in SERVER_SCHEMA {
            sqlx::query(statement).execute(&self.pool).await?;
        }
        self.ensure_user_role_column().await?;
        self.ensure_user_display_name_column().await?;
        self.ensure_user_storage_encrypted().await?;
        self.ensure_bridge_account_error_code_column().await?;
        self.ensure_bridge_account_credentials_version_column()
            .await?;
        self.ensure_bridge_account_user_disconnected_column()
            .await?;
        self.ensure_drive_column("whatsapp_status", "last_error_code", "TEXT")
            .await?;
        self.ensure_drive_column("whatsapp_status", "sequence", "INTEGER NOT NULL DEFAULT 0")
            .await?;
        self.ensure_drive_column("drive_backups", "messages", "INTEGER")
            .await?;
        self.ensure_drive_column("drive_media_deletions", "origin", "TEXT")
            .await?;
        for (column, definition) in [
            ("restored_at", "INTEGER"),
            // Files only on Drive (backup/offload.rs). Off until the user
            // turns it on.
            ("keep_old_on_drive", "INTEGER NOT NULL DEFAULT 0"),
            ("offload_changed_at", "INTEGER NOT NULL DEFAULT 0"),
            ("offload_stopped", "TEXT"),
            ("fetch_back", "TEXT"),
            ("fetch_total_files", "INTEGER NOT NULL DEFAULT 0"),
            ("fetch_total_bytes", "INTEGER NOT NULL DEFAULT 0"),
            ("fetch_reason", "TEXT"),
            ("fetch_retry_at", "INTEGER"),
        ] {
            self.ensure_drive_column("drive_media_settings", column, definition)
                .await?;
        }
        self.ensure_drive_column(
            "drive_oauth_states",
            "allow_other_account",
            "INTEGER NOT NULL DEFAULT 0",
        )
        .await?;
        self.ensure_bridge_event_scope().await?;
        self.ensure_drive_column("scheduled_messages", "private_reply_message_id", "TEXT")
            .await?;
        self.ensure_owner().await?;
        self.initialize_instance(public_url, max_users).await?;
        Ok(())
    }

    /// Existing databases predate the `role` column; add it in place.
    async fn ensure_user_role_column(&self) -> Result<(), sqlx::Error> {
        let columns = sqlx::query("PRAGMA table_info(users)")
            .fetch_all(&self.pool)
            .await?;
        let mut has_role = false;
        for column in columns {
            let name: String = column.try_get("name")?;
            if name == "role" {
                has_role = true;
            }
        }
        if !has_role {
            sqlx::query("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'")
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Existing databases predate display names; `NULL` shows the username.
    async fn ensure_user_display_name_column(&self) -> Result<(), sqlx::Error> {
        let present: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'display_name'",
        )
        .fetch_one(&self.pool)
        .await?;
        if present == 0 {
            sqlx::query("ALTER TABLE users ADD COLUMN display_name TEXT")
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Migrate the legacy `users.storage_mode` schema to encrypted-only.
    ///
    /// Old rows with `storage_mode = 'plain'` are flagged `legacy_plain = 1`
    /// and stored as `encrypted` so the new CHECK constraint holds. The
    /// assistant (`clippal`) is converted from the flagged data during
    /// startup before it can serve requests; any other legacy plain account is
    /// blocked at login with `plain_migration_required` until migrated.
    async fn ensure_user_storage_encrypted(&self) -> Result<(), sqlx::Error> {
        let present: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM pragma_table_info('users') WHERE name = 'legacy_plain'",
        )
        .fetch_one(&self.pool)
        .await?;
        if present == 0 {
            sqlx::query("ALTER TABLE users ADD COLUMN legacy_plain INTEGER NOT NULL DEFAULT 0")
                .execute(&self.pool)
                .await?;
        }
        let schema: Option<String> = sqlx::query_scalar(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'",
        )
        .fetch_optional(&self.pool)
        .await?;
        let plain_rows: i64 =
            sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE storage_mode != 'encrypted'")
                .fetch_one(&self.pool)
                .await?;
        let has_encrypted_check = schema
            .as_deref()
            .is_some_and(|sql| sql.contains("storage_mode = 'encrypted'"));
        let needs_rebuild = !has_encrypted_check || plain_rows > 0;
        if !needs_rebuild {
            return Ok(());
        }
        let mut conn = self.pool.acquire().await?;
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&mut *conn)
            .await?;
        sqlx::query("DROP TABLE IF EXISTS users_encrypted")
            .execute(&mut *conn)
            .await?;
        sqlx::query(
            "CREATE TABLE users_encrypted (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                display_name TEXT,
                password_hash TEXT NOT NULL,
                storage_mode TEXT NOT NULL CHECK(storage_mode = 'encrypted'),
                legacy_plain INTEGER NOT NULL DEFAULT 0,
                role TEXT NOT NULL DEFAULT 'user',
                created_at INTEGER NOT NULL
            )",
        )
        .execute(&mut *conn)
        .await?;
        sqlx::query(
            "INSERT INTO users_encrypted \
             (id, username, display_name, password_hash, storage_mode, legacy_plain, role, created_at) \
             SELECT id, username, display_name, password_hash, 'encrypted', \
                    CASE WHEN storage_mode = 'plain' OR legacy_plain = 1 THEN 1 ELSE 0 END, \
                    role, created_at FROM users",
        )
        .execute(&mut *conn)
        .await?;
        sqlx::query("DROP TABLE users").execute(&mut *conn).await?;
        sqlx::query("ALTER TABLE users_encrypted RENAME TO users")
            .execute(&mut *conn)
            .await?;
        sqlx::query("PRAGMA foreign_keys = ON")
            .execute(&mut *conn)
            .await?;
        Ok(())
    }

    /// Existing account rows predate the `last_error_code` column; add it in
    /// place so resume can tell permanent logout from transient failures.
    async fn ensure_bridge_account_error_code_column(&self) -> Result<(), sqlx::Error> {
        let columns = sqlx::query("PRAGMA table_info(bridge_accounts)")
            .fetch_all(&self.pool)
            .await?;
        let mut has_code = false;
        for column in columns {
            let name: String = column.try_get("name")?;
            if name == "last_error_code" {
                has_code = true;
            }
        }
        if !has_code {
            sqlx::query("ALTER TABLE bridge_accounts ADD COLUMN last_error_code TEXT")
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Add a column that tables of older servers do not have.
    async fn ensure_drive_column(
        &self,
        table: &str,
        column: &str,
        definition: &str,
    ) -> Result<(), sqlx::Error> {
        let columns = sqlx::query(&format!("PRAGMA table_info({table})"))
            .fetch_all(&self.pool)
            .await?;
        if columns
            .iter()
            .any(|row| row.get::<String, _>("name") == column)
        {
            return Ok(());
        }
        sqlx::query(&format!(
            "ALTER TABLE {table} ADD COLUMN {column} {definition}"
        ))
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Existing account rows also predate the credentials generation mirror.
    async fn ensure_bridge_account_credentials_version_column(&self) -> Result<(), sqlx::Error> {
        let columns = sqlx::query("PRAGMA table_info(bridge_accounts)")
            .fetch_all(&self.pool)
            .await?;
        let mut has_version = false;
        for column in columns {
            let name: String = column.try_get("name")?;
            if name == "credentials_version" {
                has_version = true;
            }
        }
        if !has_version {
            sqlx::query(
                "ALTER TABLE bridge_accounts ADD COLUMN credentials_version INTEGER NOT NULL DEFAULT 0",
            )
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    /// Existing account rows predate the explicit user-disconnect marker:
    /// add it with a false default so historical `disconnected` rows (for
    /// example a bridge restart/shutdown) resume on the next unlock.
    async fn ensure_bridge_account_user_disconnected_column(&self) -> Result<(), sqlx::Error> {
        let columns = sqlx::query("PRAGMA table_info(bridge_accounts)")
            .fetch_all(&self.pool)
            .await?;
        let mut has_flag = false;
        for column in columns {
            let name: String = column.try_get("name")?;
            if name == "user_disconnected" {
                has_flag = true;
            }
        }
        if !has_flag {
            sqlx::query(
                "ALTER TABLE bridge_accounts ADD COLUMN user_disconnected INTEGER NOT NULL DEFAULT 0",
            )
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    /// Existing databases keyed bridge events by `event_id` alone. Rebuild the
    /// table so deduplication is scoped to `(account_id, event_id)`.
    ///
    /// This also recovers from a crash between `DROP TABLE bridge_events` and
    /// the rename: in that state only `bridge_events_scoped` exists.
    async fn ensure_bridge_event_scope(&self) -> Result<(), sqlx::Error> {
        let columns = sqlx::query("PRAGMA table_info(bridge_events)")
            .fetch_all(&self.pool)
            .await?;
        let scoped_exists = sqlx::query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'bridge_events_scoped'",
        )
        .fetch_optional(&self.pool)
        .await?
        .is_some();

        if columns.is_empty() {
            if scoped_exists {
                sqlx::query("ALTER TABLE bridge_events_scoped RENAME TO bridge_events")
                    .execute(&self.pool)
                    .await?;
                sqlx::query(
                    "CREATE INDEX IF NOT EXISTS idx_bridge_events_received_at \
                     ON bridge_events(received_at)",
                )
                .execute(&self.pool)
                .await?;
            }
            return Ok(());
        }

        let primary_keys: Vec<String> = columns
            .iter()
            .filter(|row| row.try_get::<i64, _>("pk").is_ok_and(|pk| pk > 0))
            .filter_map(|row| row.try_get::<String, _>("name").ok())
            .collect();
        if primary_keys.len() > 1 {
            // A previous run may have left the temporary table behind after
            // the real table was already scoped.
            if scoped_exists {
                sqlx::query("DROP TABLE bridge_events_scoped")
                    .execute(&self.pool)
                    .await?;
            }
            return Ok(());
        }
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS bridge_events_scoped (
                account_id TEXT NOT NULL DEFAULT '',
                event_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                received_at INTEGER NOT NULL,
                PRIMARY KEY(account_id, event_id)
            )",
        )
        .execute(&self.pool)
        .await?;
        sqlx::query(
            "INSERT OR IGNORE INTO bridge_events_scoped (account_id, event_id, user_id, received_at) \
             SELECT '', event_id, user_id, received_at FROM bridge_events",
        )
        .execute(&self.pool)
        .await?;
        sqlx::query("DROP TABLE bridge_events")
            .execute(&self.pool)
            .await?;
        sqlx::query("ALTER TABLE bridge_events_scoped RENAME TO bridge_events")
            .execute(&self.pool)
            .await?;
        sqlx::query(
            "CREATE INDEX IF NOT EXISTS idx_bridge_events_received_at \
             ON bridge_events(received_at)",
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Backfill ownership for databases created before roles existed.
    async fn ensure_owner(&self) -> Result<(), sqlx::Error> {
        let owners: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users WHERE role = 'owner'")
            .fetch_one(&self.pool)
            .await?;
        if owners == 0 {
            sqlx::query(
                "UPDATE users SET role = 'owner' \
                 WHERE id = (SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1)",
            )
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    /// Create the singleton instance row, preserving any existing settings.
    async fn initialize_instance(
        &self,
        public_url: &str,
        max_users: u32,
    ) -> Result<(), sqlx::Error> {
        let now = now_ms();
        sqlx::query(
            "INSERT OR IGNORE INTO instance \
             (id, public_url, max_users, setup_complete, created_at, updated_at) \
             VALUES (1, ?, ?, 0, ?, ?)",
        )
        .bind(public_url)
        .bind(i64::from(max_users))
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        let user_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&self.pool)
            .await?;
        if user_count > 0 {
            sqlx::query(
                "UPDATE instance SET setup_complete = 1, updated_at = ? \
                 WHERE id = 1 AND setup_complete = 0",
            )
            .bind(now)
            .execute(&self.pool)
            .await?;
        }
        Ok(())
    }

    #[must_use]
    pub fn pool(&self) -> &SqlitePool {
        &self.pool
    }

    pub async fn close(&self) {
        self.pool.close().await;
    }

    /* --------------------------------------------------------------------- */
    /* Users                                                                 */
    /* --------------------------------------------------------------------- */

    pub async fn create_user(
        &self,
        username: &str,
        password_hash: &str,
        role: UserRole,
        created_at: i64,
    ) -> Result<User, AppError> {
        let id = Uuid::new_v4();
        let storage_mode = StorageMode::Encrypted;
        let result = sqlx::query(
            "INSERT INTO users (id, username, password_hash, storage_mode, role, created_at) \
             VALUES (?, ?, ?, ?, ?, ?)",
        )
        .bind(id.to_string())
        .bind(username)
        .bind(password_hash)
        .bind(storage_mode.as_str())
        .bind(role.as_str())
        .bind(created_at)
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            if is_unique_violation(&error) {
                return Err(AppError::conflict("username is already taken"));
            }
            return Err(error.into());
        }

        Ok(User {
            id,
            username: username.to_owned(),
            display_name: None,
            storage_mode,
            role,
            created_at: from_ms(created_at),
        })
    }

    /// Every account, for instance-local rooms that fan out to all of them.
    pub async fn list_users(&self) -> Result<Vec<User>, AppError> {
        let rows = sqlx::query(
            "SELECT id, username, display_name, storage_mode, role, created_at FROM users ORDER BY created_at",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(user_from_row).collect()
    }

    pub async fn count_users(&self) -> Result<u32, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&self.pool)
            .await?;
        u32::try_from(count).map_err(|_| AppError::internal("user count overflows u32"))
    }

    /// Every stored preference for one user, as `(key, canonical value)`.
    pub async fn user_preferences(&self, user_id: Uuid) -> Result<Vec<(String, String)>, AppError> {
        let rows =
            sqlx::query("SELECT key, value FROM user_preferences WHERE user_id = ? ORDER BY key")
                .bind(user_id.to_string())
                .fetch_all(&self.pool)
                .await?;
        rows.iter()
            .map(|row| Ok((row.try_get("key")?, row.try_get("value")?)))
            .collect()
    }

    /// Register (or refresh) a phone's FCM token for this account. A token
    /// belongs to one account at a time: signing into another account on the
    /// same phone must move it, not start sending both accounts' messages.
    pub async fn register_push_token(
        &self,
        user_id: Uuid,
        token: &str,
        platform: &str,
    ) -> Result<(), AppError> {
        let token = token.trim();
        if token.is_empty() || token.len() > 4096 {
            return Err(AppError::bad_request("invalid push token"));
        }
        let platform = match platform.trim() {
            "" => "android",
            value => value,
        };
        let now = now_ms();
        let user = user_id.to_string();
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM push_tokens WHERE token = ? AND user_id <> ?")
            .bind(token)
            .bind(&user)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO push_tokens (user_id, token, platform, created_at, last_seen) \
             VALUES (?, ?, ?, ?, ?) \
             ON CONFLICT(user_id, token) DO UPDATE SET platform = excluded.platform, \
             last_seen = excluded.last_seen",
        )
        .bind(&user)
        .bind(token)
        .bind(platform)
        .bind(now)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn remove_push_token(&self, user_id: Uuid, token: &str) -> Result<(), AppError> {
        sqlx::query("DELETE FROM push_tokens WHERE user_id = ? AND token = ?")
            .bind(user_id.to_string())
            .bind(token.trim())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Tokens to notify for one account. Readable even while the vault is
    /// locked, which is exactly when a native notification matters.
    pub async fn list_push_tokens(&self, user_id: Uuid) -> Result<Vec<String>, AppError> {
        let rows =
            sqlx::query("SELECT token FROM push_tokens WHERE user_id = ? ORDER BY last_seen DESC")
                .bind(user_id.to_string())
                .fetch_all(&self.pool)
                .await?;
        rows.iter().map(|row| Ok(row.try_get("token")?)).collect()
    }

    /// Remember which language a phone uses, for text the server has to write
    /// itself (the unlock hint of a locked-vault banner).
    pub async fn set_push_token_locale(
        &self,
        user_id: Uuid,
        token: &str,
        locale: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO push_token_locales (user_id, token, locale) \
             SELECT user_id, token, ? FROM push_tokens WHERE user_id = ? AND token = ? \
             ON CONFLICT(user_id, token) DO UPDATE SET locale = excluded.locale",
        )
        .bind(locale)
        .bind(user_id.to_string())
        .bind(token.trim())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Token to language for one account; a phone that never said is absent.
    pub async fn push_token_locales(
        &self,
        user_id: Uuid,
    ) -> Result<HashMap<String, String>, AppError> {
        let rows = sqlx::query("SELECT token, locale FROM push_token_locales WHERE user_id = ?")
            .bind(user_id.to_string())
            .fetch_all(&self.pool)
            .await?;
        rows.iter()
            .map(|row| Ok((row.try_get("token")?, row.try_get("locale")?)))
            .collect()
    }

    /* --------------------------------------------------------------------- */
    /* Locked-vault inbox                                                    */
    /* --------------------------------------------------------------------- */

    /// Publish the key others may seal with. Written on every unlock.
    pub async fn set_inbox_key(&self, user_id: Uuid, public_key: &[u8]) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO vault_inbox_keys (user_id, public_key) VALUES (?, ?) \
             ON CONFLICT(user_id) DO UPDATE SET public_key = excluded.public_key",
        )
        .bind(user_id.to_string())
        .bind(public_key)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn inbox_key(&self, user_id: Uuid) -> Result<Option<Vec<u8>>, AppError> {
        Ok(
            sqlx::query_scalar("SELECT public_key FROM vault_inbox_keys WHERE user_id = ?")
                .bind(user_id.to_string())
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    /// Store one sealed item and drop the oldest ones past `keep`.
    pub async fn push_inbox(
        &self,
        user_id: Uuid,
        lane: &str,
        sealed: &[u8],
        keep: i64,
    ) -> Result<i64, AppError> {
        let user = user_id.to_string();
        let id = sqlx::query(
            "INSERT INTO vault_inbox (user_id, lane, sealed, created_at) VALUES (?, ?, ?, ?)",
        )
        .bind(&user)
        .bind(lane)
        .bind(sealed)
        .bind(now_ms())
        .execute(&self.pool)
        .await?
        .last_insert_rowid();
        sqlx::query(
            "DELETE FROM vault_inbox WHERE user_id = ? AND lane = ? AND id <= \
             (SELECT id FROM vault_inbox WHERE user_id = ? AND lane = ? \
              ORDER BY id DESC LIMIT 1 OFFSET ?)",
        )
        .bind(&user)
        .bind(lane)
        .bind(&user)
        .bind(lane)
        .bind(keep)
        .execute(&self.pool)
        .await?;
        Ok(id)
    }

    pub async fn replace_inbox(&self, id: i64, sealed: &[u8]) -> Result<(), AppError> {
        sqlx::query("UPDATE vault_inbox SET sealed = ? WHERE id = ?")
            .bind(sealed)
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn delete_inbox(&self, id: i64) -> Result<(), AppError> {
        sqlx::query("DELETE FROM vault_inbox WHERE id = ?")
            .bind(id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Ids waiting in one lane, oldest first.
    pub async fn inbox_ids(&self, user_id: Uuid, lane: &str) -> Result<Vec<i64>, AppError> {
        Ok(sqlx::query_scalar(
            "SELECT id FROM vault_inbox WHERE user_id = ? AND lane = ? ORDER BY id",
        )
        .bind(user_id.to_string())
        .bind(lane)
        .fetch_all(&self.pool)
        .await?)
    }

    pub async fn inbox_item(&self, id: i64) -> Result<Option<Vec<u8>>, AppError> {
        Ok(
            sqlx::query_scalar("SELECT sealed FROM vault_inbox WHERE id = ?")
                .bind(id)
                .fetch_optional(&self.pool)
                .await?,
        )
    }

    pub async fn inbox_bytes(&self, user_id: Uuid, lane: &str) -> Result<i64, AppError> {
        Ok(sqlx::query_scalar(
            "SELECT COALESCE(SUM(LENGTH(sealed)), 0) FROM vault_inbox \
             WHERE user_id = ? AND lane = ?",
        )
        .bind(user_id.to_string())
        .bind(lane)
        .fetch_one(&self.pool)
        .await?)
    }

    pub async fn inbox_waiting(&self, user_id: Uuid) -> Result<bool, AppError> {
        let found: i64 =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM vault_inbox WHERE user_id = ?)")
                .bind(user_id.to_string())
                .fetch_one(&self.pool)
                .await?;
        Ok(found != 0)
    }

    /// Drop registrations FCM reported as dead.
    pub async fn prune_push_tokens(
        &self,
        user_id: Uuid,
        tokens: &[String],
    ) -> Result<(), AppError> {
        let user = user_id.to_string();
        for token in tokens {
            sqlx::query("DELETE FROM push_tokens WHERE user_id = ? AND token = ?")
                .bind(&user)
                .bind(token)
                .execute(&self.pool)
                .await?;
        }
        Ok(())
    }

    /// Register (or rotate) an SMS gateway device token. The account has one
    /// active phone lease: every older token of this user stops working in the
    /// same transaction.
    ///
    /// Rotation keeps the old token valid for a short grace window instead of
    /// revoking it at once. A command claimed by the old phone may already be
    /// in the radio; its late sent/delivered ack must still authenticate or the
    /// outcome is lost (and the message looks unsent). Explicit revoke
    /// (unlink/logout) stays immediate.
    pub async fn register_sms_device_token(
        &self,
        user_id: Uuid,
        device_id: &str,
        token_hash: &[u8; 32],
        label: Option<&str>,
    ) -> Result<(), AppError> {
        let user = user_id.to_string();
        let now = now_ms();
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE sms_devices SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL",
        )
        .bind(now + SMS_DEVICE_ROTATION_GRACE_MS)
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO sms_devices \
             (token_hash, user_id, device_id, label, created_at, last_seen_at, revoked_at) \
             VALUES (?, ?, ?, ?, ?, NULL, NULL)",
        )
        .bind(token_hash.as_slice())
        .bind(&user)
        .bind(device_id)
        .bind(label)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Look up an SMS gateway token without opening the encrypted vault. A
    /// missing row and a revoked row both authenticate as `None`; the caller
    /// returns 401 either way. `revoked_at` in the future is the rotation
    /// grace window and still authenticates until it passes.
    pub async fn find_sms_device_auth(
        &self,
        token_hash: &[u8; 32],
    ) -> Result<Option<(Uuid, String)>, AppError> {
        let row = sqlx::query(
            "SELECT user_id, device_id, revoked_at FROM sms_devices WHERE token_hash = ?",
        )
        .bind(token_hash.as_slice())
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let revoked_at: Option<i64> = row.try_get("revoked_at")?;
        if revoked_at.is_some_and(|at| at <= now_ms()) {
            return Ok(None);
        }
        let user_id: String = row.try_get("user_id")?;
        let user_id = Uuid::parse_str(&user_id)
            .map_err(|error| AppError::internal(format_args!("invalid user id: {error}")))?;
        let device_id: String = row.try_get("device_id")?;
        Ok(Some((user_id, device_id)))
    }

    pub async fn touch_sms_device_token(
        &self,
        token_hash: &[u8; 32],
        at_ms: i64,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE sms_devices SET last_seen_at = ? WHERE token_hash = ?")
            .bind(at_ms)
            .bind(token_hash.as_slice())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Newest heartbeat for an active device, used by `/sms/status` to include
    /// heartbeats that happened while the encrypted vault was locked.
    pub async fn sms_device_last_seen(
        &self,
        user_id: Uuid,
        device_id: &str,
    ) -> Result<Option<i64>, AppError> {
        let row: Option<Option<i64>> = sqlx::query_scalar(
            "SELECT last_seen_at FROM sms_devices \
             WHERE user_id = ? AND device_id = ? AND revoked_at IS NULL \
             ORDER BY COALESCE(last_seen_at, created_at) DESC LIMIT 1",
        )
        .bind(user_id.to_string())
        .bind(device_id)
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.flatten())
    }

    pub async fn revoke_sms_device_tokens(
        &self,
        user_id: Uuid,
        device_id: &str,
    ) -> Result<u64, AppError> {
        // Overwrite a future rotation-grace timestamp too: an explicit revoke
        // must win over the grace window.
        let result = sqlx::query(
            "UPDATE sms_devices SET revoked_at = ? \
             WHERE user_id = ? AND device_id = ? \
               AND (revoked_at IS NULL OR revoked_at > ?)",
        )
        .bind(now_ms())
        .bind(user_id.to_string())
        .bind(device_id)
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected())
    }

    /// Upsert a validated batch in one transaction, so a partial write can
    /// never leave the settings screen half-applied.
    pub async fn set_user_preferences(
        &self,
        user_id: Uuid,
        updates: &[(String, String)],
    ) -> Result<(), AppError> {
        if updates.is_empty() {
            return Ok(());
        }
        let mut tx = self.pool.begin().await?;
        for (key, value) in updates {
            sqlx::query(
                "INSERT INTO user_preferences (user_id, key, value) VALUES (?, ?, ?) \
                 ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value",
            )
            .bind(user_id.to_string())
            .bind(key)
            .bind(value)
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn set_user_role(&self, id: Uuid, role: UserRole) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE users SET role = ? WHERE id = ?")
            .bind(role.as_str())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("user not found"));
        }
        Ok(())
    }

    /// Store an already validated display name, or clear it with `None`.
    pub async fn set_display_name(
        &self,
        id: Uuid,
        display_name: Option<&str>,
    ) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE users SET display_name = ? WHERE id = ?")
            .bind(display_name)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::not_found("user not found"));
        }
        Ok(())
    }

    pub async fn find_user_by_username(&self, username: &str) -> Result<Option<User>, AppError> {
        let row = sqlx::query(
            "SELECT id, username, display_name, storage_mode, role, created_at FROM users WHERE username = ?",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(user_from_row).transpose()
    }

    pub async fn find_user_by_id(&self, id: Uuid) -> Result<Option<User>, AppError> {
        let row = sqlx::query(
            "SELECT id, username, display_name, storage_mode, role, created_at FROM users WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(user_from_row).transpose()
    }

    /// Login needs the password hash; the public [`User`] type intentionally
    /// never carries it. Kept separate so it cannot be serialized by accident.
    pub async fn find_user_credentials(
        &self,
        username: &str,
    ) -> Result<Option<(User, String)>, AppError> {
        let row = sqlx::query(
            "SELECT id, username, display_name, storage_mode, role, created_at, password_hash \
             FROM users WHERE username = ?",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let user = user_from_row(&row)?;
        let password_hash: String = row.try_get("password_hash")?;
        Ok(Some((user, password_hash)))
    }

    /// True when this row is a pre-encryption plain account awaiting migration.
    pub async fn is_legacy_plain(&self, id: Uuid) -> Result<bool, AppError> {
        let flag: Option<i64> = sqlx::query_scalar("SELECT legacy_plain FROM users WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        Ok(flag.unwrap_or(0) != 0)
    }

    /// Mark a legacy plain account migrated; its storage/vault are encrypted.
    pub async fn clear_legacy_plain(&self, id: Uuid) -> Result<(), AppError> {
        sqlx::query("UPDATE users SET storage_mode = 'encrypted', legacy_plain = 0 WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Test/migration helper: create a legacy plain row (the old fixture shape)
    /// after the encrypted-only schema is in place.
    #[cfg(test)]
    pub async fn insert_legacy_plain_user(
        &self,
        username: &str,
        password_hash: &str,
        role: UserRole,
        created_at: i64,
    ) -> Result<User, AppError> {
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO users (id, username, password_hash, storage_mode, legacy_plain, role, created_at) \
             VALUES (?, ?, ?, 'encrypted', 1, ?, ?)",
        )
        .bind(id.to_string())
        .bind(username)
        .bind(password_hash)
        .bind(role.as_str())
        .bind(created_at)
        .execute(&self.pool)
        .await?;
        Ok(User {
            id,
            username: username.to_owned(),
            display_name: None,
            storage_mode: StorageMode::Encrypted,
            role,
            created_at: from_ms(created_at),
        })
    }

    /// Encrypt any legacy plaintext scheduled/reminder fields owned by one
    /// account in `server.db`. Idempotent; used by the plain-to-encrypted
    /// migration before the account is unlocked/opened.
    pub async fn migrate_legacy_plain_fields(
        &self,
        user_id: Uuid,
        username: &str,
        key: &UserKey,
    ) -> Result<(u64, u64), AppError> {
        let mut tx = self.pool.begin().await?;
        let scheduled: Vec<(String, Option<String>)> = sqlx::query_as(
            "SELECT id, text_enc FROM scheduled_messages \
             WHERE user_id = ? AND text_is_enc = 0 AND text_enc IS NOT NULL",
        )
        .bind(user_id.to_string())
        .fetch_all(&mut *tx)
        .await?;
        let mut scheduled_changed = 0_u64;
        for (id, value) in scheduled {
            let Some(value) = value else { continue };
            let aad = crypto::aad(username, "scheduled.text", &id);
            let sealed = crypto::encrypt_field(key, &aad, &value);
            scheduled_changed += sqlx::query(
                "UPDATE scheduled_messages SET text_enc = ?, text_is_enc = 1 \
                 WHERE id = ? AND user_id = ? AND text_is_enc = 0",
            )
            .bind(&sealed)
            .bind(&id)
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        let reminders: Vec<(String, Option<String>)> = sqlx::query_as(
            "SELECT id, note_enc FROM reminders \
             WHERE user_id = ? AND note_is_enc = 0 AND note_enc IS NOT NULL",
        )
        .bind(user_id.to_string())
        .fetch_all(&mut *tx)
        .await?;
        let mut reminders_changed = 0_u64;
        for (id, value) in reminders {
            let Some(value) = value else { continue };
            let aad = crypto::aad(username, "reminder.note", &id);
            let sealed = crypto::encrypt_field(key, &aad, &value);
            reminders_changed += sqlx::query(
                "UPDATE reminders SET note_enc = ?, note_is_enc = 1 \
                 WHERE id = ? AND user_id = ? AND note_is_enc = 0",
            )
            .bind(&sealed)
            .bind(&id)
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?
            .rows_affected();
        }
        tx.commit().await?;
        Ok((scheduled_changed, reminders_changed))
    }

    pub async fn delete_user(&self, id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM bridge_events WHERE user_id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        sqlx::query("DELETE FROM users WHERE id = ?")
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Instance settings                                                     */
    /* --------------------------------------------------------------------- */

    pub async fn get_instance(&self) -> Result<InstanceSettings, AppError> {
        let row =
            sqlx::query("SELECT public_url, max_users, setup_complete FROM instance WHERE id = 1")
                .fetch_optional(&self.pool)
                .await?
                .ok_or_else(|| AppError::internal("instance settings are missing"))?;
        instance_from_row(&row)
    }

    pub async fn update_instance(
        &self,
        public_url: &str,
        max_users: u32,
        setup_complete: bool,
    ) -> Result<InstanceSettings, AppError> {
        let result = sqlx::query(
            "UPDATE instance SET public_url = ?, max_users = ?, setup_complete = ?, updated_at = ? \
             WHERE id = 1",
        )
        .bind(public_url)
        .bind(i64::from(max_users))
        .bind(i64::from(setup_complete))
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::internal("instance settings are missing"));
        }
        Ok(InstanceSettings {
            public_url: public_url.to_owned(),
            max_users,
            setup_complete,
        })
    }

    /* --------------------------------------------------------------------- */
    /* Sessions                                                              */
    /* --------------------------------------------------------------------- */

    pub async fn create_session(
        &self,
        token_hash: &[u8],
        user_id: Uuid,
        created_at: i64,
        expires_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO sessions \
             (token_hash, user_id, created_at, expires_at, last_seen_at) \
             VALUES (?, ?, ?, ?, ?)",
        )
        .bind(token_hash)
        .bind(user_id.to_string())
        .bind(created_at)
        .bind(expires_at)
        .bind(created_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Join a session to its user. The caller checks `expires_at`.
    pub async fn find_session(&self, token_hash: &[u8]) -> Result<Option<(User, i64)>, AppError> {
        let row = sqlx::query(
            "SELECT u.id, u.username, u.display_name, u.storage_mode, u.role, u.created_at, s.expires_at \
             FROM sessions s JOIN users u ON u.id = s.user_id \
             WHERE s.token_hash = ?",
        )
        .bind(token_hash)
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let user = user_from_row(&row)?;
        let expires_at: i64 = row.try_get("expires_at")?;
        Ok(Some((user, expires_at)))
    }

    pub async fn touch_session(
        &self,
        token_hash: &[u8],
        last_seen_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?")
            .bind(last_seen_at)
            .bind(token_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn delete_session(&self, token_hash: &[u8]) -> Result<(), AppError> {
        sqlx::query("DELETE FROM sessions WHERE token_hash = ?")
            .bind(token_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Store a new password hash and end every session except `keep`, in one
    /// transaction. Returns the token hashes of the ended sessions.
    pub async fn update_password(
        &self,
        user_id: Uuid,
        password_hash: &str,
        keep: &[u8],
    ) -> Result<Vec<[u8; 32]>, AppError> {
        let mut tx = self.pool.begin().await?;
        let updated = sqlx::query("UPDATE users SET password_hash = ? WHERE id = ?")
            .bind(password_hash)
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        if updated.rows_affected() == 0 {
            return Err(AppError::not_found("account not found"));
        }
        let ended = sqlx::query_scalar::<_, Vec<u8>>(
            "DELETE FROM sessions WHERE user_id = ? AND token_hash <> ? RETURNING token_hash",
        )
        .bind(user_id.to_string())
        .bind(keep)
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ended
            .into_iter()
            .filter_map(|hash| hash.try_into().ok())
            .collect())
    }

    pub async fn delete_user_sessions(&self, user_id: Uuid) -> Result<(), AppError> {
        sqlx::query("DELETE FROM sessions WHERE user_id = ?")
            .bind(user_id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn prune_expired_sessions(&self, now: i64) -> Result<u64, AppError> {
        let result = sqlx::query("DELETE FROM sessions WHERE expires_at <= ?")
            .bind(now)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected())
    }

    /* --------------------------------------------------------------------- */
    /* Bridge replay protection                                              */
    /* --------------------------------------------------------------------- */

    /// True when `(account_id, event_id)` was already applied. Callers check
    /// this before applying and record only after success, so a failed event can
    /// be retried.
    pub async fn bridge_event_exists(
        &self,
        account_id: &str,
        event_id: &str,
    ) -> Result<bool, AppError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM bridge_events WHERE account_id = ? AND event_id = ?",
        )
        .bind(account_id)
        .bind(event_id)
        .fetch_one(&self.pool)
        .await?;
        Ok(count > 0)
    }

    /// Record a successfully applied bridge event. Returns `true` when it is
    /// new, `false` when another delivery already recorded it.
    pub async fn record_bridge_event(
        &self,
        account_id: &str,
        event_id: &str,
        user_id: Uuid,
    ) -> Result<bool, AppError> {
        let result = sqlx::query(
            "INSERT OR IGNORE INTO bridge_events (account_id, event_id, user_id, received_at) \
             VALUES (?, ?, ?, ?)",
        )
        .bind(account_id)
        .bind(event_id)
        .bind(user_id.to_string())
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn prune_bridge_events(&self, older_than_ms: i64) -> Result<u64, AppError> {
        let result = sqlx::query("DELETE FROM bridge_events WHERE received_at < ?")
            .bind(older_than_ms)
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected())
    }

    /* --------------------------------------------------------------------- */
    /* WhatsApp status                                                       */
    /* --------------------------------------------------------------------- */

    pub async fn get_whatsapp_status(
        &self,
        user_id: Uuid,
    ) -> Result<Option<WhatsAppStatus>, AppError> {
        let row = sqlx::query(
            "SELECT state, phone_number, last_error, last_error_code, sequence, updated_at \
             FROM whatsapp_status WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let state: String = row.try_get("state")?;
        let state = WhatsAppConnectionState::parse(&state)
            .ok_or_else(|| AppError::internal("invalid whatsapp state in database"))?;
        let phone_number: Option<String> = row.try_get("phone_number")?;
        let last_error: Option<String> = row.try_get("last_error")?;
        let last_error_code: Option<String> = row.try_get("last_error_code")?;
        let sequence: i64 = row.try_get("sequence")?;
        let updated_at: i64 = row.try_get("updated_at")?;
        let mut status = WhatsAppStatus::new(state, phone_number, last_error, from_ms(updated_at));
        status.last_error_code = last_error_code;
        status.sequence = u64::try_from(sequence).unwrap_or(0);
        Ok(Some(status))
    }

    pub async fn upsert_whatsapp_status(
        &self,
        user_id: Uuid,
        state: WhatsAppConnectionState,
        phone_number: Option<&str>,
        last_error: Option<&str>,
        updated_at: i64,
    ) -> Result<(), AppError> {
        self.upsert_whatsapp_status_details(
            user_id,
            state,
            phone_number,
            last_error,
            None,
            0,
            updated_at,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn upsert_whatsapp_status_details(
        &self,
        user_id: Uuid,
        state: WhatsAppConnectionState,
        phone_number: Option<&str>,
        last_error: Option<&str>,
        last_error_code: Option<&str>,
        sequence: i64,
        updated_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO whatsapp_status \
             (user_id, state, phone_number, last_error, last_error_code, sequence, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT(user_id) DO UPDATE SET \
               state = excluded.state, \
               phone_number = excluded.phone_number, \
               last_error = excluded.last_error, \
               last_error_code = excluded.last_error_code, \
               sequence = excluded.sequence, \
               updated_at = excluded.updated_at",
        )
        .bind(user_id.to_string())
        .bind(state.as_str())
        .bind(phone_number)
        .bind(last_error)
        .bind(last_error_code)
        .bind(sequence)
        .bind(updated_at)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* WhatsApp pairing recovery state                                       */
    /* --------------------------------------------------------------------- */

    pub async fn get_whatsapp_pairing(
        &self,
        user_id: Uuid,
    ) -> Result<Option<StoredWhatsAppPairing>, AppError> {
        let row = sqlx::query(
            "SELECT phase, active, code, phone_number, expires_at, retryable, error, \
                    error_code, device_name, linked_device_name, updated_at, boot_id \
             FROM whatsapp_pairing WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let phase: String = row.try_get("phase")?;
        let phase = WhatsAppPairingPhase::parse(&phase)
            .ok_or_else(|| AppError::internal("invalid whatsapp pairing phase in database"))?;
        let expires_at: Option<i64> = row.try_get("expires_at")?;
        let updated_at: i64 = row.try_get("updated_at")?;
        let active: i64 = row.try_get("active")?;
        let retryable: i64 = row.try_get("retryable")?;
        let pairing = WhatsAppPairing {
            phase,
            active: active != 0,
            code: row.try_get("code")?,
            phone_number: row.try_get("phone_number")?,
            expires_at: expires_at.map(from_ms),
            retryable: retryable != 0,
            error: row.try_get("error")?,
            error_code: row.try_get("error_code")?,
            device_name: row.try_get("device_name")?,
            linked_device_name: row.try_get("linked_device_name")?,
            updated_at: from_ms(updated_at),
        };
        let boot_id: String = row.try_get("boot_id")?;
        Ok(Some(StoredWhatsAppPairing { pairing, boot_id }))
    }

    pub async fn upsert_whatsapp_pairing(
        &self,
        user_id: Uuid,
        pairing: &WhatsAppPairing,
        boot_id: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO whatsapp_pairing \
             (user_id, phase, active, code, phone_number, expires_at, retryable, error, \
              error_code, device_name, linked_device_name, updated_at, boot_id) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
             ON CONFLICT(user_id) DO UPDATE SET \
               phase = excluded.phase, \
               active = excluded.active, \
               code = excluded.code, \
               phone_number = excluded.phone_number, \
               expires_at = excluded.expires_at, \
               retryable = excluded.retryable, \
               error = excluded.error, \
               error_code = excluded.error_code, \
               device_name = excluded.device_name, \
               linked_device_name = excluded.linked_device_name, \
               updated_at = excluded.updated_at, \
               boot_id = excluded.boot_id",
        )
        .bind(user_id.to_string())
        .bind(pairing.phase.as_str())
        .bind(i64::from(pairing.active))
        .bind(pairing.code.as_deref())
        .bind(pairing.phone_number.as_deref())
        .bind(pairing.expires_at.map(to_ms))
        .bind(i64::from(pairing.retryable))
        .bind(pairing.error.as_deref())
        .bind(pairing.error_code.as_deref())
        .bind(pairing.device_name.as_deref())
        .bind(pairing.linked_device_name.as_deref())
        .bind(to_ms(pairing.updated_at))
        .bind(boot_id)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /* --------------------------------------------------------------------- */
    /* Bridge accounts                                                       */
    /* --------------------------------------------------------------------- */

    pub async fn create_bridge_account(
        &self,
        user_id: Uuid,
        source: Source,
        display_name: &str,
        remote_account_id: Option<&str>,
        status: AccountStatus,
        capabilities: Capabilities,
        last_error: Option<&str>,
    ) -> Result<BridgeAccount, AppError> {
        let id = Uuid::new_v4();
        let now = now_ms();
        let capabilities_json = serde_json::to_string(&capabilities)
            .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))?;
        sqlx::query(
            "INSERT INTO bridge_accounts \
             (id, user_id, source, display_name, remote_account_id, status, capabilities, \
              last_error, created_at, updated_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(id.to_string())
        .bind(user_id.to_string())
        .bind(source.as_str())
        .bind(display_name)
        .bind(remote_account_id)
        .bind(status.as_str())
        .bind(&capabilities_json)
        .bind(last_error)
        .bind(now)
        .bind(now)
        .execute(&self.pool)
        .await?;

        Ok(BridgeAccount {
            id,
            source,
            display_name: display_name.to_owned(),
            remote_account_id: remote_account_id.map(str::to_owned),
            status,
            last_error: last_error.map(str::to_owned),
            last_error_code: None,
            credentials_version: 0,
            user_disconnected: false,
            capabilities,
            created_at: from_ms(now),
            updated_at: from_ms(now),
        })
    }

    /// Mirror the stored credentials generation on the account row so API
    /// clients and the bridge start flow agree on the same monotonic version.
    pub async fn set_bridge_account_credentials_version(
        &self,
        id: Uuid,
        version: u64,
    ) -> Result<(), AppError> {
        let result = sqlx::query("UPDATE bridge_accounts SET credentials_version = ? WHERE id = ?")
            .bind(i64::try_from(version).unwrap_or(i64::MAX))
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::account_not_found("account not found"));
        }
        Ok(())
    }

    pub async fn list_bridge_accounts(
        &self,
        user_id: Uuid,
    ) -> Result<Vec<BridgeAccount>, AppError> {
        let rows = sqlx::query(
            "SELECT id, source, display_name, remote_account_id, status, capabilities, \
             last_error, last_error_code, credentials_version, user_disconnected, \
             created_at, updated_at \
             FROM bridge_accounts WHERE user_id = ? ORDER BY created_at ASC, id ASC",
        )
        .bind(user_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(bridge_account_from_row).collect()
    }

    pub async fn get_bridge_account(
        &self,
        user_id: Uuid,
        id: Uuid,
    ) -> Result<Option<BridgeAccount>, AppError> {
        let row = sqlx::query(
            "SELECT id, source, display_name, remote_account_id, status, capabilities, \
             last_error, last_error_code, credentials_version, user_disconnected, \
             created_at, updated_at \
             FROM bridge_accounts WHERE user_id = ? AND id = ?",
        )
        .bind(user_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(bridge_account_from_row).transpose()
    }

    /// Raw stored capability JSON for an account, before default fields are
    /// filled. Startup reconciliation uses it to merge defaults into keys an
    /// older row never had without overwriting explicit values.
    pub async fn bridge_account_capabilities_raw(
        &self,
        user_id: Uuid,
        id: Uuid,
    ) -> Result<Option<serde_json::Value>, AppError> {
        let raw: Option<String> = sqlx::query_scalar(
            "SELECT capabilities FROM bridge_accounts WHERE user_id = ? AND id = ?",
        )
        .bind(user_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        raw.map(|value| {
            serde_json::from_str(&value)
                .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))
        })
        .transpose()
    }

    /// Look up an account and its owner for internal, account-scoped requests.
    pub async fn find_bridge_account(
        &self,
        id: Uuid,
    ) -> Result<Option<(Uuid, BridgeAccount)>, AppError> {
        let row = sqlx::query(
            "SELECT user_id, id, source, display_name, remote_account_id, status, capabilities, \
             last_error, last_error_code, credentials_version, user_disconnected, \
             created_at, updated_at \
             FROM bridge_accounts WHERE id = ?",
        )
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let user_id: String = row.try_get("user_id")?;
        let user_id = Uuid::parse_str(&user_id)
            .map_err(|error| AppError::internal(format_args!("invalid user id: {error}")))?;
        Ok(Some((user_id, bridge_account_from_row(&row)?)))
    }

    pub async fn update_bridge_account(
        &self,
        user_id: Uuid,
        id: Uuid,
        update: BridgeAccountUpdate,
    ) -> Result<BridgeAccount, AppError> {
        let existing = self
            .get_bridge_account(user_id, id)
            .await?
            .ok_or_else(|| AppError::account_not_found("account not found"))?;

        let display_name = update.display_name.unwrap_or(existing.display_name);
        let remote_account_id = update
            .remote_account_id
            .unwrap_or(existing.remote_account_id);
        let status = update.status.unwrap_or(existing.status);
        let last_error = update.last_error.unwrap_or(existing.last_error);
        let last_error_code = update.last_error_code.unwrap_or(existing.last_error_code);
        let user_disconnected = update
            .user_disconnected
            .unwrap_or(existing.user_disconnected);
        let capabilities = update.capabilities.unwrap_or(existing.capabilities);
        let capabilities_json = serde_json::to_string(&capabilities)
            .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))?;
        let now = now_ms();

        let result = sqlx::query(
            "UPDATE bridge_accounts SET display_name = ?, remote_account_id = ?, status = ?, \
             capabilities = ?, last_error = ?, last_error_code = ?, user_disconnected = ?, \
             updated_at = ? WHERE user_id = ? AND id = ?",
        )
        .bind(&display_name)
        .bind(remote_account_id.as_deref())
        .bind(status.as_str())
        .bind(&capabilities_json)
        .bind(last_error.as_deref())
        .bind(last_error_code.as_deref())
        .bind(i64::from(user_disconnected))
        .bind(now)
        .bind(user_id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::account_not_found("account not found"));
        }

        Ok(BridgeAccount {
            id,
            source: existing.source,
            display_name,
            remote_account_id,
            status,
            last_error,
            last_error_code,
            credentials_version: existing.credentials_version,
            user_disconnected,
            capabilities,
            created_at: existing.created_at,
            updated_at: from_ms(now),
        })
    }

    pub async fn delete_bridge_account(
        &self,
        user_id: Uuid,
        id: Uuid,
    ) -> Result<BridgeAccount, AppError> {
        let existing = self
            .get_bridge_account(user_id, id)
            .await?
            .ok_or_else(|| AppError::account_not_found("account not found"))?;
        sqlx::query("DELETE FROM bridge_accounts WHERE user_id = ? AND id = ?")
            .bind(user_id.to_string())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(existing)
    }

    pub async fn count_bridge_accounts_by_source(
        &self,
        user_id: Uuid,
        source: Source,
    ) -> Result<u32, AppError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM bridge_accounts WHERE user_id = ? AND source = ?",
        )
        .bind(user_id.to_string())
        .bind(source.as_str())
        .fetch_one(&self.pool)
        .await?;
        u32::try_from(count).map_err(|_| AppError::internal("account count overflows u32"))
    }

    /* --------------------------------------------------------------------- */
    /* Scheduled messages and reminders                                      */
    /* --------------------------------------------------------------------- */

    /// Insert a scheduled message, returning the existing row when the
    /// idempotency key has already been used by this user.
    pub async fn create_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        new: NewScheduled,
    ) -> Result<ScheduledMessage, AppError> {
        if let Some(idempotency_key) = new.idempotency_key.as_deref() {
            if let Some(existing) = self
                .find_scheduled_by_idempotency(user, key, idempotency_key)
                .await?
            {
                return Ok(existing);
            }
        }

        let (text_enc, text_is_enc) =
            encrypt_scheduled_field(user, key, "scheduled.text", new.id, new.text.as_deref())?;
        let media_ids_json = serde_json::to_string(&new.media_ids)
            .map_err(|error| AppError::internal(format_args!("invalid media ids: {error}")))?;
        let now = now_ms();
        let result = sqlx::query(
            "INSERT INTO scheduled_messages \
             (id, user_id, chat_id, text_enc, text_is_enc, media_ids_json, reply_to, \
              private_reply_message_id, thread_id, send_at, status, attempts, claimed_at, \
              idempotency_key, message_id, last_error, created_at, sent_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, NULL, ?, NULL, NULL, ?, NULL)",
        )
        .bind(new.id.to_string())
        .bind(user.id.to_string())
        .bind(new.chat_id.to_string())
        .bind(text_enc)
        .bind(text_is_enc)
        .bind(media_ids_json)
        .bind(new.reply_to.map(|id| id.to_string()))
        .bind(new.private_reply_message_id.map(|id| id.to_string()))
        .bind(new.thread_id.as_deref())
        .bind(to_ms(new.send_at))
        .bind(new.idempotency_key.as_deref())
        .bind(now)
        .execute(&self.pool)
        .await;

        if let Err(error) = result {
            if let Some(idempotency_key) = new.idempotency_key.as_deref() {
                if let Some(existing) = self
                    .find_scheduled_by_idempotency(user, key, idempotency_key)
                    .await?
                {
                    return Ok(existing);
                }
            }
            if is_unique_violation(&error) {
                return Err(AppError::conflict("scheduled message already exists"));
            }
            return Err(error.into());
        }

        self.get_scheduled(user, key, user.id, new.id)
            .await?
            .ok_or_else(|| AppError::internal("scheduled message disappeared after insert"))
    }

    async fn find_scheduled_by_idempotency(
        &self,
        user: &User,
        key: Option<&UserKey>,
        idempotency_key: &str,
    ) -> Result<Option<ScheduledMessage>, AppError> {
        let row = sqlx::query(
            "SELECT id, chat_id, text_enc, text_is_enc, media_ids_json, reply_to, \
                    private_reply_message_id, thread_id, send_at, status, attempts, \
                    idempotency_key, message_id, last_error, created_at, sent_at \
             FROM scheduled_messages WHERE user_id = ? AND idempotency_key = ?",
        )
        .bind(user.id.to_string())
        .bind(idempotency_key)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref()
            .map(|row| scheduled_from_row(row, user, key))
            .transpose()
    }

    pub async fn list_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        status: Option<ScheduledStatus>,
    ) -> Result<Vec<ScheduledMessage>, AppError> {
        let mut sql = "SELECT id, chat_id, text_enc, text_is_enc, media_ids_json, reply_to, \
                       private_reply_message_id, thread_id, send_at, status, attempts, \
                       idempotency_key, message_id, last_error, created_at, sent_at \
                       FROM scheduled_messages WHERE user_id = ?"
            .to_owned();
        if status.is_some() {
            sql.push_str(" AND status = ?");
        }
        sql.push_str(" ORDER BY send_at ASC, created_at ASC");
        let mut query = sqlx::query(&sql).bind(user.id.to_string());
        if let Some(status) = status {
            query = query.bind(status.as_str());
        }
        let rows = query.fetch_all(&self.pool).await?;
        rows.iter()
            .map(|row| scheduled_from_row(row, user, key))
            .collect()
    }

    pub async fn get_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        user_id: Uuid,
        id: Uuid,
    ) -> Result<Option<ScheduledMessage>, AppError> {
        if user.id != user_id {
            return Ok(None);
        }
        let row = sqlx::query(
            "SELECT id, chat_id, text_enc, text_is_enc, media_ids_json, reply_to, \
                    private_reply_message_id, thread_id, send_at, status, attempts, \
                    idempotency_key, message_id, last_error, created_at, sent_at \
             FROM scheduled_messages WHERE user_id = ? AND id = ?",
        )
        .bind(user_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref()
            .map(|row| scheduled_from_row(row, user, key))
            .transpose()
    }

    /// Atomically claim every due queue row. Only one worker can win a row:
    /// the `status` guard is applied inside the same UPDATE that sets `sending`.
    pub async fn claim_due_scheduled(
        &self,
        now: i64,
        limit: u32,
    ) -> Result<Vec<ScheduledClaim>, AppError> {
        let rows = sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'sending', claimed_at = ?, attempts = attempts + 1 \
             WHERE id IN ( \
               SELECT id FROM scheduled_messages \
               WHERE status IN ('pending', 'blocked_locked') \
                 AND send_at <= ? AND COALESCE(claimed_at, 0) <= ? \
               ORDER BY send_at ASC LIMIT ? \
             ) \
             RETURNING id, user_id, chat_id, text_enc, text_is_enc, media_ids_json, reply_to, \
                       private_reply_message_id, thread_id, send_at, attempts",
        )
        .bind(now)
        .bind(now)
        .bind(now)
        .bind(i64::from(limit.clamp(1, 100)))
        .fetch_all(&self.pool)
        .await?;

        rows.iter().map(scheduled_claim_from_row).collect()
    }

    /// Reset rows left in `sending` by a crash. A live worker keeps
    /// `claimed_at` fresh, so only stale claims are recovered.
    pub async fn recover_stale_sending(&self, cutoff: i64) -> Result<u64, AppError> {
        let result = sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'pending', claimed_at = NULL, last_error = 'recovered_after_restart' \
             WHERE status = 'sending' AND (claimed_at IS NULL OR claimed_at < ?)",
        )
        .bind(cutoff)
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected())
    }

    /// Return a claimed row to the queue after a transient failure. After
    /// `max_attempts` the row is marked failed so a permanent error cannot
    /// spin forever. Returns the status it ended in.
    pub async fn requeue_scheduled(
        &self,
        id: Uuid,
        code: &str,
        max_attempts: i64,
    ) -> Result<String, AppError> {
        let row = sqlx::query(
            "UPDATE scheduled_messages \
             SET status = CASE WHEN attempts >= ? THEN 'failed' ELSE 'pending' END, \
                 claimed_at = NULL, last_error = ? \
             WHERE id = ? AND status = 'sending' \
             RETURNING status",
        )
        .bind(max_attempts)
        .bind(code)
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        Ok(row
            .as_ref()
            .map(|row| row.try_get::<String, _>("status"))
            .transpose()?
            .unwrap_or_default())
    }

    pub async fn mark_scheduled_sending(&self, id: Uuid, at: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scheduled_messages SET status = 'sending', claimed_at = ? \
             WHERE id = ? AND status IN ('pending', 'blocked_locked')",
        )
        .bind(at)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn mark_scheduled_blocked(&self, id: Uuid, retry_at: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'blocked_locked', claimed_at = ?, last_error = 'vault_locked' \
             WHERE id = ? AND status = 'sending'",
        )
        .bind(retry_at)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn mark_scheduled_sent(&self, id: Uuid, message_id: Uuid) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'sent', message_id = ?, sent_at = ?, claimed_at = NULL, last_error = NULL \
             WHERE id = ? AND status = 'sending'",
        )
        .bind(message_id.to_string())
        .bind(now_ms())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn mark_scheduled_failed(&self, id: Uuid, code: &str) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'failed', last_error = ?, claimed_at = NULL \
             WHERE id = ? AND status = 'sending'",
        )
        .bind(code)
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Park a row that failed outside `sending` (for example a vanished chat).
    pub async fn fail_scheduled_any(
        &self,
        user_id: Uuid,
        id: Uuid,
        code: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'failed', last_error = ?, claimed_at = NULL \
             WHERE user_id = ? AND id = ? AND status IN ('pending', 'blocked_locked', 'sending')",
        )
        .bind(code)
        .bind(user_id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn cancel_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        id: Uuid,
    ) -> Result<ScheduledMessage, AppError> {
        let existing = self
            .get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::not_found("scheduled message not found"))?;
        if !matches!(
            existing.status,
            ScheduledStatus::Pending | ScheduledStatus::BlockedLocked
        ) {
            return Err(AppError::conflict("only pending messages can be canceled"));
        }
        let result = sqlx::query(
            "UPDATE scheduled_messages SET status = 'canceled', claimed_at = NULL \
             WHERE user_id = ? AND id = ? AND status IN ('pending', 'blocked_locked')",
        )
        .bind(user.id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::conflict("the message is already being sent"));
        }
        self.get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::internal("scheduled message disappeared after cancel"))
    }

    pub async fn reschedule_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        id: Uuid,
        send_at: chrono::DateTime<chrono::Utc>,
    ) -> Result<ScheduledMessage, AppError> {
        let existing = self
            .get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::not_found("scheduled message not found"))?;
        if !matches!(
            existing.status,
            ScheduledStatus::Pending | ScheduledStatus::BlockedLocked
        ) {
            return Err(AppError::conflict(
                "only pending messages can be rescheduled",
            ));
        }
        let result = sqlx::query(
            "UPDATE scheduled_messages \
             SET send_at = ?, status = 'pending', claimed_at = NULL, last_error = NULL \
             WHERE user_id = ? AND id = ? AND status IN ('pending', 'blocked_locked')",
        )
        .bind(to_ms(send_at))
        .bind(user.id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        if result.rows_affected() == 0 {
            return Err(AppError::conflict("the message is already being sent"));
        }
        self.get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::internal("scheduled message disappeared after reschedule"))
    }

    pub async fn retry_scheduled(
        &self,
        user: &User,
        key: Option<&UserKey>,
        id: Uuid,
        now: i64,
    ) -> Result<ScheduledMessage, AppError> {
        let existing = self
            .get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::not_found("scheduled message not found"))?;
        if existing.status != ScheduledStatus::Failed {
            return Err(AppError::conflict("only failed messages can be retried"));
        }
        sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'pending', send_at = ?, claimed_at = NULL, last_error = NULL \
             WHERE user_id = ? AND id = ? AND status = 'failed'",
        )
        .bind(now)
        .bind(user.id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        self.get_scheduled(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::internal("scheduled message disappeared after retry"))
    }

    /// Users that have rows parked by a locked vault. The scheduler checks each
    /// one against the unlock registry before claiming, so an unlock is picked
    /// up even if the unlock listener has not run yet.
    pub async fn blocked_scheduled_users(&self) -> Result<Vec<Uuid>, AppError> {
        let rows: Vec<String> = sqlx::query_scalar(
            "SELECT DISTINCT user_id FROM scheduled_messages WHERE status = 'blocked_locked'",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.iter()
            .map(|value| parse_uuid_column(value, "scheduled user id"))
            .collect()
    }

    /// Wake rows parked while the vault was locked. Called on unlock so they do
    /// not wait for the next scheduler tick (which may be a minute later).
    pub async fn requeue_blocked_scheduled(&self, user_id: Uuid) -> Result<u64, AppError> {
        let result = sqlx::query(
            "UPDATE scheduled_messages \
             SET status = 'pending', claimed_at = NULL, last_error = NULL \
             WHERE user_id = ? AND status = 'blocked_locked'",
        )
        .bind(user_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(result.rows_affected())
    }

    /// Decrypt a claimed row's text with the non-refreshing scheduler key.
    pub fn decrypt_claim_text(
        user: &User,
        key: Option<&UserKey>,
        claim: &ScheduledClaim,
    ) -> Result<Option<String>, AppError> {
        decrypt_scheduled_field(
            user,
            key,
            "scheduled.text",
            claim.id,
            claim.text_enc.as_deref(),
            claim.text_is_enc,
        )
    }

    pub async fn create_reminder(
        &self,
        user: &User,
        key: Option<&UserKey>,
        new: NewReminder,
    ) -> Result<Reminder, AppError> {
        let (note_enc, note_is_enc) =
            encrypt_scheduled_field(user, key, "reminder.note", new.id, new.note.as_deref())?;
        sqlx::query(
            "INSERT INTO reminders \
             (id, user_id, message_id, chat_id, note_enc, note_is_enc, due_at, done_at, fired_at, \
              created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)",
        )
        .bind(new.id.to_string())
        .bind(user.id.to_string())
        .bind(new.message_id.to_string())
        .bind(new.chat_id.to_string())
        .bind(note_enc)
        .bind(note_is_enc)
        .bind(to_ms(new.due_at))
        .bind(now_ms())
        .execute(&self.pool)
        .await?;
        self.get_reminder(user, key, user.id, new.id)
            .await?
            .ok_or_else(|| AppError::internal("reminder disappeared after insert"))
    }

    pub async fn get_reminder(
        &self,
        user: &User,
        key: Option<&UserKey>,
        user_id: Uuid,
        id: Uuid,
    ) -> Result<Option<Reminder>, AppError> {
        if user.id != user_id {
            return Ok(None);
        }
        let row = sqlx::query(
            "SELECT id, message_id, chat_id, note_enc, note_is_enc, due_at, done_at, fired_at, \
                    created_at \
             FROM reminders WHERE user_id = ? AND id = ?",
        )
        .bind(user_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref()
            .map(|row| reminder_from_row(row, user, key))
            .transpose()
    }

    pub async fn list_reminders(
        &self,
        user: &User,
        key: Option<&UserKey>,
        include_done: bool,
    ) -> Result<Vec<Reminder>, AppError> {
        let mut sql = "SELECT id, message_id, chat_id, note_enc, note_is_enc, due_at, done_at, \
                       fired_at, created_at FROM reminders WHERE user_id = ?"
            .to_owned();
        if !include_done {
            sql.push_str(" AND done_at IS NULL");
        }
        sql.push_str(" ORDER BY done_at IS NOT NULL, due_at ASC");
        let rows = sqlx::query(&sql)
            .bind(user.id.to_string())
            .fetch_all(&self.pool)
            .await?;
        rows.iter()
            .map(|row| reminder_from_row(row, user, key))
            .collect()
    }

    #[allow(clippy::option_option)]
    pub async fn update_reminder(
        &self,
        user: &User,
        key: Option<&UserKey>,
        id: Uuid,
        due_at: Option<chrono::DateTime<chrono::Utc>>,
        note: Option<Option<String>>,
        done: Option<bool>,
    ) -> Result<Reminder, AppError> {
        let existing = self
            .get_reminder(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::not_found("reminder not found"))?;
        let due_ms = due_at.map_or_else(|| to_ms(existing.due_at), to_ms);
        let done_ms = match done {
            Some(true) => Some(now_ms()),
            Some(false) => None,
            None => existing.done_at.map(to_ms),
        };
        let (note_enc, note_is_enc) = match note {
            Some(note) => encrypt_scheduled_field(user, key, "reminder.note", id, note.as_deref())?,
            None => {
                let row = sqlx::query(
                    "SELECT note_enc, note_is_enc FROM reminders WHERE user_id = ? AND id = ?",
                )
                .bind(user.id.to_string())
                .bind(id.to_string())
                .fetch_one(&self.pool)
                .await?;
                (row.try_get("note_enc")?, row.try_get("note_is_enc")?)
            }
        };
        // Reopening or moving the due time must re-arm a reminder that already
        // fired, otherwise it can never notify again.
        sqlx::query(
            "UPDATE reminders SET note_enc = ?, note_is_enc = ?, due_at = ?, done_at = ?, \
             fired_at = CASE WHEN ? IS NULL THEN NULL ELSE fired_at END \
             WHERE user_id = ? AND id = ?",
        )
        .bind(note_enc)
        .bind(note_is_enc)
        .bind(due_ms)
        .bind(done_ms)
        .bind(done_ms)
        .bind(user.id.to_string())
        .bind(id.to_string())
        .execute(&self.pool)
        .await?;
        self.get_reminder(user, key, user.id, id)
            .await?
            .ok_or_else(|| AppError::internal("reminder disappeared after update"))
    }

    /// Drop queued sends and reminders for chats that are being deleted.
    pub async fn delete_queue_for_chats(
        &self,
        user_id: Uuid,
        chat_ids: &[Uuid],
    ) -> Result<u64, AppError> {
        let mut removed = 0;
        for chunk in chat_ids.chunks(100) {
            let placeholders = vec!["?"; chunk.len()].join(",");
            let sql = format!(
                "DELETE FROM scheduled_messages WHERE user_id = ? AND chat_id IN ({placeholders})"
            );
            let mut query = sqlx::query(&sql).bind(user_id.to_string());
            for chat_id in chunk {
                query = query.bind(chat_id.to_string());
            }
            removed += query.execute(&self.pool).await?.rows_affected();

            let sql =
                format!("DELETE FROM reminders WHERE user_id = ? AND chat_id IN ({placeholders})");
            let mut query = sqlx::query(&sql).bind(user_id.to_string());
            for chat_id in chunk {
                query = query.bind(chat_id.to_string());
            }
            removed += query.execute(&self.pool).await?.rows_affected();
        }
        Ok(removed)
    }

    pub async fn delete_reminder(&self, user_id: Uuid, id: Uuid) -> Result<bool, AppError> {
        let result = sqlx::query("DELETE FROM reminders WHERE user_id = ? AND id = ?")
            .bind(user_id.to_string())
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(result.rows_affected() > 0)
    }

    pub async fn claim_due_reminders(
        &self,
        now: i64,
        limit: u32,
    ) -> Result<Vec<DueReminder>, AppError> {
        let rows = sqlx::query(
            "UPDATE reminders SET fired_at = ? \
             WHERE id IN ( \
               SELECT id FROM reminders \
               WHERE fired_at IS NULL AND done_at IS NULL AND due_at <= ? \
               ORDER BY due_at ASC LIMIT ? \
             ) \
             RETURNING id, user_id, message_id, chat_id, due_at",
        )
        .bind(now)
        .bind(now)
        .bind(i64::from(limit.clamp(1, 100)))
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(due_reminder_from_row).collect()
    }

    /// Test hook: make a row due immediately without touching its status.
    pub async fn force_scheduled_due(&self, id: Uuid, at: i64) -> Result<(), AppError> {
        sqlx::query("UPDATE scheduled_messages SET send_at = ? WHERE id = ?")
            .bind(at)
            .bind(id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Raw ciphertext for the at-rest test. Never used by a route.
    pub async fn scheduled_text_ciphertext(
        &self,
        id: Uuid,
    ) -> Result<Option<(Option<String>, i64)>, AppError> {
        let row = sqlx::query("SELECT text_enc, text_is_enc FROM scheduled_messages WHERE id = ?")
            .bind(id.to_string())
            .fetch_optional(&self.pool)
            .await?;
        row.as_ref()
            .map(|row| Ok((row.try_get("text_enc")?, row.try_get("text_is_enc")?)))
            .transpose()
    }

    /// Process-wide row counts, used by the queue tests.
    pub async fn scheduled_status_count(
        &self,
        user_id: Uuid,
        status: ScheduledStatus,
    ) -> Result<u32, AppError> {
        let count: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM scheduled_messages WHERE user_id = ? AND status = ?",
        )
        .bind(user_id.to_string())
        .bind(status.as_str())
        .fetch_one(&self.pool)
        .await?;
        u32::try_from(count).map_err(|_| AppError::internal("scheduled count overflows u32"))
    }

    /* --------------------------------------------------------------------- */
    /* Google Drive vault backups                                            */
    /* --------------------------------------------------------------------- */

    /// Store a new or renewed Drive link. The user's media choice is kept; a
    /// first link starts with media on. Because the link may now point to a
    /// different Google account, the next worker pass compares the known
    /// copies with what is really there before it uploads anything.
    pub async fn upsert_drive_account(
        &self,
        user_id: Uuid,
        google_email: Option<&str>,
        refresh_token_enc: &[u8],
        folder_id: Option<&str>,
        now: i64,
    ) -> Result<(), AppError> {
        let user = user_id.to_string();
        let mut tx = self.pool.begin().await?;
        let previous_email: Option<Option<String>> =
            sqlx::query_scalar("SELECT google_email FROM drive_accounts WHERE user_id = ?")
                .bind(&user)
                .fetch_optional(&mut *tx)
                .await?;
        let same_google_account =
            google_email.is_some() && previous_email.flatten().as_deref() == google_email;
        sqlx::query(
            "INSERT INTO drive_accounts \
                (user_id, google_email, refresh_token_enc, folder_id, connected_at, dirty_since) \
             VALUES (?, ?, ?, ?, ?, ?) \
             ON CONFLICT(user_id) DO UPDATE SET \
                google_email = excluded.google_email, \
                refresh_token_enc = excluded.refresh_token_enc, \
                folder_id = COALESCE(excluded.folder_id, drive_accounts.folder_id), \
                connected_at = excluded.connected_at, \
                last_error_code = NULL, \
                dirty_since = COALESCE(drive_accounts.dirty_since, excluded.dirty_since)",
        )
        .bind(&user)
        .bind(google_email)
        .bind(refresh_token_enc)
        .bind(folder_id)
        .bind(now)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        // "Delete everything" ended with the link it was meant for.
        sqlx::query(crate::backup::media_store::FORGET_REMOVAL)
            .bind(&user)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT INTO drive_media_settings (user_id) VALUES (?) \
             ON CONFLICT(user_id) DO UPDATE SET \
                disconnecting = 0, scan_needed = 1, media_folder_id = NULL, \
                hold_reason = NULL, hold_until = NULL, hold_attempts = 0",
        )
        .bind(&user)
        .execute(&mut *tx)
        .await?;
        if !same_google_account {
            sqlx::query(crate::backup::media_store::RESET_UNFINISHED)
                .bind(now)
                .bind(&user)
                .execute(&mut *tx)
                .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    pub async fn get_drive_account(
        &self,
        user_id: Uuid,
    ) -> Result<Option<DriveAccountRow>, AppError> {
        let row = sqlx::query(
            "SELECT user_id, google_email, refresh_token_enc, folder_id, connected_at, \
                last_backup_at, last_attempt_at, last_error_code, dirty_since, \
                auto_enabled, retention_keep \
             FROM drive_accounts WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(drive_account_from_row).transpose()
    }

    pub async fn list_drive_accounts(&self) -> Result<Vec<DriveAccountRow>, AppError> {
        let rows = sqlx::query(
            "SELECT user_id, google_email, refresh_token_enc, folder_id, connected_at, \
                last_backup_at, last_attempt_at, last_error_code, dirty_since, \
                auto_enabled, retention_keep \
             FROM drive_accounts ORDER BY connected_at ASC",
        )
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(drive_account_from_row).collect()
    }

    pub async fn update_drive_folder(
        &self,
        user_id: Uuid,
        folder_id: Option<&str>,
    ) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_accounts SET folder_id = ? WHERE user_id = ?")
            .bind(folder_id)
            .bind(user_id.to_string())
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn mark_drive_dirty(&self, user_id: Uuid, now: i64) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_accounts SET dirty_since = COALESCE(dirty_since, ?) WHERE user_id = ?",
        )
        .bind(now)
        .bind(user_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn record_drive_attempt_error(
        &self,
        user_id: Uuid,
        now: i64,
        error_code: &str,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_accounts SET last_attempt_at = ?, last_error_code = ? WHERE user_id = ?",
        )
        .bind(now)
        .bind(error_code)
        .bind(user_id.to_string())
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The refresh token failed permanently (`invalid_grant`). Keep the row
    /// settings/dirty marker but empty the token so the UI asks to reconnect.
    ///
    /// `rejected_token_enc` is the stored value Google refused. A user who
    /// reconnected in the meantime has a different one, which is left alone.
    pub async fn clear_drive_token_invalid(
        &self,
        user_id: Uuid,
        rejected_token_enc: &[u8],
        now: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "UPDATE drive_accounts SET refresh_token_enc = X'', last_attempt_at = ?, \
                last_error_code = 'reconnect_required' \
             WHERE user_id = ? AND refresh_token_enc = ?",
        )
        .bind(now)
        .bind(user_id.to_string())
        .bind(rejected_token_enc)
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    pub async fn record_drive_backup_success(
        &self,
        user_id: Uuid,
        drive_file_id: &str,
        name: &str,
        size: i64,
        sha256: &str,
        messages: Option<i64>,
        now: i64,
    ) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE drive_accounts SET last_backup_at = ?, last_attempt_at = ?, \
                last_error_code = NULL, dirty_since = NULL WHERE user_id = ?",
        )
        .bind(now)
        .bind(now)
        .bind(user_id.to_string())
        .execute(&mut *tx)
        .await?;
        sqlx::query(
            "INSERT INTO drive_backups \
                (id, user_id, drive_file_id, name, size, sha256, messages, created_at) \
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(Uuid::new_v4().to_string())
        .bind(user_id.to_string())
        .bind(drive_file_id)
        .bind(name)
        .bind(size)
        .bind(sha256)
        .bind(messages)
        .bind(now)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    pub async fn delete_drive_backup_record(
        &self,
        user_id: Uuid,
        drive_file_id: &str,
    ) -> Result<(), AppError> {
        sqlx::query("DELETE FROM drive_backups WHERE user_id = ? AND drive_file_id = ?")
            .bind(user_id.to_string())
            .bind(drive_file_id)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    pub async fn list_drive_backup_records(
        &self,
        user_id: Uuid,
    ) -> Result<Vec<DriveBackupRow>, AppError> {
        let rows = sqlx::query(
            "SELECT id, user_id, drive_file_id, name, size, sha256, messages, created_at \
             FROM drive_backups WHERE user_id = ? ORDER BY created_at DESC, rowid DESC",
        )
        .bind(user_id.to_string())
        .fetch_all(&self.pool)
        .await?;
        rows.iter().map(drive_backup_from_row).collect()
    }

    pub async fn drive_backup_summary(
        &self,
        user_id: Uuid,
    ) -> Result<(u32, Option<i64>), AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM drive_backups WHERE user_id = ?")
            .bind(user_id.to_string())
            .fetch_one(&self.pool)
            .await?;
        let last_size: Option<i64> = sqlx::query_scalar(
            "SELECT size FROM drive_backups WHERE user_id = ? \
             ORDER BY created_at DESC, rowid DESC LIMIT 1",
        )
        .bind(user_id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        let count =
            u32::try_from(count).map_err(|_| AppError::internal("backup count overflow"))?;
        Ok((count, last_size))
    }

    pub async fn set_drive_settings(
        &self,
        user_id: Uuid,
        auto_enabled: Option<bool>,
        media_enabled: Option<bool>,
        retention_keep: Option<i64>,
    ) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query(
            "UPDATE drive_accounts SET \
                auto_enabled = COALESCE(?, auto_enabled), \
                retention_keep = COALESCE(?, retention_keep) \
             WHERE user_id = ?",
        )
        .bind(auto_enabled.map(i64::from))
        .bind(retention_keep)
        .bind(user_id.to_string())
        .execute(&mut *tx)
        .await?;
        if let Some(enabled) = media_enabled {
            sqlx::query(
                "INSERT INTO drive_media_settings (user_id, media_enabled) VALUES (?, ?) \
                 ON CONFLICT(user_id) DO UPDATE SET media_enabled = excluded.media_enabled",
            )
            .bind(user_id.to_string())
            .bind(i64::from(enabled))
            .execute(&mut *tx)
            .await?;
        }
        tx.commit().await?;
        Ok(())
    }

    /// Forget the Drive link and leave the copies on Drive. What is known about
    /// uploaded media stays, so a later link can recognise the copies instead
    /// of uploading them again; the media choice and dismissed prompt stay too.
    /// Does nothing and returns `false` while files are only on Drive, unless
    /// `discard_offloaded`: then the record of them stays for a later link.
    pub async fn delete_drive_account(
        &self,
        user_id: Uuid,
        discard_offloaded: bool,
    ) -> Result<bool, AppError> {
        let mut tx = self.pool.begin().await?;
        // The write comes first: from here on nobody else can add such files.
        // Removing old files has to be chosen again for the next link.
        sqlx::query(
            "UPDATE drive_media_settings SET keep_old_on_drive = 0, offload_stopped = NULL, \
                fetch_back = NULL, fetch_reason = NULL, fetch_retry_at = NULL WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .execute(&mut *tx)
        .await?;
        if !discard_offloaded {
            let files: i64 =
                sqlx::query_scalar("SELECT COUNT(*) FROM drive_offloaded WHERE user_id = ?")
                    .bind(user_id.to_string())
                    .fetch_one(&mut *tx)
                    .await?;
            if files > 0 {
                tx.rollback().await?;
                return Ok(false);
            }
        }
        sqlx::query(
            "UPDATE drive_media_settings SET \
                paused = 0, disconnecting = 0, media_folder_id = NULL, scan_needed = 1, \
                hold_reason = NULL, hold_until = NULL, hold_attempts = 0, \
                mass_delete_since = NULL WHERE user_id = ?",
        )
        .bind(user_id.to_string())
        .execute(&mut *tx)
        .await?;
        sqlx::query(crate::backup::media_store::RESET_UNFINISHED)
            .bind(now_ms())
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        // Disconnecting without deleting takes back an unfinished "delete
        // everything". Copies of files deleted here still have to go.
        sqlx::query(crate::backup::media_store::FORGET_REMOVAL)
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM drive_backups WHERE user_id = ?")
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM drive_accounts WHERE user_id = ?")
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("DELETE FROM drive_oauth_states WHERE user_id = ?")
            .bind(user_id.to_string())
            .execute(&mut *tx)
            .await?;
        tx.commit().await?;
        Ok(true)
    }

    pub async fn create_drive_oauth_state(
        &self,
        state_hash: &[u8],
        user_id: Uuid,
        return_to: &str,
        expires_at: i64,
        now: i64,
    ) -> Result<(), AppError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query("DELETE FROM drive_oauth_states WHERE expires_at <= ?")
            .bind(now)
            .execute(&mut *tx)
            .await?;
        sqlx::query(
            "INSERT OR REPLACE INTO drive_oauth_states \
                (state_hash, user_id, return_to, expires_at) VALUES (?, ?, ?, ?)",
        )
        .bind(state_hash)
        .bind(user_id.to_string())
        .bind(return_to)
        .bind(expires_at)
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// The user links whatever Google account they choose, see
    /// `backup/offload.rs`.
    pub async fn allow_other_drive_account(&self, state_hash: &[u8]) -> Result<(), AppError> {
        sqlx::query("UPDATE drive_oauth_states SET allow_other_account = 1 WHERE state_hash = ?")
            .bind(state_hash)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Atomically consume a one-time OAuth state. Expired or unknown states
    /// return `None`; a replay of the same state also returns `None`.
    pub async fn consume_drive_oauth_state(
        &self,
        state_hash: &[u8],
        now: i64,
    ) -> Result<Option<DriveOAuthStateRow>, AppError> {
        let row = sqlx::query(
            "DELETE FROM drive_oauth_states WHERE state_hash = ? \
             RETURNING user_id, return_to, allow_other_account, expires_at",
        )
        .bind(state_hash)
        .fetch_optional(&self.pool)
        .await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let user_id: String = row.try_get("user_id")?;
        let return_to: String = row.try_get("return_to")?;
        let expires_at: i64 = row.try_get("expires_at")?;
        if expires_at <= now {
            return Ok(None);
        }
        let user_id = Uuid::parse_str(&user_id)
            .map_err(|_| AppError::internal("invalid user id in oauth state"))?;
        Ok(Some(DriveOAuthStateRow {
            user_id,
            return_to,
            allow_other_account: row.try_get::<i64, _>("allow_other_account")? != 0,
        }))
    }
}

/* ------------------------------------------------------------------------- */
/* Google Drive backup rows                                                  */
/* ------------------------------------------------------------------------- */

/// Stored Drive backup link/settings row. `refresh_token_enc` is empty after
/// `invalid_grant` forced a reconnect.
#[derive(Debug, Clone)]
pub struct DriveAccountRow {
    pub user_id: Uuid,
    pub google_email: Option<String>,
    pub refresh_token_enc: Vec<u8>,
    pub folder_id: Option<String>,
    pub connected_at: i64,
    pub last_backup_at: Option<i64>,
    pub last_attempt_at: Option<i64>,
    pub last_error_code: Option<String>,
    pub dirty_since: Option<i64>,
    pub auto_enabled: bool,
    pub retention_keep: i64,
}

impl DriveAccountRow {
    #[must_use]
    pub fn token_present(&self) -> bool {
        !self.refresh_token_enc.is_empty()
    }
}

#[derive(Debug, Clone)]
pub struct DriveBackupRow {
    pub id: Uuid,
    pub user_id: Uuid,
    pub drive_file_id: String,
    pub name: String,
    pub size: i64,
    pub sha256: String,
    /// Messages in the archive; unknown for archives of older servers.
    pub messages: Option<i64>,
    pub created_at: i64,
}

#[derive(Debug, Clone)]
pub struct DriveOAuthStateRow {
    pub user_id: Uuid,
    pub return_to: String,
    pub allow_other_account: bool,
}

fn drive_account_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<DriveAccountRow, AppError> {
    let user_id: String = row.try_get("user_id")?;
    let user_id = Uuid::parse_str(&user_id)
        .map_err(|_| AppError::internal("invalid user id in drive_accounts"))?;
    Ok(DriveAccountRow {
        user_id,
        google_email: row.try_get("google_email")?,
        refresh_token_enc: row.try_get("refresh_token_enc")?,
        folder_id: row.try_get("folder_id")?,
        connected_at: row.try_get("connected_at")?,
        last_backup_at: row.try_get("last_backup_at")?,
        last_attempt_at: row.try_get("last_attempt_at")?,
        last_error_code: row.try_get("last_error_code")?,
        dirty_since: row.try_get("dirty_since")?,
        auto_enabled: row.try_get::<i64, _>("auto_enabled")? != 0,
        retention_keep: row.try_get("retention_keep")?,
    })
}

fn drive_backup_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<DriveBackupRow, AppError> {
    let id: String = row.try_get("id")?;
    let id = Uuid::parse_str(&id).map_err(|_| AppError::internal("invalid backup id"))?;
    let user_id: String = row.try_get("user_id")?;
    let user_id = Uuid::parse_str(&user_id)
        .map_err(|_| AppError::internal("invalid user id in drive_backups"))?;
    Ok(DriveBackupRow {
        id,
        user_id,
        drive_file_id: row.try_get("drive_file_id")?,
        name: row.try_get("name")?,
        size: row.try_get("size")?,
        sha256: row.try_get("sha256")?,
        messages: row.try_get("messages")?,
        created_at: row.try_get("created_at")?,
    })
}

/* ------------------------------------------------------------------------- */
/* Scheduled queue rows                                                      */
/* ------------------------------------------------------------------------- */

fn scheduled_from_row(
    row: &sqlx::sqlite::SqliteRow,
    user: &User,
    key: Option<&UserKey>,
) -> Result<ScheduledMessage, AppError> {
    let id: String = row.try_get("id")?;
    let id = parse_uuid_column(&id, "scheduled id")?;
    let chat_id: String = row.try_get("chat_id")?;
    let chat_id = parse_uuid_column(&chat_id, "scheduled chat id")?;
    let text_enc: Option<String> = row.try_get("text_enc")?;
    let text_is_enc: i64 = row.try_get("text_is_enc")?;
    let text = decrypt_scheduled_field(
        user,
        key,
        "scheduled.text",
        id,
        text_enc.as_deref(),
        text_is_enc,
    )?;
    let media_ids_json: String = row.try_get("media_ids_json")?;
    let media_ids: Vec<Uuid> = serde_json::from_str(&media_ids_json).map_err(|error| {
        AppError::internal(format_args!("invalid scheduled media ids: {error}"))
    })?;
    let reply_to: Option<String> = row.try_get("reply_to")?;
    let reply_to = reply_to
        .as_deref()
        .map(|value| parse_uuid_column(value, "scheduled reply id"))
        .transpose()?;
    let private_reply_message_id: Option<String> = row.try_get("private_reply_message_id")?;
    let private_reply_message_id = private_reply_message_id
        .as_deref()
        .map(|value| parse_uuid_column(value, "scheduled private reply id"))
        .transpose()?;
    let send_at: i64 = row.try_get("send_at")?;
    let status: String = row.try_get("status")?;
    let status = ScheduledStatus::parse(&status)
        .ok_or_else(|| AppError::internal("invalid scheduled status"))?;
    let attempts: i64 = row.try_get("attempts")?;
    let message_id: Option<String> = row.try_get("message_id")?;
    let message_id = message_id
        .as_deref()
        .map(|value| parse_uuid_column(value, "scheduled message id"))
        .transpose()?;
    let created_at: i64 = row.try_get("created_at")?;
    let sent_ms: Option<i64> = row.try_get("sent_at")?;
    Ok(ScheduledMessage {
        id,
        chat_id,
        text,
        media_ids,
        reply_to,
        private_reply_message_id,
        thread_id: row.try_get("thread_id")?,
        send_at: from_ms(send_at),
        status,
        attempts: u32::try_from(attempts).unwrap_or(0),
        idempotency_key: row.try_get("idempotency_key")?,
        message_id,
        last_error: row.try_get("last_error")?,
        created_at: from_ms(created_at),
        sent_at: sent_ms.map(from_ms),
    })
}

fn scheduled_claim_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<ScheduledClaim, AppError> {
    let id: String = row.try_get("id")?;
    let user_id: String = row.try_get("user_id")?;
    let chat_id: String = row.try_get("chat_id")?;
    let media_ids_json: String = row.try_get("media_ids_json")?;
    let media_ids: Vec<Uuid> = serde_json::from_str(&media_ids_json).map_err(|error| {
        AppError::internal(format_args!("invalid scheduled media ids: {error}"))
    })?;
    let reply_to: Option<String> = row.try_get("reply_to")?;
    let private_reply_message_id: Option<String> = row.try_get("private_reply_message_id")?;
    Ok(ScheduledClaim {
        id: parse_uuid_column(&id, "scheduled id")?,
        user_id: parse_uuid_column(&user_id, "scheduled user id")?,
        chat_id: parse_uuid_column(&chat_id, "scheduled chat id")?,
        text_enc: row.try_get("text_enc")?,
        text_is_enc: row.try_get("text_is_enc")?,
        media_ids,
        reply_to: reply_to
            .as_deref()
            .map(|value| parse_uuid_column(value, "scheduled reply id"))
            .transpose()?,
        private_reply_message_id: private_reply_message_id
            .as_deref()
            .map(|value| parse_uuid_column(value, "scheduled private reply id"))
            .transpose()?,
        thread_id: row.try_get("thread_id")?,
        send_at: row.try_get("send_at")?,
        attempts: row.try_get("attempts")?,
    })
}

fn reminder_from_row(
    row: &sqlx::sqlite::SqliteRow,
    user: &User,
    key: Option<&UserKey>,
) -> Result<Reminder, AppError> {
    let id: String = row.try_get("id")?;
    let id = parse_uuid_column(&id, "reminder id")?;
    let message_id: String = row.try_get("message_id")?;
    let chat_id: String = row.try_get("chat_id")?;
    let note_enc: Option<String> = row.try_get("note_enc")?;
    let note_is_enc: i64 = row.try_get("note_is_enc")?;
    let note = decrypt_scheduled_field(
        user,
        key,
        "reminder.note",
        id,
        note_enc.as_deref(),
        note_is_enc,
    )?;
    let due_at: i64 = row.try_get("due_at")?;
    let done_at: Option<i64> = row.try_get("done_at")?;
    let fired_at: Option<i64> = row.try_get("fired_at")?;
    let created_at: i64 = row.try_get("created_at")?;
    Ok(Reminder {
        id,
        message_id: parse_uuid_column(&message_id, "reminder message id")?,
        chat_id: parse_uuid_column(&chat_id, "reminder chat id")?,
        note,
        due_at: from_ms(due_at),
        done_at: done_at.map(from_ms),
        fired_at: fired_at.map(from_ms),
        created_at: from_ms(created_at),
    })
}

fn due_reminder_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<DueReminder, AppError> {
    let id: String = row.try_get("id")?;
    let user_id: String = row.try_get("user_id")?;
    let message_id: String = row.try_get("message_id")?;
    let chat_id: String = row.try_get("chat_id")?;
    let due_at: i64 = row.try_get("due_at")?;
    Ok(DueReminder {
        id: parse_uuid_column(&id, "reminder id")?,
        user_id: parse_uuid_column(&user_id, "reminder user id")?,
        message_id: parse_uuid_column(&message_id, "reminder message id")?,
        chat_id: parse_uuid_column(&chat_id, "reminder chat id")?,
        due_at: from_ms(due_at),
    })
}

fn parse_uuid_column(value: &str, label: &str) -> Result<Uuid, AppError> {
    Uuid::parse_str(value)
        .map_err(|error| AppError::internal(format_args!("invalid {label}: {error}")))
}

fn encrypt_scheduled_field(
    user: &User,
    key: Option<&UserKey>,
    field: &str,
    id: Uuid,
    value: Option<&str>,
) -> Result<(Option<String>, i64), AppError> {
    let Some(value) = value else {
        return Ok((None, 0));
    };
    let key = key.ok_or_else(|| AppError::locked("vault is locked; unlock to continue"))?;
    let aad = crypto::aad(&user.username, field, &id.to_string());
    Ok((Some(crypto::encrypt_field(key, &aad, value)), 1))
}

fn decrypt_scheduled_field(
    user: &User,
    key: Option<&UserKey>,
    field: &str,
    id: Uuid,
    value: Option<&str>,
    encrypted: i64,
) -> Result<Option<String>, AppError> {
    let Some(value) = value else {
        return Ok(None);
    };
    if encrypted == 0 {
        return Err(AppError::internal(format_args!(
            "refusing unencrypted {field} row; migrate legacy plain storage first"
        )));
    }
    let key = key.ok_or_else(|| AppError::locked("vault is locked; unlock to continue"))?;
    let aad = crypto::aad(&user.username, field, &id.to_string());
    crypto::decrypt_field(key, &aad, value)
        .map(Some)
        .map_err(|error| AppError::internal(format_args!("could not decrypt {field}: {error}")))
}

/// Partial account update. Nullable fields use `Option<Option<_>>`: the outer
/// `None` leaves the value alone, `Some(None)` clears it.
#[derive(Debug, Clone, Default)]
pub struct BridgeAccountUpdate {
    pub display_name: Option<String>,
    #[allow(clippy::option_option)]
    pub remote_account_id: Option<Option<String>>,
    pub status: Option<AccountStatus>,
    #[allow(clippy::option_option)]
    pub last_error: Option<Option<String>>,
    #[allow(clippy::option_option)]
    pub last_error_code: Option<Option<String>>,
    pub user_disconnected: Option<bool>,
    pub capabilities: Option<Capabilities>,
}

fn user_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<User, AppError> {
    let id: String = row.try_get("id")?;
    let username: String = row.try_get("username")?;
    let storage_mode: String = row.try_get("storage_mode")?;
    let role: String = row.try_get("role")?;
    let created_at: i64 = row.try_get("created_at")?;
    let id = Uuid::parse_str(&id)
        .map_err(|error| AppError::internal(format_args!("invalid user uuid: {error}")))?;
    let storage_mode = StorageMode::parse(&storage_mode)
        .ok_or_else(|| AppError::internal("invalid storage mode in database"))?;
    let role = UserRole::parse(&role)
        .ok_or_else(|| AppError::internal("invalid user role in database"))?;
    Ok(User {
        id,
        username,
        display_name: row.try_get("display_name")?,
        storage_mode,
        role,
        created_at: from_ms(created_at),
    })
}

fn bridge_account_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<BridgeAccount, AppError> {
    let id: String = row.try_get("id")?;
    let id = Uuid::parse_str(&id)
        .map_err(|error| AppError::internal(format_args!("invalid account id: {error}")))?;
    let source: String = row.try_get("source")?;
    let source = Source::parse(&source).ok_or_else(|| AppError::internal("invalid source"))?;
    let status: String = row.try_get("status")?;
    let status = AccountStatus::parse(&status)
        .ok_or_else(|| AppError::internal("invalid account status"))?;
    let capabilities: String = row.try_get("capabilities")?;
    let mut raw_capabilities: serde_json::Value = serde_json::from_str(&capabilities)
        .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))?;
    // Older rows predate newly added capability fields. Fill only the missing
    // keys from the right default matrix so an explicit `false` reported by a
    // bridge is never overwritten, while old WhatsApp accounts gain
    // `private_reply`.
    //
    // Instagram has two very different account kinds: a personal user session
    // (private API, no caption in one send, native polls read/vote) and an
    // official Graph professional account (caption in one send, no native
    // polls). A stored user-session row predating the new fields still carries
    // its old user-session fingerprint (`local_polls:false`, `typing:false` or
    // `native_polls:true`), so use the user-session defaults for it instead of
    // the Graph source matrix. Facebook and every other source keep their
    // source matrix unchanged.
    let is_instagram_user = source == Source::Instagram
        && (raw_capabilities
            .get("local_polls")
            .and_then(serde_json::Value::as_bool)
            == Some(false)
            || raw_capabilities
                .get("typing")
                .and_then(serde_json::Value::as_bool)
                == Some(false)
            || raw_capabilities
                .get("native_polls")
                .and_then(serde_json::Value::as_bool)
                == Some(true));
    let default_capabilities = if is_instagram_user {
        Capabilities::instagram_user()
    } else {
        source.capabilities()
    };
    if let (Some(object), Ok(serde_json::Value::Object(defaults))) = (
        raw_capabilities.as_object_mut(),
        serde_json::to_value(default_capabilities),
    ) {
        for (key, value) in defaults {
            object.entry(key).or_insert(value);
        }
    }
    let capabilities: Capabilities = serde_json::from_value(raw_capabilities)
        .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))?;
    let created_at: i64 = row.try_get("created_at")?;
    let updated_at: i64 = row.try_get("updated_at")?;
    Ok(BridgeAccount {
        id,
        source,
        display_name: row.try_get("display_name")?,
        remote_account_id: row.try_get("remote_account_id")?,
        status,
        last_error: row.try_get("last_error")?,
        last_error_code: row.try_get("last_error_code")?,
        credentials_version: u64::try_from(row.try_get::<i64, _>("credentials_version")?)
            .unwrap_or(0),
        user_disconnected: row.try_get::<i64, _>("user_disconnected")? != 0,
        capabilities,
        created_at: from_ms(created_at),
        updated_at: from_ms(updated_at),
    })
}

fn instance_from_row(row: &sqlx::sqlite::SqliteRow) -> Result<InstanceSettings, AppError> {
    let public_url: String = row.try_get("public_url")?;
    let max_users: i64 = row.try_get("max_users")?;
    let setup_complete: i64 = row.try_get("setup_complete")?;
    let max_users = u32::try_from(max_users)
        .map_err(|_| AppError::internal("invalid max_users in database"))?;
    Ok(InstanceSettings {
        public_url,
        max_users,
        setup_complete: setup_complete != 0,
    })
}

fn is_unique_violation(error: &sqlx::Error) -> bool {
    matches!(error, sqlx::Error::Database(database) if database.is_unique_violation())
}

#[cfg(unix)]
fn harden_sqlite_permissions(path: &Path) {
    use std::os::unix::fs::PermissionsExt;

    for candidate in [
        path.to_path_buf(),
        path.with_extension("db-wal"),
        path.with_extension("db-shm"),
    ] {
        if candidate.exists() {
            let _ = std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o600));
        }
    }
}

#[cfg(not(unix))]
fn harden_sqlite_permissions(_path: &Path) {}

const SERVER_SCHEMA: &[&str] = &[
    "CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT,
        password_hash TEXT NOT NULL,
        storage_mode TEXT NOT NULL CHECK(storage_mode = 'encrypted'),
        legacy_plain INTEGER NOT NULL DEFAULT 0,
        role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS instance (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_url TEXT NOT NULL,
        max_users INTEGER NOT NULL DEFAULT 0,
        setup_complete INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS sessions (
        token_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)",
    "CREATE TABLE IF NOT EXISTS bridge_events (
        account_id TEXT NOT NULL DEFAULT '',
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        received_at INTEGER NOT NULL,
        PRIMARY KEY(account_id, event_id)
    )",
    "CREATE INDEX IF NOT EXISTS idx_bridge_events_received_at ON bridge_events(received_at)",
    "CREATE TABLE IF NOT EXISTS whatsapp_status (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        state TEXT NOT NULL,
        phone_number TEXT,
        last_error TEXT,
        last_error_code TEXT,
        sequence INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS whatsapp_pairing (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        phase TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 0,
        code TEXT,
        phone_number TEXT,
        expires_at INTEGER,
        retryable INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        error_code TEXT,
        device_name TEXT,
        linked_device_name TEXT,
        updated_at INTEGER NOT NULL,
        boot_id TEXT NOT NULL DEFAULT ''
    )",
    "CREATE TABLE IF NOT EXISTS bridge_accounts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        source TEXT NOT NULL,
        display_name TEXT NOT NULL,
        remote_account_id TEXT,
        status TEXT NOT NULL,
        capabilities TEXT NOT NULL DEFAULT '{}',
        last_error TEXT,
        last_error_code TEXT,
        credentials_version INTEGER NOT NULL DEFAULT 0,
        user_disconnected INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_bridge_accounts_user ON bridge_accounts(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_bridge_accounts_user_source \
        ON bridge_accounts(user_id, source)",
    // Per-user feature preferences. Values are canonical strings validated by
    // `prefs::PREFERENCES`; a missing row means "use the default".
    "CREATE TABLE IF NOT EXISTS user_preferences (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        PRIMARY KEY(user_id, key)
    )",
    // Native push registrations live in the global DB, not the per-user vault,
    // because a locked vault must still be able to wake the phone.
    "CREATE TABLE IF NOT EXISTS push_tokens (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token TEXT NOT NULL,
        platform TEXT NOT NULL DEFAULT 'android',
        created_at INTEGER NOT NULL,
        last_seen INTEGER NOT NULL,
        PRIMARY KEY(user_id, token)
    )",
    "CREATE INDEX IF NOT EXISTS idx_push_tokens_token ON push_tokens(token)",
    "CREATE TABLE IF NOT EXISTS push_token_locales (
        user_id TEXT NOT NULL,
        token TEXT NOT NULL,
        locale TEXT NOT NULL,
        PRIMARY KEY(user_id, token),
        FOREIGN KEY(user_id, token) REFERENCES push_tokens(user_id, token) ON DELETE CASCADE
    )",
    // Messages that arrived for a locked vault. `sealed` can only be opened
    // with the recipient's DEK, which the server does not have while the vault
    // is locked; the public key can only seal (see crypto::seal_inbox).
    "CREATE TABLE IF NOT EXISTS vault_inbox_keys (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        public_key BLOB NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS vault_inbox (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        lane TEXT NOT NULL,
        sealed BLOB NOT NULL,
        created_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_vault_inbox_user ON vault_inbox(user_id, lane, id)",
    // SMS gateway device-token auth lives in the global DB for the same reason
    // as push tokens: the phone must authenticate and heartbeat while the vault
    // is locked. The per-user messages.db mirrors the device list for status.
    "CREATE TABLE IF NOT EXISTS sms_devices (
        token_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        label TEXT,
        created_at INTEGER NOT NULL,
        last_seen_at INTEGER,
        revoked_at INTEGER
    )",
    "CREATE INDEX IF NOT EXISTS idx_sms_devices_user \
        ON sms_devices(user_id, revoked_at)",
    "CREATE TABLE IF NOT EXISTS scheduled_messages (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        chat_id TEXT NOT NULL,
        text_enc TEXT,
        text_is_enc INTEGER NOT NULL DEFAULT 0,
        media_ids_json TEXT NOT NULL DEFAULT '[]',
        reply_to TEXT,
        private_reply_message_id TEXT,
        thread_id TEXT,
        send_at INTEGER NOT NULL,
        status TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        claimed_at INTEGER,
        idempotency_key TEXT,
        message_id TEXT,
        last_error TEXT,
        created_at INTEGER NOT NULL,
        sent_at INTEGER
    )",
    "CREATE INDEX IF NOT EXISTS idx_scheduled_messages_due \
        ON scheduled_messages(status, send_at)",
    "CREATE INDEX IF NOT EXISTS idx_scheduled_messages_user \
        ON scheduled_messages(user_id, status, send_at)",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_messages_idempotency \
        ON scheduled_messages(user_id, idempotency_key) \
        WHERE idempotency_key IS NOT NULL",
    "CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        message_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        note_enc TEXT,
        note_is_enc INTEGER NOT NULL DEFAULT 0,
        due_at INTEGER NOT NULL,
        done_at INTEGER,
        fired_at INTEGER,
        created_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_reminders_due \
        ON reminders(due_at) WHERE fired_at IS NULL AND done_at IS NULL",
    "CREATE INDEX IF NOT EXISTS idx_reminders_user \
        ON reminders(user_id, done_at, due_at)",
    // Per-user Google Drive backup link. The refresh token is AEAD-encrypted
    // with BACKUP_TOKEN_KEY; an empty token means the user must reconnect.
    "CREATE TABLE IF NOT EXISTS drive_accounts (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        google_email TEXT,
        refresh_token_enc BLOB NOT NULL,
        folder_id TEXT,
        connected_at INTEGER NOT NULL,
        last_backup_at INTEGER,
        last_attempt_at INTEGER,
        last_error_code TEXT,
        dirty_since INTEGER,
        auto_enabled INTEGER NOT NULL DEFAULT 1,
        include_media INTEGER NOT NULL DEFAULT 0,
        retention_keep INTEGER NOT NULL DEFAULT 10
    )",
    "CREATE TABLE IF NOT EXISTS drive_oauth_states (
        state_hash BLOB PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        return_to TEXT NOT NULL,
        expires_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_drive_oauth_states_expires \
        ON drive_oauth_states(expires_at)",
    "CREATE TABLE IF NOT EXISTS drive_backups (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        drive_file_id TEXT NOT NULL,
        name TEXT NOT NULL,
        size INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        created_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_drive_backups_user \
        ON drive_backups(user_id, created_at DESC)",
    // Media backup choices and worker state per user. Separate from
    // drive_accounts because the choices (and the dismissed prompt) must
    // survive a disconnect, which deletes the account row.
    "CREATE TABLE IF NOT EXISTS drive_media_settings (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        prompt_dismissed INTEGER NOT NULL DEFAULT 0,
        media_enabled INTEGER NOT NULL DEFAULT 1,
        paused INTEGER NOT NULL DEFAULT 0,
        disconnecting INTEGER NOT NULL DEFAULT 0,
        media_folder_id TEXT,
        owner_tag TEXT,
        scan_needed INTEGER NOT NULL DEFAULT 1,
        last_scan_at INTEGER,
        hold_reason TEXT,
        hold_until INTEGER,
        hold_attempts INTEGER NOT NULL DEFAULT 0,
        mass_delete_since INTEGER,
        last_uploaded_at INTEGER
    )",
    // Accounts linked before media had its own backup keep their old choice:
    // include_media = 1 becomes media on, 0 stays off. New links create their
    // row in upsert_drive_account, so this never touches them.
    // drive_accounts.include_media is not read any more.
    "INSERT OR IGNORE INTO drive_media_settings (user_id, media_enabled) \
        SELECT user_id, include_media FROM drive_accounts",
    // One row per media file. Opaque ids, sizes and digests only: no names,
    // types or chat ids. session_enc is sealed like the refresh token because
    // the upload URL alone is enough to write to it.
    "CREATE TABLE IF NOT EXISTS drive_media (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        media_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending',
        drive_file_id TEXT,
        salt BLOB,
        session_enc BLOB,
        plain_size INTEGER NOT NULL,
        cipher_size INTEGER,
        uploaded_bytes INTEGER NOT NULL DEFAULT 0,
        sha256 TEXT,
        md5 TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER,
        sort_at INTEGER NOT NULL,
        uploaded_at INTEGER,
        updated_at INTEGER NOT NULL,
        last_error_code TEXT,
        PRIMARY KEY(user_id, media_id)
    )",
    "CREATE INDEX IF NOT EXISTS idx_drive_media_queue \
        ON drive_media(user_id, state, sort_at DESC)",
    // Drive copies that must disappear. Kept until Google confirms.
    "CREATE TABLE IF NOT EXISTS drive_media_deletions (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        drive_file_id TEXT NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        next_retry_at INTEGER,
        created_at INTEGER NOT NULL,
        PRIMARY KEY(user_id, drive_file_id)
    )",
    // Files whose only copy is on Drive. Written before the local file goes.
    "CREATE TABLE IF NOT EXISTS drive_offloaded (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        media_id TEXT NOT NULL,
        drive_file_id TEXT NOT NULL,
        plain_size INTEGER NOT NULL,
        cipher_size INTEGER NOT NULL,
        local_bytes INTEGER NOT NULL,
        sha256 TEXT NOT NULL,
        md5 TEXT NOT NULL,
        lost INTEGER NOT NULL DEFAULT 0,
        want_back INTEGER NOT NULL DEFAULT 0,
        tries INTEGER NOT NULL DEFAULT 0,
        changed_at INTEGER NOT NULL,
        PRIMARY KEY(user_id, media_id)
    )",
    // Restores from Google Drive (backup/restore.rs), at most one active per
    // user. The row of the last one stays for the status.
    "CREATE TABLE IF NOT EXISTS drive_restores (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        active INTEGER NOT NULL DEFAULT 1,
        state TEXT NOT NULL DEFAULT 'running',
        phase TEXT NOT NULL DEFAULT 'downloading',
        reason TEXT,
        retry_at INTEGER,
        hold_attempts INTEGER NOT NULL DEFAULT 0,
        backup_id TEXT NOT NULL,
        backup_created_at INTEGER,
        replace_existing INTEGER NOT NULL,
        keep_previous INTEGER NOT NULL DEFAULT 0,
        session_hash BLOB NOT NULL,
        same_key INTEGER NOT NULL,
        owner_tag TEXT NOT NULL,
        google_email TEXT,
        done_bytes INTEGER NOT NULL DEFAULT 0,
        total_bytes INTEGER NOT NULL DEFAULT 0,
        chats INTEGER NOT NULL DEFAULT 0,
        messages INTEGER NOT NULL DEFAULT 0,
        files_listed INTEGER NOT NULL DEFAULT 0,
        never_backed_up INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL,
        messages_restored_at INTEGER,
        finished_at INTEGER,
        previous_until INTEGER
    )",
    "CREATE UNIQUE INDEX IF NOT EXISTS idx_drive_restores_active \
        ON drive_restores(user_id) WHERE active = 1",
    "CREATE INDEX IF NOT EXISTS idx_drive_restores_user \
        ON drive_restores(user_id, started_at DESC)",
    "CREATE TABLE IF NOT EXISTS drive_restore_media (
        restore_id TEXT NOT NULL REFERENCES drive_restores(id) ON DELETE CASCADE,
        media_id TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending',
        size INTEGER NOT NULL,
        sha256 TEXT,
        sort_at INTEGER NOT NULL,
        tries INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(restore_id, media_id)
    )",
    "CREATE INDEX IF NOT EXISTS idx_drive_restore_media_queue \
        ON drive_restore_media(restore_id, state, tries, sort_at DESC)",
];

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::Config;

    async fn database() -> (tempfile::TempDir, Database) {
        let dir = tempfile::tempdir().expect("tempdir");
        let config = Config::test(dir.path());
        let db = Database::connect(&config).await.expect("connect");
        (dir, db)
    }

    #[tokio::test]
    async fn transient_scheduled_errors_are_requeued_then_failed() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("queue", "phc-hash", UserRole::Owner, 1)
            .await
            .expect("create");
        let key = UserKey::generate();
        let id = Uuid::new_v4();
        db.create_scheduled(
            &user,
            Some(&key),
            NewScheduled {
                id,
                chat_id: Uuid::new_v4(),
                text: Some("later".to_owned()),
                media_ids: Vec::new(),
                reply_to: None,
                private_reply_message_id: None,
                thread_id: None,
                send_at: chrono::Utc::now(),
                idempotency_key: None,
            },
        )
        .await
        .expect("create scheduled");
        db.force_scheduled_due(id, 0).await.expect("due");

        let claims = db.claim_due_scheduled(now_ms(), 10).await.expect("claim");
        assert_eq!(claims.len(), 1);
        assert_eq!(
            db.requeue_scheduled(id, "storage_error", 5)
                .await
                .expect("requeue"),
            "pending"
        );

        let claims = db.claim_due_scheduled(now_ms(), 10).await.expect("reclaim");
        assert_eq!(claims.len(), 1, "a requeued row is claimed again");
        assert_eq!(
            db.requeue_scheduled(id, "storage_error", 1)
                .await
                .expect("fail"),
            "failed"
        );
        assert_eq!(
            db.scheduled_status_count(user.id, ScheduledStatus::Failed)
                .await
                .expect("count"),
            1
        );
    }

    #[tokio::test]
    async fn bridge_account_capability_backfill_keeps_explicit_false_and_source_defaults() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("legacy-caps", "phc-hash", UserRole::Owner, 1)
            .await
            .expect("user");
        let whatsapp = db
            .create_bridge_account(
                user.id,
                Source::Whatsapp,
                "WhatsApp",
                None,
                AccountStatus::Connected,
                Source::Whatsapp.capabilities(),
                None,
            )
            .await
            .expect("whatsapp");
        let telegram = db
            .create_bridge_account(
                user.id,
                Source::Telegram,
                "Telegram",
                None,
                AccountStatus::Connected,
                Source::Telegram.capabilities(),
                None,
            )
            .await
            .expect("telegram");

        // Rows written before `private_reply` existed lack that key; the
        // WhatsApp row also carries an explicit false on a default-true field.
        sqlx::query("UPDATE bridge_accounts SET capabilities = ? WHERE id = ?")
            .bind(
                r#"{"text":true,"media":true,"attachments":true,"reactions":true,"replies":false,"threads":false,"edits":true,"deletes":true,"native_polls":true,"local_polls":true,"read_receipts":true,"typing":true,"presence":true,"voice":true,"stickers":true,"mentions":true}"#,
            )
            .bind(whatsapp.id.to_string())
            .execute(db.pool())
            .await
            .expect("update whatsapp");
        sqlx::query("UPDATE bridge_accounts SET capabilities = ? WHERE id = ?")
            .bind(r#"{"threads":false,"read_receipts":false,"presence":false}"#)
            .bind(telegram.id.to_string())
            .execute(db.pool())
            .await
            .expect("update telegram");

        let loaded = db
            .get_bridge_account(user.id, whatsapp.id)
            .await
            .expect("get whatsapp")
            .expect("whatsapp row");
        assert!(loaded.capabilities.private_reply);
        assert!(!loaded.capabilities.replies);
        let loaded_telegram = db
            .get_bridge_account(user.id, telegram.id)
            .await
            .expect("get telegram")
            .expect("telegram row");
        assert!(!loaded_telegram.capabilities.private_reply);
        assert!(!loaded_telegram.capabilities.read_receipts);
    }

    #[tokio::test]
    async fn stored_instagram_user_accounts_get_user_session_defaults_not_graph_matrix() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("ig-caps", "phc-hash", UserRole::Owner, 1)
            .await
            .expect("user");
        let make = |source: Source, display: &'static str| {
            let db = &db;
            let user_id = user.id;
            async move {
                db.create_bridge_account(
                    user_id,
                    source,
                    display,
                    None,
                    AccountStatus::Connected,
                    source.capabilities(),
                    None,
                )
                .await
                .expect("account")
            }
        };
        let ig_user = make(Source::Instagram, "IG user").await;
        let ig_graph = make(Source::Instagram, "IG graph").await;
        let facebook = make(Source::Facebook, "FB").await;
        // Pre-3698be0 rows: the old user-session fingerprint (`local_polls` and
        // `typing` false, `native_polls` true) lacks the new capability keys.
        sqlx::query("UPDATE bridge_accounts SET capabilities = ? WHERE id = ?")
            .bind(
                r#"{"text":true,"media":true,"attachments":true,"reactions":true,"replies":true,"threads":false,"edits":false,"deletes":true,"native_polls":true,"local_polls":false,"read_receipts":true,"typing":false,"presence":false,"voice":true,"stickers":false,"mentions":false,"private_reply":false}"#,
            )
            .bind(ig_user.id.to_string())
            .execute(db.pool())
            .await
            .expect("update ig user");
        // Graph/Page Instagram row has its own fingerprint (local_polls true).
        sqlx::query("UPDATE bridge_accounts SET capabilities = ? WHERE id = ?")
            .bind(
                r#"{"text":true,"media":true,"attachments":true,"reactions":true,"replies":true,"threads":false,"edits":false,"deletes":true,"native_polls":false,"local_polls":true,"read_receipts":true,"typing":true,"presence":false,"voice":true,"stickers":false,"mentions":false,"private_reply":false}"#,
            )
            .bind(ig_graph.id.to_string())
            .execute(db.pool())
            .await
            .expect("update ig graph");
        sqlx::query("UPDATE bridge_accounts SET capabilities = ? WHERE id = ?")
            .bind(r#"{"native_polls":false,"typing":true}"#)
            .bind(facebook.id.to_string())
            .execute(db.pool())
            .await
            .expect("update fb");

        let user_caps = db
            .get_bridge_account(user.id, ig_user.id)
            .await
            .expect("get")
            .expect("row")
            .capabilities;
        assert!(
            user_caps.native_polls,
            "user session can vote in native polls"
        );
        assert!(!user_caps.native_poll_create);
        assert!(
            !user_caps.media_captions,
            "user session cannot attach captions"
        );
        assert!(!user_caps.local_polls);
        let graph_caps = db
            .get_bridge_account(user.id, ig_graph.id)
            .await
            .expect("get")
            .expect("row")
            .capabilities;
        assert!(!graph_caps.native_polls);
        assert!(!graph_caps.native_poll_create);
        assert!(graph_caps.media_captions);
        assert!(graph_caps.local_polls);
        let fb_caps = db
            .get_bridge_account(user.id, facebook.id)
            .await
            .expect("get")
            .expect("row")
            .capabilities;
        assert!(!fb_caps.native_polls);
        assert!(fb_caps.media_captions);
        assert!(fb_caps.local_polls);
    }

    #[tokio::test]
    async fn creates_and_finds_users() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "phc-hash", UserRole::Owner, 1_700_000_000_000)
            .await
            .expect("create");
        assert_eq!(user.username, "alice");
        assert_eq!(user.storage_mode, StorageMode::Encrypted);
        assert_eq!(user.role, UserRole::Owner);

        let by_name = db
            .find_user_by_username("alice")
            .await
            .expect("find")
            .expect("user");
        assert_eq!(by_name.id, user.id);

        let by_id = db
            .find_user_by_id(user.id)
            .await
            .expect("find")
            .expect("user");
        assert_eq!(by_id.username, "alice");

        let (credentials, hash) = db
            .find_user_credentials("alice")
            .await
            .expect("credentials")
            .expect("user");
        assert_eq!(credentials.id, user.id);
        assert_eq!(hash, "phc-hash");

        let duplicate = db.create_user("alice", "other", UserRole::User, 1).await;
        assert_eq!(duplicate.expect_err("duplicate").code(), "conflict");
    }

    #[tokio::test]
    async fn sessions_join_users_and_can_be_deleted() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "hash", UserRole::User, 10)
            .await
            .expect("user");
        let token_hash = [7_u8; 32];
        db.create_session(&token_hash, user.id, 100, 200)
            .await
            .expect("session");

        let (session_user, expires_at) = db
            .find_session(&token_hash)
            .await
            .expect("find")
            .expect("session");
        assert_eq!(session_user.id, user.id);
        assert_eq!(expires_at, 200);

        db.touch_session(&token_hash, 150).await.expect("touch");
        db.delete_session(&token_hash).await.expect("delete");
        assert!(db.find_session(&token_hash).await.expect("find").is_none());

        db.create_session(&[8_u8; 32], user.id, 1, 2)
            .await
            .expect("session");
        db.delete_user_sessions(user.id).await.expect("delete all");
        assert!(db.find_session(&[8_u8; 32]).await.expect("find").is_none());
    }

    #[tokio::test]
    async fn bridge_events_are_idempotent_and_prunable() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "hash", UserRole::User, 10)
            .await
            .expect("user");

        assert!(db
            .record_bridge_event("account-1", "event-1", user.id)
            .await
            .expect("record"));
        assert!(!db
            .record_bridge_event("account-1", "event-1", user.id)
            .await
            .expect("replay"));
        assert!(db
            .record_bridge_event("account-1", "event-2", user.id)
            .await
            .expect("record"));

        let pruned = db.prune_bridge_events(now_ms() + 1).await.expect("prune");
        assert_eq!(pruned, 2);
    }

    #[tokio::test]
    async fn fresh_database_starts_with_open_setup() {
        let (_dir, db) = database().await;

        let instance = db.get_instance().await.expect("instance");
        assert_eq!(instance.public_url, "http://127.0.0.1:0");
        assert_eq!(instance.max_users, 0);
        assert!(!instance.setup_complete);
        assert_eq!(db.count_users().await.expect("count"), 0);

        let updated = db
            .update_instance("https://chat.example.com", 5, true)
            .await
            .expect("update");
        assert_eq!(updated.public_url, "https://chat.example.com");
        assert_eq!(updated.max_users, 5);
        assert!(updated.setup_complete);
        assert_eq!(db.get_instance().await.expect("reload"), updated);
    }

    #[tokio::test]
    async fn existing_instance_limit_is_preserved_across_migrations() {
        let dir = tempfile::tempdir().expect("tempdir");
        let config = Config::test(dir.path());
        let db = Database::connect(&config).await.expect("connect");
        db.update_instance("https://chat.example.com", 3, true)
            .await
            .expect("update");
        drop(db);

        // Reconnecting with the unlimited default must not reset the live row.
        let reopened = Database::connect(&config).await.expect("reconnect");
        let instance = reopened.get_instance().await.expect("instance");
        assert_eq!(instance.max_users, 3);
        assert_eq!(instance.public_url, "https://chat.example.com");
        assert!(instance.setup_complete);

        // Re-running the schema/instance migration with a fresh seed keeps it.
        reopened
            .migrate("http://127.0.0.1:0", 0)
            .await
            .expect("migrate");
        let instance = reopened.get_instance().await.expect("instance");
        assert_eq!(instance.max_users, 3);
        assert_eq!(instance.public_url, "https://chat.example.com");
    }

    #[tokio::test]
    async fn roles_and_user_counts_roundtrip() {
        let (_dir, db) = database().await;
        let first = db
            .create_user("alice", "hash", UserRole::Owner, 1)
            .await
            .expect("first");
        let second = db
            .create_user("bob", "hash", UserRole::User, 2)
            .await
            .expect("second");
        assert_eq!(db.count_users().await.expect("count"), 2);

        db.set_user_role(second.id, UserRole::Owner)
            .await
            .expect("set role");
        let reloaded = db
            .find_user_by_id(second.id)
            .await
            .expect("find")
            .expect("user");
        assert_eq!(reloaded.role, UserRole::Owner);
        assert_eq!(first.username, "alice");
    }

    #[tokio::test]
    async fn legacy_database_gains_role_and_owner() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("server.db");
        let options = SqliteConnectOptions::new()
            .filename(&path)
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(options)
            .await
            .expect("legacy pool");
        sqlx::query(
            "CREATE TABLE users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                password_hash TEXT NOT NULL,
                storage_mode TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )",
        )
        .execute(&pool)
        .await
        .expect("legacy schema");
        for (id, username, created_at) in [
            (Uuid::new_v4(), "legacy", 1_i64),
            (Uuid::new_v4(), "newer", 2_i64),
        ] {
            sqlx::query(
                "INSERT INTO users (id, username, password_hash, storage_mode, created_at) \
                 VALUES (?, ?, 'hash', 'plain', ?)",
            )
            .bind(id.to_string())
            .bind(username)
            .bind(created_at)
            .execute(&pool)
            .await
            .expect("legacy user");
        }
        pool.close().await;

        let db = Database::connect_path(&path).await.expect("migrate");
        let oldest = db
            .find_user_by_username("legacy")
            .await
            .expect("find")
            .expect("user");
        let newer = db
            .find_user_by_username("newer")
            .await
            .expect("find")
            .expect("user");
        assert_eq!(oldest.role, UserRole::Owner);
        assert_eq!(newer.role, UserRole::User);
        assert_eq!(oldest.storage_mode, StorageMode::Encrypted);
        assert!(db.is_legacy_plain(oldest.id).await.expect("legacy flag"));
        let schema: String = sqlx::query_scalar(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'",
        )
        .fetch_one(db.pool())
        .await
        .expect("schema");
        assert!(schema.contains("storage_mode = 'encrypted'"), "{schema}");
        assert!(!schema.contains("'plain'"), "{schema}");
        // The rebuilt table still satisfies the sessions foreign key.
        sqlx::query("INSERT INTO sessions (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (X'01', ?, 1, 2, 1)")
            .bind(oldest.id.to_string())
            .execute(db.pool())
            .await
            .expect("session fk");

        let instance = db.get_instance().await.expect("instance");
        assert!(instance.setup_complete);
        assert_eq!(db.count_users().await.expect("count"), 2);
    }

    /// A database written by the previous release, Drive tables included, gains
    /// the column without losing a row.
    #[tokio::test]
    async fn display_name_column_is_added_in_place() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("server.db");
        let db = Database::connect_path(&path).await.expect("create");
        let user = db
            .create_user("alice", "hash", UserRole::Owner, 10)
            .await
            .expect("user");
        sqlx::query("ALTER TABLE users DROP COLUMN display_name")
            .execute(&db.pool)
            .await
            .expect("previous schema");
        let tables = || async {
            sqlx::query_scalar::<_, String>(
                "SELECT name || ':' || sql FROM sqlite_master \
                 WHERE type = 'table' AND name <> 'users' ORDER BY name",
            )
            .fetch_all(&db.pool)
            .await
            .expect("tables")
        };
        let before = tables().await;
        assert!(before.iter().any(|table| table.contains("drive")));

        for _ in 0..2 {
            db.migrate(DEFAULT_PUBLIC_URL, 0).await.expect("migrate");
        }
        assert_eq!(tables().await, before);
        let found = db.find_user_by_id(user.id).await.expect("find");
        assert_eq!(found.as_ref(), Some(&user));

        db.set_display_name(user.id, Some("Ada"))
            .await
            .expect("set");
        db.pool.close().await;
        let reopened = Database::connect_path(&path).await.expect("reopen");
        let found = reopened.find_user_by_username("alice").await.expect("find");
        assert_eq!(
            found.and_then(|user| user.display_name).as_deref(),
            Some("Ada")
        );
    }

    #[tokio::test]
    async fn whatsapp_status_upserts() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "hash", UserRole::User, 10)
            .await
            .expect("user");

        assert!(db
            .get_whatsapp_status(user.id)
            .await
            .expect("status")
            .is_none());

        db.upsert_whatsapp_status(user.id, WhatsAppConnectionState::Pairing, None, None, 100)
            .await
            .expect("insert");
        let status = db
            .get_whatsapp_status(user.id)
            .await
            .expect("status")
            .expect("some");
        assert_eq!(status.state, WhatsAppConnectionState::Pairing);
        assert!(!status.connected);

        db.upsert_whatsapp_status(
            user.id,
            WhatsAppConnectionState::Connected,
            Some("+15551234567"),
            None,
            200,
        )
        .await
        .expect("update");
        let status = db
            .get_whatsapp_status(user.id)
            .await
            .expect("status")
            .expect("some");
        assert_eq!(status.state, WhatsAppConnectionState::Connected);
        assert!(status.connected);
        assert_eq!(status.phone_number.as_deref(), Some("+15551234567"));

        db.upsert_whatsapp_status_details(
            user.id,
            WhatsAppConnectionState::Reconnecting,
            Some("+15551234567"),
            Some("The connection dropped. Reconnecting…"),
            Some("network"),
            7,
            300,
        )
        .await
        .expect("meta update");
        let status = db
            .get_whatsapp_status(user.id)
            .await
            .expect("status")
            .expect("some");
        assert_eq!(status.state, WhatsAppConnectionState::Reconnecting);
        assert!(!status.connected);
        assert_eq!(status.last_error_code.as_deref(), Some("network"));
        assert_eq!(status.sequence, 7);
        assert_eq!(status.updated_at.timestamp_millis(), 300);
    }

    #[tokio::test]
    async fn whatsapp_pairing_persists_and_restores() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("pairdb", "hash", UserRole::User, 10)
            .await
            .expect("user");
        assert!(db
            .get_whatsapp_pairing(user.id)
            .await
            .expect("pairing")
            .is_none());

        let expires = from_ms(500_000);
        let pairing = WhatsAppPairing {
            phase: WhatsAppPairingPhase::CodeReady,
            active: true,
            code: Some("DBPA2345".to_owned()),
            phone_number: Some("420777123456".to_owned()),
            expires_at: Some(expires),
            retryable: false,
            error: None,
            error_code: None,
            device_name: Some("Android (ppipac)".to_owned()),
            linked_device_name: Some("Phone".to_owned()),
            updated_at: from_ms(440_000),
        };
        db.upsert_whatsapp_pairing(user.id, &pairing, "boot-a")
            .await
            .expect("insert");
        let stored = db
            .get_whatsapp_pairing(user.id)
            .await
            .expect("pairing")
            .expect("some");
        assert_eq!(stored.pairing, pairing);
        assert_eq!(stored.boot_id, "boot-a");

        let expired = WhatsAppPairing::expired(
            pairing.phone_number.clone(),
            pairing.device_name.clone(),
            pairing.linked_device_name.clone(),
            from_ms(600_000),
        );
        db.upsert_whatsapp_pairing(user.id, &expired, "boot-b")
            .await
            .expect("update");
        let stored = db
            .get_whatsapp_pairing(user.id)
            .await
            .expect("pairing")
            .expect("some");
        assert_eq!(stored.pairing.phase, WhatsAppPairingPhase::Expired);
        assert!(stored.pairing.code.is_none());
        assert_eq!(
            stored.pairing.error_code.as_deref(),
            Some("pairing_expired")
        );
        assert_eq!(stored.pairing.retryable, true);
        assert_eq!(stored.boot_id, "boot-b");
    }
}
