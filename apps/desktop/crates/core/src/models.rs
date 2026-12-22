//! Wire models shared by the HTTP client, cache, and UI.
//!
//! Field names mirror `packages/contracts/src/index.ts` exactly (snake_case)
//! so a payload can be deserialized without a translation layer.

use std::collections::HashSet;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub use crate::sources::{
    account_status_label, build_credentials, build_credentials_for_mode, capabilities_for,
    default_credential_fields, default_sign_in_mode, default_sources, fields_for_mode,
    merge_sources, qr_credentials, shows_mode_selector, source_label, source_short,
    supports_interactive_login, supports_native_poll_voting, supports_qr_login, supports_user_mode,
    validate_display_name, AccountCreateRequest, AccountResponse, AccountUpdateRequest,
    AccountsResponse, BridgeAccount, Capabilities, Capability, CredentialField, SourceInfo,
    SourcesResponse, INTERACTIVE_LOGIN_SOURCES, QR_LOGIN_SOURCES, SIGN_IN_MODES,
};

/// Message kind used for polls. The poll payload is in `Message::poll`.
pub const KIND_POLL: &str = "poll";

/* ------------------------------------------------------------------------- */
/* Interactive sign-in                                                       */
/* ------------------------------------------------------------------------- */

/// `POST /accounts/{id}/login/start` and `/login/verify` answer with a step.
/// Discord answers `code_sent` when it wants the 6-digit 2FA code.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountLoginResult {
    pub state: String,
    #[serde(default)]
    pub detail: Option<String>,
}

/// Body for `/login/verify`: exactly one of the two fields is sent.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountLoginVerifyRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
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
    Plain,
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
    pub account_id: Option<String>,
    #[serde(default)]
    pub last_message_preview: Option<String>,
    #[serde(default)]
    pub disappearing_seconds: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatWithLastMessage {
    pub chat: Chat,
    #[serde(default)]
    pub last_message: Option<Message>,
}

/// `PATCH /chats/{id}`. Only the fields this client changes are sent, so a
/// muted toggle can never race another client's title or archive edit.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct ChatUpdateRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub muted: Option<bool>,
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
    pub expires_at: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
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
    #[serde(default = "default_status")]
    pub status: String,
    /// Local saved flag managed by `/messages/{id}/star`. Older servers omit it.
    #[serde(default)]
    pub starred: bool,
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

    #[must_use]
    pub fn is_poll(&self) -> bool {
        self.kind == KIND_POLL || self.poll.is_some()
    }

    #[must_use]
    pub fn thread_root(&self) -> &str {
        self.thread_id.as_deref().unwrap_or(self.id.as_str())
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

#[derive(Debug, Clone, Serialize, Default)]
pub struct MessageCreate {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default)]
    pub media_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub view_once: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<PollCreateRequest>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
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

    #[must_use]
    pub fn is_expired_at(&self, now: DateTime<Utc>) -> bool {
        self.expires_at
            .as_deref()
            .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
            .is_some_and(|expires| expires.with_timezone(&Utc) <= now)
    }

    #[must_use]
    pub fn is_open_at(&self, now: DateTime<Utc>) -> bool {
        !self.closed && !self.is_expired_at(now)
    }

    /// Whether the poll's own state accepts a vote. Whether this chat's
    /// connection can carry the vote is a capability question answered by the
    /// view, so native and local polls share this gate.
    #[must_use]
    pub fn can_vote_at(&self, now: DateTime<Utc>) -> bool {
        self.is_open_at(now)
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
        return Err("Write a poll question.".to_owned());
    }
    if question.chars().count() > 300 {
        return Err("Keep the poll question under 300 characters.".to_owned());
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
        if text.chars().count() > 100 {
            return Err("Keep each poll option under 100 characters.".to_owned());
        }
        if normalized
            .iter()
            .any(|existing: &String| existing.eq_ignore_ascii_case(text))
        {
            return Err("Poll options must be different from each other.".to_owned());
        }
        normalized.push(text.to_owned());
    }
    if normalized.len() < 2 {
        return Err("A poll needs at least two options.".to_owned());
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
    #[serde(default)]
    pub updated_at: String,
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
            disappearing_seconds: None,
            statuses: Vec::new(),
            channels: Vec::new(),
            calls: Vec::new(),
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
    AccountUpdated(BridgeAccount),
    AccountConnection {
        account_id: String,
        status: String,
        last_error: Option<String>,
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
        let mute = ChatUpdateRequest { muted: Some(true) };
        assert_eq!(
            serde_json::to_value(mute).expect("json"),
            serde_json::json!({ "muted": true })
        );
        assert_eq!(
            serde_json::to_value(ChatUpdateRequest::default()).expect("json"),
            serde_json::json!({})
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
}
