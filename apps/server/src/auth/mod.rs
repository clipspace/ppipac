//! Authentication primitives and the in-memory unlock registry.
//!
//! Phase 0 defines the shape only. Password hashing (Argon2id) and bearer
//! session tokens land in phase 1. The unlock registry already enforces the
//! design rule that a DEK lives in memory only: entries are wrapped in
//! `Zeroizing` and dropped on lock or idle timeout.

#![allow(dead_code)]

use std::collections::HashMap;
use std::sync::RwLock;
use std::time::{Duration, Instant};

use argon2::password_hash::rand_core::OsRng;
use argon2::password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString};
use argon2::Argon2;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::Zeroizing;

/// Hash an account password with Argon2id in PHC string format.
pub fn hash_password(password: &str) -> Result<String, argon2::password_hash::Error> {
    let salt = SaltString::generate(&mut OsRng);
    Ok(Argon2::default()
        .hash_password(password.as_bytes(), &salt)?
        .to_string())
}

/// Check a password against a stored PHC hash. Returns false for malformed
/// hashes rather than leaking the parsing error to callers.
pub fn verify_password(password: &str, stored_hash: &str) -> bool {
    let Ok(parsed) = PasswordHash::new(stored_hash) else {
        return false;
    };
    Argon2::default()
        .verify_password(password.as_bytes(), &parsed)
        .is_ok()
}

/// Decrypted data-encryption key plus its last activity timestamp.
struct UnlockedKey {
    dek: Zeroizing<Vec<u8>>,
    last_used: Instant,
}

/// Process-wide set of unlocked users. Never persisted.
pub struct UnlockRegistry {
    entries: RwLock<HashMap<Uuid, UnlockedKey>>,
    idle_timeout: Duration,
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
    pub fn new(idle_timeout: Duration) -> Self {
        Self {
            entries: RwLock::new(HashMap::new()),
            idle_timeout,
        }
    }

    fn read(&self) -> std::sync::RwLockReadGuard<'_, HashMap<Uuid, UnlockedKey>> {
        self.entries
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn write(&self) -> std::sync::RwLockWriteGuard<'_, HashMap<Uuid, UnlockedKey>> {
        self.entries
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn unlock(&self, user_id: Uuid, dek: Vec<u8>) {
        self.write().insert(
            user_id,
            UnlockedKey {
                dek: Zeroizing::new(dek),
                last_used: Instant::now(),
            },
        );
    }

    pub fn lock(&self, user_id: Uuid) {
        // Dropping the `Zeroizing` key clears its memory here.
        self.write().remove(&user_id);
    }

    pub fn lock_all(&self) {
        self.write().clear();
    }

    pub fn is_unlocked(&self, user_id: Uuid) -> bool {
        let mut entries = self.write();
        let Some(entry) = entries.get_mut(&user_id) else {
            return false;
        };
        if entry.last_used.elapsed() > self.idle_timeout {
            entries.remove(&user_id);
            return false;
        }
        entry.last_used = Instant::now();
        true
    }

    /// Drop keys that have been idle for longer than the configured timeout.
    pub fn sweep(&self) {
        let now = Instant::now();
        self.write()
            .retain(|_, entry| now.duration_since(entry.last_used) <= self.idle_timeout);
    }
}

/// Claims carried by a signed session token.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionClaims {
    pub sub: Uuid,
    pub username: String,
    pub iat: i64,
    pub exp: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hashes_and_verifies_passwords() {
        let hash = hash_password("correct horse battery staple").expect("hash");
        assert!(verify_password("correct horse battery staple", &hash));
        assert!(!verify_password("wrong password", &hash));
        assert!(!verify_password("anything", "not-a-phc-hash"));
    }

    #[test]
    fn idle_keys_are_swept() {
        let registry = UnlockRegistry::new(Duration::from_millis(1));
        let user = Uuid::new_v4();
        registry.unlock(user, vec![7_u8; 32]);
        std::thread::sleep(Duration::from_millis(5));
        assert!(!registry.is_unlocked(user));
    }
}
