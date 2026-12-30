/**
 * One bootstrap at launch, then the WebSocket. A delta sync runs after a
 * reconnect and on foreground if the socket had been down. No polling.
 */

import type { Contact, WhatsAppStatus } from "@ppipac/contracts";

import { api, getSessionGeneration, isNotFound } from "./api";
import { normalizeAccounts, normalizeChat, normalizeMessage } from "./beta";
import { mergeContactList } from "./contact-names";
import { pruneMediaCacheOnce } from "./media-cache-gc";
import {
  mergeMessages,
  normalizeChatRows,
  readMessagePages,
  upsertChatRow,
  withoutDeletedChats,
} from "./message-cache";
import { queryClient, queryKeys, invalidateChatMedia } from "./query";
import { noteServerMessagesForOutbox } from "./outbox-server-hook";
import { readSyncCursor, writeSyncCursor } from "./settings";
import { SYNC_MAX_PAGES, SYNC_MESSAGE_BUDGET } from "./sync-params";
import type { BetaChat, BetaMessage, BootstrapPayload, ChatRow, SyncPayload } from "./types";
import { readAccounts, setAccountsCache } from "./use-beta";
import {
  isStaleWhatsAppStatus,
  mergeAccountsByFreshness,
} from "./whatsapp-status";

function setWhatsapp(status: WhatsAppStatus | null | undefined): void {
  if (!status) return;
  const current = queryClient.getQueryData<WhatsAppStatus>(queryKeys.whatsapp) ?? null;
  if (isStaleWhatsAppStatus(current, status)) return;
  queryClient.setQueryData(queryKeys.whatsapp, status);
}

function setContacts(contacts: Contact[] | undefined): void {
  if (contacts) queryClient.setQueryData(queryKeys.contacts, contacts);
}

/** Delta `/sync` returns only changed contacts; merge them into the cache. */
function mergeContacts(contacts: Contact[] | undefined): void {
  if (!contacts || contacts.length === 0) return;
  const current = queryClient.getQueryData<Contact[]>(queryKeys.contacts);
  queryClient.setQueryData(
    queryKeys.contacts,
    mergeContactList(current, contacts),
  );
}

function setAccounts(accounts: unknown): void {
  if (accounts === null || accounts === undefined) return;
  const normalized = normalizeAccounts(accounts);
  const current = readAccounts();
  setAccountsCache(mergeAccountsByFreshness(current, normalized));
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
  const allIncoming: BetaMessage[] = [];
  for (const incoming of payload.messages ?? []) {
    const message = normalizeMessage(incoming);
    if (!message) continue;
    allIncoming.push(message);
    const bucket = byChat.get(message.chat_id) ?? [];
    bucket.push(message);
    byChat.set(message.chat_id, bucket);
  }
  if (allIncoming.length > 0) {
    noteServerMessagesForOutbox(allIncoming);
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

interface InFlight<T> {
  generation: number;
  promise: Promise<T>;
}

/**
 * A result may only touch the query cache while the session that started the
 * request is still current. Logout/account/server changes bump the generation
 * and orphan every older promise.
 */
function isCurrentSession(generation: number): boolean {
  return generation === getSessionGeneration();
}

let bootstrapInFlight: InFlight<BootstrapPayload | null> | null = null;

export function bootstrapAll(): Promise<BootstrapPayload | null> {
  const generation = getSessionGeneration();
  if (
    bootstrapInFlight &&
    bootstrapInFlight.generation === generation
  ) {
    return bootstrapInFlight.promise;
  }
  const run = {} as InFlight<BootstrapPayload | null>;
  const task = runBootstrap(generation).finally(() => {
    if (bootstrapInFlight === run) bootstrapInFlight = null;
  });
  run.generation = generation;
  run.promise = task;
  bootstrapInFlight = run;
  return task;
}

async function runBootstrap(generation: number): Promise<BootstrapPayload | null> {
  void pruneMediaCacheOnce().catch(() => undefined);
  try {
    const payload = await api.bootstrap();
    if (!isCurrentSession(generation)) return null;
    const chats = normalizeChatRows(payload.chats);
    // Only the derived chat rows are stored; the envelope used to be cached
    // under `bootstrap` as well, duplicating the whole inbox on disk.
    queryClient.setQueryData(queryKeys.chats, chats);
    const lastMessages = chats
      .map((row) => row.last_message)
      .filter((message): message is BetaMessage => Boolean(message));
    if (lastMessages.length > 0) {
      noteServerMessagesForOutbox(lastMessages);
    }
    setContacts(payload.contacts);
    setWhatsapp(payload.whatsapp);
    setAccounts(payload.accounts);
    void writeSyncCursor(payload.cursor);
    return { ...payload, chats };
  } catch (error) {
    if (!isNotFound(error)) throw error;
  }
  if (!isCurrentSession(generation)) return null;

  // Older servers: two cheap reads instead of the fast endpoint.
  const [chatsResponse, whatsapp] = await Promise.all([
    api.chats(),
    api.whatsappStatus().catch(() => null),
  ]);
  if (!isCurrentSession(generation)) return null;
  const chats = normalizeChatRows(chatsResponse.chats);
  queryClient.setQueryData(queryKeys.chats, chats);
  setWhatsapp(whatsapp);
  void writeSyncCursor(null);
  return null;
}

let syncInFlight: InFlight<boolean> | null = null;
let syncPending = false;

export function syncDelta(): Promise<boolean> {
  const generation = getSessionGeneration();
  if (syncInFlight && syncInFlight.generation === generation) {
    // A delta is already running for this session. Mark a follow-up so a
    // message/reconnect event that arrives mid-sync is not dropped.
    syncPending = true;
    return syncInFlight.promise;
  }
  const run = {} as InFlight<boolean>;
  const task = runSyncQueue(generation).finally(() => {
    if (syncInFlight === run) {
      syncInFlight = null;
      syncPending = false;
    }
  });
  run.generation = generation;
  run.promise = task;
  syncInFlight = run;
  return task;
}

async function runSyncQueue(generation: number): Promise<boolean> {
  let applied = false;
  do {
    syncPending = false;
    const result = await runSyncDelta(generation);
    applied = applied || result;
  } while (syncPending && isCurrentSession(generation));
  return applied;
}

async function runSyncDelta(generation: number): Promise<boolean> {
  const since = await readSyncCursor();
  if (!isCurrentSession(generation)) return false;
  if (!since) {
    await bootstrapAll();
    return false;
  }

  let cursor = since;
  let applied = false;
  let received = 0;
  for (let page = 0; page < SYNC_MAX_PAGES; page += 1) {
    if (!isCurrentSession(generation)) return false;
    let payload: SyncPayload;
    try {
      payload = await api.sync(cursor);
    } catch (error) {
      if (!isCurrentSession(generation)) return false;
      if (!isNotFound(error)) throw error;
      if (!isCurrentSession(generation)) return false;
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
    // A logout/account switch happened while the request was in flight: the
    // response belongs to the old session and must never reach the cache.
    if (!isCurrentSession(generation)) return false;

    // Drop tombstones first: a row that also appears in `chats` (server keeps
    // the sets disjoint, but an older server may not) is re-added below.
    dropDeletedChats(payload.deleted_chat_ids);
    mergeChats(normalizeChatRows(payload.chats));
    mergeDeltaMessages(payload);
    mergeContacts(payload.contacts);
    setWhatsapp(payload.whatsapp);
    setAccounts(payload.accounts);
    applied = true;
    received += payload.messages?.length ?? 0;
    if (
      (payload.messages?.length ?? 0) > 0 ||
      (payload.deleted_chat_ids?.length ?? 0) > 0
    ) {
      invalidateChatMedia();
    }

    if (payload.cursor) {
      cursor = payload.cursor;
      void writeSyncCursor(payload.cursor);
    }
    if (!payload.has_more || received >= SYNC_MESSAGE_BUDGET) break;
  }
  return applied;
}

/** Merge a single chat returned by /chats/:id or a WS event. */
export function updateChat(chat: BetaChat): void {
  const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  queryClient.setQueryData(queryKeys.chats, upsertChatRow(current, chat));
  queryClient.setQueryData(queryKeys.chat(chat.id), chat);
}
