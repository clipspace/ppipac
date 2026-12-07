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
    Poll => "poll",
    Voice => "voice",
    Call => "call",
});

wire_enum!(Source {
    Whatsapp => "whatsapp",
    Telegram => "telegram",
    Discord => "discord",
    Slack => "slack",
    Matrix => "matrix",
    Instagram => "instagram",
    Facebook => "facebook",
});

impl Default for Source {
    fn default() -> Self {
        Self::Whatsapp
    }
}

wire_enum!(AccountStatus {
    Disconnected => "disconnected",
    Connecting => "connecting",
    Connected => "connected",
    Error => "error",
});

impl AccountStatus {
    /// Map a bridge-reported state onto the public account status. Bridges may
    /// report `pairing` for QR-based sources; that is a connecting state.
    #[must_use]
    pub fn from_bridge_state(state: &str) -> Self {
        match state {
            "connected" => Self::Connected,
            "disconnected" => Self::Disconnected,
            "connecting" | "pairing" => Self::Connecting,
            _ => Self::Error,
        }
    }
}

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

wire_enum!(ScheduledStatus {
    Pending => "pending",
    Sending => "sending",
    BlockedLocked => "blocked_locked",
    Sent => "sent",
    Failed => "failed",
    Canceled => "canceled",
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
    /// Secret the KEK is derived from; older vaults omitted this (`pin`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kek_source: Option<String>,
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
    /// Originating network. Skipped here because the API DTO adds a computed
    /// `source` on the wire (legacy local chats still report `local`).
    #[serde(skip)]
    pub source: Source,
    /// Bridge account that owns this chat. `None` for legacy WhatsApp chats
    /// that predate the multi-bridge beta.
    pub account_id: Option<Uuid>,
    /// Pin/archive/labels/draft are product state independent of the network.
    pub pinned: bool,
    pub labels: Vec<String>,
    pub draft: Option<String>,
    /// When set and in the future, the chat is hidden from the default inbox.
    pub snoozed_until: Option<DateTime<Utc>>,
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

/// A message queued for later delivery. `text` is only populated on the API
/// responses that are allowed to decrypt it, never on WebSocket events.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ScheduledMessage {
    pub id: Uuid,
    pub chat_id: Uuid,
    pub text: Option<String>,
    pub media_ids: Vec<Uuid>,
    pub reply_to: Option<Uuid>,
    pub thread_id: Option<String>,
    pub send_at: DateTime<Utc>,
    pub status: ScheduledStatus,
    pub attempts: u32,
    pub idempotency_key: Option<String>,
    pub message_id: Option<Uuid>,
    pub last_error: Option<String>,
    pub created_at: DateTime<Utc>,
    pub sent_at: Option<DateTime<Utc>>,
}

/// A reminder about one message. The note is encrypted at rest and decrypted
/// only for the owner's API responses.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reminder {
    pub id: Uuid,
    pub message_id: Uuid,
    pub chat_id: Uuid,
    pub note: Option<String>,
    pub due_at: DateTime<Utc>,
    pub done_at: Option<DateTime<Utc>>,
    pub fired_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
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
    /// Ephemeral media (view-once, disappearing, story) expires from the UI at
    /// this time even if bytes are retained for an owner reveal.
    pub expires_at: Option<DateTime<Utc>>,
    pub view_once: bool,
    pub viewed_at: Option<DateTime<Utc>>,
    pub revealed_at: Option<DateTime<Utc>>,
    pub ephemeral: bool,
    /// Voice note waveform peaks, normalised 0-100.
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    /// `pending`, `ready`, `failed`, or `unavailable`.
    pub transcription_status: Option<String>,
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
    /// Set when the owner explicitly reveals deleted or view-once content.
    pub revealed_at: Option<DateTime<Utc>>,
    pub starred: bool,
    pub view_once: bool,
    pub viewed_at: Option<DateTime<Utc>>,
    pub reply_to: Option<Uuid>,
    pub reactions: Vec<Reaction>,
    pub status: DeliveryStatus,
    pub raw_metadata: Option<Value>,
    /// Poll state when `kind == poll`; `None` for every other kind.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    /// Network thread id (Discord/Slack/Matrix). Null when the source has no
    /// threads or the message is not in a thread.
    pub thread_id: Option<String>,
    /// Denormalized source for capability-aware UI.
    pub source: Source,
    /// Bridge account that owns the message. Null for legacy WhatsApp rows
    /// until they are migrated.
    pub account_id: Option<Uuid>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessagePage {
    pub messages: Vec<Message>,
    pub has_more: bool,
    pub next_cursor: Option<Uuid>,
}

/// A message plus its nearest neighbours, used to jump from search results
/// into the surrounding conversation. `before` is oldest-first.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageContext {
    pub message: Message,
    pub before: Vec<Message>,
    pub after: Vec<Message>,
    pub has_more_before: bool,
    pub has_more_after: bool,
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
    pub expires_at: Option<DateTime<Utc>>,
    pub revealed_at: Option<DateTime<Utc>>,
    pub ephemeral: bool,
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    pub transcription_status: Option<String>,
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
            expires_at: self.expires_at,
            view_once: self.view_once,
            viewed_at: self.viewed_at,
            revealed_at: self.revealed_at,
            ephemeral: self.ephemeral,
            waveform: self.waveform.clone(),
            transcription: self.transcription.clone(),
            transcription_status: self.transcription_status.clone(),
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
/* Sources, capabilities, and bridge accounts                                */
/* ------------------------------------------------------------------------- */

/// Feature flags for one source or account. `false` means the source/API does
/// not offer the feature; the UI must hide actions it does not advertise.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Capabilities {
    pub text: bool,
    pub media: bool,
    pub attachments: bool,
    pub reactions: bool,
    pub replies: bool,
    pub threads: bool,
    pub edits: bool,
    pub deletes: bool,
    pub native_polls: bool,
    pub local_polls: bool,
    pub read_receipts: bool,
    pub typing: bool,
    pub presence: bool,
    pub voice: bool,
    pub stickers: bool,
    pub mentions: bool,
}

impl Capabilities {
    /// What a server-local room (`ppipac:lobby`, `ppipac:dm:…`) can carry.
    ///
    /// Text only: fan-out copies text, but attachments, reactions, replies,
    /// edits, deletes and receipts stay inside the acting account's own vault.
    /// Clients already render local rooms as text-only; this makes the server
    /// enforce the same matrix so a hand-crafted request cannot claim more.
    pub const TEXT_ONLY: Self = Self {
        text: true,
        media: false,
        attachments: false,
        reactions: false,
        replies: false,
        threads: false,
        edits: false,
        deletes: false,
        native_polls: false,
        local_polls: false,
        read_receipts: false,
        typing: false,
        presence: false,
        voice: false,
        stickers: false,
        mentions: false,
    };

    /// A 1:1 ppipac room. Text, read receipts, edits, deletes and reactions
    /// fan out to the other account by updating its own copy, so none of them
    /// is a network claim. Media, replies and polls stay text-only.
    #[must_use]
    pub fn local_dm() -> Self {
        let mut capabilities = Self::TEXT_ONLY;
        capabilities.read_receipts = true;
        capabilities.edits = true;
        capabilities.deletes = true;
        capabilities.reactions = true;
        capabilities
    }

    pub const FULL: Self = Self {
        text: true,
        media: true,
        attachments: true,
        reactions: true,
        replies: true,
        threads: true,
        edits: true,
        deletes: true,
        native_polls: true,
        local_polls: true,
        read_receipts: true,
        typing: true,
        presence: true,
        voice: true,
        stickers: true,
        mentions: true,
    };

    #[must_use]
    pub const fn supports_polls(self) -> bool {
        self.native_polls || self.local_polls
    }
}

impl Source {
    pub const ALL: [Self; 7] = [
        Self::Whatsapp,
        Self::Telegram,
        Self::Discord,
        Self::Slack,
        Self::Matrix,
        Self::Instagram,
        Self::Facebook,
    ];

    #[must_use]
    pub const fn label(self) -> &'static str {
        match self {
            Self::Whatsapp => "WhatsApp",
            Self::Telegram => "Telegram",
            Self::Discord => "Discord",
            Self::Slack => "Slack",
            Self::Matrix => "Matrix",
            Self::Instagram => "Instagram",
            Self::Facebook => "Facebook Messenger",
        }
    }

    #[must_use]
    pub const fn docs_url(self) -> &'static str {
        match self {
            Self::Whatsapp => "https://ppipac.dev/docs/bridges#whatsapp",
            Self::Telegram => "https://ppipac.dev/docs/bridges#telegram",
            Self::Discord => "https://ppipac.dev/docs/bridges#discord",
            Self::Slack => "https://ppipac.dev/docs/bridges#slack",
            Self::Matrix => "https://ppipac.dev/docs/bridges#matrix",
            Self::Instagram => "https://ppipac.dev/docs/bridges#instagram",
            Self::Facebook => "https://ppipac.dev/docs/bridges#facebook",
        }
    }

    /// Static capability matrix from `docs/BETA-CONTRACT.md`. `partial` API
    /// support is reported as `true`; the limits are documented per source.
    #[must_use]
    pub const fn capabilities(self) -> Capabilities {
        match self {
            // Threads are not exposed by the WhatsApp protocol.
            Self::Whatsapp => Capabilities {
                threads: false,
                ..Capabilities::FULL
            },
            // No read receipts or presence through the Bot API.
            Self::Telegram => Capabilities {
                threads: false,
                read_receipts: false,
                presence: false,
                ..Capabilities::FULL
            },
            // Discord supports nearly everything we model.
            Self::Discord => Capabilities::FULL,
            // Block Kit "polls" are not a poll API; use local polls.
            Self::Slack => Capabilities {
                native_polls: false,
                typing: false,
                stickers: false,
                ..Capabilities::FULL
            },
            Self::Matrix => Capabilities::FULL,
            // Graph API limits: no threads, edits, presence, stickers.
            Self::Instagram => Capabilities {
                threads: false,
                edits: false,
                native_polls: false,
                presence: false,
                stickers: false,
                ..Capabilities::FULL
            },
            // Same Graph API limits as Instagram; reactions are available.
            Self::Facebook => Capabilities {
                threads: false,
                edits: false,
                native_polls: false,
                presence: false,
                stickers: false,
                ..Capabilities::FULL
            },
        }
    }

    /// No beta bridge can vote as a human on a native poll.
    #[must_use]
    pub const fn supports_bot_voting(self) -> bool {
        false
    }

    #[must_use]
    pub fn credential_fields(self) -> &'static [CredentialField] {
        match self {
            // WhatsApp pairs with a QR code and stores its own auth state.
            Self::Whatsapp => &[],
            Self::Telegram => &TELEGRAM_CREDENTIALS,
            Self::Discord => &DISCORD_CREDENTIALS,
            Self::Slack => &SLACK_CREDENTIALS,
            Self::Matrix => &MATRIX_CREDENTIALS,
            Self::Instagram => &INSTAGRAM_CREDENTIALS,
            Self::Facebook => &FACEBOOK_CREDENTIALS,
        }
    }

    #[must_use]
    pub fn metadata(self) -> SourceMetadata {
        SourceMetadata {
            id: self,
            label: self.label(),
            capabilities: self.capabilities(),
            credential_fields: self.credential_fields().to_vec(),
            docs_url: self.docs_url(),
        }
    }
}

/// One field in a source's credential form. `secret` fields must be masked by
/// clients and are never returned by the API.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct CredentialField {
    pub name: &'static str,
    pub label: &'static str,
    /// One of `string`, `secret`, `url`.
    pub kind: &'static str,
    pub required: bool,
    pub secret: bool,
    pub help: Option<&'static str>,
    /// Sign-in mode this field belongs to (`bot`, `user`), or `None` for both.
    pub when: Option<&'static str>,
}

/// Static, secret-free metadata advertised by `GET /sources`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SourceMetadata {
    pub id: Source,
    pub label: &'static str,
    pub capabilities: Capabilities,
    pub credential_fields: Vec<CredentialField>,
    pub docs_url: &'static str,
}

/// Shared field that selects how an account signs in. `user` is the Beeper
/// model: the bridge acts as the person's own account. `bot` keeps the
/// original bot/OAuth integration. Missing means `bot` for compatibility.
const MODE_FIELD: CredentialField = CredentialField {
    name: "mode",
    label: "Sign-in mode",
    kind: "string",
    required: false,
    secret: false,
    help: Some(
        "`user` signs in as your own account (like Beeper). `bot` uses a bot or \
         external API token. Defaults to `bot`.",
    ),
    when: None,
};

const TELEGRAM_CREDENTIALS: [CredentialField; 5] = [
    MODE_FIELD,
    CredentialField {
        name: "bot_token",
        label: "Bot token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Token from @BotFather. Use a bot that is a member of the chats."),
        when: Some("bot"),
    },
    CredentialField {
        name: "phone",
        label: "Phone number",
        kind: "string",
        required: true,
        secret: false,
        help: Some(
            "International format, for example +420123456789. Telegram sends a \
             login code to this account.",
        ),
        when: Some("user"),
    },
    CredentialField {
        name: "api_id",
        label: "API id",
        kind: "string",
        required: true,
        secret: false,
        help: Some("Optional MTProto api_id from my.telegram.org."),
        when: Some("user"),
    },
    CredentialField {
        name: "api_hash",
        label: "API hash",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Optional MTProto api_hash from my.telegram.org."),
        when: Some("user"),
    },
];

const DISCORD_CREDENTIALS: [CredentialField; 3] = [
    MODE_FIELD,
    CredentialField {
        name: "bot_token",
        label: "Bot token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Bot token from the Discord developer portal."),
        when: Some("bot"),
    },
    CredentialField {
        name: "user_token",
        label: "Account token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some(
            "Your own Discord token, used as a self-bot. This is not an official \
             API and can get the account banned.",
        ),
        when: Some("user"),
    },
];

const SLACK_CREDENTIALS: [CredentialField; 6] = [
    MODE_FIELD,
    CredentialField {
        name: "bot_token",
        label: "Bot token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("xoxb- token with chat:write and channels:history."),
        when: Some("bot"),
    },
    CredentialField {
        name: "app_token",
        label: "App-level token",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("xapp- token for Socket Mode, if used."),
        when: Some("bot"),
    },
    CredentialField {
        name: "signing_secret",
        label: "Signing secret",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Only needed for HTTP event subscriptions."),
        when: Some("bot"),
    },
    CredentialField {
        name: "user_token",
        label: "Session token (xoxc-)",
        kind: "secret",
        required: true,
        secret: true,
        help: Some(
            "The xoxc- token from your own Slack web session. Acts as you, like \
             Beeper.",
        ),
        when: Some("user"),
    },
    CredentialField {
        name: "cookie",
        label: "Session cookie (d=)",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("The `d` cookie value from the same Slack web session."),
        when: Some("user"),
    },
];

const MATRIX_CREDENTIALS: [CredentialField; 6] = [
    MODE_FIELD,
    CredentialField {
        name: "homeserver_url",
        label: "Homeserver URL",
        kind: "url",
        required: true,
        secret: false,
        help: Some("For example https://matrix.org"),
        when: None,
    },
    CredentialField {
        name: "access_token",
        label: "Access token",
        kind: "secret",
        required: true,
        secret: true,
        help: None,
        when: Some("bot"),
    },
    CredentialField {
        name: "user_id",
        label: "User id",
        kind: "string",
        required: false,
        secret: false,
        help: Some("Optional @user:server id for a dedicated bot account."),
        when: Some("bot"),
    },
    CredentialField {
        name: "username",
        label: "Username",
        kind: "string",
        required: true,
        secret: false,
        help: Some("Matrix localpart or @user:server, signed in with your password."),
        when: Some("user"),
    },
    CredentialField {
        name: "password",
        label: "Password",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Only used once to obtain an access token; never stored in plaintext."),
        when: Some("user"),
    },
];

const INSTAGRAM_CREDENTIALS: [CredentialField; 6] = [
    MODE_FIELD,
    CredentialField {
        name: "access_token",
        label: "Access token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Meta Graph API token with instagram_manage_messages."),
        when: Some("bot"),
    },
    CredentialField {
        name: "ig_user_id",
        label: "Instagram user id",
        kind: "string",
        required: true,
        secret: false,
        help: Some("Graph API path id for a professional account."),
        when: Some("bot"),
    },
    CredentialField {
        name: "app_secret",
        label: "App secret",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Used to verify webhook payloads."),
        when: Some("bot"),
    },
    CredentialField {
        name: "username",
        label: "Instagram username",
        kind: "string",
        required: true,
        secret: false,
        help: Some(
            "Your own account, like signing in on a phone. No password is sent \
             anywhere except Instagram.",
        ),
        when: Some("user"),
    },
    CredentialField {
        name: "password",
        label: "Password",
        kind: "secret",
        required: true,
        secret: true,
        help: Some(
            "Stored encrypted on your server and used to sign in again after a \
             restart. Instagram may ask for a two-factor code once.",
        ),
        when: Some("user"),
    },
];

const FACEBOOK_CREDENTIALS: [CredentialField; 3] = [
    CredentialField {
        name: "page_access_token",
        label: "Page access token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Meta Graph API token with pages_messaging."),
        when: None,
    },
    CredentialField {
        name: "page_id",
        label: "Page id",
        kind: "string",
        required: true,
        secret: false,
        help: None,
        when: None,
    },
    CredentialField {
        name: "app_secret",
        label: "App secret",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Used to verify webhook payloads."),
        when: None,
    },
];

/// A bridge account owned by a user. Credentials are never part of this type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BridgeAccount {
    pub id: Uuid,
    pub source: Source,
    pub display_name: String,
    pub remote_account_id: Option<String>,
    pub status: AccountStatus,
    pub last_error: Option<String>,
    pub capabilities: Capabilities,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/* ------------------------------------------------------------------------- */
/* Polls                                                                     */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollOption {
    pub id: String,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollVote {
    pub option_id: String,
    pub voter_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub voter_name: Option<String>,
    pub at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollTotal {
    pub option_id: String,
    pub count: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Poll {
    pub id: Uuid,
    pub question: String,
    pub options: Vec<PollOption>,
    pub multiple: bool,
    pub anonymous: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub closed: bool,
    /// True when the network owns the poll object; false for ppipac-owned
    /// local polls rendered as a normal message.
    pub native: bool,
    pub votes: Vec<PollVote>,
    pub totals: Vec<PollTotal>,
}

impl Poll {
    /// Recompute `totals` from `votes`. Totals are always derived, never
    /// trusted from storage or a bridge payload.
    pub fn recompute_totals(&mut self) {
        self.totals = self
            .options
            .iter()
            .map(|option| PollTotal {
                option_id: option.id.clone(),
                count: u32::try_from(
                    self.votes
                        .iter()
                        .filter(|vote| vote.option_id == option.id)
                        .count(),
                )
                .unwrap_or(u32::MAX),
            })
            .collect();
    }

    #[must_use]
    pub fn is_expired(&self, at: DateTime<Utc>) -> bool {
        self.expires_at.is_some_and(|expires| expires <= at)
    }
}

/// Validated poll creation input. The API builds this before touching storage.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewPoll {
    pub question: String,
    pub options: Vec<String>,
    pub multiple: bool,
    pub anonymous: bool,
    pub expires_at: Option<DateTime<Utc>>,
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
    pub source: Source,
    pub account_id: Option<Uuid>,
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
    /// Poll to store with this message. Callers set `kind` to `poll` too.
    pub poll: Option<Poll>,
    pub thread_id: Option<String>,
    pub source: Source,
    pub account_id: Option<Uuid>,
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
    pub ephemeral: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    pub transcription_status: Option<String>,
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
        assert_eq!(MessageKind::parse("poll"), Some(MessageKind::Poll));
        assert_eq!(MediaKind::parse("sticker"), Some(MediaKind::Sticker));
        for source in Source::ALL {
            assert_eq!(Source::parse(source.as_str()), Some(source));
        }
        for status in [
            AccountStatus::Disconnected,
            AccountStatus::Connecting,
            AccountStatus::Connected,
            AccountStatus::Error,
        ] {
            assert_eq!(AccountStatus::parse(status.as_str()), Some(status));
        }
        assert_eq!(
            AccountStatus::from_bridge_state("pairing"),
            AccountStatus::Connecting
        );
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
    fn instagram_offers_both_graph_and_personal_sign_in() {
        let fields = Source::Instagram.credential_fields();
        let names = |mode: &str| -> Vec<String> {
            fields
                .iter()
                .filter(|field| field.name != "mode" && field.when.is_none_or(|w| w == mode))
                .map(|field| field.name.to_owned())
                .collect()
        };
        assert_eq!(names("user"), vec!["username", "password"]);
        assert_eq!(
            names("bot"),
            vec!["access_token", "ig_user_id", "app_secret"]
        );

        // Facebook stays bot-only: no user-mode fields are advertised.
        assert!(Source::Facebook
            .credential_fields()
            .iter()
            .all(|field| field.when != Some("user")));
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
                kek_source: None,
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
            revealed_at: None,
            starred: false,
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: DeliveryStatus::Delivered,
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
        };
        assert!(message.deleted);
    }

    #[test]
    fn sources_advertise_a_capability_matrix() {
        assert_eq!(Source::ALL.len(), 7);
        for source in Source::ALL {
            let capabilities = source.capabilities();
            assert!(capabilities.text, "{source:?} must support text");
            assert!(
                capabilities.local_polls,
                "every beta source gets local polls"
            );
            assert_eq!(
                capabilities.native_polls,
                !matches!(source, Source::Slack | Source::Instagram | Source::Facebook),
                "native poll matrix for {source:?}"
            );
            assert!(!source.supports_bot_voting());
            assert_eq!(Source::parse(source.as_str()), Some(source));
            assert!(!source.label().is_empty());
            assert!(!source.metadata().credential_fields.iter().any(|field| {
                // Metadata may mark a field secret; it never carries values.
                field.name.is_empty() || field.label.is_empty()
            }));
        }
        assert!(!Source::Whatsapp.capabilities().threads);
        assert!(Source::Discord.capabilities().threads);
        assert!(!Source::Instagram.capabilities().edits);
    }

    #[test]
    fn poll_totals_are_derived_from_votes() {
        let mut poll = Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Yes".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "No".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed: false,
            native: false,
            votes: vec![
                PollVote {
                    option_id: "a".to_owned(),
                    voter_id: "u1".to_owned(),
                    voter_name: None,
                    at: now(),
                },
                PollVote {
                    option_id: "a".to_owned(),
                    voter_id: "u2".to_owned(),
                    voter_name: Some("Two".to_owned()),
                    at: now(),
                },
                PollVote {
                    option_id: "b".to_owned(),
                    voter_id: "u3".to_owned(),
                    voter_name: None,
                    at: now(),
                },
            ],
            totals: Vec::new(),
        };
        poll.recompute_totals();
        assert_eq!(poll.totals[0].count, 2);
        assert_eq!(poll.totals[1].count, 1);
        assert!(!poll.is_expired(now()));
    }
}
