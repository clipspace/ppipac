//! Errors shared across the core crate.

use thiserror::Error;

use crate::vault::VaultError;

/// Copy shown whenever the server or a legacy account still points at plain
/// storage. Kept in one place so the API, login flow and config migration all
/// surface the same clear instruction.
pub const ENCRYPTED_STORAGE_REQUIRED: &str =
    "Encrypted storage is required. This account still uses legacy plain storage; migrate it, then sign in again.";

#[derive(Debug, Clone, Error)]
pub enum CoreError {
    #[error("network error: {0}")]
    Network(String),
    #[error("HTTP {status} ({code}): {message}")]
    Http {
        status: u16,
        code: String,
        message: String,
    },
    #[error("unauthorized: sign in again")]
    Unauthorized,
    #[error("the vault is locked")]
    Locked,
    #[error("content is gone")]
    Gone,
    #[error("not found")]
    NotFound,
    #[error("conflict ({code}): {message}")]
    Conflict { code: String, message: String },
    #[error("this source does not support that action: {0}")]
    UnsupportedCapability(String),
    #[error("that bridge account no longer exists")]
    AccountNotFound,
    #[error("the poll is closed")]
    PollClosed,
    #[error("you already voted in that poll")]
    AlreadyVoted,
    #[error("the bridge is unavailable")]
    BridgeUnavailable,
    #[error("encrypted storage is required")]
    EncryptedStorageRequired,
    #[error("could not decode the response: {0}")]
    Decode(String),
    #[error("invalid server URL: {0}")]
    Url(String),
    #[error(transparent)]
    Vault(#[from] VaultError),
    #[error("cache error: {0}")]
    Cache(String),
    #[error("I/O error: {0}")]
    Io(String),
    #[error("unsupported: {0}")]
    Unsupported(String),
}

impl CoreError {
    #[must_use]
    pub fn is_unauthorized(&self) -> bool {
        matches!(self, Self::Unauthorized)
    }

    #[must_use]
    pub fn is_locked(&self) -> bool {
        matches!(self, Self::Locked)
    }

    #[must_use]
    pub fn is_gone(&self) -> bool {
        matches!(self, Self::Gone)
    }

    #[must_use]
    pub fn is_not_found(&self) -> bool {
        matches!(self, Self::NotFound)
    }

    #[must_use]
    pub fn is_bridge_unavailable(&self) -> bool {
        matches!(self, Self::BridgeUnavailable)
    }

    /// Stable server error code when the transport preserved one.
    #[must_use]
    pub fn code(&self) -> Option<&str> {
        match self {
            Self::Http { code, .. } | Self::Conflict { code, .. } => Some(code.as_str()),
            Self::Unauthorized => Some("unauthorized"),
            Self::Locked => Some("locked"),
            Self::Gone => Some("gone"),
            Self::NotFound => Some("not_found"),
            Self::BridgeUnavailable => Some("bridge_unavailable"),
            Self::EncryptedStorageRequired => Some("encrypted_storage_required"),
            Self::UnsupportedCapability(_) => Some("unsupported_capability"),
            Self::AccountNotFound => Some("account_not_found"),
            Self::PollClosed => Some("poll_closed"),
            Self::AlreadyVoted => Some("already_voted"),
            Self::Network(_) => Some("network_error"),
            Self::Io(_) => Some("io_error"),
            Self::Decode(_) => Some("invalid_response"),
            Self::Url(_) => Some("invalid_url"),
            Self::Vault(_) | Self::Cache(_) | Self::Unsupported(_) => None,
        }
    }

    /// HTTP status when this error came from an HTTP response.
    #[must_use]
    pub fn http_status(&self) -> Option<u16> {
        match self {
            Self::Http { status, .. } => Some(*status),
            Self::Unauthorized => Some(401),
            Self::NotFound => Some(404),
            Self::Locked => Some(423),
            Self::Gone => Some(410),
            Self::BridgeUnavailable => Some(502),
            Self::Conflict { .. } => Some(409),
            _ => None,
        }
    }

    /// A transport failure or a server 5xx: the request did not get a real
    /// application answer, so the local key/cache may be used and retried.
    #[must_use]
    pub fn is_network_or_server_failure(&self) -> bool {
        matches!(
            self,
            Self::Network(_) | Self::Io(_) | Self::BridgeUnavailable
        ) || self.http_status().is_some_and(|status| status >= 500)
    }

    /// A short, non-technical sentence suitable for inline UI copy.
    #[must_use]
    pub fn user_message(&self) -> String {
        match self {
            Self::Network(_) | Self::Io(_) => {
                "Could not reach the server. Check the URL and that ppipac is running.".to_owned()
            }
            Self::Unauthorized => "Your session ended. Sign in again.".to_owned(),
            Self::Locked => "The vault is locked. Unlock to continue.".to_owned(),
            Self::Gone => "This view-once media was already opened and is gone.".to_owned(),
            Self::NotFound => "That item no longer exists.".to_owned(),
            Self::Conflict { code, message } => {
                if is_plain_storage_code(code) {
                    ENCRYPTED_STORAGE_REQUIRED.to_owned()
                } else {
                    message.clone()
                }
            }
            Self::EncryptedStorageRequired => ENCRYPTED_STORAGE_REQUIRED.to_owned(),
            Self::UnsupportedCapability(message) => {
                if message.trim().is_empty() {
                    "This source does not support that action.".to_owned()
                } else {
                    message.clone()
                }
            }
            Self::AccountNotFound => {
                "That bridge account no longer exists. Refresh the list.".to_owned()
            }
            Self::PollClosed => "This poll is closed.".to_owned(),
            Self::AlreadyVoted => "You already voted in this poll.".to_owned(),
            Self::BridgeUnavailable => {
                "The bridge is unavailable. Messages will sync when it reconnects.".to_owned()
            }
            Self::Http { code, message, .. } => {
                if is_plain_storage_code(code) {
                    ENCRYPTED_STORAGE_REQUIRED.to_owned()
                } else {
                    message.clone()
                }
            }
            Self::Decode(_) => {
                "The server returned something this client could not read.".to_owned()
            }
            Self::Url(_) => "That server URL is not valid.".to_owned(),
            Self::Vault(error) => error.to_string(),
            Self::Cache(_) => "The local cache could not be read.".to_owned(),
            Self::Unsupported(message) => message.clone(),
        }
    }
}

pub type Result<T> = std::result::Result<T, CoreError>;

/// Server or transport error codes that mean the account still uses the
/// removed plain-storage mode.
pub fn is_plain_storage_code(code: &str) -> bool {
    matches!(
        code.trim().to_ascii_lowercase().as_str(),
        "plain_mode"
            | "plain_mode_unsupported"
            | "encrypted_storage_required"
            | "vault_migration_required"
            | "migration_required"
    )
}
