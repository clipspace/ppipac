/**
 * Wire types for the internal Snapchat bridge protocol.
 *
 * Shapes mirror docs/BETA-CONTRACT.md and the existing chat/Meta bridges so the
 * Rust server can route events, media and sends without source-specific cases.
 */

export const SERVICE_NAME = "snapchat-bridge";
export const SERVICE_VERSION = "0.1.0";

export type Source = "snapchat";
export const SOURCE: Source = "snapchat";

export type ConnectionState = "disconnected" | "connecting" | "connected" | "error";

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
  private_reply: boolean;
}

/**
 * Snapchat Web is opt-in and deliberately narrow: text and image/video chat
 * media, optional text quoting. Read receipts are disabled by design: the
 * bridge never opens snaps for the user and never reports viewed/displayed
 * state, so the sender only ever sees Delivered.
 */
export const SNAPCHAT_CAPABILITIES: Capabilities = {
  text: true,
  media: true,
  attachments: false,
  reactions: false,
  replies: true,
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
  private_reply: false,
};

/* ------------------------------------------------------------------------- */
/* Credentials and cookies                                                   */
/* ------------------------------------------------------------------------- */

export type SameSite = "Lax" | "Strict" | "None";

/**
 * Canonical cookie record stored in the vault and injected into Chromium.
 *
 * `host_only` cookies (including `__Host-` prefixed auth cookies) use the bare
 * host as `domain`; domain cookies use a leading dot (`.snapchat.com`).
 */
export interface SnapchatCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: SameSite;
  host_only: boolean;
}

export interface StorageStateCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: SameSite;
}

/** Playwright-compatible storage state; cookies only (no origins). */
export interface SnapchatStorageState {
  cookies: StorageStateCookie[];
  origins: [];
}

export interface SnapchatCredentials {
  cookies: SnapchatCookie[];
  user_agent: string;
  storage_state: SnapchatStorageState | null;
}

/* ------------------------------------------------------------------------- */
/* Status / requests                                                        */
/* ------------------------------------------------------------------------- */

export interface AccountStatus {
  account_id: string;
  source: Source | null;
  state: ConnectionState;
  connected: boolean;
  remote_account_id: string | null;
  display_name: string | null;
  last_error: string | null;
  last_error_code?: string;
  capabilities: Capabilities;
  updated_at: string;
}

export interface StartAccountRequest {
  source: Source;
  event_url: string;
  internal_base_url: string;
  user_id?: string;
  account_token?: string;
  credentials: SnapchatCredentials;
}

export type MediaKind = "image" | "video" | "audio" | "voice" | "document" | "sticker";
export type MessageKind = MediaKind | "text" | "poll" | "system";

export interface SendMediaInput {
  id: string;
  kind?: MediaKind;
  mime_type?: string;
  file_name?: string | null;
  duration_ms?: number | null;
  waveform?: number[] | null;
  voice_note?: boolean;
}

export interface SendRequest {
  remote_id: string;
  kind: MessageKind;
  text?: string | null;
  media?: SendMediaInput | null;
  reply_to?: string | null;
  thread_id?: string | null;
  view_once?: boolean;
  ephemeral?: boolean;
  client_id?: string | null;
}

export interface SendResult {
  remote_message_id: string;
  timestamp: string;
}

export interface ReadRequest {
  remote_id: string;
  message_remote_ids?: string[];
  timestamp?: string | null;
}

export interface TypingRequest {
  remote_id: string;
  is_typing: boolean;
}

export interface DirectorySearchRequest {
  q: string;
  limit: number;
}

export interface DirectoryContact {
  remote_id?: string;
  user_id?: string;
  title: string;
  username?: string;
  phone?: string;
  avatar_url?: string;
  existing_chat?: boolean;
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
/* Events                                                                    */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "unknown";
export type Direction = "incoming" | "outgoing";
export type DeliveryStatus = "pending" | "sent" | "delivered" | "read" | "failed";

export interface ChatRef {
  remote_id: string;
  title: string;
  kind: ChatKind;
}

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
  mentions: Array<{ id: string; name: string | null }>;
  poll: null;
  status: DeliveryStatus | null;
  historical: boolean;
  voice_duration_ms: number | null;
  waveform: number[] | null;
  view_once: boolean;
  ephemeral: boolean;
  expires_at: string | null;
  client_id?: string | null;
}

export interface MessageEventData {
  chat: ChatRef;
  message: BridgeMessage;
  raw_metadata?: Record<string, unknown>;
}

export interface ConnectionEventData {
  state: ConnectionState;
  remote_account_id?: string | null;
  display_name?: string | null;
  capabilities?: Capabilities;
  last_error?: string | null;
  last_error_code?: string | null;
}

export interface ReceiptEventData {
  chat_remote_id: string;
  message_remote_ids: string[];
  status: "sent" | "delivered" | "read";
  timestamp: string;
}

export interface BridgeEventDataMap {
  connection: ConnectionEventData;
  message: MessageEventData;
  receipt: ReceiptEventData;
}

export type BridgeEventType = keyof BridgeEventDataMap;

export interface EventEnvelope<T extends BridgeEventType = BridgeEventType> {
  type: T;
  user_id: string;
  account_id: string;
  source: Source;
  event_id: string;
  timestamp: string;
  data: BridgeEventDataMap[T];
}

export type BridgeErrorCode =
  | "unauthorized"
  | "bad_request"
  | "invalid_request"
  | "not_found"
  | "unsupported_capability"
  | "unsupported"
  | "rate_limited"
  | "bridge_unavailable"
  | "internal_error"
  | "login_not_supported"
  | "login_required";
