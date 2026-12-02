//! Filesystem layout for per-user data.
//!
//! ```text
//! data/
//!   server.db
//!   users/<username>/
//!     vault.json
//!     messages.db
//!     media/<media_id>
//!     whatsapp/creds.enc
//! ```
//!
//! Usernames are validated before being used as path segments; nothing in this
//! module may accept a caller-supplied path fragment unchecked.

#![allow(dead_code)]

use std::path::{Path, PathBuf};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("invalid username: {0}")]
    InvalidUsername(String),
}

/// Resolved paths for a single user.
#[derive(Debug, Clone)]
pub struct UserPaths {
    root: PathBuf,
}

impl UserPaths {
    pub fn new(data_dir: &Path, username: &str) -> Result<Self, StorageError> {
        validate_username(username)?;
        Ok(Self {
            root: data_dir.join("users").join(username),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn vault(&self) -> PathBuf {
        self.root.join("vault.json")
    }

    pub fn messages_db(&self) -> PathBuf {
        self.root.join("messages.db")
    }

    pub fn media_dir(&self) -> PathBuf {
        self.root.join("media")
    }

    pub fn media_file(&self, media_id: &str) -> Option<PathBuf> {
        // Media ids are opaque server-generated UUIDs; refuse anything that
        // could escape the media directory if that ever changes.
        if media_id.is_empty()
            || !media_id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        {
            return None;
        }
        Some(self.media_dir().join(media_id))
    }

    pub fn whatsapp_creds(&self) -> PathBuf {
        self.root.join("whatsapp").join("creds.enc")
    }
}

pub fn validate_username(username: &str) -> Result<(), StorageError> {
    let valid = (3..=64).contains(&username.len())
        && !username.starts_with('.')
        && username
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'));
    if valid {
        Ok(())
    } else {
        Err(StorageError::InvalidUsername(username.to_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_traversal() {
        assert!(validate_username("../etc").is_err());
        assert!(validate_username(".hidden").is_err());
        assert!(validate_username("alice").is_ok());
    }

    #[test]
    fn media_ids_are_single_segments() {
        let paths = UserPaths::new(Path::new("/tmp/ppipac"), "alice").expect("paths");
        assert!(paths.media_file("../../server.db").is_none());
        assert!(paths
            .media_file("9b0e5a4c-2a4b-4e0d-8f7e-3a6b5c4d2e1f")
            .is_some());
    }
}
