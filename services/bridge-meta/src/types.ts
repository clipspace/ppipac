/**
 * Internal protocol types shared by the HTTP routes, session manager, and
 * adapters. All wire objects use snake_case so they can be serialized directly.
 */

export const SERVICE_NAME = "bridge-meta";
export const SERVICE_VERSION = "0.1.0";

export type MetaSource = "facebook" | "instagram";

export type ConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

export interface Capabilities {
  text: boolean;
  media: boolean;
  attachments: boolean;
  reactions: boolean;
  replies: boolean;
  threads: boolean;
  edits: boolean;
  deletes: boolean;
  native_polls: boolean;
  /** Whether a native poll can be created (IG user sessions can only read/vote). */
  native_poll_create: boolean;
  local_polls: boolean;
  /** Whether media and text can be sent together in one network message. */
  media_captions: boolean;
  read_receipts: boolean;
  typing: boolean;
  presence: boolean;
  voice: boolean;
  stickers: boolean;
  mentions: boolean;
  /** Open a 1:1 direct chat with a group message's sender (WhatsApp only). */
  private_reply: boolean;
}

export interface MetaCredentials {
  /** ppipac user that owns the account. Supplied at start when available. */
  user_id: string | null;
  /**
   * `bot` is the Graph API integration (Page/Instagram professional account).
   * `user` signs in as the person's own account through the private mobile
   * API, like Beeper. Missing mode means `bot` for older stored accounts.
   */
  mode: "bot" | "user";
  /** Instagram login name for `user` mode. */
  username: string | null;
  /** Instagram password. Required until the server has stored a session. */
  password: string | null;
  /** Serialized `instagram-private-api` state (cookies + device). */
  session: string | null;
  /**
   * Server-managed monotonic generation of the stored credentials. Incremented
   * on every login and persisted session rotation; used for CAS updates and to
   * tell a rotated-session push from a genuinely new login.
   */
  credentials_version: number;
  app_id: string | null;
  app_secret: string;
  verify_token: string;
  page_id: string | null;
  page_access_token: string | null;
  ig_user_id: string | null;
  access_token: string | null;
  graph_api_version: string | null;
  graph_base_url: string | null;
  display_name: string | null;
  resolve_profiles: boolean;
}

export interface StartRequest {
  source: MetaSource;
  user_id: string | null;
  event_url: string;
  internal_base_url: string;
  credentials: MetaCredentials;
}

export interface MetaStatus {
  state: ConnectionState;
  connected: boolean;
  source: MetaSource | null;
  remote_account_id: string | null;
  display_name: string | null;
  last_error: string | null;
  /** Stable machine reason for `last_error` (login_required, checkpoint_required, ...). */
  last_error_code?: string;
  capabilities: Capabilities | null;
  updated_at: string;
}

/* ------------------------------------------------------------------------- */
/* Send / mutation requests                                                  */
/* ------------------------------------------------------------------------- */

export type MediaKind = "image" | "video" | "audio" | "voice" | "document" | "sticker";

export interface SendMediaInput {
  id: string;
  kind: MediaKind;
  mime_type: string;
  file_name: string | null;
  view_once: boolean;
  /** True when an audio attachment is a push-to-talk voice note. */
  voice_note?: boolean;
  duration_ms?: number | null;
}

export interface QuickReply {
  title: string;
  payload: string;
  image_url: string | null;
}

export interface PollOptionInput {
  id: string;
  text: string;
}

export interface PollTotalsInput {
  option_id: string;
  count: number;
}

export interface PollInput {
  id: string | null;
  question: string;
  options: PollOptionInput[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  native: boolean;
  totals: PollTotalsInput[];
}

export interface SendRequest {
  remote_id: string;
  kind: string | null;
  text: string | null;
  media: SendMediaInput | null;
  poll: PollInput | null;
  reply_to: string | null;
  thread_id: string | null;
  quick_replies: QuickReply[] | null;
  template: Record<string, unknown> | null;
  /** Client-generated idempotency key for retry-safe outbound sends. */
  client_id?: string | null;
}

export interface EditRequest {
  remote_id: string;
  message_remote_id: string;
  text: string;
}

export interface DeleteRequest {
  remote_id: string;
  message_remote_id: string;
  for_everyone: boolean;
}

export interface ReadRequest {
  remote_id: string;
  message_remote_ids: string[];
}

export interface LeaveRequest {
  remote_id: string;
}

export interface TypingRequest {
  remote_id: string;
  is_typing: boolean;
}

/** What a chat's mute should let through: everything, mentions only, or nothing. */
export type MuteMode = "all" | "mentions" | "none";

/** What the platform actually applied; `none` is muted, `all` is unmuted. */
export type MutePlatformMode = "all" | "none";

/**
 * Per-chat mute from the shared bridge contract. `chat_id` names the network
 * conversation; `mode` is optional for older callers and, when present,
 * overrides the legacy `muted` boolean. `seconds` is a bounded mute duration.
 */
export interface MuteRequest {
  chat_id: string;
  muted?: boolean;
  seconds?: number;
  mode?: MuteMode;
}

/**
 * Structured propagation result. Valid requests that a source cannot perform
 * still answer 200 with `applied: false` and a stable reason, so the server
 * can keep its local mute and surface the partial propagation honestly.
 */
export interface MuteResult {
  applied: boolean;
  platform_mode?: MutePlatformMode;
  reason?: string;
}

/* ------------------------------------------------------------------------- */
/* Directory search and direct chat resolution                               */
/* ------------------------------------------------------------------------- */

/** One person found by a bridge's contact directory search. */
export interface DirectoryContact {
  /** Peer id / send target (Instagram numeric pk). */
  remote_id: string;
  /** Platform user id; meta duplicates `remote_id`. */
  user_id?: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
  /** True when a direct thread with this person already exists in the cache. */
  existing_chat?: boolean;
  /**
   * Real Instagram thread id when `existing_chat` is true. Meta directory
   * results keep the peer pk in `remote_id`; callers that need the canonical
   * send target should call `POST /chats/direct` or use this id.
   */
  thread_id?: string;
}

export interface DirectChatRequest {
  remote_id?: string;
  user_id?: string;
  username?: string;
  phone?: string;
  title?: string;
}

export interface DirectChatInfo {
  remote_id: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
}

export interface DirectChatResult {
  chat: DirectChatInfo;
  created?: boolean;
  /** The platform thread does not exist yet; the first send creates it. */
  needs_send?: boolean;
}

export interface ReactRequest {
  remote_id: string;
  message_remote_id: string;
  emoji: string;
  remove: boolean;
  client_id?: string | null;
}

export interface VoteRequest {
  remote_id: string;
  message_remote_id: string | null;
  option_ids: string[];
  option_texts?: string[];
  poll_id?: string | null;
  poll_timestamp_ms?: number | null;
  client_id?: string | null;
}

export interface PollCloseRequest {
  remote_id: string;
  message_remote_id: string | null;
}

export interface PollActionResult {
  local: boolean;
  synced_to_meta: boolean;
}

export interface SendResult {
  remote_message_id: string;
  timestamp: string;
}

/* ------------------------------------------------------------------------- */
/* Media and events                                                          */
/* ------------------------------------------------------------------------- */

export interface MediaRef {
  id: string;
  kind: MediaKind;
  mime_type: string;
  file_name: string | null;
  size_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  thumbnail_available: boolean;
  voice_note?: boolean;
}

export type ChatKind = "direct" | "group" | "channel" | "unknown";

/** Normalized lifecycle of a `kind: "call"` bridge message. */
export type CallMessageStatus =
  | "started"
  | "answered"
  | "ended"
  | "missed"
  | "declined";

/** Call fields mirrored in `raw_metadata` and carried on `BridgeMessage.call`. */
export interface BridgeCallInfo {
  call_id: string;
  status: CallMessageStatus;
  is_video: boolean;
  is_group: boolean;
}

export interface MessageChatRef {
  remote_id: string;
  title: string;
  kind: ChatKind;
  avatar_url?: string;
}

export interface BridgeMessage {
  remote_id: string;
  sender_remote_id: string;
  sender_name: string;
  /** The sender's current profile photo URL when the source provides one. */
  sender_avatar?: string;
  timestamp: string;
  direction: "incoming" | "outgoing";
  kind: MediaKind | "text" | "system" | "poll" | "call";
  /** Null for call events and media-only rows. */
  text?: string | null;
  media?: MediaRef;
  view_once: boolean;
  reply_to_remote_id?: string;
  status?: "pending" | "sent" | "delivered" | "read" | "failed";
  historical?: boolean;
  /** Native poll carried by a message event of kind `poll`. */
  poll?: PollState;
  /** Call details carried by a message event of kind `call`. */
  call?: BridgeCallInfo;
}

export interface MessageEventData {
  chat: MessageChatRef;
  message: BridgeMessage;
  raw_metadata?: Record<string, unknown>;
}

export interface ConnectionEventData {
  capabilities?: Capabilities | null;
  state: ConnectionState;
  remote_account_id?: string;
  display_name?: string;
  last_error?: string;
  last_error_code?: string;
}

export interface MessageDeleteEventData {
  chat_remote_id: string;
  message_remote_id: string;
  deleted_at: string;
  reason?: string;
}

export interface ReactionEventData {
  chat_remote_id: string;
  message_remote_id: string;
  emoji: string;
  sender_remote_id: string;
  timestamp: string;
  remove?: boolean;
}

export interface ReceiptEventData {
  chat_remote_id: string;
  message_remote_ids: string[];
  status: "sent" | "delivered" | "read";
  timestamp: string;
}

export interface TypingEventData {
  chat_remote_id: string;
  sender_remote_id: string;
  is_typing: boolean;
  timestamp: string;
}

/* ------------------------------------------------------------------------- */
/* Local polls                                                               */
/* ------------------------------------------------------------------------- */

export interface PollOption {
  id: string;
  text: string;
}

export interface PollVote {
  option_id: string;
  voter_id: string;
  voter_name?: string;
  at: string;
}

export interface PollTotal {
  option_id: string;
  count: number;
}

export interface PollVoter {
  id: string;
  name?: string | null;
  options: string[];
}

export interface PollState {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  /** True when the network owns the poll (Instagram DM polls). */
  native: boolean;
  votes: PollVote[];
  voters?: PollVoter[];
  totals: PollTotal[];
  counts_partial?: boolean;
}

export interface PollEventData {
  chat_remote_id: string;
  message_remote_id: string;
  poll: PollState;
}

export interface GroupParticipantEventData {
  remote_id: string;
  name?: string;
  admin?: string;
}

export interface GroupEventData {
  remote_id: string;
  participants: GroupParticipantEventData[];
  /** Full metadata when absent; a membership delta otherwise. */
  action?: string;
}

export interface BridgeEventDataMap {
  connection: ConnectionEventData;
  message: MessageEventData;
  message_delete: MessageDeleteEventData;
  reaction: ReactionEventData;
  receipt: ReceiptEventData;
  typing: TypingEventData;
  poll: PollEventData;
  poll_update: PollEventData;
  group: GroupEventData;
}

export type BridgeEventType = keyof BridgeEventDataMap;

export type BridgeEventPayload = {
  [K in BridgeEventType]: { type: K; data: BridgeEventDataMap[K] };
}[BridgeEventType];

export interface EventEnvelope<T extends BridgeEventType = BridgeEventType> {
  type: T;
  user_id: string;
  account_id: string;
  source: MetaSource;
  event_id: string;
  timestamp: string;
  data: BridgeEventDataMap[T];
}

/* ------------------------------------------------------------------------- */
/* Instagram browsing (read-only)                                            */
/* ------------------------------------------------------------------------- */

export interface InstagramBrowseAuthor {
  /** Instagram user pk as a decimal string. */
  pk: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
}

export interface InstagramFeedMedia {
  id: string;
  kind: "photo" | "video";
  url: string;
  width: number;
  height: number;
  video_url: string | null;
  duration_ms: number | null;
}

export interface InstagramFeedItem {
  id: string;
  kind: "photo" | "video" | "carousel";
  caption: string | null;
  author: InstagramBrowseAuthor;
  /** Unix timestamp in seconds. */
  taken_at: number;
  like_count: number | null;
  comment_count: number | null;
  media: InstagramFeedMedia[];
}

export interface InstagramFeedPage {
  items: InstagramFeedItem[];
  next_cursor: string | null;
}

export interface InstagramReelItem {
  id: string;
  /** `reel` for video posts/reels, `post` for photos and carousels. */
  kind?: "post" | "reel";
  shortcode?: string;
  media_id?: string;
  caption: string | null;
  author: InstagramBrowseAuthor;
  /** Unix timestamp in seconds. */
  taken_at: number;
  /** Null when Instagram did not report a believable view count. */
  play_count: number | null;
  like_count: number | null;
  comment_count: number | null;
  video_url: string;
  thumbnail_url: string | null;
  width: number;
  height: number;
  duration_ms: number;
  /** All photos/videos of a post or carousel, in order. */
  media?: InstagramPostMedia[];
}

export interface InstagramPostMedia {
  type: "image" | "video";
  url: string;
  thumbnail_url?: string | null;
  width: number;
  height: number;
  duration_ms?: number | null;
}

export interface InstagramReelsPage {
  items: InstagramReelItem[];
  next_cursor: string | null;
}

export interface InstagramStoryItem {
  /** Full Instagram story id (`pk_owner`) when present, otherwise the pk. */
  id: string;
  /** Numeric story media pk as a decimal string. */
  pk: string;
  media_type: "image" | "video";
  /** Direct CDN URL (https only). */
  url: string;
  /** Poster frame for videos; null for images. */
  thumbnail_url: string | null;
  width: number;
  height: number;
  duration_ms: number | null;
  /** Unix timestamp in seconds. */
  taken_at: number;
  /** Unix timestamp in seconds when the story expires. */
  expiring_at: number | null;
  has_audio: boolean;
}

export interface InstagramStoryTrayItem {
  user: InstagramBrowseAuthor;
  /** Unix timestamp in seconds of the newest story item. */
  latest_taken_at: number;
  /** Unix timestamp in seconds when the reel expires. */
  expiring_at: number | null;
  media_count: number;
  /** Numeric `seen` state from Instagram (`reel.seen`). */
  seen_count: number;
  items: InstagramStoryItem[];
}

export interface InstagramStoriesPage {
  status: "ok";
  tray: InstagramStoryTrayItem[];
  fetched_at: string;
}

export interface InstagramUserStoryPage {
  status: "ok";
  reel: InstagramStoryTrayItem;
  fetched_at: string;
}

/* ------------------------------------------------------------------------- */
/* Instagram feed media actions (personal Instagram sessions only)           */
/* ------------------------------------------------------------------------- */

export interface InstagramMediaLikeRequest {
  /** Media pk, full `pk_authorid` id, or URL shortcode. */
  media_id: string;
  liked: boolean;
}

export interface InstagramMediaLikeResult {
  status: "ok";
  /** Canonical numeric media pk sent to Instagram. */
  media_id: string;
  liked: boolean;
}

export interface InstagramMediaSaveRequest {
  /** Media pk, full `pk_authorid` id, or URL shortcode. */
  media_id: string;
  saved: boolean;
}

export interface InstagramMediaSaveResult {
  status: "ok";
  saved: boolean;
}

export interface InstagramComment {
  id: string;
  author: InstagramBrowseAuthor;
  text: string;
  /** GIF attached to the comment; null when it carries only text. */
  gif_url: string | null;
  /** Unix timestamp in seconds. */
  created_at: number;
  like_count: number | null;
  reply_count: number;
  /** Comment this one replies to; null for top-level comments. */
  parent_id: string | null;
}

export interface InstagramCommentRepliesPage {
  items: InstagramComment[];
  /** Opaque; pass back unchanged. */
  next_cursor: string | null;
}

export interface InstagramCommentsPage extends InstagramCommentRepliesPage {
  comment_count: number | null;
}

export interface InstagramCommentRequest {
  media_id: string;
  /** Trimmed, 1..2200 characters. */
  text: string;
  reply_to_comment_id: string | null;
}

export interface InstagramCommentResult {
  comment: InstagramComment;
}

export interface InstagramMediaSeenRequest {
  media_ids: string[];
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type BridgeErrorCode =
  | "unauthorized"
  | "bad_request"
  | "invalid_request"
  | "not_found"
  | "bridge_unavailable"
  | "unsupported"
  | "unsupported_source"
  | "rate_limited"
  | "unsupported_capability"
  | "login_not_supported"
  | "internal_error";
