//! Wire models shared by the HTTP client, cache, and UI.
//!
//! Field names mirror `packages/contracts/src/index.ts` exactly (snake_case)
//! so a payload can be deserialized without a translation layer.

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::sources::{
    account_status_label, build_credentials, build_credentials_for_mode, can_create_poll_in_chat,
    can_vote_native_poll, capabilities_for, default_credential_fields, default_sign_in_mode,
    default_sources, fields_for_mode, merge_sources, qr_credentials, shows_mode_selector,
    source_label, source_short, supports_browser_login, supports_interactive_login,
    supports_native_poll_voting, supports_qr_login, supports_user_mode, validate_display_name,
    AccountCreateRequest, AccountResponse, AccountUpdateRequest, AccountsResponse, BridgeAccount,
    Capabilities, Capability, CredentialField, SourceInfo, SourcesResponse, BROWSER_LOGIN_SOURCES,
    INTERACTIVE_LOGIN_SOURCES, QR_LOGIN_SOURCES, SIGN_IN_MODES,
};

/// Message kind used for polls. The poll payload is in `Message::poll`.
pub const KIND_POLL: &str = "poll";

/// Durations the server accepts for pinning a message, in seconds.
pub const PIN_DURATIONS: [(u32, &str); 3] = [
    (86_400, "24 hours"),
    (604_800, "7 days"),
    (2_592_000, "30 days"),
];

/// Default pin duration (7 days), matching the server.
pub const PIN_DEFAULT_DURATION_SECONDS: u32 = 604_800;

/// Wrap a pinned-banner index when stepping forward or backward.
#[must_use]
pub fn cycle_pin_index(current: usize, count: usize, delta: isize) -> usize {
    if count == 0 {
        return 0;
    }
    let count = count as isize;
    (((current as isize + delta) % count) + count) as usize % count as usize
}

/* ------------------------------------------------------------------------- */
/* Interactive sign-in                                                       */
/* ------------------------------------------------------------------------- */

/// `POST /accounts/{id}/login/start` and `/login/verify` answer with a step.
/// Discord answers `code_sent` when it wants the 6-digit 2FA code; Snapchat
/// answers `browser_required` with a browser login URL and cookie domains.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountLoginResult {
    pub state: String,
    #[serde(default)]
    pub detail: Option<String>,
    #[serde(default)]
    pub login_url: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub cookie_domains: Vec<String>,
}

/// Body for `/login/verify`: a code, a password, or Snapchat cookies.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountLoginVerifyRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cookies: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub storage_state: Option<Value>,
}

/// `POST /accounts/{id}/login/qr`: a ticket the platform's own app can scan.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginQrStart {
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub qr: Option<String>,
    #[serde(default)]
    pub expires_in: Option<i64>,
}

/// `GET /accounts/{id}/login/qr`: poll until the state leaves `pending`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LoginQrStatus {
    pub state: String,
    #[serde(default)]
    pub detail: Option<String>,
}

/// The visible step of a login/verify conversation.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginPhase {
    Start,
    Code,
    Password,
    Browser,
    Connected,
    Error,
}

impl LoginPhase {
    #[must_use]
    pub fn from_state(state: &str) -> Self {
        match state {
            "code_sent" => Self::Code,
            "code_invalid" => Self::Code,
            "password_required" => Self::Password,
            "browser_required" => Self::Browser,
            "connected" => Self::Connected,
            _ => Self::Error,
        }
    }

    /// True while the user can type a code or password.
    #[must_use]
    pub fn accepts_input(self) -> bool {
        matches!(self, Self::Code | Self::Password)
    }
}

/// The visible step of a QR sign-in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LoginQrPhase {
    Pending,
    Connected,
    Expired,
    Error,
}

impl LoginQrPhase {
    #[must_use]
    pub fn from_state(state: &str) -> Self {
        match state {
            "pending" => Self::Pending,
            "connected" => Self::Connected,
            "expired" => Self::Expired,
            _ => Self::Error,
        }
    }

    #[must_use]
    pub fn keeps_polling(self) -> bool {
        matches!(self, Self::Pending)
    }
}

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
}

impl Default for StorageMode {
    fn default() -> Self {
        Self::Encrypted
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct User {
    pub id: String,
    pub username: String,
    pub storage_mode: StorageMode,
    pub created_at: String,
}

/// Per-user preferences from `/api/v1/preferences`.
///
/// The object is flat and every known key is present in a `GET` response. It is
/// kept as a loose map so keys added by a newer server round-trip untouched
/// through a `PATCH` this client does not understand.
pub type UserPreferences = serde_json::Map<String, Value>;

/// Server defaults, also used before the first `GET` completes so the settings
/// view has honest values to render.
#[must_use]
pub fn default_preferences() -> UserPreferences {
    serde_json::json!({
        "privacy.read_receipts": true,
        "privacy.typing_indicators": true,
        "privacy.incognito": false,
        "archive.keep_deleted": true,
        "archive.keep_view_once": true,
        "archive.confirm_reveal": true,
        "media.auto_download": "wifi",
        "media.save_to_device": false,
        "messaging.send_voice_notes": true,
        "messaging.local_polls": true,
        "messaging.scheduler": true,
        "messaging.rules": true,
        "messaging.custom_emoji_palette": "",
        "notifications.mode": "all",
        "notifications.sound": true,
        "notifications.vibration": true,
        "system.auto_lock_minutes": 15,
        "system.auto_update": true,
        "system.update_channel": "beta",
    })
    .as_object()
    .cloned()
    .unwrap_or_default()
}

/// Preferences the server accepts and stores, but that this release does not
/// apply yet. Mirrors `PREFERENCE_PENDING` in `@ppipac/contracts`; the settings
/// view renders these as muted rows with a `0.5.0` marker instead of a working
/// control. See `docs/BEEPER-FEATURE-INVENTORY.md`.
pub const PENDING_PREFERENCES: &[&str] = &[
    "archive.keep_deleted",
    "archive.keep_view_once",
    "media.auto_download",
    "media.save_to_device",
    "notifications.vibration",
    "system.auto_update",
    "system.update_channel",
];

#[must_use]
pub fn preference_is_pending(key: &str) -> bool {
    PENDING_PREFERENCES.contains(&key)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VaultKdf {
    pub algo: String,
    /// Secret the KEK is derived from; older vaults omitted this (`pin`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kek_source: Option<String>,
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
}

impl Vault {
    #[must_use]
    pub fn is_encrypted(&self) -> bool {
        matches!(self, Self::Encrypted { .. })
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

/// Registration payload. Encrypted storage is mandatory; every new account
/// sends an explicit encrypted vault.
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

/// Answer to the register form's "is this name free?" pre-check.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UsernameCheck {
    pub available: bool,
    pub registration_open: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct UnlockRequest {
    pub dek_b64: String,
}

/* ------------------------------------------------------------------------- */
/* Backup policy / Google Drive / legacy server backups                      */
/* ------------------------------------------------------------------------- */

/// One legacy `messages.db.bak-*` snapshot still on the server.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerBackupFile {
    pub name: String,
    pub size_bytes: u64,
    pub modified_at: Option<String>,
}

/// `GET /api/v1/backup/server/status`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerBackupStatus {
    pub pending: bool,
    pub files: Vec<ServerBackupFile>,
    pub total_bytes: u64,
    pub drive_configured: bool,
    pub drive_connected: bool,
    pub can_move: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vault_locked: Option<bool>,
}

impl ServerBackupStatus {
    /// Clean "nothing pending" status for older servers without the route.
    #[must_use]
    pub fn empty() -> Self {
        Self::default()
    }

    /// Stable identity of the pending files so auto-move tries once per change.
    #[must_use]
    pub fn signature(&self) -> String {
        if !self.pending {
            return String::new();
        }
        let files: Vec<String> = self
            .files
            .iter()
            .map(|file| format!("{}:{}", file.name, file.size_bytes))
            .collect();
        if files.is_empty() {
            self.total_bytes.to_string()
        } else {
            files.join("|")
        }
    }
}

/// `POST /api/v1/backup/server/move`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerBackupMoveResult {
    pub moved_files: usize,
    pub bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub drive_backup_id: Option<String>,
}

/// `POST /api/v1/backup/server/delete`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerBackupDeleteResult {
    pub deleted_files: usize,
    pub bytes: u64,
}

/// `POST /api/v1/backup/drive/connect`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DriveConnectResponse {
    pub auth_url: String,
}

/// Subset of `GET /api/v1/backup/drive/status` rendered by the desktop
/// settings card. Fields are tolerant so a newer server can add keys.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct DriveBackupStatus {
    pub configured: bool,
    pub connected: bool,
    pub google_email: Option<String>,
    pub last_backup_at: Option<String>,
    pub last_attempt_at: Option<String>,
    pub last_error_code: Option<String>,
    pub backup_count: u32,
    pub last_backup_size: Option<i64>,
    pub auto_enabled: bool,
    pub include_media: bool,
    pub media_enabled: bool,
    pub retention_keep: i64,
    pub dirty: bool,
    pub prompt_dismissed: bool,
    pub disconnecting: bool,
    pub restoring: bool,
}

/* ------------------------------------------------------------------------- */
/* Chats and messages                                                        */
/* ------------------------------------------------------------------------- */

fn default_source() -> String {
    "local".to_owned()
}

/// Per-chat notification level: every message, mentions only, or nothing.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NotificationLevel {
    #[default]
    All,
    Mentions,
    None,
}

impl NotificationLevel {
    #[must_use]
    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "all" => Some(Self::All),
            "mentions" => Some(Self::Mentions),
            "none" => Some(Self::None),
            _ => None,
        }
    }

    #[must_use]
    pub fn as_str(self) -> &'static str {
        match self {
            Self::All => "all",
            Self::Mentions => "mentions",
            Self::None => "none",
        }
    }

    #[must_use]
    pub fn label(self) -> &'static str {
        match self {
            Self::All => "All messages",
            Self::Mentions => "Mentions only",
            Self::None => "No messages",
        }
    }

    #[must_use]
    pub fn short_label(self) -> &'static str {
        match self {
            Self::All => "All",
            Self::Mentions => "Mentions",
            Self::None => "Muted",
        }
    }
}

/// Result of propagating a chat's notification level to its source bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MuteResult {
    #[serde(default)]
    pub applied: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_mode: Option<NotificationLevel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl MuteResult {
    /// Turn a bridge propagation result into an honest, fixed sentence. Never
    /// shows provider text. `None` means nothing noteworthy to say.
    #[must_use]
    pub fn notice(&self, requested: NotificationLevel) -> Option<String> {
        let reason = self
            .reason
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty());
        if !self.applied {
            if reason == Some("unsupported_source") {
                return None;
            }
            return Some(match reason {
                Some("mentions_only_unsupported") => {
                    "Saved in ppipac only — this platform can't do mentions-only.".to_owned()
                }
                Some("duration_unsupported") => {
                    "Saved in ppipac only — this platform doesn't support that mute duration."
                        .to_owned()
                }
                Some("unsupported_bot_api") => {
                    "Saved in ppipac only — bot accounts can't change platform notifications."
                        .to_owned()
                }
                Some("unsupported_api") => {
                    "Saved in ppipac only — this platform doesn't allow changing notifications."
                        .to_owned()
                }
                Some("bridge_error") => {
                    "Saved in ppipac, but the platform didn't apply it. Try again when the connection is back."
                        .to_owned()
                }
                _ => "Saved in ppipac only — the platform didn't apply this notification level."
                    .to_owned(),
            });
        }
        if let Some(applied) = self.platform_mode {
            if applied != requested {
                return Some(format!(
                    "The platform applied a different setting: {}.",
                    applied.label().to_lowercase()
                ));
            }
        }
        None
    }
}

/// One active pinned message summarized on the chat DTO (newest first, max 3).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PinnedMessageSummary {
    pub id: String,
    #[serde(default)]
    pub sender_id: Option<String>,
    #[serde(default)]
    pub sender_name: Option<String>,
    #[serde(default)]
    pub snippet: Option<String>,
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub pinned_at: String,
    #[serde(default)]
    pub pinned_until: Option<String>,
    #[serde(default)]
    pub pinned_by: Option<String>,
}

impl PinnedMessageSummary {
    /// Whether this pin has not expired at `now`. A missing/invalid expiry is
    /// treated as inactive for consistency with the web client.
    #[must_use]
    pub fn is_active_at(&self, now: DateTime<Utc>) -> bool {
        match self.pinned_until.as_deref() {
            None => true,
            Some(value) => DateTime::parse_from_rfc3339(value)
                .map(|until| until.with_timezone(&Utc) > now)
                .unwrap_or(false),
        }
    }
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
    #[serde(default)]
    pub notification_level: NotificationLevel,
    #[serde(default)]
    pub muted_until: Option<String>,
    #[serde(default)]
    pub native_polls: Option<bool>,
    /// When set and in the future, the chat is snoozed and stays quiet.
    #[serde(default)]
    pub snoozed_until: Option<String>,
    /// Bridge-native peer id when the server exposes it (SMS phone).
    #[serde(default)]
    pub remote_id: Option<String>,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub account_id: Option<String>,
    #[serde(default)]
    pub last_message_preview: Option<String>,
    #[serde(default)]
    pub disappearing_seconds: Option<u64>,
    /// Active pinned messages in this chat, newest first (at most 3).
    #[serde(default)]
    pub pinned_messages: Vec<PinnedMessageSummary>,
}

impl Chat {
    /// Effective notification level, mirroring the server rules:
    /// `mentions` is authoritative and never narrowed by a network mute;
    /// `all` becomes `none` while `muted` is true or `muted_until` is in the
    /// future; a platform-derived `none` expires with `muted_until`.
    #[must_use]
    pub fn effective_level_at(&self, now: DateTime<Utc>) -> NotificationLevel {
        match self.notification_level {
            NotificationLevel::Mentions => NotificationLevel::Mentions,
            NotificationLevel::None => {
                let expired = !self.muted
                    && self
                        .muted_until
                        .as_deref()
                        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
                        .is_some_and(|until| until.with_timezone(&Utc) <= now);
                if expired {
                    NotificationLevel::All
                } else {
                    NotificationLevel::None
                }
            }
            NotificationLevel::All => {
                if self.muted || self.muted_until_hit(now) {
                    NotificationLevel::None
                } else {
                    NotificationLevel::All
                }
            }
        }
    }

    #[must_use]
    pub fn effective_level(&self) -> NotificationLevel {
        self.effective_level_at(Utc::now())
    }

    #[must_use]
    pub fn is_muted_now(&self) -> bool {
        self.effective_level() == NotificationLevel::None
    }

    #[must_use]
    pub fn is_snoozed_at(&self, now: DateTime<Utc>) -> bool {
        self.snoozed_until
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .is_some_and(|until| until.with_timezone(&Utc) > now)
    }

    fn muted_until_hit(&self, now: DateTime<Utc>) -> bool {
        self.muted_until
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .is_some_and(|until| until.with_timezone(&Utc) > now)
    }

    /// Active pinned messages in this chat, newest first, capped at three.
    #[must_use]
    pub fn active_pinned_messages(&self, now: DateTime<Utc>) -> Vec<&PinnedMessageSummary> {
        self.pinned_messages
            .iter()
            .filter(|pin| pin.is_active_at(now))
            .take(3)
            .collect()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatWithLastMessage {
    pub chat: Chat,
    #[serde(default)]
    pub last_message: Option<Message>,
}

/// `PATCH /chats/{id}`. Only the fields this client changes are sent, so a
/// mute change can never race another client's title or archive edit.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ChatUpdateRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub muted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notification_level: Option<NotificationLevel>,
}

/// Response of `PATCH /chats/{id}`: the flattened chat plus the honest bridge
/// propagation result (`None` when the request did not touch notifications).
/// `has_notification_level` records whether an old server actually returned
/// the `notification_level` field, so the UI can report when the level was
/// ignored instead of claiming success.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChatPatchResponse {
    #[serde(flatten)]
    pub chat: Chat,
    #[serde(default)]
    pub mute_result: Option<MuteResult>,
    #[serde(skip)]
    pub has_notification_level: bool,
}

impl<'de> Deserialize<'de> for ChatPatchResponse {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        #[derive(Deserialize)]
        struct Raw {
            #[serde(flatten)]
            chat: Chat,
            #[serde(default)]
            mute_result: Option<MuteResult>,
        }
        let value = Value::deserialize(deserializer)?;
        let has_notification_level = value
            .as_object()
            .is_some_and(|object| object.contains_key("notification_level"));
        let raw: Raw = serde_json::from_value(value).map_err(serde::de::Error::custom)?;
        Ok(Self {
            chat: raw.chat,
            mute_result: raw.mute_result,
            has_notification_level,
        })
    }
}

/// Local-only chat organisation. None of this is sent to the server; it lives
/// in the desktop cache so pinned/muted/labelled chats survive restarts.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatMeta {
    pub chat_id: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub muted: bool,
    #[serde(default)]
    pub labels: Vec<String>,
}

impl ChatMeta {
    #[must_use]
    pub fn new(chat_id: &str) -> Self {
        Self {
            chat_id: chat_id.to_owned(),
            pinned: false,
            archived: false,
            muted: false,
            labels: Vec::new(),
        }
    }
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
    /// True when an audio attachment is a push-to-talk voice note.
    #[serde(default)]
    pub voice_note: bool,
    /// Voice-note waveform peaks, normalised 0-100 (newer servers).
    #[serde(default)]
    pub waveform: Option<Vec<u32>>,
    /// Bridge-provided voice transcript, when available.
    #[serde(default)]
    pub transcription: Option<String>,
    #[serde(default)]
    pub transcription_status: Option<String>,
}

/// Server answer for `POST /messages/{id}/transcribe` and
/// `GET /messages/{id}/transcript`.
///
/// `status` is one of `none`, `pending`, `ready`, `failed` or `unavailable`.
/// `text` is present when ready, `error` carries a short failure detail when
/// failed, and `language` is an optional detected language hint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TranscriptResponse {
    pub message_id: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

impl TranscriptResponse {
    /// Trimmed transcript text, or `None` when the server sent no text.
    #[must_use]
    pub fn normalized_text(&self) -> Option<String> {
        self.text
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    }

    /// Normalised status, lower-cased and trimmed.
    #[must_use]
    pub fn normalized_status(&self) -> String {
        self.status.trim().to_ascii_lowercase()
    }

    /// Canonical state: `none`, `pending`, `ready`, `failed` or `unavailable`.
    /// Accepts common server synonyms and treats text without a status as
    /// ready (legacy payloads).
    #[must_use]
    pub fn status_kind(&self) -> &'static str {
        match self.normalized_status().as_str() {
            "pending" | "queued" | "processing" => "pending",
            "ready" | "completed" | "done" => "ready",
            "failed" | "error" => "failed",
            "unavailable" | "unsupported" => "unavailable",
            _ if self.normalized_text().is_some() => "ready",
            _ => "none",
        }
    }

    #[must_use]
    pub fn is_pending(&self) -> bool {
        self.status_kind() == "pending"
    }

    #[must_use]
    pub fn is_ready(&self) -> bool {
        self.status_kind() == "ready" && self.normalized_text().is_some()
    }

    #[must_use]
    pub fn is_failed(&self) -> bool {
        self.status_kind() == "failed"
    }

    #[must_use]
    pub fn is_unavailable(&self) -> bool {
        self.status_kind() == "unavailable"
    }

    #[must_use]
    pub fn is_none(&self) -> bool {
        self.status_kind() == "none"
    }

    /// Short server failure detail, when present.
    #[must_use]
    pub fn failure_detail(&self) -> Option<String> {
        self.error
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reaction {
    pub emoji: String,
    pub sender_id: String,
    pub timestamp: String,
}

/// One member of a group chat (or the peer of a 1:1).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatParticipant {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub admin: Option<String>,
}

impl ChatParticipant {
    /// Display name usable in a mention token, or `None` when the bridge gave
    /// this member no name (phone/id fallbacks are not rewriteable by the
    /// server's `apply_mentions`).
    #[must_use]
    pub fn mention_name(&self) -> Option<String> {
        let name = self
            .name
            .as_deref()
            .map(str::trim)
            .map(|value| value.trim_start_matches('@').trim())
            .filter(|value| !value.is_empty())?;
        Some(name.to_owned())
    }

    #[must_use]
    pub fn display_name(&self) -> String {
        self.name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
            .or_else(|| {
                self.phone_number
                    .as_deref()
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_owned)
            })
            .unwrap_or_else(|| self.id.clone())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatParticipantsResponse {
    #[serde(default)]
    pub participants: Vec<ChatParticipant>,
}

/// One resolved `@` mention stored with a message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MentionRef {
    pub token: String,
    #[serde(default)]
    pub name: String,
}

/// Metadata-only media reference on a reply preview; never carries bytes.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageReplyMedia {
    pub kind: String,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
}

/// Hydrated preview of the message a reply points at. `id` is `None` when
/// only a bridge snapshot exists. Deleted and view-once targets are redacted
/// server-side before they leave the API.
///
/// For a native private reply the source message lives in a different chat
/// (a group), so the server attaches the group/sender snapshot fields below.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageReplyPreview {
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub direction: Option<String>,
    #[serde(default)]
    pub sender_id: Option<String>,
    #[serde(default)]
    pub sender_name: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub media: Option<MessageReplyMedia>,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub created_at: Option<String>,
    /// True when this quote points at a message from another chat (private
    /// reply). Older servers omit the field.
    #[serde(default)]
    pub private_reply: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_chat_title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_sender_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_message_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_text_snapshot: Option<String>,
}

impl MessageReplyPreview {
    /// Whether this hydrated quote refers to a message in another chat.
    #[must_use]
    pub fn is_private_reply(&self) -> bool {
        self.private_reply
            || self.source_chat_id.is_some()
            || self.source_message_id.is_some()
            || self.source_sender_name.is_some()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Message {
    pub id: String,
    pub chat_id: String,
    /// Client-generated idempotency key echoed on the saved row and WebSocket
    /// event. Used to reconcile an optimistic bubble with the server echo.
    #[serde(default)]
    pub client_id: Option<String>,
    pub sender_id: String,
    pub direction: String,
    pub kind: String,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub mentions: Vec<MentionRef>,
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
    pub expires_at: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
    /// Hydrated preview of the replied-to message (or bridge snapshot fallback).
    #[serde(default)]
    pub reply: Option<MessageReplyPreview>,
    #[serde(default)]
    pub reactions: Vec<Reaction>,
    #[serde(default)]
    pub poll: Option<Poll>,
    #[serde(default)]
    pub thread_id: Option<String>,
    #[serde(default = "default_source")]
    pub source: String,
    #[serde(default)]
    pub account_id: Option<String>,
    /// Network id when the server exposes it; absent on pending/dispatched rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(default = "default_status")]
    pub status: String,
    /// Local saved flag managed by `/messages/{id}/star`. Older servers omit it.
    #[serde(default)]
    pub starred: bool,
    /// RFC 3339 time this message was pinned, or `None` when not pinned.
    #[serde(default)]
    pub pinned_at: Option<String>,
    /// RFC 3339 instant the pin expires; `None` when unpinned.
    #[serde(default)]
    pub pinned_until: Option<String>,
    /// Local user id or network actor id that pinned the message.
    #[serde(default)]
    pub pinned_by: Option<String>,
    #[serde(default)]
    pub raw_metadata: Option<Value>,
}

fn default_status() -> String {
    "sent".to_owned()
}

/// Internal metadata keys that retain the bridge-reported sender identity
/// without changing the cached wire struct layout (older rows and the FFI
/// crate construct `Message` literals directly).
pub const SENDER_NAME_META_KEY: &str = "desktop_sender_name";
pub const SENDER_AVATAR_META_KEY: &str = "desktop_sender_avatar";

/// Wire shape for deserialization: the server's `Message` carries
/// `sender_name` and `sender_avatar` at the top level, which the desktop model
/// preserves in `raw_metadata` because it round-trips through the cache.
#[derive(Deserialize)]
struct MessageWire {
    id: String,
    chat_id: String,
    #[serde(default)]
    client_id: Option<String>,
    sender_id: String,
    #[serde(default)]
    sender_name: Option<String>,
    #[serde(default)]
    sender_avatar: Option<String>,
    direction: String,
    kind: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    mentions: Vec<MentionRef>,
    #[serde(default)]
    media: Option<MediaRef>,
    timestamp: String,
    #[serde(default)]
    edited_at: Option<String>,
    #[serde(default)]
    deleted: bool,
    #[serde(default)]
    deleted_at: Option<String>,
    #[serde(default)]
    deleted_reason: Option<String>,
    #[serde(default)]
    view_once: bool,
    #[serde(default)]
    viewed_at: Option<String>,
    #[serde(default)]
    expires_at: Option<String>,
    #[serde(default)]
    reply_to: Option<String>,
    #[serde(default)]
    reply: Option<MessageReplyPreview>,
    #[serde(default)]
    reactions: Vec<Reaction>,
    #[serde(default)]
    poll: Option<Poll>,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default = "default_source")]
    source: String,
    #[serde(default)]
    account_id: Option<String>,
    #[serde(default)]
    remote_id: Option<String>,
    #[serde(default = "default_status")]
    status: String,
    #[serde(default)]
    starred: bool,
    #[serde(default)]
    pinned_at: Option<String>,
    #[serde(default)]
    pinned_until: Option<String>,
    #[serde(default)]
    pinned_by: Option<String>,
    #[serde(default)]
    raw_metadata: Option<Value>,
}

fn store_message_sender_meta(metadata: &mut Option<Value>, key: &str, value: Option<String>) {
    let Some(value) = value
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty())
    else {
        return;
    };
    let object = match metadata.take() {
        Some(Value::Object(object)) => Some(object),
        Some(Value::Null) | None => Some(serde_json::Map::new()),
        Some(other) => {
            *metadata = Some(other);
            return;
        }
    };
    if let Some(mut object) = object {
        object.insert(key.to_owned(), Value::String(value));
        *metadata = Some(Value::Object(object));
    }
}

impl From<MessageWire> for Message {
    fn from(wire: MessageWire) -> Self {
        let mut raw_metadata = wire.raw_metadata;
        store_message_sender_meta(&mut raw_metadata, SENDER_NAME_META_KEY, wire.sender_name);
        store_message_sender_meta(
            &mut raw_metadata,
            SENDER_AVATAR_META_KEY,
            wire.sender_avatar,
        );
        Self {
            id: wire.id,
            chat_id: wire.chat_id,
            client_id: wire.client_id,
            sender_id: wire.sender_id,
            direction: wire.direction,
            kind: wire.kind,
            text: wire.text,
            mentions: wire.mentions,
            media: wire.media,
            timestamp: wire.timestamp,
            edited_at: wire.edited_at,
            deleted: wire.deleted,
            deleted_at: wire.deleted_at,
            deleted_reason: wire.deleted_reason,
            view_once: wire.view_once,
            viewed_at: wire.viewed_at,
            expires_at: wire.expires_at,
            reply_to: wire.reply_to,
            reply: wire.reply,
            reactions: wire.reactions,
            poll: wire.poll,
            thread_id: wire.thread_id,
            source: wire.source,
            account_id: wire.account_id,
            remote_id: wire.remote_id,
            status: wire.status,
            starred: wire.starred,
            pinned_at: wire.pinned_at,
            pinned_until: wire.pinned_until,
            pinned_by: wire.pinned_by,
            raw_metadata,
        }
    }
}

impl<'de> Deserialize<'de> for Message {
    fn deserialize<D>(deserializer: D) -> std::result::Result<Self, D::Error>
    where
        D: serde::Deserializer<'de>,
    {
        MessageWire::deserialize(deserializer).map(Message::from)
    }
}

impl Message {
    /// Display name the bridge reported for this sender, when it did.
    #[must_use]
    pub fn sender_name(&self) -> Option<&str> {
        self.raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get(SENDER_NAME_META_KEY))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }

    /// Bridge-reported sender profile photo URL (Instagram, Messenger).
    #[must_use]
    pub fn sender_avatar(&self) -> Option<&str> {
        self.raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get(SENDER_AVATAR_META_KEY))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }

    #[must_use]
    pub fn is_outgoing(&self) -> bool {
        self.direction == "outgoing"
    }

    /// Whether the message carries an active pin at `now`.
    #[must_use]
    pub fn is_pinned_at(&self, now: DateTime<Utc>) -> bool {
        if self.pinned_at.is_none() {
            return false;
        }
        match self.pinned_until.as_deref() {
            None => true,
            Some(value) => DateTime::parse_from_rfc3339(value)
                .map(|until| until.with_timezone(&Utc) > now)
                .unwrap_or(false),
        }
    }

    /// Deleted and system messages cannot be pinned.
    #[must_use]
    pub fn can_pin(&self) -> bool {
        !self.deleted && self.kind != "system"
    }

    #[must_use]
    pub fn is_failed(&self) -> bool {
        self.status == "failed"
    }

    #[must_use]
    pub fn is_pending(&self) -> bool {
        self.status == "pending"
    }

    #[must_use]
    pub fn is_poll(&self) -> bool {
        self.kind == KIND_POLL || self.poll.is_some()
    }

    #[must_use]
    pub fn thread_root(&self) -> &str {
        self.thread_id.as_deref().unwrap_or(self.id.as_str())
    }

    /// Safe localized detail for a failed send. Reads only
    /// `raw_metadata.send_error.code` plus broad patterns on the short message;
    /// never returns provider text verbatim.
    #[must_use]
    pub fn safe_send_error_detail(&self) -> Option<String> {
        if !self.is_failed() {
            return None;
        }
        let code = self
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("send_error"))
            .and_then(|error| error.get("code"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_ascii_lowercase);
        let message = self
            .raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("send_error"))
            .and_then(|error| error.get("message"))
            .and_then(Value::as_str)
            .unwrap_or("");
        Some(classify_send_error(code.as_deref(), message).to_owned())
    }

    /// Split media+caption metadata, when this row is one half of a linked
    /// Instagram send.
    #[must_use]
    pub fn media_group(&self) -> Option<MediaGroupInfo> {
        let metadata = self.raw_metadata.as_ref()?;
        let group_id = metadata
            .get("media_group_id")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())?
            .to_owned();
        let role = match metadata.get("media_group_role").and_then(Value::as_str) {
            Some("media") => MediaGroupRole::Media,
            Some("caption") => MediaGroupRole::Caption,
            _ => return None,
        };
        let caption_of = metadata
            .get("caption_of")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned);
        Some(MediaGroupInfo {
            group_id,
            role,
            caption_of,
        })
    }

    #[must_use]
    pub fn is_linked_media(&self) -> bool {
        self.media.is_some()
            && self
                .media_group()
                .is_some_and(|info| info.role == MediaGroupRole::Media)
    }

    #[must_use]
    pub fn is_linked_caption(&self) -> bool {
        self.media_group()
            .is_some_and(|info| info.role == MediaGroupRole::Caption)
    }

    /// Pending mention/mention_all recorded on an optimistic row for retries.
    #[must_use]
    pub fn pending_mentions(&self) -> Vec<String> {
        self.raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("pending_mentions"))
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter_map(Value::as_str)
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default()
    }

    #[must_use]
    pub fn pending_mention_all(&self) -> bool {
        self.raw_metadata
            .as_ref()
            .and_then(|metadata| metadata.get("mention_all"))
            .and_then(Value::as_bool)
            .unwrap_or(false)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaGroupRole {
    Media,
    Caption,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MediaGroupInfo {
    pub group_id: String,
    pub role: MediaGroupRole,
    pub caption_of: Option<String>,
}

/// Find the visual media row a linked caption belongs to, preferring an
/// explicit `caption_of` match (id or client_id) and falling back to the first
/// media row sharing the group id.
#[must_use]
pub fn find_media_for_caption<'a>(
    caption: &Message,
    candidates: &'a [Message],
) -> Option<&'a Message> {
    let info = caption.media_group()?;
    if info.role != MediaGroupRole::Caption || caption.deleted {
        return None;
    }
    let mut matching = candidates.iter().filter(|candidate| {
        !candidate.deleted
            && candidate.media.is_some()
            && candidate.media_group().is_some_and(|candidate_info| {
                candidate_info.role == MediaGroupRole::Media
                    && candidate_info.group_id == info.group_id
            })
    });
    if let Some(caption_of) = info.caption_of.as_deref() {
        let matching: Vec<&Message> = matching.collect();
        if let Some(preferred) = matching.iter().copied().find(|candidate| {
            candidate.id == caption_of || candidate.client_id.as_deref() == Some(caption_of)
        }) {
            return Some(preferred);
        }
        return matching.into_iter().next();
    }
    matching.next()
}

/// Find the linked caption row belonging to a media row, preferring the
/// explicit `caption_of` metadata and falling back to the shared group id.
#[must_use]
pub fn find_caption_for_media<'a>(
    media: &Message,
    candidates: &'a [Message],
) -> Option<&'a Message> {
    let info = media.media_group()?;
    if info.role != MediaGroupRole::Media || media.deleted {
        return None;
    }
    let matching = candidates.iter().filter(|candidate| {
        !candidate.deleted
            && candidate.media_group().is_some_and(|candidate_info| {
                candidate_info.role == MediaGroupRole::Caption
                    && candidate_info.group_id == info.group_id
            })
    });
    matching
        .clone()
        .find(|candidate| {
            candidate
                .media_group()
                .and_then(|candidate_info| candidate_info.caption_of)
                .is_some_and(|caption_of| caption_of == media.id || candidate.id == caption_of)
        })
        .or_else(|| matching.into_iter().next())
}

/// Whether a media row and its caption row can be drawn as one bubble.
#[must_use]
pub fn can_pair_media_caption(media: &Message, caption: &Message) -> bool {
    if media.deleted || caption.deleted || media.media.is_none() {
        return false;
    }
    if caption
        .text
        .as_deref()
        .is_none_or(|text| text.trim().is_empty())
    {
        return false;
    }
    let Some(media_info) = media.media_group() else {
        return false;
    };
    let Some(caption_info) = caption.media_group() else {
        return false;
    };
    media_info.role == MediaGroupRole::Media
        && caption_info.role == MediaGroupRole::Caption
        && media_info.group_id == caption_info.group_id
}

fn classify_send_error(code: Option<&str>, raw_message: &str) -> &'static str {
    let code = code.unwrap_or("");
    let message = raw_message.to_ascii_lowercase();
    if code == "unconfirmed" {
        return "Delivery isn't confirmed yet. It will retry automatically.";
    }
    if matches!(
        code,
        "rate_limited" | "rate_limit" | "too_many_requests" | "throttled" | "http_429"
    ) {
        return "Too many attempts. Wait a moment and try again.";
    }
    if matches!(
        code,
        "bridge_unavailable" | "bridge_config" | "http_502" | "http_503" | "http_504"
    ) {
        return "The connection to this source is down.";
    }
    if matches!(
        code,
        "timeout" | "network_error" | "offline" | "econnrefused"
    ) {
        return "No connection. Try again when you're online.";
    }
    if matches!(
        code,
        "unauthorized"
            | "forbidden"
            | "not_connected"
            | "session_expired"
            | "auth_expired"
            | "http_401"
            | "http_403"
    ) {
        return "This account needs to reconnect.";
    }
    if code == "unsupported_capability" {
        return "This source doesn't support that.";
    }
    if matches!(
        code,
        "file_too_large" | "media_too_large" | "payload_too_large" | "http_413"
    ) || (message.contains("too large")
        || message.contains("exceeds")
        || message.contains("size limit")
        || message.contains("payload"))
    {
        return "The file is too large to send.";
    }
    if matches!(
        code,
        "media_upload_failed"
            | "upload_failed"
            | "media_fetch_failed"
            | "media_download_failed"
            | "download_failed"
    ) || (message.contains("upload")
        || message.contains("transfer")
        || message.contains("fetch media")
        || message.contains("download media")
        || message.contains("empty file"))
    {
        return "The attachment couldn't be uploaded.";
    }
    for needle in [
        "jpeg",
        "jpg",
        "png",
        "webp",
        "gif",
        "heic",
        "mp4",
        "quicktime",
        "webm",
        "mpeg",
        "photo upload",
        "video upload",
        "media type",
        "voice note",
        "sticker",
        "attachment",
        "image/",
        "video/",
        "audio/",
    ] {
        if message.contains(needle) {
            return "This source needs a JPEG photo or MP4 video.";
        }
    }
    if code.starts_with("http_5") {
        return "The connection to this source is down.";
    }
    "The message could not be sent."
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessagePage {
    pub messages: Vec<Message>,
    #[serde(default)]
    pub has_more: bool,
    #[serde(default)]
    pub next_cursor: Option<String>,
}

/// `GET /messages/starred` page. `has_more` is exact on the server and
/// `next_offset` is the offset for the next page.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedMessages {
    #[serde(default)]
    pub messages: Vec<Message>,
    #[serde(default)]
    pub has_more: bool,
    #[serde(default)]
    pub next_offset: Option<u32>,
}

/// `POST /messages/{id}/star`. Always send an explicit flag so a toggle never
/// races another client.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct StarRequest {
    pub starred: bool,
}

/// `POST /messages/{id}/pin`. Omit the duration to use the server default (7 days).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PinRequest {
    pub pinned: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_seconds: Option<u32>,
}

/// `GET /messages/{id}/context`: neighbouring messages around a jump target.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MessageContext {
    pub message: Message,
    #[serde(default)]
    pub before: Vec<Message>,
    #[serde(default)]
    pub after: Vec<Message>,
    #[serde(default)]
    pub has_more_before: bool,
    #[serde(default)]
    pub has_more_after: bool,
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct MessageCreate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    /// Source group message id for a native private reply sent into a direct
    /// chat. The server validates the group/peer pair and stores the real
    /// cross-chat quote; older servers ignore the unknown field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub private_reply_message_id: Option<String>,
    #[serde(default)]
    pub view_once: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<PollCreateRequest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mentions: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub mention_all: bool,
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Serialize)]
pub struct MessagePatch {
    pub text: String,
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
    #[serde(default)]
    pub voter_name: Option<String>,
    #[serde(default)]
    pub at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollTotal {
    pub option_id: String,
    #[serde(default)]
    pub count: u64,
}

/// One person's ballot on a native poll. `id` is a network id (for WhatsApp a
/// JID, not a ppipac user id) and `name` is only set when something resolved
/// one. Anonymous polls carry these too; the flag is a display choice.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PollVoter {
    pub id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub options: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Poll {
    pub id: String,
    pub question: String,
    #[serde(default)]
    pub options: Vec<PollOption>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub anonymous: bool,
    #[serde(default)]
    pub expires_at: Option<String>,
    #[serde(default)]
    pub closed: bool,
    #[serde(default)]
    pub native: bool,
    #[serde(default)]
    pub votes: Vec<PollVote>,
    /// Ballots the server saw, anonymous polls included. Empty when the
    /// server sent none (older server, or no ballot reached it).
    #[serde(default)]
    pub voters: Vec<PollVoter>,
    #[serde(default)]
    pub totals: Vec<PollTotal>,
    /// True when the server can only report the votes this device has seen
    /// (votes cast while the bridge was offline cannot be recovered), so the
    /// tally is a lower bound instead of the complete result.
    #[serde(default)]
    pub counts_partial: bool,
}

impl Poll {
    /// Per-option counts, preferring server totals and falling back to votes.
    #[must_use]
    pub fn counts(&self) -> Vec<(String, u64)> {
        self.options
            .iter()
            .map(|option| {
                let count = self
                    .totals
                    .iter()
                    .find(|total| total.option_id == option.id)
                    .map(|total| total.count)
                    .unwrap_or_else(|| {
                        self.votes
                            .iter()
                            .filter(|vote| vote.option_id == option.id)
                            .count() as u64
                    });
                (option.id.clone(), count)
            })
            .collect()
    }

    #[must_use]
    pub fn total_votes(&self) -> u64 {
        self.counts().iter().map(|(_, count)| count).sum()
    }

    #[must_use]
    pub fn voters_for(&self, option_id: &str) -> Vec<&PollVote> {
        self.votes
            .iter()
            .filter(|vote| vote.option_id == option_id)
            .collect()
    }

    /// Names behind one option, anonymous polls included: native `voters`
    /// entries whose options contain `option_id` first, then named `votes` as a
    /// fallback. Trimmed, non-empty and deduplicated by voter id when present
    /// (falling back to the name when ids are missing), so same-named voters
    /// with different ids stay separate.
    #[must_use]
    pub fn voter_names_for_option(&self, option_id: &str) -> Vec<String> {
        let mut names = Vec::new();
        let mut seen_ids = HashSet::new();
        let mut seen_names = HashSet::new();
        let mut push = |id: &str, raw_name: Option<&str>| {
            let Some(name) = raw_name.map(str::trim).filter(|name| !name.is_empty()) else {
                return;
            };
            let voter_id = id.trim();
            if voter_id.is_empty() {
                if seen_names.contains(name) {
                    return;
                }
            } else if !seen_ids.insert(voter_id.to_owned()) {
                return;
            }
            seen_names.insert(name.to_owned());
            names.push(name.to_owned());
        };
        for voter in &self.voters {
            if voter.options.iter().any(|id| id == option_id) {
                push(&voter.id, voter.name.as_deref());
            }
        }
        for vote in &self.votes {
            if vote.option_id == option_id {
                push(&vote.voter_id, vote.voter_name.as_deref());
            }
        }
        names
    }

    #[must_use]
    pub fn voted_option_ids(&self, voter_id: &str) -> Vec<String> {
        self.votes
            .iter()
            .filter(|vote| vote.voter_id == voter_id)
            .map(|vote| vote.option_id.clone())
            .collect()
    }

    #[must_use]
    pub fn has_voted(&self, voter_id: &str) -> bool {
        self.votes.iter().any(|vote| vote.voter_id == voter_id)
    }

    /// Whether the source owns a native poll state that can be closed or
    /// expired. WhatsApp's linked-device wire has no close or expiry at all,
    /// so a stale cached `closed` flag or `expires_at` from an older server is
    /// ignored and the poll stays open/votable. Every other provider's genuine
    /// closed/finalized/expiry state is respected.
    #[must_use]
    pub fn ignores_provider_state(&self, source: &str) -> bool {
        self.native && source == "whatsapp"
    }

    #[must_use]
    pub fn is_expired_at(&self, now: DateTime<Utc>) -> bool {
        self.expires_at
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .is_some_and(|expires| expires.with_timezone(&Utc) <= now)
    }

    #[must_use]
    pub fn is_expired_at_for(&self, source: &str, now: DateTime<Utc>) -> bool {
        !self.ignores_provider_state(source) && self.is_expired_at(now)
    }

    #[must_use]
    pub fn is_open_at(&self, now: DateTime<Utc>) -> bool {
        !self.closed && !self.is_expired_at(now)
    }

    #[must_use]
    pub fn is_closed_for(&self, source: &str) -> bool {
        !self.ignores_provider_state(source) && self.closed
    }

    #[must_use]
    pub fn is_open_at_for(&self, source: &str, now: DateTime<Utc>) -> bool {
        !self.is_closed_for(source) && !self.is_expired_at_for(source, now)
    }

    /// Whether the poll's own state accepts a vote. Whether this chat's
    /// connection can carry the vote is a capability question answered by the
    /// view, so native and local polls share this gate.
    #[must_use]
    pub fn can_vote_at(&self, now: DateTime<Utc>) -> bool {
        self.is_open_at(now)
    }

    /// Source-aware version of [`Self::can_vote_at`]: WhatsApp native polls
    /// always accept votes even when a stale cached row says closed/expired.
    #[must_use]
    pub fn can_vote_at_for(&self, source: &str, now: DateTime<Utc>) -> bool {
        self.is_open_at_for(source, now)
    }

    #[must_use]
    pub fn fraction_for(&self, option_id: &str) -> f32 {
        let total = self.total_votes();
        if total == 0 {
            return 0.0;
        }
        let count = self
            .counts()
            .into_iter()
            .find(|(id, _)| id == option_id)
            .map(|(_, count)| count)
            .unwrap_or(0);
        count as f32 / total as f32
    }

    #[must_use]
    pub fn state_label(&self, now: DateTime<Utc>) -> &'static str {
        if self.closed {
            "Closed"
        } else if self.is_expired_at(now) {
            "Expired"
        } else {
            "Open"
        }
    }

    #[must_use]
    pub fn state_label_for(&self, source: &str, now: DateTime<Utc>) -> &'static str {
        if self.is_closed_for(source) {
            "Closed"
        } else if self.is_expired_at_for(source, now) {
            "Expired"
        } else {
            "Open"
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct PollCreateRequest {
    pub question: String,
    pub options: Vec<String>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default)]
    pub anonymous: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PollVoteRequest {
    pub option_ids: Vec<String>,
}

/// `POST /messages/:id/vote` and `/poll/close` return either a message, a poll,
/// or a wrapper. Accept all three so a reasonable server is not rejected.
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum PollActionResult {
    Message(Message),
    Poll(Poll),
    Wrapped {
        #[serde(default)]
        message: Option<Message>,
        #[serde(default)]
        poll: Option<Poll>,
    },
}

impl PollActionResult {
    #[must_use]
    pub fn into_message(self) -> Option<Message> {
        match self {
            Self::Message(message) => Some(message),
            Self::Poll(_) => None,
            Self::Wrapped { message, .. } => message,
        }
    }

    #[must_use]
    pub fn into_poll(self) -> Option<Poll> {
        match self {
            Self::Poll(poll) => Some(poll),
            Self::Message(message) => message.poll,
            Self::Wrapped { message, poll } => poll.or_else(|| message.and_then(|m| m.poll)),
        }
    }
}

/// Realtime poll state. Servers may send a full message, a poll, or both.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PollUpdate {
    pub message_id: String,
    pub chat_id: Option<String>,
    pub poll: Option<Poll>,
    pub message: Option<Message>,
}

pub fn poll_question(value: &str) -> Result<String, String> {
    let question = value.trim();
    if question.is_empty() {
        return Err("A poll needs a question.".to_owned());
    }
    if question.chars().count() > 500 {
        return Err("Keep the question under 500 characters.".to_owned());
    }
    Ok(question.to_owned())
}

/// Normalise and validate poll options: 2–10 non-empty, unique entries.
pub fn poll_options(options: &[String]) -> Result<Vec<String>, String> {
    let mut normalized = Vec::new();
    for option in options {
        let text = option.trim();
        if text.is_empty() {
            continue;
        }
        if text.chars().count() > 200 {
            return Err("Keep each option under 200 characters.".to_owned());
        }
        if normalized
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(text))
        {
            return Err("Each option must be different.".to_owned());
        }
        normalized.push(text.to_owned());
    }
    if normalized.len() < 2 {
        return Err("Add at least two options.".to_owned());
    }
    if normalized.len() > 10 {
        return Err("A poll can have at most ten options.".to_owned());
    }
    Ok(normalized)
}

/// Parse the poll expiry form. An empty input means no expiry.
pub fn poll_expiry(input: &str, now: DateTime<Utc>) -> Result<Option<String>, String> {
    let value = input.trim();
    if value.is_empty() {
        return Ok(None);
    }
    let hours: f64 = value.parse().map_err(|_| {
        "Enter the number of hours until the poll closes, or leave it blank.".to_owned()
    })?;
    if !(0.01..=24.0 * 365.0).contains(&hours) {
        return Err("Choose an expiry between a few minutes and one year.".to_owned());
    }
    let minutes = (hours * 60.0).round() as i64;
    let expires = now + chrono::Duration::minutes(minutes);
    Ok(Some(
        expires.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    ))
}

#[derive(Debug, Clone, Serialize)]
pub struct ReactionCreate {
    pub emoji: String,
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
    #[serde(default, alias = "updatedAt")]
    pub updated_at: String,
    /// Monotonic server sequence when present; older servers omit it.
    #[serde(
        default,
        alias = "seq",
        alias = "revision",
        alias = "status_seq",
        alias = "statusSeq"
    )]
    pub sequence: Option<u64>,
    #[serde(default)]
    pub disappearing_seconds: Option<u64>,
    #[serde(default)]
    pub statuses: Vec<WhatsAppStatusItem>,
    #[serde(default)]
    pub channels: Vec<WhatsAppChannel>,
    #[serde(default)]
    pub calls: Vec<WhatsAppCall>,
}

/// A read-only WhatsApp status update. The beta contract has no status
/// publishing endpoint; the client lists what the bridge reports.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppStatusItem {
    pub id: String,
    #[serde(default)]
    pub contact: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub media_kind: Option<String>,
    #[serde(default)]
    pub timestamp: String,
    #[serde(default)]
    pub seen: bool,
}

/// A WhatsApp channel, read-only in beta.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppChannel {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub unread_count: u32,
}

/// Call history is log-only: the client never places or answers calls.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WhatsAppCall {
    pub id: String,
    #[serde(default)]
    pub contact: Option<String>,
    #[serde(default)]
    pub direction: String,
    #[serde(default)]
    pub missed: bool,
    #[serde(default)]
    pub duration_seconds: u64,
    #[serde(default)]
    pub timestamp: String,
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
            sequence: None,
            disappearing_seconds: None,
            statuses: Vec::new(),
            channels: Vec::new(),
            calls: Vec::new(),
        }
    }
}

/// What the client UI should show for a WhatsApp bridge state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WhatsAppUiState {
    Connected,
    Reconnecting,
    Pairing,
    Error,
    Disconnected,
}

/// Map the wire state. `reconnecting` and the transient `connecting` are a
/// subtle reconnect state, never an offline alarm.
#[must_use]
pub fn whatsapp_ui_state(state: &str) -> WhatsAppUiState {
    match state {
        "connected" => WhatsAppUiState::Connected,
        "reconnecting" | "connecting" => WhatsAppUiState::Reconnecting,
        "pairing" => WhatsAppUiState::Pairing,
        "error" => WhatsAppUiState::Error,
        _ => WhatsAppUiState::Disconnected,
    }
}

#[must_use]
pub fn whatsapp_status_label(state: &str) -> &'static str {
    match whatsapp_ui_state(state) {
        WhatsAppUiState::Connected => "Connected",
        WhatsAppUiState::Reconnecting => "Reconnecting…",
        WhatsAppUiState::Pairing => "Pairing",
        WhatsAppUiState::Error => "Error",
        WhatsAppUiState::Disconnected => "Disconnected",
    }
}

/// Still linked to WhatsApp even during a brief socket reconnect.
#[must_use]
pub fn whatsapp_is_linked(state: &str) -> bool {
    matches!(
        whatsapp_ui_state(state),
        WhatsAppUiState::Connected | WhatsAppUiState::Reconnecting
    )
}

/// Only a real outage or error is an alarm.
#[must_use]
pub fn whatsapp_is_down(state: &str) -> bool {
    matches!(
        whatsapp_ui_state(state),
        WhatsAppUiState::Error | WhatsAppUiState::Disconnected
    )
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
    pub accounts: Vec<BridgeAccount>,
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
    pub accounts: Vec<BridgeAccount>,
    #[serde(default)]
    pub whatsapp: Option<WhatsAppStatus>,
    #[serde(default)]
    pub cursor: Option<String>,
    #[serde(default)]
    pub has_more: bool,
    /// Chats that no longer exist (merged LID aliases, deleted accounts).
    /// Clients drop them locally after applying the upserts.
    #[serde(default)]
    pub deleted_chat_ids: Vec<String>,
}

/* ------------------------------------------------------------------------- */
/* Unified directory search and direct chat start                            */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectoryContact {
    pub source: String,
    #[serde(default)]
    pub account_id: Option<String>,
    #[serde(default)]
    pub remote_id: Option<String>,
    #[serde(default)]
    pub user_id: Option<String>,
    #[serde(default)]
    pub thread_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
    #[serde(default)]
    pub existing_chat: bool,
    #[serde(default)]
    pub action: String,
    #[serde(default)]
    pub chat_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectorySearchResponse {
    #[serde(default = "default_status_ok")]
    pub status: String,
    #[serde(default)]
    pub query: String,
    #[serde(default)]
    pub partial: bool,
    #[serde(default)]
    pub contacts: Vec<DirectoryContact>,
}

fn default_status_ok() -> String {
    "ok".to_owned()
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct DirectStartRequest {
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub account_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DirectStartResponse {
    #[serde(default = "default_status_ok")]
    pub status: String,
    pub chat: Chat,
    pub chat_id: String,
    #[serde(default)]
    pub created: bool,
    #[serde(default)]
    pub needs_send: Option<bool>,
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
    ChatDeleted {
        chat_id: String,
        canonical_chat_id: Option<String>,
    },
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
    AccountUpdated(BridgeAccount),
    AccountConnection {
        account_id: String,
        status: String,
        last_error: Option<String>,
        updated_at: Option<String>,
    },
    PollUpdated(PollUpdate),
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
            "chat.deleted" => {
                let data: ChatDeletedData = serde_json::from_value(data)?;
                Self::ChatDeleted {
                    chat_id: data.chat_id,
                    canonical_chat_id: data.canonical_chat_id,
                }
            }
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
            "qr" => {
                let data: WhatsAppQrData = serde_json::from_value(data)?;
                Self::WhatsAppQr {
                    qr: data.qr,
                    expires_at: data.expires_at,
                }
            }
            "whatsapp.status" => {
                Self::WhatsAppStatus(serde_json::from_value::<WhatsAppStatus>(data)?)
            }
            "account.updated" => {
                let data: AccountEventData = serde_json::from_value(data)?;
                let account = data
                    .into_account()
                    .ok_or_else(|| serde_error("account.updated is missing an account"))?;
                Self::AccountUpdated(account)
            }
            "connection" => {
                let data: ConnectionData = serde_json::from_value(data)?;
                Self::AccountConnection {
                    account_id: data.account_id,
                    status: data
                        .status
                        .or(data.state)
                        .unwrap_or_else(|| "disconnected".to_owned()),
                    last_error: data.last_error,
                    updated_at: data.updated_at,
                }
            }
            "poll.updated" => {
                let data: PollUpdatedData = serde_json::from_value(data)?;
                let message_id = data
                    .message_id
                    .clone()
                    .or_else(|| data.message.as_ref().map(|message| message.id.clone()))
                    .unwrap_or_default();
                let chat_id = data
                    .chat_id
                    .clone()
                    .or_else(|| data.message.as_ref().map(|message| message.chat_id.clone()));
                let poll = data.poll.clone().or_else(|| {
                    data.message
                        .as_ref()
                        .and_then(|message| message.poll.clone())
                });
                Self::PollUpdated(PollUpdate {
                    message_id,
                    chat_id,
                    poll,
                    message: data.message,
                })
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
            Self::ChatDeleted { .. } => "chat.deleted",
            Self::Receipt { .. } => "receipt",
            Self::Presence { .. } => "presence",
            Self::Typing { .. } => "typing",
            Self::WhatsAppQr { .. } => "whatsapp.qr",
            Self::WhatsAppStatus(_) => "whatsapp.status",
            Self::AccountUpdated(_) => "account.updated",
            Self::AccountConnection { .. } => "connection",
            Self::PollUpdated(_) => "poll.updated",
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
struct ChatDeletedData {
    chat_id: String,
    #[serde(default)]
    canonical_chat_id: Option<String>,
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
    #[serde(default)]
    expires_at: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum AccountEventData {
    Account(BridgeAccount),
    Wrapped { account: BridgeAccount },
}

impl AccountEventData {
    fn into_account(self) -> Option<BridgeAccount> {
        match self {
            Self::Account(account) | Self::Wrapped { account } => Some(account),
        }
    }
}

#[derive(Debug, Deserialize)]
struct ConnectionData {
    #[serde(default)]
    account_id: String,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    state: Option<String>,
    #[serde(default)]
    last_error: Option<String>,
    #[serde(default, alias = "updatedAt")]
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PollUpdatedData {
    #[serde(default)]
    message_id: Option<String>,
    #[serde(default)]
    chat_id: Option<String>,
    #[serde(default)]
    poll: Option<Poll>,
    #[serde(default)]
    message: Option<Message>,
}

#[derive(Debug, Deserialize)]
struct ErrorData {
    code: String,
    message: String,
    #[serde(default)]
    request_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reply_preview_deserializes_and_defaults_when_absent() {
        let with_reply: Message = serde_json::from_value(serde_json::json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "alice",
            "direction": "incoming",
            "kind": "text",
            "text": "Answer",
            "timestamp": "2026-12-03T12:00:00Z",
            "reply_to": "m0",
            "reply": {
                "id": null,
                "direction": null,
                "sender_id": "remote-1",
                "sender_name": "Alice",
                "kind": "image",
                "text": null,
                "media": {
                    "kind": "image",
                    "mime_type": "image/jpeg",
                    "width": 800,
                    "height": 600
                },
                "deleted": false,
                "created_at": null
            }
        }))
        .expect("message with reply preview");
        let reply = with_reply.reply.expect("reply preview");
        assert_eq!(reply.id, None);
        assert_eq!(reply.sender_name.as_deref(), Some("Alice"));
        assert!(!reply.deleted);
        assert!(!reply.private_reply);
        assert!(reply.source_chat_id.is_none());
        assert!(!reply.is_private_reply());
        let media = reply.media.expect("media preview");
        assert_eq!(media.kind, "image");
        assert_eq!(media.width, Some(800));
        assert_eq!(media.height, Some(600));

        let legacy: Message = serde_json::from_value(serde_json::json!({
            "id": "m2",
            "chat_id": "c1",
            "sender_id": "alice",
            "direction": "outgoing",
            "kind": "text",
            "timestamp": "2026-12-03T12:01:00Z"
        }))
        .expect("legacy message");
        assert!(legacy.reply.is_none());
    }

    #[test]
    fn reply_preview_parses_private_reply_source_snapshot() {
        let message: Message = serde_json::from_value(serde_json::json!({
            "id": "dm-msg-1",
            "chat_id": "dm-1",
            "sender_id": "me",
            "direction": "outgoing",
            "kind": "text",
            "text": "answer",
            "timestamp": "2026-12-03T12:00:00Z",
            "reply_to": "dm-msg-0",
            "reply": {
                "id": "gm-1",
                "direction": "incoming",
                "sender_id": "alice@s.whatsapp.net",
                "sender_name": "Alice",
                "kind": "text",
                "text": "group secret",
                "deleted": false,
                "private_reply": true,
                "source_chat_id": "group-1",
                "source_chat_title": "Studio",
                "source_sender_name": "Alice",
                "source_sender_id": "alice@s.whatsapp.net",
                "source_message_id": "gm-1",
                "source_remote_id": "wa-gm-1",
                "source_kind": "text",
                "source_text_snapshot": "group secret"
            }
        }))
        .expect("private reply message");
        let reply = message.reply.expect("reply preview");
        assert!(reply.is_private_reply());
        assert_eq!(reply.source_chat_id.as_deref(), Some("group-1"));
        assert_eq!(reply.source_chat_title.as_deref(), Some("Studio"));
        assert_eq!(reply.source_sender_name.as_deref(), Some("Alice"));
        assert_eq!(
            reply.source_sender_id.as_deref(),
            Some("alice@s.whatsapp.net")
        );
        assert_eq!(reply.source_message_id.as_deref(), Some("gm-1"));
        assert_eq!(reply.source_remote_id.as_deref(), Some("wa-gm-1"));
        assert_eq!(reply.source_kind.as_deref(), Some("text"));
        assert_eq!(reply.source_text_snapshot.as_deref(), Some("group secret"));
    }

    #[test]
    fn auto_lock_is_enforced_and_no_longer_pending() {
        assert!(!preference_is_pending("system.auto_lock_minutes"));
        assert!(preference_is_pending("system.auto_update"));
        for key in PENDING_PREFERENCES {
            assert!(default_preferences().contains_key(*key), "{key}");
        }
    }

    #[test]
    fn notification_sound_is_applied_by_the_desktop_client() {
        assert!(!preference_is_pending("notifications.sound"));
        assert_eq!(
            default_preferences()
                .get("notifications.sound")
                .and_then(serde_json::Value::as_bool),
            Some(true)
        );
    }

    #[test]
    fn chat_update_only_sends_the_fields_it_sets() {
        let mute = ChatUpdateRequest {
            muted: Some(true),
            notification_level: None,
        };
        assert_eq!(
            serde_json::to_value(mute).expect("json"),
            serde_json::json!({ "muted": true })
        );
        let level = ChatUpdateRequest {
            muted: None,
            notification_level: Some(NotificationLevel::Mentions),
        };
        assert_eq!(
            serde_json::to_value(level).expect("json"),
            serde_json::json!({ "notification_level": "mentions" })
        );
        assert_eq!(
            serde_json::to_value(ChatUpdateRequest::default()).expect("json"),
            serde_json::json!({})
        );
    }

    #[test]
    fn unsupported_capability_code_wins_over_message_heuristics() {
        let mut message = Message {
            id: "m1".to_owned(),
            chat_id: "c1".to_owned(),
            client_id: None,
            sender_id: "you".to_owned(),
            direction: "outgoing".to_owned(),
            kind: "image".to_owned(),
            text: None,
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-03T12:00:00Z".to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reply: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "telegram".to_owned(),
            account_id: None,
            remote_id: None,
            status: "failed".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: Some(serde_json::json!({
                "send_error": {
                    "code": "unsupported_capability",
                    "message": "image upload not supported"
                }
            })),
        };
        assert_eq!(
            message.safe_send_error_detail().as_deref(),
            Some("This source doesn't support that.")
        );
        message.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "unsupported_capability", "message": "photo upload failed" }
        }));
        assert_eq!(
            message.safe_send_error_detail().as_deref(),
            Some("This source doesn't support that.")
        );
    }

    #[test]
    fn notification_levels_follow_server_effective_rules() {
        let now = DateTime::parse_from_rfc3339("2026-12-03T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        let mut chat = Chat {
            id: "c1".to_owned(),
            title: "Alice".to_owned(),
            kind: "direct".to_owned(),
            avatar_url: None,
            last_message_at: None,
            unread_count: 0,
            archived: false,
            muted: false,
            notification_level: NotificationLevel::All,
            muted_until: Some("2026-12-03T13:00:00Z".to_owned()),
            native_polls: None,
            snoozed_until: None,
            remote_id: None,
            source: "whatsapp".to_owned(),
            account_id: None,
            last_message_preview: None,
            disappearing_seconds: None,
            pinned_messages: Vec::new(),
        };
        assert_eq!(chat.effective_level_at(now), NotificationLevel::None);
        chat.muted_until = Some("2026-12-03T11:00:00Z".to_owned());
        assert_eq!(chat.effective_level_at(now), NotificationLevel::All);
        chat.notification_level = NotificationLevel::Mentions;
        assert_eq!(chat.effective_level_at(now), NotificationLevel::Mentions);
        assert!(!chat.is_muted_now());
        chat.notification_level = NotificationLevel::None;
        chat.muted = false;
        chat.muted_until = Some("2026-12-03T11:00:00Z".to_owned());
        assert_eq!(chat.effective_level_at(now), NotificationLevel::All);
        chat.snoozed_until = Some("2026-12-03T13:00:00Z".to_owned());
        assert!(chat.is_snoozed_at(now));
        chat.snoozed_until = Some("2026-12-03T11:00:00Z".to_owned());
        assert!(!chat.is_snoozed_at(now));
        let parsed: Chat = serde_json::from_value(serde_json::json!({
            "id": "c1", "title": "Alice", "kind": "group", "source": "whatsapp",
            "snoozed_until": "2026-12-03T13:00:00Z"
        }))
        .expect("snoozed chat");
        assert!(parsed.is_snoozed_at(now));
    }

    #[test]
    fn patch_response_deserializes_flattened_chat_and_mute_result() {
        let response: ChatPatchResponse = serde_json::from_value(serde_json::json!({
            "id": "c1",
            "title": "Alice",
            "kind": "direct",
            "source": "whatsapp",
            "muted": false,
            "notification_level": "mentions",
            "mute_result": { "applied": false, "reason": "mentions_only_unsupported" }
        }))
        .expect("patch");
        assert!(response.has_notification_level);
        let old: ChatPatchResponse = serde_json::from_value(serde_json::json!({
            "id": "c1",
            "title": "Alice",
            "kind": "direct",
            "source": "whatsapp",
            "muted": true
        }))
        .expect("old patch");
        assert!(!old.has_notification_level);
        assert_eq!(old.chat.effective_level(), NotificationLevel::None);
        assert_eq!(
            response.chat.notification_level,
            NotificationLevel::Mentions
        );
        let result = response.mute_result.expect("mute result");
        assert!(!result.applied);
        assert_eq!(
            result.notice(NotificationLevel::Mentions).as_deref(),
            Some("Saved in ppipac only — this platform can't do mentions-only.")
        );
        assert!(MuteResult {
            applied: true,
            platform_mode: Some(NotificationLevel::All),
            reason: None,
        }
        .notice(NotificationLevel::None)
        .is_some());
        assert!(MuteResult {
            applied: false,
            platform_mode: None,
            reason: Some("unsupported_source".to_owned()),
        }
        .notice(NotificationLevel::None)
        .is_none());
    }

    #[test]
    fn send_error_metadata_maps_to_fixed_safe_sentences() {
        let mut message = Message {
            id: "m1".to_owned(),
            chat_id: "c1".to_owned(),
            client_id: None,
            sender_id: "you".to_owned(),
            direction: "outgoing".to_owned(),
            kind: "image".to_owned(),
            text: None,
            mentions: Vec::new(),
            media: None,
            timestamp: "2026-12-03T12:00:00Z".to_owned(),
            edited_at: None,
            deleted: false,
            deleted_at: None,
            deleted_reason: None,
            view_once: false,
            viewed_at: None,
            expires_at: None,
            reply_to: None,
            reply: None,
            reactions: Vec::new(),
            poll: None,
            thread_id: None,
            source: "instagram".to_owned(),
            account_id: None,
            remote_id: None,
            status: "failed".to_owned(),
            starred: false,
            pinned_at: None,
            pinned_until: None,
            pinned_by: None,
            raw_metadata: Some(serde_json::json!({
                "send_error": {
                    "code": "media_upload_failed",
                    "message": "provider secret token leak",
                    "at": "2026-12-03T12:00:00Z"
                }
            })),
        };
        let detail = message.safe_send_error_detail().expect("detail");
        assert_eq!(detail, "The attachment couldn't be uploaded.");
        assert!(!detail.contains("secret"));
        message.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "whatever", "message": "image/png unsupported" }
        }));
        assert_eq!(
            message.safe_send_error_detail().as_deref(),
            Some("This source needs a JPEG photo or MP4 video.")
        );
        message.raw_metadata = Some(serde_json::json!({
            "send_error": { "code": "unconfirmed", "message": "no response" }
        }));
        let detail = message
            .safe_send_error_detail()
            .expect("unconfirmed detail");
        assert_eq!(
            detail,
            "Delivery isn't confirmed yet. It will retry automatically."
        );
        assert!(!detail.contains("Unconfirmed"));
        message.status = "sent".to_owned();
        assert!(message.safe_send_error_detail().is_none());
    }

    #[test]
    fn media_group_metadata_pairs_media_and_caption() {
        let media: Message = serde_json::from_value(serde_json::json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "you",
            "direction": "outgoing",
            "kind": "image",
            "timestamp": "2026-12-03T12:00:00Z",
            "media": {"id": "md1", "kind": "image", "mime_type": "image/jpeg"},
            "raw_metadata": {
                "media_group_id": "g1",
                "media_group_role": "media"
            }
        }))
        .expect("media");
        let caption: Message = serde_json::from_value(serde_json::json!({
            "id": "m2",
            "chat_id": "c1",
            "sender_id": "you",
            "direction": "outgoing",
            "kind": "text",
            "text": "caption",
            "timestamp": "2026-12-03T12:00:01Z",
            "raw_metadata": {
                "media_group_id": "g1",
                "media_group_role": "caption",
                "caption_of": "m1"
            }
        }))
        .expect("caption");
        assert!(media.is_linked_media());
        assert!(caption.is_linked_caption());
        let candidates = vec![media.clone(), caption.clone()];
        assert_eq!(
            find_media_for_caption(&caption, &candidates).map(|m| m.id.as_str()),
            Some("m1")
        );
        assert!(can_pair_media_caption(&media, &caption));
    }

    #[test]
    fn chat_deleted_event_is_parsed() {
        let event = WsEvent::from_json_str(
            r#"{"type":"chat.deleted","data":{"chat_id":"alias","canonical_chat_id":"canon"}}"#,
        )
        .expect("event");
        assert_eq!(event.kind(), "chat.deleted");
        assert_eq!(
            event,
            WsEvent::ChatDeleted {
                chat_id: "alias".to_owned(),
                canonical_chat_id: Some("canon".to_owned())
            }
        );
    }

    fn poll(native: bool, closed: bool) -> Poll {
        Poll {
            id: "p1".to_owned(),
            question: "Lunch?".to_owned(),
            options: vec![
                PollOption {
                    id: "o1".to_owned(),
                    text: "Yes".to_owned(),
                },
                PollOption {
                    id: "o2".to_owned(),
                    text: "No".to_owned(),
                },
            ],
            multiple: false,
            anonymous: false,
            expires_at: None,
            closed,
            native,
            votes: vec![
                PollVote {
                    option_id: "o1".to_owned(),
                    voter_id: "u1".to_owned(),
                    voter_name: Some("Alice".to_owned()),
                    at: "2026-12-02T18:00:00Z".to_owned(),
                },
                PollVote {
                    option_id: "o2".to_owned(),
                    voter_id: "u2".to_owned(),
                    voter_name: None,
                    at: "2026-12-02T18:01:00Z".to_owned(),
                },
            ],
            voters: Vec::new(),
            totals: Vec::new(),
            counts_partial: false,
        }
    }

    #[test]
    fn poll_voter_names_include_voters_and_votes_for_anonymous_polls() {
        let mut poll = poll(true, false);
        poll.anonymous = true;
        poll.options = vec![
            PollOption {
                id: "o1".to_owned(),
                text: "Yes".to_owned(),
            },
            PollOption {
                id: "o2".to_owned(),
                text: "No".to_owned(),
            },
        ];
        poll.voters = vec![
            PollVoter {
                id: "1@s.whatsapp.net".to_owned(),
                name: Some("  Ada  ".to_owned()),
                options: vec!["o1".to_owned()],
            },
            PollVoter {
                id: "2@s.whatsapp.net".to_owned(),
                name: Some("Grace".to_owned()),
                options: vec!["o1".to_owned(), "o2".to_owned()],
            },
            PollVoter {
                id: "3@s.whatsapp.net".to_owned(),
                name: Some("   ".to_owned()),
                options: vec!["o1".to_owned()],
            },
            // Same id as the first voter: a duplicate must not repeat.
            PollVoter {
                id: "1@s.whatsapp.net".to_owned(),
                name: Some("Ada duplicate".to_owned()),
                options: vec!["o1".to_owned()],
            },
        ];
        poll.votes = vec![
            PollVote {
                option_id: "o1".to_owned(),
                voter_id: "1@s.whatsapp.net".to_owned(),
                voter_name: Some("Ada from vote".to_owned()),
                at: "2026-12-02T18:00:00Z".to_owned(),
            },
            PollVote {
                option_id: "o1".to_owned(),
                voter_id: "u1".to_owned(),
                voter_name: Some(" Alice ".to_owned()),
                at: "2026-12-02T18:01:00Z".to_owned(),
            },
            PollVote {
                option_id: "o1".to_owned(),
                voter_id: "u2".to_owned(),
                voter_name: None,
                at: "2026-12-02T18:02:00Z".to_owned(),
            },
            // Missing id falls back to name deduplication.
            PollVote {
                option_id: "o1".to_owned(),
                voter_id: String::new(),
                voter_name: Some("Alice".to_owned()),
                at: "2026-12-02T18:03:00Z".to_owned(),
            },
        ];

        assert_eq!(
            poll.voter_names_for_option("o1"),
            vec!["Ada".to_owned(), "Grace".to_owned(), "Alice".to_owned()]
        );
        assert_eq!(poll.voter_names_for_option("o2"), vec!["Grace".to_owned()]);
    }

    #[test]
    fn poll_votes_fall_back_to_votes() {
        let poll = poll(false, false);
        assert_eq!(poll.total_votes(), 2);
        assert_eq!(
            poll.counts(),
            vec![("o1".to_owned(), 1), ("o2".to_owned(), 1)]
        );
        assert_eq!(poll.voted_option_ids("u1"), vec!["o1"]);
        assert!(poll.has_voted("u2"));
        assert!((poll.fraction_for("o1") - 0.5).abs() < f32::EPSILON);
    }

    #[test]
    fn poll_vote_gate_follows_state_not_source() {
        let now = DateTime::parse_from_rfc3339("2026-12-03T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        assert!(poll(false, false).can_vote_at(now));
        // The bridge carries native votes through the same endpoint now.
        assert!(poll(true, false).can_vote_at(now));
        assert!(!poll(false, true).can_vote_at(now));
        assert!(!poll(true, true).can_vote_at(now));

        let mut expired = poll(true, false);
        expired.expires_at = Some("2026-12-03T11:59:00Z".to_owned());
        assert!(expired.is_expired_at(now));
        assert!(!expired.is_open_at(now));
        assert!(!expired.can_vote_at(now));
        assert_eq!(expired.state_label(now), "Expired");
        assert_eq!(poll(true, false).state_label(now), "Open");
        assert_eq!(poll(true, true).state_label(now), "Closed");
    }

    #[test]
    fn poll_source_aware_state_ignores_whatsapp_native_stale_closed_and_expiry() {
        let now = DateTime::parse_from_rfc3339("2026-12-03T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        let mut stale = poll(true, true);
        stale.expires_at = Some("2026-12-03T11:59:00Z".to_owned());
        assert!(stale.ignores_provider_state("whatsapp"));
        assert!(!stale.is_closed_for("whatsapp"));
        assert!(!stale.is_expired_at_for("whatsapp", now));
        assert!(stale.is_open_at_for("whatsapp", now));
        assert!(stale.can_vote_at_for("whatsapp", now));
        assert_eq!(stale.state_label_for("whatsapp", now), "Open");

        // Genuine provider closed/expiry states remain read-only elsewhere.
        for source in ["instagram", "telegram", "discord", "matrix"] {
            assert!(!stale.ignores_provider_state(source), "{source}");
            assert!(stale.is_closed_for(source), "{source}");
            assert!(!stale.is_open_at_for(source, now), "{source}");
            assert!(!stale.can_vote_at_for(source, now), "{source}");
            assert_eq!(stale.state_label_for(source, now), "Closed", "{source}");
        }
        let mut ig_expired = poll(true, false);
        ig_expired.expires_at = Some("2026-12-03T11:59:00Z".to_owned());
        assert!(ig_expired.is_expired_at_for("instagram", now));
        assert!(!ig_expired.is_open_at_for("instagram", now));
        assert_eq!(ig_expired.state_label_for("instagram", now), "Expired");

        // WhatsApp's own local ppipac polls still honor close/expiry.
        let mut local = poll(false, true);
        local.expires_at = Some("2026-12-03T11:59:00Z".to_owned());
        assert!(!local.ignores_provider_state("whatsapp"));
        assert!(local.is_closed_for("whatsapp"));
        assert!(!local.is_open_at_for("whatsapp", now));
        assert_eq!(local.state_label_for("whatsapp", now), "Closed");
    }

    #[test]
    fn counts_partial_defaults_to_a_complete_tally() {
        let complete: Poll = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "question": "Lunch?",
            "options": [{"id": "o1", "text": "Yes"}],
            "totals": [{"option_id": "o1", "count": 3}]
        }))
        .expect("poll");
        assert!(!complete.counts_partial);
        assert_eq!(complete.total_votes(), 3);

        let partial: Poll = serde_json::from_value(serde_json::json!({
            "id": "p1",
            "question": "Lunch?",
            "options": [{"id": "o1", "text": "Yes"}],
            "totals": [{"option_id": "o1", "count": 3}],
            "counts_partial": true
        }))
        .expect("poll");
        assert!(partial.counts_partial);
    }

    #[test]
    fn poll_options_are_trimmed_unique_and_bounded() {
        let options =
            poll_options(&["  Yes  ".to_owned(), "No".to_owned(), String::new()]).expect("options");
        assert_eq!(options, vec!["Yes", "No"]);
        assert!(poll_options(&["One".to_owned()]).is_err());
        assert!(poll_options(&["Yes".to_owned(), " yes ".to_owned()]).is_err());
        let too_many = (0..11).map(|i| format!("Option {i}")).collect::<Vec<_>>();
        assert!(poll_options(&too_many).is_err());
        // Server/mobile bounds: question 1-500, option 1-200 characters.
        let long_question = "q".repeat(500);
        assert!(poll_question(&long_question).is_ok());
        assert!(poll_question(&"q".repeat(501)).is_err());
        let long_option = "o".repeat(200);
        assert!(poll_options(&[long_option.clone(), "No".to_owned()]).is_ok());
        assert!(poll_options(&["o".repeat(201), "No".to_owned()]).is_err());
        assert!(poll_question("   ").is_err());
        assert_eq!(
            poll_question("  Best lunch? ").as_deref(),
            Ok("Best lunch?")
        );
    }

    #[test]
    fn poll_expiry_is_optional_and_relative() {
        let now = DateTime::parse_from_rfc3339("2026-12-03T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        assert_eq!(poll_expiry("", now).expect("blank"), None);
        let expiry = poll_expiry("2", now).expect("hours").expect("some");
        assert_eq!(expiry, "2026-12-03T14:00:00Z");
        assert!(poll_expiry("nope", now).is_err());
        assert!(poll_expiry("0", now).is_err());
    }

    #[test]
    fn poll_action_result_accepts_all_shapes() {
        let json = serde_json::to_value(poll(false, true)).expect("json");
        let result: PollActionResult = serde_json::from_value(json).expect("poll");
        assert!(result.into_poll().expect("some").closed);
    }

    #[test]
    fn ws_poll_and_account_events_are_parsed() {
        let event = WsEvent::from_json_str(
            r#"{"type":"poll.updated","data":{"message_id":"m1","chat_id":"c1","poll":{"id":"p1","question":"Q","options":[]}}}"#,
        )
        .expect("event");
        assert!(matches!(event, WsEvent::PollUpdated(_)));

        let event = WsEvent::from_json_str(
            r#"{"type":"connection","data":{"account_id":"a1","status":"connected","last_error":null}}"#,
        )
        .expect("event");
        assert!(matches!(event, WsEvent::AccountConnection { .. }));

        let event = WsEvent::from_json_str(
            r#"{"type":"account.updated","data":{"account":{"id":"a1","source":"discord","display_name":"Studio","status":"connected"}}}"#,
        )
        .expect("event");
        assert!(matches!(event, WsEvent::AccountUpdated(_)));
    }

    #[test]
    fn pinned_message_fields_parse_and_default_to_none() {
        let message: Message = serde_json::from_value(serde_json::json!({
            "id": "m1",
            "chat_id": "c1",
            "sender_id": "alice",
            "direction": "incoming",
            "kind": "text",
            "timestamp": "2026-12-26T10:00:00Z",
            "pinned_at": "2026-12-26T11:00:00Z",
            "pinned_until": "2026-12-27T11:00:00Z",
            "pinned_by": "me"
        }))
        .expect("pinned message");
        assert_eq!(message.pinned_at.as_deref(), Some("2026-12-26T11:00:00Z"));
        assert_eq!(
            message.pinned_until.as_deref(),
            Some("2026-12-27T11:00:00Z")
        );
        assert_eq!(message.pinned_by.as_deref(), Some("me"));
        assert!(message.can_pin());

        let now = DateTime::parse_from_rfc3339("2026-12-26T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        assert!(message.is_pinned_at(now));

        let older: Message = serde_json::from_value(serde_json::json!({
            "id": "m2", "chat_id": "c1", "sender_id": "alice",
            "direction": "incoming", "kind": "text",
            "timestamp": "2026-12-26T10:00:00Z"
        }))
        .expect("older message");
        assert_eq!(older.pinned_at, None);
        assert_eq!(older.pinned_until, None);
        assert_eq!(older.pinned_by, None);
        assert!(!older.is_pinned_at(now));

        let mut deleted = message.clone();
        deleted.deleted = true;
        assert!(!deleted.can_pin());
        let mut system = message.clone();
        system.kind = "system".to_owned();
        assert!(!system.can_pin());

        let mut expired = message.clone();
        expired.pinned_until = Some("2026-12-26T11:59:00Z".to_owned());
        assert!(!expired.is_pinned_at(now));
        expired.pinned_until = None;
        assert!(expired.is_pinned_at(now));
    }

    #[test]
    fn chat_pinned_summaries_parse_filter_and_cap_at_three() {
        let chat: Chat = serde_json::from_value(serde_json::json!({
            "id": "c1", "title": "Alice", "kind": "direct", "source": "whatsapp",
            "pinned_messages": [
                {"id": "m1", "sender_id": "alice", "sender_name": "Alice",
                 "snippet": "First", "kind": "text",
                 "pinned_at": "2026-12-26T11:00:00Z",
                 "pinned_until": "2026-12-27T11:00:00Z", "pinned_by": "me"},
                {"id": "m2", "snippet": "Expired", "kind": "text",
                 "pinned_at": "2026-12-26T10:00:00Z",
                 "pinned_until": "2026-12-26T11:59:00Z"},
                {"id": "m3", "snippet": "No expiry", "kind": "image",
                 "pinned_at": "2026-12-26T09:00:00Z", "pinned_until": null},
                {"id": "m4", "snippet": "Three", "kind": "text",
                 "pinned_at": "2026-12-26T08:00:00Z"},
                {"id": "m5", "snippet": "Four", "kind": "text",
                 "pinned_at": "2026-12-26T07:00:00Z"}
            ]
        }))
        .expect("chat with pins");
        let now = DateTime::parse_from_rfc3339("2026-12-26T12:00:00Z")
            .expect("time")
            .with_timezone(&Utc);
        let active = chat.active_pinned_messages(now);
        assert_eq!(
            active.iter().map(|pin| pin.id.as_str()).collect::<Vec<_>>(),
            vec!["m1", "m3", "m4"]
        );
        assert_eq!(active[0].sender_name.as_deref(), Some("Alice"));
        assert_eq!(active[0].pinned_by.as_deref(), Some("me"));

        let legacy: Chat = serde_json::from_value(serde_json::json!({
            "id": "c2", "title": "Legacy", "kind": "direct"
        }))
        .expect("legacy chat");
        assert!(legacy.pinned_messages.is_empty());
    }

    #[test]
    fn transcript_response_parses_states_and_helpers() {
        let pending: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "status": "pending"
        }))
        .expect("pending");
        assert!(pending.is_pending());
        assert!(pending.normalized_text().is_none());
        assert!(pending.language.is_none());

        let ready: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "status": "ready",
            "text": "  hello there  ",
            "language": "en"
        }))
        .expect("ready");
        assert!(ready.is_ready());
        assert_eq!(ready.normalized_text().as_deref(), Some("hello there"));
        assert_eq!(ready.language.as_deref(), Some("en"));

        let failed: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "status": "failed",
            "error": "provider timeout"
        }))
        .expect("failed");
        assert!(failed.is_failed());
        assert_eq!(failed.failure_detail().as_deref(), Some("provider timeout"));

        let unavailable: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "status": "unavailable"
        }))
        .expect("unavailable");
        assert!(unavailable.is_unavailable());
        assert!(!unavailable.is_none());
        assert!(!unavailable.is_ready());

        let none: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "status": "none"
        }))
        .expect("none");
        assert!(none.is_none());
        assert!(!none.is_unavailable());

        let legacy: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1",
            "text": "legacy text"
        }))
        .expect("legacy");
        assert_eq!(legacy.status_kind(), "ready");
        assert!(legacy.is_ready());
        let done: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1", "status": "completed", "text": "done"
        }))
        .expect("done");
        assert_eq!(done.status_kind(), "ready");
        let error: TranscriptResponse = serde_json::from_value(serde_json::json!({
            "message_id": "v1", "status": "error"
        }))
        .expect("error");
        assert_eq!(error.status_kind(), "failed");
    }

    #[test]
    fn pin_request_and_cycle_helpers_match_contract() {
        let body = PinRequest {
            pinned: true,
            duration_seconds: None,
        };
        assert_eq!(
            serde_json::to_value(body).expect("json"),
            serde_json::json!({ "pinned": true })
        );
        let timed = PinRequest {
            pinned: true,
            duration_seconds: Some(PIN_DEFAULT_DURATION_SECONDS),
        };
        assert_eq!(
            serde_json::to_value(timed).expect("json"),
            serde_json::json!({ "pinned": true, "duration_seconds": 604800 })
        );
        assert_eq!(PIN_DURATIONS[1], (604_800, "7 days"));
        assert_eq!(cycle_pin_index(0, 3, 1), 1);
        assert_eq!(cycle_pin_index(2, 3, 1), 0);
        assert_eq!(cycle_pin_index(0, 3, -1), 2);
        assert_eq!(cycle_pin_index(0, 0, 1), 0);
    }

    #[test]
    fn whatsapp_ui_state_maps_reconnecting_without_alarm() {
        assert_eq!(whatsapp_ui_state("connected"), WhatsAppUiState::Connected);
        assert_eq!(
            whatsapp_ui_state("reconnecting"),
            WhatsAppUiState::Reconnecting
        );
        assert_eq!(
            whatsapp_ui_state("connecting"),
            WhatsAppUiState::Reconnecting
        );
        assert_eq!(whatsapp_ui_state("pairing"), WhatsAppUiState::Pairing);
        assert_eq!(
            whatsapp_ui_state("disconnected"),
            WhatsAppUiState::Disconnected
        );
        assert_eq!(whatsapp_ui_state("error"), WhatsAppUiState::Error);
        assert_eq!(whatsapp_status_label("reconnecting"), "Reconnecting…");
        assert!(whatsapp_is_linked("reconnecting"));
        assert!(!whatsapp_is_down("reconnecting"));
        assert!(whatsapp_is_down("disconnected"));
        assert!(whatsapp_is_down("error"));
    }

    #[test]
    fn whatsapp_status_deserializes_sequence_alias() {
        let status: WhatsAppStatus = serde_json::from_value(serde_json::json!({
            "state": "reconnecting",
            "connected": false,
            "updated_at": "2026-12-30T10:00:00Z",
            "seq": 12
        }))
        .expect("status");
        assert_eq!(status.state, "reconnecting");
        assert_eq!(status.sequence, Some(12));
    }

    #[test]
    fn media_ref_deserializes_voice_waveform_and_transcript() {
        let media: MediaRef = serde_json::from_value(serde_json::json!({
            "id": "m1",
            "kind": "audio",
            "mime_type": "audio/mp4",
            "size_bytes": 123,
            "duration_ms": 4200,
            "voice_note": true,
            "waveform": [10, 40, 100],
            "transcription": "hello",
            "transcription_status": "ready"
        }))
        .expect("voice media");
        assert!(media.voice_note);
        assert_eq!(media.waveform, Some(vec![10, 40, 100]));
        assert_eq!(media.transcription.as_deref(), Some("hello"));
        assert_eq!(media.transcription_status.as_deref(), Some("ready"));
        assert_eq!(media.duration_ms, Some(4200));
        let legacy: MediaRef = serde_json::from_value(serde_json::json!({
            "id": "m2",
            "kind": "image",
            "mime_type": "image/png",
            "size_bytes": 1
        }))
        .expect("legacy media");
        assert!(!legacy.voice_note);
        assert!(legacy.waveform.is_none());
        assert!(legacy.transcription.is_none());
    }

    #[test]
    fn plain_storage_user_and_vault_json_are_rejected() {
        let plain_user = serde_json::json!({
            "id": "u1",
            "username": "alice",
            "storage_mode": "plain",
            "created_at": "2026-12-02T18:00:00Z"
        });
        assert!(serde_json::from_value::<User>(plain_user).is_err());
        let plain_vault = serde_json::json!({ "mode": "plain", "version": 1 });
        assert!(serde_json::from_value::<Vault>(plain_vault).is_err());
    }

    #[test]
    fn register_request_always_serializes_encrypted_storage_and_vault() {
        let created =
            crate::vault::create_vault("alice", "correct horse", crate::vault::KdfCost::testing())
                .expect("vault");
        let request = RegisterRequest {
            username: "alice".to_owned(),
            password: "password".to_owned(),
            storage_mode: StorageMode::Encrypted,
            vault: Some(created.vault),
        };
        let value = serde_json::to_value(&request).expect("json");
        assert_eq!(value["storage_mode"], "encrypted");
        assert_eq!(value["vault"]["mode"], "encrypted");
        assert!(value["vault"]["kdf"].is_object());
        assert_eq!(
            serde_json::to_string(&StorageMode::Encrypted).expect("mode"),
            "\"encrypted\""
        );
    }
}
