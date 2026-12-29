import type {
  BridgePoll,
  ChatKind,
  DeliveryStatus,
  MediaKind,
  MessageKind,
  QuotedMessageSnapshot,
  ReceiptStatus,
} from "../types.js";
import {
  emptyPoll,
  normalizePollOptions,
  optionIdsFromHashes,
} from "../polls.js";

/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyRecord = Record<string, any>;

const WRAPPER_KEYS = [
  "ephemeralMessage",
  "viewOnceMessage",
  "documentWithCaptionMessage",
  "viewOnceMessageV2",
  "viewOnceMessageV2Extension",
  "editedMessage",
  "associatedChildMessage",
  "groupStatusMessage",
  "groupStatusMessageV2",
  // WhatsApp sends newer polls (including single-choice ones) inside a
  // future-proof envelope. Without this wrapper the poll looks like an
  // unknown message and the bridge drops it as a system row.
  "pollCreationMessageV4",
] as const;

const MEDIA_KIND_BY_TYPE: Record<string, MediaKind> = {
  imageMessage: "image",
  videoMessage: "video",
  audioMessage: "audio",
  documentMessage: "document",
  stickerMessage: "sticker",
};

const POLL_CREATION_TYPES = [
  "pollCreationMessage",
  "pollCreationMessageV2",
  "pollCreationMessageV3",
  "pollCreationMessageV5",
  "pollCreationMessageV6",
] as const;

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Baileys' `getContentType` without importing the library. */
export function getContentType(content: unknown): string | undefined {
  if (!isRecord(content)) return undefined;
  return Object.keys(content).find(
    (key) =>
      (key === "conversation" || key.includes("Message")) &&
      key !== "senderKeyDistributionMessage",
  );
}

/** Unwrap ephemeral, view-once, document-with-caption, and edit envelopes. */
export function normalizeContent(content: unknown): AnyRecord | undefined {
  let current = isRecord(content) ? content : undefined;
  for (let index = 0; index < 5; index += 1) {
    if (current === undefined) return undefined;
    let wrapper: AnyRecord | undefined;
    for (const key of WRAPPER_KEYS) {
      const candidate = current[key];
      if (isRecord(candidate)) {
        wrapper = candidate;
        break;
      }
    }
    if (wrapper === undefined || !isRecord(wrapper["message"])) return current;
    current = wrapper["message"];
  }
  return current;
}

/**
 * Baileys 7.2.3 `proto.MessageAssociation.AssociationType` values for media
 * copied to WhatsApp for HD/original/HEVC/AV1 delivery. The companion rides on
 * a second message pointing at the parent; it must not become its own chat row.
 * `MEDIA_ALBUM` (1), `MEDIA_POLL` (7), `POLL_ADD_OPTION` (20) and every other
 * association stay ordinary messages.
 */
const MEDIA_DUAL_UPLOAD_ASSOCIATION_TYPES: readonly number[] = [
  5, // HD_VIDEO_DUAL_UPLOAD
  10, // HD_IMAGE_DUAL_UPLOAD
  19, // HEVC_VIDEO_DUAL_UPLOAD
  21, // AV1_VIDEO_DUAL_UPLOAD
  22, // STREAMED_HD_VIDEO_DUAL_UPLOAD
  23, // ORIGINAL_VIDEO_DUAL_UPLOAD
  24, // ORIGINAL_IMAGE_DUAL_UPLOAD
  25, // STREAMED_HEVC_VIDEO_DUAL_UPLOAD
];

export interface MessageAssociationInfo {
  associationType: number;
  /** Parent message id only; the full key may carry private JIDs. */
  parentMessageId: string | null;
}

function associationAt(record: AnyRecord): MessageAssociationInfo | null {
  const context = record["messageContextInfo"];
  if (!isRecord(context)) return null;
  const association = context["messageAssociation"];
  if (!isRecord(association)) return null;
  const rawType = association["associationType"];
  const associationType =
    typeof rawType === "number" && Number.isFinite(rawType)
      ? rawType
      : typeof rawType === "string" && /^\d+$/.test(rawType.trim())
        ? Number(rawType.trim())
        : null;
  if (associationType === null) return null;
  const parent = association["parentMessageKey"];
  const parentMessageId =
    isRecord(parent) &&
    typeof parent["id"] === "string" &&
    parent["id"].length > 0
      ? parent["id"]
      : null;
  return { associationType, parentMessageId };
}

/**
 * Find `messageContextInfo.messageAssociation` before content unwrapping.
 *
 * WhatsApp puts the association on the outer envelope (including alongside an
 * `associatedChildMessage` wrapper) and some sends place it on the wrapper or
 * the inner payload, so walk the wrapper chain and check each level.
 */
export function extractMessageAssociation(
  content: unknown,
): MessageAssociationInfo | null {
  let current = isRecord(content) ? content : undefined;
  for (let index = 0; index < 5 && current !== undefined; index += 1) {
    const direct = associationAt(current);
    if (direct !== null) return direct;

    let wrapper: AnyRecord | undefined;
    for (const key of WRAPPER_KEYS) {
      const candidate = current[key];
      if (isRecord(candidate)) {
        wrapper = candidate;
        break;
      }
    }
    if (wrapper === undefined) break;
    const fromWrapper = associationAt(wrapper);
    if (fromWrapper !== null) return fromWrapper;
    if (!isRecord(wrapper["message"])) break;
    current = wrapper["message"];
  }
  return null;
}

/** True for a WhatsApp media dual-upload companion (HD/original/HEVC/AV1). */
export function isMediaDualUploadChild(content: unknown): boolean {
  const association = extractMessageAssociation(content);
  return (
    association !== null &&
    MEDIA_DUAL_UPLOAD_ASSOCIATION_TYPES.includes(association.associationType)
  );
}

/**
 * Baileys reports a reaction twice: once as `messages.reaction` (the event the
 * bridge forwards) and once inside `messages.upsert` as a normal message. The
 * upsert copy used to become a `system` row, which showed up in the thread as a
 * loose emoji next to the reaction it belongs to. Skip it here.
 */
export function isReactionContent(content: unknown): boolean {
  const normalized = normalizeContent(content);
  return (
    normalized !== undefined && getContentType(normalized) === "reactionMessage"
  );
}

export function detectViewOnce(content: unknown): boolean {
  let current = isRecord(content) ? content : undefined;
  for (let index = 0; index < 5; index += 1) {
    if (current === undefined) break;
    if (
      isRecord(current["viewOnceMessage"]) ||
      isRecord(current["viewOnceMessageV2"]) ||
      isRecord(current["viewOnceMessageV2Extension"])
    ) {
      return true;
    }
    let wrapper: AnyRecord | undefined;
    for (const key of WRAPPER_KEYS) {
      const candidate = current[key];
      if (isRecord(candidate)) {
        wrapper = candidate;
        break;
      }
    }
    if (wrapper === undefined || !isRecord(wrapper["message"])) break;
    current = wrapper["message"];
  }

  const normalized = normalizeContent(content);
  const type = getContentType(normalized);
  if (normalized === undefined || type === undefined) return false;
  const inner = normalized[type];
  return isRecord(inner) && inner["viewOnce"] === true;
}

/**
 * Baileys marks an unavailable view-once companion stanza with
 * `key.isViewOnce` (and sometimes leaves `view_once` in the stub parameters)
 * while leaving `message` empty. The server must still learn that a message
 * existed; treating the stub as an ordinary empty message drops it silently.
 */
export function isUnavailableViewOnceStub(message: {
  key?: { isViewOnce?: unknown } | null;
  messageStubParameters?: unknown;
}): boolean {
  if (message.key?.isViewOnce === true) return true;
  const parameters = Array.isArray(message.messageStubParameters)
    ? message.messageStubParameters
    : [];
  return parameters.some(
    (parameter) =>
      typeof parameter === "string" &&
      parameter.toLowerCase().includes("view_once"),
  );
}

export function messageKindFromContent(content: unknown): MessageKind {
  const normalized = normalizeContent(content);
  const type = getContentType(normalized);
  if (type === undefined) return "system";
  if (POLL_CREATION_TYPES.some((candidate) => candidate === type)) return "poll";
  const mediaKind = MEDIA_KIND_BY_TYPE[type];
  if (mediaKind !== undefined) return mediaKind;
  if (type === "conversation" || type === "extendedTextMessage") return "text";
  return "system";
}

export function extractText(content: unknown): string | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;
  const type = getContentType(normalized);
  if (type === undefined) return null;
  const inner = normalized[type];

  if (type === "conversation" && typeof inner === "string") {
    return inner.length > 0 ? inner : null;
  }
  if (!isRecord(inner)) return null;

  const candidates = [
    inner["text"],
    inner["caption"],
    inner["name"],
    inner["selectedDisplayText"],
    inner["title"],
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.length > 0) return candidate;
  }

  if (isRecord(inner["body"]) && typeof inner["body"]["text"] === "string") {
    const text = inner["body"]["text"];
    return text.length > 0 ? text : null;
  }
  if (isRecord(inner["singleSelectReply"]) && typeof inner["singleSelectReply"]["selectedRowId"] === "string") {
    return inner["singleSelectReply"]["selectedRowId"];
  }
  if (isRecord(inner["editedMessage"])) {
    return extractText(inner["editedMessage"]);
  }
  return null;
}

export function extractReplyTo(content: unknown): string | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;
  const type = getContentType(normalized);
  if (type === undefined) return null;
  const inner = normalized[type];
  if (!isRecord(inner)) return null;
  const contextInfo = inner["contextInfo"];
  if (!isRecord(contextInfo)) return null;
  const stanzaId = contextInfo["stanzaId"];
  return typeof stanzaId === "string" && stanzaId.length > 0 ? stanzaId : null;
}

const QUOTED_TEXT_MAX_CHARS = 200;

/** Bound a quoted text snippet the same way the server bounds reply previews. */
function quotedTextSnippet(value: string | null): string | undefined {
  if (value === null) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const chars = Array.from(trimmed);
  const capped = chars.slice(0, QUOTED_TEXT_MAX_CHARS).join("");
  return chars.length > QUOTED_TEXT_MAX_CHARS ? `${capped}…` : capped;
}

/**
 * Snapshot the quoted message in `contextInfo.quotedMessage` for resilient
 * reply previews. Unwraps ephemeral/view-once wrappers with the same helpers as
 * top-level messages; a view-once quoted message keeps only its kind and the
 * `view_once` flag (no caption, no media metadata). Text is bounded and media
 * bytes are never read.
 */
export function extractQuotedSnapshot(
  content: unknown,
  options: { senderNameFor?: (id: string) => string | null | undefined } = {},
): QuotedMessageSnapshot | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;
  const type = getContentType(normalized);
  if (type === undefined) return null;
  const inner = normalized[type];
  if (!isRecord(inner)) return null;
  const contextInfo = inner["contextInfo"];
  if (!isRecord(contextInfo)) return null;
  const stanzaId = contextInfo["stanzaId"];
  if (typeof stanzaId !== "string" || stanzaId.trim() === "") return null;
  const quotedMessage = contextInfo["quotedMessage"];
  if (!isRecord(quotedMessage)) return null;

  const rawParticipant = contextInfo["participant"];
  const participant =
    typeof rawParticipant === "string" && rawParticipant.trim() !== ""
      ? canonicalUserId(rawParticipant)
      : undefined;
  const nameCandidates = [
    typeof contextInfo["pushName"] === "string"
      ? contextInfo["pushName"]
      : undefined,
    typeof quotedMessage["pushName"] === "string"
      ? quotedMessage["pushName"]
      : undefined,
    participant !== undefined
      ? options.senderNameFor?.(participant)
      : undefined,
  ];
  const senderName = nameCandidates
    .map((candidate) => validContactName(candidate))
    .find((candidate) => candidate !== undefined);

  const rawKind = messageKindFromContent(quotedMessage);
  const viewOnce = detectViewOnce(quotedMessage);
  const protocol = extractProtocolInfo(quotedMessage);
  // WhatsApp revoke protocol message (type 0) quotes as deleted content.
  const deleted =
    rawKind === "system" &&
    protocol?.type === 0 &&
    !isRecord(quotedMessage["reactionMessage"]);
  const kind: MessageKind | undefined =
    rawKind === "system" ? undefined : rawKind;

  if (deleted) {
    return {
      remote_id: stanzaId.trim().slice(0, 256),
      ...(participant !== undefined ? { sender_remote_id: participant } : {}),
      ...(senderName !== undefined ? { sender_name: senderName } : {}),
      deleted: true,
    };
  }
  if (viewOnce) {
    return {
      remote_id: stanzaId.trim().slice(0, 256),
      ...(participant !== undefined ? { sender_remote_id: participant } : {}),
      ...(senderName !== undefined ? { sender_name: senderName } : {}),
      ...(kind !== undefined ? { kind } : {}),
      view_once: true,
    };
  }

  const snippet = quotedTextSnippet(extractText(quotedMessage));
  const mediaInfo = extractMediaInfo(quotedMessage);
  return {
    remote_id: stanzaId.trim().slice(0, 256),
    ...(participant !== undefined ? { sender_remote_id: participant } : {}),
    ...(senderName !== undefined ? { sender_name: senderName } : {}),
    ...(kind !== undefined ? { kind } : {}),
    ...(snippet !== undefined ? { text_snippet: snippet } : {}),
    ...(mediaInfo !== null
      ? {
          media_kind: mediaInfo.kind,
          media_mime_type: mediaInfo.mimeType.slice(0, 128),
        }
      : {}),
  };
}

export interface ExtractedMediaInfo {
  kind: MediaKind;
  mimeType: string;
  fileName: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** Encoded size from the stanza, when WhatsApp sent it. */
  fileLength?: number | null;
  voiceNote?: boolean;
  waveform?: string | null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Protobuf uint64 may arrive as a number or a Long; both mean bytes. */
function fileLengthOrNull(value: unknown): number | null {
  const direct = numberOrNull(value);
  if (direct !== null) return direct;
  if (isRecord(value)) {
    const toNumber = value["toNumber"];
    if (typeof toNumber === "function") {
      return numberOrNull((toNumber as () => unknown).call(value));
    }
  }
  return null;
}

function durationMsOrNull(seconds: unknown): number | null {
  const value = numberOrNull(seconds);
  return value === null ? null : Math.round(value * 1000);
}

export function extractMediaInfo(content: unknown): ExtractedMediaInfo | null {
  const normalized = normalizeContent(content);
  const type = getContentType(normalized);
  if (normalized === undefined || type === undefined) return null;
  const inner = normalized[type];
  if (!isRecord(inner)) return null;
  const kind = MEDIA_KIND_BY_TYPE[type];
  if (kind === undefined) return null;

  const rawMime = inner["mimetype"];
  const mimeType =
    typeof rawMime === "string" && rawMime.length > 0
      ? // WhatsApp sends parameters such as `audio/ogg; codecs=opus`, while
        // the server matches exact MIME types and rejects anything else.
        (rawMime.split(";")[0]?.trim() || defaultMimeType(kind))
      : defaultMimeType(kind);
  const fileName =
    typeof inner["fileName"] === "string"
      ? inner["fileName"]
      : typeof inner["title"] === "string"
        ? inner["title"]
        : null;

  const audio =
    kind === "audio"
      ? {
          voiceNote: inner["ptt"] === true,
          waveform:
            inner["waveform"] instanceof Uint8Array
              ? Buffer.from(inner["waveform"]).toString("base64")
              : null,
        }
      : {};

  const fileLength = fileLengthOrNull(inner["fileLength"]);
  return {
    kind,
    mimeType,
    fileName,
    width: numberOrNull(inner["width"]),
    height: numberOrNull(inner["height"]),
    durationMs: durationMsOrNull(inner["seconds"]),
    ...(fileLength !== null ? { fileLength } : {}),
    ...audio,
  };
}

function defaultMimeType(kind: MediaKind): string {
  switch (kind) {
    case "image":
      return "image/jpeg";
    case "video":
      return "video/mp4";
    case "audio":
      return "audio/ogg";
    case "sticker":
      return "image/webp";
    case "document":
      return "application/octet-stream";
  }
}

export interface ProtocolInfo {
  type: number | null;
  targetId: string | null;
  editedMessage: AnyRecord | null;
  timestampMs: number | null;
}

export function extractProtocolInfo(content: unknown): ProtocolInfo | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined || !isRecord(normalized["protocolMessage"])) {
    return null;
  }
  const protocol = normalized["protocolMessage"];
  const key = isRecord(protocol["key"]) ? protocol["key"] : undefined;
  return {
    type: typeof protocol["type"] === "number" ? protocol["type"] : null,
    targetId: typeof key?.["id"] === "string" ? key["id"] : null,
    editedMessage: isRecord(protocol["editedMessage"])
      ? protocol["editedMessage"]
      : null,
    timestampMs:
      protocol["timestampMs"] === null || protocol["timestampMs"] === undefined
        ? null
        : timestampToMs(protocol["timestampMs"]),
  };
}

export interface PinOuterKey {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
  fromMe?: boolean | null;
  participant?: string | null;
  participantAlt?: string | null;
}

export interface ExtractedPinInfo {
  /** Target message id the pin addon refers to. */
  targetId: string;
  targetRemoteJid: string | null;
  targetFromMe: boolean | null;
  targetParticipant: string | null;
  /** `PIN_FOR_ALL` (1) or `UNPIN_FOR_ALL` (2). */
  type: 1 | 2;
  pinned: boolean;
  senderTimestampMs: number | null;
  durationSeconds: number | null;
  /** Who sent the pin addon when the outer message key was supplied. */
  actorRemoteId: string | null;
  fromMe: boolean;
}

function pinDurationAt(record: AnyRecord): number | null {
  const context = record["messageContextInfo"];
  if (!isRecord(context)) return null;
  const raw = context["messageAddOnDurationInSecs"];
  const value =
    typeof raw === "number" && Number.isFinite(raw)
      ? raw
      : typeof raw === "string" && /^\d+$/.test(raw.trim())
        ? Number(raw.trim())
        : null;
  return value !== null && value > 0 ? value : null;
}

/** Duration on the outer envelope or any wrapper around the addon. */
function extractPinDuration(content: unknown): number | null {
  let current = isRecord(content) ? content : undefined;
  for (let index = 0; index < 5 && current !== undefined; index += 1) {
    const direct = pinDurationAt(current);
    if (direct !== null) return direct;
    let wrapper: AnyRecord | undefined;
    for (const key of WRAPPER_KEYS) {
      const candidate = current[key];
      if (isRecord(candidate)) {
        wrapper = candidate;
        break;
      }
    }
    if (wrapper === undefined) break;
    const fromWrapper = pinDurationAt(wrapper);
    if (fromWrapper !== null) return fromWrapper;
    if (!isRecord(wrapper["message"])) break;
    current = wrapper["message"];
  }
  return null;
}

/**
 * Read a WhatsApp pin/unpin addon (`message.pinInChatMessage`).
 *
 * Accepts either raw message content plus the outer message key, or a whole
 * `WAMessage` (the key is taken from `message.key`). The target id comes from
 * `pinInChatMessage.key.id`; the pin's duration lives on the outer
 * `messageContextInfo.messageAddOnDurationInSecs` (or a wrapper around it).
 */
export function extractPinInfo(
  message: unknown,
  key?: PinOuterKey | null,
): ExtractedPinInfo | null {
  let content: unknown = message;
  let outerKey: PinOuterKey | null = key ?? null;
  if (
    isRecord(message) &&
    isRecord(message["key"]) &&
    "message" in message &&
    !isRecord(message["pinInChatMessage"])
  ) {
    const rawKey = message["key"];
    if (outerKey === null) {
      outerKey = {
        remoteJid:
          typeof rawKey["remoteJid"] === "string" ? rawKey["remoteJid"] : null,
        fromMe:
          typeof rawKey["fromMe"] === "boolean" ? rawKey["fromMe"] : null,
        participant:
          typeof rawKey["participant"] === "string"
            ? rawKey["participant"]
            : null,
        participantAlt:
          typeof rawKey["participantAlt"] === "string"
            ? rawKey["participantAlt"]
            : null,
        remoteJidAlt:
          typeof rawKey["remoteJidAlt"] === "string"
            ? rawKey["remoteJidAlt"]
            : null,
      };
    }
    content = message["message"];
  }

  const normalized = normalizeContent(content);
  const pin = normalized?.["pinInChatMessage"];
  if (!isRecord(pin)) return null;
  const targetKey = isRecord(pin["key"]) ? pin["key"] : undefined;
  const targetId =
    typeof targetKey?.["id"] === "string" && targetKey["id"].length > 0
      ? targetKey["id"]
      : null;
  if (targetId === null) return null;

  const rawType = pin["type"];
  const type: 1 | 2 | null =
    rawType === 1 || rawType === "1"
      ? 1
      : rawType === 2 || rawType === "2"
        ? 2
        : null;
  if (type === null) return null;

  const rawTimestamp = pin["senderTimestampMs"];
  const senderTimestampMs =
    rawTimestamp === null || rawTimestamp === undefined
      ? null
      : timestampToMs(rawTimestamp);
  const actorSource =
    typeof outerKey?.participant === "string" &&
    outerKey.participant.trim() !== ""
      ? outerKey.participant
      : typeof outerKey?.remoteJid === "string" &&
          outerKey.remoteJid.trim() !== ""
        ? outerKey.remoteJid
        : null;

  return {
    targetId,
    targetRemoteJid:
      typeof targetKey?.["remoteJid"] === "string"
        ? targetKey["remoteJid"]
        : null,
    targetFromMe:
      typeof targetKey?.["fromMe"] === "boolean"
        ? targetKey["fromMe"]
        : null,
    targetParticipant:
      typeof targetKey?.["participant"] === "string"
        ? targetKey["participant"]
        : null,
    type,
    pinned: type === 1,
    senderTimestampMs,
    durationSeconds: extractPinDuration(content),
    actorRemoteId:
      actorSource === null ? null : canonicalUserId(actorSource),
    fromMe: outerKey?.fromMe === true,
  };
}

export function isProtocolOnly(content: unknown): boolean {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return true;
  const type = getContentType(normalized);
  if (type === undefined) return true;
  return type === "protocolMessage";
}

/* ------------------------------------------------------------------------- */
/* Polls                                                                     */
/* ------------------------------------------------------------------------- */

/**
 * Normalize a `pollCreationMessage` (V1–V6, including the V4 future-proof
 * wrapper) into the generic poll shape.
 *
 * `pollId` is the poll creation message id so vote updates can reference it.
 * WhatsApp ballots always arrive as encrypted per-voter messages, so `votes`
 * stays empty; `totals` carries the only tally the wire exposes. `anonymous`
 * mirrors the poll's `hideParticipantName` flag; it is a display hint only,
 * the ballots (and any push name they carry) are counted either way.
 */
export function extractPoll(content: unknown, pollId: string): BridgePoll | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;

  for (const type of POLL_CREATION_TYPES) {
    const inner = normalized[type];
    if (!isRecord(inner)) continue;

    const question = typeof inner["name"] === "string" ? inner["name"] : "";
    if (question.length === 0) return null;

    const rawOptions = Array.isArray(inner["options"]) ? inner["options"] : [];
    const texts: string[] = [];
    for (const option of rawOptions) {
      if (!isRecord(option)) continue;
      const text = option["optionName"];
      if (typeof text === "string" && text.length > 0) texts.push(text);
    }
    if (texts.length < 2) return null;

    const selectable = numberOrNull(inner["selectableOptionsCount"]);
    return emptyPoll(
      {
        id: pollId,
        question,
        options: normalizePollOptions(texts),
        // 0 means "any number of options"; 1 is single choice.
        multiple: selectable !== 1,
        anonymous: inner["hideParticipantName"] === true,
        expires_at: null,
      },
      { native: true },
    );
  }
  return null;
}

/**
 * The 32-byte secret WhatsApp seals every ballot of this poll with.
 *
 * WA puts it in the outer `messageContextInfo.messageSecret` (also on a
 * pollCreationMessageV4 future-proof wrapper) and may repeat it in the poll
 * creation body's `encKey`. Without it neither a received vote decrypts nor an
 * outgoing one can be sealed, so a poll carried over from an older session that
 * lacks both is vote-less from here.
 */
export function extractPollSecret(content: unknown): Uint8Array | null {
  // Check the raw envelope first: normalizeContent unwraps a future-proof
  // pollCreationMessageV4 and would drop the outer context that carries the
  // secret for those polls.
  if (isRecord(content)) {
    const outer = isRecord(content["messageContextInfo"])
      ? content["messageContextInfo"]
      : undefined;
    const fromOuter = isRecord(outer) ? toBytes(outer["messageSecret"]) : null;
    if (fromOuter !== null && fromOuter.length > 0) return fromOuter;
  }
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;
  const context = normalized["messageContextInfo"];
  const fromContext = isRecord(context) ? toBytes(context["messageSecret"]) : null;
  if (fromContext !== null && fromContext.length > 0) return fromContext;
  for (const type of POLL_CREATION_TYPES) {
    const inner = normalized[type];
    if (!isRecord(inner)) continue;
    const encKey = toBytes(inner["encKey"]);
    if (encKey !== null && encKey.length > 0) return encKey;
  }
  return null;
}

export interface ExtractedPollUpdate {
  pollMessageId: string;
  /** Key of the poll creation message, when the envelope carried one. */
  pollKey: {
    id: string;
    remoteJid?: string | undefined;
    remoteJidAlt?: string | undefined;
    fromMe?: boolean | undefined;
    participant?: string | undefined;
    participantAlt?: string | undefined;
  } | null;
  vote: { encPayload: Uint8Array | null; encIv: Uint8Array | null };
  timestampMs: number | null;
}

/** Extract the encrypted ballot from a `pollUpdateMessage`. */
export function extractPollUpdate(content: unknown): ExtractedPollUpdate | null {
  const normalized = normalizeContent(content);
  if (normalized === undefined) return null;
  const update = normalized["pollUpdateMessage"];
  if (!isRecord(update)) return null;

  const key = isRecord(update["pollCreationMessageKey"])
    ? update["pollCreationMessageKey"]
    : undefined;
  const pollMessageId = key?.["id"];
  if (typeof pollMessageId !== "string" || pollMessageId.length === 0) return null;

  const pickString = (value: unknown): string | undefined =>
    typeof value === "string" && value.length > 0 ? value : undefined;
  const pollKey =
    key !== undefined
      ? {
          id: pollMessageId,
          ...(pickString(key["remoteJid"]) !== undefined
            ? { remoteJid: pickString(key["remoteJid"]) }
            : {}),
          ...(pickString(key["remoteJidAlt"]) !== undefined
            ? { remoteJidAlt: pickString(key["remoteJidAlt"]) }
            : {}),
          ...(typeof key["fromMe"] === "boolean" ? { fromMe: key["fromMe"] } : {}),
          ...(pickString(key["participant"]) !== undefined
            ? { participant: pickString(key["participant"]) }
            : {}),
          ...(pickString(key["participantAlt"]) !== undefined
            ? { participantAlt: pickString(key["participantAlt"]) }
            : {}),
        }
      : null;

  const rawVote = isRecord(update["vote"]) ? update["vote"] : {};
  const encPayload = toBytes(rawVote["encPayload"]);
  const encIv = toBytes(rawVote["encIv"]);
  if (encPayload === null || encIv === null) return null;

  const senderTimestampMs =
    update["senderTimestampMs"] === null || update["senderTimestampMs"] === undefined
      ? null
      : timestampToMs(update["senderTimestampMs"]);

  return {
    pollMessageId,
    pollKey,
    vote: { encPayload, encIv },
    timestampMs: senderTimestampMs,
  };
}

/** SHA-256 option hashes from a decrypted `PollVoteMessage`. */
export function extractPollVoteHashes(vote: unknown): string[] {
  if (!isRecord(vote)) return [];
  const selected = Array.isArray(vote["selectedOptions"])
    ? vote["selectedOptions"]
    : [];
  const hashes: string[] = [];
  for (const value of selected) {
    const bytes = toBytes(value);
    if (bytes === null) continue;
    hashes.push(Buffer.from(bytes).toString("hex"));
  }
  return hashes;
}

/** Totals for one ballot, expressed with the poll's stable option ids. */
export function pollTotalsFromHashes(
  poll: BridgePoll,
  hashes: string[],
): BridgePoll["totals"] {
  const selected = new Set(optionIdsFromHashes(poll.options, hashes));
  return poll.options.map((option) => ({
    option_id: option.id,
    count: selected.has(option.id) ? 1 : 0,
  }));
}

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (typeof value === "string") return Buffer.from(value, "base64");
  return null;
}

/* ------------------------------------------------------------------------- */
/* Ephemeral / disappearing messages                                         */
/* ------------------------------------------------------------------------- */

export interface EphemeralInfo {
  ephemeral: boolean;
  durationSeconds: number | null;
}

/**
 * Detect disappearing-message wrappers and the sender's timer.
 *
 * `fallbackDuration` is the chat/`WAMessage.ephemeralDuration` value, used
 * when the message itself carries no `contextInfo.expiration`.
 */
export function extractEphemeralInfo(
  content: unknown,
  fallbackDuration: number | null = null,
): EphemeralInfo {
  let ephemeral = false;
  let durationSeconds =
    fallbackDuration !== null && fallbackDuration > 0 ? fallbackDuration : null;

  let current = isRecord(content) ? content : undefined;
  for (let index = 0; index < 5; index += 1) {
    if (current === undefined) break;
    if (isRecord(current["ephemeralMessage"])) ephemeral = true;

    const type = getContentType(current);
    if (type !== undefined) {
      const inner = current[type];
      if (isRecord(inner) && isRecord(inner["contextInfo"])) {
        const expiration = numberOrNull(inner["contextInfo"]["expiration"]);
        if (expiration !== null && expiration > 0) durationSeconds = expiration;
      }
    }

    let wrapper: AnyRecord | undefined;
    for (const key of WRAPPER_KEYS) {
      const candidate = current[key];
      if (isRecord(candidate)) {
        wrapper = candidate;
        break;
      }
    }
    if (wrapper === undefined || !isRecord(wrapper["message"])) break;
    current = wrapper["message"];
  }

  if (ephemeral || durationSeconds !== null) ephemeral = true;
  return { ephemeral, durationSeconds };
}

/* ------------------------------------------------------------------------- */
/* Timestamps                                                                */
/* ------------------------------------------------------------------------- */

function normalizeUnixTimestamp(value: number): number {
  if (!Number.isFinite(value)) return Date.now();
  // WhatsApp sends seconds; API timestamps are milliseconds. Values above
  // 1e12 are already milliseconds (2001-09-09 onwards).
  return value < 1_000_000_000_000 ? Math.round(value * 1000) : Math.round(value);
}

export function timestampToMs(value: unknown): number {
  if (value === null || value === undefined) return Date.now();
  if (typeof value === "number") return normalizeUnixTimestamp(value);
  if (typeof value === "bigint") return normalizeUnixTimestamp(Number(value));
  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return normalizeUnixTimestamp(parsed);
    return Date.now();
  }
  if (isRecord(value)) {
    if (typeof value["toNumber"] === "function") {
      try {
        return normalizeUnixTimestamp(Number(value["toNumber"]()));
      } catch {
        return Date.now();
      }
    }
    if (typeof value["low"] === "number" && typeof value["high"] === "number") {
      const combined = value["high"] * 2 ** 32 + (value["low"] >>> 0);
      return normalizeUnixTimestamp(combined);
    }
  }
  const numeric = Number(value);
  return Number.isFinite(numeric) ? normalizeUnixTimestamp(numeric) : Date.now();
}

export function timestampToRfc3339(value: unknown): string {
  return new Date(timestampToMs(value)).toISOString();
}

export function nowRfc3339(): string {
  return new Date().toISOString();
}

/* ------------------------------------------------------------------------- */
/* JIDs and statuses                                                         */
/* ------------------------------------------------------------------------- */

export function phoneFromJid(jid: string | null | undefined): string {
  if (typeof jid !== "string" || jid.length === 0) return "";
  // A LID is an opaque identity, not a phone number: its digits must never be
  // formatted as `+<digits>`.
  if (isLidJid(jid)) return "";
  const user = jid.split("@")[0]?.split(":")[0] ?? "";
  return /^\d+$/.test(user) ? user : "";
}

export function toE164(jid: string | null | undefined): string | null {
  const phone = phoneFromJid(jid);
  return phone === "" ? null : `+${phone}`;
}

/**
 * The phone JID a WhatsApp `phoneNumber` field names, if it names one.
 *
 * Baileys documents `Contact.phoneNumber` as a PN JID, but deployments have
 * also stored `+420…` there. Both are a statement from WhatsApp about the
 * person's number; anything else stays unresolved rather than guessed.
 */
export function pnJidFromPhone(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  // A LID must never become a fake `@s.whatsapp.net` JID and pollute the
  // LID↔PN mapping store.
  if (isLidJid(trimmed)) return null;
  if (trimmed.endsWith("@s.whatsapp.net")) return normalizeUserJid(trimmed);
  const digits = trimmed.replace(/\D/g, "");
  return digits === "" ? null : `${digits}@s.whatsapp.net`;
}

/**
 * The title for a chat whose real name is not known.
 *
 * Only a direct chat may fall back to a phone number. A group JID is digits
 * too, but "+120363041208266147" reads like a stranger's number and would
 * replace the real subject once the group metadata syncs, so groups and
 * channels stay unnamed until a subject arrives.
 *
 * A LID is an opaque identity, not a phone number, so it never becomes
 * "+<digits>". Its user part is still the only stable label available when no
 * contact name is known, and an empty title would leave the chat blank in the
 * inbox (the server only fills a LID label into an empty candidate), so the
 * bare user part is returned instead.
 */
export function chatTitleFallback(
  jid: string,
  kind: ChatKind,
  name?: string | null,
): string {
  if (typeof name === "string" && name !== "") return name;
  if (kind === "group" || kind === "channel") return "";
  if (isLidJid(jid)) {
    const user = normalizeUserJid(jid).split("@")[0]?.split(":")[0] ?? "";
    return user === "" ? jid : user;
  }
  return toE164(jid) ?? jid;
}

export function chatKindFromJid(jid: string): ChatKind {
  if (jid.endsWith("@g.us")) return "group";
  if (jid.endsWith("@newsletter")) return "channel";
  if (
    jid.endsWith("@s.whatsapp.net") ||
    jid.endsWith("@lid") ||
    // A hosted user is a person too: WhatsApp uses `@hosted` for the phone
    // form and `@hosted.lid` for the privacy form. Without this a hosted
    // contact would be stored as an "unknown" chat.
    jid.endsWith("@hosted") ||
    jid.endsWith("@hosted.lid")
  ) {
    return "direct";
  }
  return "unknown";
}

/** True for both LID domains WhatsApp uses (`@lid`, `@hosted.lid`). */
export function isLidJid(jid: string): boolean {
  return jid.endsWith("@lid") || jid.endsWith("@hosted.lid");
}

/**
 * The `@lid` form Baileys' LID mapping store accepts.
 *
 * `LIDMappingStore.getPNForLID` starts with `isLidUser(lid)`, which is
 * `jid.endsWith('@lid')`; a `@hosted.lid` id fails that check and the lookup
 * silently returns null. Only the domain is rewritten for the lookup, the
 * stored id keeps its original form.
 */
export function lidLookupJid(jid: string): string {
  const normalized = normalizeUserJid(jid);
  return normalized.endsWith("@hosted.lid")
    ? `${normalized.slice(0, -"@hosted.lid".length)}@lid`
    : normalized;
}

export function isStatusBroadcast(jid: string): boolean {
  return jid === "status@broadcast";
}

export function isNewsletterJid(jid: string): boolean {
  return jid.endsWith("@newsletter");
}

const DIRECT_JID_DOMAINS: ReadonlySet<string> = new Set([
  "s.whatsapp.net",
  "c.us",
  "lid",
  "hosted.lid",
  "hosted",
]);

/**
 * Validate a WhatsApp remote JID before it reaches Baileys.
 *
 * Accepts:
 * - PN/LID/hosted user JIDs: digits with optional `:device`, at
 *   `s.whatsapp.net`, `c.us`, `lid`, `hosted.lid` or `hosted`;
 * - groups: `digits[-digits]@g.us`;
 * - broadcasts (`status@broadcast` or numeric `…@broadcast`) and numeric
 *   `…@newsletter`.
 */
export function isWhatsAppJid(raw: string): boolean {
  if (raw === "" || raw !== raw.trim()) return false;
  const at = raw.indexOf("@");
  if (at <= 0 || at !== raw.lastIndexOf("@")) return false;
  const user = raw.slice(0, at);
  const domain = raw.slice(at + 1).toLowerCase();
  if (DIRECT_JID_DOMAINS.has(domain)) {
    const match = /^(\+?\d+)(?::\d+)?$/.exec(user);
    if (match === null) return false;
    const base = (match[1] ?? "").replace(/^\+/, "");
    return base.length > 0 && base.length <= 32;
  }
  if (domain === "g.us") return /^\d+(?:-\d+)?$/.test(user);
  if (domain === "broadcast") return user === "status" || /^\d+$/.test(user);
  if (domain === "newsletter") return /^\d+$/.test(user);
  return false;
}

/**
 * Drop the `:device` suffix Baileys keeps on some JIDs
 * (`420792266256:61@s.whatsapp.net`). The server stores chats under the bare
 * user JID, so a raw key never matches a stored chat row.
 */
export function normalizeUserJid(jid: string): string {
  const trimmed = jid.trim();
  const at = trimmed.indexOf("@");
  if (at < 0) return trimmed;
  const user = trimmed.slice(0, at);
  const colon = user.indexOf(":");
  return `${colon < 0 ? user : user.slice(0, colon)}${trimmed.slice(at)}`;
}

/**
 * Canonical chat id for an outgoing bridge event.
 *
 * WhatsApp is migrating 1:1 chats to LID addressing. A Baileys key carries the
 * form the stanza used in `remoteJid` and the twin in `remoteJidAlt`, so a
 * receipt or reaction can name `7818…@lid` while the message (and its chat
 * row) were keyed by `420792…@s.whatsapp.net`. Prefer the phone-number form
 * whenever Baileys gives us one, and always strip the device suffix. Without
 * this the server looks up a chat that does not exist and answers 404, which
 * the dispatcher treats as final — that is how receipts were lost.
 */
export function canonicalChatId(
  jid: string,
  alt?: string | null,
): string {
  const primary = normalizeUserJid(jid);
  if (!isLidJid(primary)) return primary;
  if (typeof alt !== "string" || alt.trim() === "") return primary;
  const twin = normalizeUserJid(alt);
  return isLidJid(twin) ? primary : twin;
}

/** Canonical participant id: same as a chat id, but never swaps to the twin. */
export function canonicalUserId(jid: string): string {
  return normalizeUserJid(jid);
}

/**
 * Shared contact/display-name validation (mirrors the server rule): reject
 * masked phone placeholders (`+420∙∙∙∙∙∙∙66`), phone-only values, raw JIDs,
 * group/broadcast/newsletter ids and generic placeholders.
 */
const CONTACT_PLACEHOLDER_NAMES: ReadonlySet<string> = new Set([
  "unknown",
  "unknown contact",
  "contact",
  "contact name",
  "whatsapp",
  "whatsapp user",
  "user",
  "unnamed",
  "no name",
  "null",
  "undefined",
  "none",
  "n/a",
  "na",
  "pending",
  "deleted",
]);

export function isNonPersonContactJid(id: string): boolean {
  const lower = id.trim().toLowerCase();
  return (
    lower.endsWith("@g.us") ||
    lower.endsWith("@broadcast") ||
    lower.endsWith("@newsletter") ||
    lower === "status@broadcast"
  );
}

/**
 * True for an opaque machine handle (a username/contact id such as
 * `d5ifzkzfxtjnzas5yrrzslrzs`) that must never be shown as a person's name.
 * Human names with spaces, diacritics, capitals, symbols or short handles stay
 * valid; only long single-token lowercase alphanumeric ids are rejected.
 */
export function looksLikeOpaqueContactToken(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "" || /\s/u.test(trimmed)) return false;
  if (!/^[a-z0-9._-]+$/u.test(trimmed)) return false;
  const lower = trimmed;
  const length = lower.length;
  if (length < 12) return false;
  const hasDigit = /\d/.test(lower);
  const hasVowel = /[aeiouy]/.test(lower);
  // A long token with digits (`d5ifzkz…`) or a very long vowelless/lowercase
  // string is a username/id, not a saved name.
  if (hasDigit) return true;
  if (length >= 18 && !hasVowel) return true;
  return length >= 24;
}

export function validContactName(
  value: string | null | undefined,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "" || trimmed.length > 200) return undefined;
  if (/[∙•*●▪…]/u.test(trimmed)) return undefined;
  const lower = trimmed.toLowerCase();
  if (looksLikeOpaqueContactToken(trimmed)) return undefined;
  if (
    isNonPersonContactJid(lower) ||
    (lower.includes("@") &&
      (lower.endsWith("@s.whatsapp.net") ||
        lower.endsWith("@c.us") ||
        lower.endsWith("@lid") ||
        lower.endsWith("@hosted") ||
        lower.endsWith("@hosted.lid")))
  ) {
    return undefined;
  }
  if (!/\p{L}/u.test(trimmed)) return undefined;
  if (CONTACT_PLACEHOLDER_NAMES.has(lower)) return undefined;
  return trimmed;
}

export function isPlaceholderContactName(
  value: string | null | undefined,
): boolean {
  return validContactName(value) === undefined;
}

/** First non-empty, trimmed string of a short candidate list. */
function firstText(
  values: Array<string | null | undefined>,
): string {
  for (const value of values) {
    if (typeof value !== "string") continue;
    const trimmed = value.trim();
    if (trimmed !== "") return trimmed;
  }
  return "";
}

export interface MessageSenderInput {
  /** Canonical chat id the message was stored under. */
  chatId: string;
  /** Baileys `key.participant`; absent on some group history payloads. */
  participant?: string | null | undefined;
  /** Baileys `key.participantAlt`, the LID/PN twin of `participant`. */
  participantAlt?: string | null | undefined;
  /** WhatsApp's push name for the sender, when the payload carries one. */
  pushName?: string | null | undefined;
  /** Stored/contact name for a sender id, when the bridge knows one. */
  nameFor?: ((id: string) => string | null | undefined) | undefined;
}

export interface MessageSender {
  /** Empty when the message cannot be attributed to a person. */
  id: string;
  /** Empty when no name is known; the client never invents one. */
  name: string;
}

/**
 * Who wrote a message, from whatever the payload actually carries.
 *
 * Group history (and an offline replay) can arrive with `key.participant`
 * missing. The old fallback then used the chat id, so every such message was
 * stored as if the *group* had written it: the group's own contact entry (a
 * history sync registers every conversation as a contact) supplied the group
 * subject as the sender name, and the app printed the group as the author.
 *
 * A chat id is only ever a person in a 1:1 chat, and a group/channel JID is
 * never a person, so an unattributable message stays empty here and the client
 * shows an honest placeholder.
 */
export function resolveMessageSender(input: MessageSenderInput): MessageSender {
  const chatKind = chatKindFromJid(input.chatId);
  // Both forms of the participant, when the stanza gives a LID/PN twin: one is
  // the stable identity, the other may be the only one a contact is filed
  // under. Keep the order the payload implies.
  const forms: string[] = [];
  for (const candidate of [input.participant, input.participantAlt]) {
    if (typeof candidate !== "string" || candidate.trim() === "") continue;
    const id = canonicalUserId(candidate);
    if (chatKindFromJid(id) !== "direct") continue;
    if (!forms.includes(id)) forms.push(id);
  }
  if (forms.length === 0) {
    if (chatKind !== "direct") return { id: "", name: "" };
    forms.push(canonicalUserId(input.chatId));
  }
  const id = forms[0] ?? "";
  if (id === "") return { id: "", name: "" };
  // A saved/known contact name beats the sender's push name; only when no
  // contact name is known does the payload's push name become the sender.
  let name = "";
  for (const form of forms) {
    name = validContactName(input.nameFor?.(form)) ?? "";
    if (name !== "") break;
  }
  if (name === "") name = validContactName(input.pushName) ?? "";
  return { id, name };
}

/**
 * WhatsApp's own stand-in for a message that has not arrived yet.
 *
 * When a stanza cannot be decrypted (a companion device is offline, a key was
 * lost, a message was retracted before its target reached us), WhatsApp
 * sometimes delivers the placeholder *as an ordinary text message*:
 *
 *   "Waiting for this message. This may take a while. Learn more."
 *
 * It carries no content, it never resolves on its own, and stored as a plain
 * row it becomes a green bubble in the middle of a real conversation. The
 * bridge drops it; the client still recognises it, because rows written before
 * this check existed are already in the database.
 *
 * Matching is deliberately exact: a real message that happens to talk about
 * waiting must keep its content.
 */
const WHATSAPP_PLACEHOLDER_TEXTS = [
  "Waiting for this message. This may take a while. Learn more.",
  "Waiting for this message. This may take a while.",
];

export function isWhatsAppPlaceholder(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  const normalized = text.replace(/\s+/g, " ").trim().toLowerCase();
  if (normalized === "") return false;
  return WHATSAPP_PLACEHOLDER_TEXTS.some(
    (candidate) => candidate.toLowerCase() === normalized,
  );
}

/**
 * Canonical chat id for a Baileys message key.
 *
 * `remoteJidAlt` is only the *chat's* twin for an incoming 1:1 message. On an
 * outgoing stanza Baileys fills it from `senderAlt`, which is our own JID — using
 * it there would rewrite a peer's LID chat into our phone number. So the twin is
 * only consulted when the key explicitly says the message is incoming.
 */
export function canonicalChatIdForKey(key: {
  remoteJid?: string | null;
  remoteJidAlt?: string | null;
  fromMe?: boolean | null;
}): string {
  return canonicalChatId(
    key.remoteJid ?? "",
    key.fromMe === false ? key.remoteJidAlt : undefined,
  );
}

/* ------------------------------------------------------------------------- */
/* LID → phone-number resolution                                             */
/* ------------------------------------------------------------------------- */

/** Our own identity, as the socket knows it without a lookup. */
export interface SelfIdentity {
  lid?: string | null;
  pn?: string | null;
}

/**
 * Looks a LID up in the socket's mapping store. Resolves `null` when the pair
 * is unknown; it must never invent a phone number.
 */
export type LidResolver = (lid: string) => Promise<string | null>;

export interface ResolvedChatId {
  /** Canonical id to put on the wire. */
  remoteId: string;
  /**
   * The LID form when `remoteId` was rewritten to a phone JID, so the server
   * can keep it as an alias for late traffic. Absent when nothing changed.
   */
  lidRemoteId?: string;
}

/** User part of a JID, without the device suffix. */
function jidUser(jid: string): string {
  return normalizeUserJid(jid).split("@")[0]?.split(":")[0] ?? "";
}

/**
 * Our own LID needs no lookup: `Sock.user` carries both forms. This is the
 * self-chat duplicate (`781835067549@lid` ↔ `420792266256@s.whatsapp.net`).
 */
function selfPnForLid(lid: string, self?: SelfIdentity | null): string | null {
  if (self?.lid === undefined || self.lid === null || self.lid === "") return null;
  if (self.pn === undefined || self.pn === null || self.pn === "") return null;
  const user = jidUser(lid);
  return user !== "" && user === jidUser(self.lid) ? normalizeUserJid(self.pn) : null;
}

/**
 * Mapping-aware [`canonicalChatId`].
 *
 * Applies the same alt-twin rule first, then asks the socket's LID mapping
 * store when the result is still a LID. `null` from the resolver (or no
 * resolver at all) keeps the LID: two chat rows are recoverable, a dropped
 * message is not. A resolver answer that is itself a LID is ignored so an
 * alias can never point at another alias.
 */
export async function resolveChatId(
  jid: string,
  alt: string | null | undefined,
  resolve: LidResolver | null,
  self?: SelfIdentity | null,
): Promise<ResolvedChatId> {
  const primary = canonicalChatId(jid, alt);
  if (!isLidJid(primary)) return { remoteId: primary };

  const own = selfPnForLid(primary, self);
  if (own !== null) return { remoteId: own, lidRemoteId: primary };
  if (resolve === null) return { remoteId: primary };

  const pn = await resolve(lidLookupJid(primary));
  if (pn === null) return { remoteId: primary };
  const canonical = normalizeUserJid(pn);
  if (!canonical.endsWith("@s.whatsapp.net")) return { remoteId: primary };
  return { remoteId: canonical, lidRemoteId: primary };
}

/** [`resolveChatId`] for a Baileys message key (same `fromMe` rule as above). */
export async function resolveChatIdForKey(
  key: {
    remoteJid?: string | null;
    remoteJidAlt?: string | null;
    fromMe?: boolean | null;
  },
  resolve: LidResolver | null,
  self?: SelfIdentity | null,
): Promise<ResolvedChatId> {
  return resolveChatId(
    key.remoteJid ?? "",
    key.fromMe === false ? key.remoteJidAlt : undefined,
    resolve,
    self,
  );
}

export function mapMessageStatus(status: unknown): DeliveryStatus | undefined {
  switch (status) {
    case 0:
      return "failed";
    case 1:
      return "pending";
    case 2:
      return "sent";
    case 3:
      return "delivered";
    case 4:
    case 5:
      return "read";
    default:
      return undefined;
  }
}

export function mapReceiptStatus(status: unknown): ReceiptStatus | null {
  switch (status) {
    case 2:
      return "sent";
    case 3:
      return "delivered";
    case 4:
    case 5:
      return "read";
    default:
      return null;
  }
}
