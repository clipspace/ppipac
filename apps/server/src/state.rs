use anyhow::Result;

use crate::auth::UnlockRegistry;
use crate::bridge::BridgeClient;
use crate::config::Config;
use crate::db::Database;

/// Shared application state. Cloned as an `Arc`, so individual handles are
/// cheap to move into Axum handlers.
pub struct AppState {
    pub config: Config,
    /// SQLite pool handle. Disabled in phase 0; phase 1 opens it lazily.
    pub db: Database,
    pub unlocks: UnlockRegistry,
    /// Phase 0 exposes no handler that calls the bridge yet; the client is
    /// wired into state so route work can use it without changing `AppState`.
    #[allow(dead_code)]
    pub bridge: BridgeClient,
}

impl AppState {
    /// Build state without opening a database connection. Phase 1 will replace
    /// the disabled database with a lazily connected pool.
    pub fn new(config: Config) -> Result<Self> {
        let bridge = BridgeClient::new(&config.bridge_url, &config.bridge_token)?;
        let unlock_idle = config.unlock_idle();
        Ok(Self {
            config,
            db: Database::disabled(),
            unlocks: UnlockRegistry::new(unlock_idle),
            bridge,
        })
    }

    pub async fn shutdown(&self) {
        self.unlocks.lock_all();
        self.db.close().await;
    }
}
