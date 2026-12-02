//! Authentication, client-generated vaults, and the in-memory unlock registry.
//!
//! The account password authenticates a device. A separate PIN, known only to
//! the client, derives the KEK that wraps the DEK. The server stores the vault
//! verbatim, verifies a submitted DEK with a constant-time HMAC check, and keeps
//! the DEK in memory only while the user is unlocked.
//!
//! This is encryption at rest, not end-to-end encryption. See docs/SECURITY.md.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use argon2::password_hash::{
    rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString,
};
use argon2::{Algorithm, Argon2, Params, Version};
use chrono::{DateTime, Utc};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::config::Config;
use crate::crypto::{self, UserKey};
use crate::db::Database;
use crate::error::AppError;
use crate::models::{now, now_ms, StorageMode, User, Vault};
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
}

struct UnlockedKey {
    dek: UserKey,
    last_used: Instant,
}

/// Process-wide set of unlocked users. Never persisted.
pub struct UnlockRegistry {
    entries: RwLock<HashMap<Uuid, UnlockedKey>>,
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

impl UnlockRegistry {
    pub fn new(idle_timeout: Duration, events: broadcast::Sender<UnlockEvent>) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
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
            },
        );
        let _ = self.events.send(UnlockEvent::Unlocked(user_id));
    }

    pub fn lock(&self, user_id: Uuid) {
        self.write().remove(&user_id);
        let _ = self.events.send(UnlockEvent::Locked(user_id));
    }

    pub fn lock_all(&self) {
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
        let (unlocked, expired) = {
            let mut entries = self.write();
            let Some(entry) = entries.get_mut(&user_id) else {
                return false;
            };
            if entry.last_used.elapsed() > self.idle_timeout {
                entries.remove(&user_id);
                (false, true)
            } else {
                entry.last_used = Instant::now();
                (true, false)
            }
        };
        if expired {
            let _ = self.events.send(UnlockEvent::Locked(user_id));
        }
        unlocked
    }

    /// Return a copy of the DEK for a user, refreshing the idle timer.
    pub fn key(&self, user_id: Uuid) -> Option<UserKey> {
        let (key, expired) = {
            let mut entries = self.write();
            let entry = entries.get_mut(&user_id)?;
            if entry.last_used.elapsed() > self.idle_timeout {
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

    /// Drop keys that have been idle for longer than the configured timeout.
    pub fn sweep(&self) {
        let now = Instant::now();
        let expired: Vec<Uuid> = {
            let mut entries = self.write();
            let expired: Vec<Uuid> = entries
                .iter()
                .filter(|(_, entry)| now.duration_since(entry.last_used) > self.idle_timeout)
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
    pub storage_mode: StorageMode,
    #[serde(default)]
    pub vault: Option<Vault>,
}

#[derive(Debug, Deserialize)]
pub struct LoginInput {
    pub username: String,
    pub password: String,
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

pub struct AuthService {
    db: Arc<Database>,
    config: Config,
    unlocks: Arc<UnlockRegistry>,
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
    pub fn new(db: Arc<Database>, config: Config, unlocks: Arc<UnlockRegistry>) -> Self {
        Self {
            db,
            config,
            unlocks,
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
        let vault = validate_vault(input.storage_mode, input.vault)?;

        let password_hash = hash_password(&input.password)
            .map_err(|error| AppError::internal(format_args!("password hash failed: {error}")))?;

        let user = self
            .db
            .create_user(
                &input.username,
                &password_hash,
                input.storage_mode,
                now_ms(),
            )
            .await?;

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

    pub async fn login(&self, input: LoginInput) -> Result<LoginResponse, AppError> {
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

        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let vault = storage::read_vault(&paths)?;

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
        if !self.limiter.check(&format!("unlock:{}", user.id)) {
            return Err(AppError::too_many_requests(
                "too many unlock attempts; try again in a minute",
            ));
        }

        let bytes = crypto::b64_decode(dek_b64)
            .map_err(|_| AppError::bad_request("dek_b64 is not valid base64"))?;
        if bytes.len() != crypto::KEY_LEN {
            return Err(AppError::bad_request("DEK must be exactly 32 bytes"));
        }
        let key = UserKey::from_slice(&bytes)
            .map_err(|_| AppError::bad_request("DEK must be exactly 32 bytes"))?;

        let paths = UserPaths::new(&self.config.data_dir, &user.username)
            .map_err(|error| AppError::internal(format_args!("invalid user path: {error}")))?;
        let vault = storage::read_vault(&paths)?;
        let Vault::Encrypted { verifier_b64, .. } = vault else {
            return Err(AppError::bad_request("this account is not encrypted"));
        };
        let expected = crypto::b64_decode(&verifier_b64)
            .map_err(|_| AppError::internal("vault verifier is not valid base64"))?;
        if expected.len() != VERIFIER_LEN {
            return Err(AppError::internal("vault verifier has the wrong length"));
        }
        let actual = crypto::verifier(&key, &user.username);
        if !crypto::constant_time_eq(&actual, &expected) {
            return Err(AppError::unauthorized("wrong PIN"));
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
        match user.storage_mode {
            StorageMode::Plain => false,
            StorageMode::Encrypted => !self.unlocks.is_unlocked(user.id),
        }
    }

    /// Return the user's DEK, or 423 when the vault is locked.
    pub fn key_for(&self, user: &User) -> Result<UserKey, AppError> {
        match user.storage_mode {
            StorageMode::Plain => Err(AppError::bad_request(
                "this account stores data without encryption",
            )),
            StorageMode::Encrypted => self
                .unlocks
                .key(user.id)
                .ok_or_else(|| AppError::locked("vault is locked; unlock to continue")),
        }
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

pub fn validate_password(password: &str) -> Result<(), AppError> {
    if !(PASSWORD_MIN..=PASSWORD_MAX).contains(&password.len()) {
        return Err(AppError::bad_request(format!(
            "password must be {PASSWORD_MIN}-{PASSWORD_MAX} characters"
        )));
    }
    Ok(())
}

fn validate_vault(mode: StorageMode, vault: Option<Vault>) -> Result<Vault, AppError> {
    match mode {
        StorageMode::Plain => match vault {
            None | Some(Vault::Plain { version: 1 }) => Ok(Vault::plain()),
            Some(_) => Err(AppError::bad_request(
                "plain storage cannot have an encrypted vault",
            )),
        },
        StorageMode::Encrypted => {
            let Some(Vault::Encrypted {
                version,
                kdf,
                wrapped_dek_b64,
                verifier_b64,
            }) = vault
            else {
                return Err(AppError::bad_request(
                    "encrypted storage requires an encrypted vault",
                ));
            };
            if version != 1 {
                return Err(AppError::bad_request("unsupported vault version"));
            }
            if kdf.algo != "argon2id" {
                return Err(AppError::bad_request("vault KDF must be argon2id"));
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
    }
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
        let (events, _) = broadcast::channel(16);
        let unlocks = Arc::new(UnlockRegistry::new(Duration::from_mins(15), events));
        let service = Arc::new(AuthService::new(db, config, unlocks));
        (dir, service)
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
    fn rate_limiter_blocks_after_max() {
        let limiter = RateLimiter::new(2, Duration::from_secs(60));
        assert!(limiter.check("k"));
        assert!(limiter.check("k"));
        assert!(!limiter.check("k"));
        assert!(limiter.check("other"));
    }

    #[tokio::test]
    async fn plain_register_login_and_session() {
        let (_dir, service) = service().await;
        let response = service
            .register(RegisterInput {
                username: "alice".to_owned(),
                password: "correct horse".to_owned(),
                storage_mode: StorageMode::Plain,
                vault: None,
            })
            .await
            .expect("register");
        assert_eq!(response.user.username, "alice");

        let login = service
            .login(LoginInput {
                username: "alice".to_owned(),
                password: "correct horse".to_owned(),
            })
            .await
            .expect("login");
        assert!(matches!(login.vault, Vault::Plain { .. }));

        let session = service.validate_token(&login.token).await.expect("session");
        assert!(!service.session_response(&session).locked);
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
                storage_mode: StorageMode::Encrypted,
                vault: Some(vault),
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
        assert!(service
            .unlock(&session.user, &crypto::b64_encode(wrong.as_bytes()))
            .is_err());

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
        assert!(validate_vault(StorageMode::Encrypted, Some(Vault::plain())).is_err());
        let key = UserKey::generate();
        assert!(
            validate_vault(StorageMode::Encrypted, Some(encrypted_vault(&key, "alice"))).is_ok()
        );
    }
}
