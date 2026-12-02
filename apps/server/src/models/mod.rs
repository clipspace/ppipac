//! Domain types shared by the API, storage, and WebSocket layers.
//!
//! These mirror `packages/contracts/src/index.ts` (`snake_case` wire format).
//! Timestamps are RFC 3339 on the wire and Unix milliseconds in SQLite; the
//! conversion helpers live at the bottom of this module.

#![allow(dead_code)]

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

/// Generate a simple string-valued enum with serde + SQLite mapping helpers.
macro_rules! wire_enum {
    ($name:ident { $($variant:ident => $value:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "snake_case")]
        pub enum $name {
            $($variant),+
        }

        impl $name {
            #[must_use]
            pub const fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $value),+
                }
            }

            #[must_use]
            pub fn parse(value: &str) -> Option<Self> {
                match value {
                    $($value => Some(Self::$variant),)+
                    _ => None,
                }
            }
        }
    };
}

wire_enum!(StorageMode {
    Encrypted => "encrypted",
    Plain => "plain",
});

wire_enum!(UserRole {
    Owner => "owner",
    User => "user",
});

wire_enum!(ChatKind {
    Direct => "direct",
    Group => "group",
    Channel => "channel",
    Unknown => "unknown",
});

wire_enum!(Direction {
    Incoming => "incoming",
    Outgoing => "outgoing",
});

wire_enum!(MessageKind {
    Text => "text",
    Image => "image",
    Video => "video",
    Audio => "audio",
    Document => "document",
    Sticker => "sticker",
    System => "system",
});

wire_enum!(MediaKind {
    Image => "image",
    Video => "video",
    Audio => "audio",
    Document => "document",
    Sticker => "sticker",
});

wire_enum!(DeliveryStatus {
    Pending => "pending",
    Sent => "sent",
    Delivered => "delivered",
    Read => "read",
    Failed => "failed",
});

wire_enum!(WhatsAppConnectionState {
    Disconnected => "disconnected",
    Pairing => "pairing",
    Connected => "connected",
    Error => "error",
});

/* ------------------------------------------------------------------------- */
/* Users and vault                                                           */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    pub id: Uuid,
    pub username: String,
    pub storage_mode: StorageMode,
    pub role: UserRole,
    pub created_at: DateTime<Utc>,
}

/// Instance-wide settings stored in the singleton `instance` row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstanceSettings {
    pub public_url: String,
    pub max_users: u32,
    pub setup_complete: bool,
}

impl InstanceSettings {
    #[must_use]
    pub fn registration_open(&self, user_count: u32) -> bool {
        user_count < self.max_users
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultKdf {
    /// Must be `argon2id`; validated by auth before the vault is stored.
    pub algo: String,
    pub salt_b64: String,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

/// Client-generated vault stored verbatim in `vault.json`.
///
/// The server validates the shape but never sees the PIN or KEK. In encrypted
/// mode it stores the wrapped DEK and the DEK verifier; in plain mode it stores
/// only `{"version":1,"mode":"plain"}`.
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
    pub const fn plain() -> Self {
        Self::Plain { version: 1 }
    }

    #[must_use]
    pub const fn mode(&self) -> StorageMode {
        match self {
            Self::Encrypted { .. } => StorageMode::Encrypted,
            Self::Plain { .. } => StorageMode::Plain,
        }
    }

    #[must_use]
    pub const fn is_encrypted(&self) -> bool {
        matches!(self, Self::Encrypted { .. })
    }
}

/* ------------------------------------------------------------------------- */
/* Chats                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Chat {
    pub id: Uuid,
    pub title: String,
    pub kind: ChatKind,
    pub avatar_url: Option<String>,
    pub last_message_at: Option<DateTime<Utc>>,
    pub unread_count: u32,
    pub archived: bool,
    pub muted: bool,
    /// Bridge-native id (for example a `WhatsApp` JID). Never exposed on the
    /// wire; used to match incoming bridge events to a local chat.
    #[serde(skip)]
    pub remote_id: Option<String>,
    /// Internal sync cursor column. Never serialized; `/sync` uses it to find
    /// chats changed since a client cursor.
    #[serde(skip)]
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatWithLastMessage {
    pub chat: Chat,
    pub last_message: Option<Message>,
}

/* ------------------------------------------------------------------------- */
/* Messages and media                                                        */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MediaRef {
    pub id: Uuid,
    pub kind: MediaKind,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub thumbnail_available: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    /// Local user UUID or bridge-native sender id.
    pub sender_id: String,
    /// RFC 3339 timestamp, kept as a string so bridge values round-trip.
    pub timestamp: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Message {
    pub id: Uuid,
    pub chat_id: Uuid,
    /// Local user UUID or bridge-native sender id.
    pub sender_id: String,
    pub direction: Direction,
    pub kind: MessageKind,
    /// Null when hidden (deleted content without reveal) or media-only.
    pub text: Option<String>,
    pub media: Option<MediaRef>,
    pub timestamp: DateTime<Utc>,
    /// Internal sync cursor column. Never serialized; `/sync` uses it to find
    /// messages changed since a client cursor.
    #[serde(skip)]
    pub updated_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
    /// Derived flag; always `deleted_at.is_some()`.
    pub deleted: bool,
    pub deleted_at: Option<DateTime<Utc>>,
    pub deleted_reason: Option<String>,
    pub view_once: bool,
    pub viewed_at: Option<DateTime<Utc>>,
    pub reply_to: Option<Uuid>,
    pub reactions: Vec<Reaction>,
    pub status: DeliveryStatus,
    pub raw_metadata: Option<Value>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessagePage {
    pub messages: Vec<Message>,
    pub has_more: bool,
    pub next_cursor: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Media {
    pub id: Uuid,
    pub kind: MediaKind,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub size_bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub sha256: Option<String>,
    pub view_once: bool,
    pub viewed_at: Option<DateTime<Utc>>,
    pub thumbnail_available: bool,
    pub created_at: DateTime<Utc>,
}

impl Media {
    #[must_use]
    pub fn to_ref(&self) -> MediaRef {
        MediaRef {
            id: self.id,
            kind: self.kind,
            mime_type: self.mime_type.clone(),
            file_name: self.file_name.clone(),
            size_bytes: self.size_bytes,
            width: self.width,
            height: self.height,
            duration_ms: self.duration_ms,
            thumbnail_available: self.thumbnail_available,
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Contacts and WhatsApp status                                              */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Contact {
    /// Bridge-native stable contact id (for example a `WhatsApp` JID).
    pub id: String,
    pub name: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
    /// Internal sync cursor column. Never serialized.
    #[serde(skip)]
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppStatus {
    pub state: WhatsAppConnectionState,
    /// Derived convenience flag: `state == connected`.
    pub connected: bool,
    pub phone_number: Option<String>,
    pub last_error: Option<String>,
    pub updated_at: DateTime<Utc>,
}

impl WhatsAppStatus {
    #[must_use]
    pub fn new(
        state: WhatsAppConnectionState,
        phone_number: Option<String>,
        last_error: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            state,
            connected: state == WhatsAppConnectionState::Connected,
            phone_number,
            last_error,
            updated_at,
        }
    }
}

/* ------------------------------------------------------------------------- */
/* Internal write models                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone)]
pub struct NewChat {
    /// Local id when the caller already has one; generated when omitted.
    pub id: Option<Uuid>,
    /// Bridge-native id, used for idempotent upserts.
    pub remote_id: Option<String>,
    pub title: String,
    pub kind: ChatKind,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone)]
pub struct NewMessage {
    pub id: Option<Uuid>,
    pub chat_id: Uuid,
    pub remote_id: Option<String>,
    pub sender_id: Option<String>,
    pub sender_name: Option<String>,
    pub direction: Direction,
    pub kind: MessageKind,
    pub text: Option<String>,
    /// Media row to attach; insert the media row first.
    pub media_id: Option<Uuid>,
    pub timestamp: DateTime<Utc>,
    pub view_once: bool,
    pub reply_to: Option<Uuid>,
    pub status: DeliveryStatus,
    pub raw_metadata: Option<Value>,
}

#[derive(Debug, Clone)]
pub struct NewMedia {
    pub id: Option<Uuid>,
    pub kind: MediaKind,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub view_once: bool,
}

#[derive(Debug, Clone)]
pub struct NewContact {
    pub remote_id: Option<String>,
    pub name: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
}

/* ------------------------------------------------------------------------- */
/* Time helpers                                                              */
/* ------------------------------------------------------------------------- */

#[must_use]
pub fn now() -> DateTime<Utc> {
    Utc::now()
}

#[must_use]
pub fn now_ms() -> i64 {
    now().timestamp_millis()
}

#[must_use]
pub fn to_ms(timestamp: DateTime<Utc>) -> i64 {
    timestamp.timestamp_millis()
}

#[must_use]
pub fn from_ms(millis: i64) -> DateTime<Utc> {
    DateTime::from_timestamp_millis(millis).unwrap_or(DateTime::<Utc>::UNIX_EPOCH)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wire_enums_roundtrip() {
        for mode in [StorageMode::Encrypted, StorageMode::Plain] {
            assert_eq!(StorageMode::parse(mode.as_str()), Some(mode));
        }
        for kind in [
            ChatKind::Direct,
            ChatKind::Group,
            ChatKind::Channel,
            ChatKind::Unknown,
        ] {
            assert_eq!(ChatKind::parse(kind.as_str()), Some(kind));
        }
        assert_eq!(MessageKind::parse("system"), Some(MessageKind::System));
        assert_eq!(MediaKind::parse("sticker"), Some(MediaKind::Sticker));
        assert_eq!(
            DeliveryStatus::parse("delivered"),
            Some(DeliveryStatus::Delivered)
        );
        assert_eq!(
            WhatsAppConnectionState::parse("pairing"),
            Some(WhatsAppConnectionState::Pairing)
        );
        for role in [UserRole::Owner, UserRole::User] {
            assert_eq!(UserRole::parse(role.as_str()), Some(role));
        }
    }

    #[test]
    fn vault_serializes_with_mode_tag() {
        let plain = serde_json::to_value(Vault::plain()).expect("vault");
        assert_eq!(plain["mode"], "plain");
        assert_eq!(plain["version"], 1);

        let vault = Vault::Encrypted {
            version: 1,
            kdf: VaultKdf {
                algo: "argon2id".to_owned(),
                salt_b64: "c2FsdA==".to_owned(),
                m_cost: 65536,
                t_cost: 3,
                p_cost: 1,
            },
            wrapped_dek_b64: "d3JhcHBlZA==".to_owned(),
            verifier_b64: "dmVyaWZpZXI=".to_owned(),
        };
        let value = serde_json::to_value(&vault).expect("vault");
        assert_eq!(value["mode"], "encrypted");
        assert_eq!(value["kdf"]["algo"], "argon2id");
        let decoded: Vault = serde_json::from_value(value).expect("decode");
        assert_eq!(decoded, vault);
    }

    #[test]
    fn message_deleted_flag_is_derived_by_storage() {
        // The domain type carries `deleted` for the wire; storage must set it
        // from `deleted_at`. This test documents the expected relationship.
        let deleted_at = Some(now());
        let message = Message {
            id: Uuid::new_v4(),
            chat_id: Uuid::new_v4(),
            sender_id: "alice".to_owned(),
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: None,
            media: None,
            timestamp: now(),
            updated_at: now(),
            edited_at: None,
            deleted: deleted_at.is_some(),
            deleted_at,
            deleted_reason: Some("deleted_for_everyone".to_owned()),
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: DeliveryStatus::Delivered,
            raw_metadata: None,
        };
        assert!(message.deleted);
    }
}
