//! Typed client for the internal `WhatsApp` bridge HTTP API.
//!
//! The bridge is a replaceable sidecar. The server only speaks this small
//! internal protocol; Baileys concepts never leak into the public API.

#![allow(dead_code)]

use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;
use uuid::Uuid;

use crate::error::AppError;
use crate::models::{Chat, NotificationLevel, Poll, Source};

/// Every bridge call is bounded so a hung sidecar cannot pin an API request.
pub const BRIDGE_TIMEOUT: Duration = Duration::from_secs(10);
/// Sending media includes the server media fetch and the provider upload; the
/// ordinary 10 s read timeout marked slow media sends failed while the bridge
/// kept uploading and delivered them. Sends get a dedicated longer ceiling;
/// unrelated commands keep [`BRIDGE_TIMEOUT`].
pub const BRIDGE_SEND_TIMEOUT: Duration = Duration::from_secs(60);
/// Starting an account can synchronise the provider inbox before it answers;
/// Instagram's first start took 14–17 s in production, so it gets its own
/// ceiling instead of the normal request timeout.
pub const BRIDGE_START_TIMEOUT: Duration = Duration::from_secs(60);
/// Interactive sign-in start (Telegram/Discord/Instagram/Snapchat). It must
/// stay above the bridge's provider request timeout so the bridge can answer
/// with its structured result instead of the server giving up first. The
/// Snapchat Web sidecar's default worst-case browser verification is 24 s
/// (launch 8 s + navigation 8 s + identity wait 8 s, configurable up to 45 s).
pub const BRIDGE_LOGIN_TIMEOUT: Duration = Duration::from_secs(30);
/// Interactive sign-in verification opens a provider session (Snapchat Web
/// launches headless Chromium and waits for identity; default worst case is
/// 24 s, configurable up to 45 s on the sidecar). 75 s gives headroom so the
/// bridge can return `state:"error"` with a machine code instead of the HTTP
/// request timing out first.
pub const BRIDGE_LOGIN_VERIFY_TIMEOUT: Duration = Duration::from_secs(75);
/// On-demand directory search fans out per connected account and must stay
/// snappy enough for the "New chat" search-as-you-type sheet.
pub const BRIDGE_DIRECTORY_TIMEOUT: Duration = Duration::from_secs(5);
/// Resolving/creating a direct chat can take a provider round-trip or a guild
/// member search; bounded separately from the ordinary request timeout.
pub const BRIDGE_DIRECT_CHAT_TIMEOUT: Duration = Duration::from_secs(10);

#[derive(Debug, Error)]
pub enum BridgeError {
    #[error("bridge configuration is invalid: {0}")]
    Config(String),
    #[error("bridge request failed: {0}")]
    Transport(#[from] reqwest::Error),
    #[error("bridge returned HTTP {status}")]
    Status { status: u16 },
    /// The bridge returned a structured rejection (for example
    /// `login_not_supported`); `code` and `message` are copied from its error
    /// envelope. The bridge writes messages that never contain credentials.
    #[error("bridge rejected the request with HTTP {status}")]
    Rejected {
        status: u16,
        code: Option<String>,
        message: Option<String>,
    },
}

#[derive(Debug, Clone, Deserialize)]
pub struct BridgeHealth {
    pub status: String,
    pub service: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StartSessionRequest {
    pub event_url: String,
    pub internal_base_url: String,
    /// Ask the bridge for a phone-number pairing code instead of a QR.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone_number: Option<String>,
    /// Explicit user pairing action: replace old linked credentials so a fresh
    /// pairing code or QR can be issued.
    #[serde(skip_serializing_if = "is_false")]
    pub replace: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct SendMessageRequest {
    pub remote_id: String,
    pub text: Option<String>,
    pub reply_to_remote_id: Option<String>,
    /// Group JID for a native cross-chat private reply quote. Absent for
    /// ordinary same-chat replies and non-quote sends.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_chat_remote_id: Option<String>,
    /// Sender JID (PN or LID) of the quoted group message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_participant: Option<String>,
    /// Sanitized quote fallback used when the bridge cache misses the source message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_snapshot: Option<BridgeReplySnapshot>,
    pub view_once: bool,
    pub media: Option<BridgeMedia>,
    /// Native poll to create instead of a plain text message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    /// JIDs the text mentions; `WhatsApp` draws them as tappable names.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mentions: Vec<String>,
    /// Ask the bridge to mark the group-wide `@all` mention when the server
    /// expanded one. Omitted from the wire when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub mention_all: bool,
    /// Client-generated idempotency key. The bridge dedupes retries with the
    /// same value and echoes it on the outbound message event so an echo can
    /// be merged into the original row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
}

/// Sanitized quoted-message fallback for native cross-chat private replies.
/// View-once/deleted source content is redacted before it reaches the bridge.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BridgeReplySnapshot {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sender_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_mime_type: Option<String>,
    #[serde(default)]
    pub view_once: bool,
    #[serde(default)]
    pub deleted: bool,
    #[serde(default)]
    pub from_me: bool,
}

impl BridgeReplySnapshot {
    #[must_use]
    pub fn from_quoted(snapshot: &crate::models::QuotedMessageSnapshot, from_me: bool) -> Self {
        let sender_name = snapshot
            .sender_name
            .as_deref()
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|value| value.chars().take(128).collect());
        Self {
            remote_id: snapshot.remote_id.clone(),
            sender_remote_id: snapshot.sender_remote_id.clone(),
            sender_name,
            text: snapshot.text_snippet.clone(),
            kind: snapshot.kind.map(|kind| kind.as_str().to_owned()),
            media_kind: snapshot.media_kind.map(|kind| kind.as_str().to_owned()),
            media_mime_type: snapshot.media_mime_type.clone(),
            view_once: snapshot.view_once.unwrap_or(false),
            deleted: snapshot.deleted.unwrap_or(false),
            from_me,
        }
    }
}

fn is_false(value: &bool) -> bool {
    !*value
}

#[derive(Debug, Clone, Serialize)]
pub struct BridgeMedia {
    pub id: Uuid,
    pub kind: String,
    pub mime_type: String,
    pub file_name: Option<String>,
    pub view_once: bool,
    /// True when an audio attachment is a push-to-talk voice note.
    pub voice_note: bool,
    pub duration_ms: Option<u64>,
}

/* ------------------------------------------------------------------------- */
/* Multi-account bridge protocol                                             */
/* ------------------------------------------------------------------------- */

#[derive(Debug, Clone, Serialize)]
pub struct AccountStartRequest {
    /// Owner user UUID. Bridges echo this in event envelopes; the server also
    /// derives the owner from `account_id`, so a bad value cannot cross users.
    pub user_id: Uuid,
    pub source: String,
    pub event_url: String,
    pub internal_base_url: String,
    pub credentials: Value,
}

/// The bridge resolves the interactive login from these credentials; the
/// server never sends a code or password anywhere but the bridge it owns.
#[derive(Debug, Clone, Serialize)]
pub struct AccountLoginStartRequest {
    pub source: String,
    pub credentials: Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountLoginVerifyRequest {
    pub source: String,
    pub credentials: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// Token solved in the app's browser; relayed once and never stored.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub captcha: Option<String>,
    /// Browser cookies submitted during an interactive web sign-in. Mirrored
    /// from `credentials.cookies` for bridges that read the top-level field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cookies: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_agent: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub storage_state: Option<Value>,
}

/// A captcha the app has to solve in its own browser. `rqdata` and `rqtoken`
/// go straight to the widget: never logged, never persisted.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountLoginCaptcha {
    pub sitekey: String,
    pub service: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rqdata: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rqtoken: Option<String>,
}

/// Bridge response for `POST /accounts/{id}/login/{start,verify}`. The
/// `credentials` blob is present only after `state == "connected"`.
#[derive(Debug, Clone, Deserialize)]
pub struct AccountLoginResult {
    pub state: String,
    #[serde(default)]
    pub detail: String,
    #[serde(default)]
    pub credentials: Option<Value>,
    /// Present when `state == "captcha_required"`.
    #[serde(default)]
    pub captcha: Option<AccountLoginCaptcha>,
    /// How the next code is delivered, when the network tells us.
    #[serde(default)]
    pub method: Option<String>,
    /// Masked delivery target (e.g. `j***@gmail.com`), never a full address.
    #[serde(default)]
    pub destination: Option<String>,
    /// Present when `state == "browser_required"` for WebView/browser-assisted
    /// sign-in (Snapchat): the URL the app should open.
    #[serde(default)]
    pub login_url: Option<String>,
    /// Browser user agent the WebView should present (Snapchat login/start).
    #[serde(default)]
    pub user_agent: Option<String>,
    /// Cookie domains the WebView should harvest after sign-in.
    #[serde(default)]
    pub cookie_domains: Option<Vec<String>>,
    /// Stable machine outcome code (for example `login_rejected`).
    #[serde(default)]
    pub code: Option<String>,
}

/// `POST /accounts/{id}/login/qr` body. The bridge only mints a code for the
/// source it is told; the server has already checked the account is Discord.
#[derive(Debug, Clone, Serialize)]
pub struct AccountLoginQrStartRequest {
    pub source: String,
}

/// Bridge response for the first QR call: the exact `https://discord.com/ra/…`
/// string to render plus the lifetime of the code.
#[derive(Debug, Clone, Deserialize)]
pub struct AccountLoginQrStartResult {
    pub state: String,
    #[serde(default)]
    pub qr: Option<String>,
    #[serde(default)]
    pub expires_in: Option<u64>,
    #[serde(default)]
    pub detail: String,
}

/// Read-only Instagram feed/reels contract shared with the mobile client.
/// These routes only proxy browsing; no state is written to Instagram.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramAuthor {
    /// Instagram user pk as a decimal string.
    pub pk: String,
    pub username: String,
    pub full_name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramFeedMedia {
    pub id: String,
    pub kind: String,
    pub url: String,
    pub width: u32,
    pub height: u32,
    pub video_url: Option<String>,
    pub duration_ms: Option<u64>,
    /// URL shortcode of the parent post, when derivable, for media refresh.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcode: Option<String>,
    /// Stable media identifier used for refresh lookups.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_id: Option<String>,
    /// Server-proxied playable URL (playable without custom headers).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    /// Alias of `stream_url` for clients that use the proxy naming.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_proxy_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramFeedItem {
    pub id: String,
    pub kind: String,
    pub caption: Option<String>,
    pub author: InstagramAuthor,
    pub taken_at: i64,
    pub like_count: Option<u64>,
    pub comment_count: Option<u64>,
    pub media: Vec<InstagramFeedMedia>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_proxy_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramFeedPage {
    pub items: Vec<InstagramFeedItem>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramPostMedia {
    #[serde(rename = "type")]
    pub kind: String,
    pub url: String,
    pub thumbnail_url: Option<String>,
    pub width: u32,
    pub height: u32,
    pub duration_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_proxy_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramReelItem {
    pub id: String,
    /// `reel` for video posts/reels, `post` for photos and carousels.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_id: Option<String>,
    pub caption: Option<String>,
    pub author: InstagramAuthor,
    pub taken_at: i64,
    /// Null when Instagram did not report a believable view count.
    pub play_count: Option<u64>,
    pub like_count: Option<u64>,
    /// Null when unknown, including on bridges that predate the field.
    #[serde(default)]
    pub comment_count: Option<u64>,
    pub video_url: String,
    pub thumbnail_url: Option<String>,
    pub width: u32,
    pub height: u32,
    pub duration_ms: u64,
    /// Ordered photos/videos of a post or carousel (absent on older bridges).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<Vec<InstagramPostMedia>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub permalink: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_proxy_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramReelsPage {
    pub items: Vec<InstagramReelItem>,
    pub next_cursor: Option<String>,
}

/// One story item inside an Instagram Stories tray entry or user reel.
/// Stories are rendered directly by the client and are never marked seen.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramStoryItem {
    /// Full Instagram story id (`pk_owner`) when present, otherwise the pk.
    pub id: String,
    /// Numeric story media pk as a decimal string.
    pub pk: String,
    /// `image` or `video`.
    pub media_type: String,
    /// Direct CDN URL (https only).
    pub url: String,
    /// Poster frame for videos; null for images.
    pub thumbnail_url: Option<String>,
    pub width: u32,
    pub height: u32,
    pub duration_ms: Option<u64>,
    /// Unix timestamp in seconds.
    pub taken_at: i64,
    /// Unix timestamp in seconds when the story expires.
    pub expiring_at: Option<i64>,
    pub has_audio: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stream_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media_proxy_url: Option<String>,
}

/// One user's active Instagram Stories reel as returned by the bridge.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramStoryTrayItem {
    pub user: InstagramAuthor,
    /// Unix timestamp in seconds of the newest story item.
    pub latest_taken_at: i64,
    /// Unix timestamp in seconds when the reel expires.
    pub expiring_at: Option<i64>,
    pub media_count: u32,
    /// Numeric `seen` state from Instagram (`reel.seen`).
    pub seen_count: u32,
    pub items: Vec<InstagramStoryItem>,
}

/// Response envelope for `GET /accounts/:accountId/instagram/stories` without
/// `user_pk`: the full Stories tray.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramStoriesPage {
    pub status: String,
    pub tray: Vec<InstagramStoryTrayItem>,
    pub fetched_at: String,
}

/// Response envelope for `GET /accounts/:accountId/instagram/stories` with
/// `user_pk`: one user's active Stories reel.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramUserStoryPage {
    pub status: String,
    pub reel: InstagramStoryTrayItem,
    pub fetched_at: String,
}

/// Either envelope returned by the bridge's stories route. Serialization emits
/// the inner object unchanged so the server can proxy it verbatim.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(untagged)]
pub enum InstagramStoriesResponse {
    Tray(InstagramStoriesPage),
    Reel(InstagramUserStoryPage),
}

/// Response wrapper for a single resolved Instagram media item. Mirrors the
/// bridge's `{ "items": [...] }` envelope and the `items` shape of the feed
/// and reels pages.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramMediaResponse {
    pub items: Vec<InstagramReelItem>,
}

/// Body for `POST /accounts/:accountId/instagram/media/like`. `media_id` may
/// be a media pk, a full `pk_authorid` id or a shortcode; the bridge resolves
/// and validates it. `liked` defaults to true when omitted.
#[derive(Debug, Clone, Serialize)]
pub struct InstagramMediaLikeRequest {
    pub media_id: String,
    pub liked: bool,
}

/// Bridge response for an Instagram like/unlike action. `media_id` is the
/// canonical numeric media pk chosen by the bridge.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramMediaLikeResponse {
    pub status: String,
    pub media_id: String,
    pub liked: bool,
}

/// One Instagram comment or reply.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramComment {
    pub id: String,
    pub author: InstagramAuthor,
    pub text: String,
    /// GIF attached to the comment, proxied URL; absent for text-only comments.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gif_url: Option<String>,
    /// Unix timestamp in seconds.
    pub created_at: i64,
    pub like_count: Option<u64>,
    pub reply_count: u64,
    /// Comment this one replies to; null for top-level comments.
    pub parent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramCommentsPage {
    pub items: Vec<InstagramComment>,
    pub next_cursor: Option<String>,
    pub comment_count: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramCommentRepliesPage {
    pub items: Vec<InstagramComment>,
    pub next_cursor: Option<String>,
}

/// Body for `POST /accounts/:accountId/instagram/media/comments`. Has no
/// `Debug` so the comment text cannot end up in a log line.
#[derive(Clone, Serialize)]
pub struct InstagramCommentRequest {
    pub media_id: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_comment_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramCommentResponse {
    pub comment: InstagramComment,
}

/// Response of `POST /accounts/:accountId/instagram/media/seen`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramMediaSeenResponse {
    pub ok: bool,
}

/// Body for `POST /accounts/:accountId/instagram/media/save`. `saved`
/// defaults to true when omitted.
#[derive(Debug, Clone, Serialize)]
pub struct InstagramMediaSaveRequest {
    pub media_id: String,
    pub saved: bool,
}

/// Bridge response for an Instagram save/unsave action.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct InstagramMediaSaveResponse {
    pub status: String,
    pub saved: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct AccountSendRequest {
    pub remote_id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<BridgeMedia>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    /// Request view-once presentation where the source supports it.
    #[serde(default)]
    pub view_once: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<String>,
    /// Group JID for a native cross-chat private reply quote.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_chat_remote_id: Option<String>,
    /// Sender JID (PN or LID) of the quoted group message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_participant: Option<String>,
    /// Sanitized quote fallback used when the bridge cache misses the source message.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to_snapshot: Option<BridgeReplySnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    /// JIDs the text mentions. Ignored by bridges without mention support.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub mentions: Vec<String>,
    /// Ask the bridge to mark the group-wide `@all` mention when the server
    /// expanded one. Omitted from the wire when false.
    #[serde(default, skip_serializing_if = "is_false")]
    pub mention_all: bool,
    /// Client-generated idempotency key for bridges that can dedupe sends.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id: Option<String>,
}

#[derive(Debug, Serialize)]
struct ReactRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
    emoji: &'a str,
    remove: bool,
}

#[derive(Debug, Serialize)]
struct PinRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
    pinned: bool,
    duration_seconds: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    sender_remote_id: Option<&'a str>,
    from_me: bool,
}

#[derive(Debug, Serialize)]
struct VoteRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
    option_ids: &'a [String],
    option_texts: &'a [String],
    #[serde(skip_serializing_if = "Option::is_none")]
    poll_timestamp_ms: Option<i64>,
}

#[derive(Debug, Serialize)]
struct PollCloseRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SendResult {
    #[serde(default)]
    pub remote_message_id: String,
    pub timestamp: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BridgeStatus {
    pub state: String,
    #[serde(default)]
    pub connected: bool,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub remote_account_id: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    /// Real capability set reported by the bridge, kept as raw JSON so
    /// missing keys can be merged over stored account capabilities instead of
    /// serde-defaulting newly added fields (for example `media_captions`).
    #[serde(default)]
    pub capabilities: Option<Value>,
    #[serde(default)]
    pub last_error: Option<String>,
    /// Stable reason for `last_error` when the bridge names one.
    #[serde(default)]
    pub last_error_code: Option<String>,
    #[serde(default)]
    pub sequence: Option<u64>,
    #[serde(default)]
    pub updated_at: String,
    /// Pairing fields exposed by newer bridges (for example `pairing` object,
    /// `pairing_code`, `pairing_expires_at`, `device_name`, `linked_label`).
    /// Captured flexibly so the server can support both old and new sidecars.
    #[serde(flatten)]
    pub extra: serde_json::Map<String, Value>,
}

/// Expected bridge pairing contract, also used for flexible parsing.
///
/// A bridge may return these fields in `GET /sessions/:user/status` (either
/// flat or inside a `pairing` / `pairing_state` object), in
/// `GET /sessions/:user/pairing`, or in `pairing_code` / `pairing_state`
/// events. Expected canonical fields:
/// `phase` (`starting|code_ready|qr|linked|expired|failed|abandoned|unavailable`),
/// `active`, `code`, `phone_number`, `expires_at`, `retryable`,
/// `error_code`, `error_message`, `device_name`, `linked_device_name`.
/// Common camelCase aliases and nested error objects are accepted too.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct BridgePairing {
    pub phase: Option<String>,
    pub active: Option<bool>,
    pub code: Option<String>,
    pub phone_number: Option<String>,
    pub expires_at: Option<String>,
    pub retryable: Option<bool>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub device_name: Option<String>,
    pub linked_device_name: Option<String>,
}

fn pairing_value<'a>(sources: &[&'a Value], names: &[&str]) -> Option<&'a Value> {
    for source in sources {
        let Some(object) = source.as_object() else {
            continue;
        };
        for name in names {
            if let Some(value) = object.get(*name) {
                if !value.is_null() {
                    return Some(value);
                }
            }
        }
    }
    None
}

fn pairing_string(sources: &[&Value], names: &[&str]) -> Option<String> {
    let value = pairing_value(sources, names)?;
    match value {
        Value::String(text) => {
            let trimmed = text.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_owned())
        }
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

fn pairing_bool(sources: &[&Value], names: &[&str]) -> Option<bool> {
    let value = pairing_value(sources, names)?;
    match value {
        Value::Bool(flag) => Some(*flag),
        Value::String(text) => match text.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" => Some(true),
            "false" | "0" | "no" => Some(false),
            _ => None,
        },
        Value::Number(number) => number.as_i64().map(|n| n != 0),
        _ => None,
    }
}

impl BridgePairing {
    fn from_sources(nested: &[&Value], wrapper: &Value) -> Option<Self> {
        let mut sources = nested.to_vec();
        sources.push(wrapper);
        let phase = pairing_string(
            &sources,
            &["phase", "pairing_phase", "pairingPhase", "status", "state"],
        );
        let active = pairing_bool(&sources, &["active", "is_active", "isActive"]);
        let code = pairing_string(&sources, &["code", "pairing_code", "pairingCode"]);
        let phone_number = pairing_string(
            &sources,
            &[
                "phone_number",
                "phoneNumber",
                "pairing_phone_number",
                "pairingPhoneNumber",
            ],
        );
        let expires_at = pairing_string(
            &sources,
            &[
                "expires_at",
                "expiresAt",
                "expiry",
                "pairing_expires_at",
                "pairingExpiresAt",
            ],
        );
        let retryable = pairing_bool(&sources, &["retryable", "can_retry", "canRetry"]);
        let error_object = pairing_value(&sources, &["error"]).filter(|value| value.is_object());
        let mut error_sources = sources.clone();
        if let Some(error) = error_object {
            error_sources.insert(0, error);
        }
        let error_code = pairing_string(
            &error_sources,
            &[
                "error_code",
                "errorCode",
                "last_error_code",
                "lastErrorCode",
            ],
        )
        .or_else(|| {
            error_object.and_then(|error| {
                pairing_string(&[error], &["code", "reason"]).map(|code| {
                    if code.contains(' ') {
                        code.trim().to_ascii_lowercase().replace(' ', "_")
                    } else {
                        code
                    }
                })
            })
        });
        let error_message = pairing_string(
            &error_sources,
            &[
                "error_message",
                "errorMessage",
                "last_error",
                "lastError",
                "message",
            ],
        )
        .or_else(|| {
            pairing_value(&sources, &["error"]).and_then(|error| match error {
                Value::String(text) => {
                    let trimmed = text.trim();
                    (!trimmed.is_empty()).then(|| trimmed.to_owned())
                }
                _ => None,
            })
        });
        let device_name = pairing_string(
            &sources,
            &[
                "device_name",
                "deviceName",
                "companion_device_name",
                "companionDeviceName",
            ],
        );
        let linked_device_name = pairing_string(
            &sources,
            &[
                "linked_device_name",
                "linkedDeviceName",
                "linked_label",
                "linkedLabel",
                "linked_device",
                "linkedDevice",
            ],
        );
        if phase.is_none()
            && active.is_none()
            && code.is_none()
            && phone_number.is_none()
            && expires_at.is_none()
            && retryable.is_none()
            && error_code.is_none()
            && error_message.is_none()
            && device_name.is_none()
            && linked_device_name.is_none()
        {
            return None;
        }
        Some(Self {
            phase,
            active,
            code,
            phone_number,
            expires_at,
            retryable,
            error_code,
            error_message,
            device_name,
            linked_device_name,
        })
    }

    /// Parse a standalone `/pairing` response (or event data). Accepts a bare
    /// pairing object or one wrapped in `{ "pairing": { ... } }`.
    #[must_use]
    pub fn from_json(value: &Value) -> Option<Self> {
        let mut nested: Vec<&Value> = Vec::new();
        for key in ["pairing", "pairing_state", "pairingState", "data"] {
            if let Some(inner) = value.get(key).filter(|inner| inner.is_object()) {
                nested.push(inner);
            }
        }
        Self::from_sources(&nested, value)
    }

    /// Extract pairing fields embedded in a bridge status response.
    #[must_use]
    pub fn from_status(status: &BridgeStatus) -> Option<Self> {
        let extra = Value::Object(status.extra.clone());
        let mut nested: Vec<&Value> = Vec::new();
        for key in ["pairing", "pairing_state", "pairingState"] {
            if let Some(inner) = status.extra.get(key).filter(|inner| inner.is_object()) {
                nested.push(inner);
            }
        }
        Self::from_sources(&nested, &extra)
    }
}

#[derive(Debug, Serialize)]
struct EditRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
    text: &'a str,
}

#[derive(Debug, Serialize)]
struct DeleteRequest<'a> {
    remote_id: &'a str,
    message_remote_id: &'a str,
    for_everyone: bool,
}

#[derive(Debug, Serialize)]
struct ReadRequest<'a> {
    remote_id: &'a str,
    message_remote_ids: &'a [String],
}

#[derive(Debug, Serialize)]
struct TypingRequest<'a> {
    remote_id: &'a str,
    is_typing: bool,
}

/// The mute route names the conversation `chat_id` because that is the shared
/// bridge contract; for WhatsApp it is the remote JID. `mode` is the new
/// three-way level and overrides `muted`; `muted` stays for compatibility with
/// older bridges (`true` => none, `false` => all).
#[derive(Debug, Serialize)]
struct MuteRequest<'a> {
    chat_id: &'a str,
    muted: bool,
    mode: NotificationLevel,
    #[serde(skip_serializing_if = "Option::is_none")]
    seconds: Option<u64>,
}

/// Structured result of propagating a mute to a bridge. Valid requests a
/// source cannot perform still answer 200 with `applied: false` and a stable
/// `reason`, so the server keeps its local level and reports partial support.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MuteResult {
    pub applied: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platform_mode: Option<NotificationLevel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

impl MuteResult {
    fn local(reason: &str) -> Self {
        Self {
            applied: false,
            platform_mode: None,
            reason: Some(reason.to_owned()),
        }
    }
}

#[derive(Debug, Deserialize)]
struct MuteResponse {
    #[serde(default)]
    applied: bool,
    #[serde(default)]
    platform_mode: Option<NotificationLevel>,
    #[serde(default)]
    reason: Option<String>,
}

/// Leave a group on an account-backed bridge. `remote_id` is the network
/// thread/channel id; the bridge decides whether that source can leave it.
#[derive(Debug, Serialize)]
struct AccountLeaveRequest<'a> {
    remote_id: &'a str,
}

/// One member as the bridge reports it. Mirrors the `group` event payload, so
/// the server stores route answers through the same code path as events.
#[derive(Debug, Clone, Deserialize)]
pub struct BridgeGroupParticipant {
    pub remote_id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub phone_number: Option<String>,
    #[serde(default)]
    pub admin: Option<String>,
}

/// Group metadata returned by every group admin route. Only the fields the
/// bridge actually knows are present.
#[derive(Debug, Clone, Deserialize)]
pub struct BridgeGroupMetadata {
    pub remote_id: String,
    #[serde(default)]
    pub subject: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub announce: Option<bool>,
    #[serde(default)]
    pub restrict: Option<bool>,
    #[serde(default)]
    pub approval_required: Option<bool>,
    #[serde(default)]
    pub participants: Vec<BridgeGroupParticipant>,
}

#[derive(Debug, Serialize)]
struct GroupSubjectRequest<'a> {
    group_id: &'a str,
    subject: &'a str,
}

#[derive(Debug, Serialize)]
struct GroupDescriptionRequest<'a> {
    group_id: &'a str,
    description: &'a str,
}

#[derive(Debug, Serialize)]
struct GroupParticipantsRequest<'a> {
    group_id: &'a str,
    participants: &'a [String],
    action: &'a str,
}

#[derive(Debug, Serialize)]
struct GroupSettingsRequest<'a> {
    group_id: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    announcement: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    approval_required: Option<bool>,
}

#[derive(Debug, Serialize)]
struct GroupLeaveRequest<'a> {
    group_id: &'a str,
}

/* ------------------------------------------------------------------------- */
/* Unified directory search and direct chat start                            */
/* ------------------------------------------------------------------------- */

/// One contact returned by a bridge's `/directory/search`. Every identifier is
/// optional because sources differ: `remote_id` is a send-ready chat target
/// when known, `user_id` is the provider user id, `thread_id` is Meta's real
/// thread id, and `existing_chat` reports whether the network already has a DM.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct BridgeDirectoryContact {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub existing_chat: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct BridgeDirectoryResponse {
    #[serde(default)]
    contacts: Vec<BridgeDirectoryContact>,
}

/// Body for `POST .../chats/direct`. Only provided identifiers are sent; the
/// bridge validates the identifier combination (for example phone conflicts).
#[derive(Debug, Clone, Default, Serialize)]
pub struct BridgeDirectChatRequest {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

/// Canonical direct chat returned by a bridge. For Meta existing threads
/// `remote_id` is the real thread id; for a new Instagram peer it is the pk
/// with `needs_send: true` (the first send creates the thread).
#[derive(Debug, Clone, Default, Deserialize)]
pub struct BridgeDirectChat {
    #[serde(default)]
    pub remote_id: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub phone: Option<String>,
    #[serde(default)]
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct BridgeDirectChatResponse {
    pub chat: BridgeDirectChat,
    #[serde(default)]
    pub created: bool,
    #[serde(default)]
    pub needs_send: Option<bool>,
}

/// Shared-secret HTTP client. The bridge binds loopback only and expects
/// `x-bridge-token` on every request.
#[derive(Clone)]
pub struct BridgeClient {
    http: reqwest::Client,
    base_url: String,
    token: String,
}

impl std::fmt::Debug for BridgeClient {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("BridgeClient")
            .field("base_url", &self.base_url)
            .field("token", &"<redacted>")
            .finish_non_exhaustive()
    }
}

impl BridgeClient {
    pub fn new(base_url: &str, token: &str) -> Result<Self, BridgeError> {
        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        let mut token_value =
            HeaderValue::from_str(token).map_err(|error| BridgeError::Config(error.to_string()))?;
        token_value.set_sensitive(true);
        headers.insert("x-bridge-token", token_value);

        let http = reqwest::Client::builder()
            .default_headers(headers)
            .timeout(BRIDGE_TIMEOUT)
            .user_agent(concat!("ppipac-server/", env!("CARGO_PKG_VERSION")))
            .build()?;

        Ok(Self {
            http,
            base_url: base_url.trim_end_matches('/').to_owned(),
            token: token.to_owned(),
        })
    }

    #[must_use]
    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    /// Token is exposed only for internal signing/health checks; never log it.
    #[must_use]
    pub fn token(&self) -> &str {
        &self.token
    }

    pub async fn health(&self) -> Result<BridgeHealth, BridgeError> {
        self.get(&format!("{}/health", self.base_url)).await
    }

    pub async fn start_session(
        &self,
        user_id: Uuid,
        event_url: &str,
        internal_base_url: &str,
        phone_number: Option<&str>,
        replace: bool,
    ) -> Result<BridgeStatus, BridgeError> {
        let body = StartSessionRequest {
            event_url: event_url.to_owned(),
            internal_base_url: internal_base_url.to_owned(),
            phone_number: phone_number.map(ToOwned::to_owned),
            replace,
        };
        self.post(&self.session_path(user_id, "start"), &body).await
    }

    pub async fn stop_session(&self, user_id: Uuid) -> Result<(), BridgeError> {
        self.post_empty(&self.session_path(user_id, "stop"), &serde_json::json!({}))
            .await
    }

    pub async fn session_status(&self, user_id: Uuid) -> Result<BridgeStatus, BridgeError> {
        self.get(&self.session_path(user_id, "status")).await
    }

    /// Ask the bridge for the current pairing state. Prefers the pairing
    /// fields embedded in `/status`; falls back to the optional
    /// `/pairing` route on newer sidecars and treats 404/405 as "not exposed".
    pub async fn session_pairing(
        &self,
        user_id: Uuid,
    ) -> Result<Option<BridgePairing>, BridgeError> {
        let status = self.session_status(user_id).await?;
        if let Some(pairing) = BridgePairing::from_status(&status) {
            return Ok(Some(pairing));
        }
        self.session_pairing_route(user_id).await
    }

    /// Optional `GET /sessions/:user/pairing` route on newer bridges. Old
    /// bridges answer 404/405, which is reported as `Ok(None)`.
    pub async fn session_pairing_route(
        &self,
        user_id: Uuid,
    ) -> Result<Option<BridgePairing>, BridgeError> {
        match self
            .get::<Value>(&self.session_path(user_id, "pairing"))
            .await
        {
            Ok(value) => Ok(BridgePairing::from_json(&value)),
            Err(error) if bridge_route_missing(&error) => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// Expected bridge refresh endpoint: `POST /sessions/:user/pairing/refresh`
    /// with the same body as `/start` (including `phone_number`/`replace`),
    /// answering a status object. Returns `Ok(None)` on old bridges that do
    /// not have the route so the server can fall back to stop + start.
    pub async fn refresh_session_pairing(
        &self,
        user_id: Uuid,
        event_url: &str,
        internal_base_url: &str,
        phone_number: Option<&str>,
        replace: bool,
    ) -> Result<Option<BridgeStatus>, BridgeError> {
        let body = StartSessionRequest {
            event_url: event_url.to_owned(),
            internal_base_url: internal_base_url.to_owned(),
            phone_number: phone_number.map(ToOwned::to_owned),
            replace,
        };
        let response = self
            .http
            .post(self.session_path(user_id, "pairing/refresh"))
            .json(&body)
            .send()
            .await?;
        let status = response.status().as_u16();
        if matches!(status, 404 | 405) {
            return Ok(None);
        }
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        let value = response
            .json::<Value>()
            .await
            .map_err(BridgeError::Transport)?;
        let status_value = value
            .get("status")
            .filter(|inner| inner.is_object())
            .cloned()
            .unwrap_or(value);
        let status = serde_json::from_value::<BridgeStatus>(status_value).map_err(|error| {
            BridgeError::Rejected {
                status: 502,
                code: Some("bridge_bad_response".to_owned()),
                message: Some(error.to_string()),
            }
        })?;
        Ok(Some(status))
    }

    /// Ask the bridge for a contact or group's current avatar URL.
    pub async fn profile_picture(
        &self,
        user_id: Uuid,
        remote_id: &str,
    ) -> Result<Option<String>, BridgeError> {
        #[derive(serde::Deserialize)]
        struct Avatar {
            url: Option<String>,
        }
        let response = self
            .http
            .get(self.session_path(user_id, "profile-picture"))
            .query(&[("remote_id", remote_id)])
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        let avatar = response
            .json::<Avatar>()
            .await
            .map_err(BridgeError::Transport)?;
        Ok(avatar.url.and_then(|url| {
            let trimmed = url.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_owned())
        }))
    }

    /// Ask the bridge for an account-scoped contact or group's current avatar URL.
    /// Multi-account bridges (Meta, Telegram, ...) mount routes under
    /// `/accounts/:accountId/...` instead of the legacy `/sessions/:userId/...`.
    pub async fn profile_picture_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
    ) -> Result<Option<String>, BridgeError> {
        self.profile_picture_account_query(account_id, &[("remote_id", remote_id)])
            .await
    }

    /// The largest photo the source offers. Older bridges ignore `size` and
    /// answer with the ordinary photo.
    pub async fn full_profile_picture_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
    ) -> Result<Option<String>, BridgeError> {
        self.profile_picture_account_query(
            account_id,
            &[("remote_id", remote_id), ("size", "full")],
        )
        .await
    }

    async fn profile_picture_account_query(
        &self,
        account_id: Uuid,
        query: &[(&str, &str)],
    ) -> Result<Option<String>, BridgeError> {
        #[derive(serde::Deserialize)]
        struct Avatar {
            url: Option<String>,
        }
        let response = self
            .http
            .get(self.account_path(account_id, "profile-picture"))
            .query(query)
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        let avatar = response
            .json::<Avatar>()
            .await
            .map_err(BridgeError::Transport)?;
        Ok(avatar.url.and_then(|url| {
            let trimmed = url.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_owned())
        }))
    }

    pub async fn send_message(
        &self,
        user_id: Uuid,
        request: &SendMessageRequest,
    ) -> Result<SendResult, BridgeError> {
        self.post_with_timeout(
            &self.session_path(user_id, "send"),
            request,
            BRIDGE_SEND_TIMEOUT,
        )
        .await
    }

    pub async fn edit_message(
        &self,
        user_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        text: &str,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/edit"),
            &EditRequest {
                remote_id,
                message_remote_id,
                text,
            },
        )
        .await
    }

    pub async fn delete_message(
        &self,
        user_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        for_everyone: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/delete"),
            &DeleteRequest {
                remote_id,
                message_remote_id,
                for_everyone,
            },
        )
        .await
    }

    pub async fn read_messages(
        &self,
        user_id: Uuid,
        remote_id: &str,
        ids: &[String],
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/read"),
            &ReadRequest {
                remote_id,
                message_remote_ids: ids,
            },
        )
        .await
    }

    pub async fn typing(
        &self,
        user_id: Uuid,
        remote_id: &str,
        is_typing: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "typing"),
            &TypingRequest {
                remote_id,
                is_typing,
            },
        )
        .await
    }

    pub async fn logout(&self, user_id: Uuid) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "logout"),
            &serde_json::json!({}),
        )
        .await
    }

    /// Set a chat's notification level on the network. `seconds` is the
    /// duration; `None` leaves the bridge's own default for "until I say
    /// otherwise". Returns the bridge's structured propagation result.
    pub async fn mute(
        &self,
        user_id: Uuid,
        remote_id: &str,
        mode: NotificationLevel,
        seconds: Option<u64>,
    ) -> Result<MuteResult, BridgeError> {
        self.post_mute(
            &self.session_path(user_id, "chats/mute"),
            &MuteRequest {
                chat_id: remote_id,
                muted: mode == NotificationLevel::None,
                mode,
                seconds,
            },
            mode,
        )
        .await
    }

    /* --------------------------------------------------------------------- */
    /* Group administration (legacy WhatsApp session)                        */
    /* --------------------------------------------------------------------- */

    /// Current group metadata, used to show the settings and the member roles.
    pub async fn group_metadata(
        &self,
        user_id: Uuid,
        group_id: &str,
    ) -> Result<BridgeGroupMetadata, BridgeError> {
        let response = self
            .http
            .get(self.session_path(user_id, "groups/metadata"))
            .query(&[("group_id", group_id)])
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response
            .json::<BridgeGroupMetadata>()
            .await
            .map_err(BridgeError::Transport)
    }

    pub async fn update_group_subject(
        &self,
        user_id: Uuid,
        group_id: &str,
        subject: &str,
    ) -> Result<BridgeGroupMetadata, BridgeError> {
        self.post(
            &self.session_path(user_id, "groups/subject"),
            &GroupSubjectRequest { group_id, subject },
        )
        .await
    }

    pub async fn update_group_description(
        &self,
        user_id: Uuid,
        group_id: &str,
        description: &str,
    ) -> Result<BridgeGroupMetadata, BridgeError> {
        self.post(
            &self.session_path(user_id, "groups/description"),
            &GroupDescriptionRequest {
                group_id,
                description,
            },
        )
        .await
    }

    /// `action` is one of `add`, `remove`, `promote`, `demote`.
    pub async fn update_group_participants(
        &self,
        user_id: Uuid,
        group_id: &str,
        participants: &[String],
        action: &str,
    ) -> Result<BridgeGroupMetadata, BridgeError> {
        self.post(
            &self.session_path(user_id, "groups/participants"),
            &GroupParticipantsRequest {
                group_id,
                participants,
                action,
            },
        )
        .await
    }

    pub async fn update_group_settings(
        &self,
        user_id: Uuid,
        group_id: &str,
        announcement: Option<bool>,
        locked: Option<bool>,
        approval_required: Option<bool>,
    ) -> Result<BridgeGroupMetadata, BridgeError> {
        self.post(
            &self.session_path(user_id, "groups/settings"),
            &GroupSettingsRequest {
                group_id,
                announcement,
                locked,
                approval_required,
            },
        )
        .await
    }

    pub async fn leave_group(&self, user_id: Uuid, group_id: &str) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "groups/leave"),
            &GroupLeaveRequest { group_id },
        )
        .await
    }

    /* --------------------------------------------------------------------- */
    /* Multi-account routes (`/accounts/:accountId/...`)                     */
    /* --------------------------------------------------------------------- */

    pub async fn start_account(
        &self,
        account_id: Uuid,
        request: &AccountStartRequest,
    ) -> Result<BridgeStatus, BridgeError> {
        self.post_with_timeout(
            &self.account_path(account_id, "start"),
            request,
            BRIDGE_START_TIMEOUT,
        )
        .await
    }

    pub async fn stop_account(&self, account_id: Uuid) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "stop"),
            &serde_json::json!({}),
        )
        .await
    }

    pub async fn account_status(&self, account_id: Uuid) -> Result<BridgeStatus, BridgeError> {
        self.get(&self.account_path(account_id, "status")).await
    }

    pub async fn instagram_feed_account(
        &self,
        account_id: Uuid,
        cursor: Option<&str>,
    ) -> Result<InstagramFeedPage, BridgeError> {
        self.get_with_query(
            &self.account_path(account_id, "instagram/feed"),
            cursor.map(|cursor| vec![("cursor", cursor)]),
        )
        .await
    }

    pub async fn instagram_reels_account(
        &self,
        account_id: Uuid,
        cursor: Option<&str>,
    ) -> Result<InstagramReelsPage, BridgeError> {
        self.get_with_query(
            &self.account_path(account_id, "instagram/reels"),
            cursor.map(|cursor| vec![("cursor", cursor)]),
        )
        .await
    }

    /// Read-only Instagram Stories proxy. Without `user_pk` the bridge returns
    /// the tray; with `user_pk` it returns that user's active reel.
    pub async fn instagram_stories_account(
        &self,
        account_id: Uuid,
        user_pk: Option<&str>,
    ) -> Result<InstagramStoriesResponse, BridgeError> {
        self.get_with_query(
            &self.account_path(account_id, "instagram/stories"),
            user_pk.map(|user_pk| vec![("user_pk", user_pk)]),
        )
        .await
    }

    pub async fn instagram_media_account(
        &self,
        account_id: Uuid,
        shortcode: &str,
    ) -> Result<InstagramReelItem, BridgeError> {
        let page: InstagramMediaResponse = self
            .get_with_query(
                &self.account_path(account_id, "instagram/media"),
                Some(vec![("shortcode", shortcode)]),
            )
            .await?;
        page.items
            .into_iter()
            .next()
            .ok_or_else(|| BridgeError::Rejected {
                status: 404,
                code: Some("not_found".to_owned()),
                message: Some("Instagram media not found.".to_owned()),
            })
    }

    pub async fn instagram_media_like_account(
        &self,
        account_id: Uuid,
        media_id: &str,
        liked: bool,
    ) -> Result<InstagramMediaLikeResponse, BridgeError> {
        self.post_structured(
            &self.account_path(account_id, "instagram/media/like"),
            &InstagramMediaLikeRequest {
                media_id: media_id.to_owned(),
                liked,
            },
        )
        .await
    }

    pub async fn instagram_media_save_account(
        &self,
        account_id: Uuid,
        media_id: &str,
        saved: bool,
    ) -> Result<InstagramMediaSaveResponse, BridgeError> {
        self.post_structured(
            &self.account_path(account_id, "instagram/media/save"),
            &InstagramMediaSaveRequest {
                media_id: media_id.to_owned(),
                saved,
            },
        )
        .await
    }

    pub async fn instagram_comments_account(
        &self,
        account_id: Uuid,
        media_id: &str,
        cursor: Option<&str>,
    ) -> Result<InstagramCommentsPage, BridgeError> {
        let mut query = vec![("media_id", media_id)];
        query.extend(cursor.map(|cursor| ("cursor", cursor)));
        self.get_with_query(
            &self.account_path(account_id, "instagram/media/comments"),
            Some(query),
        )
        .await
    }

    pub async fn instagram_comment_replies_account(
        &self,
        account_id: Uuid,
        media_id: &str,
        comment_id: &str,
        cursor: Option<&str>,
    ) -> Result<InstagramCommentRepliesPage, BridgeError> {
        let mut query = vec![("media_id", media_id), ("comment_id", comment_id)];
        query.extend(cursor.map(|cursor| ("cursor", cursor)));
        self.get_with_query(
            &self.account_path(account_id, "instagram/media/comments/replies"),
            Some(query),
        )
        .await
    }

    /// Publish a comment. Sent exactly once: a retry could publish it twice.
    /// The send timeout keeps a slow success from looking like a failure.
    pub async fn instagram_post_comment_account(
        &self,
        account_id: Uuid,
        request: &InstagramCommentRequest,
    ) -> Result<InstagramCommentResponse, BridgeError> {
        self.post_structured_with_timeout(
            &self.account_path(account_id, "instagram/media/comments"),
            request,
            BRIDGE_SEND_TIMEOUT,
        )
        .await
    }

    pub async fn instagram_media_seen_account(
        &self,
        account_id: Uuid,
        media_ids: &[String],
    ) -> Result<InstagramMediaSeenResponse, BridgeError> {
        self.post_structured(
            &self.account_path(account_id, "instagram/media/seen"),
            &serde_json::json!({ "media_ids": media_ids }),
        )
        .await
    }

    pub async fn send_account(
        &self,
        account_id: Uuid,
        request: &AccountSendRequest,
    ) -> Result<SendResult, BridgeError> {
        self.post_with_timeout(
            &self.account_path(account_id, "send"),
            request,
            BRIDGE_SEND_TIMEOUT,
        )
        .await
    }

    pub async fn edit_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        text: &str,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "edit"),
            &EditRequest {
                remote_id,
                message_remote_id,
                text,
            },
        )
        .await
    }

    pub async fn delete_account_message(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        for_everyone: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "delete"),
            &DeleteRequest {
                remote_id,
                message_remote_id,
                for_everyone,
            },
        )
        .await
    }

    pub async fn read_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        ids: &[String],
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "read"),
            &ReadRequest {
                remote_id,
                message_remote_ids: ids,
            },
        )
        .await
    }

    pub async fn typing_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        is_typing: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "typing"),
            &TypingRequest {
                remote_id,
                is_typing,
            },
        )
        .await
    }

    /// Account-scoped leave for a group (Instagram thread, Discord group DM).
    /// Sources that cannot leave return a structured rejection.
    pub async fn leave_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "leave"),
            &AccountLeaveRequest { remote_id },
        )
        .await
    }

    /// Account-scoped mute, mirroring the other `/accounts/:id/...` commands.
    /// Returns the bridge's structured propagation result.
    pub async fn mute_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        mode: NotificationLevel,
        seconds: Option<u64>,
    ) -> Result<MuteResult, BridgeError> {
        self.post_mute(
            &self.account_path(account_id, "chats/mute"),
            &MuteRequest {
                chat_id: remote_id,
                muted: mode == NotificationLevel::None,
                mode,
                seconds,
            },
            mode,
        )
        .await
    }

    /// Legacy WhatsApp session reaction (chats without a bridge account).
    pub async fn react(
        &self,
        user_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        emoji: &str,
        remove: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/react"),
            &ReactRequest {
                remote_id,
                message_remote_id,
                emoji,
                remove,
            },
        )
        .await
    }

    pub async fn react_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        emoji: &str,
        remove: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "react"),
            &ReactRequest {
                remote_id,
                message_remote_id,
                emoji,
                remove,
            },
        )
        .await
    }

    /// Legacy WhatsApp session pin (chats without a bridge account).
    #[allow(clippy::too_many_arguments)]
    pub async fn pin(
        &self,
        user_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        pinned: bool,
        duration_seconds: u32,
        sender_remote_id: Option<&str>,
        from_me: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/pin"),
            &PinRequest {
                remote_id,
                message_remote_id,
                pinned,
                duration_seconds,
                sender_remote_id,
                from_me,
            },
        )
        .await
    }

    /// Account-scoped pin, parallel to `react_account`.
    #[allow(clippy::too_many_arguments)]
    pub async fn pin_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        pinned: bool,
        duration_seconds: u32,
        sender_remote_id: Option<&str>,
        from_me: bool,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "pin"),
            &PinRequest {
                remote_id,
                message_remote_id,
                pinned,
                duration_seconds,
                sender_remote_id,
                from_me,
            },
        )
        .await
    }

    /// Legacy WhatsApp session ballot (chats without a bridge account).
    pub async fn vote(
        &self,
        user_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        option_ids: &[String],
        option_texts: &[String],
        poll_timestamp_ms: Option<i64>,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.session_path(user_id, "messages/vote"),
            &VoteRequest {
                remote_id,
                message_remote_id,
                option_ids,
                option_texts,
                poll_timestamp_ms,
            },
        )
        .await
    }

    pub async fn vote_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
        option_ids: &[String],
        option_texts: &[String],
        poll_timestamp_ms: Option<i64>,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "vote"),
            &VoteRequest {
                remote_id,
                message_remote_id,
                option_ids,
                option_texts,
                poll_timestamp_ms,
            },
        )
        .await
    }

    pub async fn close_poll_account(
        &self,
        account_id: Uuid,
        remote_id: &str,
        message_remote_id: &str,
    ) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "poll/close"),
            &PollCloseRequest {
                remote_id,
                message_remote_id,
            },
        )
        .await
    }

    pub async fn logout_account(&self, account_id: Uuid) -> Result<(), BridgeError> {
        self.post_empty(
            &self.account_path(account_id, "logout"),
            &serde_json::json!({}),
        )
        .await
    }

    /// Begin an interactive sign-in (Telegram user sessions). Non-interactive
    /// sources reject this with `login_not_supported`.
    pub async fn login_start_account(
        &self,
        account_id: Uuid,
        request: &AccountLoginStartRequest,
    ) -> Result<AccountLoginResult, BridgeError> {
        self.post_structured_with_timeout(
            &self.account_path(account_id, "login/start"),
            request,
            BRIDGE_LOGIN_TIMEOUT,
        )
        .await
    }

    pub async fn login_verify_account(
        &self,
        account_id: Uuid,
        request: &AccountLoginVerifyRequest,
    ) -> Result<AccountLoginResult, BridgeError> {
        self.login_verify_account_with_timeout(account_id, request, BRIDGE_LOGIN_VERIFY_TIMEOUT)
            .await
    }

    async fn login_verify_account_with_timeout(
        &self,
        account_id: Uuid,
        request: &AccountLoginVerifyRequest,
        timeout: Duration,
    ) -> Result<AccountLoginResult, BridgeError> {
        self.post_structured_with_timeout(
            &self.account_path(account_id, "login/verify"),
            request,
            timeout,
        )
        .await
    }

    pub async fn login_qr_start_account(
        &self,
        account_id: Uuid,
        request: &AccountLoginQrStartRequest,
    ) -> Result<AccountLoginQrStartResult, BridgeError> {
        self.post_structured(&self.account_path(account_id, "login/qr"), request)
            .await
    }

    /// Poll the QR handshake. The bridge answers 200 in every state, so a
    /// failure to sign in is reported in the payload rather than as an error.
    pub async fn login_qr_status_account(
        &self,
        account_id: Uuid,
    ) -> Result<AccountLoginResult, BridgeError> {
        self.get(&self.account_path(account_id, "login/qr")).await
    }

    /// Account-scoped directory search shared by WhatsApp, bridge-chat and Meta.
    pub async fn directory_search_account(
        &self,
        account_id: Uuid,
        query: &str,
        limit: u32,
    ) -> Result<Vec<BridgeDirectoryContact>, BridgeError> {
        let limit_text = limit.to_string();
        let response: BridgeDirectoryResponse = self
            .get_with_query_timeout(
                &self.account_path(account_id, "directory/search"),
                Some(vec![("q", query), ("limit", limit_text.as_str())]),
                BRIDGE_DIRECTORY_TIMEOUT,
            )
            .await?;
        Ok(response.contacts)
    }

    /// Legacy WhatsApp session directory search (keyed by server user id).
    pub async fn directory_search_session(
        &self,
        user_id: Uuid,
        query: &str,
        limit: u32,
    ) -> Result<Vec<BridgeDirectoryContact>, BridgeError> {
        let limit_text = limit.to_string();
        let response: BridgeDirectoryResponse = self
            .get_with_query_timeout(
                &self.session_path(user_id, "directory/search"),
                Some(vec![("q", query), ("limit", limit_text.as_str())]),
                BRIDGE_DIRECTORY_TIMEOUT,
            )
            .await?;
        Ok(response.contacts)
    }

    /// Resolve or create a direct chat on an account-backed bridge. Never sends
    /// a message; `needs_send` (Meta) tells the caller the first send creates
    /// the network thread.
    pub async fn direct_chat_account(
        &self,
        account_id: Uuid,
        request: &BridgeDirectChatRequest,
    ) -> Result<BridgeDirectChatResponse, BridgeError> {
        self.post_structured_with_timeout(
            &self.account_path(account_id, "chats/direct"),
            request,
            BRIDGE_DIRECT_CHAT_TIMEOUT,
        )
        .await
    }

    /// Legacy WhatsApp session direct-chat resolve/create.
    pub async fn direct_chat_session(
        &self,
        user_id: Uuid,
        request: &BridgeDirectChatRequest,
    ) -> Result<BridgeDirectChatResponse, BridgeError> {
        self.post_structured_with_timeout(
            &self.session_path(user_id, "chats/direct"),
            request,
            BRIDGE_DIRECT_CHAT_TIMEOUT,
        )
        .await
    }

    fn session_path(&self, user_id: Uuid, action: &str) -> String {
        format!("{}/sessions/{user_id}/{action}", self.base_url)
    }

    fn account_path(&self, account_id: Uuid, action: &str) -> String {
        format!("{}/accounts/{account_id}/{action}", self.base_url)
    }

    async fn get<R>(&self, url: &str) -> Result<R, BridgeError>
    where
        R: DeserializeOwned,
    {
        self.get_with_query(url, None).await
    }

    async fn get_with_query<R>(
        &self,
        url: &str,
        query: Option<Vec<(&str, &str)>>,
    ) -> Result<R, BridgeError>
    where
        R: DeserializeOwned,
    {
        let mut request = self.http.get(url);
        if let Some(query) = query {
            request = request.query(&query);
        }
        let response = request.send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    /// Like `get_with_query`, with an explicit per-request timeout. Error
    /// envelopes are still parsed so callers see the bridge's stable code.
    async fn get_with_query_timeout<R>(
        &self,
        url: &str,
        query: Option<Vec<(&str, &str)>>,
        timeout: Duration,
    ) -> Result<R, BridgeError>
    where
        R: DeserializeOwned,
    {
        let mut request = self.http.get(url).timeout(timeout);
        if let Some(query) = query {
            request = request.query(&query);
        }
        let response = request.send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    async fn post<B, R>(&self, url: &str, body: &B) -> Result<R, BridgeError>
    where
        B: Serialize + ?Sized,
        R: DeserializeOwned,
    {
        let response = self.http.post(url).json(body).send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    /// Like `post`, but with a per-request timeout overriding the client's
    /// default for calls that legitimately take longer than an ordinary read.
    async fn post_with_timeout<B, R>(
        &self,
        url: &str,
        body: &B,
        timeout: Duration,
    ) -> Result<R, BridgeError>
    where
        B: Serialize + ?Sized,
        R: DeserializeOwned,
    {
        let response = self
            .http
            .post(url)
            .timeout(timeout)
            .json(body)
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    /// Like `post`, but surfaces the bridge's stable error code so callers can
    /// distinguish `login_not_supported` from a transport failure. The body is
    /// read only on failure; success paths stay unchanged.
    async fn post_structured<B, R>(&self, url: &str, body: &B) -> Result<R, BridgeError>
    where
        B: Serialize + ?Sized,
        R: DeserializeOwned,
    {
        let response = self.http.post(url).json(body).send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    /// Like `post_structured`, with an explicit per-request timeout.
    async fn post_structured_with_timeout<B, R>(
        &self,
        url: &str,
        body: &B,
        timeout: Duration,
    ) -> Result<R, BridgeError>
    where
        B: Serialize + ?Sized,
        R: DeserializeOwned,
    {
        let response = self
            .http
            .post(url)
            .timeout(timeout)
            .json(body)
            .send()
            .await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        response.json::<R>().await.map_err(BridgeError::Transport)
    }

    /// POST a mute request and parse its `{status, applied, platform_mode?,
    /// reason?}` body. Old bridges that answer an empty or status-only 200 are
    /// treated as applied for all/none and unsupported for mentions; malformed
    /// or unknown bodies are reported as `bridge_bad_response`, never trusted.
    async fn post_mute<B>(
        &self,
        url: &str,
        body: &B,
        mode: NotificationLevel,
    ) -> Result<MuteResult, BridgeError>
    where
        B: Serialize + ?Sized,
    {
        let response = self.http.post(url).json(body).send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        let text = response.text().await.map_err(BridgeError::Transport)?;
        Ok(parse_mute_response(&text, mode))
    }

    async fn post_empty<B>(&self, url: &str, body: &B) -> Result<(), BridgeError>
    where
        B: Serialize + ?Sized,
    {
        let response = self.http.post(url).json(body).send().await?;
        if !response.status().is_success() {
            return Err(response_error(response).await);
        }
        Ok(())
    }
}

/// Parse the body of a bridge mute response. Only an explicit `{applied: ...}`
/// envelope or the known legacy shapes (empty body, `{status:"ok"}`, `{ok:true}`)
/// are trusted; null, strings, arrays, invalid JSON and unexpected objects are
/// `applied: false, reason: "bridge_bad_response"`.
fn parse_mute_response(text: &str, mode: NotificationLevel) -> MuteResult {
    let legacy = || {
        if mode == NotificationLevel::Mentions {
            MuteResult::local("mentions_only_unsupported")
        } else {
            MuteResult {
                applied: true,
                platform_mode: Some(mode),
                reason: None,
            }
        }
    };
    let bad = || MuteResult {
        applied: false,
        platform_mode: None,
        reason: Some("bridge_bad_response".to_owned()),
    };
    if text.trim().is_empty() {
        return legacy();
    }
    let Ok(value) = serde_json::from_str::<Value>(text) else {
        return bad();
    };
    let Some(object) = value.as_object() else {
        return bad();
    };
    if object.contains_key("applied") {
        return match serde_json::from_value::<MuteResponse>(value) {
            Ok(parsed) => MuteResult {
                applied: parsed.applied,
                platform_mode: parsed.platform_mode,
                reason: parsed.reason,
            },
            Err(_) => bad(),
        };
    }
    let expected_legacy = !object.is_empty()
        && object
            .keys()
            .all(|key| matches!(key.as_str(), "ok" | "status"))
        && object
            .get("ok")
            .is_none_or(|value| value.as_bool() == Some(true))
        && object
            .get("status")
            .is_none_or(|value| value.as_str() == Some("ok"));
    if expected_legacy {
        legacy()
    } else {
        bad()
    }
}

/// Best-effort propagation of a chat's notification level to the bridge that
/// owns it. Sources without a bridge mute API (SMS, local, Facebook Graph,
/// Snapchat, and non-WhatsApp chats with no account) report `unsupported_source`
/// immediately without any network call. Transport or HTTP failures return
/// `applied: false, reason: "bridge_error"`; the local level is already stored
/// by the caller and must never be rolled back.
pub async fn propagate_chat_mute(
    whatsapp: &BridgeClient,
    bridge_chat: &BridgeClient,
    bridge_meta: &BridgeClient,
    user_id: Uuid,
    chat: &Chat,
    mode: NotificationLevel,
) -> MuteResult {
    let Some(remote_id) = chat.remote_id.as_deref().filter(|id| !id.trim().is_empty()) else {
        return MuteResult::local("unsupported_source");
    };
    let result = match chat.source {
        Source::Sms | Source::Local | Source::Facebook | Source::Snapchat => {
            return MuteResult::local("unsupported_source")
        }
        Source::Whatsapp => match chat.account_id {
            Some(account_id) => {
                whatsapp
                    .mute_account(account_id, remote_id, mode, None)
                    .await
            }
            None => whatsapp.mute(user_id, remote_id, mode, None).await,
        },
        Source::Telegram | Source::Discord | Source::Slack | Source::Matrix => {
            match chat.account_id {
                Some(account_id) => {
                    bridge_chat
                        .mute_account(account_id, remote_id, mode, None)
                        .await
                }
                None => return MuteResult::local("unsupported_source"),
            }
        }
        Source::Instagram => match chat.account_id {
            Some(account_id) => {
                bridge_meta
                    .mute_account(account_id, remote_id, mode, None)
                    .await
            }
            None => return MuteResult::local("unsupported_source"),
        },
    };
    match result {
        Ok(result) => result,
        Err(error) => {
            let error: AppError = error.into();
            tracing::debug!(code = error.code(), "bridge chat mute failed");
            MuteResult::local("bridge_error")
        }
    }
}

/// Turn a failed response into a typed error, keeping the bridge's
/// `{error:{code,message}}` envelope. A body that is not an envelope (a proxy
/// page, an empty reply) still becomes `Status` with just the HTTP code.
fn bridge_route_missing(error: &BridgeError) -> bool {
    matches!(
        error,
        BridgeError::Status { status: 404 | 405 }
            | BridgeError::Rejected {
                status: 404 | 405,
                ..
            }
    )
}

async fn response_error(response: reqwest::Response) -> BridgeError {
    let status = response.status().as_u16();
    let envelope = response.json::<Value>().await.ok();
    let error = envelope.as_ref().and_then(|body| body.get("error"));
    let code = error
        .and_then(|error| error.get("code"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    let message = error
        .and_then(|error| error.get("message"))
        .and_then(Value::as_str)
        .map(str::to_owned);
    if code.is_none() && message.is_none() {
        return BridgeError::Status { status };
    }
    BridgeError::Rejected {
        status,
        code,
        message,
    }
}

impl From<BridgeError> for AppError {
    fn from(error: BridgeError) -> Self {
        match error {
            BridgeError::Status { status: 423 } | BridgeError::Rejected { status: 423, .. } => {
                AppError::locked("the WhatsApp session is locked")
            }
            BridgeError::Status { status: 401 } | BridgeError::Rejected { status: 401, .. } => {
                AppError::unauthorized("the bridge rejected the request")
            }
            BridgeError::Rejected {
                status,
                code,
                message,
            } => match code.as_deref() {
                Some("login_not_supported") => AppError::conflict_code(
                    "login_not_supported",
                    "this source has no interactive login",
                ),
                // A poll that aged out of the bridge cache can never be voted
                // from here; say so instead of pretending the ballot was sent.
                Some("poll_too_old") => AppError::gone(
                    message.unwrap_or_else(|| "this poll is too old to vote from here".to_owned()),
                ),
                Some("poll_secret_unavailable") => AppError::conflict_code(
                    "poll_secret_unavailable",
                    message.unwrap_or_else(|| {
                        "WhatsApp did not share this poll's message secret, so it cannot be voted from here".to_owned()
                    }),
                ),
                Some("unsupported_capability") => {
                    AppError::unsupported_capability(message.unwrap_or_else(|| {
                        "this source does not support that poll action".to_owned()
                    }))
                }
                _ if status == 404 => {
                    AppError::not_found("the WhatsApp poll is no longer available")
                }
                _ if status == 400 => AppError::bad_request(
                    message.unwrap_or_else(|| "the bridge rejected the request".to_owned()),
                ),
                _ if status == 409 => AppError::conflict(
                    message.unwrap_or_else(|| "the WhatsApp poll is closed".to_owned()),
                ),
                _ if status == 410 => AppError::gone(
                    message
                        .unwrap_or_else(|| "the WhatsApp poll is no longer available".to_owned()),
                ),
                _ if status == 429 => AppError::rate_limited(
                    message.unwrap_or_else(|| "the bridge is rate limiting requests".to_owned()),
                ),
                _ => {
                    // The sidecar can echo request fragments in its body; never
                    // log the raw error text or response body.
                    tracing::warn!(kind = "rejected", "bridge request failed");
                    AppError::bad_gateway("WhatsApp bridge is unavailable")
                }
            },
            BridgeError::Status { status } => match status {
                404 => AppError::not_found("the bridge resource was not found"),
                410 => AppError::gone("the WhatsApp poll is no longer available"),
                429 => AppError::rate_limited("the bridge is rate limiting requests"),
                _ => {
                    tracing::warn!(kind = "status", "bridge request failed");
                    AppError::bad_gateway("WhatsApp bridge is unavailable")
                }
            },
            other @ (BridgeError::Config(_) | BridgeError::Transport(_)) => {
                tracing::warn!(kind = bridge_error_kind(&other), "bridge request failed");
                AppError::bad_gateway("WhatsApp bridge is unavailable")
            }
        }
    }
}

const fn bridge_error_kind(error: &BridgeError) -> &'static str {
    match error {
        BridgeError::Config(_) => "config",
        BridgeError::Transport(_) => "transport",
        BridgeError::Status { .. } => "status",
        BridgeError::Rejected { .. } => "rejected",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::{Path, Query};
    use axum::http::StatusCode;
    use axum::response::IntoResponse;
    use axum::routing::{get, post};
    use axum::{Json, Router};
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    fn rejected(status: u16, code: &str, message: &str) -> AppError {
        BridgeError::Rejected {
            status,
            code: Some(code.to_owned()),
            message: Some(message.to_owned()),
        }
        .into()
    }

    #[test]
    fn send_timeout_is_sixty_seconds_and_client_id_is_serialized() {
        assert_eq!(BRIDGE_SEND_TIMEOUT, Duration::from_secs(60));
        assert!(BRIDGE_SEND_TIMEOUT > BRIDGE_TIMEOUT);
        let request = SendMessageRequest {
            remote_id: "chat".to_owned(),
            text: Some("hi".to_owned()),
            reply_to_remote_id: None,
            reply_to_chat_remote_id: None,
            reply_to_participant: None,
            reply_to_snapshot: None,
            view_once: false,
            media: None,
            poll: None,
            mentions: Vec::new(),
            mention_all: false,
            client_id: Some("client-1".to_owned()),
        };
        let wire = serde_json::to_value(&request).expect("serialize");
        assert_eq!(wire["client_id"], "client-1");
        let no_key = SendMessageRequest {
            client_id: None,
            ..request
        };
        let wire = serde_json::to_value(&no_key).expect("serialize");
        assert!(wire.get("client_id").is_none());

        // Account-scoped sends (including Snapchat) carry the same field.
        let account_request = AccountSendRequest {
            remote_id: "snap-peer".to_owned(),
            kind: "text".to_owned(),
            text: Some("hi".to_owned()),
            media: None,
            poll: None,
            view_once: false,
            reply_to: None,
            reply_to_chat_remote_id: None,
            reply_to_participant: None,
            reply_to_snapshot: None,
            thread_id: None,
            mentions: Vec::new(),
            mention_all: false,
            client_id: Some("snap-client-1".to_owned()),
        };
        let wire = serde_json::to_value(&account_request).expect("serialize account send");
        assert_eq!(wire["client_id"], "snap-client-1");
        let account_no_key = AccountSendRequest {
            client_id: None,
            ..account_request
        };
        let wire = serde_json::to_value(&account_no_key).expect("serialize account send");
        assert!(wire.get("client_id").is_none());
    }

    #[test]
    fn login_timeouts_cover_snapchat_browser_verification() {
        assert_eq!(BRIDGE_LOGIN_TIMEOUT, Duration::from_secs(30));
        assert_eq!(BRIDGE_LOGIN_VERIFY_TIMEOUT, Duration::from_secs(75));
        assert!(BRIDGE_LOGIN_TIMEOUT >= Duration::from_secs(20));
        assert!(BRIDGE_LOGIN_VERIFY_TIMEOUT >= Duration::from_secs(45));
    }

    #[tokio::test]
    async fn login_verify_timeout_is_a_transport_timeout_not_a_hang() {
        let app = Router::new().route(
            "/accounts/{id}/login/verify",
            post(|| async {
                tokio::time::sleep(Duration::from_millis(200)).await;
                Json(serde_json::json!({
                    "state": "connected",
                    "detail": "too late",
                    "credentials": {}
                }))
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = BridgeClient::new(&format!("http://{addr}"), "token").expect("client");
        let error = client
            .login_verify_account_with_timeout(
                Uuid::new_v4(),
                &AccountLoginVerifyRequest {
                    source: "snapchat".to_owned(),
                    credentials: serde_json::json!({}),
                    code: None,
                    password: None,
                    captcha: None,
                    cookies: None,
                    user_agent: None,
                    storage_state: None,
                },
                Duration::from_millis(30),
            )
            .await
            .expect_err("slow verify must time out");
        match &error {
            BridgeError::Transport(inner) => assert!(inner.is_timeout(), "{inner:?}"),
            other => panic!("unexpected error: {other:?}"),
        }
        let mapped: AppError = error.into();
        assert_eq!(mapped.status(), StatusCode::BAD_GATEWAY);
    }

    #[test]
    fn poll_too_old_keeps_410_and_reason() {
        let error = rejected(
            410,
            "poll_too_old",
            "This poll is too old to vote from here.",
        );
        assert_eq!(error.status(), StatusCode::GONE);
        assert_eq!(error.message(), "This poll is too old to vote from here.");
    }

    #[test]
    fn poll_secret_unavailable_keeps_409_and_code() {
        let error = rejected(
            409,
            "poll_secret_unavailable",
            "WhatsApp did not share this poll's message secret",
        );
        assert_eq!(error.status(), StatusCode::CONFLICT);
        assert_eq!(error.code(), "poll_secret_unavailable");
    }

    #[test]
    fn maps_bridge_rejections_to_real_client_statuses() {
        assert_eq!(
            rejected(409, "unsupported_capability", "no").status(),
            StatusCode::CONFLICT
        );
        assert_eq!(
            rejected(400, "bad_request", "unknown poll option").status(),
            StatusCode::BAD_REQUEST
        );
        assert_eq!(
            rejected(404, "not_found", "gone").status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            rejected(502, "internal_error", "x").status(),
            StatusCode::BAD_GATEWAY
        );
        assert_eq!(rejected(423, "locked", "x").status(), StatusCode::LOCKED);
        assert_eq!(
            rejected(401, "unauthorized", "x").status(),
            StatusCode::UNAUTHORIZED
        );
    }

    #[test]
    fn bare_status_keeps_gone() {
        let error: AppError = BridgeError::Status { status: 410 }.into();
        assert_eq!(error.status(), StatusCode::GONE);
    }

    #[test]
    fn mute_response_parsing_trusts_only_known_shapes() {
        let none = NotificationLevel::None;
        let mentions = NotificationLevel::Mentions;
        // Empty body and known legacy acknowledgements are accepted.
        assert_eq!(
            parse_mute_response("", none),
            MuteResult {
                applied: true,
                platform_mode: Some(none),
                reason: None
            }
        );
        assert_eq!(
            parse_mute_response("{\"ok\":true}", none),
            MuteResult {
                applied: true,
                platform_mode: Some(none),
                reason: None
            }
        );
        assert_eq!(
            parse_mute_response("{\"status\":\"ok\"}", none),
            MuteResult {
                applied: true,
                platform_mode: Some(none),
                reason: None
            }
        );
        assert_eq!(
            parse_mute_response("{\"ok\":true}", mentions),
            MuteResult {
                applied: false,
                platform_mode: None,
                reason: Some("mentions_only_unsupported".to_owned())
            }
        );
        // Structured envelopes keep their reported result.
        assert_eq!(
            parse_mute_response(
                "{\"status\":\"ok\",\"applied\":false,\"reason\":\"mentions_only_unsupported\"}",
                mentions
            ),
            MuteResult {
                applied: false,
                platform_mode: None,
                reason: Some("mentions_only_unsupported".to_owned())
            }
        );
        // Malformed, null, string, array and unknown JSON are never applied.
        for body in [
            "null",
            "\"ok\"",
            "[]",
            "not json",
            "{}",
            "{\"ok\":false}",
            "{\"status\":\"error\"}",
            "{\"unexpected\":true}",
            "{\"applied\":\"yes\"}",
        ] {
            let parsed = parse_mute_response(body, none);
            assert!(!parsed.applied, "body {body:?} must not apply");
            assert_eq!(
                parsed.reason.as_deref(),
                Some("bridge_bad_response"),
                "body {body:?}"
            );
        }
    }

    #[test]
    fn login_not_supported_stays_conflict() {
        let error = rejected(409, "login_not_supported", "x");
        assert_eq!(error.status(), StatusCode::CONFLICT);
        assert_eq!(error.code(), "login_not_supported");
    }

    #[derive(Debug, Default)]
    struct DirectoryCapture {
        queries: Vec<(String, HashMap<String, String>)>,
        directs: Vec<(String, serde_json::Value)>,
    }

    async fn mock_directory_bridge() -> (String, Arc<Mutex<DirectoryCapture>>) {
        let capture = Arc::new(Mutex::new(DirectoryCapture::default()));
        let query_sink_account = Arc::clone(&capture);
        let query_sink_session = Arc::clone(&capture);
        let direct_sink_account = Arc::clone(&capture);
        let direct_sink_session = Arc::clone(&capture);
        let app = Router::new()
            .route(
                "/accounts/{account}/directory/search",
                get(
                    move |Path(account): Path<String>,
                          Query(query): Query<HashMap<String, String>>| {
                        let sink = Arc::clone(&query_sink_account);
                        async move {
                            sink.lock()
                                .expect("capture")
                                .queries
                                .push((format!("account:{account}"), query));
                            Json(serde_json::json!({
                                "status": "ok",
                                "contacts": [{
                                    "remote_id": "alice@s.whatsapp.net",
                                    "user_id": "alice@s.whatsapp.net",
                                    "title": "Alice",
                                    "username": "alice",
                                    "phone": "+420777111222",
                                    "avatar_url": "https://cdn.example/a.jpg",
                                    "existing_chat": true
                                }]
                            }))
                        }
                    },
                ),
            )
            .route(
                "/sessions/{user}/directory/search",
                get(
                    move |Path(user): Path<String>,
                          Query(query): Query<HashMap<String, String>>| {
                        let sink = Arc::clone(&query_sink_session);
                        async move {
                            sink.lock()
                                .expect("capture")
                                .queries
                                .push((format!("session:{user}"), query));
                            Json(serde_json::json!({"status": "ok", "contacts": []}))
                        }
                    },
                ),
            )
            .route(
                "/accounts/{account}/chats/direct",
                post(
                    move |Path(account): Path<String>, Json(body): Json<serde_json::Value>| {
                        let sink = Arc::clone(&direct_sink_account);
                        async move {
                            sink.lock()
                                .expect("capture")
                                .directs
                                .push((format!("account:{account}"), body));
                            Json(serde_json::json!({
                                "status": "ok",
                                "chat": {
                                    "remote_id": "thread-1",
                                    "title": "Alice",
                                    "username": "alice",
                                    "avatar_url": "https://cdn.example/a.jpg"
                                },
                                "created": true,
                                "needs_send": true
                            }))
                        }
                    },
                ),
            )
            .route(
                "/sessions/{user}/chats/direct",
                post(
                    move |Path(user): Path<String>, Json(body): Json<serde_json::Value>| {
                        let sink = Arc::clone(&direct_sink_session);
                        async move {
                            sink.lock()
                                .expect("capture")
                                .directs
                                .push((format!("session:{user}"), body));
                            Json(serde_json::json!({
                                "status": "ok",
                                "chat": {"remote_id": "420777111222@s.whatsapp.net", "title": "Alice"},
                                "created": false
                            }))
                        }
                    },
                ),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        (format!("http://{addr}"), capture)
    }

    #[tokio::test]
    async fn directory_and_direct_chat_client_use_bridge_contract() {
        let (url, capture) = mock_directory_bridge().await;
        let client = BridgeClient::new(&url, "secret-token").expect("client");
        let account_id = Uuid::new_v4();
        let user_id = Uuid::new_v4();

        let contacts = client
            .directory_search_account(account_id, "alice", 7)
            .await
            .expect("account search");
        assert_eq!(contacts.len(), 1);
        assert_eq!(
            contacts[0].remote_id.as_deref(),
            Some("alice@s.whatsapp.net")
        );
        assert_eq!(contacts[0].title, "Alice");
        assert_eq!(contacts[0].existing_chat, Some(true));
        assert!(contacts[0].thread_id.is_none());

        let session_contacts = client
            .directory_search_session(user_id, "bob", 5)
            .await
            .expect("session search");
        assert!(session_contacts.is_empty());

        let request = BridgeDirectChatRequest {
            remote_id: None,
            user_id: None,
            username: Some("alice".to_owned()),
            phone: None,
            title: Some("Alice".to_owned()),
        };
        let response = client
            .direct_chat_account(account_id, &request)
            .await
            .expect("direct");
        assert_eq!(response.chat.remote_id, "thread-1");
        assert_eq!(response.chat.title, "Alice");
        assert!(response.created);
        assert_eq!(response.needs_send, Some(true));

        let session_response = client
            .direct_chat_session(user_id, &request)
            .await
            .expect("session direct");
        assert_eq!(
            session_response.chat.remote_id,
            "420777111222@s.whatsapp.net"
        );
        assert!(!session_response.created);

        let captured = capture.lock().expect("capture");
        assert_eq!(captured.queries.len(), 2);
        assert_eq!(captured.queries[0].0, format!("account:{account_id}"));
        assert_eq!(
            captured.queries[0].1.get("q").map(String::as_str),
            Some("alice")
        );
        assert_eq!(
            captured.queries[0].1.get("limit").map(String::as_str),
            Some("7")
        );
        assert_eq!(captured.queries[1].0, format!("session:{user_id}"));
        assert_eq!(captured.directs.len(), 2);
        assert_eq!(captured.directs[0].0, format!("account:{account_id}"));
        assert_eq!(captured.directs[0].1["username"], "alice");
        assert_eq!(captured.directs[0].1["title"], "Alice");
        assert!(captured.directs[0].1.get("phone").is_none());
        assert_eq!(captured.directs[1].0, format!("session:{user_id}"));
    }

    #[tokio::test]
    async fn directory_and_direct_chat_errors_keep_bridge_codes() {
        let app = Router::new()
            .route(
                "/accounts/{account}/directory/search",
                get(|| async {
                    (
                        StatusCode::TOO_MANY_REQUESTS,
                        Json(serde_json::json!({
                            "error": {"code": "rate_limited", "message": "slow down"}
                        })),
                    )
                }),
            )
            .route(
                "/accounts/{account}/chats/direct",
                post(|| async {
                    (
                        StatusCode::NOT_IMPLEMENTED,
                        Json(serde_json::json!({
                            "error": {"code": "unsupported_source", "message": "no people API"}
                        })),
                    )
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = BridgeClient::new(&format!("http://{addr}"), "token").expect("client");
        let account_id = Uuid::new_v4();
        let search_error = client
            .directory_search_account(account_id, "x", 10)
            .await
            .expect_err("rate limited");
        match search_error {
            BridgeError::Rejected {
                status,
                code,
                message,
            } => {
                assert_eq!(status, 429);
                assert_eq!(code.as_deref(), Some("rate_limited"));
                assert_eq!(message.as_deref(), Some("slow down"));
            }
            other => panic!("unexpected error: {other:?}"),
        }
        let direct_error = client
            .direct_chat_account(account_id, &BridgeDirectChatRequest::default())
            .await
            .expect_err("unsupported");
        match direct_error {
            BridgeError::Rejected {
                status,
                code,
                message,
            } => {
                assert_eq!(status, 501);
                assert_eq!(code.as_deref(), Some("unsupported_source"));
                assert_eq!(message.as_deref(), Some("no people API"));
            }
            other => panic!("unexpected error: {other:?}"),
        }
    }

    #[tokio::test]
    async fn profile_picture_distinguishes_null_ok_and_transient_bridge_errors() {
        let app = Router::new()
            .route(
                "/sessions/{user}/profile-picture",
                get(|Query(query): Query<HashMap<String, String>>| async move {
                    let remote_id = query.get("remote_id").cloned().unwrap_or_default();
                    match remote_id.as_str() {
                        "null" => (
                            StatusCode::OK,
                            Json(serde_json::json!({"remote_id": remote_id, "url": null})),
                        )
                            .into_response(),
                        "empty" => (
                            StatusCode::OK,
                            Json(serde_json::json!({"remote_id": remote_id, "url": "  "})),
                        )
                            .into_response(),
                        "spaced" => (
                            StatusCode::OK,
                            Json(serde_json::json!({
                                "remote_id": remote_id,
                                "url": "  https://cdn.example/trimmed.jpg  "
                            })),
                        )
                            .into_response(),
                        "ok" => (
                            StatusCode::OK,
                            Json(serde_json::json!({
                                "remote_id": remote_id,
                                "url": "https://cdn.example/a.jpg"
                            })),
                        )
                            .into_response(),
                        "rate" => (
                            StatusCode::TOO_MANY_REQUESTS,
                            Json(serde_json::json!({
                                "error": {"code": "rate_limited", "message": "slow down"}
                            })),
                        )
                            .into_response(),
                        "rate-bare" => StatusCode::TOO_MANY_REQUESTS.into_response(),
                        _ => (
                            StatusCode::BAD_GATEWAY,
                            Json(serde_json::json!({
                                "error": {"code": "bridge_unavailable", "message": "offline"}
                            })),
                        )
                            .into_response(),
                    }
                }),
            )
            .route(
                "/accounts/{account}/profile-picture",
                get(|Query(query): Query<HashMap<String, String>>| async move {
                    let remote_id = query.get("remote_id").cloned().unwrap_or_default();
                    if remote_id == "rate" {
                        return (
                            StatusCode::TOO_MANY_REQUESTS,
                            Json(serde_json::json!({
                                "error": {"code": "rate_limited", "message": "slow down"}
                            })),
                        )
                            .into_response();
                    }
                    (
                        StatusCode::OK,
                        Json(serde_json::json!({"remote_id": remote_id, "url": null})),
                    )
                        .into_response()
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = BridgeClient::new(&format!("http://{addr}"), "token").expect("client");
        let user_id = Uuid::new_v4();
        assert_eq!(
            client.profile_picture(user_id, "null").await.expect("null"),
            None
        );
        assert_eq!(
            client
                .profile_picture(user_id, "empty")
                .await
                .expect("empty"),
            None
        );
        assert_eq!(
            client
                .profile_picture(user_id, "ok")
                .await
                .expect("ok")
                .as_deref(),
            Some("https://cdn.example/a.jpg")
        );
        assert_eq!(
            client
                .profile_picture(user_id, "spaced")
                .await
                .expect("spaced")
                .as_deref(),
            Some("https://cdn.example/trimmed.jpg")
        );
        let rate = client
            .profile_picture(user_id, "rate")
            .await
            .expect_err("rate limited must be an error");
        match &rate {
            BridgeError::Rejected {
                status,
                code,
                message,
            } => {
                assert_eq!(*status, 429);
                assert_eq!(code.as_deref(), Some("rate_limited"));
                assert_eq!(message.as_deref(), Some("slow down"));
            }
            other => panic!("unexpected error: {other:?}"),
        }
        let rate_app: AppError = rate.into();
        assert_eq!(rate_app.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(rate_app.code(), "rate_limited");

        // A proxy 429 without the bridge's JSON envelope still maps to
        // rate_limited rather than a generic bad_gateway.
        let bare_rate = client
            .profile_picture(user_id, "rate-bare")
            .await
            .expect_err("bare 429 must be an error");
        assert!(matches!(bare_rate, BridgeError::Status { status: 429 }));
        let bare_rate_app: AppError = bare_rate.into();
        assert_eq!(bare_rate_app.status(), StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(bare_rate_app.code(), "rate_limited");

        let unavailable = client
            .profile_picture(user_id, "unavailable")
            .await
            .expect_err("502 must be an error");
        match &unavailable {
            BridgeError::Rejected {
                status,
                code,
                message,
            } => {
                assert_eq!(*status, 502);
                assert_eq!(code.as_deref(), Some("bridge_unavailable"));
                assert_eq!(message.as_deref(), Some("offline"));
            }
            other => panic!("unexpected error: {other:?}"),
        }
        let unavailable_app: AppError = unavailable.into();
        assert_eq!(unavailable_app.status(), StatusCode::BAD_GATEWAY);

        let account_id = Uuid::new_v4();
        assert_eq!(
            client
                .profile_picture_account(account_id, "null")
                .await
                .expect("account null"),
            None
        );
        let account_rate = client
            .profile_picture_account(account_id, "rate")
            .await
            .expect_err("account rate limited");
        assert!(matches!(
            account_rate,
            BridgeError::Rejected { status: 429, .. }
        ));
    }

    #[tokio::test]
    async fn pin_calls_use_legacy_and_account_routes_with_the_documented_payload() {
        let captured: Arc<Mutex<Vec<(String, Value)>>> = Arc::new(Default::default());
        let mut app = Router::new();
        for path in ["/sessions/{user}/messages/pin", "/accounts/{account}/pin"] {
            let sink = Arc::clone(&captured);
            app = app.route(
                path,
                post(move |Json(body): Json<Value>| {
                    let sink = Arc::clone(&sink);
                    async move {
                        sink.lock().expect("capture").push((path.to_owned(), body));
                        StatusCode::OK
                    }
                }),
            );
        }
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        let client = BridgeClient::new(&format!("http://{addr}"), "token").expect("client");
        let user_id = Uuid::new_v4();
        let account_id = Uuid::new_v4();
        client
            .pin(
                user_id,
                "120363@g.us",
                "msg-1",
                true,
                604_800,
                Some("420@s.whatsapp.net"),
                false,
            )
            .await
            .expect("legacy pin");
        client
            .pin_account(
                account_id,
                "120363@g.us",
                "msg-1",
                false,
                86_400,
                None,
                true,
            )
            .await
            .expect("account pin");
        let calls = captured.lock().expect("capture").clone();
        assert_eq!(calls.len(), 2, "{calls:?}");
        assert!(calls[0].0.contains("/sessions/"));
        assert_eq!(calls[0].1["remote_id"], "120363@g.us");
        assert_eq!(calls[0].1["message_remote_id"], "msg-1");
        assert_eq!(calls[0].1["pinned"], true);
        assert_eq!(calls[0].1["duration_seconds"], 604_800);
        assert_eq!(calls[0].1["sender_remote_id"], "420@s.whatsapp.net");
        assert_eq!(calls[0].1["from_me"], false);
        assert!(calls[1].0.contains("/accounts/"));
        assert_eq!(calls[1].1["pinned"], false);
        assert_eq!(calls[1].1["duration_seconds"], 86_400);
        assert!(calls[1].1.get("sender_remote_id").is_none());
        assert_eq!(calls[1].1["from_me"], true);
    }

    #[test]
    fn bridge_pairing_parser_accepts_flat_and_nested_fields() {
        let status: BridgeStatus = serde_json::from_value(serde_json::json!({
            "state": "pairing",
            "pairing_phase": "code_ready",
            "pairing_code": "FLAT2345",
            "pairing_phone_number": "420777123456",
            "pairing_expires_at": "2027-01-01T00:01:00Z",
            "deviceName": "Android (ppipac)",
            "linkedLabel": "Phone",
            "retryable": false
        }))
        .expect("status");
        let pairing = BridgePairing::from_status(&status).expect("pairing");
        assert_eq!(pairing.phase.as_deref(), Some("code_ready"));
        assert_eq!(pairing.code.as_deref(), Some("FLAT2345"));
        assert_eq!(pairing.phone_number.as_deref(), Some("420777123456"));
        assert_eq!(pairing.expires_at.as_deref(), Some("2027-01-01T00:01:00Z"));
        assert_eq!(pairing.device_name.as_deref(), Some("Android (ppipac)"));
        assert_eq!(pairing.linked_device_name.as_deref(), Some("Phone"));
        assert_eq!(pairing.retryable, Some(false));

        let nested: BridgeStatus = serde_json::from_value(serde_json::json!({
            "state": "error",
            "last_error": null,
            "updated_at": "2027-01-01T00:00:00Z",
            "pairing": {
                "status": "failed",
                "error": {
                    "code": "pairing_expired",
                    "message": "The pairing code expired."
                },
                "linkedDeviceName": "Phone"
            }
        }))
        .expect("status");
        let pairing = BridgePairing::from_status(&nested).expect("pairing");
        assert_eq!(pairing.phase.as_deref(), Some("failed"));
        assert_eq!(pairing.error_code.as_deref(), Some("pairing_expired"));
        assert_eq!(
            pairing.error_message.as_deref(),
            Some("The pairing code expired.")
        );
        assert_eq!(pairing.linked_device_name.as_deref(), Some("Phone"));

        let standalone = BridgePairing::from_json(&serde_json::json!({
            "data": {
                "state": "pairing",
                "pairingCode": "CAME5678",
                "expiresAt": "2027-01-01T00:01:00Z"
            }
        }))
        .expect("standalone");
        assert_eq!(standalone.code.as_deref(), Some("CAME5678"));
        assert_eq!(
            standalone.expires_at.as_deref(),
            Some("2027-01-01T00:01:00Z")
        );
    }
}
