/**
 * Internal protocol types shared by the HTTP routes, session manager, adapters,
 * and event delivery. Everything here uses the wire format (snake_case) so
 * objects can be serialized without transformation.
 */

export const SERVICE_NAME = "whatsapp-bridge";
export const SERVICE_VERSION = "0.1.0";

/* ------------------------------------------------------------------------- */
/* Status                                                                    */
/* ------------------------------------------------------------------------- */

export type WhatsAppConnectionState =
  | "disconnected"
  | "pairing"
  | "connected"
  | "error";

export interface WhatsAppStatus {
  state: WhatsAppConnectionState;
  connected: boolean;
  phone_number: string | null;
  last_error: string | null;
  updated_at: string;
}

/* ------------------------------------------------------------------------- */
/* Requests                                                                  */
/* ------------------------------------------------------------------------- */

export interface StartSessionRequest {
  event_url: string;
  internal_base_url: string;
}

export type MediaKind = "image" | "video" | "audio" | "document" | "sticker";

export type MessageKind = MediaKind | "text" | "system";

export type Direction = "incoming" | "outgoing";

export type DeliveryStatus =
  | "pending"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export interface SendMediaInput {
  id: string;
  kind: MediaKind;
  mime_type: string;
  file_name: string | null;
  view_once: boolean;
}

export interface SendRequest {
  remote_id: string;
  text: string | null;
  reply_to_remote_id: string | null;
  view_once: boolean;
  media: SendMediaInput | null;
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

export interface TypingRequest {
  remote_id: string;
  is_typing: boolean;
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
}

/* ------------------------------------------------------------------------- */
/* Events                                                                    */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "unknown";

export interface ChatEventData {
  remote_id: string;
  title: string;
  kind: ChatKind;
  unread_count?: number;
  last_message_at?: string;
}

export interface ContactEventData {
  remote_id: string;
  name?: string;
  phone_number?: string;
}

export interface MessageChatRef {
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
  text?: string;
  media?: MediaRef;
  view_once: boolean;
  reply_to_remote_id?: string;
  status?: DeliveryStatus;
  /** True for messages imported from WhatsApp history. */
  historical?: boolean;
}

export interface MessageEventData {
  chat: MessageChatRef;
  message: BridgeMessage;
  raw_metadata?: Record<string, unknown>;
}

export interface ConnectionEventData {
  state: WhatsAppConnectionState;
  phone_number?: string;
  last_error?: string;
}

export interface QrEventData {
  qr: string;
  expires_at: string;
}

export interface MessageUpdateEventData {
  chat_remote_id: string;
  message_remote_id: string;
  text?: string;
  edited_at?: string;
  status?: DeliveryStatus;
  reactions?: BridgeReaction[];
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

export type ReceiptStatus = "sent" | "delivered" | "read";

export interface ReceiptEventData {
  chat_remote_id: string;
  message_remote_ids: string[];
  status: ReceiptStatus;
  timestamp: string;
}

export interface PresenceEventData {
  chat_remote_id: string;
  sender_remote_id: string;
  status: "online" | "offline";
  timestamp: string;
}

export interface TypingEventData {
  chat_remote_id: string;
  sender_remote_id: string;
  is_typing: boolean;
  timestamp: string;
}

export interface ContactsEventData {
  contacts: ContactEventData[];
}

export interface HistoryEventData {
  chats: ChatEventData[];
  contacts: ContactEventData[];
  messages: MessageEventData[];
}

export interface BridgeReaction {
  emoji: string;
  sender_id: string;
  timestamp: string;
}

export interface BridgeEventDataMap {
  qr: QrEventData;
  connection: ConnectionEventData;
  chat: ChatEventData;
  message: MessageEventData;
  message_update: MessageUpdateEventData;
  message_delete: MessageDeleteEventData;
  reaction: ReactionEventData;
  receipt: ReceiptEventData;
  presence: PresenceEventData;
  typing: TypingEventData;
  contacts: ContactsEventData;
  history: HistoryEventData;
}

export type BridgeEventType = keyof BridgeEventDataMap;

export type BridgeEventPayload = {
  [K in BridgeEventType]: { type: K; data: BridgeEventDataMap[K] };
}[BridgeEventType];

export interface EventEnvelope<T extends BridgeEventType = BridgeEventType> {
  type: T;
  user_id: string;
  event_id: string;
  timestamp: string;
  data: BridgeEventDataMap[T];
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type BridgeErrorCode =
  | "unauthorized"
  | "bad_request"
  | "not_found"
  | "locked"
  | "bridge_unavailable"
  | "internal_error";
