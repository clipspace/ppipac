//! JSON contract types shared by every Orbit backend route.
//!
//! **Wire budget:** the API is designed for slow mobile links. JSON is always
//! serialized compact (no pretty printing), `Option` fields are omitted when
//! `None`, empty optional collections are omitted, list endpoints default to
//! 10–20 items (40 for chat history) and cap `limit` at 100. Typical compressed
//! page budgets (see `scripts/curl-perf.sh`): feed/chats page <= 8 KiB gzip,
//! messages page (40) <= 12 KiB gzip, search <= 8 KiB gzip, single media
//! metadata <= 1 KiB. Response compression and ETags are applied centrally in
//! `cache.rs`; static files are served with immutable caching in `static_files.rs`.

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value;

pub const DEFAULT_PAGE_LIMIT: usize = 10;
pub const CHAT_PAGE_LIMIT: usize = 20;
pub const MESSAGE_PAGE_LIMIT: usize = 40;
pub const THREAD_PAGE_LIMIT: usize = 20;
pub const MAX_PAGE_LIMIT: usize = 100;
pub const API_BASE: &str = "/api/v1";

// ---------------------------------------------------------------------------
// Users & profiles
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: String,
    pub name: String,
    pub handle: String,
    pub initials: String,
    pub color_key: u8,
    pub bio: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub followers: u32,
    pub following: u32,
    pub online: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_seen_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateMeRequest {
    #[serde(alias = "displayName")]
    pub name: Option<String>,
    pub handle: Option<String>,
    pub bio: Option<String>,
    pub color_key: Option<u8>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FollowResponse {
    pub user: User,
    pub following: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UsersResponse {
    pub items: Vec<User>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoUsersResponse {
    pub items: Vec<User>,
    /// Static showcase-only credential shared by every demo account.
    pub demo_password: String,
}

// ---------------------------------------------------------------------------
// Settings, privacy, backup
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BubbleDensity {
    Comfortable,
    Compact,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub theme: Theme,
    pub bubble_density: BubbleDensity,
    pub reduce_motion: bool,
    pub notifications_push: bool,
    pub notifications_sounds: bool,
    pub notifications_previews: bool,
    pub auto_download_media: bool,
    pub save_to_gallery: bool,
    pub show_read_receipts: bool,
    pub show_online_status: bool,
    pub private_account: bool,
    pub allow_message_requests: bool,
    pub language: String,
    pub backup_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_last_at: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub blocked_users: Vec<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            bubble_density: BubbleDensity::Comfortable,
            reduce_motion: false,
            notifications_push: true,
            notifications_sounds: true,
            notifications_previews: true,
            auto_download_media: true,
            save_to_gallery: true,
            show_read_receipts: true,
            show_online_status: true,
            private_account: false,
            allow_message_requests: true,
            language: "en".to_string(),
            backup_enabled: true,
            backup_last_at: None,
            blocked_users: Vec::new(),
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SettingsPatch {
    pub theme: Option<Theme>,
    pub bubble_density: Option<BubbleDensity>,
    pub reduce_motion: Option<bool>,
    pub notifications_push: Option<bool>,
    pub notifications_sounds: Option<bool>,
    pub notifications_previews: Option<bool>,
    pub auto_download_media: Option<bool>,
    pub save_to_gallery: Option<bool>,
    pub show_read_receipts: Option<bool>,
    pub show_online_status: Option<bool>,
    pub private_account: Option<bool>,
    pub allow_message_requests: Option<bool>,
    pub language: Option<String>,
    pub backup_enabled: Option<bool>,
    pub blocked_users: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrivacySettings {
    pub show_read_receipts: bool,
    pub show_online_status: bool,
    pub private_account: bool,
    pub allow_message_requests: bool,
    pub blocked_users: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResponse {
    pub ok: bool,
    pub backed_up_at: DateTime<Utc>,
    pub size_bytes: u64,
    pub includes: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupStatusResponse {
    pub backup_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub backup_last_at: Option<DateTime<Utc>>,
    pub includes: Vec<String>,
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LoginRequest {
    pub identifier: Option<String>,
    pub email: Option<String>,
    pub handle: Option<String>,
    pub username: Option<String>,
    pub login: Option<String>,
    pub password: String,
}

impl LoginRequest {
    pub fn identifier(&self) -> Option<&str> {
        [
            self.identifier.as_deref(),
            self.email.as_deref(),
            self.handle.as_deref(),
            self.username.as_deref(),
            self.login.as_deref(),
        ]
        .into_iter()
        .flatten()
        .map(str::trim)
        .find(|value| !value.is_empty())
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegisterRequest {
    pub name: String,
    pub handle: String,
    pub email: String,
    pub password: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RefreshRequest {
    #[serde(alias = "refresh_token")]
    pub refresh_token: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LogoutRequest {
    #[serde(alias = "refresh_token")]
    pub refresh_token: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthResponse {
    pub access_token: String,
    pub refresh_token: String,
    pub token_type: String,
    pub expires_in: i64,
    /// Access-token expiry.
    pub expires_at: DateTime<Utc>,
    pub refresh_expires_at: DateTime<Utc>,
    /// Convenience alias for `accessToken`.
    pub token: String,
    pub user: User,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionResponse {
    pub authenticated: bool,
    pub user: User,
    pub expires_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WsTicketResponse {
    pub ticket: String,
    pub expires_at: DateTime<Utc>,
    pub expires_in: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct OkResponse {
    pub ok: bool,
}

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaKind {
    Image,
    Video,
    Audio,
    File,
}

/// Media metadata. Audio assets (including voice notes) carry `durMs` and a
/// compact `waveform` array (0–100 relative bar heights, 28–64 bars).
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Media {
    pub id: String,
    pub kind: MediaKind,
    /// Served bytes: `/api/v1/media/{id}`.
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    pub width: u32,
    pub height: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dur_ms: Option<u64>,
    pub alt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waveform: Option<Vec<u8>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaListResponse {
    pub items: Vec<Media>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct MediaQuery {
    pub kind: Option<MediaKind>,
    #[serde(alias = "chat_id")]
    pub chat_id: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct GalleryQuery {
    pub kind: Option<MediaKind>,
    #[serde(alias = "chat_id")]
    pub chat_id: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

// ---------------------------------------------------------------------------
// Feed, posts, comments
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Comment {
    pub id: String,
    pub author_id: String,
    pub body: String,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reel_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Post {
    pub id: String,
    pub author_id: String,
    pub media: Vec<Media>,
    pub caption: String,
    pub likes: u32,
    pub liked: bool,
    pub comments: u32,
    pub saved: bool,
    pub created_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
}

/// Consistent cursor page: `{items, nextCursor}`. `nextCursor` is an opaque id
/// token to pass back as `?cursor=`; `null` means the end was reached.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageResponse<T> {
    pub items: Vec<T>,
    pub next_cursor: Option<String>,
}

pub type PostsPage = PageResponse<Post>;
pub type ReelsPage = PageResponse<Reel>;
pub type CommentsPage = PageResponse<Comment>;
pub type MessagesPage = PageResponse<Message>;
pub type ChatsPage = PageResponse<Chat>;
pub type MediaPage = PageResponse<Media>;
pub type ChannelsPage = PageResponse<Channel>;
pub type MentionsPage = PageResponse<MentionItem>;

#[derive(Clone, Debug, Default, Deserialize)]
pub struct PageQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct FeedQuery {
    pub tab: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCommentRequest {
    #[serde(alias = "text")]
    pub body: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreatePostRequest {
    #[serde(default)]
    pub caption: String,
    pub media_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostLikeResponse {
    pub post: Post,
    pub liked: bool,
    pub likes: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostSaveResponse {
    pub post: Post,
    pub saved: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostShareResponse {
    pub post: Post,
    pub shares: u32,
    pub url: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct SavedQuery {
    #[serde(rename = "type")]
    pub saved_type: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

// ---------------------------------------------------------------------------
// Stories
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryItem {
    pub id: String,
    pub kind: MediaKind,
    pub src: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poster: Option<String>,
    pub dur_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub caption: Option<String>,
    pub seen: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reactions: Vec<Reaction>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Story {
    pub id: String,
    pub user_id: String,
    pub items: Vec<StoryItem>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StoriesResponse {
    pub items: Vec<Story>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StorySeenRequest {
    pub item_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StorySeenResponse {
    pub story_id: String,
    pub item_id: String,
    pub seen: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateStoryItemRequest {
    pub media_id: String,
    pub caption: Option<String>,
    pub dur_ms: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateStoryRequest {
    pub items: Vec<CreateStoryItemRequest>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct StoryRef {
    pub story_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub item_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoryReactionRequest {
    pub emoji: String,
    pub item_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoryReactionResponse {
    pub story_id: String,
    pub item_id: String,
    pub reactions: Vec<Reaction>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StoryReplyRequest {
    pub chat_id: Option<String>,
    pub item_id: Option<String>,
    pub body: String,
    pub client_id: Option<String>,
}

// ---------------------------------------------------------------------------
// Reels
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reel {
    pub id: String,
    pub author_id: String,
    pub src: String,
    pub poster: String,
    pub caption: String,
    pub audio: String,
    pub likes: u32,
    pub liked: bool,
    pub comments: u32,
    pub shares: u32,
    pub saved: bool,
    pub dur_ms: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateReelRequest {
    pub media_id: String,
    #[serde(default)]
    pub caption: String,
    pub audio: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReelLikeResponse {
    pub reel: Reel,
    pub liked: bool,
    pub likes: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReelSaveResponse {
    pub reel: Reel,
    pub saved: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReelShareResponse {
    pub reel: Reel,
    pub shares: u32,
    pub url: String,
}

// ---------------------------------------------------------------------------
// Polls
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PollOption {
    pub id: String,
    pub label: String,
    pub votes: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Poll {
    pub id: String,
    pub question: String,
    pub options: Vec<PollOption>,
    pub multiple: bool,
    pub my_votes: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub closes_at: Option<DateTime<Utc>>,
    pub closed: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PollsResponse {
    pub items: Vec<Poll>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct PollsQuery {
    #[serde(rename = "chatId", alias = "chat_id")]
    pub chat_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(untagged)]
pub enum PollOptionInput {
    Text(String),
    Object {
        label: Option<String>,
        text: Option<String>,
    },
}

impl PollOptionInput {
    pub fn as_label(&self) -> Option<&str> {
        match self {
            PollOptionInput::Text(value) => Some(value.as_str()),
            PollOptionInput::Object { label, text } => label.as_deref().or(text.as_deref()),
        }
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreatePollRequest {
    pub chat_id: Option<String>,
    pub question: String,
    pub options: Vec<PollOptionInput>,
    #[serde(default)]
    pub multiple: bool,
    pub closes_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VotePollRequest {
    #[serde(alias = "option_ids")]
    pub option_ids: Vec<String>,
}

// ---------------------------------------------------------------------------
// Chats & messages
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ChatKind {
    Dm,
    Group,
    Channel,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MessageKind {
    Text,
    Image,
    Album,
    Reel,
    Video,
    Voice,
    Poll,
    StoryReply,
    Deleted,
    Location,
    Contact,
    File,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MessageStatus {
    Sending,
    Sent,
    Delivered,
    Read,
    Failed,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PreviewKind {
    Text,
    Media,
    Voice,
    Poll,
    Draft,
    Outbox,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatCapabilities {
    pub send: bool,
    pub edit: bool,
    pub delete: bool,
    pub react: bool,
    pub poll: bool,
    pub vote: bool,
    pub call: bool,
    pub story: bool,
    pub media: bool,
}

impl Default for ChatCapabilities {
    fn default() -> Self {
        Self {
            send: true,
            edit: true,
            delete: true,
            react: true,
            poll: true,
            vote: true,
            call: true,
            story: true,
            media: true,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Chat {
    pub id: String,
    pub kind: ChatKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub members: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar: Option<String>,
    pub pinned: bool,
    pub muted: bool,
    pub unread: u32,
    pub last_message_at: DateTime<Utc>,
    pub preview: String,
    pub preview_kind: PreviewKind,
    pub capabilities: ChatCapabilities,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub disappearing_ttl_seconds: Option<u64>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ChatsQuery {
    pub filter: Option<String>,
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatchChatRequest {
    pub pinned: Option<bool>,
    pub muted: Option<bool>,
    pub archived: Option<bool>,
    pub unread: Option<bool>,
    /// 0 disables disappearing messages; otherwise TTL in seconds (1..=2592000).
    pub disappearing_ttl_seconds: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateChatRequest {
    pub kind: ChatKind,
    pub member_ids: Vec<String>,
    pub title: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Reaction {
    pub emoji: String,
    pub user_ids: Vec<String>,
    pub me: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReplyPreview {
    pub id: String,
    pub author_id: String,
    pub body: String,
    pub kind: MessageKind,
}

/// Location metadata. Static shares have `live=false, active=false`; live
/// shares have `live=true, active=true`, a `sharingId`, and an `expiresAt`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocationData {
    pub lat: f64,
    pub lng: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    pub live: bool,
    pub active: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sharing_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accuracy_meters: Option<f64>,
    pub updated_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocationInput {
    pub lat: f64,
    pub lng: f64,
    pub label: Option<String>,
    pub address: Option<String>,
    #[serde(default)]
    pub live: bool,
    pub accuracy_meters: Option<f64>,
    /// Live-sharing duration in minutes (default 30, clamped to 1..=480).
    pub duration_minutes: Option<u32>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocationUpdateRequest {
    pub lat: f64,
    pub lng: f64,
    pub accuracy_meters: Option<f64>,
    pub label: Option<String>,
    pub address: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocationShareResponse {
    pub sharing_id: String,
    pub chat_id: String,
    pub message_id: String,
    pub location: LocationData,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ContactCard {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_id: Option<String>,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub handle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub phone: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    pub initials: String,
    pub color_key: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub avatar_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactsResponse {
    pub items: Vec<ContactCard>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ContactInput {
    pub user_id: Option<String>,
    pub handle: Option<String>,
    pub name: Option<String>,
    pub phone: Option<String>,
    pub email: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrResponse {
    pub user_id: String,
    pub name: String,
    pub handle: String,
    pub payload: String,
    pub qr_url: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: String,
    pub client_id: String,
    pub chat_id: String,
    pub author_id: String,
    pub body: String,
    pub kind: MessageKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reply_to: Option<ReplyPreview>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<Vec<Media>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub poll: Option<Poll>,
    pub reactions: Vec<Reaction>,
    pub status: MessageStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub edited_at: Option<DateTime<Utc>>,
    pub sent_at: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_root_id: Option<String>,
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub reply_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_reply_at: Option<DateTime<Utc>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub mentions: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<LocationData>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub contact: Option<ContactCard>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub story: Option<StoryRef>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub pinned: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub forwarded_from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<DateTime<Utc>>,
}

fn is_false(value: &bool) -> bool {
    !*value
}

fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SendMessageRequest {
    pub client_id: Option<String>,
    pub body: Option<String>,
    pub kind: Option<MessageKind>,
    pub reply_to: Option<String>,
    /// Channel threads only: top-level message id that owns the thread.
    pub thread_root_id: Option<String>,
    pub media_ids: Option<Vec<String>>,
    pub poll: Option<PollInput>,
    pub location: Option<LocationInput>,
    pub contact: Option<ContactInput>,
    pub story_id: Option<String>,
    pub story_item_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ForwardMessageRequest {
    pub chat_id: String,
    pub client_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessagePinResponse {
    pub message_id: String,
    pub pinned: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageSaveResponse {
    pub message_id: String,
    pub saved: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PollInput {
    pub question: String,
    pub options: Vec<PollOptionInput>,
    #[serde(default)]
    pub multiple: bool,
    pub closes_at: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditMessageRequest {
    pub body: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReactRequest {
    pub emoji: String,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct DeleteMessageQuery {
    #[serde(rename = "for")]
    pub scope: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedMessageResponse {
    pub ok: bool,
    pub id: String,
    pub chat_id: String,
    #[serde(rename = "for")]
    pub scope: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<Message>,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct MessagesQuery {
    pub limit: Option<usize>,
    pub cursor: Option<String>,
    #[serde(rename = "before")]
    pub cursor_alias: Option<String>,
}

impl MessagesQuery {
    pub fn effective_cursor(&self) -> Option<&str> {
        self.cursor
            .as_deref()
            .or(self.cursor_alias.as_deref())
            .map(str::trim)
            .filter(|value| !value.is_empty())
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadRequest {
    pub up_to: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadResponse {
    pub chat_id: String,
    pub up_to: Option<String>,
    pub unread: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TypingResponse {
    pub chat_id: String,
    pub user_id: String,
    pub until: DateTime<Utc>,
}

// ---------------------------------------------------------------------------
// Slack-like channels & threads
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    pub id: String,
    pub name: String,
    pub topic: String,
    pub members: Vec<String>,
    pub member_count: u32,
    pub joined: bool,
    pub unread: u32,
    pub mentions: u32,
    pub pinned: bool,
    pub saved: bool,
    pub muted: bool,
    pub last_message_at: DateTime<Utc>,
    pub preview: String,
    pub preview_kind: PreviewKind,
    pub capabilities: ChatCapabilities,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct ChannelsQuery {
    pub q: Option<String>,
    pub joined: Option<bool>,
    pub limit: Option<usize>,
    pub cursor: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateChannelRequest {
    pub name: String,
    pub topic: Option<String>,
    pub member_ids: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PatchChannelRequest {
    pub topic: Option<String>,
    pub pinned: Option<bool>,
    pub saved: Option<bool>,
    pub muted: Option<bool>,
    pub member_ids: Option<Vec<String>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThreadResponse {
    pub root: Message,
    pub replies: Vec<Message>,
    pub next_cursor: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MentionItem {
    pub channel_id: String,
    pub channel_name: String,
    pub message: Message,
}

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CallDir {
    In,
    Out,
    Missed,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CallState {
    Ringing,
    Connecting,
    Active,
    Ended,
    Failed,
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum CallLogState {
    Ended,
    Missed,
    Failed,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CallLog {
    pub id: String,
    pub chat_id: String,
    pub user_id: String,
    pub dir: CallDir,
    pub state: CallLogState,
    pub started_at: DateTime<Utc>,
    pub dur_sec: u32,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Call {
    pub id: String,
    pub chat_id: String,
    pub peer_id: String,
    pub dir: CallDir,
    pub state: CallState,
    pub started_at: DateTime<Utc>,
    pub dur_sec: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub invitees: Vec<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InviteCallRequest {
    pub user_ids: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct CallLogResponse {
    pub items: Vec<CallLog>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateCallRequest {
    pub chat_id: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IceServer {
    pub urls: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IceResponse {
    pub ice_servers: Vec<IceServer>,
    pub ttl_seconds: u32,
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Deserialize)]
pub struct SearchQuery {
    pub q: Option<String>,
    pub types: Option<String>,
    pub limit: Option<usize>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResponse {
    pub people: Vec<User>,
    pub chats: Vec<Chat>,
    pub posts: Vec<Post>,
    pub reels: Vec<Reel>,
    pub messages: Vec<Message>,
    pub channels: Vec<Channel>,
}

// ---------------------------------------------------------------------------
// Realtime events
// ---------------------------------------------------------------------------

/// WebSocket / SSE / sync envelope from the Orbit realtime contract:
/// `{seq, type, ts, chatId?, data}`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RealtimeEvent {
    pub seq: u64,
    #[serde(rename = "type")]
    pub event_type: String,
    pub ts: DateTime<Utc>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub chat_id: Option<String>,
    pub data: Value,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResponse {
    pub events: Vec<RealtimeEvent>,
    pub latest_seq: u64,
    pub has_more: bool,
    pub sync_required: bool,
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct SyncQuery {
    pub since: Option<u64>,
}

// ---------------------------------------------------------------------------
// Health
// ---------------------------------------------------------------------------

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthResponse {
    pub status: String,
    pub service: String,
    pub version: String,
    pub time: DateTime<Utc>,
    pub uptime_seconds: u64,
    pub open_demo_mode: bool,
    pub ws_path: String,
    pub api_base: String,
}

pub fn normalize_limit(
    limit: Option<usize>,
    default: usize,
) -> Result<usize, crate::error::ApiError> {
    match limit {
        None => Ok(default.min(MAX_PAGE_LIMIT)),
        Some(0) => Err(crate::error::ApiError::validation(
            "limit must be between 1 and 100",
        )),
        Some(value) if value > MAX_PAGE_LIMIT => Err(crate::error::ApiError::validation(
            "limit must be between 1 and 100",
        )),
        Some(value) => Ok(value),
    }
}
