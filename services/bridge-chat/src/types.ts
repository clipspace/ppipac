/**
 * Wire types for the internal bridge-chat protocol.
 *
 * Everything is snake_case because these objects are serialized directly into
 * HTTP responses and event envelopes. The shapes follow docs/BETA-CONTRACT.md
 * and intentionally mirror the WhatsApp bridge where the contract does.
 */

export const SERVICE_NAME = "bridge-chat";
export const SERVICE_VERSION = "0.1.0";

export type Source = "telegram" | "discord" | "slack" | "matrix";

export const SOURCES: readonly Source[] = ["telegram", "discord", "slack", "matrix"];

export function isSource(value: unknown): value is Source {
  return typeof value === "string" && (SOURCES as readonly string[]).includes(value);
}

/* ------------------------------------------------------------------------- */
/* Capabilities                                                              */
/* ------------------------------------------------------------------------- */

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
  local_polls: boolean;
  read_receipts: boolean;
  typing: boolean;
  presence: boolean;
  voice: boolean;
  stickers: boolean;
  mentions: boolean;
  /** Open a 1:1 direct chat with a group message's sender (WhatsApp only). */
  private_reply: boolean;
}

export const CAPABILITIES: Record<Source, Capabilities> = {
  telegram: {
    text: true,
    media: true,
    attachments: true,
    reactions: true,
    replies: true,
    threads: false,
    edits: true,
    deletes: true,
    native_polls: true,
    local_polls: true,
    // Telegram has no read receipts for bots.
    read_receipts: false,
    typing: true,
    // Telegram has no presence API for bots.
    presence: false,
    voice: true,
    stickers: true,
    mentions: true,
    private_reply: false,
  },
  discord: {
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
    // Discord exposes read state/ack, not per-user receipts.
    read_receipts: true,
    typing: true,
    presence: true,
    voice: true,
    stickers: true,
    mentions: true,
    private_reply: false,
  },
  slack: {
    text: true,
    media: true,
    attachments: true,
    reactions: true,
    replies: true,
    threads: true,
    edits: true,
    deletes: true,
    // Slack has no poll message API for bots; Block Kit is a local poll.
    native_polls: false,
    local_polls: true,
    read_receipts: true,
    // Slack bots cannot show a typing indicator.
    typing: false,
    presence: true,
    voice: true,
    // Slack has no sticker message type.
    stickers: false,
    mentions: true,
    private_reply: false,
  },
  matrix: {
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
    private_reply: false,
  },
};

export function capabilitiesFor(source: Source): Capabilities {
  return { ...CAPABILITIES[source] };
}

/* ------------------------------------------------------------------------- */
/* Status                                                                    */
/* ------------------------------------------------------------------------- */

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

export interface AccountStatus {
  account_id: string;
  source: Source | null;
  state: ConnectionState;
  connected: boolean;
  remote_account_id: string | null;
  display_name: string | null;
  last_error: string | null;
  capabilities: Capabilities;
  updated_at: string;
}

/* ------------------------------------------------------------------------- */
/* Requests                                                                  */
/* ------------------------------------------------------------------------- */

export type MediaKind = "image" | "video" | "audio" | "document" | "sticker" | "voice";

export type MessageKind = MediaKind | "text" | "poll" | "system";

export type Direction = "incoming" | "outgoing";

export type DeliveryStatus = "pending" | "sent" | "delivered" | "read" | "failed";

export interface StartAccountRequest {
  source: Source;
  event_url: string;
  internal_base_url: string;
  /** Owner user UUID; the server requires it in every start request. */
  user_id?: string | null;
  /**
   * Optional per-account token minted by the server. When present it is used
   * for outbound events and media calls, and is accepted for this account's
   * inbound routes. Without it the shared bridge token is used.
   */
  account_token?: string;
  credentials: Record<string, unknown>;
}

export interface SendMediaInput {
  /** Internal media id returned by the server's upload endpoint. */
  id: string;
  kind?: MediaKind;
  mime_type?: string;
  file_name?: string | null;
  duration_ms?: number | null;
  waveform?: number[] | null;
  /** Audio only: mark as a push-to-talk voice note. */
  voice_note?: boolean;
}

export interface PollInputOption {
  id?: string;
  text: string;
}

export interface PollInput {
  /** Stable id chosen by the server for local polls; generated otherwise. */
  id?: string;
  question: string;
  options: Array<string | PollInputOption>;
  multiple?: boolean;
  anonymous?: boolean;
  expires_at?: string | null;
}

export interface SendRequest {
  remote_id: string;
  kind: MessageKind;
  text?: string | null;
  media?: SendMediaInput | null;
  poll?: PollInput | null;
  reply_to?: string | null;
  thread_id?: string | null;
  /** Request view-once presentation where the source supports it. */
  view_once?: boolean;
  /** Request disappearing-message presentation where the source supports it. */
  ephemeral?: boolean;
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
  for_everyone?: boolean;
}

export interface ReadRequest {
  remote_id: string;
  message_remote_ids?: string[];
  /** ISO timestamp of the newest read message, when ids are unavailable. */
  timestamp?: string | null;
}

export interface LeaveRequest {
  remote_id: string;
}

export interface TypingRequest {
  remote_id: string;
  is_typing: boolean;
}

export interface ReactRequest {
  remote_id: string;
  message_remote_id: string;
  emoji: string;
  remove?: boolean;
}

export interface VoteRequest {
  remote_id: string;
  message_remote_id: string;
  option_ids: string[];
  poll_id?: string | null;
}

export interface PollCloseRequest {
  remote_id: string;
  message_remote_id: string;
}

/** Per-chat notification level: all messages, mentions only, or no messages. */
export type MuteMode = "all" | "mentions" | "none";

/**
 * Per-chat mute request. `mode` is the new shape; legacy callers send
 * `muted` (true => none, false => all), optionally with `seconds`.
 */
export interface MuteRequest {
  chat_id: string;
  mode: MuteMode;
  seconds?: number;
}

/** Whether the source applied the mute, and in which platform mode. */
export interface MuteResult {
  applied: boolean;
  platform_mode?: MuteMode;
  reason?: string;
}

export interface SendResult {
  remote_message_id: string;
  timestamp: string;
}

/* ------------------------------------------------------------------------- */
/* Media                                                                     */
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

/* ------------------------------------------------------------------------- */
/* Polls                                                                     */
/* ------------------------------------------------------------------------- */

export interface PollOption {
  id: string;
  text: string;
}

export interface PollVote {
  option_id: string;
  voter_id: string;
  voter_name: string | null;
  at: string;
}

export interface PollTotal {
  option_id: string;
  count: number;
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
  votes: PollVote[];
  totals: PollTotal[];
}

/* ------------------------------------------------------------------------- */
/* Messages                                                                  */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "thread" | "unknown";

export interface Mention {
  id: string;
  name: string | null;
}

export interface ChatRef {
  remote_id: string;
  title: string;
  kind: ChatKind;
}

export interface BridgeMessage {
  remote_id: string;
  sender_remote_id: string;
  sender_name: string;
  timestamp: string;
  direction: Direction;
  kind: MessageKind;
  text: string | null;
  media: MediaRef | null;
  reply_to_remote_id: string | null;
  thread_id: string | null;
  mentions: Mention[];
  poll: Poll | null;
  status: DeliveryStatus | null;
  historical: boolean;
  /** Voice/audio duration when the source reports it. */
  voice_duration_ms: number | null;
  /** Normalized 0-100 waveform samples when the source provides them. */
  waveform: number[] | null;
  /** Source advertises view-once/self-destructing media for this message. */
  view_once: boolean;
  /** Source advertises an ephemeral/disappearing message for this message. */
  ephemeral: boolean;
  /** Expiry timestamp when the source reports one. */
  expires_at: string | null;
}

/* ------------------------------------------------------------------------- */
/* Events                                                                    */
/* ------------------------------------------------------------------------- */

export interface ChatEventData {
  remote_id: string;
  title: string;
  kind: ChatKind;
  parent_remote_id?: string | null;
  unread_count?: number;
  last_message_at?: string;
}

export interface ContactEventData {
  remote_id: string;
  name?: string;
  handle?: string;
}

export interface MessageEventData {
  chat: ChatRef;
  message: BridgeMessage;
  raw_metadata?: Record<string, unknown>;
}

export interface MessageUpdateEventData {
  chat_remote_id: string;
  message_remote_id: string;
  text: string | null;
  edited_at: string;
  thread_id?: string | null;
  poll?: Poll | null;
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
  sender_name?: string | null;
  timestamp: string;
  remove: boolean;
  /** True when the bridge account itself sent the reaction. */
  from_me?: boolean;
}

export type ReceiptStatus = "sent" | "delivered" | "read";

export interface ReceiptEventData {
  chat_remote_id: string;
  message_remote_ids: string[];
  sender_remote_id?: string;
  status: ReceiptStatus;
  timestamp: string;
}

export interface PresenceEventData {
  chat_remote_id?: string;
  sender_remote_id: string;
  status: "online" | "offline" | "away" | "dnd";
  timestamp: string;
}

export interface TypingEventData {
  chat_remote_id: string;
  sender_remote_id: string;
  is_typing: boolean;
  timestamp: string;
}

export interface PollEventData {
  chat_remote_id: string;
  message_remote_id: string;
  poll: Poll;
  thread_id?: string | null;
}

export interface ContactsEventData {
  contacts: ContactEventData[];
}

export interface HistoryEventData {
  chats: ChatEventData[];
  contacts: ContactEventData[];
  messages: MessageEventData[];
}

export interface BridgeEventDataMap {
  connection: ConnectionEventData;
  chat: ChatEventData;
  message: MessageEventData;
  message_update: MessageUpdateEventData;
  message_delete: MessageDeleteEventData;
  reaction: ReactionEventData;
  receipt: ReceiptEventData;
  presence: PresenceEventData;
  typing: TypingEventData;
  poll: PollEventData;
  poll_update: PollEventData;
  contacts: ContactsEventData;
  history: HistoryEventData;
}

export interface ConnectionEventData {
  state: ConnectionState;
  remote_account_id?: string | null;
  display_name?: string | null;
  /** Real capabilities for this account; narrower than the source default. */
  capabilities?: Capabilities;
  last_error?: string | null;
}

export type BridgeEventType = keyof BridgeEventDataMap;

export type BridgeEventPayload = {
  [K in BridgeEventType]: { type: K; data: BridgeEventDataMap[K] };
}[BridgeEventType];

export interface EventEnvelope<T extends BridgeEventType = BridgeEventType> {
  type: T;
  user_id: string;
  account_id: string;
  source: Source;
  event_id: string;
  timestamp: string;
  data: BridgeEventDataMap[T];
}

/* ------------------------------------------------------------------------- */
/* Directory search and direct chats                                         */
/* ------------------------------------------------------------------------- */

/**
 * A person returned by a bridge's directory search.
 *
 * `remote_id` is present only when the contact maps to an existing send-ready
 * chat target for the source (Discord DM channel id, Slack IM channel id,
 * Matrix room id, Telegram user/chat id). `user_id` is the provider's user id
 * and is used to create a new direct chat when `remote_id` is absent.
 */
export interface DirectoryContact {
  remote_id?: string;
  user_id?: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
  /** True when `remote_id` refers to an already existing direct conversation. */
  existing_chat?: boolean;
}

export interface DirectorySearchRequest {
  q: string;
  limit: number;
}

export interface DirectorySearchResult {
  contacts: DirectoryContact[];
}

export interface DirectorySearchResponse {
  status: "ok";
  contacts: DirectoryContact[];
}

export interface DirectChatRequest {
  remote_id?: string;
  user_id?: string;
  username?: string;
  phone?: string;
  title?: string;
}

export interface DirectChatInfo {
  /** Canonical send target for the source (channel id, room id, or user id). */
  remote_id: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
}

export interface DirectChatResult {
  chat: DirectChatInfo;
  created: boolean;
}

export interface DirectChatResponse {
  status: "ok";
  chat: DirectChatInfo;
  created: boolean;
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type BridgeErrorCode =
  | "unauthorized"
  | "bad_request"
  | "invalid_request"
  | "not_found"
  | "unsupported_capability"
  | "unsupported_source"
  | "unsupported"
  | "rate_limited"
  | "bridge_unavailable"
  | "internal_error"
  | "login_not_supported";
