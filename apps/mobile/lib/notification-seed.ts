/**
 * Instant visibility for a message that is already on screen in a notification.
 *
 * An FCM data payload carries enough fields to paint the incoming bubble and
 * the inbox row before `/messages` or `/sync` catches up. This module extracts
 * the full payload from an expo notification response, builds a conservative
 * BetaMessage, and merges it into the persisted React Query cache using the
 * same identity/reconcile rules as live websocket events. The server message
 * keeps its real `message_id`, so the later canonical page/WS/sync echo
 * replaces the seeded row in place instead of creating a duplicate.
 */

import type { QueryClient } from "@tanstack/react-query";
import type {
  ChatKind,
  MediaKind,
  MediaRef,
  MessageKind,
} from "@ppipac/contracts";

import {
  canFetchSenderAvatar,
  canonicalAvatarUri,
  chatAvatarApiUri,
  senderAvatarApiUri,
  sourceHasProfilePhotos,
} from "./avatars";
import { messageSnippet } from "./format";
import {
  applyMessageToChats,
  insertMessage,
  isSyntheticNotificationId,
  notificationSeedContentMatches,
  readMessagePages,
  sortNewestFirst,
  upsertChatRow,
  type MessagePages,
} from "./message-cache";
import {
  rememberPendingPayloads,
  takePendingPayloads,
  type PendingNotificationPayload,
} from "./notification-pending";
import type { LockedChatTarget } from "./notification-actions";
import {
  hydrateQueryCache,
  persistQueryCacheNow,
  queryClient,
  queryKeys,
} from "./query";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

// Keep the public payload shape JSON-serialisable and forward-compatible: the
// FCM data map is all strings today, but persisted pending payloads may carry
// numbers/bools after an older/newer native bridge.
export type NotificationPayload = Record<string, unknown>;

export interface NormalizedNotificationData {
  chatId: string | null;
  messageId: string | null;
  title: string | null;
  body: string | null;
  text: string | null;
  senderName: string | null;
  senderId: string | null;
  senderAvatar: string | null;
  avatar: string | null;
  picture: string | null;
  kind: MessageKind;
  timestampMs: number | null;
  notificationDateMs: number | null;
  source: ChatSource | null;
  accountId: string | null;
  isGroup: boolean;
  unread: number | null;
  lockedRemoteId: string | null;
  lockedAccountId: string | null;
  route: string | null;
  mediaId: string | null;
  mediaKind: MediaKind | null;
  mediaMimeType: string | null;
  mediaSizeBytes: number | null;
  mediaWidth: number | null;
  mediaHeight: number | null;
  mediaDurationMs: number | null;
  mediaFileName: string | null;
  mediaThumbnailAvailable: boolean;
}

// Avoid importing the runtime contract barrel here; only the union is needed.
type ChatSource =
  | "whatsapp"
  | "telegram"
  | "discord"
  | "slack"
  | "matrix"
  | "instagram"
  | "facebook"
  | "snapchat"
  | "sms"
  | "local";

const VALID_SOURCES = new Set<string>([
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
  "sms",
  "local",
]);

const MESSAGE_KINDS: readonly MessageKind[] = [
  "text",
  "image",
  "video",
  "audio",
  "document",
  "sticker",
  "system",
  "poll",
  "voice",
  "call",
];

const KIND_ALIASES: Record<string, MessageKind> = {
  photo: "image",
  picture: "image",
  gif: "image",
  file: "document",
  attachment: "document",
  voice_note: "voice",
  voicenote: "voice",
  ptt: "voice",
};

const MEDIA_MIME: Record<MediaKind, string> = {
  image: "image/jpeg",
  video: "video/mp4",
  audio: "audio/ogg",
  document: "application/octet-stream",
  sticker: "image/webp",
};

const MEDIA_KINDS: readonly MediaKind[] = [
  "image",
  "video",
  "audio",
  "document",
  "sticker",
];

/** Server media rows use UUIDs; anything else (e.g. an old synthetic id) is not downloadable. */
const SERVER_MEDIA_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function parseMaybeJson(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (
    !(trimmed.startsWith("{") || trimmed.startsWith("[")) ||
    trimmed.length > 2_000_000
  ) {
    return value;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return null;
}

function textString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  return value.trim().length > 0 ? value : null;
}

function parseTimestampMs(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseBoolean(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes";
  }
  return false;
}

function parseNonNegativeInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.floor(value);
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const numeric = Number(value.trim());
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
  }
  return null;
}

function parsePositiveInt(value: unknown): number | null {
  const parsed = parseNonNegativeInt(value);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function normalizeMediaKind(raw: unknown): MediaKind | null {
  const value = nonEmptyString(raw)?.toLowerCase() ?? "";
  if (!value) return null;
  const alias = KIND_ALIASES[value];
  const candidate = (alias ?? value) as MediaKind;
  return MEDIA_KINDS.includes(candidate) ? candidate : null;
}

function parseUnread(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value >= 0 ? Math.floor(value) : null;
  }
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const numeric = Number(value.trim());
    return Number.isFinite(numeric) ? numeric : null;
  }
  return null;
}

function readDateMs(value: unknown): number | null {
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isFinite(time) && time > 0 ? time : null;
  }
  return parseTimestampMs(value);
}

function normalizeKind(raw: unknown, picture: string | null): MessageKind {
  const value = nonEmptyString(raw)?.toLowerCase() ?? "";
  if (!value) return picture ? "image" : "text";
  if (MESSAGE_KINDS.includes(value as MessageKind)) return value as MessageKind;
  if (KIND_ALIASES[value]) return KIND_ALIASES[value]!;
  return "text";
}

function stripLockedHint(value: string | null): string | null {
  if (!value) return value;
  const lines = value.split("\n");
  if (lines.length <= 1) return value;
  const last = lines[lines.length - 1]?.trimStart() ?? "";
  if (!last.startsWith("🔒")) return value;
  const kept = lines.slice(0, -1).join("\n").trimEnd();
  return kept.length > 0 ? kept : null;
}

function stripSenderPrefix(body: string | null, senderName: string | null): string | null {
  if (!body) return null;
  if (!senderName) return body;
  const prefix = `${senderName}: `;
  return body.startsWith(prefix) ? body.slice(prefix.length) : body;
}

function normalizeChatSource(raw: unknown): ChatSource | null {
  const value = nonEmptyString(raw)?.toLowerCase() ?? null;
  if (!value) return null;
  return VALID_SOURCES.has(value) ? (value as ChatSource) : null;
}

function isMessageLikeKind(kind: MessageKind): boolean {
  return (
    kind === "text" ||
    kind === "system" ||
    kind === "poll" ||
    kind === "call"
  );
}

/** Normalize one raw FCM/proxy payload record without throwing on bad fields. */
export function normalizeNotificationPayload(
  raw: unknown,
): NormalizedNotificationData | null {
  const record = asRecord(parseMaybeJson(raw));
  if (!record) return null;

  const lockedRemoteId = nonEmptyString(record.chat_ref);
  const lockedAccountId = nonEmptyString(record.chat_ref_account);
  const picture = nonEmptyString(record.picture);
  const senderName = nonEmptyString(record.sender_name);
  const kind = normalizeKind(record.kind, picture);
  const body = stripLockedHint(nonEmptyString(record.body));
  const title = stripLockedHint(nonEmptyString(record.title));
  const explicitText = stripLockedHint(textString(record.text));
  // Media messages without a caption stay text-null; the fallback body for a
  // plain text banner carries the sender prefix ("Anna: hello") that the
  // message body itself does not.
  const text =
    explicitText ??
    (isMessageLikeKind(kind) ? stripSenderPrefix(body, senderName) : null);
  const source = normalizeChatSource(record.source);
  const accountId =
    nonEmptyString(record.account_id) ?? lockedAccountId;
  const nestedMedia =
    asRecord(parseMaybeJson(record.media)) ??
    asRecord(parseMaybeJson(record.media_metadata)) ??
    asRecord(parseMaybeJson(record.mediaMetadata));
  const mediaValue = (keys: readonly string[]): unknown => {
    for (const key of keys) {
      const value = record[key];
      if (value !== undefined && value !== null && value !== "") return value;
    }
    if (!nestedMedia) return undefined;
    for (const key of keys) {
      const value = nestedMedia[key];
      if (value !== undefined && value !== null && value !== "") return value;
    }
    return undefined;
  };
  const rawMediaId = nonEmptyString(
    mediaValue(["media_id", "mediaId"]),
  );
  const mediaId =
    rawMediaId && SERVER_MEDIA_ID.test(rawMediaId) ? rawMediaId : null;
  const senderAvatar =
    canonicalAvatarUri(nonEmptyString(record.sender_avatar)) ??
    canonicalAvatarUri(nonEmptyString(record.senderAvatar)) ??
    canonicalAvatarUri(nonEmptyString(record.sender_avatar_url)) ??
    canonicalAvatarUri(nonEmptyString(record.senderAvatarUrl));
  const avatar =
    canonicalAvatarUri(nonEmptyString(record.avatar)) ??
    canonicalAvatarUri(nonEmptyString(record.chat_avatar)) ??
    canonicalAvatarUri(nonEmptyString(record.chatAvatar)) ??
    canonicalAvatarUri(nonEmptyString(record.chat_avatar_url));

  return {
    chatId: nonEmptyString(record.chat_id),
    messageId: nonEmptyString(record.message_id),
    title,
    body,
    text,
    senderName,
    senderId: nonEmptyString(record.sender_id),
    senderAvatar,
    avatar,
    picture,
    kind,
    timestampMs: parseTimestampMs(record.timestamp),
    notificationDateMs: readDateMs(record.notification_date),
    source,
    accountId,
    isGroup: parseBoolean(record.is_group),
    unread: parseUnread(record.unread),
    lockedRemoteId,
    lockedAccountId,
    route: nonEmptyString(record.route),
    mediaId,
    mediaKind: normalizeMediaKind(
      mediaValue(["media_kind", "mediaKind"]),
    ),
    mediaMimeType: nonEmptyString(
      mediaValue(["media_mime_type", "mediaMimeType", "mime_type", "mimeType"]),
    ),
    mediaSizeBytes: parseNonNegativeInt(
      mediaValue(["media_size_bytes", "mediaSizeBytes", "media_size", "mediaSize"]),
    ),
    mediaWidth: parsePositiveInt(
      mediaValue(["media_width", "mediaWidth", "width"]),
    ),
    mediaHeight: parsePositiveInt(
      mediaValue(["media_height", "mediaHeight", "height"]),
    ),
    mediaDurationMs: parseNonNegativeInt(
      mediaValue([
        "media_duration_ms",
        "mediaDurationMs",
        "duration_ms",
        "durationMs",
      ]),
    ),
    mediaFileName: nonEmptyString(
      mediaValue(["media_file_name", "mediaFileName", "file_name", "fileName"]),
    ),
    mediaThumbnailAvailable: parseBoolean(
      mediaValue([
        "media_thumbnail_available",
        "mediaThumbnailAvailable",
        "thumbnail_available",
        "thumbnailAvailable",
      ]),
    ),
  };
}

export function hasNotificationMessageTarget(payload: unknown): boolean {
  const data = normalizeNotificationPayload(payload);
  if (!data) return false;
  return Boolean(data.chatId || data.lockedRemoteId);
}

/**
 * Extract one or more raw payload records from an expo response, a TaskManager
 * bundle, a native pending list (array or JSON string), or a nested
 * `expoNotification.data` object. Never throws.
 */
export function extractNotificationPayloads(source: unknown): NotificationPayload[] {
  const seen = new Set<object>();

  const extract = (input: unknown): NotificationPayload[] => {
    const value = parseMaybeJson(input);
    if (Array.isArray(value)) {
      return value.flatMap((item) => extract(item));
    }
    const record = asRecord(value);
    if (!record) return [];
    if (seen.has(record)) return [];
    seen.add(record);

    // A queued list may be wrapped as { notifications: [...] } or similar.
    for (const key of ["notifications", "payloads", "items", "pending"]) {
      const collection = record[key];
      if (Array.isArray(collection) && !("chat_id" in record) && !("chat_ref" in record)) {
        return collection.flatMap((item) => extract(item));
      }
    }

    // Full expo notification response / headless TaskManager bundle.
    const notification = asRecord(record.notification);
    const request = asRecord(notification?.request) ?? asRecord(record.request);
    const content = asRecord(request?.content) ?? asRecord(record.content);
    if (content) {
      const inner = extract(content.data);
      if (inner.length === 0) return [];
      const title = nonEmptyString(content.title);
      const body = nonEmptyString(content.body);
      const date = readDateMs(notification?.date ?? record.date);
      return inner.map((payload) => {
        const next: NotificationPayload = { ...payload };
        if (title && next.title == null) next.title = title;
        if (body && next.body == null) next.body = body;
        if (date != null && next.notification_date == null) {
          next.notification_date = date;
        }
        return next;
      });
    }

    // Native wrappers may nest the FCM data under `expoNotification`.
    if (record.expoNotification !== undefined) {
      const inner = extract(record.expoNotification);
      const outer: NotificationPayload = {};
      for (const [key, entry] of Object.entries(record)) {
        if (key !== "expoNotification") outer[key] = entry;
      }
      if (inner.length === 0) {
        return Object.keys(outer).length > 0 ? [outer] : [];
      }
      return inner.map((payload) => {
        const next: NotificationPayload = { ...payload };
        for (const [key, entry] of Object.entries(outer)) {
          if (entry !== undefined) next[key] = entry;
        }
        return next;
      });
    }

    // Generic content envelope (`{ data, title, body }`).
    if (
      !("chat_id" in record) &&
      !("chat_ref" in record) &&
      record.data !== undefined
    ) {
      const inner = extract(record.data);
      if (inner.length > 0) {
        const title = nonEmptyString(record.title);
        const body = nonEmptyString(record.body);
        return inner.map((payload) => {
          const next: NotificationPayload = { ...payload };
          if (title && next.title == null) next.title = title;
          if (body && next.body == null) next.body = body;
          return next;
        });
      }
    }

    const keys = Object.keys(record);
    if (keys.length === 0) return [];
    return [{ ...record }];
  };

  try {
    return extract(source);
  } catch {
    return [];
  }
}

function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function syntheticMessageId(
  chatId: string,
  timestampMs: number,
  data: NormalizedNotificationData,
): string {
  const seed = [
    data.senderId ?? data.senderName ?? "",
    data.kind,
    data.text ?? "",
    data.picture ?? "",
  ].join("|");
  return `notification:${chatId}:${timestampMs}:${stableHash(seed)}`;
}

function mediaKindForKind(kind: MessageKind): MediaKind | null {
  switch (kind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
    case "voice":
      return "audio";
    case "document":
      return "document";
    case "sticker":
      return "sticker";
    default:
      return null;
  }
}

function buildNotificationMedia(
  data: NormalizedNotificationData,
): MediaRef | null {
  const mediaKind =
    data.mediaKind ??
    mediaKindForKind(data.kind) ??
    (data.picture ? "image" : null);
  if (!mediaKind) return null;
  const base = {
    kind: mediaKind,
    mime_type: data.mediaMimeType ?? MEDIA_MIME[mediaKind],
    file_name: data.mediaFileName,
    size_bytes: data.mediaSizeBytes ?? 0,
    width: data.mediaWidth,
    height: data.mediaHeight,
    duration_ms: data.mediaDurationMs,
    thumbnail_available: data.mediaThumbnailAvailable,
  };
  // A real server media id is the only thing we may download from. Older
  // servers sent no media metadata: keep a non-downloadable placeholder with an
  // empty id (never a synthetic `/media/<id>` request or zero-byte fake file);
  // the canonical chat row replaces it with the real media ref on refresh.
  return data.mediaId ? { id: data.mediaId, ...base } : { id: "", ...base };
}

export interface BuildNotificationMessageOptions {
  now?: number;
  /** Resolved chat id for a locked-vault banner after unlock. */
  chatId?: string | null;
}

function buildMessageFromData(
  data: NormalizedNotificationData,
  options: BuildNotificationMessageOptions = {},
): BetaMessage | null {
  const chatId = nonEmptyString(options.chatId) ?? data.chatId;
  if (!chatId) return null;
  const now = options.now ?? Date.now();
  const rawTimestamp =
    data.timestampMs ?? data.notificationDateMs ?? now;
  const timestampMs =
    Number.isFinite(rawTimestamp) && Math.abs(rawTimestamp) <= 8.64e15
      ? rawTimestamp
      : now;
  const timestamp = new Date(timestampMs).toISOString();
  const messageId = data.messageId;
  const synthetic = !messageId;
  const id =
    messageId ?? syntheticMessageId(chatId, timestampMs, data);
  const media = buildNotificationMedia(data);
  const raw_metadata: BetaMessage["raw_metadata"] = {
    notification_seed: true,
    ...(synthetic ? { notification_synthetic_id: true } : {}),
    ...(media && !media.id ? { notification_media_placeholder: true } : {}),
    ...(data.picture ? { notification_picture: data.picture } : {}),
  };
  // In a 1:1 conversation the person is the chat itself, so a payload that
  // only carries the conversation photo still gives the sender row a face.
  // A group row must never borrow the group-composite chat icon as one
  // member's profile photo.
  const senderAvatar =
    data.senderAvatar ?? (!data.isGroup ? data.avatar : null);
  return {
    id,
    chat_id: chatId,
    sender_id: data.senderId ?? data.senderName ?? "",
    sender_name: data.senderName,
    sender_avatar: senderAvatar,
    direction: "incoming",
    kind: data.kind,
    text: data.text,
    mentions: null,
    media,
    timestamp,
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reply: null,
    reactions: [],
    status: "sent",
    raw_metadata,
    poll: null,
    thread_id: null,
    source: data.source ?? undefined,
    account_id: data.accountId,
  };
}

/** Build the conservative incoming BetaMessage for one notification payload. */
export function buildNotificationMessage(
  raw: unknown,
  options: BuildNotificationMessageOptions = {},
): BetaMessage | null {
  const data = normalizeNotificationPayload(raw);
  if (!data) return null;
  return buildMessageFromData(data, options);
}

function supportsSenderAvatarApi(source: ChatSource | null): boolean {
  return (
    source === "whatsapp" || source === "instagram" || source === "snapchat"
  );
}

function supportsChatAvatarApi(source: ChatSource | null): boolean {
  return sourceHasProfilePhotos(source) || source === "snapchat";
}

export interface NotificationAvatarInput {
  chatId: string;
  senderId: string | null;
  isGroup: boolean;
  source: ChatSource | null;
  senderAvatar?: string | null;
  avatar?: string | null;
  /** Matched contact/participant photo from the local cache. */
  contactAvatar?: string | null;
  participantAvatar?: string | null;
  /** Last-good avatar already known for this chat/sender. */
  cachedChatAvatar?: string | null;
  cachedSenderAvatar?: string | null;
  apiBaseUrl?: string | null;
}

export interface ResolvedNotificationAvatars {
  senderAvatar: string | null;
  chatAvatar: string | null;
}

/**
 * Fill missing push avatar URLs on the JS side, mirroring the native banner
 * fallback order: the sender photo from the push, then group participant /
 * contact photo, then the canonical authenticated sender route, then the last
 * photo cached for that sender, and finally (only for a 1:1 conversation) the
 * chat photo. Signed notify URLs are rewritten to the canonical API route so
 * their bearer token is never persisted in the offline cache.
 */
export function resolveNotificationAvatars(
  input: NotificationAvatarInput,
): ResolvedNotificationAvatars {
  const base = (input.apiBaseUrl ?? "").trim().replace(/\/+$/, "");
  const chatAvatar =
    canonicalAvatarUri(input.avatar) ??
    canonicalAvatarUri(input.cachedChatAvatar) ??
    (base && supportsChatAvatarApi(input.source)
      ? chatAvatarApiUri(base, input.chatId)
      : null);
  const senderId = input.senderId?.trim() ?? "";
  const senderAvatar =
    canonicalAvatarUri(input.senderAvatar) ??
    canonicalAvatarUri(input.participantAvatar) ??
    canonicalAvatarUri(input.contactAvatar) ??
    (base &&
    senderId &&
    supportsSenderAvatarApi(input.source) &&
    canFetchSenderAvatar(senderId)
      ? senderAvatarApiUri(base, input.chatId, senderId)
      : null) ??
    canonicalAvatarUri(input.cachedSenderAvatar) ??
    (!input.isGroup ? chatAvatar : null);
  return { senderAvatar, chatAvatar };
}

function avatarField(value: unknown): string | null {
  return canonicalAvatarUri(nonEmptyString(value));
}

function collectContactAvatars(client: QueryClient): Map<string, string> {
  const map = new Map<string, string>();
  const contacts = client.getQueryData<unknown[]>(queryKeys.contacts);
  if (!Array.isArray(contacts)) return map;
  for (const entry of contacts) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const avatar =
      avatarField(record.avatar_url) ?? avatarField(record.avatar);
    if (!avatar) continue;
    const id = nonEmptyString(record.id);
    if (id) map.set(id, avatar);
    if (Array.isArray(record.alias_ids)) {
      for (const alias of record.alias_ids) {
        const key = nonEmptyString(alias);
        if (key && !map.has(key)) map.set(key, avatar);
      }
    }
  }
  return map;
}

function collectParticipantAvatars(raw: unknown): Map<string, string> {
  const map = new Map<string, string>();
  if (!Array.isArray(raw)) return map;
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const id = nonEmptyString(record.id);
    const avatar =
      avatarField(record.avatar_url) ?? avatarField(record.avatar);
    if (id && avatar) map.set(id, avatar);
  }
  return map;
}

function collectBatchSenderAvatars(
  entries: readonly NormalizedNotificationData[],
): Map<string, string> {
  const best = new Map<string, { at: number; avatar: string }>();
  for (const data of entries) {
    if (!data.senderId || !data.senderAvatar) continue;
    const at = data.timestampMs ?? data.notificationDateMs ?? 0;
    const current = best.get(data.senderId);
    if (!current || at >= current.at) {
      best.set(data.senderId, { at, avatar: data.senderAvatar });
    }
  }
  return new Map(
    [...best.entries()].map(([senderId, value]) => [senderId, value.avatar]),
  );
}

function findCachedSenderAvatar(
  pages: MessagePages | undefined,
  lastMessage: BetaMessage | null | undefined,
  chatId: string,
  senderId: string | null,
  senderName: string | null,
): string | null {
  const matches = (message: BetaMessage): boolean => {
    if (message.chat_id !== chatId) return false;
    if (senderId) return message.sender_id === senderId;
    return Boolean(senderName && message.sender_name === senderName);
  };
  if (lastMessage && matches(lastMessage)) {
    const avatar = canonicalAvatarUri(lastMessage.sender_avatar);
    if (avatar) return avatar;
  }
  if (!pages) return null;
  for (const page of pages.pages) {
    for (const message of page.messages) {
      if (!matches(message)) continue;
      const avatar = canonicalAvatarUri(message.sender_avatar);
      if (avatar) return avatar;
    }
  }
  return null;
}

function mergeChatAvatarUrl(
  existing: string | null | undefined,
  incoming: string | null,
): string | null {
  const normalizedExisting = canonicalAvatarUri(existing);
  if (normalizedExisting) {
    const raw = typeof existing === "string" ? existing.trim() : "";
    const existingWasNotify =
      raw.length > 0 && normalizedExisting !== raw;
    if (existingWasNotify && incoming) return incoming;
    return normalizedExisting;
  }
  return incoming;
}

function messageMatchesSeedIdentity(
  item: BetaMessage,
  message: BetaMessage,
): boolean {
  if (item.id === message.id) return true;
  const syntheticIncoming = isSyntheticNotificationId(message.id);
  return (
    (syntheticIncoming || isSyntheticNotificationId(item.id)) &&
    notificationSeedContentMatches(item, message)
  );
}

/** Fill/normalize a matching cached message's sender avatar in place. */
function patchExistingMessageAvatars(
  pages: MessagePages,
  message: BetaMessage,
): MessagePages | null {
  const incoming = canonicalAvatarUri(message.sender_avatar);
  if (!incoming) return null;
  let changed = false;
  const nextPages = pages.pages.map((page) => {
    let pageChanged = false;
    const messages = page.messages.map((item) => {
      if (!messageMatchesSeedIdentity(item, message)) return item;
      const existing = canonicalAvatarUri(item.sender_avatar);
      const raw =
        typeof item.sender_avatar === "string" ? item.sender_avatar.trim() : "";
      const existingWasNotify =
        existing !== null && raw.length > 0 && existing !== raw;
      if (existing && !existingWasNotify) return item;
      if (item.sender_avatar === incoming) return item;
      pageChanged = true;
      return { ...item, sender_avatar: incoming };
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, messages };
  });
  return changed ? { ...pages, pages: nextPages } : null;
}

function patchLastMessageSenderAvatar(
  row: ChatRow,
  message: BetaMessage,
): ChatRow {
  const last = row.last_message;
  if (!last) return row;
  const incoming = canonicalAvatarUri(message.sender_avatar);
  const existing = canonicalAvatarUri(last.sender_avatar);
  const raw =
    typeof last.sender_avatar === "string" ? last.sender_avatar.trim() : "";
  const existingWasNotify =
    existing !== null && raw.length > 0 && existing !== raw;
  let nextAvatar: string | null = null;
  if (incoming && (!existing || existingWasNotify)) nextAvatar = incoming;
  else if (existing && existing !== last.sender_avatar) nextAvatar = existing;
  if (!nextAvatar || nextAvatar === last.sender_avatar) return row;
  return { ...row, last_message: { ...last, sender_avatar: nextAvatar } };
}

function buildSyntheticChat(
  data: NormalizedNotificationData,
  message: BetaMessage,
  unreadCount: number,
): BetaChat {
  const kind: ChatKind = data.isGroup ? "group" : "direct";
  const title =
    data.title ??
    data.senderName ??
    (message.text ? message.text.slice(0, 80) : null) ??
    message.chat_id;
  return {
    id: message.chat_id,
    title,
    kind,
    avatar_url: data.avatar ?? null,
    last_message_at: message.timestamp,
    unread_count: unreadCount,
    archived: false,
    muted: false,
    notification_level: "all",
    muted_until: null,
    source: data.source ?? "local",
    account_id: data.accountId,
    remote_id: null,
    pinned: false,
    labels: [],
    draft: null,
    snoozed_until: null,
    last_message_preview: messageSnippet(message),
  };
}

function patchCachedChat(existing: BetaChat, updated: BetaChat): BetaChat {
  const patched: BetaChat = { ...existing };
  let changed = false;
  if (
    updated.last_message_at !== null &&
    existing.last_message_at !== updated.last_message_at
  ) {
    patched.last_message_at = updated.last_message_at;
    changed = true;
  }
  if (existing.unread_count !== updated.unread_count) {
    patched.unread_count = updated.unread_count;
    changed = true;
  }
  if (
    existing.last_message_preview !== updated.last_message_preview &&
    updated.last_message_preview !== null
  ) {
    patched.last_message_preview = updated.last_message_preview;
    changed = true;
  }
  if (!existing.title && updated.title) {
    patched.title = updated.title;
    changed = true;
  }
  const mergedAvatar = mergeChatAvatarUrl(
    existing.avatar_url,
    updated.avatar_url,
  );
  if (mergedAvatar && mergedAvatar !== existing.avatar_url) {
    patched.avatar_url = mergedAvatar;
    changed = true;
  }
  return changed ? patched : existing;
}

interface SeedRowOptions {
  activeChatId: string | null;
}

function applyNotificationToChatRows(
  rows: ChatRow[],
  data: NormalizedNotificationData,
  message: BetaMessage,
  options: SeedRowOptions,
): ChatRow[] {
  const index = rows.findIndex((row) => row.chat.id === message.chat_id);
  if (index === -1) {
    const unread =
      message.chat_id === options.activeChatId
        ? 0
        : data.unread ?? (message.direction === "incoming" ? 1 : 0);
    const chat = buildSyntheticChat(data, message, unread);
    return upsertChatRow(rows, chat, message);
  }

  const current = rows[index]!;
  // A canonical row or an earlier seed for this exact message already owns
  // the preview; never overwrite it with the lighter notification copy, but
  // still fill/normalize its sender avatar and the chat's photo.
  const sameMessage = Boolean(
    current.last_message &&
      (current.last_message.id === message.id ||
        ((isSyntheticNotificationId(message.id) ||
          isSyntheticNotificationId(current.last_message.id)) &&
          notificationSeedContentMatches(current.last_message, message))),
  );
  let next = rows;
  let updated: ChatRow;
  if (sameMessage) {
    updated = patchLastMessageSenderAvatar(current, message);
  } else {
    next = applyMessageToChats(rows, message, options.activeChatId);
    const found = next.find((row) => row.chat.id === message.chat_id);
    if (!found) return rows;
    updated = found;
    const newest = updated.last_message?.id === message.id;
    if (
      newest &&
      !updated.chat.muted &&
      message.chat_id !== options.activeChatId &&
      data.unread !== null &&
      data.unread > updated.chat.unread_count
    ) {
      updated = {
        ...updated,
        chat: { ...updated.chat, unread_count: data.unread },
      };
    }
  }

  let chat = updated.chat;
  let chatChanged = false;
  if (data.title && chat.title.trim() === "") {
    chat = { ...chat, title: data.title };
    chatChanged = true;
  }
  const mergedAvatar = mergeChatAvatarUrl(chat.avatar_url, data.avatar ?? null);
  if (mergedAvatar && mergedAvatar !== chat.avatar_url) {
    chat = { ...chat, avatar_url: mergedAvatar };
    chatChanged = true;
  }
  if (chatChanged) updated = { ...updated, chat };
  if (updated !== current) {
    const rowIndex = next.findIndex((row) => row.chat.id === message.chat_id);
    if (rowIndex >= 0) {
      next = next.map((row, position) =>
        position === rowIndex ? updated! : row,
      );
    } else {
      next = rows.map((row) =>
        row.chat.id === message.chat_id ? updated! : row,
      );
    }
  }
  return next;
}

function pagesHaveIdentity(pages: MessagePages, message: BetaMessage): boolean {
  for (const page of pages.pages) {
    for (const item of page.messages) {
      if (messageMatchesSeedIdentity(item, message)) return true;
    }
  }
  return false;
}

export interface NotificationSeedOptions {
  now?: number;
  activeChatId?: string | null;
  /** Forces a chat id (locked-vault banner resolved after unlock). */
  chatId?: string | null;
  /** Server origin for canonical avatar fallback (defaults to the API base). */
  apiBaseUrl?: string | null;
}

export interface NotificationSeedResult {
  /** Messages newly inserted into a chat cache. */
  messages: BetaMessage[];
  chatIds: string[];
  changed: boolean;
  skipped: number;
}

/**
 * Pure cache mutation for testability: takes a QueryClient and merges payloads
 * into `queryKeys.messages` / `queryKeys.chats` / `queryKeys.chat`.
 */
export function applyNotificationSeedToClient(
  client: QueryClient,
  payloads: readonly unknown[],
  options: NotificationSeedOptions = {},
): NotificationSeedResult {
  const now = options.now ?? Date.now();
  const activeChatId = options.activeChatId ?? null;
  const groups = new Map<string, NormalizedNotificationData[]>();
  let skipped = 0;

  for (const raw of payloads) {
    const data = normalizeNotificationPayload(raw);
    if (!data) {
      skipped += 1;
      continue;
    }
    const chatId = nonEmptyString(options.chatId) ?? data.chatId;
    if (!chatId) {
      skipped += 1;
      continue;
    }
    const list = groups.get(chatId);
    if (list) list.push(data);
    else groups.set(chatId, [data]);
  }

  const insertedMessages: BetaMessage[] = [];
  const chatIds: string[] = [];
  let changed = false;
  const apiBaseUrl = options.apiBaseUrl ?? null;
  const contactAvatars = collectContactAvatars(client);

  for (const [chatId, entries] of groups) {
    const existingPages = readMessagePages(
      client.getQueryData(queryKeys.messages(chatId)),
    );
    const existingRows =
      client.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
    const existingRow = existingRows.find((row) => row.chat.id === chatId);
    const cachedChatData = client.getQueryData<BetaChat>(
      queryKeys.chat(chatId),
    );
    const cachedChat = cachedChatData ?? existingRow?.chat ?? null;
    const participantAvatars = collectParticipantAvatars(
      client.getQueryData(["chat-participants", chatId]),
    );
    const batchSenderAvatars = collectBatchSenderAvatars(entries);

    const resolvedEntries = entries.map((data) => {
      const source = data.source ?? cachedChat?.source ?? null;
      const senderKey = data.senderId ?? null;
      const cachedSenderAvatar =
        (senderKey ? batchSenderAvatars.get(senderKey) ?? null : null) ??
        findCachedSenderAvatar(
          existingPages,
          existingRow?.last_message ?? null,
          chatId,
          data.senderId,
          data.senderName,
        );
      const resolved = resolveNotificationAvatars({
        chatId,
        senderId: data.senderId,
        isGroup:
          data.isGroup ||
          cachedChat?.kind === "group" ||
          cachedChat?.kind === "channel",
        source,
        senderAvatar: data.senderAvatar,
        avatar: data.avatar,
        contactAvatar: senderKey ? contactAvatars.get(senderKey) ?? null : null,
        participantAvatar: senderKey
          ? participantAvatars.get(senderKey) ?? null
          : null,
        cachedChatAvatar: cachedChat?.avatar_url ?? null,
        cachedSenderAvatar,
        apiBaseUrl,
      });
      return {
        ...data,
        avatar: resolved.chatAvatar,
        senderAvatar: resolved.senderAvatar,
      };
    });

    const built = resolvedEntries
      .map((data) => ({
        data,
        message: buildMessageFromData(data, { now, chatId }),
      }))
      .filter(
        (entry): entry is { data: NormalizedNotificationData; message: BetaMessage } =>
          entry.message !== null,
      )
      .sort((left, right) => {
        const delta =
          new Date(left.message.timestamp).getTime() -
          new Date(right.message.timestamp).getTime();
        if (delta !== 0) return delta;
        return left.message.id.localeCompare(right.message.id);
      });
    if (built.length === 0) continue;

    let pages = existingPages;
    let pageChanged = false;
    const freshMessages: BetaMessage[] = [];

    for (const { message } of built) {
      if (pages && pagesHaveIdentity(pages, message)) {
        const patched = patchExistingMessageAvatars(pages, message);
        if (patched) {
          pages = patched;
          pageChanged = true;
        }
        continue;
      }
      if (pages) {
        const next = insertMessage(pages, message);
        if (next !== pages) {
          pages = next;
          pageChanged = true;
          freshMessages.push(message);
        }
      } else {
        freshMessages.push(message);
      }
    }

    if (!existingPages && freshMessages.length > 0) {
      const unique = new Map<string, BetaMessage>();
      for (const message of freshMessages) {
        if (!unique.has(message.id)) unique.set(message.id, message);
      }
      const sorted = sortNewestFirst([...unique.values()]);
      const oldestReal = [...sorted]
        .reverse()
        .find((message) => !isSyntheticNotificationId(message.id));
      pages = {
        pages: [
          {
            messages: sorted,
            // A real server id is a valid `before` cursor, so scrolling up
            // still loads the older history for a chat whose log was empty.
            has_more: Boolean(oldestReal),
            next_cursor: oldestReal?.id ?? null,
          },
        ],
        pageParams: [null],
      };
      pageChanged = true;
      insertedMessages.push(...freshMessages);
      client.setQueryData(queryKeys.messages(chatId), pages);
    } else if (existingPages && pageChanged && pages) {
      client.setQueryData(queryKeys.messages(chatId), pages);
      insertedMessages.push(...freshMessages);
    }
    if (pageChanged) changed = true;

    let nextRows = existingRows;
    for (const { data, message } of built) {
      nextRows = applyNotificationToChatRows(nextRows, data, message, {
        activeChatId,
      });
    }
    if (nextRows !== existingRows) {
      client.setQueryData(queryKeys.chats, nextRows);
      changed = true;
    }

    const row = nextRows.find((item) => item.chat.id === chatId);
    if (row) {
      if (cachedChatData) {
        const patched = patchCachedChat(cachedChatData, row.chat);
        if (patched !== cachedChatData) {
          client.setQueryData(queryKeys.chat(chatId), patched);
          changed = true;
        }
      } else {
        client.setQueryData(queryKeys.chat(chatId), row.chat);
        changed = true;
      }
    }

    if (freshMessages.length > 0 || pageChanged || nextRows !== existingRows) {
      chatIds.push(chatId);
    }
  }

  return { messages: insertedMessages, chatIds, changed, skipped };
}

async function ensureSeedQueryCacheReady(): Promise<void> {
  try {
    // A headless notification task has no mounted root layout, so the cache
    // starts empty. Hydrate the persisted cache before merging so a single
    // seeded row never overwrites the whole saved workspace.
    if (queryClient.getQueryCache().getAll().length === 0) {
      await hydrateQueryCache();
    }
  } catch {
    // A missing/corrupt cache only costs persistence, not the in-memory seed.
  }
}

async function persistSeedChanges(): Promise<void> {
  try {
    await persistQueryCacheNow();
  } catch {
    // Persistence is best effort; the in-memory cache is already updated.
  }
}

/**
 * Seed the query cache from notification payloads, then persist promptly.
 * Safe for malformed records, multiple payloads and duplicate taps.
 */
export async function seedFromNotificationPayloads(
  payloads: readonly unknown[],
  options: NotificationSeedOptions = {},
): Promise<NotificationSeedResult> {
  if (payloads.length === 0) {
    return { messages: [], chatIds: [], changed: false, skipped: 0 };
  }
  await ensureSeedQueryCacheReady();
  const result = applyNotificationSeedToClient(queryClient, payloads, options);
  if (result.changed) await persistSeedChanges();
  return result;
}

// Alias kept for the requested helper name in the native pending-list design.
export const seedFromNoficationPayloads = seedFromNotificationPayloads;

/**
 * Drain persisted locked/unauthenticated payloads. Payloads with a chat id
 * seed now; locked-vault banners stay queued until `openLockedChat` resolves
 * their chat id. Route-only payloads are dropped.
 */
export async function seedFromPendingNotificationPayloads(
  options: NotificationSeedOptions = {},
): Promise<NotificationSeedResult> {
  const pending = await takePendingPayloads();
  if (pending.length === 0) {
    return { messages: [], chatIds: [], changed: false, skipped: 0 };
  }
  const immediatelySeedable: PendingNotificationPayload[] = [];
  const unresolvedLocked: PendingNotificationPayload[] = [];
  let skipped = 0;
  for (const payload of pending) {
    const data = normalizeNotificationPayload(payload);
    if (!data) {
      skipped += 1;
      continue;
    }
    if (data.chatId) {
      immediatelySeedable.push(payload);
    } else if (data.lockedRemoteId) {
      unresolvedLocked.push(payload);
    } else {
      skipped += 1;
    }
  }
  if (unresolvedLocked.length > 0) {
    await rememberPendingPayloads(unresolvedLocked);
  }
  const result = await seedFromNotificationPayloads(immediatelySeedable, options);
  return { ...result, skipped: result.skipped + skipped };
}

/**
 * Seed a locked-vault banner once its chat id is resolved after unlock. Only
 * payloads matching the resolved network target are consumed; anything else
 * stays queued for its own chat.
 */
export async function seedLockedNotificationPayloads(
  chatId: string,
  target: LockedChatTarget,
  options: NotificationSeedOptions = {},
): Promise<NotificationSeedResult> {
  const pending = await takePendingPayloads();
  if (pending.length === 0) {
    return { messages: [], chatIds: [], changed: false, skipped: 0 };
  }
  const matching: PendingNotificationPayload[] = [];
  const rest: PendingNotificationPayload[] = [];
  let skipped = 0;
  for (const payload of pending) {
    const data = normalizeNotificationPayload(payload);
    if (!data) {
      skipped += 1;
      continue;
    }
    if (
      !data.chatId &&
      data.lockedRemoteId === target.remoteId &&
      (data.lockedAccountId ?? null) === (target.accountId ?? null)
    ) {
      matching.push(payload);
    } else {
      rest.push(payload);
    }
  }
  if (rest.length > 0) await rememberPendingPayloads(rest);
  const result = await seedFromNotificationPayloads(matching, {
    ...options,
    chatId,
  });
  return { ...result, skipped: result.skipped + skipped };
}

export interface CacheSentNotificationOptions {
  chatId?: string | null;
  clientId?: string | null;
  title?: string | null;
  activeChatId?: string | null;
  now?: number;
}

function buildSentChat(
  message: BetaMessage,
  existing: BetaChat | undefined,
  title: string | null,
): BetaChat {
  const base: BetaChat = existing ?? {
    id: message.chat_id,
    title: title ?? message.chat_id,
    kind: "direct",
    avatar_url: null,
    last_message_at: message.timestamp,
    unread_count: 0,
    archived: false,
    muted: false,
    notification_level: "all",
    muted_until: null,
    source: message.source ?? "local",
    account_id: message.account_id ?? null,
    remote_id: null,
    pinned: false,
    labels: [],
    draft: null,
    snoozed_until: null,
    last_message_preview: messageSnippet(message),
  };
  return {
    ...base,
    title: base.title || title || message.chat_id,
    last_message_at: message.timestamp,
    last_message_preview: messageSnippet(message),
  };
}

/**
 * Insert a message sent from the notification inline-reply action into the
 * chat/message cache before the app is next opened. Reconciles by client id /
 * server id so a later WS/sync echo creates no duplicate.
 */
export async function cacheSentNotificationMessage(
  saved: BetaMessage | null | undefined,
  options: CacheSentNotificationOptions = {},
): Promise<boolean> {
  if (
    !saved ||
    typeof saved.id !== "string" ||
    saved.id.length === 0 ||
    typeof saved.chat_id !== "string"
  ) {
    return false;
  }
  await ensureSeedQueryCacheReady();
  const chatId = saved.chat_id || options.chatId || "";
  if (!chatId) return false;
  const clientId = saved.client_id ?? options.clientId ?? null;
  const message: BetaMessage = {
    ...saved,
    chat_id: chatId,
    client_id: clientId,
    sender_name: saved.sender_name ?? null,
    sender_avatar: saved.sender_avatar ?? null,
  };

  let changed = false;
  const existingPages = readMessagePages(
    queryClient.getQueryData(queryKeys.messages(message.chat_id)),
  );
  if (existingPages) {
    const next = insertMessage(existingPages, message);
    if (next !== existingPages) {
      queryClient.setQueryData(queryKeys.messages(message.chat_id), next);
      changed = true;
    }
  } else {
    queryClient.setQueryData(queryKeys.messages(message.chat_id), {
      pages: [
        {
          messages: [message],
          has_more: true,
          next_cursor: message.id,
        },
      ],
      pageParams: [null],
    });
    changed = true;
  }

  const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  const index = rows.findIndex((row) => row.chat.id === message.chat_id);
  let nextRows = rows;
  if (index >= 0) {
    if (rows[index]!.last_message?.id !== message.id) {
      nextRows = applyMessageToChats(
        rows,
        message,
        options.activeChatId ?? null,
      );
    }
  } else {
    const cachedChat = queryClient.getQueryData<BetaChat>(
      queryKeys.chat(message.chat_id),
    );
    const chat = buildSentChat(message, cachedChat, options.title ?? null);
    nextRows = upsertChatRow(rows, chat, message);
  }
  if (nextRows !== rows) {
    queryClient.setQueryData(queryKeys.chats, nextRows);
    changed = true;
  }

  const row = nextRows.find((item) => item.chat.id === message.chat_id);
  if (row) {
    const cachedChat = queryClient.getQueryData<BetaChat>(
      queryKeys.chat(message.chat_id),
    );
    if (cachedChat) {
      const patched = patchCachedChat(cachedChat, row.chat);
      if (patched !== cachedChat) {
        queryClient.setQueryData(queryKeys.chat(message.chat_id), patched);
        changed = true;
      }
    } else {
      queryClient.setQueryData(queryKeys.chat(message.chat_id), row.chat);
      changed = true;
    }
  }

  if (changed) await persistSeedChanges();
  return changed;
}
