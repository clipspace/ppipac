//! UniFFI surface for the ppipac core.
//!
//! This crate is a thin typed wrapper around [`ppipac_desktop_core`]. It exists
//! so the Swift app can call the shared Rust core without reimplementing the
//! vault crypto (Argon2id + XChaCha20-Poly1305) in Swift.
//!
//! [`core_version`] and [`CoreInfo`] prove the Swift ↔ Rust link. The real
//! vault unlock is [`PpipacSession::unlock`]: it logs in through the core API
//! client, unwraps the vault DEK with the core vault code, unlocks the server
//! session and returns the bootstrap inbox as small Swift-friendly records.

use std::sync::Arc;

use ppipac_desktop_core::api::ApiClient;
use ppipac_desktop_core::error::CoreError;
use ppipac_desktop_core::models::{ChatWithLastMessage, Vault};
use ppipac_desktop_core::vault::{self, VaultError};

uniffi::setup_scaffolding!("ppipac");

/// Facts about the core the app is linked against.
#[derive(Debug, Clone, uniffi::Record)]
pub struct CoreInfo {
    /// Static name of the shared core, not the bundle identifier.
    pub name: String,
    /// Workspace version of the Rust core.
    pub version: String,
    /// Minimum accepted vault PIN length, enforced by the Rust core.
    pub pin_min_length: u32,
}

impl CoreInfo {
    fn current() -> Self {
        Self {
            name: "ppipac-core".to_owned(),
            version: env!("CARGO_PKG_VERSION").to_owned(),
            pin_min_length: u32::try_from(ppipac_desktop_core::vault::PIN_MIN_LENGTH)
                .expect("PIN_MIN_LENGTH fits in u32"),
        }
    }
}

/// Version of the shared Rust core, displayed by the iOS app.
#[uniffi::export]
pub fn core_version() -> String {
    CoreInfo::current().version
}

/// Static facts about the shared Rust core.
#[uniffi::export]
pub fn core_info() -> CoreInfo {
    CoreInfo::current()
}

/// One inbox row the app can render without opening a message.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ChatSummary {
    pub id: String,
    pub title: String,
    pub unread: u32,
}

/// The account and inbox returned by a successful unlock.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct UnlockedAccount {
    /// Account name the server reported in the bootstrap.
    pub username: String,
    /// Inbox rows from the bootstrap, newest server order preserved.
    pub chats: Vec<ChatSummary>,
}

/// Typed unlock failures so Swift can show an honest message.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum PpipacError {
    /// Wrong account password or wrong vault PIN.
    #[error("{message}")]
    BadCredentials { message: String },
    /// The server could not be reached.
    #[error("{message}")]
    Network { message: String },
    /// The vault exists but its secret was not supplied.
    #[error("{message}")]
    Locked { message: String },
    /// Anything else, already phrased for a person.
    #[error("{message}")]
    Other { message: String },
}

impl PpipacError {
    fn from_core(error: CoreError) -> Self {
        match error {
            CoreError::Unauthorized => Self::BadCredentials {
                message: "Wrong username or password.".to_owned(),
            },
            CoreError::Vault(error) => Self::from_vault(error),
            CoreError::Network(_) | CoreError::Io(_) => Self::Network {
                message: "Could not reach the server. Check the URL and that ppipac is running."
                    .to_owned(),
            },
            CoreError::Locked => Self::Locked {
                message: "The vault is locked on the server. Unlock it to continue.".to_owned(),
            },
            other => Self::Other {
                message: other.user_message(),
            },
        }
    }

    fn from_vault(error: VaultError) -> Self {
        match error {
            VaultError::WrongPin | VaultError::VerifierMismatch => Self::BadCredentials {
                message: "That PIN did not unlock the vault.".to_owned(),
            },
            VaultError::PinTooShort => Self::BadCredentials {
                message: error.to_string(),
            },
            other => Self::Other {
                message: other.to_string(),
            },
        }
    }
}

/// A live connection to one ppipac server.
///
/// The API client keeps the session token after `unlock`, so later slices can
/// add chat and message calls without logging in again.
#[derive(uniffi::Object)]
pub struct PpipacSession {
    api: ApiClient,
}

#[uniffi::export(async_runtime = "tokio")]
impl PpipacSession {
    /// Connect to a server. Nothing is sent until `unlock` runs.
    #[uniffi::constructor]
    pub fn new(server_url: String) -> Result<Arc<Self>, PpipacError> {
        let api = ApiClient::new(&server_url).map_err(PpipacError::from_core)?;
        Ok(Arc::new(Self { api }))
    }

    /// Log in, unwrap the vault DEK in Rust, unlock the server session and
    /// load the bootstrap inbox.
    ///
    /// `pin` is the vault PIN. When the vault derives its key from the account
    /// password (`kek_source == "password"`), `pin` may be omitted.
    pub async fn unlock(
        &self,
        username: String,
        password: String,
        pin: Option<String>,
    ) -> Result<UnlockedAccount, PpipacError> {
        let login = self
            .api
            .login(username.trim(), &password)
            .await
            .map_err(PpipacError::from_core)?;

        if let Vault::Encrypted { kdf, .. } = &login.vault {
            let secret = match pin.filter(|value| !value.is_empty()) {
                Some(pin) => pin,
                None if kdf.kek_source.as_deref() == Some("password") => password,
                None => {
                    return Err(PpipacError::Locked {
                        message: "This vault is protected by a PIN. Enter it to unlock.".to_owned(),
                    });
                }
            };

            let vault = login.vault;
            let vault_username = login.user.username;
            // Argon2id is deliberately expensive; keep it off the async worker.
            let dek = tokio::task::spawn_blocking(move || {
                vault::unlock_vault(&vault, &secret, &vault_username)
            })
            .await
            .map_err(|error| PpipacError::Other {
                message: format!("Unlock task failed: {error}"),
            })?
            .map_err(PpipacError::from_vault)?;

            let encoded = dek.to_base64();
            self.api
                .unlock(encoded.as_str())
                .await
                .map_err(PpipacError::from_core)?;
        }

        let bootstrap = self.api.bootstrap().await.map_err(PpipacError::from_core)?;
        Ok(UnlockedAccount {
            username: bootstrap.user.username,
            chats: bootstrap.chats.into_iter().map(chat_summary).collect(),
        })
    }
}

fn chat_summary(entry: ChatWithLastMessage) -> ChatSummary {
    ChatSummary {
        id: entry.chat.id,
        title: entry.chat.title,
        unread: entry.chat.unread_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ppipac_desktop_core::models::Chat;
    use wiremock::matchers::{method, path};
    use wiremock::{Mock, MockServer, ResponseTemplate};

    fn chat(id: &str, title: &str, unread: u32) -> Chat {
        Chat {
            id: id.to_owned(),
            title: title.to_owned(),
            kind: "direct".to_owned(),
            avatar_url: None,
            last_message_at: None,
            unread_count: unread,
            archived: false,
            muted: false,
            source: "local".to_owned(),
            account_id: None,
            last_message_preview: None,
            disappearing_seconds: None,
        }
    }

    #[test]
    fn core_info_matches_the_workspace_version() {
        let info = core_info();
        assert_eq!(info.name, "ppipac-core");
        assert_eq!(info.version, env!("CARGO_PKG_VERSION"));
        assert_eq!(info.pin_min_length, 6);
        assert_eq!(core_version(), info.version);
    }

    #[test]
    fn summaries_keep_id_title_and_unread() {
        let summary = chat_summary(ChatWithLastMessage {
            chat: chat("c1", "Alice", 3),
            last_message: None,
        });
        assert_eq!(
            summary,
            ChatSummary {
                id: "c1".to_owned(),
                title: "Alice".to_owned(),
                unread: 3,
            }
        );
    }

    #[test]
    fn errors_stay_honest() {
        assert!(matches!(
            PpipacError::from_core(CoreError::Unauthorized),
            PpipacError::BadCredentials { .. }
        ));
        assert!(matches!(
            PpipacError::from_core(CoreError::Locked),
            PpipacError::Locked { .. }
        ));
        assert!(matches!(
            PpipacError::from_core(CoreError::Network("dns".to_owned())),
            PpipacError::Network { .. }
        ));
        assert!(matches!(
            PpipacError::from_vault(VaultError::WrongPin),
            PpipacError::BadCredentials { .. }
        ));
        assert!(matches!(
            PpipacError::from_vault(VaultError::MalformedVault),
            PpipacError::Other { .. }
        ));
    }

    #[tokio::test]
    async fn unlock_logs_in_unwraps_the_vault_and_returns_the_inbox() {
        let server = MockServer::start().await;
        let created = vault::create_vault("alice", "correct horse", vault::KdfCost::testing())
            .expect("vault");

        let user = serde_json::json!({
            "id": "u1",
            "username": "alice",
            "storage_mode": "encrypted",
            "created_at": "2026-01-01T00:00:00Z",
        });
        Mock::given(method("POST"))
            .and(path("/api/v1/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "user": user,
                "token": "pp_test",
                "vault": created.vault,
            })))
            .mount(&server)
            .await;
        Mock::given(method("POST"))
            .and(path("/api/v1/auth/unlock"))
            .respond_with(ResponseTemplate::new(200))
            .mount(&server)
            .await;
        Mock::given(method("GET"))
            .and(path("/api/v1/bootstrap"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "user": user,
                "chats": [
                    { "chat": chat("c1", "Alice", 2) },
                    { "chat": chat("c2", "Bob", 0) },
                ],
            })))
            .mount(&server)
            .await;

        let session = PpipacSession::new(server.uri()).expect("session");
        let unlocked = session
            .unlock(
                "alice".to_owned(),
                "account password".to_owned(),
                Some("correct horse".to_owned()),
            )
            .await
            .expect("unlock");

        assert_eq!(unlocked.username, "alice");
        assert_eq!(
            unlocked.chats,
            vec![
                ChatSummary {
                    id: "c1".to_owned(),
                    title: "Alice".to_owned(),
                    unread: 2,
                },
                ChatSummary {
                    id: "c2".to_owned(),
                    title: "Bob".to_owned(),
                    unread: 0,
                },
            ]
        );
    }

    #[tokio::test]
    async fn a_pin_vault_without_a_pin_stays_locked() {
        let server = MockServer::start().await;
        let created = vault::create_vault("alice", "correct horse", vault::KdfCost::testing())
            .expect("vault");
        Mock::given(method("POST"))
            .and(path("/api/v1/auth/login"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "user": {
                    "id": "u1",
                    "username": "alice",
                    "storage_mode": "encrypted",
                    "created_at": "2026-01-01T00:00:00Z",
                },
                "token": "pp_test",
                "vault": created.vault,
            })))
            .mount(&server)
            .await;

        let session = PpipacSession::new(server.uri()).expect("session");
        let error = session
            .unlock("alice".to_owned(), "account password".to_owned(), None)
            .await
            .expect_err("pin required");
        assert!(matches!(error, PpipacError::Locked { .. }));
    }
}
