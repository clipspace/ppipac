//! Errors shared across the core crate.

use thiserror::Error;

use crate::vault::VaultError;

#[derive(Debug, Error)]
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
    #[error("conflict: {0}")]
    Conflict(String),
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
            Self::Conflict(message) => message.clone(),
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
            Self::Http { message, .. } => message.clone(),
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
