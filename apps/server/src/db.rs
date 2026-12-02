#![allow(dead_code)]
//! SQLite access layer.
//!
//! Phase 0 intentionally does not open a database at startup. All queries in
//! later phases must use sqlx's runtime API (`sqlx::query`, `query_as`) rather
//! than the compile-time `query!` macros, so builds do not need a live DB.

use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::SqlitePool;

/// Handle to the server database. `None` means the database is not wired up
/// yet; handlers that need storage must return an error instead of panicking.
#[derive(Clone, Default)]
pub struct Database {
    pool: Option<SqlitePool>,
}

impl Database {
    pub const fn disabled() -> Self {
        Self { pool: None }
    }

    pub fn from_pool(pool: SqlitePool) -> Self {
        Self { pool: Some(pool) }
    }

    pub fn pool(&self) -> Option<&SqlitePool> {
        self.pool.as_ref()
    }

    pub async fn connect(url: &str) -> Result<Self, sqlx::Error> {
        let options = SqliteConnectOptions::new()
            .filename(url)
            .create_if_missing(true)
            .foreign_keys(true)
            .busy_timeout(Duration::from_secs(5))
            .journal_mode(sqlx::sqlite::SqliteJournalMode::Wal);
        let pool = SqlitePoolOptions::new()
            .max_connections(5)
            .connect_with(options)
            .await?;
        Ok(Self::from_pool(pool))
    }

    pub async fn close(&self) {
        if let Some(pool) = &self.pool {
            pool.close().await;
        }
    }
}

/// Migrations will be embedded here once the schema stabilises.
pub const MIGRATION_DIR: &str = "./migrations";
