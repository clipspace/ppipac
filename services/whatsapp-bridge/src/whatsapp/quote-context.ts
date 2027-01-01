/**
 * Safe native cross-chat quote helpers (private reply: group/status message
 * quoted in a 1:1 chat).
 *
 * The wire `contextInfo` is built explicitly from the reporter's snapshot or
 * a cached WAMessage, never from raw media bytes, local paths, or arbitrary
 * message content. Snapshots are sanitized twice: on parse and when building
 * the `quotedMessage` proto payload.
 */

import type {
  MediaKind,
  MessageKind,
  QuotedMessageSnapshot,
  SendRequest,
} from "../types.js";
import {
  chatKindFromJid,
  isWhatsAppJid,
  normalizeUserJid,
  validContactName,
} from "./normalize.js";

export const VIEW_ONCE_PLACEHOLDER_TEXT = "View-once media";
export const DELETED_QUOTE_PLACEHOLDER_TEXT = "This message was deleted";

const QUOTED_TEXT_MAX_CHARS = 200;
const MAX_JID_LENGTH = 256;
const MAX_STANZA_ID_LENGTH = 256;

const MESSAGE_KINDS: readonly MessageKind[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "text",
  "poll",
  "system",
];

const MEDIA_KINDS: readonly MediaKind[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
];

const DEFAULT_MEDIA_MIME: Record<MediaKind, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  document: "application/octet-stream",
  sticker: "image/webp",
};

const SAFE_MIME_RE =
  /^[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}\/[A-Za-z0-9][A-Za-z0-9!#$&^_.+-]{0,63}$/;

export interface RequestReplyContext {
  chatRemoteId: string | null;
  participant: string | null;
  snapshot: unknown;
  fromMe: boolean | null;
}

/**
 * Read the private-reply fields from a send request, accepting snake_case and
 * camelCase keys plus the chat/participant alias spellings.
 */
export function readRequestReplyContext(
  request: SendRequest,
): RequestReplyContext {
  const record = request as unknown as Record<string, unknown>;
  const stringValue = (keys: readonly string[]): string | null => {
    const value = pickValue(record, keys);
    return typeof value === "string" && value.trim() !== ""
      ? value.trim()
      : null;
  };
  const booleanValue = (keys: readonly string[]): boolean | null => {
    const value = pickValue(record, keys);
    return typeof value === "boolean" ? value : null;
  };
  return {
    chatRemoteId: stringValue([
      "reply_to_chat_remote_id",
      "replyToChatRemoteId",
      "reply_to_chat_jid",
      "replyToChatJid",
    ]),
    participant: stringValue([
      "reply_to_participant",
      "replyToParticipant",
      "reply_to_participant_remote_id",
      "replyToParticipantRemoteId",
    ]),
    snapshot: pickValue(record, ["reply_to_snapshot", "replyToSnapshot"]) ?? null,
    fromMe: booleanValue(["reply_to_from_me", "replyToFromMe"]),
  };
}

export interface NormalizedReplySnapshot {
  remote_id?: string;
  sender_remote_id?: string;
  sender_name?: string;
  kind?: MessageKind;
  text?: string;
  media_kind?: MediaKind;
  media_mime_type?: string;
  view_once: boolean;
  deleted: boolean;
  from_me?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickValue(
  record: Record<string, unknown>,
  keys: readonly string[],
): unknown {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null) return value;
  }
  return undefined;
}

function pickString(
  record: Record<string, unknown>,
  keys: readonly string[],
  maxLength: number,
): string | undefined {
  const value = pickValue(record, keys);
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  return trimmed.slice(0, maxLength);
}

function pickBoolean(
  record: Record<string, unknown>,
  keys: readonly string[],
): boolean | undefined {
  const value = pickValue(record, keys);
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Normalize a WhatsApp chat/source JID for quoting.
 *
 * Accepts PN/LID/hosted user JIDs, groups, status and numeric broadcasts.
 * Strips the device suffix, lowercases the domain and folds `@c.us` into
 * `@s.whatsapp.net`. Returns null for anything that is not a valid JID.
 */
export function normalizeQuoteJid(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed === "" || trimmed.length > MAX_JID_LENGTH) return null;
  const normalized = normalizeUserJid(trimmed);
  const at = normalized.indexOf("@");
  if (at <= 0 || at !== normalized.lastIndexOf("@")) return null;
  let user = normalized.slice(0, at);
  if (user.startsWith("+")) user = user.slice(1);
  let domain = normalized.slice(at + 1).toLowerCase();
  if (domain === "c.us") domain = "s.whatsapp.net";
  const candidate = `${user}@${domain}`;
  return isWhatsAppJid(candidate) ? candidate : null;
}

/**
 * Normalize a quoted message's sender/participant JID. Only direct person
 * JIDs are accepted; group/channel/broadcast JIDs are not valid participants.
 */
export function normalizeQuoteParticipant(raw: unknown): string | null {
  const jid = normalizeQuoteJid(raw);
  if (jid === null) return null;
  return chatKindFromJid(jid) === "direct" ? jid : null;
}

/** Bounded, printable WhatsApp stanza id (no whitespace/control chars). */
export function normalizeQuoteStanzaId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (
    trimmed === "" ||
    trimmed.length > MAX_STANZA_ID_LENGTH ||
    /\p{Cc}/u.test(trimmed) ||
    /\s/.test(trimmed)
  ) {
    return null;
  }
  return trimmed;
}

function normalizeQuotedText(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw
    .replace(/\p{Cc}/gu, (char) => (char === "\n" || char === "\t" ? " " : ""))
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return undefined;
  const chars = Array.from(cleaned);
  if (chars.length <= QUOTED_TEXT_MAX_CHARS) return cleaned;
  return `${chars.slice(0, QUOTED_TEXT_MAX_CHARS).join("")}…`;
}

function normalizeMime(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed === "" || trimmed.length > 128) return undefined;
  return SAFE_MIME_RE.test(trimmed) ? trimmed : undefined;
}

/**
 * Lenient normalizer for the `reply_to_snapshot` payload. Accepts snake_case
 * and camelCase keys and both the bridge `text_snippet` and server `text`
 * spellings. Never throws; malformed fields are dropped.
 */
export function normalizeReplySnapshot(
  raw: unknown,
): NormalizedReplySnapshot | null {
  if (!isRecord(raw)) return null;
  const rawKind = pickString(raw, ["kind"], 32)?.toLowerCase();
  const kind =
    rawKind !== undefined && MESSAGE_KINDS.includes(rawKind as MessageKind)
      ? (rawKind as MessageKind)
      : undefined;
  const rawMediaKind = pickString(
    raw,
    ["media_kind", "mediaKind"],
    32,
  )?.toLowerCase();
  const mediaKind =
    rawMediaKind !== undefined &&
    MEDIA_KINDS.includes(rawMediaKind as MediaKind)
      ? (rawMediaKind as MediaKind)
      : kind !== undefined && MEDIA_KINDS.includes(kind as MediaKind)
        ? (kind as MediaKind)
        : undefined;
  const rawRemoteId = pickString(raw, ["remote_id", "remoteId"], 256);
  const remoteId = rawRemoteId === undefined ? undefined : rawRemoteId;
  const rawSender = pickString(
    raw,
    ["sender_remote_id", "senderRemoteId"],
    256,
  );
  const sender = normalizeQuoteParticipant(rawSender) ?? undefined;
  const senderName = validContactName(
    pickString(raw, ["sender_name", "senderName"], 200) ?? null,
  );
  let text: string | undefined;
  for (const key of ["text_snippet", "textSnippet", "text", "caption"]) {
    const candidate = normalizeQuotedText(raw[key]);
    if (candidate !== undefined) {
      text = candidate;
      break;
    }
  }
  const mime = normalizeMime(
    pickValue(raw, [
      "media_mime_type",
      "mediaMimeType",
      "mime_type",
      "mimeType",
    ]),
  );
  const viewOnce = pickBoolean(raw, ["view_once", "viewOnce"]) ?? false;
  const deleted = pickBoolean(raw, ["deleted"]) ?? false;
  const fromMe = pickBoolean(raw, ["from_me", "fromMe"]);
  return {
    ...(remoteId === undefined ? {} : { remote_id: remoteId }),
    ...(sender === undefined ? {} : { sender_remote_id: sender }),
    ...(senderName === undefined ? {} : { sender_name: senderName }),
    ...(kind === undefined ? {} : { kind }),
    ...(text === undefined ? {} : { text }),
    ...(mediaKind === undefined ? {} : { media_kind: mediaKind }),
    ...(mime === undefined ? {} : { media_mime_type: mime }),
    view_once: viewOnce,
    deleted,
    ...(fromMe === undefined ? {} : { from_me: fromMe }),
  };
}

/**
 * Build the wire `contextInfo.quotedMessage` payload from a snapshot.
 *
 * - deleted / view-once snapshots become content-free text placeholders;
 * - encrypted media becomes a metadata-only placeholder (mimetype + optional
 *   caption for image/video/document), never bytes, URLs or local paths;
 * - text becomes `{ conversation }` (Baileys promotes it to extended text on
 *   the outgoing message as needed).
 */
export function buildQuotedMessagePayload(
  snapshot: NormalizedReplySnapshot | null,
): Record<string, unknown> {
  if (snapshot === null) return { conversation: "" };
  if (snapshot.deleted) {
    return { conversation: DELETED_QUOTE_PLACEHOLDER_TEXT };
  }
  if (snapshot.view_once) {
    return { conversation: VIEW_ONCE_PLACEHOLDER_TEXT };
  }
  const text = snapshot.text;
  const mediaKind = snapshot.media_kind;
  if (mediaKind !== undefined) {
    const mime = snapshot.media_mime_type ?? DEFAULT_MEDIA_MIME[mediaKind];
    const caption =
      text !== undefined && mediaKind !== "audio" && mediaKind !== "sticker"
        ? { caption: text }
        : {};
    switch (mediaKind) {
      case "image":
        return { imageMessage: { mimetype: mime, ...caption } };
      case "video":
        return { videoMessage: { mimetype: mime, ...caption } };
      case "document":
        return { documentMessage: { mimetype: mime, ...caption } };
      case "audio":
        return { audioMessage: { mimetype: mime } };
      case "sticker":
        return { stickerMessage: { mimetype: mime } };
    }
  }
  if (snapshot.kind === "poll") {
    return { conversation: text ?? "Poll" };
  }
  return { conversation: text ?? "" };
}

/** Build the explicit cross-chat wire contextInfo (source chat differs). */
export function buildCrossChatContextInfo(input: {
  sourceChatJid: string;
  stanzaId: string;
  participant: string;
  quotedMessage: Record<string, unknown>;
}): Record<string, unknown> {
  return {
    stanzaId: input.stanzaId,
    remoteJid: input.sourceChatJid,
    participant: input.participant,
    quotedMessage: input.quotedMessage,
  };
}

/**
 * Convert a normalized send snapshot into the bridge event shape echoed by
 * the mock adapter. Mirrors `extractQuotedSnapshot` privacy rules.
 */
export function snapshotToBridgeQuotedSnapshot(
  snapshot: NormalizedReplySnapshot | null,
  fallbackRemoteId: string | null,
  fallbackParticipant: string | null,
): QuotedMessageSnapshot | undefined {
  if (snapshot === null && fallbackRemoteId === null) return undefined;
  const remoteId = fallbackRemoteId ?? snapshot?.remote_id ?? undefined;
  const sender = snapshot?.sender_remote_id ?? fallbackParticipant;
  const base: QuotedMessageSnapshot = {
    ...(remoteId === undefined ? {} : { remote_id: remoteId }),
    ...(sender === null || sender === undefined
      ? {}
      : { sender_remote_id: sender }),
    ...(snapshot?.sender_name === undefined
      ? {}
      : { sender_name: snapshot.sender_name }),
  };
  if (snapshot === null) return base;
  if (snapshot.deleted) return { ...base, deleted: true };
  if (snapshot.view_once) {
    return {
      ...base,
      ...(snapshot.kind === undefined ? {} : { kind: snapshot.kind }),
      view_once: true,
    };
  }
  return {
    ...base,
    ...(snapshot.kind === undefined ? {} : { kind: snapshot.kind }),
    ...(snapshot.text === undefined ? {} : { text_snippet: snapshot.text }),
    ...(snapshot.media_kind === undefined
      ? {}
      : { media_kind: snapshot.media_kind }),
    ...(snapshot.media_mime_type === undefined
      ? {}
      : { media_mime_type: snapshot.media_mime_type }),
  };
}
