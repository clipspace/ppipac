use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Result;
use serde_json::json;
use tokio::sync::{broadcast, Mutex as AsyncMutex, OwnedMutexGuard, RwLock};

use crate::auth::{AuthService, UnlockEvent, UnlockRegistry};
use crate::bridge::BridgeClient;
use crate::config::Config;
use crate::db::Database;
use crate::engine::{OwnedServices, RuleEngine};
use crate::error::AppError;
use crate::models::{DeliveryStatus, InstanceSettings, Source, StorageMode, User};
use crate::search::SearchIndexRegistry;
use crate::storage::{StorageManager, UserStorage};
use crate::ws::WsHub;

/// How long a receipt that arrives before its message row (or before the send
/// response assigns the remote id) waits for that row to appear.
pub const PENDING_RECEIPT_TTL: Duration = Duration::from_secs(120);
/// Bound on remembered unmatched receipts per bridge account (and for the
/// legacy account-less WhatsApp scope). Oldest entries are evicted first.
const PENDING_RECEIPTS_PER_ACCOUNT: usize = 512;

/// One unmatched receipt waiting for its remote message id to be stored.
#[derive(Debug, Clone)]
pub struct PendingReceipt {
    pub chat_remote_id: String,
    pub status: DeliveryStatus,
    pub timestamp: String,
    /// Reader identities for this remote id: `(user_remote_id, timestamp)`.
    pub readers: Vec<(String, Option<String>)>,
    expires_at: Instant,
}

/// Bounded, TTL-scoped pending receipt registry keyed by
/// `(account_id, remote_message_id)`.
#[derive(Debug, Default)]
pub struct PendingReceiptRegistry {
    entries: HashMap<(Option<uuid::Uuid>, String), PendingReceipt>,
}

impl PendingReceiptRegistry {
    fn prune(&mut self, now: Instant) {
        self.entries.retain(|_, entry| entry.expires_at > now);
    }

    pub fn remember(
        &mut self,
        account_id: Option<uuid::Uuid>,
        remote_id: String,
        chat_remote_id: String,
        status: DeliveryStatus,
        timestamp: String,
        readers: Vec<(String, Option<String>)>,
        now: Instant,
    ) {
        self.prune(now);
        let expires_at = now + PENDING_RECEIPT_TTL;
        let key = (account_id, remote_id);
        if let Some(existing) = self.entries.get_mut(&key) {
            // Keep the furthest status for out-of-order receipts; a lower
            // status arriving later never downgrades a pending receipt.
            if status.rank() > existing.status.rank() {
                existing.status = status;
                existing.timestamp = timestamp;
            }
            if status == DeliveryStatus::Read {
                for reader in readers {
                    if !existing.readers.iter().any(|(id, _)| id == &reader.0) {
                        existing.readers.push(reader);
                    }
                }
            }
            existing.chat_remote_id = chat_remote_id;
            existing.expires_at = expires_at;
            return;
        }
        let per_account = self
            .entries
            .keys()
            .filter(|(id, _)| *id == account_id)
            .count();
        if per_account >= PENDING_RECEIPTS_PER_ACCOUNT {
            let oldest = self
                .entries
                .iter()
                .filter(|((id, _), _)| *id == account_id)
                .min_by_key(|(_, entry)| entry.expires_at)
                .map(|(key, _)| key.clone());
            if let Some(oldest) = oldest {
                self.entries.remove(&oldest);
            }
        }
        self.entries.insert(
            key,
            PendingReceipt {
                chat_remote_id,
                status,
                timestamp,
                readers,
                expires_at,
            },
        );
    }

    pub fn take(
        &mut self,
        account_id: Option<uuid::Uuid>,
        remote_id: &str,
        now: Instant,
    ) -> Option<PendingReceipt> {
        self.prune(now);
        self.entries.remove(&(account_id, remote_id.to_owned()))
    }

    #[cfg(test)]
    fn len_for(&mut self, account_id: Option<uuid::Uuid>, now: Instant) -> usize {
        self.prune(now);
        self.entries
            .keys()
            .filter(|(id, _)| *id == account_id)
            .count()
    }
}

pub(crate) fn remember_pending_receipt_entry(
    pending: &Mutex<PendingReceiptRegistry>,
    account_id: Option<uuid::Uuid>,
    remote_id: String,
    chat_remote_id: String,
    status: DeliveryStatus,
    timestamp: String,
    readers: Vec<(String, Option<String>)>,
) {
    let now = Instant::now();
    match pending.lock() {
        Ok(mut guard) => guard.remember(
            account_id,
            remote_id,
            chat_remote_id,
            status,
            timestamp,
            readers,
            now,
        ),
        Err(poisoned) => poisoned.into_inner().remember(
            account_id,
            remote_id,
            chat_remote_id,
            status,
            timestamp,
            readers,
            now,
        ),
    }
}

pub(crate) fn take_pending_receipt_entry(
    pending: &Mutex<PendingReceiptRegistry>,
    account_id: Option<uuid::Uuid>,
    remote_id: &str,
) -> Option<PendingReceipt> {
    let now = Instant::now();
    match pending.lock() {
        Ok(mut guard) => guard.take(account_id, remote_id, now),
        Err(poisoned) => poisoned.into_inner().take(account_id, remote_id, now),
    }
}

/// RAII guard returned by [`AppState::acquire_send_gate`]. Dropping the async
/// mutex guard before removing the map entry keeps the strong-count cleanup
/// check accurate.
pub struct SendGate<'a> {
    state: &'a AppState,
    chat_id: uuid::Uuid,
    client_id: String,
    lock: Option<Arc<AsyncMutex<()>>>,
    guard: Option<OwnedMutexGuard<()>>,
}

impl Drop for SendGate<'_> {
    fn drop(&mut self) {
        self.guard.take();
        if let Some(lock) = self.lock.take() {
            self.state
                .release_send_client_lock(self.chat_id, &self.client_id, &lock);
        }
    }
}

/// Shared application state. Cloned as an `Arc`, so individual handles are
/// cheap to move into Axum handlers.
pub struct AppState {
    pub config: Config,
    /// Random id for this server process; persisted with pairing rows so a
    /// restart can reconcile an old pairing socket against the live sidecar.
    pub boot_id: uuid::Uuid,
    pub db: Arc<Database>,
    pub unlocks: Arc<UnlockRegistry>,
    pub auth: Arc<AuthService>,
    pub storage: Arc<StorageManager>,
    /// Per-user in-memory full-text indexes. Dropped on lock.
    pub search: Arc<SearchIndexRegistry>,
    pub bridge: BridgeClient,
    pub bridge_chat: BridgeClient,
    pub bridge_meta: BridgeClient,
    pub bridge_snapchat: BridgeClient,
    pub ws: WsHub,
    /// Decrypted rule cache and bounded action retry queue.
    pub rules: Arc<RuleEngine>,
    /// Runtime copy of the singleton instance row. Updated by setup and PATCH.
    pub instance: Arc<RwLock<InstanceSettings>>,
    /// Wakes the scheduler immediately on unlock instead of waiting a tick.
    pub scheduler_wake: Arc<tokio::sync::Notify>,
    /// Lobby copies held for accounts whose vault is locked.
    pub local: Arc<crate::local::LocalQueue>,
    /// Firebase Cloud Messaging sender, when a service account is configured.
    pub fcm: Option<Arc<crate::push::Fcm>>,
    /// Coalesced push delivery (ntfy + FCM) with per-chat rate limiting.
    pub push: crate::push::PushDispatcher,
    /// Short-lived per-bridge directory-search results for "New chat".
    pub directory_cache: Arc<std::sync::Mutex<crate::directory::DirectoryCache>>,
    /// Short-lived per-user local direct-chat snapshots for "New chat".
    pub local_directory_cache: Arc<std::sync::Mutex<crate::directory::LocalDirectoryCache>>,
    /// Per-account locks covering credentials read-modify-write (login persist
    /// vs. rotated-session update), so version CAS cannot race itself.
    pub account_credentials_locks: Arc<Mutex<HashMap<uuid::Uuid, Arc<AsyncMutex<()>>>>>,
    /// Per-account single-flight gates for lazy session self-heal on send.
    /// Concurrent sends that hit an inactive bridge session serialize here so
    /// only one start request reaches the bridge.
    pub account_session_locks: Arc<Mutex<HashMap<uuid::Uuid, Arc<AsyncMutex<()>>>>>,
    /// Per-(chat, client_id) single-flight gates for outgoing sends. A retry
    /// waits for the original request's dispatch to finish so both callers
    /// observe the same row and only one bridge call runs; a dead/cancelled
    /// request releases the gate and the next retry reclaims the pending row.
    pub send_client_locks: Arc<Mutex<HashMap<(uuid::Uuid, String), Arc<AsyncMutex<()>>>>>,
    /// Last self-heal start attempt per account and whether it made the
    /// session ready, so a burst of concurrent sends shares one start result.
    pub account_session_attempts: Arc<Mutex<HashMap<uuid::Uuid, (Instant, bool)>>>,
    /// Per-(media, width) single-flight gates for thumbnail variant generation,
    /// so concurrent image requests do not decode the original repeatedly.
    pub thumbnail_variant_locks: Arc<Mutex<HashMap<(uuid::Uuid, u32), Arc<AsyncMutex<()>>>>>,
    /// Global bound on simultaneous thumbnail decode/encode work (`spawn_blocking`
    /// jobs) so a burst of chat bubbles cannot exhaust CPU or memory.
    pub thumbnail_generation_semaphore: Arc<tokio::sync::Semaphore>,
    /// Per-user vault backup runtime: upload locks, change watches and cached
    /// Google access tokens (never persisted).
    pub backup: Arc<crate::backup::BackupRuntime>,
    /// Generations for delayed WhatsApp disconnect grace timers. Every newer
    /// status bumps the generation so a stale timer cannot flip the state.
    pub whatsapp_disconnect_generations: Arc<Mutex<HashMap<uuid::Uuid, u64>>>,
    /// Per-user single-flight gates for pairing start/refresh/stop so a burst
    /// of client retries cannot open competing pairing sockets.
    pub whatsapp_pairing_locks: Arc<Mutex<HashMap<uuid::Uuid, Arc<AsyncMutex<()>>>>>,
    /// Last explicit pairing-refresh instant per user.
    pub whatsapp_pairing_last_refresh: Arc<Mutex<HashMap<uuid::Uuid, Instant>>>,
    /// Bounded TTL receipts that arrived before their message row / remote id.
    pending_receipts: Arc<Mutex<PendingReceiptRegistry>>,
    /// Voice-note transcription runtime (provider, semaphore, single-flight).
    pub stt: Arc<crate::stt::SttService>,
}

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState")
            .field("config", &self.config)
            .field("db", &"<database>")
            .field("unlocks", &self.unlocks)
            .field("auth", &self.auth)
            .field("storage", &"<storage>")
            .field("search", &self.search)
            .field("bridge", &self.bridge)
            .field("bridge_chat", &self.bridge_chat)
            .field("bridge_meta", &self.bridge_meta)
            .field("bridge_snapchat", &self.bridge_snapchat)
            .field("ws", &self.ws)
            .field("rules", &self.rules)
            .field("instance", &"<instance>")
            .field("pending_receipts", &"<pending>")
            .field("stt", &"<stt>")
            .finish()
    }
}

impl AppState {
    pub async fn new(config: Config) -> Result<Self> {
        config.ensure_data_dirs()?;
        crate::backup::cleanup_stale_temp(&config.data_dir);

        let db = Arc::new(Database::connect(&config).await?);
        crate::backup::restore::recover(&db, &config.data_dir).await?;
        let instance = Arc::new(RwLock::new(db.get_instance().await?));

        let (unlock_events, _) = broadcast::channel(256);
        let unlocks = Arc::new(UnlockRegistry::new(config.unlock_idle(), unlock_events));
        unlocks.spawn_reaper();

        let backup = Arc::new(crate::backup::BackupRuntime::new());
        let storage = Arc::new(StorageManager::new(config.data_dir.clone()));
        storage.set_remote(Arc::new(crate::backup::offload::Fetcher::new(
            config.clone(),
            Arc::clone(&db),
            Arc::clone(&backup),
        )));
        let bridge = BridgeClient::new(&config.bridge_url, &config.bridge_token)?;
        let bridge_chat = BridgeClient::new(&config.bridge_chat_url, &config.bridge_token_chat)?;
        let bridge_meta = BridgeClient::new(&config.bridge_meta_url, &config.bridge_token_meta)?;
        let bridge_snapchat =
            BridgeClient::new(&config.bridge_snapchat_url, &config.bridge_token_snapchat)?;
        let auth = Arc::new(AuthService::new(
            Arc::clone(&db),
            config.clone(),
            Arc::clone(&unlocks),
            Arc::clone(&instance),
        ));
        let ws = WsHub::new(1024);
        let search = Arc::new(SearchIndexRegistry::new(config.search_index_max_messages));
        let pending_receipts = Arc::new(Mutex::new(PendingReceiptRegistry::default()));
        let rules = Arc::new(RuleEngine::new(config.rules_timeout_ms));
        rules.spawn_retry_worker(
            Arc::clone(&db),
            Arc::clone(&storage),
            Arc::clone(&unlocks),
            OwnedServices::new(
                Arc::clone(&db),
                ws.clone(),
                Arc::clone(&search),
                bridge.clone(),
                bridge_chat.clone(),
                bridge_meta.clone(),
                bridge_snapchat.clone(),
                Arc::clone(&pending_receipts),
            ),
        );
        let scheduler_enabled = config.scheduler_enabled;
        let fcm = match config.fcm_service_account.as_deref() {
            Some(path) => match crate::push::Fcm::from_file(path) {
                Ok(fcm) => {
                    tracing::info!(project = fcm.project_id(), "Firebase push configured");
                    Some(Arc::new(fcm))
                }
                Err(error) => {
                    tracing::warn!(%error, "FCM disabled; fix FCM_SERVICE_ACCOUNT");
                    None
                }
            },
            None => None,
        };

        let push = crate::push::PushDispatcher::new(config.clone(), Arc::clone(&db), fcm.clone());
        let stt = Arc::new(crate::stt::SttService::new(config.stt.clone())?);
        tracing::info!(
            provider = stt.config().provider.as_str(),
            ready = stt.config().provider_ready(),
            "voice transcription configuration loaded"
        );
        let local_db = Arc::clone(&db);
        let state = Self {
            config,
            boot_id: uuid::Uuid::new_v4(),
            db,
            unlocks,
            auth,
            storage,
            search,
            bridge,
            bridge_chat,
            bridge_meta,
            bridge_snapchat,
            ws,
            rules,
            instance,
            scheduler_wake: Arc::new(tokio::sync::Notify::new()),
            local: Arc::new(crate::local::LocalQueue::new(local_db)),
            fcm,
            push,
            directory_cache: Arc::new(std::sync::Mutex::new(
                crate::directory::DirectoryCache::new(),
            )),
            local_directory_cache: Arc::new(std::sync::Mutex::new(
                crate::directory::LocalDirectoryCache::new(),
            )),
            account_credentials_locks: Arc::new(Mutex::new(HashMap::new())),
            account_session_locks: Arc::new(Mutex::new(HashMap::new())),
            send_client_locks: Arc::new(Mutex::new(HashMap::new())),
            account_session_attempts: Arc::new(Mutex::new(HashMap::new())),
            thumbnail_variant_locks: Arc::new(Mutex::new(HashMap::new())),
            thumbnail_generation_semaphore: Arc::new(tokio::sync::Semaphore::new(
                crate::api::THUMBNAIL_GENERATION_CONCURRENCY,
            )),
            backup,
            whatsapp_disconnect_generations: Arc::new(Mutex::new(HashMap::new())),
            whatsapp_pairing_locks: Arc::new(Mutex::new(HashMap::new())),
            whatsapp_pairing_last_refresh: Arc::new(Mutex::new(HashMap::new())),
            pending_receipts,
            stt,
        };
        state.spawn_unlock_listener();
        state.spawn_plain_name_catch_up().await?;
        state.spawn_plain_poll_heal().await?;
        if scheduler_enabled {
            crate::scheduler::spawn(&state);
        }
        if state.config.backup_worker_enabled {
            crate::backup::spawn(&state);
        }
        Ok(state)
    }

    /// A second handle over the same components. The scheduler owns one so it
    /// shares the database, unlock registry, storage manager and WebSocket hub
    /// with the HTTP handlers without needing a cyclic `Arc<AppState>`.
    #[must_use]
    pub(crate) fn detached(&self) -> Self {
        Self {
            config: self.config.clone(),
            boot_id: self.boot_id,
            db: Arc::clone(&self.db),
            unlocks: Arc::clone(&self.unlocks),
            auth: Arc::clone(&self.auth),
            storage: Arc::clone(&self.storage),
            search: Arc::clone(&self.search),
            bridge: self.bridge.clone(),
            bridge_chat: self.bridge_chat.clone(),
            bridge_meta: self.bridge_meta.clone(),
            bridge_snapchat: self.bridge_snapchat.clone(),
            ws: self.ws.clone(),
            rules: Arc::clone(&self.rules),
            instance: Arc::clone(&self.instance),
            scheduler_wake: Arc::clone(&self.scheduler_wake),
            local: Arc::clone(&self.local),
            fcm: self.fcm.clone(),
            push: self.push.clone(),
            directory_cache: Arc::clone(&self.directory_cache),
            local_directory_cache: Arc::clone(&self.local_directory_cache),
            account_credentials_locks: Arc::clone(&self.account_credentials_locks),
            account_session_locks: Arc::clone(&self.account_session_locks),
            send_client_locks: Arc::clone(&self.send_client_locks),
            account_session_attempts: Arc::clone(&self.account_session_attempts),
            thumbnail_variant_locks: Arc::clone(&self.thumbnail_variant_locks),
            thumbnail_generation_semaphore: Arc::clone(&self.thumbnail_generation_semaphore),
            backup: Arc::clone(&self.backup),
            whatsapp_disconnect_generations: Arc::clone(&self.whatsapp_disconnect_generations),
            whatsapp_pairing_locks: Arc::clone(&self.whatsapp_pairing_locks),
            whatsapp_pairing_last_refresh: Arc::clone(&self.whatsapp_pairing_last_refresh),
            pending_receipts: Arc::clone(&self.pending_receipts),
            stt: Arc::clone(&self.stt),
        }
    }

    /// Shared pending-receipt registry for receipt handlers and rule-forward
    /// sends without holding full `AppState`.
    pub(crate) fn pending_receipts(&self) -> &Mutex<PendingReceiptRegistry> {
        self.pending_receipts.as_ref()
    }

    #[cfg(test)]
    pub fn pending_receipt_count(&self, account_id: Option<uuid::Uuid>) -> usize {
        let now = Instant::now();
        match self.pending_receipts.lock() {
            Ok(mut guard) => guard.len_for(account_id, now),
            Err(poisoned) => poisoned.into_inner().len_for(account_id, now),
        }
    }

    /// Serialize credentials read-modify-write for one account. The returned
    /// handle is shared for the process lifetime; callers hold its async lock
    /// across the read, version check and write. Entries are intentionally not
    /// evicted: removing one while another caller holds its clone would hand a
    /// second mutex for the same account, breaking mutual exclusion. The map is
    /// bounded by the number of accounts created/seen by this process.
    pub async fn account_credentials_lock(&self, account_id: uuid::Uuid) -> Arc<AsyncMutex<()>> {
        let mut locks = match self.account_credentials_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry(account_id)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    /// Single-flight gate for one account's lazy session self-heal. Same
    /// lifetime rule as [`Self::account_credentials_lock`]: entries are never
    /// evicted while a caller may hold a clone, bounded by seen accounts.
    pub async fn account_session_lock(&self, account_id: uuid::Uuid) -> Arc<AsyncMutex<()>> {
        let mut locks = match self.account_session_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry(account_id)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    /// Per-user pairing gate shared by start/refresh/stop/event handlers.
    pub async fn whatsapp_pairing_lock(&self, user_id: uuid::Uuid) -> Arc<AsyncMutex<()>> {
        let mut locks = match self.whatsapp_pairing_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry(user_id)
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    /// Per-`(chat, client_id)` send gate shared by every duplicate HTTP send.
    /// Callers take the returned guard for the whole request (lookup, claim
    /// and bridge dispatch); releasing drops entries nobody is waiting on.
    pub async fn acquire_send_gate(&self, chat_id: uuid::Uuid, client_id: &str) -> SendGate<'_> {
        let lock = self.send_client_lock(chat_id, client_id);
        let guard = lock.clone().lock_owned().await;
        SendGate {
            state: self,
            chat_id,
            client_id: client_id.to_owned(),
            lock: Some(lock),
            guard: Some(guard),
        }
    }

    fn send_client_lock(&self, chat_id: uuid::Uuid, client_id: &str) -> Arc<AsyncMutex<()>> {
        let mut locks = match self.send_client_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry((chat_id, client_id.to_owned()))
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    fn release_send_client_lock(
        &self,
        chat_id: uuid::Uuid,
        client_id: &str,
        lock: &Arc<AsyncMutex<()>>,
    ) {
        let key = (chat_id, client_id.to_owned());
        let mut locks = match self.send_client_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let remove = locks.get(&key).is_some_and(|existing| {
            Arc::ptr_eq(existing, lock) && Arc::strong_count(existing) == 2
        });
        if remove {
            locks.remove(&key);
        }
    }

    /// Recent self-heal result for this account: `Some(true)` means a start
    /// just succeeded (retry the send), `Some(false)` means a start just
    /// failed (surface the error without hammering the bridge). `None` means
    /// expired or never attempted.
    pub fn account_session_recent_attempt(&self, account_id: uuid::Uuid) -> Option<bool> {
        let attempts = match self.account_session_attempts.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        attempts.get(&account_id).and_then(|(at, ready)| {
            (at.elapsed() < std::time::Duration::from_secs(3)).then_some(*ready)
        })
    }

    pub fn record_account_session_attempt(&self, account_id: uuid::Uuid, ready: bool) {
        let mut attempts = match self.account_session_attempts.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        attempts.insert(account_id, (Instant::now(), ready));
    }

    /// Forget a cached self-heal result after an explicit user stop/logout/
    /// delete/start or a bridge disconnect, so the next send re-evaluates.
    pub fn clear_account_session_attempt(&self, account_id: uuid::Uuid) {
        let mut attempts = match self.account_session_attempts.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        attempts.remove(&account_id);
    }

    /// Single-flight gate for generating one `(media, width)` thumbnail
    /// variant. Callers take a clone and call [`Self::release_thumbnail_variant_lock`]
    /// after the generation guard is dropped so idle entries do not accumulate.
    pub async fn thumbnail_variant_lock(
        &self,
        media_id: uuid::Uuid,
        width: u32,
    ) -> Arc<AsyncMutex<()>> {
        let mut locks = match self.thumbnail_variant_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        locks
            .entry((media_id, width))
            .or_insert_with(|| Arc::new(AsyncMutex::new(())))
            .clone()
    }

    /// Drop the map entry once the last caller for this `(media, width)` is
    /// done. Strong count `2` means only the map and this finishing caller
    /// remain (no waiters / concurrent lock holders).
    pub fn release_thumbnail_variant_lock(
        &self,
        media_id: uuid::Uuid,
        width: u32,
        lock: &Arc<AsyncMutex<()>>,
    ) {
        let key = (media_id, width);
        let mut locks = match self.thumbnail_variant_locks.lock() {
            Ok(guard) => guard,
            Err(poisoned) => poisoned.into_inner(),
        };
        let remove = locks.get(&key).is_some_and(|existing| {
            Arc::ptr_eq(existing, lock) && Arc::strong_count(existing) == 2
        });
        if remove {
            locks.remove(&key);
        }
    }

    /// Drop one user's cached local directory snapshot after creating a chat.
    pub fn invalidate_local_directory(&self, user_id: uuid::Uuid) {
        if let Ok(mut cache) = self.local_directory_cache.lock() {
            cache.invalidate(user_id);
        }
    }

    /// Route an account or source to its bridge sidecar.
    #[must_use]
    pub const fn bridge_for(&self, source: Source) -> &BridgeClient {
        match source {
            Source::Whatsapp => &self.bridge,
            Source::Telegram | Source::Discord | Source::Slack | Source::Matrix => {
                &self.bridge_chat
            }
            Source::Instagram | Source::Facebook => &self.bridge_meta,
            Source::Snapchat => &self.bridge_snapchat,
            // SMS and local rooms never route through a bridge.
            Source::Sms | Source::Local => &self.bridge_chat,
        }
    }

    /// A plain vault never unlocks, so a rename it missed (the server stopped
    /// midway) is caught up on at startup.
    async fn spawn_plain_name_catch_up(&self) -> Result<(), AppError> {
        let mut users = self.db.list_users().await?;
        users.retain(|user| user.storage_mode == StorageMode::Plain);
        if users.is_empty() {
            return Ok(());
        }
        let app = self.detached();
        tokio::spawn(async move {
            for user in users {
                crate::local::refresh_names(&app, &user).await;
            }
        });
        Ok(())
    }

    /// Repair stale native poll state (old WhatsApp polls falsely closed or
    /// expired) at startup for plain vaults; encrypted vaults heal on unlock.
    async fn spawn_plain_poll_heal(&self) -> Result<(), AppError> {
        let mut users = self.db.list_users().await?;
        users.retain(|user| user.storage_mode == StorageMode::Plain);
        if users.is_empty() {
            return Ok(());
        }
        let app = self.detached();
        tokio::spawn(async move {
            for user in users {
                if let Ok(storage) = app.storage_for(&user).await {
                    crate::api::heal_stale_polls(&app, user.id, &storage).await;
                }
            }
        });
        Ok(())
    }

    /// React to vault lock/unlock by dropping cached per-user handles, stopping
    /// the bridge session (which holds plaintext), and telling the UI.
    fn spawn_unlock_listener(&self) {
        let mut events = self.unlocks.subscribe();
        let storage = Arc::clone(&self.storage);
        let rules = Arc::clone(&self.rules);
        let search = Arc::clone(&self.search);
        let db = Arc::clone(&self.db);
        let unlocks = Arc::clone(&self.unlocks);
        let bridge = self.bridge.clone();
        let ws = self.ws.clone();
        let scheduler_wake = Arc::clone(&self.scheduler_wake);
        // A detached handle shares every component; the unlock listener needs it
        // to replay lobby copies into a vault that just opened.
        let app = Arc::new(self.detached());

        tokio::spawn(async move {
            loop {
                match events.recv().await {
                    Ok(UnlockEvent::Locked(user_id)) => {
                        search.drop_user(user_id).await;
                        storage.invalidate(user_id).await;
                        rules.invalidate(user_id).await;
                        if let Ok(mut cache) = app.local_directory_cache.lock() {
                            cache.invalidate(user_id);
                        }
                        if let Err(error) = bridge.stop_session(user_id).await {
                            tracing::debug!(
                                kind = %bridge_error_kind(&error),
                                "could not stop bridge session after lock"
                            );
                        }
                        ws.broadcast(user_id, json!({"type": "vault.locked", "data": {}}));
                    }
                    Ok(UnlockEvent::Unlocked(user_id)) => {
                        app.backup.wake_worker();
                        let auto_move_state = Arc::clone(&app);
                        tokio::spawn(async move {
                            crate::backup::server_backup::auto_move_after_unlock(
                                &auto_move_state,
                                user_id,
                            )
                            .await;
                        });
                        if let Err(error) = db.requeue_blocked_scheduled(user_id).await {
                            tracing::debug!(
                                error = %error,
                                "could not requeue scheduled messages after unlock"
                            );
                        }
                        scheduler_wake.notify_waiters();
                        if let Ok(Some(user)) = app.db.find_user_by_id(user_id).await {
                            crate::local::flush_inbox(&app, &user).await;
                            // Beeper-style user sessions live only while the
                            // vault is open; reconnect them after a restart.
                            let resume_state = Arc::new(app.detached());
                            let resume_user = user.clone();
                            let names_state = Arc::clone(&resume_state);
                            let names_user = user.clone();
                            tokio::spawn(async move {
                                crate::api::resume_accounts(&resume_state, &resume_user).await;
                            });
                            // Heal stale native poll state (falsely closed or
                            // expired WhatsApp polls) now that the vault is
                            // open, then notify connected clients to reopen.
                            let heal_state = Arc::new(app.detached());
                            let heal_user = user.clone();
                            tokio::spawn(async move {
                                if let Ok(storage) = heal_state.storage_for(&heal_user).await {
                                    crate::api::heal_stale_polls(
                                        &heal_state,
                                        heal_user.id,
                                        &storage,
                                    )
                                    .await;
                                }
                            });
                            // On its own: catching up on names must not hold
                            // back the reconnect above.
                            tokio::spawn(async move {
                                crate::local::refresh_names(&names_state, &names_user).await;
                            });
                        }
                        ws.broadcast(user_id, json!({"type": "vault.unlocked", "data": {}}));
                        // Warm the index while the DEK is in memory. This is
                        // best effort: the first search falls back to a scan if
                        // the build cannot start or finish.
                        let storage = Arc::clone(&storage);
                        let search = Arc::clone(&search);
                        let db = Arc::clone(&db);
                        let unlocks = Arc::clone(&unlocks);
                        tokio::spawn(async move {
                            let Ok(Some(user)) = db.find_user_by_id(user_id).await else {
                                return;
                            };
                            let key = match user.storage_mode {
                                StorageMode::Plain => None,
                                StorageMode::Encrypted => match unlocks.key(user_id) {
                                    Some(key) => Some(key),
                                    None => return,
                                },
                            };
                            match storage.open(&user, key).await {
                                Ok(storage) => search.prefetch(user_id, storage).await,
                                Err(error) => tracing::debug!(
                                    %user_id,
                                    error = %error,
                                    "could not open storage to warm search index"
                                ),
                            }
                        });
                    }
                    Ok(UnlockEvent::InboxWaiting(user_id)) => {
                        if let Ok(Some(user)) = app.db.find_user_by_id(user_id).await {
                            crate::local::flush_inbox(&app, &user).await;
                            // A late copy may still carry an older name.
                            let names_state = app.detached();
                            tokio::spawn(async move {
                                crate::local::refresh_names(&names_state, &user).await;
                            });
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => {}
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        });
    }

    /// Open a user's storage, requiring the in-memory DEK for encrypted users.
    pub async fn storage_for(&self, user: &User) -> Result<Arc<UserStorage>, AppError> {
        match user.storage_mode {
            StorageMode::Plain => self.storage.open_plain(user).await,
            StorageMode::Encrypted => {
                let key = self
                    .unlocks
                    .key(user.id)
                    .ok_or_else(|| AppError::locked("vault is locked; unlock to continue"))?;
                self.storage.open(user, Some(key)).await
            }
        }
    }

    pub async fn shutdown(&self) {
        self.unlocks.lock_all();
        self.rules.clear().await;
        self.search.clear().await;
        self.storage.clear().await;
        self.db.close().await;
    }
}

fn bridge_error_kind(error: &crate::bridge::BridgeError) -> &'static str {
    match error {
        crate::bridge::BridgeError::Config(_) => "config",
        crate::bridge::BridgeError::Transport(_) => "transport",
        crate::bridge::BridgeError::Status { .. } => "status",
        crate::bridge::BridgeError::Rejected { .. } => "rejected",
    }
}

#[cfg(test)]
mod pending_receipt_tests {
    use super::*;

    #[test]
    fn pending_receipts_merge_out_of_order_expire_and_stay_bounded() {
        let now = Instant::now();
        let mut registry = PendingReceiptRegistry::default();
        let account = Some(uuid::Uuid::new_v4());

        registry.remember(
            account,
            "m1".to_owned(),
            "chat".to_owned(),
            DeliveryStatus::Sent,
            "t1".to_owned(),
            Vec::new(),
            now,
        );
        registry.remember(
            account,
            "m1".to_owned(),
            "chat".to_owned(),
            DeliveryStatus::Delivered,
            "t2".to_owned(),
            Vec::new(),
            now,
        );
        // A late lower status must not downgrade the remembered receipt.
        registry.remember(
            account,
            "m1".to_owned(),
            "chat".to_owned(),
            DeliveryStatus::Sent,
            "t3".to_owned(),
            Vec::new(),
            now,
        );
        let taken = registry.take(account, "m1", now).expect("pending receipt");
        assert_eq!(taken.status, DeliveryStatus::Delivered);
        assert_eq!(taken.timestamp, "t2");
        assert_eq!(taken.chat_remote_id, "chat");
        assert!(registry.take(account, "m1", now).is_none());

        registry.remember(
            account,
            "expired".to_owned(),
            "chat".to_owned(),
            DeliveryStatus::Sent,
            "t".to_owned(),
            Vec::new(),
            now,
        );
        assert!(registry
            .take(
                account,
                "expired",
                now + PENDING_RECEIPT_TTL + Duration::from_secs(1)
            )
            .is_none());

        for index in 0..=PENDING_RECEIPTS_PER_ACCOUNT {
            registry.remember(
                account,
                format!("bounded-{index}"),
                "chat".to_owned(),
                DeliveryStatus::Sent,
                "t".to_owned(),
                Vec::new(),
                now + Duration::from_millis(u64::try_from(index).unwrap_or(0)),
            );
        }
        assert_eq!(
            registry.len_for(account, now + Duration::from_secs(1)),
            PENDING_RECEIPTS_PER_ACCOUNT
        );
        assert!(registry
            .take(account, "bounded-0", now + Duration::from_secs(1))
            .is_none());
        assert!(registry
            .take(account, "bounded-1", now + Duration::from_secs(1))
            .is_some());

        let other = Some(uuid::Uuid::new_v4());
        registry.remember(
            other,
            "scoped".to_owned(),
            "chat".to_owned(),
            DeliveryStatus::Delivered,
            "t".to_owned(),
            Vec::new(),
            now,
        );
        assert!(registry.take(account, "scoped", now).is_none());
        assert!(registry.take(other, "scoped", now).is_some());
    }
}
