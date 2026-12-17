/**
 * Pure cache transformations for the chat list and the paginated message log.
 * Keeping them here makes optimistic updates and WS events predictable and
 * testable without React.
 */

import type { InfiniteData } from "@tanstack/react-query";
import type {
  DeliveryStatus,
  MessageDeletedEvent,
  MessagePage,
} from "@ppipac/contracts";

import { normalizeChat, normalizeMessage } from "./beta";
import { messageSnippet } from "./format";
import type {
  BetaChat,
  BetaMessage,
  ChatRow,
  MessageRead,
  MessageReadNotice,
} from "./types";

export type BetaMessagePageData = Omit<MessagePage, "messages"> & {
  messages: BetaMessage[];
};

export type MessagePages = InfiniteData<BetaMessagePageData, string | null>;

export const OPTIMISTIC_PREFIX = "local:";

export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

function timeValue(value: string): number {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

export function sortNewestFirst(messages: BetaMessage[]): BetaMessage[] {
  return [...messages].sort((a, b) => {
    const delta = timeValue(b.timestamp) - timeValue(a.timestamp);
    if (delta !== 0) return delta;
    return b.id.localeCompare(a.id);
  });
}

/** When a chat last moved, in ms. A chat with no messages yet has no time. */
function lastActivity(row: ChatRow): number {
  const chatAt = row.chat.last_message_at
    ? timeValue(row.chat.last_message_at)
    : -1;
  const messageAt = row.last_message ? timeValue(row.last_message.timestamp) : -1;
  return Math.max(chatAt, messageAt);
}

/**
 * Newest activity first, then alphabetical.
 *
 * The old version compared a fallback of `chat.id` with the timestamps as
 * strings, so a chat with no messages (id `"fc513bfa-…"`) sorted above every
 * dated chat (`"2026-12-12T…"`) and pushed the actual inbox down the list.
 * Empty chats belong at the bottom.
 */
export function compareChatRows(a: ChatRow, b: ChatRow): number {
  const aAt = lastActivity(a);
  const bAt = lastActivity(b);
  if (aAt !== bAt) return bAt - aAt;
  return a.chat.title.localeCompare(b.chat.title);
}

export function sortChats(rows: ChatRow[]): ChatRow[] {
  return [...rows].sort(compareChatRows);
}

export function normalizeChatRows(input: unknown): ChatRow[] {
  if (!Array.isArray(input)) return [];
  const rows: ChatRow[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as { chat?: unknown; last_message?: unknown };
    const chat = normalizeChat(candidate.chat ?? item);
    if (!chat) continue;
    rows.push({
      chat,
      last_message: normalizeMessage(candidate.last_message),
    });
  }
  return sortChats(rows);
}

export function upsertChatRow(
  rows: ChatRow[],
  chat: BetaChat,
  lastMessage?: BetaMessage | null,
): ChatRow[] {
  const index = rows.findIndex((row) => row.chat.id === chat.id);
  if (index === -1) {
    return sortChats([...rows, { chat, last_message: lastMessage ?? null }]);
  }
  const next = [...rows];
  next[index] = {
    ...next[index]!,
    chat,
    last_message:
      lastMessage === undefined ? next[index]!.last_message : lastMessage,
  };
  return sortChats(next);
}

/** Apply an incoming message to the chat list without waiting for chat.updated. */
export function applyMessageToChats(
  rows: ChatRow[],
  message: BetaMessage,
  activeChatId: string | null,
): ChatRow[] {
  const index = rows.findIndex((row) => row.chat.id === message.chat_id);
  if (index === -1) return rows;

  const current = rows[index]!;
  const currentStamp = current.last_message?.timestamp ?? current.chat.last_message_at ?? "";
  const isNewest = timeValue(message.timestamp) >= timeValue(currentStamp);
  // A replay of the same event must not count the unread twice.
  const alreadyCounted = current.last_message?.id === message.id;
  // A muted chat must not reveal that something arrived: no unread bump and
  // no new snippet cached for the inbox row.
  const muted = current.chat.muted === true;
  const incremented =
    !alreadyCounted &&
    !muted &&
    message.direction === "incoming" &&
    message.chat_id !== activeChatId &&
    isNewest
      ? current.chat.unread_count + 1
      : current.chat.unread_count;

  const chat: BetaChat = {
    ...current.chat,
    unread_count: incremented,
    last_message_at: isNewest
      ? message.timestamp
      : current.chat.last_message_at,
    last_message_preview: muted
      ? current.chat.last_message_preview
      : isNewest
        ? messageSnippet(message)
        : current.chat.last_message_preview,
  };

  const next = [...rows];
  next[index] = {
    chat,
    last_message: muted
      ? current.last_message
      : isNewest
        ? message
        : current.last_message,
  };
  return sortChats(next);
}

export function readMessagePages(data: unknown): MessagePages | undefined {
  if (!data || typeof data !== "object") return undefined;
  const pages = (data as { pages?: unknown }).pages;
  if (!Array.isArray(pages)) return undefined;
  return data as MessagePages;
}

function mapPages(
  data: MessagePages,
  transform: (messages: BetaMessage[]) => BetaMessage[],
): MessagePages {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      messages: transform(page.messages),
    })),
  };
}

export function insertMessage(data: MessagePages, message: BetaMessage): MessagePages {
  let found = false;
  const pages = data.pages.map((page) => {
    const index = page.messages.findIndex((item) => item.id === message.id);
    if (index === -1) return page;
    found = true;
    const messages = [...page.messages];
    messages[index] = message;
    return { ...page, messages };
  });

  if (found) return { ...data, pages };

  const first = pages[0];
  if (!first) {
    return {
      pages: [{ messages: [message], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
  }
  pages[0] = { ...first, messages: sortNewestFirst([...first.messages, message]) };
  return { ...data, pages };
}

export function replaceOptimistic(
  data: MessagePages,
  temporaryId: string,
  saved: BetaMessage,
): MessagePages {
  const withoutTemp = data.pages.map((page) => ({
    ...page,
    messages: page.messages.filter((message) => message.id !== temporaryId),
  }));
  const exists = withoutTemp.some((page) =>
    page.messages.some((message) => message.id === saved.id),
  );
  if (exists) return { ...data, pages: withoutTemp };
  return insertMessage({ ...data, pages: withoutTemp }, saved);
}

export function patchMessage(
  data: MessagePages,
  id: string,
  patch: Partial<BetaMessage>,
): MessagePages {
  return mapPages(data, (messages) =>
    messages.map((message) => (message.id === id ? { ...message, ...patch } : message)),
  );
}

export function removeMessage(data: MessagePages, id: string): MessagePages {
  return mapPages(data, (messages) => messages.filter((message) => message.id !== id));
}

const STATUS_RANK: Record<DeliveryStatus, number> = {
  failed: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

/**
 * The forward-only receipt rule, shared by the message log and the chat list.
 *
 * Mirrors the server's `promote_status`: ticks only move forward, except that
 * `failed` overrides any optimistic state (our own echo may already say
 * `read` while WhatsApp rejected the send). A later `sent`/`delivered`/`read`
 * means a resend landed, so it recovers the message; a stale `pending` echo
 * does not, otherwise a replay would hide "Not sent".
 */
export function promoteReceiptStatus(
  current: DeliveryStatus,
  status: DeliveryStatus,
): DeliveryStatus {
  if (current === status) return current;
  if (status === "failed") return status;
  if (current === "failed") {
    if (status === "pending") return current;
    return status;
  }
  if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[current] ?? 0)) return current;
  return status;
}

/** Apply a receipt's status to the message log without losing a rejection. */
export function applyReceipt(
  data: MessagePages,
  ids: string[],
  status: DeliveryStatus,
): MessagePages {
  const wanted = new Set(ids);
  return mapPages(data, (messages) =>
    messages.map((message) => {
      if (!wanted.has(message.id)) return message;
      const promoted = promoteReceiptStatus(message.status, status);
      return promoted === message.status
        ? message
        : { ...message, status: promoted };
    }),
  );
}

/**
 * Merge live reader notices into the message log.
 *
 * A group receipt arrives once per participant, and a reconnect can replay
 * one. Readers are keyed by `remote_id` per message: a replay with an older
 * timestamp is ignored, a newer one replaces the row, and the list stays
 * sorted oldest-first like the server's DTO. The server caps a message at 100
 * readers, so the merged list does too.
 */
export function applyReceiptReaders(
  data: MessagePages,
  readers: readonly MessageReadNotice[],
): MessagePages {
  if (readers.length === 0) return data;
  let changed = false;
  const next = mapPages(data, (messages) =>
    messages.map((message) => {
      const incoming = readers.filter((reader) => reader.message_id === message.id);
      if (incoming.length === 0) return message;
      let rows: MessageRead[] = message.reads ?? [];
      for (const reader of incoming) {
        const row: MessageRead = {
          remote_id: reader.remote_id,
          name: reader.name ?? null,
          read_at: reader.read_at,
        };
        const index = rows.findIndex((existing) => existing.remote_id === row.remote_id);
        if (index < 0) rows = [...rows, row];
        else if (timeValue(row.read_at) > timeValue(rows[index]!.read_at)) {
          rows = rows.map((existing, i) => (i === index ? row : existing));
        }
      }
      const sorted = [...rows]
        .sort((a, b) => timeValue(a.read_at) - timeValue(b.read_at))
        .slice(0, 100);
      if (
        sorted.length === (message.reads?.length ?? 0) &&
        sorted.every((row, index) => row === message.reads?.[index])
      ) {
        return message;
      }
      changed = true;
      return { ...message, reads: sorted };
    }),
  );
  return changed ? next : data;
}

/**
 * Apply a receipt to the chat list's last-message preview.
 *
 * The inbox draws its tick from the row, not from the message log, so a
 * receipt that only patched the log left the preview stale until a refetch.
 * Same forward-only rule as `applyReceipt`, so a late `delivered` cannot step
 * a `read` back. Returns the same array when no row changed.
 */
export function applyReceiptToChats(
  rows: ChatRow[],
  chatId: string,
  ids: string[],
  status: DeliveryStatus,
): ChatRow[] {
  const wanted = new Set(ids);
  let changed = false;
  const next = rows.map((row) => {
    const last = row.last_message;
    if (row.chat.id !== chatId || !last || !wanted.has(last.id)) return row;
    const promoted = promoteReceiptStatus(last.status, status);
    if (promoted === last.status) return row;
    changed = true;
    return { ...row, last_message: { ...last, status: promoted } };
  });
  return changed ? next : rows;
}

export function applyDeleted(
  data: MessagePages,
  event: MessageDeletedEvent["data"],
): MessagePages {
  return mapPages(data, (messages) =>
    messages.map((message) => {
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
    }),
  );
}

/** Merge delta-sync messages into an already-loaded chat, newest first. */
export function mergeMessages(data: MessagePages, incoming: BetaMessage[]): MessagePages {
  if (incoming.length === 0) return data;
  let next = data;
  for (const message of incoming) next = insertMessage(next, message);
  return next;
}

export function flattenNewestFirst(data: MessagePages): BetaMessage[] {
  return data.pages.flatMap((page) => page.messages);
}

export function newestMessage(data: MessagePages): BetaMessage | null {
  return data.pages[0]?.messages[0] ?? null;
}

/**
 * Whether the server's chat row knows about a message the cached log has not
 * seen yet.
 *
 * A chat log is cached forever (`staleTime: Infinity`) so scrolling back stays
 * cheap. That means a cold start, or a bridge that was offline for a while,
 * can leave the open thread behind the inbox: the chat row already carries the
 * newest timestamp while the cached pages stop earlier. The screen uses this
 * to fetch just the head once instead of refetching every cached page.
 */
export function isHeadStale(
  data: MessagePages | undefined,
  row: ChatRow | undefined,
): boolean {
  if (!data || !row) return false;
  // `chat.updated` events carry a fresh `last_message_at` without repeating the
  // message body, so the row's `last_message` can lag behind it.
  const knownAt = [
    row.last_message?.timestamp ?? null,
    row.chat.last_message_at ?? null,
  ]
    .filter((value): value is string => value !== null)
    .reduce<number>((latest, value) => Math.max(latest, timeValue(value)), -1);
  if (knownAt < 0) return false;
  const cached = newestMessage(data);
  if (cached === null) return true;
  return timeValue(cached.timestamp) < knownAt;
}
