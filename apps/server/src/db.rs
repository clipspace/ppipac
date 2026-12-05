//! SQLite access layer for the server database (`data/server.db`).
//!
//! All queries use sqlx's runtime API (`sqlx::query`); the compile-time
//! `query!` macros are forbidden because builds must not need a live database.
//!
//! SQL errors are converted to a generic [`AppError`] by `From<sqlx::Error>`;
//! callers never see raw SQL text or driver messages.

#![allow(dead_code)]

use std::path::Path;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Row, SqlitePool};
use uuid::Uuid;

use crate::config::{Config, DEFAULT_MAX_USERS};
use crate::error::AppError;
use crate::models::{
    from_ms, now_ms, AccountStatus, BridgeAccount, Capabilities, InstanceSettings, Source,
    StorageMode, User, UserRole, WhatsAppConnectionState, WhatsAppStatus,
};

/// Fallback public URL used by `connect_path` (tests and local tooling).
const DEFAULT_PUBLIC_URL: &str = "http://127.0.0.1:8080";

/// Handle to the server database.
#[derive(Clone)]
pub struct Database {
    pool: SqlitePool,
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
        self.ensure_bridge_event_scope().await?;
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
        storage_mode: StorageMode,
        role: UserRole,
        created_at: i64,
    ) -> Result<User, AppError> {
        let id = Uuid::new_v4();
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
            storage_mode,
            role,
            created_at: from_ms(created_at),
        })
    }

    pub async fn count_users(&self) -> Result<u32, AppError> {
        let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM users")
            .fetch_one(&self.pool)
            .await?;
        u32::try_from(count).map_err(|_| AppError::internal("user count overflows u32"))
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

    pub async fn find_user_by_username(&self, username: &str) -> Result<Option<User>, AppError> {
        let row = sqlx::query(
            "SELECT id, username, storage_mode, role, created_at FROM users WHERE username = ?",
        )
        .bind(username)
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(user_from_row).transpose()
    }

    pub async fn find_user_by_id(&self, id: Uuid) -> Result<Option<User>, AppError> {
        let row = sqlx::query(
            "SELECT id, username, storage_mode, role, created_at FROM users WHERE id = ?",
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
            "SELECT id, username, storage_mode, role, created_at, password_hash \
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
            "SELECT u.id, u.username, u.storage_mode, u.role, u.created_at, s.expires_at \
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
            "SELECT state, phone_number, last_error, updated_at \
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
        let updated_at: i64 = row.try_get("updated_at")?;
        Ok(Some(WhatsAppStatus::new(
            state,
            phone_number,
            last_error,
            from_ms(updated_at),
        )))
    }

    pub async fn upsert_whatsapp_status(
        &self,
        user_id: Uuid,
        state: WhatsAppConnectionState,
        phone_number: Option<&str>,
        last_error: Option<&str>,
        updated_at: i64,
    ) -> Result<(), AppError> {
        sqlx::query(
            "INSERT INTO whatsapp_status \
             (user_id, state, phone_number, last_error, updated_at) \
             VALUES (?, ?, ?, ?, ?) \
             ON CONFLICT(user_id) DO UPDATE SET \
               state = excluded.state, \
               phone_number = excluded.phone_number, \
               last_error = excluded.last_error, \
               updated_at = excluded.updated_at",
        )
        .bind(user_id.to_string())
        .bind(state.as_str())
        .bind(phone_number)
        .bind(last_error)
        .bind(updated_at)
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
            capabilities,
            created_at: from_ms(now),
            updated_at: from_ms(now),
        })
    }

    pub async fn list_bridge_accounts(
        &self,
        user_id: Uuid,
    ) -> Result<Vec<BridgeAccount>, AppError> {
        let rows = sqlx::query(
            "SELECT id, source, display_name, remote_account_id, status, capabilities, \
             last_error, created_at, updated_at \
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
             last_error, created_at, updated_at \
             FROM bridge_accounts WHERE user_id = ? AND id = ?",
        )
        .bind(user_id.to_string())
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await?;
        row.as_ref().map(bridge_account_from_row).transpose()
    }

    /// Look up an account and its owner for internal, account-scoped requests.
    pub async fn find_bridge_account(
        &self,
        id: Uuid,
    ) -> Result<Option<(Uuid, BridgeAccount)>, AppError> {
        let row = sqlx::query(
            "SELECT user_id, id, source, display_name, remote_account_id, status, capabilities, \
             last_error, created_at, updated_at \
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
        let capabilities = update.capabilities.unwrap_or(existing.capabilities);
        let capabilities_json = serde_json::to_string(&capabilities)
            .map_err(|error| AppError::internal(format_args!("invalid capabilities: {error}")))?;
        let now = now_ms();

        let result = sqlx::query(
            "UPDATE bridge_accounts SET display_name = ?, remote_account_id = ?, status = ?, \
             capabilities = ?, last_error = ?, updated_at = ? WHERE user_id = ? AND id = ?",
        )
        .bind(&display_name)
        .bind(remote_account_id.as_deref())
        .bind(status.as_str())
        .bind(&capabilities_json)
        .bind(last_error.as_deref())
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
    let capabilities: Capabilities = serde_json::from_str(&capabilities)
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
        password_hash TEXT NOT NULL,
        storage_mode TEXT NOT NULL CHECK(storage_mode IN ('encrypted','plain')),
        role TEXT NOT NULL DEFAULT 'user',
        created_at INTEGER NOT NULL
    )",
    "CREATE TABLE IF NOT EXISTS instance (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        public_url TEXT NOT NULL,
        max_users INTEGER NOT NULL DEFAULT 1,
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
        updated_at INTEGER NOT NULL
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
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    )",
    "CREATE INDEX IF NOT EXISTS idx_bridge_accounts_user ON bridge_accounts(user_id)",
    "CREATE INDEX IF NOT EXISTS idx_bridge_accounts_user_source \
        ON bridge_accounts(user_id, source)",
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
    async fn creates_and_finds_users() {
        let (_dir, db) = database().await;
        let user = db
            .create_user(
                "alice",
                "phc-hash",
                StorageMode::Encrypted,
                UserRole::Owner,
                1_700_000_000_000,
            )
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

        let duplicate = db
            .create_user("alice", "other", StorageMode::Plain, UserRole::User, 1)
            .await;
        assert_eq!(duplicate.expect_err("duplicate").code(), "conflict");
    }

    #[tokio::test]
    async fn sessions_join_users_and_can_be_deleted() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "hash", StorageMode::Plain, UserRole::User, 10)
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
            .create_user("alice", "hash", StorageMode::Plain, UserRole::User, 10)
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
        assert_eq!(instance.max_users, 1);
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
    async fn roles_and_user_counts_roundtrip() {
        let (_dir, db) = database().await;
        let first = db
            .create_user("alice", "hash", StorageMode::Plain, UserRole::Owner, 1)
            .await
            .expect("first");
        let second = db
            .create_user("bob", "hash", StorageMode::Plain, UserRole::User, 2)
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

        let instance = db.get_instance().await.expect("instance");
        assert!(instance.setup_complete);
        assert_eq!(db.count_users().await.expect("count"), 2);
    }

    #[tokio::test]
    async fn whatsapp_status_upserts() {
        let (_dir, db) = database().await;
        let user = db
            .create_user("alice", "hash", StorageMode::Plain, UserRole::User, 10)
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
    }
}
