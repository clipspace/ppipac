//! Authentication, client-generated vaults, and the in-memory unlock registry.
//!
//! The account password authenticates a device. A separate PIN, known only to
//! the client, derives the KEK that wraps the DEK. The server stores the vault
//! verbatim, verifies a submitted DEK with a constant-time HMAC check, and keeps
//! the DEK in memory only while the user is unlocked.
//!
//! This is encryption at rest, not end-to-end encryption. See docs/SECURITY.md.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use argon2::password_hash::{
    rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tokio::sync::{broadcast, Mutex as AsyncMutex, RwLock as AsyncRwLock};
use url::Url;
use uuid::Uuid;

use crate::config::Config;
use crate::crypto::{self, UserKey};
use crate::db::Database;
use crate::error::AppError;
use crate::models::{now, now_ms, InstanceSettings, User, UserRole, Vault};
use crate::storage::{self, UserPaths};

const TOKEN_PREFIX: &str = "pp_";
const PASSWORD_MIN: usize = 8;
const PASSWORD_MAX: usize = 256;
const VERIFIER_LEN: usize = 32;
const SALT_LEN: usize = 16;
const WRAPPED_DEK_MIN: usize = crypto::NONCE_LEN + crypto::KEY_LEN + crypto::TAG_LEN;

/// Hash an account password with Argon2id in PHC string format.
///
/// 64 MiB, three iterations, one lane. This is deliberately expensive; the
/// account password and the vault PIN are separate secrets.
pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    let salt = SaltString::generate(&mut OsRng);
    password_hasher()
        .hash_password(password.as_bytes(), &salt)
        .map(|hash| hash.to_string())
}

/// Check a password against a stored PHC hash. Returns false for malformed
/// hashes rather than leaking the parsing error to callers.
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(stored_hash) else {
        return false;
    };
    password_hasher()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

fn password_hasher() -> Argon2<'static> {
    // The parameters are fixed for the password hash. The vault KDF parameters
    // are client-chosen and stored in vault.json; the server never derives the
    // KEK.
    let params = Params::new(65_536, 3, 1, Some(32)).expect("valid Argon2 parameters");
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
}

/* ------------------------------------------------------------------------- */
/* Unlock registry                                                           */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UnlockEvent {
    Locked(Uuid),
    Unlocked(Uuid),
    /// Something was queued for a vault that opened in the meantime.
    InboxWaiting(Uuid),
}

struct UnlockedKey {
    dek: UserKey,
    last_used: Instant,
    /// Per-user idle window. `None` means the account turned auto-lock off;
    /// the registry default only applies until the preference is applied.
    idle_timeout: Option<Duration>,
}

/// Process-wide set of unlocked users. Never persisted.
pub struct UnlockRegistry {
    entries: RwLock<HashMap<Uuid, UnlockedKey>>,
    /// Vaults taken away for a moment by [`Self::suspend`].
    suspended: std::sync::Mutex<HashSet<Uuid>>,
    idle_timeout: Duration,
    events: broadcast::Sender<UnlockEvent>,
}

impl std::fmt::Debug for UnlockRegistry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let count = self.entries.read().map_or(0, |map| map.len());
        f.debug_struct("UnlockRegistry")
            .field("unlocked_users", &count)
            .field("idle_timeout", &self.idle_timeout)
            .finish_non_exhaustive()
    }
}

/// True when this entry has an idle limit and has passed it. `None` means the
/// account disabled auto-lock, so only an explicit lock ends the session.
fn expired(entry: &UnlockedKey) -> bool {
    entry
        .idle_timeout
        .is_some_and(|timeout| entry.last_used.elapsed() > timeout)
}

impl UnlockRegistry {
    pub fn new(idle_timeout: Duration, events: broadcast::Sender<UnlockEvent>) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            suspended: std::sync::Mutex::default(),
            idle_timeout,
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<UnlockEvent> {
        self.events.subscribe()
    }

    fn write(&self) -> std::sync::RwLockWriteGuard<'_, HashMap<Uuid, UnlockedKey>> {
        self.entries
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn unlock(&self, user_id: Uuid, dek: UserKey) {
        self.write().insert(
            user_id,
            UnlockedKey {
                dek,
                last_used: Instant::now(),
                idle_timeout: Some(self.idle_timeout),
            },
        );
        let _ = self.events.send(UnlockEvent::Unlocked(user_id));
    }

    /// Test helper: insert a live key without broadcasting an unlock event.
    /// Tests that create plain-mode-equivalent fixtures use this so async
    /// unlock listeners do not race with direct storage inserts.
    #[cfg(test)]
    pub fn unlock_silent(&self, user_id: Uuid, dek: UserKey) {
        self.write().insert(
            user_id,
            UnlockedKey {
                dek,
                last_used: Instant::now(),
                idle_timeout: Some(self.idle_timeout),
            },
        );
    }

    /// Unlock an internal server-managed vault (the assistant) without an idle
    /// timeout. The key stays in memory for this process lifetime; only a
    /// shutdown/restart locks it.
    pub fn unlock_permanent(&self, user_id: Uuid, dek: UserKey) {
        self.write().insert(
            user_id,
            UnlockedKey {
                dek,
                last_used: Instant::now(),
                idle_timeout: None,
            },
        );
        let _ = self.events.send(UnlockEvent::Unlocked(user_id));
    }

    /// Ask for another inbox replay when the vault opened while an item was
    /// being queued: the replay triggered by that unlock may have missed it.
    pub fn nudge_inbox(&self, user_id: Uuid) {
        if self.peek_key(user_id).is_some() {
            let _ = self.events.send(UnlockEvent::InboxWaiting(user_id));
        }
    }

    /// Apply the account's `system.auto_lock_minutes` choice to a live vault.
    ///
    /// `None` disables the idle lock; the vault still locks on sign-out,
    /// explicit lock, or a server restart. The preference is read again on
    /// every unlock, so this only changes the current session.
    pub fn set_idle_timeout(&self, user_id: Uuid, timeout: Option<Duration>) {
        if let Some(entry) = self.write().get_mut(&user_id) {
            entry.idle_timeout = timeout;
        }
    }

    /// Idle window of a live vault: `None` when it is locked, `Some(None)`
    /// when the account disabled auto-lock. Used by the API tests.
    #[cfg(test)]
    #[must_use]
    pub fn idle_timeout_for(&self, user_id: Uuid) -> Option<Option<Duration>> {
        self.entries
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(&user_id)
            .map(|entry| entry.idle_timeout)
    }

    fn suspended(&self) -> std::sync::MutexGuard<'_, HashSet<Uuid>> {
        self.suspended
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Take the key away while the account's data is replaced, without
    /// telling anybody: the vault is not locked, it is back in a moment. Every
    /// call needs a [`Self::resume`]. `None` when the vault is locked.
    pub fn suspend(&self, user_id: Uuid) -> Option<UserKey> {
        self.peek_key(user_id)?;
        // Marked first, so that a lock from now on is noticed.
        self.suspended().insert(user_id);
        let entry = self.write().remove(&user_id);
        if entry.is_none() {
            self.suspended().remove(&user_id);
        }
        entry.map(|entry| entry.dek)
    }

    /// End a [`Self::suspend`] with the key that is right now. Does nothing
    /// but forget the old one when the user locked the vault meanwhile.
    /// Returns whether the vault is open.
    pub fn resume(&self, user_id: Uuid, dek: UserKey, idle_timeout: Option<Duration>) -> bool {
        if !self.suspended().remove(&user_id) {
            self.lock(user_id);
            return false;
        }
        self.unlock(user_id, dek);
        self.set_idle_timeout(user_id, idle_timeout);
        true
    }

    pub fn lock(&self, user_id: Uuid) {
        self.suspended().remove(&user_id);
        self.write().remove(&user_id);
        let _ = self.events.send(UnlockEvent::Locked(user_id));
    }

    pub fn lock_all(&self) {
        self.suspended().clear();
        let ids: Vec<Uuid> = {
            let mut entries = self.write();
            let ids = entries.keys().copied().collect();
            entries.clear();
            ids
        };
        for id in ids {
            let _ = self.events.send(UnlockEvent::Locked(id));
        }
    }

    pub fn is_unlocked(&self, user_id: Uuid) -> bool {
        let (unlocked, was_expired) = {
            let mut entries = self.write();
            let Some(entry) = entries.get_mut(&user_id) else {
                return false;
            };
            if expired(entry) {
                entries.remove(&user_id);
                (false, true)
            } else {
                entry.last_used = Instant::now();
                (true, false)
            }
        };
        if was_expired {
            let _ = self.events.send(UnlockEvent::Locked(user_id));
        }
        unlocked
    }

    /// Return a copy of the DEK for a user, refreshing the idle timer.
    pub fn key(&self, user_id: Uuid) -> Option<UserKey> {
        let (key, expired) = {
            let mut entries = self.write();
            let entry = entries.get_mut(&user_id)?;
            if expired(entry) {
                entries.remove(&user_id);
                (None, true)
            } else {
                entry.last_used = Instant::now();
                (Some(entry.dek.clone()), false)
            }
        };
        if expired {
            let _ = self.events.send(UnlockEvent::Locked(user_id));
        }
        key
    }

    /// Return a copy of the DEK without refreshing the idle timer.
    ///
    /// Background work (the scheduler) must never extend the unlock window.
    /// Expiry is still enforced and emits `Locked`, exactly like [`Self::key`].
    pub fn peek_key(&self, user_id: Uuid) -> Option<UserKey> {
        let (key, expired) = {
            let mut entries = self.write();
            let Some(entry) = entries.get(&user_id) else {
                return None;
            };
            if expired(entry) {
                entries.remove(&user_id);
                (None, true)
            } else {
                (Some(entry.dek.clone()), false)
            }
        };
        if expired {
            let _ = self.events.send(UnlockEvent::Locked(user_id));
        }
        key
    }

    /// Drop keys that have been idle for longer than the configured timeout.
    pub fn sweep(&self) {
        let now = Instant::now();
        let expired: Vec<Uuid> = {
            let mut entries = self.write();
            let expired: Vec<Uuid> = entries
                .iter()
                .filter(|(_, entry)| {
                    entry
                        .idle_timeout
                        .is_some_and(|timeout| now.duration_since(entry.last_used) > timeout)
                })
                .map(|(id, _)| *id)
                .collect();
            for id in &expired {
                entries.remove(id);
            }
            expired
        };
        for id in expired {
            let _ = self.events.send(UnlockEvent::Locked(id));
        }
    }

    /// Spawn the periodic reaper. The task lives for the process lifetime.
    pub fn spawn_reaper(self: &Arc<Self>) {
        let registry = Arc::clone(self);
        tokio::spawn(async move {
            let mut ticker = tokio::time::interval(Duration::from_secs(30));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                ticker.tick().await;
                registry.sweep();
            }
        });
    }
}

/* ------------------------------------------------------------------------- */
/* Rate limiting                                                             */
/* ------------------------------------------------------------------------- */

/// A small fixed-window limiter for login/register/unlock attempts.
pub struct RateLimiter {
    attempts: Mutex<HashMap<String, Vec<Instant>>>,
    max: usize,
    window: Duration,
}

impl std::fmt::Debug for RateLimiter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RateLimiter")
            .field("max", &self.max)
            .field("window", &self.window)
            .finish_non_exhaustive()
    }
}

impl RateLimiter {
    pub fn new(max: usize, window: Duration) -> Self {
        Self {
            attempts: Mutex::new(HashMap::new()),
            max,
            window,
        }
    }

    /// Returns `true` when the caller may proceed.
    pub fn check(&self, key: &str) -> bool {
        let now = Instant::now();
        let mut attempts = self
            .attempts
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let entries = attempts.entry(key.to_owned()).or_default();
        entries.retain(|at| now.duration_since(*at) <= self.window);
        if entries.len() >= self.max {
            return false;
        }
        entries.push(now);
        true
    }
}

/* ------------------------------------------------------------------------- */
/* Auth service                                                              */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Deserialize)]
pub struct RegisterInput {
    pub username: String,
    pub password: String,
    /// Kept for old clients; only the literal `"encrypted"` is accepted.
    #[serde(default)]
    pub storage_mode: Option<String>,
    #[serde(default)]
    pub vault: Option<Value>,
}

#[derive(Debug, Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub password: String,
}

/// Ask whether a username can be registered, before the client spends a
/// minute deriving a vault key. It answers the same questions `register`
/// would: the name's validity, whether it is free, and whether the instance
/// still takes accounts.
#[derive(Debug, Deserialize)]
pub struct UsernameCheckInput {
    pub username: String,
}

#[derive(Debug, Serialize)]
pub struct UsernameCheckResponse {
    pub available: bool,
    pub registration_open: bool,
}

#[derive(Debug, Deserialize)]
pub struct SetupInput {
    pub public_url: String,
    /// Optional account cap. Omitted, `null`, or `0` means unlimited.
    #[serde(default)]
    pub max_users: Option<u32>,
    pub username: String,
    pub password: String,
    /// Kept for old clients; only the literal `"encrypted"` is accepted.
    #[serde(default)]
    pub storage_mode: Option<String>,
    #[serde(default)]
    pub vault: Option<Value>,
}

/// Body of `POST /auth/migrate-storage`: convert a legacy plain account by
/// supplying a new encrypted vault and the raw DEK (proved against the vault's
/// verifier). Only legacy plain rows are accepted.
#[derive(Debug, Deserialize)]
pub struct MigrateStorageInput {
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub storage_mode: Option<String>,
    #[serde(default)]
    pub vault: Option<Value>,
    pub dek_b64: String,
}

/// Body of `POST /auth/password`.
///
/// Accounts whose vault is wrapped with the account password must send the
/// vault re-wrapped with the new one; the server cannot do it for them because
/// it never sees the key-encryption key.
#[derive(Deserialize)]
pub struct ChangePasswordInput {
    pub current_password: String,
    pub new_password: String,
    #[serde(default)]
    pub vault: Option<Value>,
}

#[derive(Debug, Serialize)]
pub struct AuthResponse {
    pub user: User,
    pub token: String,
}

#[derive(Debug, Serialize)]
pub struct LoginResponse {
    pub user: User,
    pub token: String,
    pub vault: Vault,
}

#[derive(Debug, Serialize)]
pub struct SessionResponse {
    pub user: User,
    pub expires_at: DateTime<Utc>,
    pub locked: bool,
}

#[derive(Debug, Clone)]
pub struct ValidSession {
    pub user: User,
    pub expires_at: DateTime<Utc>,
    pub token_hash: [u8; 32],
}

/// Why an unlock attempt failed.
///
/// Only [`Self::reason`] is ever logged: the submitted DEK, the stored
/// verifier, and anything derived from them must stay out of the logs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum UnlockFailure {
    RateLimited,
    BadBase64,
    WrongLength,
    VaultReadFailed,
    InvalidStoredVerifier,
    VerifierMismatch,
    InvalidUserPath,
}

impl UnlockFailure {
    const fn reason(self) -> &'static str {
        match self {
            Self::RateLimited => "rate_limited",
            Self::BadBase64 => "bad_base64",
            Self::WrongLength => "wrong_length",
            Self::VaultReadFailed => "vault_read_failed",
            Self::InvalidStoredVerifier => "invalid_stored_verifier",
            Self::VerifierMismatch => "verifier_mismatch",
            Self::InvalidUserPath => "invalid_user_path",
        }
    }
}

pub struct AuthService {
    db: Arc<Database>,
    config: Config,
    unlocks: Arc<UnlockRegistry>,
    instance: Arc<AsyncRwLock<InstanceSettings>>,
    /// Serializes registration and setup so the user limit cannot be raced.
    registration: AsyncMutex<()>,
    limiter: RateLimiter,
}

impl std::fmt::Debug for AuthService {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AuthService")
            .field("db", &"<database>")
            .field("unlocks", &self.unlocks)
            .finish_non_exhaustive()
    }
}

impl AuthService {
    pub fn new(
        db: Arc<Database>,
        config: Config,
        unlocks: Arc<UnlockRegistry>,
        instance: Arc<AsyncRwLock<InstanceSettings>>,
    ) -> Self {
        Self {
            db,
            config,
            unlocks,
            instance,
            registration: AsyncMutex::new(()),
            limiter: RateLimiter::new(20, Duration::from_secs(60)),
        }
    }

    pub async fn register(&self, input: RegisterInput) -> Result<AuthResponse, AppError> {
        if !self.limiter.check(&format!("register:{}", input.username)) {
            return Err(AppError::too_many_requests(
                "too many attempts; try again in a minute",
            ));
        }
        validate_username(&input.username)?;
        validate_password(&input.password)?;
        refuse_reserved_username(&input.username)?;

        let _registration = self.registration.lock().await;
        let mut instance = self.instance.read().await.clone();
        let user_count = self.db.count_users().await?;

        // Migration edge: a user exists but the flag was never flipped.
        if user_count > 0 && !instance.setup_complete {
            instance = self
                .db
                .update_instance(&instance.public_url, instance.max_users, true)
                .await?;
            *self.instance.write().await = instance.clone();
        }

        let role = if user_count == 0 {
            UserRole::Owner
        } else if !instance.registration_open(user_count) {
            return Err(registration_closed());
        } else {
            UserRole::User
        };

        let response = self.create_account(input, role).await?;
        if role == UserRole::Owner {
            let updated = self
                .db
                .update_instance(&instance.public_url, instance.max_users, true)
                .await?;
            *self.instance.write().await = updated;
        }
        Ok(response)
    }

    /// First-run setup: create the owner and persist the instance settings.
    ///
    /// The user is created first. If the instance update fails, the user row,
    /// its sessions (ON DELETE CASCADE), and its storage directory are removed.
    pub async fn setup(&self, input: SetupInput) -> Result<AuthResponse, AppError> {
        let _registration = self.registration.lock().await;
        let stored = self.db.get_instance().await?;
        let runtime = self.instance.read().await.clone();
        let user_count = self.db.count_users().await?;
        if user_count != 0 || stored.setup_complete || runtime.setup_complete {
            return Err(AppError::conflict_code(
                "already_setup",
                "this instance has already been set up",
            ));
        }

        validate_username(&input.username)?;
        validate_password(&input.password)?;
        refuse_reserved_username(&input.username)?;
        let public_url = validate_public_url(&input.public_url)?;
        // Omitting the limit keeps the value seeded from MAX_USERS (0 = unlimited).
        let max_users = input.max_users.unwrap_or(stored.max_users);
        validate_max_users(max_users)?;

        let response = self
            .create_account(
                RegisterInput {
                    username: input.username,
                    password: input.password,
                    storage_mode: input.storage_mode,
                    vault: input.vault,
                },
                UserRole::Owner,
            )
            .await?;

        match self.db.update_instance(&public_url, max_users, true).await {
            Ok(updated) => {
                *self.instance.write().await = updated;
                Ok(response)
            }
            Err(error) => {
                let _ = self.db.delete_user(response.user.id).await;
                if let Ok(paths) = UserPaths::new(&self.config.data_dir, &response.user.username) {
                    let _ = std::fs::remove_dir_all(paths.root());
                }
                Err(error)
            }
        }
    }

    /// Persist owner-edited instance settings and refresh the runtime copy.
    /// Callers are responsible for the owner authorization check.
    pub async fn update_instance_settings(
        &self,
        public_url: Option<String>,
        max_users: Option<u32>,
    ) -> Result<InstanceSettings, AppError> {
        let _registration = self.registration.lock().await;
        let current = self.instance.read().await.clone();
        let public_url = public_url.unwrap_or(current.public_url);
        let max_users = max_users.unwrap_or(current.max_users);
        let updated = self
            .db
            .update_instance(&public_url, max_users, current.setup_complete)
            .await?;
        *self.instance.write().await = updated.clone();
        Ok(updated)
    }

    /// Answer the register form's "is this name free?" question. Shares the
    /// register rate limiter so it cannot be used as a cheap account oracle,
    /// and returns the same validation and closure answers as `register`.
    pub async fn check_username(
        &self,
        input: UsernameCheckInput,
    ) -> Result<UsernameCheckResponse, AppError> {
        if !self.limiter.check(&format!("username:{}", input.username)) {
            return Err(AppError::too_many_requests(
                "too many checks; try again in a minute",
            ));
        }
        validate_username(&input.username)?;

        let instance = self.instance.read().await.clone();
        let user_count = self.db.count_users().await?;
        // The assistant seat is never available, taken or not, so the register
        // form cannot promise a name the server would refuse.
        let taken = crate::assistant::is_reserved(&input.username)
            || self
                .db
                .find_user_by_username(&input.username)
                .await?
                .is_some()
            || self.is_someones_display_name(&input.username).await?;

        Ok(UsernameCheckResponse {
            available: !taken,
            registration_open: instance.registration_open(user_count),
        })
    }

    /// Whether a new username would read as the name somebody already goes by.
    /// Callers answer exactly as for a taken username, so nobody learns whose
    /// it is.
    async fn is_someones_display_name(&self, username: &str) -> Result<bool, AppError> {
        Ok(self.db.list_users().await?.iter().any(|user| {
            user.display_name
                .as_deref()
                .is_some_and(|name| crate::display_name::matches_username(name, username))
        }))
    }

    /// Change how the account is shown to other people. The username, and so
    /// everything stored under it, stays as it is.
    pub async fn set_display_name(
        &self,
        user: &User,
        display_name: Option<&str>,
    ) -> Result<User, AppError> {
        if !self.limiter.check(&format!("profile:{}", user.id)) {
            return Err(AppError::too_many_requests(
                "too many changes; try again in a minute",
            ));
        }
        let display_name = crate::display_name::normalize(display_name)?;
        // Registration takes the same lock, so no account can claim the name as
        // its username between this check and the write.
        let _guard = self.registration.lock().await;
        // Your own username is yours to show, even next to a lookalike.
        let foreign = display_name
            .as_deref()
            .filter(|name| name.to_lowercase() != user.username);
        if let Some(name) = foreign {
            let taken = self.db.list_users().await?.iter().any(|other| {
                other.id != user.id && crate::display_name::matches_username(name, &other.username)
            });
            if taken {
                return Err(crate::display_name::reserved());
            }
        }
        self.db
            .set_display_name(user.id, display_name.as_deref())
            .await?;
        Ok(User {
            display_name,
            ..user.clone()
        })
    }

    async fn create_account(
        &self,
        input: RegisterInput,
        role: UserRole,
    ) -> Result<AuthResponse, AppError> {
        let vault = validate_vault(input.storage_mode.as_deref(), input.vault)?;

        // Refuse a taken name before paying for Argon2. The insert below is
        // still the authority: this only avoids a pointless hash on the
        // common "already registered, please sign in" path.
        if self
            .db
            .find_user_by_username(&input.username)
            .await?
            .is_some()
            || self.is_someones_display_name(&input.username).await?
        {
            return Err(AppError::conflict("username is already taken"));
        }

        let password_hash = hash_password(&input.password)
            .map_err(|error| AppError::internal(format_args!("password hash failed: {error}")))?;

        let user = self
            .db
            .create_user(&input.username, &password_hash, role, now_ms())
            .await?;

        // Seed the server-wide idle policy as this account's initial choice.
        // The per-user preference can change or disable it later, and every
        // unlock re-reads it.
        if let Err(error) = self
            .db
            .set_user_preferences(
                user.id,
                &[(
                    "system.auto_lock_minutes".to_owned(),
                    self.config.unlock_idle_minutes.to_string(),
                )],
            )
            .await
        {
            let _ = self.db.delete_user(user.id).await;
            return Err(error);
        }

        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        if let Err(error) = paths
            .ensure()
            .and_then(|()| storage::write_vault(&paths, &vault))
        {
            // The DB insert was ours; clean it up so a retry can succeed.
            let _ = self.db.delete_user(user.id).await;
            let _ = std::fs::remove_dir_all(paths.root());
            return Err(error);
        }

        let (token, token_hash) = create_token();
        let now = now();
        let expires_at = now
            + chrono::Duration::from_std(self.config.session_ttl()).map_err(|error| {
                AppError::internal(format_args!("invalid session ttl: {error}"))
            })?;
        self.db
            .create_session(
                &token_hash,
                user.id,
                now.timestamp_millis(),
                expires_at.timestamp_millis(),
            )
            .await?;

        Ok(AuthResponse { user, token })
    }

    /// One-time migration of a legacy plain account to a client-supplied
    /// encrypted vault and DEK. The caller proves the account password and
    /// the DEK (via the vault verifier); the server then encrypts all existing
    /// plaintext data with that DEK. Idempotent if interrupted after the vault
    /// was written but before the flag was cleared.
    pub async fn migrate_storage(&self, input: MigrateStorageInput) -> Result<(), AppError> {
        if !self.limiter.check(&format!("login:{}", input.username)) {
            return Err(AppError::too_many_requests(
                "too many attempts; try again in a minute",
            ));
        }
        let Some((user, password_hash)) = self.db.find_user_credentials(&input.username).await?
        else {
            return Err(AppError::unauthorized("invalid username or password"));
        };
        if !verify_password(&input.password, &password_hash) {
            return Err(AppError::unauthorized("invalid username or password"));
        }
        if !self.db.is_legacy_plain(user.id).await? {
            return Err(AppError::conflict_code(
                "already_encrypted",
                "this account is already encrypted",
            ));
        }
        let vault = validate_vault(input.storage_mode.as_deref(), input.vault)?;
        let Vault::Encrypted { verifier_b64, .. } = &vault;
        let bytes = crypto::b64_decode(&input.dek_b64)
            .map_err(|_| AppError::bad_request("dek_b64 is not valid base64"))?;
        let key = UserKey::from_slice(&bytes)
            .map_err(|_| AppError::bad_request("DEK must be exactly 32 bytes"))?;
        let expected = crypto::b64_decode(verifier_b64)
            .map_err(|_| AppError::internal("vault verifier is not valid base64"))?;
        let actual = crypto::verifier(&key, &user.username);
        if !crypto::constant_time_eq(&actual, &expected) {
            return Err(AppError::bad_request("the vault does not match the DEK"));
        }
        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let existing_vault = storage::read_vault(&paths).ok();
        if let Some(Vault::Encrypted {
            verifier_b64: existing_verifier,
            ..
        }) = existing_vault
        {
            let same = crypto::b64_decode(&existing_verifier)
                .ok()
                .is_some_and(|existing| crypto::constant_time_eq(&existing, &expected));
            if !same {
                return Err(AppError::conflict_code(
                    "vault_mismatch",
                    "a different migration vault was already written; retry with the same key",
                ));
            }
        } else {
            storage::write_vault(&paths, &vault)?;
        }
        let accounts = self.db.list_bridge_accounts(user.id).await?;
        let sources: HashMap<Uuid, crate::models::Source> = accounts
            .into_iter()
            .map(|account| (account.id, account.source))
            .collect();
        crate::storage::migrate_legacy_plaintext_storage(
            &self.config.data_dir,
            &user.username,
            user.id,
            &key,
            &sources,
        )
        .await?;
        self.db
            .migrate_legacy_plain_fields(user.id, &user.username, &key)
            .await?;
        self.db.clear_legacy_plain(user.id).await?;
        Ok(())
    }

    pub async fn login(&self, input: LoginInput) -> Result<LoginResponse, AppError> {
        if !self.limiter.check(&format!("login:{}", input.username)) {
            tracing::warn!(status = 429, reason = "rate_limited", "login failed");
            return Err(AppError::too_many_requests(
                "too many attempts; try again in a minute",
            ));
        }

        let Some((user, password_hash)) = self.db.find_user_credentials(&input.username).await?
        else {
            tracing::warn!(status = 401, reason = "unknown_user", "login failed");
            return Err(AppError::unauthorized("invalid username or password"));
        };
        if !verify_password(&input.password, &password_hash) {
            tracing::warn!(status = 401, reason = "bad_password", user = %user.username, "login failed");
            return Err(AppError::unauthorized("invalid username or password"));
        }

        if self.db.is_legacy_plain(user.id).await? {
            tracing::warn!(status = 403, reason = "plain_migration_required", user = %user.username, "login failed");
            return Err(AppError::forbidden_code(
                "plain_migration_required",
                "this account still has legacy plain storage; migrate it to an encrypted vault before signing in",
            ));
        }
        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let vault = storage::read_vault(&paths).map_err(|error| {
            tracing::warn!(
                status = error.status().as_u16(),
                reason = "vault_read_failed",
                user = %user.username,
                "login failed"
            );
            error
        })?;

        let (token, token_hash) = create_token();
        let now = now();
        let expires_at = now
            + chrono::Duration::from_std(self.config.session_ttl()).map_err(|error| {
                AppError::internal(format_args!("invalid session ttl: {error}"))
            })?;
        self.db
            .create_session(
                &token_hash,
                user.id,
                now.timestamp_millis(),
                expires_at.timestamp_millis(),
            )
            .await?;

        Ok(LoginResponse { user, token, vault })
    }

    /// Replace the wrapped vault after a client re-wraps its DEK with a cheaper
    /// KDF.
    ///
    /// Only an unlocked vault may change: a stolen session token alone must not
    /// be able to lock the owner out. The verifier (HMAC of the DEK) and the
    /// secret source must stay identical, so a buggy client cannot point the
    /// vault at a key nobody has.
    pub async fn replace_vault(
        &self,
        session: &ValidSession,
        vault: Vault,
    ) -> Result<Vault, AppError> {
        // A password change signs other sessions out. A re-wrap that was already
        // on its way from one of them would put the old password's vault back,
        // so it waits its turn and then has to prove its session still exists.
        let _guard = self.registration.lock().await;
        if self.db.find_session(&session.token_hash).await?.is_none() {
            return Err(AppError::unauthorized("session is not valid"));
        }
        let (paths, next, _) = self.check_rewrap(&session.user, vault)?;
        storage::write_vault(&paths, &next)?;
        Ok(next)
    }

    /// Change the account password and sign every other session out.
    ///
    /// When the password also wraps the vault, both have to change together: a
    /// vault left under the old password could never be opened again after the
    /// next sign-in. The vault is written first and put back if the database
    /// refuses the new hash. Returns the token hashes of the ended sessions.
    pub async fn change_password(
        &self,
        session: &ValidSession,
        input: ChangePasswordInput,
    ) -> Result<Vec<[u8; 32]>, AppError> {
        let user = &session.user;
        if !self.limiter.check(&format!("password:{}", user.username)) {
            return Err(AppError::too_many_requests(
                "too many attempts; try again in a minute",
            ));
        }
        validate_password(&input.new_password)?;

        let _guard = self.registration.lock().await;
        let Some((_, password_hash)) = self.db.find_user_credentials(&user.username).await? else {
            return Err(AppError::unauthorized("session is not valid"));
        };
        // 403, not 401: clients treat 401 as an ended session and sign out.
        if !verify_password(&input.current_password, &password_hash) {
            return Err(AppError::forbidden_code(
                "wrong_password",
                "the current password is wrong",
            ));
        }

        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let password_wraps_vault = matches!(
            storage::read_vault(&paths)?,
            Vault::Encrypted { kdf, .. } if kdf.kek_source.as_deref() == Some("password")
        );
        let parsed_vault = input.vault.map(parse_vault).transpose()?;
        let rewrap = match (password_wraps_vault, parsed_vault) {
            (true, Some(vault)) => Some(self.check_rewrap(user, vault)?),
            (true, None) => {
                return Err(AppError::bad_request_code(
                    "vault_required",
                    "send the vault wrapped with the new password",
                ));
            }
            (false, Some(_)) => {
                return Err(AppError::bad_request(
                    "this vault does not depend on the account password",
                ));
            }
            (false, None) => None,
        };
        let next_hash = hash_password(&input.new_password)
            .map_err(|error| AppError::internal(format_args!("password hash failed: {error}")))?;

        if let Some((paths, next, _)) = &rewrap {
            storage::write_vault(paths, next)?;
        }
        match self
            .db
            .update_password(user.id, &next_hash, &session.token_hash)
            .await
        {
            Ok(ended) => Ok(ended),
            Err(error) => {
                if let Some((paths, _, previous)) = &rewrap {
                    storage::write_vault(paths, previous)?;
                }
                Err(error)
            }
        }
    }

    /// While this guard is held no vault is written: no password change, no
    /// re-wrap, no registration.
    pub(crate) async fn hold_vaults(&self) -> tokio::sync::MutexGuard<'_, ()> {
        self.registration.lock().await
    }

    /// Check that `vault` wraps the same key from the same kind of secret as the
    /// stored one. Returns the vault's paths, the checked vault and the stored one.
    fn check_rewrap(
        &self,
        user: &User,
        vault: Vault,
    ) -> Result<(UserPaths, Vault, Vault), AppError> {
        if !self.unlocks.is_unlocked(user.id) {
            return Err(AppError::locked("unlock the vault before replacing it"));
        }
        let next = validate_encrypted_vault(vault)?;
        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let stored = storage::read_vault(&paths)?;

        let (
            Vault::Encrypted {
                verifier_b64: next_verifier,
                kdf: next_kdf,
                ..
            },
            Vault::Encrypted {
                verifier_b64: stored_verifier,
                kdf: stored_kdf,
                ..
            },
        ) = (&next, &stored);
        if next_verifier != stored_verifier {
            return Err(AppError::bad_request("the new vault wraps a different key"));
        }
        if next_kdf.kek_source != stored_kdf.kek_source {
            return Err(AppError::bad_request(
                "the vault secret source cannot change",
            ));
        }

        Ok((paths, next, stored))
    }

    /// Validate a bearer token and return its user. Expired sessions are
    /// rejected; `last_seen_at` is refreshed on every successful check.
    pub async fn validate_token(&self, token: &str) -> Result<ValidSession, AppError> {
        if !token.starts_with(TOKEN_PREFIX) {
            return Err(AppError::unauthorized("invalid or expired session"));
        }
        let token_hash = crypto::sha256(token.as_bytes());
        let Some((user, expires_at_ms)) = self.db.find_session(&token_hash).await? else {
            return Err(AppError::unauthorized("invalid or expired session"));
        };
        let expires_at = chrono::DateTime::from_timestamp_millis(expires_at_ms)
            .ok_or_else(|| AppError::internal("invalid session expiry in database"))?;
        if expires_at <= Utc::now() {
            self.db.delete_session(&token_hash).await.ok();
            return Err(AppError::unauthorized("invalid or expired session"));
        }
        if self.db.is_legacy_plain(user.id).await? {
            return Err(AppError::forbidden_code(
                "plain_migration_required",
                "this account still has legacy plain storage; migrate it to an encrypted vault before continuing",
            ));
        }
        self.db.touch_session(&token_hash, now_ms()).await?;
        Ok(ValidSession {
            user,
            expires_at,
            token_hash,
        })
    }

    pub fn session_response(&self, session: &ValidSession) -> SessionResponse {
        SessionResponse {
            user: session.user.clone(),
            expires_at: session.expires_at,
            locked: self.is_locked(&session.user),
        }
    }

    pub fn unlock(&self, user: &User, dek_b64: &str) -> Result<(), AppError> {
        match self.unlock_key(user, dek_b64) {
            Ok(()) => {
                tracing::info!(user = %user.username, "vault unlocked");
                Ok(())
            }
            Err((failure, error)) => {
                tracing::warn!(
                    status = error.status().as_u16(),
                    reason = failure.reason(),
                    user = %user.username,
                    "vault unlock failed"
                );
                Err(error)
            }
        }
    }

    /// The unlock checks, split from [`Self::unlock`] so every failure carries
    /// a static reason for the log line. Never returns key material in the
    /// reason.
    fn unlock_key(&self, user: &User, dek_b64: &str) -> Result<(), (UnlockFailure, AppError)> {
        if !self.limiter.check(&format!("unlock:{}", user.id)) {
            return Err((
                UnlockFailure::RateLimited,
                AppError::too_many_requests("too many unlock attempts; try again in a minute"),
            ));
        }

        let bytes = crypto::b64_decode(dek_b64).map_err(|_| {
            (
                UnlockFailure::BadBase64,
                AppError::bad_request("dek_b64 is not valid base64"),
            )
        })?;
        if bytes.len() != crypto::KEY_LEN {
            return Err((
                UnlockFailure::WrongLength,
                AppError::bad_request("DEK must be exactly 32 bytes"),
            ));
        }
        let key = UserKey::from_slice(&bytes).map_err(|_| {
            (
                UnlockFailure::WrongLength,
                AppError::bad_request("DEK must be exactly 32 bytes"),
            )
        })?;

        let paths = UserPaths::new(&self.config.data_dir, &user.username).map_err(|error| {
            (
                UnlockFailure::InvalidUserPath,
                AppError::internal(format_args!("invalid user path: {error}")),
            )
        })?;
        let vault =
            storage::read_vault(&paths).map_err(|error| (UnlockFailure::VaultReadFailed, error))?;
        let Vault::Encrypted { verifier_b64, .. } = vault;
        let expected = crypto::b64_decode(&verifier_b64).map_err(|_| {
            (
                UnlockFailure::InvalidStoredVerifier,
                AppError::internal("vault verifier is not valid base64"),
            )
        })?;
        if expected.len() != VERIFIER_LEN {
            return Err((
                UnlockFailure::InvalidStoredVerifier,
                AppError::internal("vault verifier has the wrong length"),
            ));
        }
        let actual = crypto::verifier(&key, &user.username);
        if !crypto::constant_time_eq(&actual, &expected) {
            return Err((
                UnlockFailure::VerifierMismatch,
                AppError::unauthorized("wrong PIN"),
            ));
        }

        self.unlocks.unlock(user.id, key);
        Ok(())
    }

    pub fn lock(&self, user: &User) {
        self.unlocks.lock(user.id);
    }

    pub async fn logout(&self, session: &ValidSession) -> Result<(), AppError> {
        self.db.delete_session(&session.token_hash).await?;
        self.unlocks.lock(session.user.id);
        Ok(())
    }

    pub fn is_locked(&self, user: &User) -> bool {
        !self.unlocks.is_unlocked(user.id)
    }

    /// Return the user's DEK, or 423 when the vault is locked.
    pub fn key_for(&self, user: &User) -> Result<UserKey, AppError> {
        self.unlocks
            .key(user.id)
            .ok_or_else(|| AppError::locked("vault is locked; unlock to continue"))
    }
}

/* ------------------------------------------------------------------------- */
/* Validation helpers                                                        */
/* ------------------------------------------------------------------------- */

pub fn validate_username(username: &str) -> Result<(), AppError> {
    storage::validate_username(username).map_err(|_| {
        AppError::bad_request("username must be 3-32 characters: lowercase letters, digits, _ or -")
    })
}

/// Refuse the names the instance keeps for its own accounts.
///
/// The check runs after validation so the error reads as a decision, not as a
/// malformed name. Without it somebody could register as clip pal and receive
/// the instance's assistant mail.
fn refuse_reserved_username(username: &str) -> Result<(), AppError> {
    if crate::assistant::is_reserved(username) {
        return Err(AppError::conflict(
            "that username is reserved for the instance assistant",
        ));
    }
    Ok(())
}

pub fn validate_password(password: &str) -> Result<(), AppError> {
    if !(PASSWORD_MIN..=PASSWORD_MAX).contains(&password.len()) {
        return Err(AppError::bad_request(format!(
            "password must be {PASSWORD_MIN}-{PASSWORD_MAX} characters"
        )));
    }
    Ok(())
}

/// Validate an instance account limit. Every `u32` is valid: `0` means
/// unlimited and a positive value is an optional cap. Negative, fractional, or
/// out-of-range values are rejected earlier by deserialization.
#[allow(clippy::unnecessary_wraps)] // kept fallible for the setup call sites; every u32 is valid
pub fn validate_max_users(_max_users: u32) -> Result<(), AppError> {
    Ok(())
}

/// Validate and normalize the address people use to reach the web app.
///
/// The URL must be absolute `http`/`https`, contain a host, and carry no
/// credentials, query, or fragment. Trailing slashes are trimmed before it is
/// stored, so links built from it never double up.
pub fn validate_public_url(value: &str) -> Result<String, AppError> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        return Err(AppError::bad_request("public_url must not be empty"));
    }
    let parsed = Url::parse(trimmed)
        .map_err(|_| AppError::bad_request("public_url must be an absolute http or https URL"))?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::bad_request("public_url must use http or https"));
    }
    if parsed.host_str().is_none() {
        return Err(AppError::bad_request("public_url must include a host"));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(AppError::bad_request(
            "public_url must not contain credentials",
        ));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(AppError::bad_request(
            "public_url must not contain a query or fragment",
        ));
    }
    Ok(trimmed.trim_end_matches('/').to_owned())
}

fn registration_closed() -> AppError {
    AppError::forbidden_code(
        "registration_closed",
        "Registration is closed. Ask the owner to raise or remove the user limit.",
    )
}

pub(crate) fn parse_vault(value: Value) -> Result<Vault, AppError> {
    if value.get("mode").and_then(Value::as_str) != Some("encrypted") {
        return Err(AppError::bad_request_code(
            "encrypted_required",
            "encrypted storage is required; plain storage mode has been removed",
        ));
    }
    let vault: Vault = serde_json::from_value(value)
        .map_err(|error| AppError::bad_request(format!("invalid encrypted vault: {error}")))?;
    validate_encrypted_vault(vault)
}

pub(crate) fn validate_encrypted_vault(vault: Vault) -> Result<Vault, AppError> {
    let Vault::Encrypted {
        version,
        kdf,
        wrapped_dek_b64,
        verifier_b64,
    } = vault;
    if version != 1 {
        return Err(AppError::bad_request("unsupported vault version"));
    }
    if kdf.algo != "argon2id" {
        return Err(AppError::bad_request("vault KDF must be argon2id"));
    }
    if let Some(source) = kdf.kek_source.as_deref() {
        if source != "pin" && source != "password" {
            return Err(AppError::bad_request("vault KDF source is not supported"));
        }
    }
    let salt = crypto::b64_decode(&kdf.salt_b64)
        .map_err(|_| AppError::bad_request("vault salt is not valid base64"))?;
    if salt.len() != SALT_LEN {
        return Err(AppError::bad_request("vault salt must be 16 bytes"));
    }
    if !(8_192..=1_048_576).contains(&kdf.m_cost)
        || !(1..=10).contains(&kdf.t_cost)
        || !(1..=4).contains(&kdf.p_cost)
    {
        return Err(AppError::bad_request(
            "vault KDF parameters are out of range",
        ));
    }
    let wrapped = crypto::b64_decode(&wrapped_dek_b64)
        .map_err(|_| AppError::bad_request("wrapped DEK is not valid base64"))?;
    if wrapped.len() < WRAPPED_DEK_MIN {
        return Err(AppError::bad_request("wrapped DEK is too short"));
    }
    let verifier = crypto::b64_decode(&verifier_b64)
        .map_err(|_| AppError::bad_request("vault verifier is not valid base64"))?;
    if verifier.len() != VERIFIER_LEN {
        return Err(AppError::bad_request("vault verifier must be 32 bytes"));
    }
    Ok(Vault::Encrypted {
        version,
        kdf,
        wrapped_dek_b64,
        verifier_b64,
    })
}

pub(crate) fn validate_vault(mode: Option<&str>, vault: Option<Value>) -> Result<Vault, AppError> {
    if mode != Some("encrypted") {
        return Err(AppError::bad_request_code(
            "encrypted_required",
            "encrypted storage is required; plain storage mode has been removed",
        ));
    }
    let Some(vault) = vault else {
        return Err(AppError::bad_request_code(
            "encrypted_required",
            "encrypted storage requires an encrypted vault",
        ));
    };
    parse_vault(vault)
}

fn create_token() -> (String, [u8; 32]) {
    let mut bytes = [0_u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    let token = format!("{TOKEN_PREFIX}{}", crypto::b64url_encode_nopad(&bytes));
    let hash = crypto::sha256(token.as_bytes());
    (token, hash)
}

/* ------------------------------------------------------------------------- */
/* Tests                                                                     */
/* ------------------------------------------------------------------------- */

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::VaultKdf;

    fn encrypted_vault(key: &UserKey, username: &str) -> Vault {
        Vault::Encrypted {
            version: 1,
            kdf: VaultKdf {
                algo: "argon2id".to_owned(),
                kek_source: None,
                salt_b64: crypto::b64_encode(&[7_u8; 16]),
                m_cost: 65_536,
                t_cost: 3,
                p_cost: 1,
            },
            wrapped_dek_b64: crypto::b64_encode(&[9_u8; WRAPPED_DEK_MIN]),
            verifier_b64: crypto::b64_encode(&crypto::verifier(key, username)),
        }
    }

    async fn service() -> (tempfile::TempDir, Arc<AuthService>) {
        let dir = tempfile::tempdir().expect("tempdir");
        let config = Config::test(dir.path());
        let db = Arc::new(Database::connect(&config).await.expect("db"));
        let instance = Arc::new(AsyncRwLock::new(db.get_instance().await.expect("instance")));
        let (events, _) = broadcast::channel(16);
        let unlocks = Arc::new(UnlockRegistry::new(Duration::from_mins(15), events));
        let service = Arc::new(AuthService::new(db, config, unlocks, instance));
        (dir, service)
    }

    /// A vault for `key` whose wrapped bytes are filled with `mark`, so tests can
    /// tell which version is stored.
    fn password_vault(key: &UserKey, username: &str, mark: u8) -> Vault {
        let Vault::Encrypted {
            version,
            mut kdf,
            verifier_b64,
            ..
        } = encrypted_vault(key, username);
        kdf.kek_source = Some("password".to_owned());
        Vault::Encrypted {
            version,
            kdf,
            wrapped_dek_b64: crypto::b64_encode(&[mark; WRAPPED_DEK_MIN]),
            verifier_b64,
        }
    }

    async fn sign_in(service: &AuthService, password: &str) -> Result<ValidSession, AppError> {
        let login = service
            .login(LoginInput {
                username: "bob".to_owned(),
                password: password.to_owned(),
            })
            .await?;
        service.validate_token(&login.token).await
    }

    fn vault_json(vault: Vault) -> Value {
        serde_json::to_value(vault).expect("vault json")
    }

    fn encrypted_register_input(username: &str, password: &str) -> RegisterInput {
        let key = UserKey::generate();
        RegisterInput {
            username: username.to_owned(),
            password: password.to_owned(),
            storage_mode: Some("encrypted".to_owned()),
            vault: Some(vault_json(encrypted_vault(&key, username))),
        }
    }

    fn encrypted_setup_input(
        public_url: &str,
        max_users: Option<u32>,
        username: &str,
        password: &str,
    ) -> SetupInput {
        let key = UserKey::generate();
        SetupInput {
            public_url: public_url.to_owned(),
            max_users,
            username: username.to_owned(),
            password: password.to_owned(),
            storage_mode: Some("encrypted".to_owned()),
            vault: Some(vault_json(encrypted_vault(&key, username))),
        }
    }

    fn change(current: &str, next: &str, vault: Option<Vault>) -> ChangePasswordInput {
        ChangePasswordInput {
            current_password: current.to_owned(),
            new_password: next.to_owned(),
            vault: vault.map(vault_json),
        }
    }

    fn stored_vault(service: &AuthService) -> Vault {
        let paths = UserPaths::new(&service.config.data_dir, "bob").expect("paths");
        storage::read_vault(&paths).expect("vault")
    }

    #[tokio::test]
    async fn changing_the_password_moves_the_vault_and_ends_other_sessions() {
        let (_dir, service) = service().await;
        let key = UserKey::generate();
        service
            .register(RegisterInput {
                username: "bob".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: Some("encrypted".to_owned()),
                vault: Some(vault_json(password_vault(&key, "bob", 1))),
            })
            .await
            .expect("register");
        let mine = sign_in(&service, "correct horse").await.expect("mine");
        let other = sign_in(&service, "correct horse").await.expect("other");
        let moved = || Some(password_vault(&key, "bob", 2));

        // Locked vault, wrong password, missing vault, foreign key: nothing moves.
        let error = service
            .change_password(&mine, change("correct horse", "battery staple", moved()))
            .await
            .expect_err("locked");
        assert_eq!(error.status(), axum::http::StatusCode::LOCKED);
        service
            .unlock(&mine.user, &crypto::b64_encode(key.as_bytes()))
            .expect("unlock");
        let error = service
            .change_password(&mine, change("nope nope", "battery staple", moved()))
            .await
            .expect_err("wrong password");
        assert_eq!(error.code(), "wrong_password");
        assert_eq!(error.status(), axum::http::StatusCode::FORBIDDEN);
        let error = service
            .change_password(&mine, change("correct horse", "battery staple", None))
            .await
            .expect_err("vault required");
        assert_eq!(error.code(), "vault_required");
        let foreign = password_vault(&UserKey::generate(), "bob", 3);
        service
            .change_password(
                &mine,
                change("correct horse", "battery staple", Some(foreign)),
            )
            .await
            .expect_err("a different key");
        assert_eq!(stored_vault(&service), password_vault(&key, "bob", 1));
        assert!(service
            .db
            .find_session(&other.token_hash)
            .await
            .expect("db")
            .is_some());

        let ended = service
            .change_password(&mine, change("correct horse", "battery staple", moved()))
            .await
            .expect("change");
        assert!(ended.contains(&other.token_hash));
        assert!(!ended.contains(&mine.token_hash));
        assert_eq!(stored_vault(&service), password_vault(&key, "bob", 2));
        assert!(service
            .db
            .find_session(&mine.token_hash)
            .await
            .expect("db")
            .is_some());
        sign_in(&service, "correct horse")
            .await
            .expect_err("old password");
        sign_in(&service, "battery staple")
            .await
            .expect("new password");

        // A re-wrap from an ended session must not restore the old vault.
        let error = service
            .replace_vault(&other, password_vault(&key, "bob", 1))
            .await
            .expect_err("ended session");
        assert_eq!(error.status(), axum::http::StatusCode::UNAUTHORIZED);
        assert_eq!(stored_vault(&service), password_vault(&key, "bob", 2));
    }

    #[tokio::test]
    async fn changing_the_password_leaves_a_pin_vault_alone() {
        let (_dir, service) = service().await;
        let key = UserKey::generate();
        let vault = encrypted_vault(&key, "bob");
        service
            .register(RegisterInput {
                username: "bob".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: Some("encrypted".to_owned()),
                vault: Some(vault_json(vault.clone())),
            })
            .await
            .expect("register");
        let mine = sign_in(&service, "correct horse").await.expect("mine");
        service
            .change_password(&mine, change("correct horse", "battery staple", None))
            .await
            .expect("change");
        assert_eq!(stored_vault(&service), vault);
        sign_in(&service, "battery staple")
            .await
            .expect("new password");
    }

    #[test]
    fn hashes_and_verifies_passwords() {
        let hash = hash_password("correct horse battery staple").expect("hash");
        assert!(verify_password("correct horse battery staple", &hash));
        assert!(!verify_password("wrong password", &hash));
        assert!(!verify_password("anything", "not-a-phc-hash"));
    }

    #[test]
    fn idle_keys_are_swept() {
        let (events, _) = broadcast::channel(16);
        let registry = UnlockRegistry::new(Duration::from_millis(1), events);
        let user = Uuid::new_v4();
        registry.unlock(user, UserKey::generate());
        std::thread::sleep(Duration::from_millis(5));
        assert!(!registry.is_unlocked(user));
    }

    #[test]
    fn auto_lock_can_be_disabled_per_account() {
        let (events, _) = broadcast::channel(16);
        let registry = UnlockRegistry::new(Duration::from_millis(1), events);
        let user = Uuid::new_v4();
        registry.unlock(user, UserKey::generate());
        registry.set_idle_timeout(user, None);
        std::thread::sleep(Duration::from_millis(5));
        assert!(registry.is_unlocked(user));
    }

    #[test]
    fn auto_lock_override_is_applied() {
        let (events, _) = broadcast::channel(16);
        let registry = UnlockRegistry::new(Duration::from_hours(1), events);
        let user = Uuid::new_v4();
        registry.unlock(user, UserKey::generate());
        registry.set_idle_timeout(user, Some(Duration::from_millis(1)));
        std::thread::sleep(Duration::from_millis(5));
        assert!(!registry.is_unlocked(user));
    }

    #[test]
    fn rate_limiter_blocks_after_max() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60));
        assert!(limiter.check("k"));
        assert!(limiter.check("k"));
        assert!(!limiter.check("k"));
        assert!(limiter.check("other"));
    }

    #[tokio::test]
    async fn plain_registration_is_rejected_and_legacy_login_requires_migration() {
        let (_dir, service) = service().await;
        for input in [
            RegisterInput {
                username: "alice".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: Some("plain".to_owned()),
                vault: None,
            },
            RegisterInput {
                username: "alice".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: Some("encrypted".to_owned()),
                vault: Some(serde_json::json!({"version": 1, "mode": "plain"})),
            },
            RegisterInput {
                username: "alice".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: None,
                vault: None,
            },
        ] {
            let error = service.register(input).await.expect_err("plain rejected");
            assert_eq!(error.status(), axum::http::StatusCode::BAD_REQUEST);
            assert_eq!(error.code(), "encrypted_required");
        }
        // A legacy plain row in an old database is blocked at login/session.
        let hash = hash_password("correct horse").expect("hash");
        service
            .db
            .insert_legacy_plain_user("legacy", &hash, UserRole::Owner, 1)
            .await
            .expect("legacy");
        let error = service
            .login(LoginInput {
                username: "legacy".to_owned(),
                password: "correct horse".to_owned(),
            })
            .await
            .expect_err("legacy login blocked");
        assert_eq!(error.code(), "plain_migration_required");
        assert_eq!(error.status(), axum::http::StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn encrypted_register_requires_the_right_key() {
        let (_dir, service) = service().await;
        let key = UserKey::generate();
        let vault = encrypted_vault(&key, "bob");
        service
            .register(RegisterInput {
                username: "bob".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: Some("encrypted".to_owned()),
                vault: Some(vault_json(vault)),
            })
            .await
            .expect("register");

        let login = service
            .login(LoginInput {
                username: "bob".to_owned(),
                password: "correct horse".to_owned(),
            })
            .await
            .expect("login");
        let session = service.validate_token(&login.token).await.expect("session");
        assert!(service.session_response(&session).locked);

        let wrong = UserKey::generate();
        let error = service
            .unlock(&session.user, &crypto::b64_encode(wrong.as_bytes()))
            .expect_err("a wrong DEK must not unlock");
        assert_eq!(error.status(), axum::http::StatusCode::UNAUTHORIZED);

        // The log line for this path is `reason=verifier_mismatch`.
        let (failure, error) = service
            .unlock_key(&session.user, &crypto::b64_encode(wrong.as_bytes()))
            .expect_err("a wrong DEK must not unlock");
        assert_eq!(failure, UnlockFailure::VerifierMismatch);
        assert_eq!(failure.reason(), "verifier_mismatch");
        assert_eq!(error.status(), axum::http::StatusCode::UNAUTHORIZED);

        service
            .unlock(&session.user, &crypto::b64_encode(key.as_bytes()))
            .expect("unlock");
        assert!(!service.is_locked(&session.user));
        assert!(service.key_for(&session.user).is_ok());
    }

    #[test]
    fn rejects_bad_vaults_and_usernames() {
        assert!(validate_username("Alice").is_err());
        assert!(validate_username("../etc").is_err());
        assert!(validate_username("alice").is_ok());
        assert!(validate_password("short").is_err());
        let plain = validate_vault(
            Some("encrypted"),
            Some(serde_json::json!({"version": 1, "mode": "plain"})),
        )
        .expect_err("plain vault rejected");
        assert_eq!(plain.code(), "encrypted_required");
        assert_eq!(
            validate_vault(Some("plain"), None)
                .expect_err("plain")
                .code(),
            "encrypted_required"
        );
        assert_eq!(
            validate_vault(None, None).expect_err("missing").code(),
            "encrypted_required"
        );
        let key = UserKey::generate();
        assert!(validate_vault(
            Some("encrypted"),
            Some(vault_json(encrypted_vault(&key, "alice")))
        )
        .is_ok());
    }

    #[test]
    fn validates_and_normalizes_public_urls() {
        assert_eq!(
            validate_public_url("https://chat.example.com/").expect("url"),
            "https://chat.example.com"
        );
        assert_eq!(
            validate_public_url("http://127.0.0.1:8080").expect("url"),
            "http://127.0.0.1:8080"
        );
        for invalid in [
            "",
            "chat.example.com",
            "ftp://chat.example.com",
            "https://chat.example.com/?x=1",
            "https://chat.example.com/#frag",
            "https://user:pass@chat.example.com",
        ] {
            assert!(validate_public_url(invalid).is_err(), "{invalid}");
        }
    }

    #[test]
    fn validates_the_user_limit() {
        assert!(validate_max_users(0).is_ok());
        assert!(validate_max_users(1).is_ok());
        assert!(validate_max_users(1000).is_ok());
        assert!(validate_max_users(1001).is_ok());
        assert!(validate_max_users(u32::MAX).is_ok());
    }

    #[tokio::test]
    async fn setup_can_only_run_once() {
        let (_dir, service) = service().await;
        let setup = encrypted_setup_input(
            "https://chat.example.com",
            Some(2),
            "admin",
            "correct horse",
        );
        let response = service.setup(setup).await.expect("setup");
        assert_eq!(response.user.role, UserRole::Owner);

        let again = encrypted_setup_input(
            "https://other.example.com",
            Some(2),
            "other",
            "correct horse",
        );
        let error = service.setup(again).await.expect_err("second setup");
        assert_eq!(error.code(), "already_setup");
    }

    #[tokio::test]
    async fn registration_stops_at_an_explicit_user_limit() {
        let (_dir, service) = service().await;
        service
            .setup(encrypted_setup_input(
                "https://chat.example.com",
                Some(1),
                "first",
                "correct horse",
            ))
            .await
            .expect("setup");

        let error = service
            .register(encrypted_register_input("second", "correct horse"))
            .await
            .expect_err("second registration");
        assert_eq!(error.code(), "registration_closed");
    }

    #[tokio::test]
    async fn unlimited_users_by_default_and_when_setup_omits_the_limit() {
        let (_dir, service) = service().await;
        service
            .setup(encrypted_setup_input(
                "https://chat.example.com",
                None,
                "owner",
                "correct horse",
            ))
            .await
            .expect("setup");
        let instance = service.instance.read().await.clone();
        assert_eq!(instance.max_users, 0);
        assert!(instance.registration_open(1));
        assert!(instance.registration_open(10_000));

        // Registration keeps working past the old default of one seat and past
        // the old hard cap of 1000 simulated accounts.
        for index in 0..5 {
            let response = service
                .register(encrypted_register_input(
                    &format!("user{index}"),
                    "correct horse",
                ))
                .await
                .expect("registration");
            assert_eq!(response.user.role, UserRole::User);
        }
        let check = service
            .check_username(UsernameCheckInput {
                username: "later".to_owned(),
            })
            .await
            .expect("check");
        assert!(check.registration_open);
    }
}
