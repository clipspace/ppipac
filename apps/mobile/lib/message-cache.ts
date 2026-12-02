/**
 * Pure cache transformations for the chat list and the paginated message log.
 * Keeping them here makes optimistic updates and WS events predictable and
 * testable without React.
 */

import type { InfiniteData } from "@tanstack/react-query";
import type {
  Chat,
  DeliveryStatus,
  Message,
  MessageDeletedEvent,
  MessagePage,
} from "@ppipac/contracts";

import { messageSnippet } from "./format";
import type { ChatRow } from "./types";

export type MessagePages = InfiniteData<MessagePage, string | null>;

export const OPTIMISTIC_PREFIX = "local:";

export function isOptimisticId(id: string): boolean {
  return id.startsWith(OPTIMISTIC_PREFIX);
}

function timeValue(value: string): number {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

export function sortNewestFirst(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => {
    const delta = timeValue(b.timestamp) - timeValue(a.timestamp);
    if (delta !== 0) return delta;
    return b.id.localeCompare(a.id);
  });
}

export function sortChats(rows: ChatRow[]): ChatRow[] {
  const stamp = (row: ChatRow) =>
    row.chat.last_message_at ??
    row.last_message?.timestamp ??
    row.chat.id;
  return [...rows].sort((a, b) => {
    const aStamp = stamp(a);
    const bStamp = stamp(b);
    if (aStamp === bStamp) return a.chat.title.localeCompare(b.chat.title);
    return bStamp.localeCompare(aStamp);
  });
}

export function normalizeChatRows(input: unknown): ChatRow[] {
  if (!Array.isArray(input)) return [];
  const rows: ChatRow[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object") continue;
    const candidate = item as { chat?: unknown; last_message?: unknown };
    const chat = (candidate.chat ?? item) as Chat;
    if (!chat || typeof chat.id !== "string" || typeof chat.title !== "string") {
      continue;
    }
    const last = candidate.last_message;
    rows.push({
      chat,
      last_message:
        last && typeof last === "object" && typeof (last as Message).id === "string"
          ? (last as Message)
          : null,
    });
  }
  return sortChats(rows);
}

export function upsertChatRow(
  rows: ChatRow[],
  chat: Chat,
  lastMessage?: Message | null,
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
  message: Message,
  activeChatId: string | null,
): ChatRow[] {
  const index = rows.findIndex((row) => row.chat.id === message.chat_id);
  if (index === -1) return rows;

  const current = rows[index]!;
  const currentStamp = current.last_message?.timestamp ?? current.chat.last_message_at ?? "";
  const isNewest = timeValue(message.timestamp) >= timeValue(currentStamp);
  const incremented =
    message.direction === "incoming" &&
    message.chat_id !== activeChatId &&
    isNewest
      ? current.chat.unread_count + 1
      : current.chat.unread_count;

  const chat: Chat = {
    ...current.chat,
    unread_count: incremented,
    last_message_at: isNewest
      ? message.timestamp
      : current.chat.last_message_at,
    last_message_preview: isNewest
      ? messageSnippet(message)
      : current.chat.last_message_preview,
  };

  const next = [...rows];
  next[index] = {
    chat,
    last_message: isNewest ? message : current.last_message,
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
  transform: (messages: Message[]) => Message[],
): MessagePages {
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      messages: transform(page.messages),
    })),
  };
}

export function insertMessage(data: MessagePages, message: Message): MessagePages {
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
  saved: Message,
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
  patch: Partial<Message>,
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

export function applyReceipt(
  data: MessagePages,
  ids: string[],
  status: "sent" | "delivered" | "read",
): MessagePages {
  const wanted = new Set(ids);
  return mapPages(data, (messages) =>
    messages.map((message) => {
      if (!wanted.has(message.id)) return message;
      if ((STATUS_RANK[status] ?? 0) <= (STATUS_RANK[message.status] ?? 0)) {
        return message;
      }
      return { ...message, status };
    }),
  );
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
export function mergeMessages(data: MessagePages, incoming: Message[]): MessagePages {
  if (incoming.length === 0) return data;
  let next = data;
  for (const message of incoming) next = insertMessage(next, message);
  return next;
}

export function flattenNewestFirst(data: MessagePages): Message[] {
  return data.pages.flatMap((page) => page.messages);
}

export function newestMessage(data: MessagePages): Message | null {
  return data.pages[0]?.messages[0] ?? null;
}
