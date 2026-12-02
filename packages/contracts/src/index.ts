/**
 * ppipac public API types.
 *
 * Hand-maintained mirror of `openapi.yaml`. The spec is the source of truth:
 * change the spec first, then these types. All field names use the wire format
 * (snake_case) so objects can be used without transformation.
 */

export const API_VERSION = "v1" as const;
export const API_BASE_PATH = "/api/v1" as const;
export const WS_PROTOCOL_VERSION = 1 as const;
export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type ErrorCode =
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "locked"
  | "gone"
  | "payload_too_large"
  | "not_implemented"
  | "bad_gateway"
  | "internal_error";

export interface ApiError {
  code: ErrorCode | (string & {});
  message: string;
}

export interface ErrorEnvelope {
  error: ApiError;
}

/* ------------------------------------------------------------------------- */
/* System                                                                    */
/* ------------------------------------------------------------------------- */

export interface Health {
  status: "ok";
  version: string;
}

/** First-run state of a self-hosted instance. Contains no secrets. */
export interface InstanceResponse {
  setup_complete: boolean;
  public_url: string;
  max_users: number;
  user_count: number;
  registration_open: boolean;
  version: string;
}

/** Owner-only instance settings update. Omitted fields keep their value. */
export interface InstancePatch {
  public_url?: string;
  max_users?: number;
}

/* ------------------------------------------------------------------------- */
/* Auth and vault                                                            */
/* ------------------------------------------------------------------------- */

export type StorageMode = "encrypted" | "plain";

/** The first account on an instance is its owner. */
export type UserRole = "owner" | "user";

export interface User {
  id: string;
  username: string;
  storage_mode: StorageMode;
  /** Optional in client fixtures; the server always returns it. */
  role?: UserRole;
  created_at: string;
}

export interface VaultKdf {
  algo: "argon2id";
  /** Base64-encoded Argon2id salt. */
  salt_b64: string;
  /** Memory cost in KiB. */
  m_cost: number;
  /** Iterations. */
  t_cost: number;
  /** Parallelism. */
  p_cost: number;
}

/** Client-generated vault for encrypted storage. The server never sees the PIN. */
export interface EncryptedVault {
  version: 1;
  mode: "encrypted";
  kdf: VaultKdf;
  /** 32-byte DEK wrapped with the PIN-derived KEK, base64. */
  wrapped_dek_b64: string;
  /** Client-generated verifier used by the server to check a submitted DEK. */
  verifier_b64: string;
}

/** Plain mode stores content unencrypted and has no key material. */
export interface PlainVault {
  version: 1;
  mode: "plain";
}

export type Vault = EncryptedVault | PlainVault;

export interface RegisterRequestPlain {
  username: string;
  password: string;
  storage_mode: "plain";
  vault?: PlainVault;
}

export interface RegisterRequestEncrypted {
  username: string;
  password: string;
  storage_mode: "encrypted";
  vault: EncryptedVault;
}

export type RegisterRequest = RegisterRequestPlain | RegisterRequestEncrypted;

interface SetupRequestBase {
  /** Public web origin, absolute http(s), no trailing slash. */
  public_url: string;
  /** Defaults to 1 and must be 1-1000. */
  max_users?: number;
  username: string;
  password: string;
}

/** First-run setup. The created account is the instance owner. */
export type SetupRequest = SetupRequestBase &
  (
    | { storage_mode: "plain"; vault?: PlainVault }
    | { storage_mode: "encrypted"; vault: EncryptedVault }
  );

export interface LoginRequest {
  username: string;
  password: string;
}

export interface AuthResponse {
  user: User;
  token: string;
}

export interface LoginResponse extends AuthResponse {
  vault: Vault;
}

export interface UnlockRequest {
  /** Base64 of the raw 32-byte DEK. TLS only. */
  dek_b64: string;
}

export interface UnlockResponse {
  unlocked: true;
}

export interface LockResponse {
  locked: true;
}

export interface OkResponse {
  ok: true;
}

export interface SessionResponse {
  user: User;
  expires_at: string;
  locked: boolean;
}

/* ------------------------------------------------------------------------- */
/* Chats and messages                                                        */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "unknown";

/**
 * Public chat shape. The server tracks an internal `updated_at` column for
 * `/sync`, but it is not part of this payload; use the sync `cursor`.
 */
export interface Chat {
  id: string;
  title: string;
  kind: ChatKind;
  avatar_url: string | null;
  last_message_at: string | null;
  unread_count: number;
  archived: boolean;
  muted: boolean;
  /** Where the chat originated. */
  source: "whatsapp" | "local";
  /**
   * Short preview of the newest message. Deleted messages render as
   * `Message deleted`; media without a caption renders as `Photo`, `Video`,
   * `Audio`, `Document`, or `Sticker`.
   */
  last_message_preview: string | null;
}

export interface ChatsResponse {
  chats: Chat[];
}

/** Bootstrap chat entry; `chat` is the public chat shape. */
export interface ChatWithLastMessage {
  chat: Chat;
  last_message: Message | null;
}

/**
 * Internal sync cursor column (`chats.updated_at`, `messages.updated_at`).
 *
 * Not part of the public `Chat` or `Message` payloads. Clients page with the
 * `cursor` fields on `BootstrapResponse` and `SyncResponse` instead.
 */
export type InternalUpdatedAt = string;

/** One-request client bootstrap. `chats` holds at most the first 500 entries. */
export interface BootstrapResponse {
  user: User;
  chats: ChatWithLastMessage[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus;
  /** RFC 3339 with milliseconds; pass as `since` to `/sync`. */
  cursor: string;
  server_time: string;
}

/**
 * Delta sync result.
 *
 * Rows are selected with `updated_at >= since`, so updates that share the
 * cursor millisecond appear again. Merge idempotently by `id`.
 */
export interface SyncResponse {
  chats: Chat[];
  messages: Message[];
  contacts: Contact[];
  whatsapp: WhatsAppStatus;
  /** Max `updated_at` among returned rows, or `since` when nothing changed. */
  cursor: string;
  /** True when the 500-message cap was hit; page with `cursor`. */
  has_more: boolean;
}

export interface SyncQuery {
  /** RFC 3339 timestamp, normally the previous response's `cursor`. */
  since: string;
}

export type Direction = "incoming" | "outgoing";

export type MessageKind =
  | "text"
  | "image"
  | "video"
  | "audio"
  | "document"
  | "sticker"
  | "system";

export type MediaKind = "image" | "video" | "audio" | "document" | "sticker";

export type DeliveryStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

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
}

export interface Reaction {
  emoji: string;
  sender_id: string;
  timestamp: string;
}

export interface Message {
  id: string;
  chat_id: string;
  sender_id: string;
  direction: Direction;
  kind: MessageKind;
  /** Null when deleted/hidden, or for media-only messages. */
  text: string | null;
  media: MediaRef | null;
  timestamp: string;
  edited_at: string | null;
  /** Derived flag: true whenever `deleted_at` is set. */
  deleted: boolean;
  deleted_at: string | null;
  deleted_reason: string | null;
  view_once: boolean;
  viewed_at: string | null;
  reply_to: string | null;
  reactions: Reaction[];
  status: DeliveryStatus;
  /** Bridge-specific metadata. Opaque; do not rely on its shape. */
  raw_metadata: Record<string, unknown> | null;
}

export interface MessagePage {
  messages: Message[];
  has_more: boolean;
  /** Pass as `before` for the next page. */
  next_cursor: string | null;
}

interface MessageCreateBase {
  reply_to?: string;
  view_once?: boolean;
}

export type MessageCreate = MessageCreateBase &
  (
    | { text: string; media_ids?: string[] }
    | { text?: string; media_ids: string[] }
  );

export interface MessagePatch {
  text: string;
}

export interface ViewedResponse {
  viewed: true;
}

export type MessageListQuery = {
  before?: string;
  limit?: number;
  include_deleted?: "1";
};

/* ------------------------------------------------------------------------- */
/* Media                                                                     */
/* ------------------------------------------------------------------------- */

export interface MediaResponse {
  media: MediaRef;
}

/* ------------------------------------------------------------------------- */
/* WhatsApp                                                                  */
/* ------------------------------------------------------------------------- */

export type WhatsAppConnectionState =
  | "disconnected"
  | "pairing"
  | "connected"
  | "error";

export interface WhatsAppStatus {
  state: WhatsAppConnectionState;
  connected: boolean;
  /** E.164 phone number once paired. */
  phone_number: string | null;
  last_error: string | null;
  updated_at: string;
}

export interface Contact {
  /** WhatsApp JID or equivalent stable contact id. */
  id: string;
  name: string | null;
  phone_number: string | null;
  avatar_url: string | null;
}

export interface WhatsAppContactsResponse {
  contacts: Contact[];
}

/* ------------------------------------------------------------------------- */
/* WebSocket events                                                          */
/* ------------------------------------------------------------------------- */

export const WS_EVENT_TYPES = [
  "ready",
  "message.new",
  "message.updated",
  "message.deleted",
  "chat.updated",
  "receipt",
  "presence",
  "typing",
  "whatsapp.qr",
  "whatsapp.status",
  "vault.locked",
  "vault.unlocked",
  "error",
] as const;

export type WsEventType = (typeof WS_EVENT_TYPES)[number];

export interface ReadyEvent {
  type: "ready";
  data: {
    version: string;
    protocol: typeof WS_PROTOCOL_VERSION;
    user_id?: string | null;
  };
}

export interface MessageNewEvent {
  type: "message.new";
  data: { message: Message };
}

export interface MessageUpdatedEvent {
  type: "message.updated";
  data: { message: Message };
}

export interface MessageDeletedEvent {
  type: "message.deleted";
  data: {
    message_id: string;
    chat_id: string;
    deleted_at: string;
    deleted_reason: string | null;
  };
}

export interface ChatUpdatedEvent {
  type: "chat.updated";
  data: { chat: Chat };
}

export interface ReceiptEvent {
  type: "receipt";
  data: {
    chat_id: string;
    message_ids: string[];
    status: "sent" | "delivered" | "read";
    timestamp: string;
  };
}

export interface PresenceEvent {
  type: "presence";
  data: {
    chat_id: string;
    user_id: string;
    status: "online" | "offline";
    timestamp: string;
  };
}

export interface TypingEvent {
  type: "typing";
  data: {
    chat_id: string;
    user_id: string;
    is_typing: boolean;
    timestamp: string;
  };
}

export interface WhatsAppQrEvent {
  type: "whatsapp.qr";
  data: {
    /** Raw pairing payload; render as a QR code client-side. */
    qr: string;
    expires_at: string;
  };
}

export interface WhatsAppStatusEvent {
  type: "whatsapp.status";
  data: WhatsAppStatus;
}

export interface VaultLockedEvent {
  type: "vault.locked";
  data: Record<string, never>;
}

export interface VaultUnlockedEvent {
  type: "vault.unlocked";
  data: Record<string, never>;
}

export interface WsErrorEvent {
  type: "error";
  data: {
    code: string;
    message: string;
    request_id: string | null;
  };
}

export type WsEvent =
  | ReadyEvent
  | MessageNewEvent
  | MessageUpdatedEvent
  | MessageDeletedEvent
  | ChatUpdatedEvent
  | ReceiptEvent
  | PresenceEvent
  | TypingEvent
  | WhatsAppQrEvent
  | WhatsAppStatusEvent
  | VaultLockedEvent
  | VaultUnlockedEvent
  | WsErrorEvent;

/** Client-to-server WebSocket frame in the phase 0 protocol. */
export type WsClientEvent = { type: "ping" } | { type: "pong" };

export function isWsEventType(value: string): value is WsEventType {
  return (WS_EVENT_TYPES as readonly string[]).includes(value);
}
