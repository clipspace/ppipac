import type {
  Chat,
  Contact,
  Direction,
  MediaKind,
  Message,
  MessageCreate,
  MessageKind,
  MessageReplyMedia,
  MessageReplyPreview,
  User,
  WhatsAppStatus,
} from "@ppipac/contracts";

import type { InstagramWebSession } from "./instagram-session";

/* -------------------------------------------------------------------------- */
/* Beta multi-source contract                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Sources understood by the beta bridge. `local` is the server's own chat
 * kind and is kept separate from the bridge sources in the public contract.
 */
export type Source =
  | "whatsapp"
  | "telegram"
  | "discord"
  | "slack"
  | "matrix"
  | "instagram"
  | "facebook"
  | "snapchat"
  | "sms";

/** Chat.source in the beta contract plus the pre-beta `local` value. */
export type ChatSource = Source | "local";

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
  /**
   * Whether the network accepts creating a native poll from this account.
   * Absent on older servers and treated as `true` when `native_polls` is set
   * (Instagram user sessions advertise `native_polls: true` with this false).
   */
  native_poll_create?: boolean;
  local_polls: boolean;
  /**
   * Whether media and text travel in one network message. When false the
   * server splits a media+caption send into two linked rows; absent on older
   * servers and treated as `true`.
   */
  media_captions?: boolean;
  read_receipts: boolean;
  typing: boolean;
  presence: boolean;
  voice: boolean;
  stickers: boolean;
  mentions: boolean;
  /** Open a 1:1 direct chat with a group message's sender (WhatsApp only). */
  private_reply: boolean;
  /** Pin a message to the top of the chat with a timed expiry (WhatsApp only). */
  pin: boolean;
}

export type CapabilityKey = keyof Capabilities;

export type AccountStatus =
  | "disconnected"
  | "connecting"
  | "reconnecting"
  | "connected"
  | "error";

/** How a bridge signs in: as a bot/integration, or as the person's account. */
export type SignInMode = "bot" | "user";

/** Never contains credentials: the public API never returns them. */
export interface BridgeAccount {
  id: string;
  source: Source;
  display_name: string;
  remote_account_id: string | null;
  status: AccountStatus;
  last_error: string | null;
  capabilities: Capabilities;
  created_at: string;
  updated_at: string;
  /** Optional: the server now tags accounts with their sign-in mode. */
  mode?: SignInMode | null;
}

export type CredentialFieldType =
  | "text"
  | "password"
  | "textarea"
  | "url"
  | "number"
  | "select";

export interface CredentialField {
  name: string;
  label: string;
  type: CredentialFieldType;
  required: boolean;
  placeholder?: string | null;
  help?: string | null;
  /** Only for `select` fields. */
  options?: Array<{ value: string; label: string }> | null;
  /** `null`/absent means the field applies to both sign-in modes. */
  when?: SignInMode | null;
}

/** Static metadata returned by `GET /sources`. */
export interface SourceInfo {
  id: Source;
  label: string;
  capabilities: Capabilities;
  credential_fields: CredentialField[];
  docs_url: string | null;
}

/** Local, honest fallback metadata when the server predates `/sources`. */
export interface SourceMeta extends Omit<SourceInfo, "id"> {
  id: ChatSource;
  /** One-line limit shown next to the connect form and in details. */
  limit: string;
  /** Features that are only partially supported by the network API. */
  partial: string[];
}

export interface PollOption {
  id: string;
  text: string;
}

export interface PollVote {
  option_id: string;
  voter_id: string;
  voter_name?: string | null;
  at: string;
}

export interface PollTotal {
  option_id: string;
  count: number;
}

/**
 * One person's visible ballot on a poll. Native polls carry these as far as the
 * bridge could see them, anonymous ones included; `name` is resolved by the
 * server and may be missing for a voter the chat knows nothing about.
 *
 * The contract sends `null` for an unknown name. `normalizeVoters` (and the
 * votes fallback in `votersForOption`) normalize that to `undefined`, but a
 * voter object passed straight through may still carry `null`, so consumers
 * must treat both `null` and `undefined` as unnamed (read it through
 * `pollVoterLabel` or `name?.trim()`). Narrowing this field to `string` alone
 * would make the contract's `Message` no longer assignable to `BetaMessage`.
 */
export interface PollVoter {
  id: string;
  name?: string | null;
  options: string[];
}

export interface Poll {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  native: boolean;
  /**
   * Present on native polls whose tally is only what this device has seen
   * (history was decrypted, but votes cast while the bridge was offline are
   * gone). Absent or false means the totals are complete.
   *
   * With every count at zero this flag means the tally is *unknown*, not "no
   * votes": render a dash / "No votes seen on this device" rather than a number.
   */
  counts_partial?: boolean;
  votes: PollVote[];
  /**
   * Who voted for what on a native poll, as far as the bridge could see —
   * anonymous polls included. A voter may lack a name; the card shows an
   * unknown-voter fallback instead of hiding them.
   */
  voters?: PollVoter[];
  totals: PollTotal[];
}

export interface PollCreate {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  expires_at?: string | null;
}

export interface PollVoteRequest {
  option_ids: string[];
}

/** A chat plus the beta fields. Older servers simply omit them. */
export type BetaChat = Omit<Chat, "source"> & {
  source: ChatSource;
  account_id?: string | null;
  /** Server-resolved: a poll created here goes native (older servers omit it). */
  native_polls?: boolean;
  /**
   * The network's peer id when the server exposes it: a JID for WhatsApp, the
   * E.164 phone for an SMS chat. Optional because the public chat DTO does not
   * always include it; SMS display falls back to the title.
   */
  remote_id?: string | null;
};

/** One person who read an outgoing group message. */
export interface MessageRead {
  /** Network id of the reader (`...@s.whatsapp.net` or `...@lid`). */
  remote_id: string;
  /** A resolved display name; the client never shows the raw id.
   *  Absent when neither a name nor a phone fallback was known. */
  name?: string | null;
  read_at: string;
}

/** A reader delivered by the live receipt socket, tied to its message. */
export interface MessageReadNotice extends MessageRead {
  message_id: string;
}

/** State of a voice/audio note's machine transcription. */
export type TranscriptionStatus =
  | "none"
  | "pending"
  | "ready"
  | "failed"
  | "unavailable";

/** Normalized response of POST /messages/:id/transcribe and GET /transcript. */
export interface MessageTranscription {
  message_id: string | null;
  status: TranscriptionStatus;
  text: string | null;
  language: string | null;
  error: string | null;
}

/**
 * Source snapshot stored with a native private reply (a reply sent from a
 * group into the matching 1:1 chat). Mirrors the server's `raw_metadata`
 * fields so offline/optimistic rows render and retry without the source page.
 */
export interface PrivateReplySnapshot {
  private_reply: true;
  source_chat_id: string | null;
  source_chat_title: string | null;
  source_sender_name: string | null;
  source_sender_id: string | null;
  source_message_id: string | null;
  source_remote_id: string | null;
  source_kind: MessageKind | null;
  source_text_snapshot: string | null;
  source_media_kind: MediaKind | null;
  source_view_once: boolean;
  source_deleted: boolean;
}

/** Hydrated reply preview with optional cross-chat private-reply metadata. */
export interface BetaReplyPreview extends MessageReplyPreview {
  private_reply?: boolean;
  source_chat_id?: string | null;
  source_chat_title?: string | null;
  source_sender_name?: string | null;
  source_sender_id?: string | null;
  source_message_id?: string | null;
  source_remote_id?: string | null;
  source_kind?: MessageKind | null;
  source_text_snapshot?: string | null;
  source_media_kind?: MediaKind | null;
  source_view_once?: boolean;
  source_deleted?: boolean;
}

/**
 * A message plus polls/threads/source context. All additions are optional.
 * `source` is overridden because the server may label legacy chats `local`.
 */
export type BetaMessage = Omit<Message, "source" | "reply"> & {
  source?: ChatSource;
  reply?: BetaReplyPreview | null;
  poll?: Poll | null;
  thread_id?: string | null;
  account_id?: string | null;
  /** Optional speech-to-text supplied by a bridge or the server. */
  transcript?: string | null;
  /** Optional language tag reported with the transcription. */
  transcript_language?: string | null;
  /** Disappearing-message / ephemeral metadata, when the source exposes it. */
  ephemeral?: boolean;
  expires_at?: string | null;
  /** Readers of an outgoing group message, newest last. Empty/absent
   *  when WhatsApp sends no identities (1:1 chats, hidden receipts). */
  reads?: MessageRead[];
  /** Local-only: media id of an optimistic pending send before the saved
   *  MediaRef arrives. Never serialized by the server. */
  pending_media_id?: string | null;
  /** Local-only: participant mention ids of an optimistic send, kept for retry. */
  pending_mentions?: string[];
  /** Local-only: mention-everyone flag of an optimistic send, kept for retry. */
  pending_mention_all?: boolean;
  /** Optional network id when a server snapshot exposes it. Used to reconcile
   *  duplicate echoes; older servers omit it and the app never requires it. */
  remote_id?: string | null;
  /** Local-only synthetic reply target seeded by "Reply privately". */
  pending_private_reply?: PrivateReplySnapshot | null;
};

export type BetaMessageCreate = MessageCreate & {
  poll?: PollCreate;
  thread_id?: string | null;
  /** Source group message id for a native private reply into a 1:1 chat. */
  private_reply_message_id?: string;
  /**
   * Local-only source snapshot persisted with the outbox and rendered on the
   * optimistic bubble. Stripped before the HTTP request by `api.sendMessage`
   * and `outboxSendBody`, never stored as a wire field.
   */
  private_reply_snapshot?: PrivateReplySnapshot | null;
};

export type BetaMessagePage = {
  messages: BetaMessage[];
  has_more: boolean;
  next_cursor: string | null;
};

/** Chat metadata attached to search results so they render without the chat list. */
export interface SearchChatRef {
  id: string;
  title: string;
  kind: Chat["kind"];
  source: ChatSource;
  account_id: string | null;
}

/** Which chat or contact field matched a chat search hit. */
export type SearchChatHitField =
  | "title"
  | "contact_name"
  | "nickname"
  | "username"
  | "phone"
  | "participant"
  | "alias";

/** A chat or contact identity hit, listed ahead of message results. */
export interface SearchChatHit {
  chat_id: string;
  title: string;
  source: ChatSource;
  account_id: string | null;
  matched_field: SearchChatHitField;
  /** The matched value when it adds context beyond the title. */
  subtitle: string | null;
}

/**
 * Search response. `snippets` contain `\u0001`/`\u0002` highlight markers, not
 * HTML; `chat_refs` maps message chat ids to display metadata. `chats` holds
 * chat/contact identity hits on the first page.
 */
export interface SearchResponse {
  messages: BetaMessage[];
  snippets: Record<string, string>;
  chats: SearchChatHit[];
  chat_refs: Record<string, SearchChatRef>;
  mode: "index" | "scan";
  indexed_messages: number;
  has_more: boolean;
  next_offset: number | null;
}

export interface SearchOptions {
  q: string;
  source?: ChatSource;
  account_id?: string | null;
  chat_id?: string | null;
  kind?: string;
  has_media?: boolean;
  starred?: boolean;
  is_group?: boolean;
  since?: string | number;
  until?: string | number;
  limit?: number;
  offset?: number;
  include_deleted?: boolean;
  signal?: AbortSignal;
}

/** A message plus its nearest neighbours, used to open a chat at a search hit. */
export interface MessageContext {
  message: BetaMessage;
  /** Older neighbours, oldest first. */
  before: BetaMessage[];
  /** Newer neighbours, oldest first. */
  after: BetaMessage[];
  has_more_before: boolean;
  has_more_after: boolean;
}

/** A chat plus the newest message when the server can supply it. */
export interface ChatRow {
  chat: BetaChat;
  last_message: BetaMessage | null;
}

export interface BootstrapPayload {
  user: User;
  chats: ChatRow[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus | null;
  /** Beta servers may include these; older servers do not. */
  accounts?: BridgeAccount[];
  cursor: string | null;
  server_time: string;
}

export interface SyncPayload {
  chats: ChatRow[];
  messages: BetaMessage[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus | null;
  accounts?: BridgeAccount[];
  cursor: string | null;
  has_more: boolean;
  /** Chats merged/deleted since the cursor; drop them from every cache. */
  deleted_chat_ids?: string[];
}

export interface SourcesResponse {
  sources: SourceInfo[];
}

export interface AccountsResponse {
  accounts: BridgeAccount[];
}

export interface AccountCreate {
  source: Source;
  display_name: string;
  /**
   * Plain credential fields, plus Instagram's nested `web_session` cookie
   * object when the account was signed in through the in-app browser.
   */
  credentials: Record<string, string | InstagramWebSession>;
}

export interface AccountPatch {
  display_name?: string;
}

/**
 * The captcha Discord asks for during a sign-in, rendered in the app's own
 * browser. `rqdata`/`rqtoken` are opaque request tokens for the widget; they are
 * passed through and never stored.
 */
export interface AccountLoginCaptcha {
  sitekey: string;
  service: string;
  session_id?: string | null;
  rqdata?: string | null;
  rqtoken?: string | null;
}

/** How the network delivers the next sign-in code. */
export type AccountLoginMethod =
  | "email"
  | "sms"
  | "totp"
  | "backup"
  | "webauthn"
  | "unknown";

/** Interactive login step response from `/accounts/{id}/login/*`. */
export interface AccountLoginResult {
  state: string;
  detail: string | null;
  /** Stable machine-readable outcome code, e.g. `login_rejected`. */
  code?: string | null;
  /** Present when `state` is `captcha_required` and the challenge is usable. */
  captcha?: AccountLoginCaptcha | null;
  /** How the next code is delivered, when the network says. */
  method?: AccountLoginMethod | null;
  /** Masked delivery target (e.g. `j***@gmail.com`), never a full address. */
  destination?: string | null;
  /** Present when `state` is `browser_required` (Snapchat browser sign-in). */
  login_url?: string | null;
  /** Browser/WebView UA to present for browser sign-in. */
  user_agent?: string | null;
  /** Cookie domains to harvest after browser sign-in. */
  cookie_domains?: string[] | null;
}

export interface AccountLoginVerifyRequest {
  code?: string;
  password?: string;
  /** Token from the captcha widget; relayed once to the network. */
  captcha?: string;
  /** Snapchat WebView cookies, sent once to `/login/verify`. */
  cookies?: Array<{
    name: string;
    value: string;
    domain?: string;
    path?: string;
    secure?: boolean;
    httpOnly?: boolean;
    sameSite?: string;
    expirationDate?: number;
  }>;
  /** Desktop UA used for the WebView that produced `cookies`. */
  user_agent?: string;
  /** Optional Playwright storage state from a browser capture. */
  storage_state?: Record<string, unknown>;
}

/**
 * `POST /accounts/{id}/login/qr`: the code to show while a network waits for
 * a scan (Discord remote auth). `expires_in` is seconds; a start that fails
 * answers `state: "error"` with `detail` and no code.
 */
export interface AccountQrStart {
  state: string;
  qr: string | null;
  expires_in: number;
  detail: string | null;
}

/** `GET /accounts/{id}/login/qr`: how a pending scan is going. */
export interface AccountQrStatus {
  state: string;
  detail: string | null;
}

export interface PairingQr {
  qr: string;
  expires_at: string;
}

/* ------------------------------------------------------------ SMS gateway */

/** `POST /sms/devices`: this phone is now the account's SMS gateway. */
export interface SmsDeviceRegistration {
  device_token: string;
  device_id: string;
}

/** `GET /sms/status`: whether an SMS gateway is registered for the account. */
export interface SmsStatus {
  enabled: boolean;
  device_id?: string;
  label?: string;
  last_seen_at?: string | null;
}

/** An 8-character code the phone enters under "Link with phone number". */
export interface PairingCode {
  code: string;
  phone_number: string;
  expires_at: string;
}

export type SyncPhase = "idle" | "syncing" | "live" | "offline";

export type VaultState = "locked" | "unlocked" | "plain";

export interface UploadAsset {
  uri: string;
  name: string;
  type: string;
  size?: number;
  /** Pixel dimensions when known (camera captures, some pickers). */
  width?: number;
  height?: number;
  /** Clip length in milliseconds when known (camera recordings). */
  durationMs?: number;
  /** Voice-note peaks normalized 0..100, when recorded here. */
  waveform?: number[];
  file?: File;
}

/* ------------------------------------------------- unified directory / direct */

export type DirectoryAction = "open" | "create" | "existing_only";

/** One result from `GET /api/v1/directory/search` (contracts-aligned). */
export interface DirectoryContact {
  source: Source;
  account_id?: string;
  remote_id?: string;
  user_id?: string;
  thread_id?: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
  existing_chat?: boolean;
  action?: DirectoryAction;
  chat_id?: string;
}

/** Normalized response of `GET /api/v1/directory/search`. */
export interface DirectorySearchResult {
  query: string;
  partial: boolean;
  contacts: DirectoryContact[];
}

/** Body for `POST /api/v1/chats/direct/start` (contracts-aligned). */
export interface DirectStartRequest {
  source: Source;
  account_id?: string;
  remote_id?: string;
  user_id?: string;
  username?: string;
  phone?: string;
  title?: string;
}

/** Normalized response of `POST /api/v1/chats/direct/start`. */
export interface DirectStartResult {
  chat: BetaChat;
  chat_id: string;
  created: boolean;
  needs_send?: boolean;
}

/* ------------------------------------------------------- experimental feeds */

export interface InstagramAuthor {
  pk: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
}

export type InstagramFeedMediaKind = "photo" | "video";

export interface InstagramFeedMedia {
  id: string;
  kind: InstagramFeedMediaKind;
  url: string | null;
  width: number | null;
  height: number | null;
  video_url: string | null;
  duration_ms: number | null;
  /** Optional stable server stream/proxy URL (relative or absolute). */
  stream_url?: string | null;
  media_proxy_url?: string | null;
  shortcode?: string | null;
  media_id?: string | null;
}

export interface InstagramFeedItem {
  id: string;
  kind: "photo" | "video" | "carousel";
  caption: string;
  author: InstagramAuthor;
  taken_at: string | null;
  like_count: number;
  comment_count: number;
  /**
   * Set when Instagram did not report the count (null or absent); the numeric
   * field is then a placeholder 0 that must not be shown as a real count.
   */
  like_count_unknown?: true;
  comment_count_unknown?: true;
  media: InstagramFeedMedia[];
  /** Optional public fields; older servers omit them. */
  shortcode?: string | null;
  media_id?: string | null;
  permalink?: string | null;
  /** Stable server-proxied stream URL for the primary video/media. */
  stream_url?: string | null;
  media_proxy_url?: string | null;
}

export interface InstagramReelItem {
  id: string;
  caption: string;
  author: InstagramAuthor;
  taken_at: string | null;
  /** 0 also stands for "not reported"; see `like_count_unknown`. */
  play_count: number;
  like_count: number;
  like_count_unknown?: true;
  /** Absent when the server did not report a comment count. */
  comment_count?: number;
  video_url: string;
  thumbnail_url: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  /** Optional public fields; older bridges omit them. */
  shortcode?: string | null;
  permalink?: string | null;
  media_id?: string | null;
  /** Stable server-proxied stream URL for the reel video. */
  stream_url?: string | null;
  media_proxy_url?: string | null;
}

export interface InstagramFeedPage {
  items: InstagramFeedItem[];
  next_cursor: string | null;
}

export interface InstagramReelsPage {
  items: InstagramReelItem[];
  next_cursor: string | null;
}

export type InstagramStoryMediaType = "image" | "video";

export interface InstagramStoryItem {
  id: string;
  pk: string | null;
  media_type: InstagramStoryMediaType;
  url: string;
  thumbnail_url: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  /** Epoch seconds, matching the bridge's story timestamps. */
  taken_at: number | null;
  expiring_at: number | null;
  has_audio: boolean;
}

export interface InstagramStoriesTrayItem {
  user: InstagramAuthor;
  latest_taken_at: number | null;
  expiring_at: number | null;
  media_count: number;
  seen_count: number;
  items: InstagramStoryItem[];
}

export interface InstagramStoriesPage {
  tray: InstagramStoriesTrayItem[];
  fetched_at: string | null;
}

export interface InstagramComment {
  id: string;
  author: InstagramAuthor;
  text: string;
  /** GIF attached to the comment, proxied URL; absent for text-only comments. */
  gif_url?: string | null;
  /** Epoch seconds, or null when Instagram did not send a usable time. */
  created_at: number | null;
  like_count: number | null;
  reply_count: number;
  /** Top-level comment this one replies to, or null. */
  parent_id: string | null;
}

export interface InstagramCommentsPage {
  items: InstagramComment[];
  next_cursor: string | null;
  /** Total reported by Instagram; null when unknown (always for replies). */
  comment_count: number | null;
}

export interface InstagramMediaLikeResult {
  status: "ok";
  mediaId: string;
  liked: boolean;
}

/* ------------------------------------------------------------- TikTok feed */

/**
 * Response of `GET /api/v1/tiktok/oembed?url=...`.
 * Optional fields are omitted by the server when TikTok does not supply them.
 */
export interface TikTokOEmbedResponse {
  status: "ok";
  /** Normalized validated TikTok video URL (query kept, fragment stripped). */
  url: string;
  title: string;
  author_name?: string;
  author_url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  html?: string;
}
