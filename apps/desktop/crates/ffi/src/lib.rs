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

use std::sync::{Arc, Mutex};

use ppipac_desktop_core::api::ApiClient;
use ppipac_desktop_core::error::CoreError;
use ppipac_desktop_core::models::{ChatWithLastMessage, Message, MessageCreate, Vault, WsEvent};
use ppipac_desktop_core::realtime::{self, RealtimeEvent};
use ppipac_desktop_core::vault::{self, VaultError};
use tokio::sync::mpsc::UnboundedReceiver;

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

/// One message row, flattened for Swift.
///
/// `sender` is the sender id the core knows (`Message::sender_id`): the
/// server does not send a display name per message, and the FFI layer does
/// not invent one. `timestamp_millis` is the RFC 3339 timestamp converted to
/// Unix milliseconds; an unparseable timestamp becomes `0` instead of
/// pretending the message is recent.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MessageSummary {
    pub id: String,
    pub chat_id: String,
    pub sender: String,
    pub text: Option<String>,
    pub timestamp_millis: i64,
    pub outgoing: bool,
    pub status: String,
}

/// One realtime update for a subscribed chat, already filtered by chat and
/// flattened to the same small records the rest of the FFI returns.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ChatEvent {
    /// A message arrived (incoming or the stored copy of a sent one).
    MessageAdded { message: MessageSummary },
    /// An existing message changed (edited, delivered, read, ...).
    MessageUpdated { message: MessageSummary },
    /// A message was deleted for everyone.
    MessageDeleted { message_id: String },
    /// Chat metadata changed (title, unread count, ...).
    ChatUpdated { chat: ChatSummary },
    /// The socket dropped and connected again. Events are hints, not a
    /// durable log, so the app should reload the chat when this arrives.
    Reconnected,
}

/// Callback the app implements to receive [`ChatEvent`]s.
///
/// UniFFI calls it from a tokio worker thread, never the main thread, so the
/// app-side implementation must hop to the main actor before touching UI.
#[uniffi::export(callback_interface)]
pub trait ChatListener: Send + Sync {
    fn on_event(&self, event: ChatEvent);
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

    /// One page of messages for a chat. `before` is the message id cursor for
    /// an older page; the app decides how to order rows for display.
    pub async fn messages(
        &self,
        chat_id: String,
        before: Option<String>,
        limit: u32,
    ) -> Result<Vec<MessageSummary>, PpipacError> {
        let page = self
            .api
            .messages(&chat_id, before.as_deref(), limit, false)
            .await
            .map_err(PpipacError::from_core)?;
        Ok(page.messages.into_iter().map(message_summary).collect())
    }

    /// Send a text message and return the stored row.
    pub async fn send_message(
        &self,
        chat_id: String,
        text: String,
    ) -> Result<MessageSummary, PpipacError> {
        let input = MessageCreate {
            text: Some(text),
            ..MessageCreate::default()
        };
        let message = self
            .api
            .send_message(&chat_id, &input)
            .await
            .map_err(PpipacError::from_core)?;
        Ok(message_summary(message))
    }

    /// Listen to realtime events for one chat.
    ///
    /// Runs the core WebSocket client on the tokio runtime, filters the
    /// stream down to `chat_id` and calls `listener` for every mapped event.
    /// The returned handle stops the socket and the callback when it is
    /// closed or dropped. Requires a session that has been unlocked.
    pub async fn subscribe_chat(
        &self,
        chat_id: String,
        listener: Box<dyn ChatListener>,
    ) -> Result<Arc<ChatSubscription>, PpipacError> {
        let token = self.api.token().ok_or_else(|| PpipacError::Locked {
            message: "Unlock the vault before subscribing to a chat.".to_owned(),
        })?;
        let base_url = self.api.base_url().to_string();
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel();
        let handle = realtime::spawn(base_url, token, sender);
        let task = tokio::spawn(forward_events(receiver, chat_id, listener));
        Ok(Arc::new(ChatSubscription {
            inner: Mutex::new(Some(SubscriptionInner { handle, task })),
        }))
    }
}

/// Live realtime subscription for one chat.
///
/// `close()` is idempotent; the socket and the callback stop either way.
#[derive(uniffi::Object)]
pub struct ChatSubscription {
    inner: Mutex<Option<SubscriptionInner>>,
}

struct SubscriptionInner {
    handle: realtime::RealtimeHandle,
    task: tokio::task::JoinHandle<()>,
}

#[uniffi::export]
impl ChatSubscription {
    /// Stop the socket and the listener callback.
    pub fn close(&self) {
        let inner = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        if let Some(inner) = inner {
            inner.handle.stop();
            inner.task.abort();
        }
    }
}

impl Drop for ChatSubscription {
    fn drop(&mut self) {
        self.close();
    }
}

/// Drain the realtime stream until the socket stops, mapping and filtering
/// each event for one chat before handing it to the app.
async fn forward_events(
    mut receiver: UnboundedReceiver<RealtimeEvent>,
    chat_id: String,
    listener: Box<dyn ChatListener>,
) {
    let mut connected_before = false;
    while let Some(event) = receiver.recv().await {
        if let Some(event) = chat_event(event, &chat_id, &mut connected_before) {
            listener.on_event(event);
        }
    }
}

fn chat_event(
    event: RealtimeEvent,
    chat_id: &str,
    connected_before: &mut bool,
) -> Option<ChatEvent> {
    match event {
        RealtimeEvent::Connected => {
            if *connected_before {
                Some(ChatEvent::Reconnected)
            } else {
                *connected_before = true;
                None
            }
        }
        RealtimeEvent::Event(event) => ws_chat_event(*event, chat_id),
        _ => None,
    }
}

/// Map a server event to a [`ChatEvent`], ignoring every other chat and every
/// event type this slice does not surface.
fn ws_chat_event(event: WsEvent, chat_id: &str) -> Option<ChatEvent> {
    match event {
        WsEvent::MessageNew(message) if message.chat_id == chat_id => {
            Some(ChatEvent::MessageAdded {
                message: message_summary(message),
            })
        }
        WsEvent::MessageUpdated(message) if message.chat_id == chat_id => {
            Some(ChatEvent::MessageUpdated {
                message: message_summary(message),
            })
        }
        WsEvent::MessageDeleted {
            message_id,
            chat_id: deleted_chat,
            ..
        } if deleted_chat == chat_id => Some(ChatEvent::MessageDeleted { message_id }),
        WsEvent::ChatUpdated(chat) if chat.id == chat_id => Some(ChatEvent::ChatUpdated {
            chat: chat_summary(ChatWithLastMessage {
                chat,
                last_message: None,
            }),
        }),
        _ => None,
    }
}

fn chat_summary(entry: ChatWithLastMessage) -> ChatSummary {
    ChatSummary {
        id: entry.chat.id,
        title: entry.chat.title,
        unread: entry.chat.unread_count,
    }
}

fn message_summary(message: Message) -> MessageSummary {
    let millis = timestamp_millis(&message.timestamp);
    let outgoing = message.is_outgoing();
    MessageSummary {
        id: message.id,
        chat_id: message.chat_id,
        sender: message.sender_id,
        text: message.text,
        timestamp_millis: millis,
        outgoing,
        status: message.status,
    }
}

/// RFC 3339 to Unix milliseconds. `0` when the core timestamp is not a date
/// the app can place on a timeline; never `now`, which would reorder history.
fn timestamp_millis(timestamp: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(timestamp)
        .map(|value| value.timestamp_millis())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use ppipac_desktop_core::models::Chat;
    use wiremock::matchers::{body_partial_json, method, path, query_param};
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

    fn message(
        id: &str,
        chat_id: &str,
        sender: &str,
        direction: &str,
        text: Option<&str>,
        timestamp: &str,
        status: &str,
    ) -> Message {
        Message {
            id: id.to_owned(),
            chat_id: chat_id.to_owned(),
            sender_id: sender.to_owned(),
            direction: direction.to_owned(),
            kind: "text".to_owned(),
            text: text.map(str::to_owned),
            media: None,
            timestamp: timestamp.to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "local".to_owned(),
            account_id: None,
            status: status.to_owned(),
            starred: false,
            raw_metadata: None,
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
    fn message_summaries_flatten_the_core_model() {
        let summary = message_summary(message(
            "m1",
            "c1",
            "alice",
            "incoming",
            Some("hello"),
            "2026-12-15T10:30:00Z",
            "sent",
        ));
        assert_eq!(
            summary,
            MessageSummary {
                id: "m1".to_owned(),
                chat_id: "c1".to_owned(),
                sender: "alice".to_owned(),
                text: Some("hello".to_owned()),
                timestamp_millis: 1_797_330_600_000,
                outgoing: false,
                status: "sent".to_owned(),
            }
        );
    }

    #[test]
    fn outgoing_messages_are_marked_and_media_text_stays_empty() {
        let summary = message_summary(message(
            "m2",
            "c1",
            "me",
            "outgoing",
            None,
            "2026-12-15T10:31:00Z",
            "pending",
        ));
        assert!(summary.outgoing);
        assert_eq!(summary.text, None);
        assert_eq!(summary.status, "pending");
    }

    #[test]
    fn an_unparseable_timestamp_becomes_zero_not_now() {
        assert_eq!(timestamp_millis("not a date"), 0);
        assert_eq!(timestamp_millis(""), 0);
    }

    #[tokio::test]
    async fn messages_lists_a_page_as_summaries() {
        let server = MockServer::start().await;
        let stored = message(
            "m1",
            "c1",
            "alice",
            "incoming",
            Some("hi"),
            "2026-12-15T10:30:00Z",
            "sent",
        );
        Mock::given(method("GET"))
            .and(path("/api/v1/chats/c1/messages"))
            .and(query_param("limit", "50"))
            .respond_with(ResponseTemplate::new(200).set_body_json(serde_json::json!({
                "messages": [stored],
                "has_more": false,
            })))
            .mount(&server)
            .await;

        let session = PpipacSession::new(server.uri()).expect("session");
        let rows = session
            .messages("c1".to_owned(), None, 50)
            .await
            .expect("messages");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "m1");
        assert_eq!(rows[0].chat_id, "c1");
        assert_eq!(rows[0].sender, "alice");
        assert_eq!(rows[0].text.as_deref(), Some("hi"));
        assert!(!rows[0].outgoing);
    }

    #[tokio::test]
    async fn send_message_posts_text_and_returns_the_stored_row() {
        let server = MockServer::start().await;
        let stored = message(
            "m3",
            "c1",
            "me",
            "outgoing",
            Some("hello"),
            "2026-12-15T10:32:00Z",
            "sent",
        );
        Mock::given(method("POST"))
            .and(path("/api/v1/chats/c1/messages"))
            .and(body_partial_json(serde_json::json!({ "text": "hello" })))
            .respond_with(ResponseTemplate::new(200).set_body_json(stored))
            .mount(&server)
            .await;

        let session = PpipacSession::new(server.uri()).expect("session");
        let sent = session
            .send_message("c1".to_owned(), "hello".to_owned())
            .await
            .expect("send");
        assert_eq!(sent.id, "m3");
        assert!(sent.outgoing);
        assert_eq!(sent.text.as_deref(), Some("hello"));
    }

    #[test]
    fn message_events_map_for_the_subscribed_chat() {
        let added = ws_chat_event(
            WsEvent::MessageNew(message(
                "m1",
                "c1",
                "alice",
                "incoming",
                Some("hi"),
                "2026-12-15T10:30:00Z",
                "sent",
            )),
            "c1",
        );
        assert_eq!(
            added,
            Some(ChatEvent::MessageAdded {
                message: MessageSummary {
                    id: "m1".to_owned(),
                    chat_id: "c1".to_owned(),
                    sender: "alice".to_owned(),
                    text: Some("hi".to_owned()),
                    timestamp_millis: 1_797_330_600_000,
                    outgoing: false,
                    status: "sent".to_owned(),
                },
            })
        );

        let updated = ws_chat_event(
            WsEvent::MessageUpdated(message(
                "m1",
                "c1",
                "me",
                "outgoing",
                Some("edited"),
                "2026-12-15T10:31:00Z",
                "sent",
            )),
            "c1",
        );
        assert!(matches!(
            updated,
            Some(ChatEvent::MessageUpdated { message }) if message.outgoing
        ));
    }

    #[test]
    fn other_chats_and_unrelated_events_are_filtered_out() {
        assert_eq!(
            ws_chat_event(
                WsEvent::MessageNew(message(
                    "m2",
                    "c2",
                    "bob",
                    "incoming",
                    Some("not mine"),
                    "2026-12-15T10:30:00Z",
                    "sent",
                )),
                "c1",
            ),
            None
        );
        assert_eq!(
            ws_chat_event(
                WsEvent::MessageDeleted {
                    message_id: "m3".to_owned(),
                    chat_id: "c2".to_owned(),
                    deleted_at: "2026-12-15T10:32:00Z".to_owned(),
                    deleted_reason: None,
                },
                "c1",
            ),
            None
        );
        assert_eq!(ws_chat_event(WsEvent::Pong, "c1"), None);
    }

    #[test]
    fn deleted_and_updated_chats_keep_their_ids() {
        assert_eq!(
            ws_chat_event(
                WsEvent::MessageDeleted {
                    message_id: "m3".to_owned(),
                    chat_id: "c1".to_owned(),
                    deleted_at: "2026-12-15T10:32:00Z".to_owned(),
                    deleted_reason: Some("gone".to_owned()),
                },
                "c1",
            ),
            Some(ChatEvent::MessageDeleted {
                message_id: "m3".to_owned(),
            })
        );
        assert_eq!(
            ws_chat_event(WsEvent::ChatUpdated(chat("c1", "Alice", 4)), "c1"),
            Some(ChatEvent::ChatUpdated {
                chat: ChatSummary {
                    id: "c1".to_owned(),
                    title: "Alice".to_owned(),
                    unread: 4,
                },
            })
        );
    }

    #[test]
    fn the_first_connect_is_silent_and_a_reconnect_is_not() {
        let mut connected_before = false;
        assert_eq!(
            chat_event(RealtimeEvent::Connected, "c1", &mut connected_before),
            None
        );
        assert_eq!(
            chat_event(
                RealtimeEvent::Disconnected {
                    reason: "closed".to_owned(),
                },
                "c1",
                &mut connected_before,
            ),
            None
        );
        assert_eq!(
            chat_event(RealtimeEvent::Connected, "c1", &mut connected_before),
            Some(ChatEvent::Reconnected)
        );
    }

    #[derive(Clone, Default)]
    struct RecordingListener {
        events: Arc<Mutex<Vec<ChatEvent>>>,
    }

    impl ChatListener for RecordingListener {
        fn on_event(&self, event: ChatEvent) {
            self.events.lock().expect("events lock").push(event);
        }
    }

    #[tokio::test]
    async fn the_listener_receives_only_events_for_its_chat() {
        let (sender, receiver) = tokio::sync::mpsc::unbounded_channel();
        let listener = RecordingListener::default();
        let task = tokio::spawn(forward_events(
            receiver,
            "c1".to_owned(),
            Box::new(listener.clone()),
        ));

        sender.send(RealtimeEvent::Connected).expect("send");
        sender
            .send(RealtimeEvent::Event(Box::new(WsEvent::MessageNew(
                message(
                    "m1",
                    "c1",
                    "alice",
                    "incoming",
                    Some("hi"),
                    "2026-12-15T10:30:00Z",
                    "sent",
                ),
            ))))
            .expect("send");
        sender
            .send(RealtimeEvent::Event(Box::new(WsEvent::MessageNew(
                message(
                    "m2",
                    "c2",
                    "bob",
                    "incoming",
                    Some("other chat"),
                    "2026-12-15T10:31:00Z",
                    "sent",
                ),
            ))))
            .expect("send");
        sender.send(RealtimeEvent::Connected).expect("send");
        drop(sender);
        task.await.expect("forwarder");

        let events = listener.events.lock().expect("events lock").clone();
        assert_eq!(events.len(), 2);
        assert!(matches!(
            &events[0],
            ChatEvent::MessageAdded { message } if message.id == "m1"
        ));
        assert_eq!(events[1], ChatEvent::Reconnected);
    }

    #[tokio::test]
    async fn subscribing_before_unlock_stays_locked() {
        let server = MockServer::start().await;
        let session = PpipacSession::new(server.uri()).expect("session");
        let result = session
            .subscribe_chat("c1".to_owned(), Box::new(RecordingListener::default()))
            .await;
        assert!(matches!(result, Err(PpipacError::Locked { .. })));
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
