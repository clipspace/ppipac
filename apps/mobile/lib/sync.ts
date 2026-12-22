/**
 * One bootstrap at launch, then the WebSocket. A delta sync runs after a
 * reconnect and on foreground if the socket had been down. No polling.
 */

import type { Contact, WhatsAppStatus } from "@ppipac/contracts";

import { api, isNotFound } from "./api";
import { normalizeAccounts, normalizeChat, normalizeMessage } from "./beta";
import {
  mergeMessages,
  normalizeChatRows,
  readMessagePages,
  upsertChatRow,
  withoutDeletedChats,
} from "./message-cache";
import { queryClient, queryKeys } from "./query";
import { readSyncCursor, writeSyncCursor } from "./settings";
import type { BetaChat, BetaMessage, BootstrapPayload, ChatRow, SyncPayload } from "./types";
import { setAccountsCache } from "./use-beta";

function setWhatsapp(status: WhatsAppStatus | null | undefined): void {
  if (status) queryClient.setQueryData(queryKeys.whatsapp, status);
}

function setContacts(contacts: Contact[] | undefined): void {
  if (contacts) queryClient.setQueryData(queryKeys.contacts, contacts);
}

function setAccounts(accounts: unknown): void {
  if (accounts === null || accounts === undefined) return;
  setAccountsCache(normalizeAccounts(accounts));
}

function mergeChats(incoming: ChatRow[]): void {
  const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  let next = current;
  for (const row of incoming) {
    next = upsertChatRow(next, row.chat, row.last_message ?? null);
  }
  queryClient.setQueryData(queryKeys.chats, next);
}

/** Drop chats the server tombstoned (merged LID aliases, deleted accounts). */
function dropDeletedChats(deletedIds: string[] | undefined): void {
  if (!deletedIds || deletedIds.length === 0) return;
  const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  queryClient.setQueryData(
    queryKeys.chats,
    withoutDeletedChats(current, deletedIds),
  );
  for (const id of deletedIds) {
    queryClient.removeQueries({ queryKey: queryKeys.messages(id) });
    queryClient.removeQueries({ queryKey: queryKeys.chat(id) });
  }
}

function mergeDeltaMessages(payload: SyncPayload): void {
  const byChat = new Map<string, BetaMessage[]>();
  for (const incoming of payload.messages ?? []) {
    const message = normalizeMessage(incoming);
    if (!message) continue;
    const bucket = byChat.get(message.chat_id) ?? [];
    bucket.push(message);
    byChat.set(message.chat_id, bucket);
  }
  for (const [chatId, messages] of byChat) {
    // Only patch chats the user has already opened. Delta sync must not
    // silently pull an entire history into the persisted cache.
    const data = readMessagePages(
      queryClient.getQueryData(queryKeys.messages(chatId)),
    );
    if (!data) continue;
    queryClient.setQueryData(queryKeys.messages(chatId), mergeMessages(data, messages));
  }
}

export async function bootstrapAll(): Promise<BootstrapPayload | null> {
  try {
    const payload = await api.bootstrap();
    const chats = normalizeChatRows(payload.chats);
    queryClient.setQueryData<BootstrapPayload>(queryKeys.bootstrap, {
      ...payload,
      chats,
    });
    queryClient.setQueryData(queryKeys.chats, chats);
    setContacts(payload.contacts);
    setWhatsapp(payload.whatsapp);
    setAccounts(payload.accounts);
    void writeSyncCursor(payload.cursor);
    return { ...payload, chats };
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }

  // Older servers: two cheap reads instead of the fast endpoint.
  const [chatsResponse, whatsapp] = await Promise.all([
    api.chats(),
    api.whatsappStatus().catch(() => null),
  ]);
  const chats = normalizeChatRows(chatsResponse.chats);
  queryClient.setQueryData(queryKeys.chats, chats);
  setWhatsapp(whatsapp);
  void writeSyncCursor(null);
  return null;
}

export async function syncDelta(): Promise<boolean> {
  const since = await readSyncCursor();
  if (!since) {
    await bootstrapAll();
    return false;
  }

  let cursor = since;
  let applied = false;
  for (let page = 0; page < 5; page += 1) {
    let payload: SyncPayload;
    try {
      payload = await api.sync(cursor);
    } catch (error) {
      if (!isNotFound(error)) throw error;
      // The server does not support /sync yet. Revalidate active views.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.chats }),
        queryClient.invalidateQueries({
          queryKey: ["messages"],
          refetchType: "active",
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.whatsapp }),
      ]);
      return false;
    }

    // Drop tombstones first: a row that also appears in `chats` (server keeps
    // the sets disjoint, but an older server may not) is re-added below.
    dropDeletedChats(payload.deleted_chat_ids);
    mergeChats(normalizeChatRows(payload.chats));
    mergeDeltaMessages(payload);
    setContacts(payload.contacts);
    setWhatsapp(payload.whatsapp);
    setAccounts(payload.accounts);
    applied = true;

    if (payload.cursor) {
      cursor = payload.cursor;
      void writeSyncCursor(payload.cursor);
    }
    if (!payload.has_more) break;
  }
  return applied;
}

/** Merge a single chat returned by /chats/:id or a WS event. */
export function updateChat(chat: BetaChat): void {
  const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  queryClient.setQueryData(queryKeys.chats, upsertChatRow(current, chat));
  queryClient.setQueryData(queryKeys.chat(chat.id), chat);
}
