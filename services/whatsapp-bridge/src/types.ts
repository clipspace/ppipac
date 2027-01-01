/**
 * Internal protocol types shared by the HTTP routes, session manager, adapters,
 * and event delivery. Everything here uses the wire format (snake_case) so
 * objects can be serialized without transformation.
 */

import type { WhatsAppErrorCode } from "./whatsapp/pairing.js";

export const SERVICE_NAME = "whatsapp-bridge";
export const SERVICE_VERSION = "0.1.0";

/* ------------------------------------------------------------------------- */
/* Status                                                                    */
/* ------------------------------------------------------------------------- */

export type WhatsAppConnectionState =
  | "disconnected"
  | "reconnecting"
  | "pairing"
  | "connected"
  | "error";

export interface WhatsAppStatus {
  state: WhatsAppConnectionState;
  connected: boolean;
  phone_number: string | null;
  last_error: string | null;
  /**
   * Stable reason for `last_error` (see `WhatsAppErrorCode`), so a client maps
   * the failure to its own copy instead of matching our sentences.
   */
  last_error_code: WhatsAppErrorCode | null;
  updated_at: string;
  /**
   * Monotonic bridge status sequence. Carried on connection events so the
   * server can discard delayed/out-of-order updates from an older socket.
   */
  sequence?: number;
}

/* ------------------------------------------------------------------------- */
/* Requests                                                                  */
/* ------------------------------------------------------------------------- */

export interface StartSessionRequest {
  event_url: string;
  internal_base_url: string;
  /**
   * Ask Baileys for an 8-character pairing code instead of a QR, so the phone
   * can link through WhatsApp -> Linked devices -> Link with phone number.
   * Digits only, with the country code (`420777123456`).
   */
  phone_number?: string;
  /**
   * Explicit user pairing action: when stored credentials already belong to a
   * linked device, replace them with a fresh unregistered identity so a new QR
   * or phone pairing code can be issued. Automatic reconnects never set this.
   */
  replace?: boolean;
}

/** Short-lived code shown on the linking screen. */
export interface PairingCodeEventData {
  code: string;
  phone_number: string;
  expires_at: string;
  /** When the code was issued (optional additive field). */
  issued_at?: string;
}

export type MediaKind = "image" | "video" | "audio" | "document" | "sticker";

export type MessageKind = MediaKind | "text" | "poll" | "system";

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
  /** Audio only: mark as a voice note (`ptt`). */
  voice_note?: boolean;
  /** Audio only: known duration, used to fill `seconds` on the wire. */
  duration_ms?: number | null;
}

/**
 * Sanitized quoted-message context sent with an explicit private reply
 * (a group/status message quoted in a 1:1 chat). The bridge rebuilds a safe
 * wire `quotedMessage` from it when the source message is not in the live
 * cache; it never carries media bytes or local paths.
 */
export interface SendReplySnapshot {
  remote_id?: string | null;
  sender_remote_id?: string | null;
  sender_name?: string | null;
  kind?: string | null;
  text?: string | null;
  text_snippet?: string | null;
  media_kind?: string | null;
  media_mime_type?: string | null;
  view_once?: boolean | null;
  deleted?: boolean | null;
  from_me?: boolean | null;
}

export interface SendRequest {
  remote_id: string;
  text: string | null;
  reply_to_remote_id: string | null;
  /**
   * Explicit cross-chat quote context for a private reply. Only used when
   * `reply_to_chat_remote_id` names another chat than `remote_id`; ordinary
   * same-chat replies keep the cached/live quote path and ignore these fields.
   */
  reply_to_chat_remote_id?: string | null;
  reply_to_participant?: string | null;
  reply_to_snapshot?: SendReplySnapshot | null;
  reply_to_from_me?: boolean | null;
  view_once: boolean;
  media: SendMediaInput | null;
  /** JIDs the text mentions. WhatsApp shows them as tappable names. */
  mentions?: string[];
  /** Mark `@all` as a group-wide mention so WhatsApp renders it as one. */
  mention_all?: boolean;
  /** Native poll to create; mutually exclusive with `media`. */
  poll: SendPollInput | null;
  /**
   * Sender-generated idempotency key. Concurrent or repeated sends with the
   * same key in the same chat call WhatsApp once and return the same result;
   * echoes of that send carry the key back so the server merges them.
   */
  client_id?: string | null;
}

/** Poll create payload shared with the server's `POST /chats/:id/polls`. */
export interface SendPollInput {
  id?: string;
  question: string;
  options: Array<string | PollInputOption>;
  multiple?: boolean;
  anonymous?: boolean;
  /** WhatsApp has no native expiry; kept for the generic contract. */
  expires_at?: string | null;
}

export interface PollInputOption {
  id?: string;
  text: string;
}

export interface ReactRequest {
  remote_id: string;
  message_remote_id: string;
  /** Empty string removes the current reaction. */
  emoji: string;
  /** The server asks to remove `emoji` instead of adding it. */
  remove?: boolean;
}

export interface PinRequest {
  remote_id: string;
  message_remote_id: string;
  pinned: boolean;
  /** How long WhatsApp should keep the pin; defaults to 7 days on pin. */
  duration_seconds?: 86400 | 604800 | 2592000;
  /** Sender (participant) JID of the target message in a group. */
  sender_remote_id?: string;
  /** Whether the linked account sent the target message. */
  from_me?: boolean;
}

export interface VoteRequest {
  remote_id: string;
  message_remote_id: string;
  /** The voter's new full selection; an empty list removes the ballot. */
  option_ids: string[];
  /**
   * Option labels aligned with `option_ids`, so a recovered bridge poll whose
   * option ids differ from this server's UUIDs can still map the ballot.
   */
  option_texts?: string[];
  /**
   * WhatsApp timestamp (ms) of the poll creation message, sent by the server
   * so history recovery for an unknown poll anchors at the poll instead of
   * only the newest messages around `now`.
   */
  poll_timestamp_ms?: number;
  poll_id?: string | null;
}

export interface PollCloseRequest {
  remote_id: string;
  message_remote_id: string;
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

/** What a chat's mute should let through: everything, mentions only, or nothing. */
export type MuteMode = "all" | "mentions" | "none";

/** What the platform actually applied; `none` is muted, `all` is unmuted. */
export type MutePlatformMode = "all" | "none";

/**
 * Mute or unmute a chat on the network.
 *
 * `chat_id` is the remote JID (the shared bridge contract names it that way).
 * `seconds` is the mute duration; omitting it means "until I say otherwise".
 * `mode` is optional for older callers: when absent, `muted` maps to
 * `none` (mute) or `all` (unmute). When present it is authoritative.
 */
export interface MuteRequest {
  chat_id: string;
  muted?: boolean;
  seconds?: number;
  mode?: MuteMode;
}

/**
 * Structured propagation result. A bridge answers 200 with `applied: false`
 * when the request is valid but this source cannot perform it (for example
 * mentions-only mutes), so the server can keep the local mute and say so.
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
  /** Canonical id the source's send route accepts (WhatsApp JID). */
  remote_id: string;
  /** Platform user id; WhatsApp mirrors `remote_id`. */
  user_id?: string;
  title: string;
  username?: string;
  /** E.164 phone (`+420…`) when the source knows the person's number. */
  phone?: string;
  avatar_url?: string;
  /** True when a direct chat with this person is already known. */
  existing_chat?: boolean;
}

/** Body for opening or resolving a 1:1 chat with one person. */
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
  /** True when the bridge created a network thread; false when only resolved. */
  created?: boolean;
  /** Set when the first send has to create the platform thread. */
  needs_send?: boolean;
}

/* ------------------------------------------------------------------------- */
/* Group administration                                                      */
/* ------------------------------------------------------------------------- */

/**
 * What to do with the named participants. `add`/`remove` change membership;
 * `promote`/`demote` change the admin role.
 */
export type GroupParticipantAction = "add" | "remove" | "promote" | "demote";

/** Every group request names the group by its remote JID (`…@g.us`). */
export interface GroupSubjectRequest {
  group_id: string;
  subject: string;
}

export interface GroupDescriptionRequest {
  group_id: string;
  description: string;
}

export interface GroupParticipantsRequest {
  group_id: string;
  participants: string[];
  action: GroupParticipantAction;
}

/**
 * Group settings an admin can flip. Only the fields present are touched, so a
 * single toggle never resets the others. `approval_required` asks WhatsApp to
 * approve new members before they join.
 */
export interface GroupSettingsRequest {
  group_id: string;
  announcement?: boolean;
  locked?: boolean;
  approval_required?: boolean;
}

export interface GroupLeaveRequest {
  group_id: string;
}

export interface SendResult {
  remote_message_id: string;
  timestamp: string;
  /**
   * Canonical poll state for poll sends (additive). Lets the server store the
   * same option ids the bridge used to resolve native vote hashes.
   */
  poll?: BridgePoll;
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
  /** Server media flags; required by the server's MediaRef deserializer. */
  view_once: boolean;
  ephemeral: boolean;
  /** Audio only: the sender used the voice-note (push-to-talk) recorder. */
  voice_note?: boolean;
  /**
   * Audio only: waveform peaks normalised to 0-100, in the server's `Vec<u32>`
   * contract (serialized as a JSON array on the wire). Absent or `null` when
   * WhatsApp did not send a waveform; the bridge never invents one.
   */
  waveform?: number[] | null;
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

/**
 * One person's ballot on a native poll, as far as this bridge could see it.
 *
 * WhatsApp's "hide voter names" flag does not hide the ballots from a linked
 * device, so anonymous polls carry these too and the UI decides how to label
 * them. `id` is the voter JID; `name` is filled from a push name or the contact
 * map when the bridge knows one, and the server resolves the rest.
 */
export interface PollVoter {
  id: string;
  name?: string | null;
  /** Stable option ids this voter selected. */
  options: string[];
}

/**
 * Native WhatsApp poll state in the generic contract shape.
 *
 * `totals` is always the aggregate tally and `voters` is the ballot list this
 * bridge counted, including on polls that hide voter names (the `anonymous`
 * flag stays for the UI).
 */
export interface BridgePoll {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  native: boolean;
  /**
   * Native polls only, and only when true: `totals` counts the ballots this
   * bridge received itself (the poll came from history, the session
   * reconnected since, or the poll was created by someone else), so it is a
   * lower bound on WhatsApp's own tally. WhatsApp has no API that returns a
   * poll's current results.
   *
   * A partial tally whose counts are all zero is *unknown*: this bridge never
   * saw a ballot and cannot say the poll has no votes. Clients must not render
   * that as `0 votes`.
   */
  counts_partial?: boolean;
  votes: PollVote[];
  voters: PollVoter[];
  totals: PollTotal[];
}

/* ------------------------------------------------------------------------- */
/* Events                                                                    */
/* ------------------------------------------------------------------------- */

export type ChatKind = "direct" | "group" | "channel" | "unknown";

export interface ChatEventData {
  remote_id: string;
  title: string;
  kind: ChatKind;
  /**
   * The LID form of `remote_id` when the bridge rewrote it to a phone JID.
   * The server stores it as an alias so late LID traffic finds this chat.
   */
  lid_remote_id?: string;
  unread_count?: number;
  /**
   * True when this is a snapshot replayed from history sync, not a live
   * update. The server must not let it clear unread raised since.
   */
  historical?: boolean;
  last_message_at?: string;
  /** Local archive flag from WhatsApp (`chat.archived`). */
  archived?: boolean;
  /** Pinned chats expose the pin timestamp in WhatsApp. */
  pinned?: boolean;
  /**
   * The instant WhatsApp's mute ends, or `null` when the chat is not muted.
   * Sent on every chat event — the key is never omitted.
   */
  muted_until?: string | null;
  /** Disappearing-message timer in seconds, when the chat has one. */
  ephemeral_seconds?: number | null;
}

export type ContactNameSource = "saved" | "verified" | "notify";

export interface ContactEventData {
  remote_id: string;
  /** The LID form when `remote_id` was rewritten to a phone JID. */
  lid_remote_id?: string;
  /** Best display name by source priority: saved > verified > push notify. */
  name?: string;
  /** Where `name` came from; usernames are never used as display names. */
  name_source?: ContactNameSource;
  /** Address-book name, when WhatsApp supplied one. */
  saved_name?: string;
  /** Business/verified name, when WhatsApp supplied one. */
  verified_name?: string;
  /** Contact's own push name (`notify`), when WhatsApp supplied one. */
  notify_name?: string;
  phone_number?: string;
  /** WhatsApp profile picture URL, when the sync payload carries one. */
  avatar_url?: string | null;
  status_text?: string;
}

/** Name facts the bridge remembers per contact so a push update cannot downgrade a saved name. */
export interface KnownContactNameState {
  saved_name?: string;
  verified_name?: string;
  notify_name?: string;
}

export interface MessageChatRef {
  remote_id: string;
  title: string;
  kind: ChatKind;
  /** The LID form of `remote_id` when the bridge rewrote it to a phone JID. */
  lid_remote_id?: string;
}

export interface QuotedMessageSnapshot {
  remote_id?: string;
  sender_remote_id?: string;
  sender_name?: string;
  kind?: MessageKind;
  text_snippet?: string;
  media_kind?: MediaKind;
  media_mime_type?: string;
  view_once?: boolean;
  deleted?: boolean;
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
  /** Present when `kind` is `"poll"`. */
  poll?: BridgePoll;
  view_once: boolean;
  reply_to_remote_id?: string;
  /**
   * Bounded snapshot of the quoted message from `contextInfo.quotedMessage`,
   * so the server can render a reply preview when the target row is not stored.
   */
  quoted_snapshot?: QuotedMessageSnapshot;
  status?: DeliveryStatus;
  /** True for messages imported from WhatsApp history. */
  historical?: boolean;
  /** Ephemeral (disappearing-message) chat or wrapper was present. */
  ephemeral?: boolean;
  /** RFC 3339 instant the sender's timer will drop this message. */
  expires_at?: string;
  /** WhatsApp starred flag, when present. */
  starred?: boolean;
  /**
   * Sender idempotency key echoed on our own outbound messages when known,
   * so the server can reconcile the echo with its optimistic/failed row.
   */
  client_id?: string;
}

export interface MessageEventData {
  chat: MessageChatRef;
  message: BridgeMessage;
  raw_metadata?: Record<string, unknown>;
}

/**
 * A media attachment that failed at first (usually because the vault was
 * locked) and succeeded on a later retry. The message already exists, so the
 * server only links the new media row to it and broadcasts an update.
 */
export interface MessageMediaEventData {
  chat_remote_id: string;
  message_remote_id: string;
  media_id: string;
}

export interface ConnectionEventData {
  state: WhatsAppConnectionState;
  phone_number?: string;
  last_error?: string;
  /** See `WhatsAppErrorCode`; absent on ordinary state changes. */
  last_error_code?: WhatsAppErrorCode;
  /** Bridge timestamp of the status this event describes. */
  updated_at: string;
  /** Monotonic bridge sequence for ordering across retries. */
  sequence: number;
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

/** A message was pinned or unpinned in the chat (WhatsApp pin-in-chat addon). */
export interface MessagePinEventData {
  chat_remote_id: string;
  message_remote_id: string;
  pinned: boolean;
  pinned_at: string;
  duration_seconds?: number;
  expires_at?: string | null;
  actor_remote_id?: string;
  actor_name?: string;
  from_me: boolean;
}

export interface ReactionEventData {
  chat_remote_id: string;
  message_remote_id: string;
  emoji: string;
  sender_remote_id: string;
  sender_name?: string;
  timestamp: string;
  remove?: boolean;
  /** True when the linked account itself sent the reaction. */
  from_me: boolean;
}

export interface PollEventData {
  chat_remote_id: string;
  message_remote_id: string;
  poll: BridgePoll;
  thread_id?: string | null;
}

/**
 * WhatsApp status/story. Kept separate from `message` so statuses never leak
 * into the normal inbox; `chat.kind` stays "unknown" for backwards
 * compatibility with clients that only know the four contract kinds.
 */
export interface StatusEventData {
  chat: MessageChatRef;
  message: BridgeMessage;
}

export interface CallEventData {
  chat_remote_id: string;
  call_id: string;
  sender_remote_id: string;
  timestamp: string;
  status:
    | "offer"
    | "ringing"
    | "preaccept"
    | "accept"
    | "reject"
    | "timeout"
    | "terminate"
    | "transport"
    | "relaylatency";
  is_video: boolean;
  is_group: boolean;
  offline: boolean;
  caller_phone_number?: string;
  latency_ms?: number;
}

export interface GroupParticipantData {
  remote_id: string;
  name?: string;
  phone_number?: string;
  admin: "admin" | "superadmin" | null;
}

export interface GroupEventData {
  remote_id: string;
  subject?: string;
  description?: string;
  owner_remote_id?: string;
  announce?: boolean;
  restrict?: boolean;
  /** New members need admin approval (`joinApprovalMode`). */
  approval_required?: boolean;
  is_community?: boolean;
  size?: number;
  ephemeral_seconds?: number | null;
  action?: "add" | "remove" | "promote" | "demote" | "modify" | "join_request";
  author_remote_id?: string;
  participants?: GroupParticipantData[];
}

export interface NewsletterEventData {
  remote_id: string;
  event: "reaction" | "view" | "participants" | "settings";
  message_remote_id?: string;
  count?: number;
  reaction_code?: string;
  reaction_removed?: boolean;
  user_remote_id?: string;
  new_role?: string;
  action?: string;
  settings?: Record<string, unknown>;
}

export type ReceiptStatus = "sent" | "delivered" | "read" | "failed";

/** One participant who read (or played) a message, as WhatsApp named them. */
export interface ReceiptReaderData {
  message_remote_id: string;
  user_remote_id: string;
  timestamp: string;
}

export interface ReceiptEventData {
  chat_remote_id: string;
  message_remote_ids: string[];
  status: ReceiptStatus;
  timestamp: string;
  /**
   * Per-reader identity for group read receipts. Empty when WhatsApp sends
   * only an aggregate ack (1:1, or a device that hides read receipts), so the
   * server never has to invent names.
   */
  readers: ReceiptReaderData[];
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
  pairing_code: PairingCodeEventData;
  connection: ConnectionEventData;
  chat: ChatEventData;
  message: MessageEventData;
  message_media: MessageMediaEventData;
  message_update: MessageUpdateEventData;
  message_delete: MessageDeleteEventData;
  message_pin: MessagePinEventData;
  reaction: ReactionEventData;
  poll: PollEventData;
  poll_update: PollEventData;
  receipt: ReceiptEventData;
  presence: PresenceEventData;
  typing: TypingEventData;
  contacts: ContactsEventData;
  history: HistoryEventData;
  status: StatusEventData;
  call: CallEventData;
  group: GroupEventData;
  newsletter: NewsletterEventData;
}

export type BridgeEventType = keyof BridgeEventDataMap;

export type BridgeEventPayload = {
  [K in BridgeEventType]: { type: K; data: BridgeEventDataMap[K] };
}[BridgeEventType];

/**
 * Sources named by the beta bridge protocol. This bridge only speaks WhatsApp,
 * so it stamps every envelope with `"whatsapp"`; the server rejects legacy
 * (account-less) events from any other source.
 */
export type BridgeSource = "whatsapp";

/**
 * Beta event envelope. `account_id`/`source` route an event to a bridge
 * account on the server; WhatsApp sessions are still user-level (legacy), so
 * `account_id` stays `null` while `source` is always `"whatsapp"`.
 */
export interface EventEnvelope<T extends BridgeEventType = BridgeEventType> {
  type: T;
  user_id: string;
  account_id: string | null;
  source: BridgeSource;
  event_id: string;
  timestamp: string;
  data: BridgeEventDataMap[T];
}

/* ------------------------------------------------------------------------- */
/* Errors                                                                    */
/* ------------------------------------------------------------------------- */

export type BridgeErrorCode =
  | "unauthorized"
  | "forbidden"
  | "bad_request"
  | "invalid_request"
  | "not_found"
  | "locked"
  | "unsupported"
  | "unsupported_source"
  | "rate_limited"
  | "unsupported_capability"
  | "poll_too_old"
  | "poll_secret_unavailable"
  | "bridge_unavailable"
  | "internal_error";
