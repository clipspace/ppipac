import type {
  Chat,
  DeliveryStatus,
  Message,
  MessageDeletedEvent,
  ReceiptEvent,
  StorageMode,
} from "@ppipac/contracts";

import { preserveLocalMediaCaption } from "@/lib/media-group";
import {
  clearAllStoredChatCaches,
  readStoredChatCache,
  removeStoredChatCache,
  writeStoredChatCache,
} from "@/lib/storage";

export const OPTIMISTIC_PREFIX = "local:";

export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

function timeValue(message: Pick<Message, "timestamp">): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

function timestampValue(timestamp: string | null | undefined): number {
  if (!timestamp) return 0;
  const value = new Date(timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/** Oldest first, with id as a stable tiebreaker. */
export function sortMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => {
    const delta = timeValue(a) - timeValue(b);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Replace a message by id, or by `client_id` when it matches the optimistic
 * row (HTTP response and WS echo carry the same client_id under a server id).
 * Insert otherwise in timestamp order.
 */
export function upsertMessage(messages: Message[], message: Message): Message[] {
  let index = messages.findIndex((item) => item.id === message.id);
  if (index === -1 && message.client_id) {
    index = messages.findIndex(
      (item) => item.client_id === message.client_id,
    );
  }
  if (index === -1) return sortMessages([...messages, message]);
  const next = [...messages];
  next[index] = preserveLocalMediaCaption(message, messages[index]);
  return next;
}

/**
 * Swap a local optimistic message for the stored one. If the WebSocket beat
 * the HTTP response, the stored message is already present, so the temp row is
 * simply dropped. Matching also uses `client_id` so the temp row cannot linger
 * beside its saved echo, and a retried server failed row is replaced by the
 * later sent row with the same client_id.
 */
export function replaceOptimistic(
  messages: Message[],
  temporaryId: string,
  saved: Message,
): Message[] {
  const temp = messages.find((item) => item.id === temporaryId);
  const clientId = saved.client_id ?? temp?.client_id ?? null;
  const prior =
    temp ??
    (clientId
      ? messages.find((item) => item.client_id === clientId)
      : undefined) ??
    messages.find((item) => item.id === saved.id);
  const incoming = preserveLocalMediaCaption(saved, prior);
  let inserted = false;
  const next: Message[] = [];
  for (const item of messages) {
    if (item.id === temporaryId) continue;
    if (clientId && item.client_id === clientId) {
      if (item.id === incoming.id) {
        if (!inserted) {
          next.push(incoming);
          inserted = true;
        }
      }
      continue;
    }
    if (item.id === incoming.id) {
      if (!inserted) {
        next.push(incoming);
        inserted = true;
      }
      continue;
    }
    next.push(item);
  }
  if (!inserted) next.push(incoming);
  return sortMessages(next);
}

/** Remove chats the server tombstoned (merged LID aliases, deleted accounts). */
export function withoutDeletedChats<T extends { id: string }>(
  chats: T[],
  deletedIds: readonly string[] | null | undefined,
): T[] {
  if (!deletedIds || deletedIds.length === 0) return chats;
  const removed = new Set(deletedIds);
  return chats.filter((chat) => !removed.has(chat.id));
}

export function markOptimisticFailed(
  messages: Message[],
  temporaryId: string,
  rawMetadata: Message["raw_metadata"] = null,
): Message[] {
  return messages.map((message) =>
    message.id === temporaryId
      ? { ...message, status: "failed", raw_metadata: rawMetadata }
      : message,
  );
}

export function markOptimisticPending(
  messages: Message[],
  temporaryId: string,
): Message[] {
  return messages.map((message) =>
    message.id === temporaryId ? { ...message, status: "pending" } : message,
  );
}

export function applyDeleted(
  messages: Message[],
  event: MessageDeletedEvent["data"],
): Message[] {
  return messages.map((message) => {
    if (message.id !== event.message_id) return message;
    return {
      ...message,
      deleted: true,
      deleted_at: event.deleted_at,
      deleted_reason: event.deleted_reason,
      text: null,
      media: null,
      status: "sent",
    };
  });
}

const STATUS_RANK: Record<DeliveryStatus, number> = {
  failed: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

export function applyReceipt(
  messages: Message[],
  ids: string[],
  status: ReceiptEvent["data"]["status"],
): Message[] {
  const wanted = new Set(ids);
  return messages.map((message) => {
    if (!wanted.has(message.id)) return message;
    if (message.status === status) return message;
    // Mirror the server's `promote_status` (and the mobile cache): ticks move
    // forward, except that `failed` overrides an optimistic state — our own
    // echo may already say `read` while WhatsApp rejected the send. A later
    // `sent`/`delivered`/`read` means a resend landed, so it recovers the
    // bubble. A receipt never carries `pending`, so there is no stale echo to
    // hide "Not sent" here.
    if (status === "failed") return { ...message, status };
    if (message.status === "failed") return { ...message, status };
    const current = STATUS_RANK[message.status] ?? 0;
    const next = STATUS_RANK[status] ?? 0;
    if (next <= current) return message;
    return { ...message, status };
  });
}

/** Remove a local optimistic row that never reached the server. */
export function removeMessage(messages: Message[], id: string): Message[] {
  return messages.filter((message) => message.id !== id);
}

/**
 * Merge a page fetched with `before`. The response is newest-first; callers
 * normally pass the whole accumulated list. Existing ids win so a live event
 * is not overwritten by a stale page.
 */
export function mergeOlderMessages(
  current: Message[],
  page: Message[],
): Message[] {
  const seen = new Set(current.map((message) => message.id));
  const additions = page.filter((message) => !seen.has(message.id));
  return sortMessages([...additions, ...current]);
}

export function newestMessage(messages: Message[]): Message | null {
  if (messages.length === 0) return null;
  return sortMessages(messages).at(-1) ?? null;
}

/* -------------------------------------------------------------------------- */
/* Persisted offline chat/message cache                                       */
/* -------------------------------------------------------------------------- */

export const CHAT_CACHE_VERSION = 1;
export const MAX_CACHED_CHATS = 60;
export const MAX_CACHED_MESSAGES_PER_CHAT = 100;
/** How long a cached row may be missing from a fresh page before it is stale. */
export const PRESERVE_RECENT_WINDOW_MS = 5 * 60_000;

export interface ChatCacheSnapshot {
  version: 1;
  savedAt: number;
  chats: Chat[];
  messagesByChat: Record<string, Message[]>;
}

const CACHED_RAW_METADATA_KEYS = new Set([
  "transcript",
  "ephemeral",
  "expires_at",
  "disappearing",
  "media_group_id",
  "media_group_role",
  "caption_of",
  "send_error",
  "sms_error",
  "media_unavailable_reason",
  "media_unavailable_size",
  "forwarded_from",
  "mention_jids",
  "mention_all",
  "call_id",
  "status",
  "is_video",
  "is_group",
  "caller_phone_number",
  "instagram_post_url",
  "instagram_shortcode",
  "quoted_snapshot",
  "reply_to_remote_id",
  "notification_seed",
  "notification_synthetic_id",
  "notification_media_placeholder",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function trimCachedRawMetadata(raw: unknown): Message["raw_metadata"] {
  if (!isRecord(raw)) return null;
  const kept: Record<string, unknown> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (!CACHED_RAW_METADATA_KEYS.has(key) || value === undefined) continue;
    kept[key] = value;
    count += 1;
  }
  return count > 0 ? (kept as Message["raw_metadata"]) : null;
}

/** Strip bulky unknown bridge metadata before writing a message to storage. */
export function sanitizeMessageForCache(message: Message): Message {
  return {
    ...message,
    raw_metadata: trimCachedRawMetadata(message.raw_metadata),
  };
}

function normalizeCachedMessage(input: unknown): Message | null {
  if (!isRecord(input)) return null;
  if (
    typeof input.id !== "string" ||
    typeof input.chat_id !== "string" ||
    typeof input.timestamp !== "string"
  ) {
    return null;
  }
  return sanitizeMessageForCache(input as unknown as Message);
}

function normalizeCachedMessages(input: unknown): Message[] {
  if (!Array.isArray(input)) return [];
  const byId = new Map<string, Message>();
  for (const entry of input) {
    const message = normalizeCachedMessage(entry);
    if (!message) continue;
    byId.set(message.id, message);
  }
  return sortMessages([...byId.values()]);
}

function normalizeCachedChat(input: unknown): Chat | null {
  if (!isRecord(input)) return null;
  if (typeof input.id !== "string" || typeof input.title !== "string") {
    return null;
  }
  return input as unknown as Chat;
}

function normalizeCachedChats(input: unknown): Chat[] {
  if (!Array.isArray(input)) return [];
  const byId = new Map<string, Chat>();
  for (const entry of input) {
    const chat = normalizeCachedChat(entry);
    if (chat) byId.set(chat.id, chat);
  }
  return [...byId.values()];
}

function chatSortValue(chat: Chat): number {
  const at = chat.last_message_at ? new Date(chat.last_message_at).getTime() : 0;
  return Number.isNaN(at) ? 0 : at;
}

function sortChatsByActivity(chats: Chat[]): Chat[] {
  return [...chats].sort((a, b) => {
    const delta = chatSortValue(b) - chatSortValue(a);
    if (delta !== 0) return delta;
    return a.id.localeCompare(b.id);
  });
}

export function emptyChatCache(now: number = Date.now()): ChatCacheSnapshot {
  return {
    version: CHAT_CACHE_VERSION,
    savedAt: now,
    chats: [],
    messagesByChat: {},
  };
}

/** Validate a persisted/in-memory snapshot and drop malformed rows. */
export function normalizeChatCache(input: unknown): ChatCacheSnapshot | null {
  if (!isRecord(input)) return null;
  if (input.version !== CHAT_CACHE_VERSION) return null;
  if (typeof input.savedAt !== "number" || !Number.isFinite(input.savedAt)) {
    return null;
  }
  const chats = normalizeCachedChats(input.chats);
  const messagesByChat: Record<string, Message[]> = {};
  if (isRecord(input.messagesByChat)) {
    for (const [chatId, rawMessages] of Object.entries(input.messagesByChat)) {
      const messages = normalizeCachedMessages(rawMessages).filter(
        (message) => message.chat_id === chatId,
      );
      if (messages.length > 0) messagesByChat[chatId] = messages;
    }
  }
  return {
    version: CHAT_CACHE_VERSION,
    savedAt: input.savedAt,
    chats,
    messagesByChat,
  };
}

/**
 * Bound the cache to the newest chats and messages per chat so localStorage
 * stays small and a long-lived account cannot fill the browser quota.
 */
export function pruneChatCache(snapshot: ChatCacheSnapshot): ChatCacheSnapshot {
  const chats = sortChatsByActivity(
    normalizeCachedChats(snapshot.chats),
  ).slice(0, MAX_CACHED_CHATS);
  const allowed = new Set(chats.map((chat) => chat.id));
  const rankedMessages = Object.entries(snapshot.messagesByChat)
    .map(([chatId, messages]) => {
      const normalized = normalizeCachedMessages(messages).filter(
        (message) => message.chat_id === chatId,
      );
      const newestAt = normalized.at(-1)
        ? timeValue(normalized.at(-1)!)
        : 0;
      return { chatId, normalized, newestAt };
    })
    .filter(
      (entry) =>
        entry.normalized.length > 0 &&
        (chats.length === 0 || allowed.has(entry.chatId)),
    )
    .sort((a, b) => b.newestAt - a.newestAt)
    .slice(0, MAX_CACHED_CHATS);

  const messagesByChat: Record<string, Message[]> = {};
  for (const entry of rankedMessages) {
    messagesByChat[entry.chatId] = entry.normalized.slice(
      -MAX_CACHED_MESSAGES_PER_CHAT,
    );
  }
  return {
    version: CHAT_CACHE_VERSION,
    savedAt: snapshot.savedAt,
    chats,
    messagesByChat,
  };
}

/** Read and validate one user's cached chats/messages. */
export function loadChatCache(
  userId: string,
  key: Uint8Array | null = null,
  mode?: StorageMode,
): ChatCacheSnapshot | null {
  const raw = readStoredChatCache(userId, key, mode);
  if (!raw) return null;
  try {
    return normalizeChatCache(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function saveChatCache(
  userId: string,
  snapshot: ChatCacheSnapshot,
  key: Uint8Array | null = null,
  now: number = Date.now(),
  mode?: StorageMode,
): boolean {
  const pruned = pruneChatCache({ ...snapshot, savedAt: now });
  return writeStoredChatCache(
    userId,
    JSON.stringify(pruned),
    key,
    now,
    mode,
  );
}

/** Drop cached messages/chats for one user, or every user when omitted. */
export function purgeChatCache(userId?: string): void {
  if (userId) removeStoredChatCache(userId);
  else clearAllStoredChatCaches();
}

/** Update the cached chat list; keeps messages for chats in the snapshot. */
export function cacheChats(
  snapshot: ChatCacheSnapshot,
  chats: readonly Chat[],
  now: number = Date.now(),
): ChatCacheSnapshot {
  return pruneChatCache({
    ...snapshot,
    savedAt: now,
    chats: normalizeCachedChats(chats),
  });
}

/** Update one chat's cached message log. */
export function cacheMessages(
  snapshot: ChatCacheSnapshot,
  chatId: string,
  messages: readonly Message[],
  now: number = Date.now(),
): ChatCacheSnapshot {
  return pruneChatCache({
    ...snapshot,
    savedAt: now,
    messagesByChat: {
      ...snapshot.messagesByChat,
      [chatId]: normalizeCachedMessages(messages).filter(
        (message) => message.chat_id === chatId,
      ),
    },
  });
}

/**
 * Merge a freshly fetched page/WS rows into the cached log.
 *
 * Incoming server rows supersede cached rows with the same id or `client_id`
 * (reconciling optimistic `local:*` sends); cached rows the page does not
 * mention are kept so older history and pending rows stay readable offline.
 */
export function mergeCachedMessages(
  cached: readonly Message[],
  incoming: readonly Message[],
): Message[] {
  let next = sortMessages(
    normalizeCachedMessages(cached),
  );
  for (const raw of incoming) {
    const message = normalizeCachedMessage(raw);
    if (!message) continue;
    next = upsertMessage(next, message);
  }
  return next;
}

/**
 * A successful server chat list is authoritative, including an empty list.
 * Cached rows are only for initial offline hydration before the server answers;
 * there is no way to distinguish a legitimately empty inbox from an outage at
 * this helper, so outage handling stays in the caller (keep existing state on
 * failure instead of merging stale cache into a fresh response).
 */
export function mergeCachedChats(
  cached: readonly Chat[],
  incoming: readonly Chat[],
): Chat[] {
  void cached;
  return normalizeCachedChats(incoming);
}

function isNotificationSeedRow(message: Message): boolean {
  const raw = isRecord(message.raw_metadata)
    ? (message.raw_metadata as Record<string, unknown>)
    : null;
  return (
    message.id.startsWith("notification:") ||
    raw?.notification_synthetic_id === true ||
    raw?.notification_seed === true
  );
}

function hasPlaceholderMedia(message: Message): boolean {
  const media = message.media as (Message["media"] & { id?: unknown }) | null;
  if (!media) return false;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  return !id || id.startsWith("notification-media:");
}

function needsCanonicalHeal(message: Message): boolean {
  if (isNotificationSeedRow(message)) return true;
  const raw = isRecord(message.raw_metadata)
    ? (message.raw_metadata as Record<string, unknown>)
    : null;
  if (raw?.notification_media_placeholder === true) return true;
  return hasPlaceholderMedia(message);
}

export interface StaleHeadTarget {
  last_message_at?: string | null;
  last_message?: Message | null;
}

/**
 * Whether the server's chat row knows about a newer message than the cached
 * log (or the newest cached row is a synthetic/placeholder seed that still
 * needs the canonical server row). Mirrors mobile `isHeadStale`.
 */
export function isHeadStale(
  cached: readonly Message[] | undefined,
  chat: StaleHeadTarget | null | undefined,
): boolean {
  if (!cached || !chat) return false;
  const knownAt = [
    chat.last_message?.timestamp ?? null,
    chat.last_message_at ?? null,
  ]
    .filter((value): value is string => value !== null)
    .reduce<number>((latest, value) => Math.max(latest, timestampValue(value)), -1);
  const newest = sortMessages([...cached]).at(-1);
  if (!newest) return knownAt >= 0;
  if (needsCanonicalHeal(newest)) return true;
  if (knownAt < 0) return false;
  return timeValue(newest) < knownAt;
}

/**
 * Merge freshly fetched rows for a chat and heal a stale head. The helper is
 * what the workspace calls after a head refresh; it keeps the same union rule
 * as {@link mergeCachedMessages}.
 */
export function healStaleHead(
  cached: readonly Message[] | undefined,
  incoming: readonly Message[],
): Message[] {
  return mergeCachedMessages(cached ?? [], incoming);
}
