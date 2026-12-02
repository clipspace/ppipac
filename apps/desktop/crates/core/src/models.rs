//! Wire models shared by the HTTP client, cache, and UI.
//!
//! Field names mirror `packages/contracts/src/index.ts` exactly (snake_case)
//! so a payload can be deserialized without a translation layer.

use serde::{Deserialize, Serialize};
use serde_json::Value;

/* ------------------------------------------------------------------------- */
/* System and auth                                                           */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Health {
    pub status: String,
    pub version: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StorageMode {
    Encrypted,
    Plain,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub storage_mode: StorageMode,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultKdf {
    pub algo: String,
    pub salt_b64: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum Vault {
    Encrypted {
        version: u32,
        kdf: VaultKdf,
        wrapped_dek_b64: String,
        verifier_b64: String,
    },
    Plain {
        version: u32,
    },
}

impl Vault {
    #[must_use]
    pub fn is_encrypted(&self) -> bool {
        matches!(self, Self::Encrypted { .. })
    }

    #[must_use]
    pub fn plain() -> Self {
        Self::Plain { version: 1 }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuthResponse {
    pub user: User,
    pub token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginResponse {
    pub user: User,
    pub token: String,
    pub vault: Vault,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionResponse {
    pub user: User,
    pub expires_at: String,
    pub locked: bool,
}

/// Registration payload. The vault is omitted in plain mode when the server
/// accepts the default, but we always send an explicit plain vault for clarity.
#[derive(Debug, Clone, Serialize)]
pub struct RegisterRequest {
    pub username: String,
    pub password: String,
    pub storage_mode: StorageMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault: Option<Vault>,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoginRequest {
    pub username: String,
    pub password: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnlockRequest {
    pub dek_b64: String,
}

/* ------------------------------------------------------------------------- */
/* Chats and messages                                                        */
/* ------------------------------------------------------------------------- */

fn default_source() -> String {
    "local".to_owned()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Chat {
    pub id: String,
    pub title: String,
    pub kind: String,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub last_message_at: Option<String>,
    #[serde(default)]
    pub unread_count: u32,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub last_message_preview: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatWithLastMessage {
    pub chat: Chat,
    #[serde(default)]
    pub last_message: Option<Message>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaRef {
    pub id: String,
    pub kind: String,
    pub mime_type: String,
    #[serde(default)]
    pub file_name: Option<String>,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub thumbnail_available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    pub sender_id: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Message {
    pub id: String,
    pub chat_id: String,
    pub sender_id: String,
    pub direction: String,
    pub kind: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub media: Option<MediaRef>,
    pub timestamp: String,
    #[serde(default)]
    pub edited_at: Option<String>,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub deleted_at: Option<String>,
    #[serde(default)]
    pub deleted_reason: Option<String>,
    #[serde(default)]
    pub view_once: bool,
    #[serde(default)]
    pub viewed_at: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub reactions: Vec<Reaction>,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub raw_metadata: Option<Value>,
}

fn default_status() -> String {
    "sent".to_owned()
}

impl Message {
    #[must_use]
    pub fn is_outgoing(&self) -> bool {
        self.direction == "outgoing"
    }

    #[must_use]
    pub fn is_failed(&self) -> bool {
        self.status == "failed"
    }

    #[must_use]
    pub fn is_pending(&self) -> bool {
        self.status == "pending"
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessagePage {
    pub messages: Vec<Message>,
    #[serde(default)]
    pub has_more: bool,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessageCreate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub view_once: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessagePatch {
    pub text: String,
}

/* ------------------------------------------------------------------------- */
/* Media                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaResponse {
    pub media: MediaRef,
}

/* ------------------------------------------------------------------------- */
/* WhatsApp                                                                  */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppStatus {
    #[serde(default = "default_wa_state")]
    pub state: String,
    #[serde(default)]
    pub connected: bool,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub last_error: Option<String>,
    #[serde(default)]
    pub updated_at: String,
}

fn default_wa_state() -> String {
    "disconnected".to_owned()
}

impl Default for WhatsAppStatus {
    fn default() -> Self {
        Self {
            state: default_wa_state(),
            connected: false,
            phone_number: None,
            last_error: None,
            updated_at: String::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contact {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

/* ------------------------------------------------------------------------- */
/* Bootstrap / sync                                                          */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatsResponse {
    #[serde(default)]
    pub chats: Vec<Chat>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContactsResponse {
    #[serde(default)]
    pub contacts: Vec<Contact>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BootstrapResponse {
    pub user: User,
    #[serde(default)]
    pub chats: Vec<ChatWithLastMessage>,
    #[serde(default)]
    pub contacts: Vec<Contact>,
    #[serde(default)]
    pub whatsapp: Option<WhatsAppStatus>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub server_time: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SyncResponse {
    #[serde(default)]
    pub chats: Vec<Chat>,
    #[serde(default)]
    pub messages: Vec<Message>,
    #[serde(default)]
    pub contacts: Vec<Contact>,
    #[serde(default)]
    pub whatsapp: Option<WhatsAppStatus>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub has_more: bool,
}

/* ------------------------------------------------------------------------- */
/* WebSocket events                                                          */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WsEvent {
    Ready {
        version: String,
        protocol: i64,
        user_id: Option<String>,
    },
    MessageNew(Message),
    MessageUpdated(Message),
    MessageDeleted {
        message_id: String,
        chat_id: String,
        deleted_at: String,
        deleted_reason: Option<String>,
    },
    ChatUpdated(Chat),
    Receipt {
        chat_id: String,
        message_ids: Vec<String>,
        status: String,
        timestamp: String,
    },
    Presence {
        chat_id: String,
        user_id: String,
        status: String,
        timestamp: String,
    },
    Typing {
        chat_id: String,
        user_id: String,
        is_typing: bool,
        timestamp: String,
    },
    WhatsAppQr {
        qr: String,
        expires_at: String,
    },
    WhatsAppStatus(WhatsAppStatus),
    VaultLocked,
    VaultUnlocked,
    Error {
        code: String,
        message: String,
        request_id: Option<String>,
    },
    Pong,
    /// A well-formed event this client does not know yet. Ignored by the UI.
    Unknown {
        kind: String,
    },
}

impl WsEvent {
    /// Parse the server envelope `{ "type": "...", "data": { ... } }`.
    ///
    /// Unknown event types are accepted as [`WsEvent::Unknown`] so a newer
    /// server cannot break an older client.
    pub fn from_value(value: Value) -> Result<Self, serde_json::Error> {
        let kind = value
            .get("type")
            .and_then(Value::as_str)
            .ok_or_else(|| serde_error("websocket event is missing a type"))?
            .to_owned();
        let data = value.get("data").cloned().unwrap_or(Value::Null);

        let event = match kind.as_str() {
            "ready" => {
                let data: ReadyData = serde_json::from_value(data)?;
                Self::Ready {
                    version: data.version,
                    protocol: data.protocol,
                    user_id: data.user_id,
                }
            }
            "message.new" => Self::MessageNew(serde_json::from_value::<MessageData>(data)?.message),
            "message.updated" => {
                Self::MessageUpdated(serde_json::from_value::<MessageData>(data)?.message)
            }
            "message.deleted" => {
                let data: MessageDeletedData = serde_json::from_value(data)?;
                Self::MessageDeleted {
                    message_id: data.message_id,
                    chat_id: data.chat_id,
                    deleted_at: data.deleted_at,
                    deleted_reason: data.deleted_reason,
                }
            }
            "chat.updated" => Self::ChatUpdated(serde_json::from_value::<ChatData>(data)?.chat),
            "receipt" => {
                let data: ReceiptData = serde_json::from_value(data)?;
                Self::Receipt {
                    chat_id: data.chat_id,
                    message_ids: data.message_ids,
                    status: data.status,
                    timestamp: data.timestamp,
                }
            }
            "presence" => {
                let data: PresenceData = serde_json::from_value(data)?;
                Self::Presence {
                    chat_id: data.chat_id,
                    user_id: data.user_id,
                    status: data.status,
                    timestamp: data.timestamp,
                }
            }
            "typing" => {
                let data: TypingData = serde_json::from_value(data)?;
                Self::Typing {
                    chat_id: data.chat_id,
                    user_id: data.user_id,
                    is_typing: data.is_typing,
                    timestamp: data.timestamp,
                }
            }
            "whatsapp.qr" => {
                let data: WhatsAppQrData = serde_json::from_value(data)?;
                Self::WhatsAppQr {
                    qr: data.qr,
                    expires_at: data.expires_at,
                }
            }
            "whatsapp.status" => {
                Self::WhatsAppStatus(serde_json::from_value::<WhatsAppStatus>(data)?)
            }
            "vault.locked" => Self::VaultLocked,
            "vault.unlocked" => Self::VaultUnlocked,
            "error" => {
                let data: ErrorData = serde_json::from_value(data)?;
                Self::Error {
                    code: data.code,
                    message: data.message,
                    request_id: data.request_id,
                }
            }
            "pong" => Self::Pong,
            _ => Self::Unknown { kind },
        };

        Ok(event)
    }

    pub fn from_json_str(json: &str) -> Result<Self, serde_json::Error> {
        Self::from_value(serde_json::from_str(json)?)
    }

    #[must_use]
    pub fn kind(&self) -> &str {
        match self {
            Self::Ready { .. } => "ready",
            Self::MessageNew(_) => "message.new",
            Self::MessageUpdated(_) => "message.updated",
            Self::MessageDeleted { .. } => "message.deleted",
            Self::ChatUpdated(_) => "chat.updated",
            Self::Receipt { .. } => "receipt",
            Self::Presence { .. } => "presence",
            Self::Typing { .. } => "typing",
            Self::WhatsAppQr { .. } => "whatsapp.qr",
            Self::WhatsAppStatus(_) => "whatsapp.status",
            Self::VaultLocked => "vault.locked",
            Self::VaultUnlocked => "vault.unlocked",
            Self::Error { .. } => "error",
            Self::Pong => "pong",
            Self::Unknown { kind } => kind,
        }
    }
}

fn serde_error(message: &str) -> serde_json::Error {
    serde_json::Error::io(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        message.to_owned(),
    ))
}

#[derive(Debug, Deserialize)]
struct ReadyData {
    #[serde(default)]
    version: String,
    #[serde(default)]
    protocol: i64,
    #[serde(default)]
    user_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct MessageData {
    message: Message,
}

#[derive(Debug, Deserialize)]
struct MessageDeletedData {
    message_id: String,
    chat_id: String,
    deleted_at: String,
    #[serde(default)]
    deleted_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ChatData {
    chat: Chat,
}

#[derive(Debug, Deserialize)]
struct ReceiptData {
    chat_id: String,
    #[serde(default)]
    message_ids: Vec<String>,
    status: String,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct PresenceData {
    chat_id: String,
    user_id: String,
    status: String,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct TypingData {
    chat_id: String,
    user_id: String,
    #[serde(default)]
    is_typing: bool,
    timestamp: String,
}

#[derive(Debug, Deserialize)]
struct WhatsAppQrData {
    qr: String,
    expires_at: String,
}

#[derive(Debug, Deserialize)]
struct ErrorData {
    code: String,
    message: String,
    #[serde(default)]
    request_id: Option<String>,
}
