import type { MetaSource } from "../types.js";

/* ------------------------------------------------------------------------- */
/* Normalized webhook events                                                 */
/* ------------------------------------------------------------------------- */

export interface IncomingAttachment {
  /** Raw Meta attachment type: image, video, audio, file, sticker, ... */
  type: string;
  url: string;
  mime_type: string | null;
  file_name: string | null;
}

export interface IncomingMessage {
  kind: "message";
  chat_id: string;
  sender_id: string;
  timestamp: string;
  message_id: string;
  direction: "incoming" | "outgoing";
  text: string | null;
  attachments: IncomingAttachment[];
  reply_to: string | null;
  quick_reply_payload: string | null;
  is_echo: boolean;
  /** Defensive mapping for payloads that expose a disappearing/view-once flag. */
  view_once: boolean;
  ephemeral: boolean;
}

export interface IncomingReaction {
  kind: "reaction";
  chat_id: string;
  sender_id: string;
  message_id: string;
  emoji: string;
  remove: boolean;
  timestamp: string;
}

export interface IncomingRead {
  kind: "read";
  chat_id: string;
  sender_id: string;
  message_ids: string[];
  watermark_ms: number | null;
  timestamp: string;
}

export interface IncomingDelivery {
  kind: "delivery";
  chat_id: string;
  sender_id: string;
  message_ids: string[];
  watermark_ms: number | null;
  timestamp: string;
}

export interface IncomingTyping {
  kind: "typing";
  chat_id: string;
  sender_id: string;
  is_typing: boolean;
  timestamp: string;
}

export interface IncomingDelete {
  kind: "delete";
  chat_id: string;
  message_id: string;
  timestamp: string;
  reason: string | null;
}

export type IncomingEvent =
  | IncomingMessage
  | IncomingReaction
  | IncomingRead
  | IncomingDelivery
  | IncomingTyping
  | IncomingDelete;

export interface NormalizedEntry {
  remote_id: string;
  source: MetaSource;
  events: IncomingEvent[];
}

/* ------------------------------------------------------------------------- */
/* Helpers                                                                   */
/* ------------------------------------------------------------------------- */

type AnyRecord = Record<string, unknown>;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function boolValue(value: unknown): boolean {
  return value === true;
}

/** Boolean-ish flag from webhook payloads (booleans, "true"/"1"). */
function flagValue(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== "string") return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "true" || normalized === "1" || normalized === "yes";
}

function objectValue(value: unknown): AnyRecord | null {
  return isRecord(value) ? value : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Meta timestamps are milliseconds; tolerate seconds and numeric strings. */
export function timestampToMillis(value: unknown): number | null {
  const parsed = numberValue(value);
  if (parsed === null || parsed <= 0) return null;
  return parsed < 1_000_000_000_000 ? Math.round(parsed * 1000) : Math.round(parsed);
}

export function toIsoTimestamp(value: unknown): string {
  const millis = timestampToMillis(value);
  return new Date(millis ?? Date.now()).toISOString();
}

function fileNameFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    if (name.length === 0) return null;
    return name.slice(0, 255);
  } catch {
    return null;
  }
}

function inferMimeType(type: string): string | null {
  switch (type) {
    case "image":
    case "story_mention":
      return "image/jpeg";
    case "video":
    case "reel":
    case "ig_reel":
      return "video/mp4";
    case "audio":
      return "audio/mpeg";
    case "sticker":
      return "image/webp";
    case "file":
      return "application/octet-stream";
    default:
      return null;
  }
}

function attachmentsFrom(value: unknown): IncomingAttachment[] {
  if (!Array.isArray(value)) return [];
  const result: IncomingAttachment[] = [];
  for (const item of value) {
    const attachment = objectValue(item);
    if (attachment === null) continue;
    const payload = objectValue(attachment["payload"]);
    if (payload === null) continue;
    const url = stringValue(payload["url"]);
    if (url === null) continue;
    const type = stringValue(attachment["type"]) ?? "unknown";
    const mime =
      stringValue(payload["mime_type"]) ??
      stringValue(payload["mimeType"]) ??
      inferMimeType(type);
    const name =
      stringValue(payload["name"]) ??
      stringValue(payload["filename"]) ??
      stringValue(payload["title"]) ??
      fileNameFromUrl(url);
    result.push({ type, url, mime_type: mime, file_name: name });
  }
  return result;
}

function messageIdsFrom(value: unknown): string[] {
  if (typeof value === "string" && value.length > 0) return [value];
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.length > 0) result.push(item);
  }
  return result;
}

/* ------------------------------------------------------------------------- */
/* Entry normalization                                                       */
/* ------------------------------------------------------------------------- */

function normalizeMessagingItem(
  item: AnyRecord,
  source: MetaSource,
): IncomingEvent[] {
  const sender = objectValue(item["sender"]);
  const recipient = objectValue(item["recipient"]);
  const senderId = stringValue(sender?.["id"]);
  const recipientId = stringValue(recipient?.["id"]);
  if (senderId === null && recipientId === null) return [];
  const timestamp = toIsoTimestamp(item["timestamp"]);

  const events: IncomingEvent[] = [];

  const message = objectValue(item["message"]);
  if (message !== null) {
    const isEcho = boolValue(message["is_echo"]);
    const chatId = isEcho ? recipientId : senderId;
    const activeSender = isEcho ? (senderId ?? recipientId) : senderId;
    const messageId = stringValue(message["mid"]);
    if (chatId !== null && activeSender !== null && messageId !== null) {
      if (boolValue(message["is_deleted"])) {
        events.push({
          kind: "delete",
          chat_id: chatId,
          message_id: messageId,
          timestamp,
          reason: "deleted_by_meta",
        });
      } else {
        const replyTo = objectValue(message["reply_to"]);
        const quickReply = objectValue(message["quick_reply"]);
        const ephemeral =
          boolValue(message["is_ephemeral"]) ||
          boolValue(message["ephemeral"]) ||
          boolValue(message["is_ephemeral_message"]);
        const viewOnce =
          flagValue(message["view_once"]) ||
          flagValue(message["is_view_once"]);
        events.push({
          kind: "message",
          chat_id: chatId,
          sender_id: activeSender,
          timestamp,
          message_id: messageId,
          direction: isEcho ? "outgoing" : "incoming",
          text: stringValue(message["text"]),
          attachments: attachmentsFrom(message["attachments"]),
          reply_to: stringValue(replyTo?.["mid"]),
          quick_reply_payload: stringValue(quickReply?.["payload"]),
          is_echo: isEcho,
          view_once: viewOnce,
          ephemeral,
        });
      }
    }
  }

  const reaction = objectValue(item["reaction"]);
  if (reaction !== null) {
    const messageId = stringValue(reaction["mid"]);
    const action = stringValue(reaction["action"]);
    const emoji =
      stringValue(reaction["emoji"]) ??
      stringValue(reaction["reaction"]) ??
      "unknown";
    if (messageId !== null && senderId !== null) {
      events.push({
        kind: "reaction",
        chat_id: senderId,
        sender_id: senderId,
        message_id: messageId,
        emoji,
        remove:
          action === "unreact" ||
          action === "remove" ||
          emoji === "none" ||
          emoji === "unreact",
        timestamp,
      });
    }
  }

  const read = objectValue(item["read"]);
  if (read !== null && senderId !== null) {
    events.push({
      kind: "read",
      chat_id: senderId,
      sender_id: senderId,
      message_ids: messageIdsFrom(read["mid"]),
      watermark_ms: timestampToMillis(read["watermark"]),
      timestamp,
    });
  }

  const delivery = objectValue(item["delivery"]);
  if (delivery !== null && senderId !== null) {
    events.push({
      kind: "delivery",
      chat_id: senderId,
      sender_id: senderId,
      message_ids: messageIdsFrom(delivery["mids"]),
      watermark_ms: timestampToMillis(delivery["watermark"]),
      timestamp,
    });
  }

  const typing = objectValue(item["typing"]);
  if (typing !== null && senderId !== null) {
    events.push({
      kind: "typing",
      chat_id: senderId,
      sender_id: senderId,
      is_typing:
        typeof typing["is_typing"] === "boolean"
          ? typing["is_typing"]
          : stringValue(typing["status"]) === "typing",
      timestamp,
    });
  }

  // Postbacks have no message id. Keep the useful human-readable title as an
  // ordinary text message so the inbox is not silently empty.
  const postback = objectValue(item["postback"]);
  if (postback !== null && senderId !== null) {
    const title =
      stringValue(postback["title"]) ?? stringValue(postback["payload"]);
    if (title !== null) {
      events.push({
        kind: "message",
        chat_id: senderId,
        sender_id: senderId,
        timestamp,
        message_id: `postback:${senderId}:${timestamp}`,
        direction: "incoming",
        text: title,
        attachments: [],
        reply_to: null,
        quick_reply_payload: null,
        is_echo: false,
        view_once: false,
        ephemeral: false,
      });
    }
  }

  // Silence the unused source warning while keeping the signature explicit for
  // future source-specific fields.
  void source;
  return events;
}

export function normalizeEntry(
  entry: unknown,
  source: MetaSource,
): NormalizedEntry | null {
  const record = objectValue(entry);
  if (record === null) return null;
  const remoteId = stringValue(record["id"]);
  if (remoteId === null) return null;

  const rawItems = Array.isArray(record["messaging"])
    ? record["messaging"]
    : Array.isArray(record["standby"])
      ? record["standby"]
      : [];

  const events: IncomingEvent[] = [];
  for (const item of rawItems) {
    const parsed = objectValue(item);
    if (parsed === null) continue;
    events.push(...normalizeMessagingItem(parsed, source));
  }

  return { remote_id: remoteId, source, events };
}

/**
 * Normalize a Meta webhook payload. The caller selects the source from the
 * top-level `object` field (`page` or `instagram`).
 */
export function normalizeWebhookPayload(
  payload: unknown,
  source: MetaSource,
): NormalizedEntry[] {
  const record = objectValue(payload);
  if (record === null) return [];
  const entries = record["entry"];
  if (!Array.isArray(entries)) return [];
  const result: NormalizedEntry[] = [];
  for (const entry of entries) {
    const normalized = normalizeEntry(entry, source);
    if (normalized !== null) result.push(normalized);
  }
  return result;
}
