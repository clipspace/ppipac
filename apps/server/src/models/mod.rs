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

use crate::mentions::MentionRef;

/// Canonical allowlist of `Message.raw_metadata` keys kept when a client asks
/// for `compact=1`. It mirrors the mobile reader whitelist
/// (`apps/mobile/lib/raw-metadata.ts`) and the typed keys on
/// `MessageRawMetadata` in `packages/contracts/src/index.ts`; the contracts
/// list is the source of truth, so add new client-read keys there and here.
/// Every other key is provider-specific payload and is stripped by compact.
pub const COMPACT_RAW_METADATA_KEYS: &[&str] = &[
    "transcript",
    "ephemeral",
    "expires_at",
    "disappearing",
    "media_group_id",
    "media_group_role",
    "caption_of",
    "send_error",
    "sms_error",
    "media_unavailable_reason",
    "media_unavailable_size",
    "media_unavailable",
    "forwarded_from",
    "mention_jids",
    "mention_all",
    "mentions",
    "view_once",
    "call",
    "call_id",
    "status",
    "is_video",
    "is_group",
    "caller_phone_number",
    "instagram_post_url",
    "instagram_shortcode",
    "quoted_snapshot",
    "reply_to_remote_id",
    // Structured system/activity rows (bridge-meta action_log + legacy
    // bridges). Kept so compact clients localize the divider instead of
    // rendering the raw sanitized text.
    "activity_type",
    "activity_id",
    "activity_actor_ids",
    "activity_actor_names",
    "activity_target_ids",
    "activity_target_names",
    "actor_name",
    "target_name",
];

/// Max characters kept for `activity_type` in compact metadata.
pub const ACTIVITY_TYPE_MAX_CHARS: usize = 64;
/// Max characters kept for network/action ids in compact activity metadata.
pub const ACTIVITY_ID_MAX_CHARS: usize = 256;
/// Max characters kept for activity actor/target display names.
pub const ACTIVITY_NAME_MAX_CHARS: usize = 200;
/// Max ids/names kept in one compact activity participant array.
pub const ACTIVITY_PARTICIPANT_MAX_ENTRIES: usize = 50;

fn compact_activity_string(value: &Value, max_chars: usize) -> Option<Value> {
    let trimmed = value.as_str()?.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(Value::String(trimmed.chars().take(max_chars).collect()))
}

fn compact_activity_string_list(
    value: &Value,
    max_chars: usize,
    max_entries: usize,
) -> Option<Value> {
    let Value::Array(items) = value else {
        return None;
    };
    let mut kept = Vec::new();
    for item in items {
        if kept.len() >= max_entries {
            break;
        }
        if let Some(value) = compact_activity_string(item, max_chars) {
            kept.push(value);
        }
    }
    (!kept.is_empty()).then_some(Value::Array(kept))
}

/// Filter `raw_metadata` down to [`COMPACT_RAW_METADATA_KEYS`]. Returns
/// `None` for non-object metadata or when no allowlisted key is present.
/// Activity fields are normalized to bounded strings / string arrays so a
/// bridge cannot smuggle arbitrary nested payloads through compact.
#[must_use]
pub fn compact_raw_metadata(raw: &Value) -> Option<Value> {
    let Value::Object(source) = raw else {
        return None;
    };
    let mut kept = serde_json::Map::new();
    for key in COMPACT_RAW_METADATA_KEYS {
        let Some(value) = source.get(*key) else {
            continue;
        };
        let compacted = match *key {
            "activity_type" => compact_activity_string(value, ACTIVITY_TYPE_MAX_CHARS),
            "activity_id" => compact_activity_string(value, ACTIVITY_ID_MAX_CHARS),
            "actor_name" | "target_name" => compact_activity_string(value, ACTIVITY_NAME_MAX_CHARS),
            "activity_actor_ids" | "activity_target_ids" => compact_activity_string_list(
                value,
                ACTIVITY_ID_MAX_CHARS,
                ACTIVITY_PARTICIPANT_MAX_ENTRIES,
            ),
            "activity_actor_names" | "activity_target_names" => compact_activity_string_list(
                value,
                ACTIVITY_NAME_MAX_CHARS,
                ACTIVITY_PARTICIPANT_MAX_ENTRIES,
            ),
            _ => Some(value.clone()),
        };
        if let Some(compacted) = compacted {
            kept.insert((*key).to_owned(), compacted);
        }
    }
    if kept.is_empty() {
        None
    } else {
        Some(Value::Object(kept))
    }
}

/// Max characters kept in a hydrated reply preview or bridge snapshot.
pub const REPLY_PREVIEW_TEXT_MAX_CHARS: usize = 200;

/// Metadata key storing the bridge's quoted-message snapshot on a message row.
pub const QUOTED_SNAPSHOT_METADATA_KEY: &str = "quoted_snapshot";
/// Metadata key storing the target network id when the target row was not yet
/// stored, kept for a future reconciliation pass.
pub const REPLY_TO_REMOTE_ID_METADATA_KEY: &str = "reply_to_remote_id";

/// Trim and bound a reply text snippet (first [`REPLY_PREVIEW_TEXT_MAX_CHARS`]
/// characters, plus an ellipsis when truncated). Empty/whitespace-only text
/// becomes `None`.
#[must_use]
pub fn reply_text_snippet(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut snippet: String = trimmed.chars().take(REPLY_PREVIEW_TEXT_MAX_CHARS).collect();
    if trimmed.chars().count() > REPLY_PREVIEW_TEXT_MAX_CHARS {
        snippet.push('…');
    }
    Some(snippet)
}

/// Neutral label for a view-once message, matching chat-list previews so a
/// caption/media never leaks through a reply preview.
#[must_use]
pub fn view_once_reply_label(kind: Option<MessageKind>) -> &'static str {
    match kind {
        Some(MessageKind::Image) => "View-once photo",
        Some(MessageKind::Video) => "View-once video",
        Some(MessageKind::Audio | MessageKind::Voice) => "View-once audio",
        _ => "View-once media",
    }
}

/// Media metadata attached to a reply preview. Never carries bytes or a URL.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageReplyMedia {
    pub kind: MediaKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

/// Hydrated preview of the message a reply points at. `id` is the local id of
/// the stored target; it is `null` when only a bridge snapshot exists. Deleted
/// and view-once targets are redacted before they leave the server.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageReplyPreview {
    #[serde(default)]
    pub id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<Direction>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<MessageKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<MessageReplyMedia>,
    pub deleted: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub created_at: Option<DateTime<Utc>>,
    /// True when this preview quotes a message from another chat through a
    /// native private reply; expands the source chat/sender/message fields.
    #[serde(default, skip_serializing_if = "is_false")]
    pub private_reply: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_message_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<MessageKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_text_snapshot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_media_kind: Option<MediaKind>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub source_view_once: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub source_deleted: bool,
}

/// Bridge-provided quoted-message snapshot, persisted in
/// `raw_metadata.quoted_snapshot` and used as the fallback preview when the
/// quoted target row was never stored on this server. A native private reply
/// (cross-chat quote from a group message in a DM) also stores
/// `private_reply: true` plus the bounded source chat/sender/message fields.
#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct QuotedMessageSnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<MessageKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_snippet: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_kind: Option<MediaKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_mime_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view_once: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private_reply: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_message_id: Option<Uuid>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<MessageKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_text_snapshot: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_media_kind: Option<MediaKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_view_once: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_deleted: Option<bool>,
}

/// Metadata key the server sets when a bridge reports a disappearing message.
/// Not client-facing: it only keeps such content out of cloud backups.
pub const NETWORK_EPHEMERAL_KEY: &str = "network_ephemeral";

/// True when message metadata says the content is meant to vanish.
#[must_use]
pub fn metadata_is_disappearing(metadata: &Value) -> bool {
    let set = |key: &str| match metadata.get(key) {
        None | Some(Value::Null | Value::Bool(false)) => false,
        Some(Value::Number(number)) => number.as_f64() != Some(0.0),
        Some(Value::String(text)) => !matches!(text.trim(), "" | "0" | "false"),
        Some(_) => true,
    };
    // Instagram sends vanishing photos as raven_media and says how often they
    // may be viewed. Only an explicit "permanent" makes one an ordinary photo.
    let is = |key: &str, value: &str| {
        metadata
            .get(key)
            .and_then(Value::as_str)
            .is_some_and(|text| text.trim().eq_ignore_ascii_case(value))
    };
    if is("item_type", "raven_media") && !is("view_mode", "permanent") {
        return true;
    }
    [
        NETWORK_EPHEMERAL_KEY,
        "ephemeral_seconds",
        "ephemeral",
        "disappearing",
        "expires_at",
        "view_once",
    ]
    .into_iter()
    .any(set)
}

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

wire_enum!(NotificationLevel {
    All => "all",
    Mentions => "mentions",
    None => "none",
});

impl Default for NotificationLevel {
    fn default() -> Self {
        Self::All
    }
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
    Snapchat => "snapchat",
    // The account's Android phone is the SMS gateway. Never advertised as a
    // bridge source in `Source::ALL`: it has no bridge account, just a device
    // token and a queue of SMS commands stored per user.
    Sms => "sms",
    // Server-local rooms and their copies. Never advertised as a bridge
    // source in `Source::ALL`, but stored on local chats/messages so their
    // provenance matches the `local` wire label.
    Local => "local",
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

wire_enum!(ChatMediaItemKind {
    Photo => "photo",
    Video => "video",
    Sticker => "sticker",
    Link => "link",
    File => "file",
    Audio => "audio",
});

/// Query filter for the chat media tab; `all` passes every
/// [`ChatMediaItemKind`] through.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatMediaFilter {
    All,
    Photo,
    Video,
    Sticker,
    Link,
    File,
    Audio,
}

impl ChatMediaFilter {
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "all" => Some(Self::All),
            "photo" => Some(Self::Photo),
            "video" => Some(Self::Video),
            "sticker" => Some(Self::Sticker),
            "link" => Some(Self::Link),
            "file" => Some(Self::File),
            "audio" => Some(Self::Audio),
            _ => None,
        }
    }

    #[must_use]
    pub const fn matches(self, kind: ChatMediaItemKind) -> bool {
        match self {
            Self::All => true,
            Self::Photo => matches!(kind, ChatMediaItemKind::Photo),
            Self::Video => matches!(kind, ChatMediaItemKind::Video),
            Self::Sticker => matches!(kind, ChatMediaItemKind::Sticker),
            Self::Link => matches!(kind, ChatMediaItemKind::Link),
            Self::File => matches!(kind, ChatMediaItemKind::File),
            Self::Audio => matches!(kind, ChatMediaItemKind::Audio),
        }
    }
}

wire_enum!(DeliveryStatus {
    Pending => "pending",
    Sent => "sent",
    Delivered => "delivered",
    Read => "read",
    Failed => "failed",
});

wire_enum!(SmsCommandStatus {
    Pending => "pending",
    Claimed => "claimed",
    Sent => "sent",
    Delivered => "delivered",
    Failed => "failed",
    Expired => "expired",
});

impl SmsCommandStatus {
    #[must_use]
    pub const fn rank(self) -> i64 {
        match self {
            Self::Expired => 0,
            Self::Pending | Self::Claimed => 1,
            Self::Sent => 2,
            Self::Delivered => 3,
            Self::Failed => 0,
        }
    }
}

impl DeliveryStatus {
    /// Monotonic order of delivery progress. Receipts only move a message
    /// forward: a late `delivered` must never undo a `read`, and a device echo
    /// that still says `pending` must not rewrite a message another device
    /// already delivered.
    #[must_use]
    pub const fn rank(self) -> i64 {
        match self {
            Self::Failed => 0,
            Self::Pending => 1,
            Self::Sent => 2,
            Self::Delivered => 3,
            Self::Read => 4,
        }
    }
}

wire_enum!(WhatsAppConnectionState {
    Disconnected => "disconnected",
    Reconnecting => "reconnecting",
    Pairing => "pairing",
    Connected => "connected",
    Error => "error",
});

wire_enum!(WhatsAppPairingPhase {
    Idle => "idle",
    Starting => "starting",
    CodeReady => "code_ready",
    Qr => "qr",
    Linked => "linked",
    Expired => "expired",
    Failed => "failed",
    Abandoned => "abandoned",
    Unavailable => "unavailable",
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
    /// Permanent login name; the data folder, vault and backups are keyed to it.
    pub username: String,
    /// What people see instead of the username, when the user chose one.
    #[serde(default)]
    pub display_name: Option<String>,
    pub storage_mode: StorageMode,
    pub role: UserRole,
    pub created_at: DateTime<Utc>,
}

impl User {
    /// The name other people read. Never use it to identify the account.
    #[must_use]
    pub fn shown_name(&self) -> &str {
        self.display_name.as_deref().unwrap_or(&self.username)
    }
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
        // `0` means unlimited; any positive value is an explicit account cap.
        self.max_users == 0 || user_count < self.max_users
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
    /// Per-chat notification level (`all`, `mentions`, `none`). `none` is a
    /// full mute; `mentions` only delivers pushes for self mentions/@all/DMs
    /// and must NOT set `muted`, so the inbox keeps unread/previews.
    #[serde(default)]
    pub notification_level: NotificationLevel,
    /// The user's own ppipac mute flag. Kept in sync with
    /// `notification_level == None` for changes made in ppipac; platform
    /// mutes live in `muted_until` so unmuting on the phone cannot clear a
    /// local mute (and vice versa).
    pub muted: bool,
    /// The network's mute, as the instant it expires. `None` means the network
    /// has no mute in force. Kept apart from `muted` on purpose: unmuting on
    /// the phone must not resurrect a chat the user muted in ppipac, and a
    /// mute set here must not be cleared by a stale sync.
    pub muted_until: Option<DateTime<Utc>>,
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
    /// Tombstone set when the user leaves a group (or hides a local room).
    /// Left chats stay out of the inbox, bootstrap and `/sync`, and bridge
    /// events cannot clear it.
    pub left_at: Option<DateTime<Utc>>,
    /// Internal sync cursor column. Never serialized; `/sync` uses it to find
    /// chats changed since a client cursor.
    #[serde(skip)]
    pub updated_at: DateTime<Utc>,
}

impl Chat {
    /// The notification level the user actually experiences. `mentions` and
    /// an explicit local `none` are authoritative local choices; `all` is
    /// narrowed to `none` while a network mute (`muted_until`) or the legacy
    /// mute flag is in force. A network mute never overrides an explicit local
    /// `mentions`. A platform-derived `none` (stored with `muted=false`, a
    /// legacy representation of an active network mute) expires with
    /// `muted_until` and resolves back to `all` without waiting for a new
    /// bridge event; a local `none` (`muted=true`) never expires.
    #[must_use]
    pub fn effective_notification_level_at(&self, now: DateTime<Utc>) -> NotificationLevel {
        effective_notification_level_at(self.notification_level, self.muted, self.muted_until, now)
    }

    /// [`Self::effective_notification_level_at`] against the wall clock.
    #[must_use]
    pub fn effective_notification_level(&self) -> NotificationLevel {
        self.effective_notification_level_at(Utc::now())
    }

    /// The mute the user actually experiences: `none`, or the legacy mute
    /// flag / a network mute whose end instant is still in the future.
    /// `mentions` is deliberately not muted.
    #[must_use]
    pub fn is_muted_at(&self, now: DateTime<Utc>) -> bool {
        self.effective_notification_level_at(now) == NotificationLevel::None
    }

    /// [`Self::is_muted_at`] against the wall clock.
    #[must_use]
    pub fn is_muted(&self) -> bool {
        self.is_muted_at(Utc::now())
    }
}

/// The effective-mute rule, kept as a free function so the push gate and the
/// DTO can be tested without building a whole `Chat`.
#[must_use]
pub fn muted_at(muted: bool, muted_until: Option<DateTime<Utc>>, now: DateTime<Utc>) -> bool {
    muted || muted_until.is_some_and(|until| until > now)
}

/// Effective notification level as a free function, mirroring
/// [`Chat::effective_notification_level_at`].
#[must_use]
pub fn effective_notification_level_at(
    level: NotificationLevel,
    muted: bool,
    muted_until: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> NotificationLevel {
    match level {
        NotificationLevel::Mentions => NotificationLevel::Mentions,
        NotificationLevel::None => {
            // A local `none` (`muted=true`) is indefinite. A stored
            // platform-derived `none` (`muted=false` with `muted_until`) was
            // only a mirror of the network mute; once the deadline passes it
            // must resolve to `all` even if no bridge event arrives to rewrite
            // the row. A stored `none` without a deadline remains an explicit
            // local choice for backwards compatibility.
            if !muted && muted_until.is_some_and(|until| until <= now) {
                NotificationLevel::All
            } else {
                NotificationLevel::None
            }
        }
        NotificationLevel::All => {
            if muted_at(muted, muted_until, now) {
                NotificationLevel::None
            } else {
                NotificationLevel::All
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatWithLastMessage {
    pub chat: Chat,
    pub last_message: Option<Message>,
}

/// One member of a group chat, as the network reports it.
///
/// The bridge sends these with group metadata; they are what the composer
/// offers when you type `@` and what turns an incoming `@12345` token back
/// into a readable name.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatParticipant {
    /// Network id inside the chat (`123@s.whatsapp.net`, `123@lid`, ...).
    pub id: String,
    pub name: Option<String>,
    pub phone_number: Option<String>,
    /// `None` for a normal member.
    pub admin: Option<String>,
}

/// One phone registered as the account's SMS gateway. Token hashes never leave
/// the server; the plaintext device token is returned once on registration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmsDevice {
    pub device_id: String,
    pub label: Option<String>,
    pub created_at: DateTime<Utc>,
    pub last_seen_at: Option<DateTime<Utc>>,
    pub revoked_at: Option<DateTime<Utc>>,
}

/// Input for storage's `create_sms_command`.
#[derive(Debug, Clone)]
pub struct NewSmsCommand {
    pub id: Uuid,
    pub device_id: String,
    pub chat_id: Uuid,
    pub message_id: Uuid,
    pub client_id: Option<String>,
    pub to: String,
    pub body: String,
    pub subscription_id: Option<i64>,
}

/// One queued outgoing SMS. The gateway phone polls pending commands, claims
/// one with a short lease, sends it through Android's SmsManager, and acks the
/// result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SmsCommand {
    pub id: Uuid,
    pub device_id: String,
    pub chat_id: Uuid,
    pub message_id: Uuid,
    pub client_id: Option<String>,
    pub to: String,
    pub body: String,
    pub subscription_id: Option<i64>,
    pub status: SmsCommandStatus,
    pub error: Option<String>,
    pub provider_id: Option<String>,
    pub created_at: DateTime<Utc>,
    pub claimed_at: Option<DateTime<Utc>>,
    pub lease_expires_at: Option<DateTime<Utc>>,
    pub acked_at: Option<DateTime<Utc>>,
    pub updated_at: DateTime<Utc>,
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub private_reply_message_id: Option<Uuid>,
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
#[allow(clippy::struct_excessive_bools)]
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
    /// True when an audio attachment is a push-to-talk voice note.
    #[serde(default)]
    pub voice_note: bool,
    /// Voice note waveform peaks, normalised 0-100.
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    /// `none`, `pending`, `ready`, `failed`, or `unavailable`.
    pub transcription_status: Option<String>,
    /// Detected/configured language code when known.
    pub transcription_language: Option<String>,
    /// Friendly failure code when `transcription_status` is `failed`/`unavailable`.
    pub transcription_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    /// Local user UUID or bridge-native sender id.
    pub sender_id: String,
    /// RFC 3339 timestamp, kept as a string so bridge values round-trip.
    pub timestamp: String,
}

/// One person who read an outgoing message, with the name the chat knows for
/// them. `name` is `None` when even the phone fallback failed; clients show a
/// neutral label rather than the raw network id (which may be a LID).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageRead {
    /// Network id of the reader (`...@s.whatsapp.net` or `...@lid`).
    pub remote_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub read_at: DateTime<Utc>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Message {
    pub id: Uuid,
    pub chat_id: Uuid,
    /// Client-generated idempotency key for the sender's optimistic bubble.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    /// Local user UUID or bridge-native sender id.
    pub sender_id: String,
    /// Display name the bridge reported for this sender, when it did.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_name: Option<String>,
    /// The sender's profile photo URL when the bridge reported one (Instagram,
    /// Messenger). Used as a refresh fallback behind the server-side proxy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_avatar: Option<String>,
    pub direction: Direction,
    pub kind: MessageKind,
    /// Null when hidden (deleted content without reveal) or media-only.
    pub text: Option<String>,
    /// Resolved `@` mentions stored with the message (token + display name).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mentions: Vec<MentionRef>,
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
    /// When this message was pinned in its chat, or None when not pinned.
    #[serde(default)]
    pub pinned_at: Option<DateTime<Utc>>,
    /// When the pin expires, or None when not pinned (or no expiry).
    #[serde(default)]
    pub pinned_until: Option<DateTime<Utc>>,
    /// Local user id or network actor id that pinned the message.
    #[serde(default)]
    pub pinned_by: Option<String>,
    pub view_once: bool,
    pub viewed_at: Option<DateTime<Utc>>,
    pub reply_to: Option<Uuid>,
    /// Hydrated preview of the replied-to message (or bridge snapshot
    /// fallback). Computed on read; never stored as a column.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reply: Option<MessageReplyPreview>,
    pub reactions: Vec<Reaction>,
    pub status: DeliveryStatus,
    /// Derived flag for outgoing bridge sends without a bridge id that are
    /// either still `pending` (the dispatch never confirmed) or `failed` with
    /// `send_error.code == "unconfirmed"`. Clients should keep the outbox
    /// entry and retry the same `client_id`; the server reclaims and resends
    /// that row idempotently. Omitted when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub dispatch_uncertain: bool,
    /// Readers of an outgoing group message. Empty for incoming messages,
    /// 1:1 chats and servers that never saw reader identities.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reads: Vec<MessageRead>,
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

/// One active pinned message summarized on a chat DTO.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedMessageSummary {
    pub id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_name: Option<String>,
    pub snippet: Option<String>,
    pub kind: MessageKind,
    pub pinned_at: DateTime<Utc>,
    pub pinned_until: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pinned_by: Option<String>,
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

/// One entry in the chat info Media tab: a media attachment or a link
/// extracted from a text message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatMediaItem {
    pub message_id: Uuid,
    pub kind: ChatMediaItemKind,
    pub sender_id: String,
    pub sender_name: Option<String>,
    pub timestamp: DateTime<Utc>,
    pub media_id: Option<Uuid>,
    pub media_kind: Option<MediaKind>,
    pub mime_type: Option<String>,
    pub file_name: Option<String>,
    pub size_bytes: Option<u64>,
    pub duration_ms: Option<u64>,
    pub thumbnail_available: bool,
    pub text: Option<String>,
    pub url: Option<String>,
    pub label: Option<String>,
}

/// Whole-chat media item counts per filter, independent of the current page.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatMediaCounts {
    pub all: u64,
    pub photo: u64,
    pub video: u64,
    pub sticker: u64,
    pub link: u64,
    pub file: u64,
    pub audio: u64,
}

impl ChatMediaCounts {
    pub fn record(&mut self, kind: ChatMediaItemKind) {
        self.all += 1;
        match kind {
            ChatMediaItemKind::Photo => self.photo += 1,
            ChatMediaItemKind::Video => self.video += 1,
            ChatMediaItemKind::Sticker => self.sticker += 1,
            ChatMediaItemKind::Link => self.link += 1,
            ChatMediaItemKind::File => self.file += 1,
            ChatMediaItemKind::Audio => self.audio += 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatMediaPage {
    pub items: Vec<ChatMediaItem>,
    pub has_more: bool,
    pub next_cursor: Option<String>,
    pub counts: ChatMediaCounts,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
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
    pub voice_note: bool,
    pub waveform: Option<Vec<u32>>,
    pub transcription: Option<String>,
    pub transcription_status: Option<String>,
    pub transcription_language: Option<String>,
    pub transcription_error: Option<String>,
}

/// File extension (without the dot) for a MIME type we accept, used when a
/// bridge/import omits a usable filename or leaves a placeholder like `"file"`.
#[must_use]
pub fn file_extension_for_mime(mime_type: &str) -> Option<&'static str> {
    let mime = mime_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    match mime.as_str() {
        "image/jpeg" | "image/jpg" => Some("jpg"),
        "image/png" => Some("png"),
        "image/gif" => Some("gif"),
        "image/webp" => Some("webp"),
        "image/heic" => Some("heic"),
        "image/heif" => Some("heif"),
        "video/mp4" => Some("mp4"),
        "video/webm" => Some("webm"),
        "video/quicktime" => Some("mov"),
        "video/3gpp" => Some("3gp"),
        "video/3g2" => Some("3g2"),
        "audio/mpeg" => Some("mp3"),
        "audio/ogg" => Some("ogg"),
        "audio/opus" => Some("opus"),
        "audio/wav" => Some("wav"),
        "audio/webm" => Some("webm"),
        "audio/mp4" | "audio/x-m4a" => Some("m4a"),
        "audio/aac" => Some("aac"),
        "application/pdf" => Some("pdf"),
        "text/plain" => Some("txt"),
        "application/octet-stream" => Some("bin"),
        _ => None,
    }
}

/// Turn a client/bridge filename into a safe display basename: strip path
/// separators, control characters and traversal-only names while keeping
/// unicode. Never used as a filesystem path, only shown/saved by clients.
#[must_use]
pub fn sanitize_display_file_name(file_name: &str) -> Option<String> {
    let cleaned: String = file_name
        .chars()
        .filter(|character| !character.is_control())
        .collect();
    let base = cleaned.rsplit(['/', '\\']).next()?.trim();
    if base.is_empty() || base.chars().all(|character| character == '.') {
        return None;
    }
    Some(base.to_owned())
}

/// True when a client-supplied filename is empty or the multipart placeholder
/// `"file"` that browsers/bridges emit when they have no real name.
#[must_use]
pub fn is_placeholder_file_name(file_name: &str) -> bool {
    let Some(name) = sanitize_display_file_name(file_name) else {
        return true;
    };
    name.eq_ignore_ascii_case("file")
}

/// Normalize an uploaded filename for storage: strip path separators/control
/// chars, trim it and turn empty/`"file"` placeholders into `None` so a later
/// ref can derive a real extension.
#[must_use]
pub fn normalize_upload_file_name(file_name: Option<&str>) -> Option<String> {
    let name = sanitize_display_file_name(file_name?)?;
    if name.eq_ignore_ascii_case("file") {
        None
    } else {
        Some(name)
    }
}

/// Serialize a filename for a `MediaRef`, covering legacy rows that stored the
/// placeholder `"file"`, a path separator or an extensionless name. A real name
/// keeps its (sanitized) basename; a placeholder or extensionless name gets the
/// extension implied by the MIME.
#[must_use]
pub fn media_file_name_for_ref(file_name: Option<&str>, mime_type: &str) -> Option<String> {
    let usable = file_name
        .and_then(sanitize_display_file_name)
        .filter(|name| !name.eq_ignore_ascii_case("file"));
    let has_extension = |name: &str| {
        name.rsplit_once('.')
            .is_some_and(|(stem, ext)| !stem.is_empty() && !ext.is_empty())
    };
    match usable {
        Some(name) if has_extension(&name) => Some(name.to_owned()),
        Some(name) => match file_extension_for_mime(mime_type) {
            Some(extension) => Some(format!("{name}.{extension}")),
            None => Some(name.to_owned()),
        },
        None => file_extension_for_mime(mime_type).map(|extension| format!("file.{extension}")),
    }
}

impl Media {
    #[must_use]
    pub fn to_ref(&self) -> MediaRef {
        MediaRef {
            id: self.id,
            kind: self.kind,
            mime_type: self.mime_type.clone(),
            file_name: media_file_name_for_ref(self.file_name.as_deref(), &self.mime_type),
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
            voice_note: self.voice_note,
            waveform: self.waveform.clone(),
            transcription: self.transcription.clone(),
            transcription_status: self.transcription_status.clone(),
            transcription_language: self.transcription_language.clone(),
            transcription_error: self.transcription_error.clone(),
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
    /// Optional user-set nickname. Preserved across contact re-syncs.
    pub nickname: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
    /// LID/PN aliases known for this contact (from `chat_aliases`), so a
    /// client can resolve a raw LID sender to this contact and its phone.
    #[serde(default)]
    pub alias_ids: Vec<String>,
    /// Internal sync cursor column. Never serialized.
    #[serde(skip)]
    pub updated_at: DateTime<Utc>,
}

/// A chat matched by a contact or identity search. Chat hits sit alongside
/// message hits in `GET /api/v1/search`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SearchChatHit {
    pub chat_id: Uuid,
    pub title: String,
    pub source: String,
    pub account_id: Option<Uuid>,
    /// Which chat/contact field matched: `title`, `contact_name`, `nickname`,
    /// `username`, `phone`, `participant`, or `alias`.
    pub matched_field: String,
    /// The matched value when it adds context beyond the title.
    pub subtitle: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppStatus {
    pub state: WhatsAppConnectionState,
    /// Derived convenience flag: `state == connected`.
    pub connected: bool,
    pub phone_number: Option<String>,
    pub last_error: Option<String>,
    /// Stable machine reason for `last_error` when the bridge reports one
    /// (`pairing_expired`, `device_removed`, …). Persisted so a reloaded client
    /// still sees the same reason; `logged_out` also marks an explicit unlink
    /// that must not be auto-resumed on unlock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error_code: Option<String>,
    /// Monotonic bridge status sequence; used to discard out-of-order events.
    #[serde(default, skip_serializing_if = "is_zero_u64")]
    pub sequence: u64,
    pub updated_at: DateTime<Utc>,
}

fn is_zero_u64(value: &u64) -> bool {
    *value == 0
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
            last_error_code: None,
            sequence: 0,
            updated_at,
        }
    }
}

/// Recoverable per-user WhatsApp pairing state.
///
/// Unlike the transient `whatsapp.pairing_code` WebSocket event, this survives
/// a client reconnect/reload and a server restart (persisted in SQLite and
/// reconciled with the live sidecar when needed). `code` is only present while
/// `phase == code_ready` and `expires_at` is in the future; it is never logged.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppPairing {
    pub phase: WhatsAppPairingPhase,
    /// True while an attempt can still complete without starting over.
    pub active: bool,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub expires_at: Option<DateTime<Utc>>,
    /// Whether a fresh attempt may be requested now (false for active codes
    /// and for failures that need an explicit replacement/unlink).
    pub retryable: bool,
    /// Human-readable failure sentence, if any.
    #[serde(default)]
    pub error: Option<String>,
    /// Stable machine reason (`pairing_expired`, `pairing_timeout`,
    /// `already_linked`, `unsupported`, `pairing_rate_limited`, …).
    #[serde(default)]
    pub error_code: Option<String>,
    /// Device label WhatsApp shows for this companion, when the bridge knows it.
    #[serde(default)]
    pub device_name: Option<String>,
    /// Label of the currently linked device, when known.
    #[serde(default)]
    pub linked_device_name: Option<String>,
    pub updated_at: DateTime<Utc>,
}

impl WhatsAppPairing {
    #[must_use]
    pub fn idle(updated_at: DateTime<Utc>) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Idle,
            active: false,
            code: None,
            phone_number: None,
            expires_at: None,
            retryable: false,
            error: None,
            error_code: None,
            device_name: None,
            linked_device_name: None,
            updated_at,
        }
    }

    #[must_use]
    pub fn linked(
        phone_number: Option<String>,
        device_name: Option<String>,
        linked_device_name: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Linked,
            active: false,
            code: None,
            phone_number,
            expires_at: None,
            retryable: false,
            error: None,
            error_code: None,
            device_name,
            linked_device_name,
            updated_at,
        }
    }

    #[must_use]
    pub fn starting(
        phone_number: Option<String>,
        device_name: Option<String>,
        expires_at: Option<DateTime<Utc>>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Starting,
            active: true,
            code: None,
            phone_number,
            expires_at,
            retryable: false,
            error: None,
            error_code: None,
            device_name,
            linked_device_name: None,
            updated_at,
        }
    }

    #[must_use]
    pub fn code_ready(
        code: String,
        phone_number: String,
        expires_at: DateTime<Utc>,
        device_name: Option<String>,
        linked_device_name: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::CodeReady,
            active: true,
            code: Some(code),
            phone_number: Some(phone_number),
            expires_at: Some(expires_at),
            retryable: false,
            error: None,
            error_code: None,
            device_name,
            linked_device_name,
            updated_at,
        }
    }

    #[must_use]
    pub fn failed(
        error_code: &str,
        error: String,
        retryable: bool,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Failed,
            active: false,
            code: None,
            phone_number: None,
            expires_at: None,
            retryable,
            error: Some(error),
            error_code: Some(error_code.to_owned()),
            device_name: None,
            linked_device_name: None,
            updated_at,
        }
    }

    #[must_use]
    pub fn expired(
        phone_number: Option<String>,
        device_name: Option<String>,
        linked_device_name: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Expired,
            active: false,
            code: None,
            phone_number,
            expires_at: None,
            retryable: true,
            error: Some("The pairing code expired. Get a new code.".to_owned()),
            error_code: Some("pairing_expired".to_owned()),
            device_name,
            linked_device_name,
            updated_at,
        }
    }

    #[must_use]
    pub fn abandoned(
        phone_number: Option<String>,
        device_name: Option<String>,
        linked_device_name: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Abandoned,
            active: false,
            code: None,
            phone_number,
            expires_at: None,
            retryable: false,
            error: None,
            error_code: None,
            device_name,
            linked_device_name,
            updated_at,
        }
    }

    #[must_use]
    pub fn unavailable(
        phone_number: Option<String>,
        device_name: Option<String>,
        linked_device_name: Option<String>,
        updated_at: DateTime<Utc>,
    ) -> Self {
        Self {
            phase: WhatsAppPairingPhase::Unavailable,
            active: false,
            code: None,
            phone_number,
            expires_at: None,
            retryable: true,
            error: Some(
                "This pairing attempt is no longer active. Start a new one for a fresh code."
                    .to_owned(),
            ),
            error_code: Some("pairing_unavailable".to_owned()),
            device_name,
            linked_device_name,
            updated_at,
        }
    }

    /// True when this state carries a usable code for the given instant.
    #[must_use]
    pub fn has_valid_code(&self, at: DateTime<Utc>) -> bool {
        self.phase == WhatsAppPairingPhase::CodeReady
            && self
                .code
                .as_deref()
                .is_some_and(|code| !code.trim().is_empty())
            && self.expires_at.is_some_and(|expires_at| expires_at > at)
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
    /// Whether the network accepts creating a native poll. Instagram user
    /// sessions can read and vote in native polls but cannot create one yet.
    #[serde(default = "default_true")]
    pub native_poll_create: bool,
    pub local_polls: bool,
    /// Whether media and text can travel as one network message. Sources that
    /// cannot (Instagram private API) get a linked media+caption row pair.
    #[serde(default = "default_true")]
    pub media_captions: bool,
    pub read_receipts: bool,
    pub typing: bool,
    pub presence: bool,
    pub voice: bool,
    pub stickers: bool,
    pub mentions: bool,
    /// Open a 1:1 direct chat with a group message's sender.
    #[serde(default)]
    pub private_reply: bool,
    /// Pin a message to the chat with a timed expiry. Only WhatsApp.
    #[serde(default)]
    pub pin: bool,
}

/// Native poll capabilities of one source. Local ppipac polls are owned
/// locally and always support closing and expiry; this matrix describes the
/// network poll object that a bridge reports.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PollCapabilities {
    /// The user can close a native poll from ppipac (the bridge exposes close).
    pub can_close: bool,
    /// Poll creation accepts an `expires_at` that the network honours.
    pub can_expire: bool,
    /// The provider reports authoritative closed/finalized state on updates.
    pub provider_closed: bool,
    /// The provider reports an authoritative `expires_at`/close date.
    pub provider_expiry: bool,
}

const fn default_true() -> bool {
    true
}

impl Capabilities {
    /// What the shared server-local lobby (and any other local room without a
    /// single peer) can carry.
    ///
    /// Text only: fan-out copies text, but attachments, reactions, replies,
    /// edits, deletes, typing and receipts stay inside the acting account's own
    /// vault. Clients already render the lobby as text-only; this makes the
    /// server enforce the same matrix so a hand-crafted request cannot claim
    /// more.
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
        native_poll_create: false,
        local_polls: false,
        media_captions: true,
        read_receipts: false,
        typing: false,
        presence: false,
        voice: false,
        stickers: false,
        mentions: false,
        private_reply: false,
        pin: false,
    };

    /// A 1:1 ppipac room. Text, media, typing, read receipts, edits, deletes,
    /// reactions and mentions stay inside the two accounts (mentions are just
    /// `@username` in the copied text), so none of them is a network claim.
    /// Attached media is copied into the peer's own vault. Replies, threads,
    /// polls, voice notes and stickers stay off.
    #[must_use]
    pub fn local_dm() -> Self {
        let mut capabilities = Self::TEXT_ONLY;
        capabilities.media = true;
        capabilities.attachments = true;
        capabilities.read_receipts = true;
        capabilities.typing = true;
        capabilities.edits = true;
        capabilities.deletes = true;
        capabilities.reactions = true;
        capabilities.mentions = true;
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
        native_poll_create: true,
        local_polls: true,
        media_captions: true,
        read_receipts: true,
        typing: true,
        presence: true,
        voice: true,
        stickers: true,
        mentions: true,
        private_reply: true,
        pin: true,
    };

    #[must_use]
    pub const fn supports_polls(self) -> bool {
        self.native_polls || self.local_polls
    }

    /// Whether `POST /chats/:id/polls` can create a poll here. Native polls
    /// that the API can only display/vote on (Instagram user sessions) do not
    /// count, and neither does a source without local poll support.
    #[must_use]
    pub const fn supports_poll_creation(self) -> bool {
        (self.native_polls && self.native_poll_create) || self.local_polls
    }

    /// Capability defaults for an Instagram account backed by a personal user
    /// session (the private mobile API), as opposed to an official Graph
    /// Instagram professional account. The private API cannot attach a caption
    /// to a media send (`media_captions: false`), can read and vote in native
    /// polls but cannot create one, and does not send local poll cards.
    #[must_use]
    pub fn instagram_user() -> Self {
        Self {
            threads: false,
            edits: false,
            native_polls: true,
            native_poll_create: false,
            local_polls: false,
            media_captions: false,
            presence: false,
            stickers: false,
            mentions: false,
            typing: false,
            private_reply: false,
            pin: false,
            ..Self::FULL
        }
    }

    /// Overlay the boolean fields present in `reported` onto this capability
    /// set. Missing keys keep the stored/base value instead of falling back to
    /// the serde default, so an older bridge that does not know a new
    /// capability cannot reset it (for example Instagram user sessions must
    /// keep `media_captions: false` when an old status omits the field).
    pub fn merge_reported(&self, reported: &Value) -> Result<Self, serde_json::Error> {
        let mut merged = serde_json::to_value(self)?;
        if let (Some(base), Some(patch)) = (merged.as_object_mut(), reported.as_object()) {
            for (key, value) in patch {
                if base.contains_key(key) && value.is_boolean() {
                    base.insert(key.clone(), value.clone());
                }
            }
        }
        serde_json::from_value(merged)
    }

    /// Fill capability keys missing from a stored JSON object with `defaults`,
    /// leaving every explicitly stored key untouched.
    pub fn from_stored_with_defaults(
        mut raw: Value,
        defaults: Self,
    ) -> Result<Self, serde_json::Error> {
        if let (Some(object), Ok(Value::Object(defaults))) =
            (raw.as_object_mut(), serde_json::to_value(defaults))
        {
            for (key, value) in defaults {
                object.entry(key).or_insert(value);
            }
        }
        serde_json::from_value(raw)
    }
}

impl Source {
    /// Native poll capabilities for this source. Telegram's bot transport can
    /// close and set a short open period; a Telegram user session cannot close
    /// (the API checks the account credential mode before allowing it).
    #[must_use]
    pub const fn poll_capabilities(self) -> PollCapabilities {
        match self {
            // WhatsApp has no close/expiry on linked devices and never reports
            // a provider-side finalized state.
            Self::Whatsapp => PollCapabilities {
                can_close: false,
                can_expire: false,
                provider_closed: false,
                provider_expiry: false,
            },
            // Bot API stopPoll/open_period; user sessions reject close from the
            // bridge and provider updates carry is_closed/close_date.
            Self::Telegram => PollCapabilities {
                can_close: true,
                can_expire: true,
                provider_closed: true,
                provider_expiry: true,
            },
            Self::Discord => PollCapabilities {
                can_close: false,
                can_expire: true,
                provider_closed: true,
                provider_expiry: true,
            },
            // Slack has no native poll API for bots; the bridge can only close
            // polls it created itself.
            Self::Slack => PollCapabilities {
                can_close: false,
                can_expire: false,
                provider_closed: true,
                provider_expiry: false,
            },
            Self::Matrix => PollCapabilities {
                can_close: true,
                can_expire: false,
                provider_closed: true,
                provider_expiry: false,
            },
            // Instagram user sessions can read/vote native polls and the
            // provider reports closed/expiry, but cannot close or create them.
            Self::Instagram => PollCapabilities {
                can_close: false,
                can_expire: false,
                provider_closed: true,
                provider_expiry: true,
            },
            // Meta Graph accounts only create local polls.
            Self::Facebook => PollCapabilities {
                can_close: false,
                can_expire: false,
                provider_closed: false,
                provider_expiry: false,
            },
            Self::Snapchat | Self::Sms | Self::Local => PollCapabilities {
                can_close: false,
                can_expire: false,
                provider_closed: false,
                provider_expiry: false,
            },
        }
    }

    /// Bridge sources advertised by `/sources`. `Local` is intentionally not
    /// in this list: it has no bridge account, credentials or connection.
    pub const ALL: [Self; 8] = [
        Self::Whatsapp,
        Self::Telegram,
        Self::Discord,
        Self::Slack,
        Self::Matrix,
        Self::Instagram,
        Self::Facebook,
        Self::Snapchat,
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
            Self::Snapchat => "Snapchat",
            Self::Sms => "SMS",
            Self::Local => "ppipac",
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
            Self::Snapchat => "https://ppipac.dev/docs/bridges#snapchat",
            Self::Sms => "https://ppipac.dev/docs/sms",
            Self::Local => "",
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
            // No read receipts or presence through the Bot API, and a bot
            // cannot start a direct chat by user id.
            Self::Telegram => Capabilities {
                threads: false,
                read_receipts: false,
                presence: false,
                private_reply: false,
                pin: false,
                ..Capabilities::FULL
            },
            // Discord and Matrix direct chats need a channel/room id from a
            // bridge call we do not have.
            Self::Discord | Self::Matrix => Capabilities {
                private_reply: false,
                pin: false,
                ..Capabilities::FULL
            },
            // Block Kit "polls" are not a poll API; use local polls.
            Self::Slack => Capabilities {
                native_polls: false,
                typing: false,
                stickers: false,
                private_reply: false,
                pin: false,
                ..Capabilities::FULL
            },
            // Graph API limits: no threads, edits, presence, stickers,
            // private replies or mention markup (Meta takes plain text; the
            // bridge's own matrix says `mentions: false` for both).
            Self::Instagram | Self::Facebook => Capabilities {
                threads: false,
                edits: false,
                native_polls: false,
                native_poll_create: false,
                media_captions: true,
                presence: false,
                stickers: false,
                mentions: false,
                private_reply: false,
                pin: false,
                ..Capabilities::FULL
            },
            // Experimental Snapchat Web bridge. Default is no read receipts
            // or viewing; reactions, edits, polls and attachments stay off.
            // Quote replies and media travel; view-once snaps are received
            // generically, while sending view-once stays WhatsApp-only.
            Self::Snapchat => Capabilities {
                attachments: false,
                reactions: false,
                threads: false,
                edits: false,
                deletes: false,
                native_polls: false,
                native_poll_create: false,
                local_polls: false,
                read_receipts: false,
                typing: false,
                presence: false,
                voice: false,
                stickers: false,
                mentions: false,
                private_reply: false,
                pin: false,
                ..Capabilities::FULL
            },
            // SMS is plain text handled by the phone gateway: no MMS/RCS,
            // reactions, replies, edits, receipts, typing or polls.
            Self::Sms => Capabilities::TEXT_ONLY,
            // Local rooms have their own matrix resolved per chat kind in the
            // API; the static fallback is the text-only lobby shape.
            Self::Local => Capabilities::TEXT_ONLY,
        }
    }

    /// Whether a bridge can cast a ballot on a native poll as the account.
    ///
    /// Only WhatsApp: the linked device *is* the account owner's own client, so
    /// its ballot is a real vote from them. Every other source is a bot with no
    /// vote endpoint. Even on WhatsApp `vote_message` only trusts this flag when
    /// the poll is reachable through the paired account or the legacy bridge
    /// session that owns the chat.
    #[must_use]
    pub const fn supports_bot_voting(self) -> bool {
        matches!(self, Self::Whatsapp)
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
            Self::Snapchat => &SNAPCHAT_CREDENTIALS,
            Self::Sms => &[],
            Self::Local => &[],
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

const TELEGRAM_CREDENTIALS: [CredentialField; 3] = [
    CredentialField {
        name: "phone",
        label: "Phone number",
        kind: "string",
        required: true,
        secret: false,
        help: Some("With the country code, for example +420701123456."),
        when: None,
    },
    CredentialField {
        name: "api_id",
        label: "API id",
        kind: "string",
        required: true,
        secret: false,
        help: Some("From my.telegram.org, API development tools."),
        when: None,
    },
    CredentialField {
        name: "api_hash",
        label: "API hash",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("From the same page as the API id."),
        when: None,
    },
];

// Discord's own sign-in (password or QR) produces a user session token, so the
// fields are optional: a client may create an empty account and finish it
// through `POST /accounts/{id}/login/*`.
const DISCORD_CREDENTIALS: [CredentialField; 3] = [
    CredentialField {
        name: "username",
        label: "Discord username or email",
        kind: "string",
        required: false,
        secret: false,
        help: Some("Used once to sign in; only the session token is kept."),
        when: Some("user"),
    },
    CredentialField {
        name: "password",
        label: "Password",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Used once to sign in; never stored."),
        when: Some("user"),
    },
    CredentialField {
        name: "user_token",
        label: "Account token",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Only needed when you already have a token from a sign-in."),
        when: Some("user"),
    },
];

const SLACK_CREDENTIALS: [CredentialField; 2] = [
    CredentialField {
        name: "user_token",
        label: "Session token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("The xoxc- token from your Slack web session."),
        when: None,
    },
    CredentialField {
        name: "cookie",
        label: "Session cookie",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("The d= cookie from the same browser session."),
        when: None,
    },
];

const MATRIX_CREDENTIALS: [CredentialField; 3] = [
    CredentialField {
        name: "homeserver_url",
        label: "Homeserver",
        kind: "url",
        required: true,
        secret: false,
        help: Some("For example https://matrix.org"),
        when: None,
    },
    CredentialField {
        name: "username",
        label: "Username",
        kind: "string",
        required: true,
        secret: false,
        help: Some("Your Matrix id or localpart."),
        when: None,
    },
    CredentialField {
        name: "password",
        label: "Password",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Used once to get a token; never stored in plaintext."),
        when: None,
    },
];

/// Instagram's private mobile API no longer accepts password logins
/// (`i.instagram.com` returns 404 for the login call), so a personal account
/// can only be linked by importing a saved session or by signing in to
/// Instagram in the app's own browser and handing the bridge those cookies.
/// Meta's official Instagram Messaging API remains the other path; it needs a
/// professional account linked to a Page.
const INSTAGRAM_CREDENTIALS: [CredentialField; 5] = [
    // The path most people take: their own account, like the phone app.
    CredentialField {
        name: "username",
        label: "Instagram username",
        kind: "string",
        required: true,
        secret: false,
        help: Some("The account you are signed in to in the Instagram app."),
        when: Some("user"),
    },
    CredentialField {
        name: "password",
        label: "Password",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Used once to sign in; the session is stored encrypted instead."),
        when: Some("user"),
    },
    // The private API no longer signs in, but a session saved by a logged-in
    // client still authenticates: it replaces the password.
    CredentialField {
        name: "session",
        label: "Session",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Import the saved session from a logged-in Instagram account."),
        when: Some("user"),
    },
    // The official Graph path for a professional account.
    CredentialField {
        name: "ig_user_id",
        label: "Instagram user id",
        kind: "string",
        required: true,
        secret: false,
        help: Some("Meta app → Instagram API → your professional account id."),
        when: Some("bot"),
    },
    CredentialField {
        name: "access_token",
        label: "Access token",
        kind: "secret",
        required: true,
        secret: true,
        help: Some("Token with instagram_manage_messages."),
        when: Some("bot"),
    },
];

// Snapchat signs in through the WebView/browser flow; these fields are
// optional so an account can be created empty and finished by
// `POST /accounts/{id}/login/*`. Cookies are a JSON array of cookie objects
// (or a plain name->value map), stored encrypted and never logged.
const SNAPCHAT_CREDENTIALS: [CredentialField; 3] = [
    CredentialField {
        name: "cookies",
        label: "Cookies",
        kind: "secret",
        required: false,
        secret: true,
        help: Some(
            "Cookies from a signed-in Snapchat web session; normally filled by the in-app browser.",
        ),
        when: Some("user"),
    },
    CredentialField {
        name: "user_agent",
        label: "Browser user agent",
        kind: "string",
        required: false,
        secret: false,
        help: Some("User agent of the browser that produced the cookies."),
        when: Some("user"),
    },
    CredentialField {
        name: "storage_state",
        label: "Browser storage state",
        kind: "secret",
        required: false,
        secret: true,
        help: Some("Optional saved browser storage state for the bridge."),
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
    /// Stable machine reason for `last_error` (for example `login_required`,
    /// `checkpoint_required`, `temporarily_unavailable`). Absent on older rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error_code: Option<String>,
    /// Monotonic generation of the stored credentials (incremented on login and
    /// rotated Instagram session updates); 0 for sources without versioning.
    #[serde(default)]
    pub credentials_version: u64,
    /// True only when the user explicitly stopped/disconnected this account.
    /// Crash, bridge restart, vault lock and bridge-reported disconnects leave
    /// it false so resume starts the stored session again. Not part of the
    /// public account payload.
    #[serde(skip)]
    pub user_disconnected: bool,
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

/// One person's visible ballot on a native poll.
///
/// WhatsApp's "hide voter names" flag does not hide the ballots from a linked
/// device, so anonymous polls carry these too; `anonymous` only tells clients
/// how to label them. `id` is the network id (a WhatsApp JID); `name` is the
/// bridge's push name/contact when it knows one, otherwise resolved here from
/// participants, contacts or earlier messages, and `options` are the stable
/// option ids they selected.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollVoter {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default)]
    pub options: Vec<String>,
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
    /// Native polls only: true when this instance counts just the vote messages
    /// it received itself (the poll came from history or the bridge reconnected
    /// since), so `totals` is a lower bound. WhatsApp has no API that returns a
    /// poll's current tally; a client can only add up the ballots it saw.
    #[serde(default, skip_serializing_if = "is_false")]
    pub counts_partial: bool,
    pub votes: Vec<PollVote>,
    /// Who voted for what on a native poll, as far as this instance could see.
    /// Anonymous polls keep these too (the `anonymous` flag is a display
    /// choice); a voter the server could not name is kept without a name.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub voters: Vec<PollVoter>,
    pub totals: Vec<PollTotal>,
}

fn is_false(value: &bool) -> bool {
    !*value
}

impl Poll {
    /// Settle `totals` before storing or serving a poll.
    ///
    /// Local polls derive their counts from `votes`. Native polls cannot: the
    /// bridge counts the encrypted ballots WhatsApp delivered to it, while
    /// `votes` only ever holds this instance's *own* ballot (WhatsApp polls are
    /// anonymous on the wire). Recomputing a native poll from `votes` would
    /// replace the network tally with zero.
    pub fn recompute_totals(&mut self) {
        if self.native {
            self.settle_network_totals();
            return;
        }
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

    /// Keep the bridge's aggregate, but settle it onto the poll's own options:
    /// a ballot can outlive an option id (or arrive before one), and every
    /// option needs a row so the UI can render a zero bar.
    fn settle_network_totals(&mut self) {
        let reported = std::mem::take(&mut self.totals);
        self.totals = self
            .options
            .iter()
            .map(|option| PollTotal {
                option_id: option.id.clone(),
                count: reported
                    .iter()
                    .find(|total| total.option_id == option.id)
                    .map_or(0, |total| total.count),
            })
            .collect();
    }

    #[must_use]
    pub fn is_expired(&self, at: DateTime<Utc>) -> bool {
        self.expires_at.is_some_and(|expires| expires <= at)
    }

    /// Clear locally-invented closed/expiry state on a native poll whose source
    /// cannot close or expire polls (WhatsApp). Genuine provider-closed or
    /// provider-expiring sources keep their state. Returns whether it changed.
    pub fn normalize_for_source(&mut self, source: Source) -> bool {
        if !self.native {
            return false;
        }
        let caps = source.poll_capabilities();
        let mut changed = false;
        if self.closed && !caps.can_close && !caps.provider_closed {
            self.closed = false;
            changed = true;
        }
        if self.expires_at.is_some() && !caps.can_expire && !caps.provider_expiry {
            self.expires_at = None;
            changed = true;
        }
        changed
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
    /// Client-generated idempotency key; unique per chat when present.
    pub client_id: Option<String>,
    pub sender_id: Option<String>,
    pub sender_name: Option<String>,
    pub sender_avatar: Option<String>,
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
    pub voice_note: bool,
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

/// Contact sync input that preserves the name source priority. `name_source`
/// is `saved`, `verified`, `notify` (or absent for legacy callers). The
/// source-specific fields are kept so backfill and later lower-priority events
/// can never erase a saved address-book name.
#[derive(Debug, Clone, Default)]
pub struct NewContactSync {
    pub remote_id: Option<String>,
    pub name: Option<String>,
    pub name_source: Option<String>,
    pub saved_name: Option<String>,
    pub verified_name: Option<String>,
    pub notify_name: Option<String>,
    pub phone_number: Option<String>,
    pub avatar_url: Option<String>,
}

impl From<NewContact> for NewContactSync {
    fn from(contact: NewContact) -> Self {
        Self {
            remote_id: contact.remote_id,
            name: contact.name.clone(),
            name_source: None,
            saved_name: None,
            verified_name: None,
            notify_name: contact.name,
            phone_number: contact.phone_number,
            avatar_url: contact.avatar_url,
        }
    }
}

/// What a contact sync changed, so the API can broadcast live updates.
#[derive(Debug, Default, Clone)]
pub struct ContactSyncOutcome {
    pub changed_contacts: Vec<String>,
    pub renamed_chats: Vec<Uuid>,
    pub refreshed_messages: Vec<Uuid>,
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
    fn compact_raw_metadata_preserves_and_bounds_activity_fields() {
        let raw = serde_json::json!({
            "provider_blob": {"secret": "drop"},
            "activity_type": "  member_added  ",
            "activity_id": "  act-123  ",
            "activity_actor_ids": [" 7 ", "", " 8 "],
            "activity_target_ids": ["99"],
            "activity_actor_names": [" Alice ", "  "],
            "activity_target_names": ["Bob"],
            "actor_name": "  Alice  ",
            "target_name": " Bob ",
        });
        let compacted = compact_raw_metadata(&raw).expect("compacted metadata");
        assert_eq!(
            compacted,
            serde_json::json!({
                "activity_type": "member_added",
                "activity_id": "act-123",
                "activity_actor_ids": ["7", "8"],
                "activity_target_ids": ["99"],
                "activity_actor_names": ["Alice"],
                "activity_target_names": ["Bob"],
                "actor_name": "Alice",
                "target_name": "Bob",
            })
        );

        let long_name = "n".repeat(ACTIVITY_NAME_MAX_CHARS + 25);
        let long_id = "i".repeat(ACTIVITY_ID_MAX_CHARS + 25);
        let long_type = "t".repeat(ACTIVITY_TYPE_MAX_CHARS + 25);
        let many_ids: Vec<String> = (0..(ACTIVITY_PARTICIPANT_MAX_ENTRIES + 10))
            .map(|index| index.to_string())
            .collect();
        let compacted = compact_raw_metadata(&serde_json::json!({
            "activity_type": long_type,
            "activity_id": long_id,
            "activity_actor_ids": many_ids,
            "activity_actor_names": [long_name],
            "activity_target_ids": {"nested": "not a string list"},
        }))
        .expect("compacted metadata");
        assert_eq!(
            compacted["activity_type"].as_str().map(str::len),
            Some(ACTIVITY_TYPE_MAX_CHARS)
        );
        assert_eq!(
            compacted["activity_id"].as_str().map(str::len),
            Some(ACTIVITY_ID_MAX_CHARS)
        );
        assert_eq!(
            compacted["activity_actor_ids"].as_array().map(Vec::len),
            Some(ACTIVITY_PARTICIPANT_MAX_ENTRIES)
        );
        assert_eq!(
            compacted["activity_actor_names"][0].as_str().map(str::len),
            Some(ACTIVITY_NAME_MAX_CHARS)
        );
        assert!(compacted.get("activity_target_ids").is_none());

        assert!(compact_raw_metadata(&serde_json::json!({"provider_blob": "x"})).is_none());
        assert!(compact_raw_metadata(&serde_json::json!("not an object")).is_none());
    }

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
        assert_eq!(Source::Local.as_str(), "local");
        assert_eq!(Source::parse("local"), Some(Source::Local));
        assert_eq!(Source::Local.label(), "ppipac");
        assert!(Source::Local.credential_fields().is_empty());
        assert!(Source::Local.capabilities().text);
        assert!(!Source::Local.capabilities().media);
        assert_eq!(Source::Sms.as_str(), "sms");
        assert_eq!(Source::parse("sms"), Some(Source::Sms));
        assert_eq!(Source::Sms.label(), "SMS");
        assert!(Source::Sms.credential_fields().is_empty());
        assert_eq!(Source::Sms.capabilities(), Capabilities::TEXT_ONLY);
        assert!(!Source::ALL.contains(&Source::Sms));
        assert!(!Source::ALL.contains(&Source::Local));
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
    fn effective_mute_combines_the_local_flag_and_the_network_deadline() {
        let now = Utc::now();
        let future = now + chrono::Duration::hours(8);
        let past = now - chrono::Duration::hours(8);
        // ppipac's own mute stands on its own.
        assert!(muted_at(true, None, now));
        // A network mute in the future silences too.
        assert!(muted_at(false, Some(future), now));
        // ... and stops doing so once it has expired.
        assert!(!muted_at(false, Some(past), now));
        assert!(!muted_at(false, None, now));
        // An expired network mute never overrides the local flag.
        assert!(muted_at(true, Some(past), now));
    }

    #[test]
    fn notification_levels_combine_with_network_mutes_and_keep_mentions_unmuted() {
        let now = Utc::now();
        let future = now + chrono::Duration::hours(8);
        assert_eq!(
            effective_notification_level_at(NotificationLevel::All, false, Some(future), now),
            NotificationLevel::None
        );
        assert_eq!(
            effective_notification_level_at(NotificationLevel::All, false, None, now),
            NotificationLevel::All
        );
        // A network mute does not override an explicit local mentions level.
        assert_eq!(
            effective_notification_level_at(NotificationLevel::Mentions, false, Some(future), now),
            NotificationLevel::Mentions
        );
        assert_eq!(
            effective_notification_level_at(NotificationLevel::None, false, None, now),
            NotificationLevel::None
        );
        // A stored platform-derived `none` (muted=false) expires with its
        // deadline and resolves to `all` without a bridge event.
        let past = now - chrono::Duration::hours(1);
        assert_eq!(
            effective_notification_level_at(NotificationLevel::None, false, Some(future), now),
            NotificationLevel::None
        );
        assert_eq!(
            effective_notification_level_at(NotificationLevel::None, false, Some(past), now),
            NotificationLevel::All
        );
        // A local `none` (`muted=true`) never expires.
        assert_eq!(
            effective_notification_level_at(NotificationLevel::None, true, Some(past), now),
            NotificationLevel::None
        );
        // Explicit local mentions survives an expired platform deadline too.
        assert_eq!(
            effective_notification_level_at(NotificationLevel::Mentions, false, Some(past), now),
            NotificationLevel::Mentions
        );
    }

    #[test]
    fn instagram_offers_the_personal_and_the_official_paths() {
        let fields = Source::Instagram.credential_fields();
        let names: Vec<&str> = fields.iter().map(|field| field.name).collect();
        assert_eq!(
            names,
            vec![
                "username",
                "password",
                "session",
                "ig_user_id",
                "access_token"
            ]
        );
        // Each field belongs to exactly one sign-in mode, so a form can show
        // the personal login (username, password or an imported session) and
        // the Graph token without mixing them.
        assert_eq!(fields[0].when, Some("user"));
        assert_eq!(fields[1].when, Some("user"));
        assert_eq!(fields[2].when, Some("user"));
        assert_eq!(fields[3].when, Some("bot"));
        assert_eq!(fields[4].when, Some("bot"));

        // No source advertises the old bot/user switch any more.
        for source in [
            Source::Telegram,
            Source::Discord,
            Source::Slack,
            Source::Matrix,
            Source::Instagram,
            Source::Facebook,
        ] {
            assert!(
                source
                    .credential_fields()
                    .iter()
                    .all(|field| field.name != "mode"),
                "{source:?} still advertises a mode field"
            );
        }
    }

    #[test]
    fn instagram_user_capability_defaults_match_private_api() {
        let caps = Capabilities::instagram_user();
        assert!(caps.media);
        assert!(caps.text);
        assert!(
            caps.native_polls,
            "IG user sessions can vote in native polls"
        );
        assert!(!caps.native_poll_create, "but cannot create them");
        assert!(!caps.local_polls);
        assert!(
            !caps.media_captions,
            "media+caption splits into linked rows"
        );
        assert!(!caps.typing);
        // The Graph matrix stays caption-capable and without native polls.
        assert!(Source::Instagram.capabilities().media_captions);
        assert!(!Source::Instagram.capabilities().native_polls);
        assert!(Source::Facebook.capabilities().media_captions);
    }

    #[test]
    fn source_poll_capabilities_and_heal_rules_match_the_matrix() {
        let wa = Source::Whatsapp.poll_capabilities();
        assert!(!wa.can_close && !wa.can_expire && !wa.provider_closed && !wa.provider_expiry);

        let ig = Source::Instagram.poll_capabilities();
        assert!(!ig.can_close && ig.provider_closed && ig.provider_expiry);
        let discord = Source::Discord.poll_capabilities();
        assert!(!discord.can_close && discord.can_expire);
        assert!(discord.provider_closed && discord.provider_expiry);
        let telegram = Source::Telegram.poll_capabilities();
        assert!(telegram.can_close && telegram.can_expire);
        let matrix = Source::Matrix.poll_capabilities();
        assert!(matrix.can_close && !matrix.can_expire && matrix.provider_closed);

        let native_poll = |closed: bool, expires_at: Option<chrono::DateTime<Utc>>| Poll {
            id: Uuid::new_v4(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "a".to_owned(),
                    text: "Pizza".to_owned(),
                },
                PollOption {
                    id: "b".to_owned(),
                    text: "Sushi".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at,
            closed,
            native: true,
            counts_partial: false,
            votes: Vec::new(),
            voters: Vec::new(),
            totals: Vec::new(),
        };
        let deadline = Some(Utc::now() + chrono::Duration::hours(1));

        // WhatsApp stale close/expiry is cleared; genuine IG/Discord state and
        // Matrix closed state are preserved.
        for (source, closed, expiry, expect_closed, expect_expiry) in [
            (Source::Whatsapp, true, deadline, false, false),
            (Source::Instagram, true, deadline, true, true),
            (Source::Discord, true, deadline, true, true),
            (Source::Matrix, true, deadline, true, false),
        ] {
            let mut poll = native_poll(closed, expiry);
            let changed = poll.normalize_for_source(source);
            assert_eq!(poll.closed, expect_closed, "{source:?}");
            assert_eq!(poll.expires_at.is_some(), expect_expiry, "{source:?}");
            assert_eq!(
                changed,
                matches!(source, Source::Whatsapp | Source::Matrix),
                "{source:?}"
            );
        }

        // Local ppipac polls are owned locally: close/expiry always remain.
        let mut local = native_poll(true, deadline);
        local.native = false;
        assert!(!local.normalize_for_source(Source::Whatsapp));
        assert!(local.closed);
        assert!(local.expires_at.is_some());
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
            client_id: None,
            sender_id: "alice".to_owned(),
            sender_name: Some("Alice".to_owned()),
            sender_avatar: None,
            direction: Direction::Incoming,
            kind: MessageKind::Text,
            text: None,
            mentions: Vec::new(),
            media: None,
            timestamp: now(),
            updated_at: now(),
            edited_at: None,
            deleted: deleted_at.is_some(),
            deleted_at,
            deleted_reason: Some("deleted_for_everyone".to_owned()),
            revealed_at: None,
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            view_once: false,
            viewed_at: None,
            reply_to: None,
            reactions: Vec::new(),
            status: DeliveryStatus::Delivered,
            dispatch_uncertain: false,
            reads: Vec::new(),
            raw_metadata: None,
            poll: None,
            thread_id: None,
            source: Source::Whatsapp,
            account_id: None,
            reply: None,
        };
        assert!(message.deleted);
    }

    #[test]
    fn sources_advertise_a_capability_matrix() {
        assert_eq!(Source::ALL.len(), 8);
        for source in Source::ALL {
            let capabilities = source.capabilities();
            assert!(capabilities.text, "{source:?} must support text");
            assert_eq!(
                capabilities.local_polls,
                !matches!(source, Source::Snapchat),
                "local poll matrix for {source:?}"
            );
            assert_eq!(
                capabilities.native_polls,
                !matches!(
                    source,
                    Source::Slack | Source::Instagram | Source::Facebook | Source::Snapchat
                ),
                "native poll matrix for {source:?}"
            );
            // Voting as the account is a WhatsApp-only capability: the linked
            // device is the owner's own client, not a bot. Native polls on the
            // other sources stay read-only for the bridge.
            assert_eq!(
                source.supports_bot_voting(),
                matches!(source, Source::Whatsapp),
                "bot voting matrix for {source:?}"
            );
            assert_eq!(Source::parse(source.as_str()), Some(source));
            assert!(!source.label().is_empty());
            assert_eq!(
                capabilities.private_reply,
                matches!(source, Source::Whatsapp),
                "private reply matrix for {source:?}"
            );
            assert_eq!(
                capabilities.pin,
                matches!(source, Source::Whatsapp),
                "pin matrix for {source:?}"
            );
            assert!(!source.metadata().credential_fields.iter().any(|field| {
                // Metadata may mark a field secret; it never carries values.
                field.name.is_empty() || field.label.is_empty()
            }));
        }
        assert!(!Source::Whatsapp.capabilities().threads);
        assert!(Source::Whatsapp.capabilities().private_reply);
        assert!(Source::Discord.capabilities().threads);
        assert!(!Source::Discord.capabilities().private_reply);
        assert!(!Source::Instagram.capabilities().edits);
        // Instagram user sessions send quote replies; Meta sources take plain
        // text only, so no mention markup.
        assert!(Source::Instagram.capabilities().replies);
        assert!(!Source::Instagram.capabilities().mentions);
        assert!(!Source::Facebook.capabilities().mentions);
        assert!(!Source::Local.capabilities().private_reply);
        let snapchat = Source::Snapchat.capabilities();
        assert!(snapchat.text && snapchat.media && snapchat.replies);
        assert!(!snapchat.read_receipts && !snapchat.typing && !snapchat.presence);
        assert!(!snapchat.reactions && !snapchat.edits && !snapchat.deletes);
        assert!(!snapchat.native_polls && !snapchat.local_polls && !snapchat.stickers);
        assert!(!snapchat.attachments && !snapchat.private_reply);
        assert_eq!(Source::Snapchat.label(), "Snapchat");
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
            counts_partial: false,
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
            voters: Vec::new(),
            totals: Vec::new(),
        };
        poll.recompute_totals();
        assert_eq!(poll.totals[0].count, 2);
        assert_eq!(poll.totals[1].count, 1);
        assert!(!poll.is_expired(now()));
    }

    #[test]
    fn native_poll_totals_are_never_recomputed_from_local_votes() {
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
            anonymous: true,
            expires_at: None,
            closed: false,
            native: true,
            counts_partial: false,
            // Only this instance's own ballot; the other 7 votes happened on
            // WhatsApp and never carry a voter id here.
            votes: vec![PollVote {
                option_id: "a".to_owned(),
                voter_id: "u1".to_owned(),
                voter_name: None,
                at: now(),
            }],
            voters: Vec::new(),
            totals: vec![
                PollTotal {
                    option_id: "a".to_owned(),
                    count: 5,
                },
                // Unknown option: dropped instead of leaking into the payload.
                PollTotal {
                    option_id: "gone".to_owned(),
                    count: 9,
                },
            ],
        };
        poll.recompute_totals();
        assert_eq!(poll.totals.len(), 2);
        assert_eq!(poll.totals[0].count, 5, "{:?}", poll.totals);
        assert_eq!(poll.totals[1].count, 0, "missing options get a zero row");

        // A native poll always keeps one row per option, even before any
        // bridge update arrived.
        poll.totals.clear();
        poll.recompute_totals();
        assert_eq!(
            poll.totals,
            vec![
                PollTotal {
                    option_id: "a".to_owned(),
                    count: 0
                },
                PollTotal {
                    option_id: "b".to_owned(),
                    count: 0
                },
            ]
        );
    }

    #[test]
    fn capability_reported_merge_preserves_missing_new_fields() {
        let base = Capabilities::instagram_user();
        let legacy = serde_json::json!({
            "text": true,
            "media": false,
            "native_polls": true,
            "local_polls": false,
        });
        let merged = base.merge_reported(&legacy).expect("merge");
        assert!(!merged.media, "reported field overrides base");
        assert!(merged.native_polls);
        assert!(!merged.media_captions, "missing key keeps stored value");
        assert!(!merged.native_poll_create);
        assert!(!merged.local_polls);

        let raw = serde_json::json!({
            "text": true,
            "media": false,
            "native_polls": true,
            "local_polls": false,
        });
        let filled = Capabilities::from_stored_with_defaults(raw, base).expect("defaults");
        assert!(!filled.media, "explicit stored value is preserved");
        assert!(filled.native_polls);
        assert!(!filled.media_captions);
        assert!(!filled.native_poll_create);
    }

    #[test]
    fn display_file_names_are_sanitized_basenames() {
        assert_eq!(
            sanitize_display_file_name("../../etc/passwd").as_deref(),
            Some("passwd")
        );
        assert_eq!(
            sanitize_display_file_name("C:\\fakepath\\Příloha.pdf").as_deref(),
            Some("Příloha.pdf")
        );
        assert_eq!(
            sanitize_display_file_name("bad\u{0000}\nname.txt").as_deref(),
            Some("badname.txt")
        );
        assert_eq!(sanitize_display_file_name("..").as_deref(), None);
        assert_eq!(sanitize_display_file_name("").as_deref(), None);
        assert!(is_placeholder_file_name("../../file"));
        assert_eq!(
            normalize_upload_file_name(Some("../secret/\u{0007}photo.jpg")).as_deref(),
            Some("photo.jpg")
        );
        assert_eq!(normalize_upload_file_name(Some("dir/file")), None);
        assert_eq!(
            media_file_name_for_ref(Some("../../legacy/café.png"), "image/png").as_deref(),
            Some("café.png")
        );
        assert_eq!(
            media_file_name_for_ref(Some("C:\\tmp\\holiday"), "image/jpeg").as_deref(),
            Some("holiday.jpg")
        );
    }
}
