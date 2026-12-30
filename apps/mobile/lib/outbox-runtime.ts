/**
 * Production wiring for the offline outbox: SQLite kv store + document-dir
 * media copies + `api` upload/send + React Query cache reconciliation.
 *
 * Kept separate from the pure store/runner modules so those stay testable in
 * Node. Triggers wired here:
 * - connectivity snapshot flips to online (`subscribeConnectivity`)
 * - `expo-network` reports a usable connection (`subscribeUpdateNetwork`)
 * - app returns to foreground (OutboxBridge calls `onOutboxForeground`)
 * - auth unlocks (OutboxBridge calls `setOutboxAuthState`)
 * - boot after query cache hydrate (OutboxBridge mounts after boot.ready)
 * - enqueue / manual banner retry (`enqueueOutboxMessage` / `retryOutboxNow`)
 * - runner backoff timer while queued entries wait (no idle polling)
 */

import { Platform } from "react-native";
import * as FileSystem from "expo-file-system/legacy";

import {
  applyOutboxFailedToPages,
  applyOutboxMediaUploadedToPages,
  applyOutboxSentToChatRows,
  applyOutboxSentToPages,
} from "./outbox-reconcile";
import {
  isOutboxUncertainPending,
  outboxCounts,
  outboxHoldsChat,
  outboxMediaBytes,
  type OutboxEntry,
  type OutboxMediaInput,
  type OutboxMessageBody,
  type OutboxEnqueueResult,
} from "./outbox";
import {
  autoRequeueCandidate,
  manualRetryCandidate,
  type OutboxFailedRequeue,
} from "./outbox-requeue";
import {
  prepareOutboxMediaInputs,
  uploadOutboxMedia,
} from "./outbox-upload";
import {
  createOutboxRunner,
  type OutboxResultEvent,
} from "./outbox-runner";
import {
  createOutboxStore,
  OutboxStoreError,
  type OutboxFs,
  type OutboxStore,
} from "./outbox-store";
import {
  api,
  describeError,
  getConnectivity,
  probeConnectivity,
  subscribeConnectivity,
} from "./api";
import { translateCurrent } from "./i18n/locales";
import { kv } from "./kv";
import { releaseSentDraft, stagedDrafts } from "./staged-draft-store";
import { forgetUploads, takeHandedUpload } from "./upload-handoff";
import { appendSentNotificationForMessage } from "./notification-thread";
import {
  isMessageTombstoned,
  messageClientId,
  patchMessageInPlace,
  readMessagePages,
  type MessagePages,
} from "./message-cache";
import { queryClient, queryKeys, invalidateChatMedia } from "./query";
import { setOutboxServerMessageHandler } from "./outbox-server-hook";
import { subscribeUpdateNetwork } from "./update-network-state";
import type { AuthStatus } from "./auth-route";
import type {
  BetaMessage,
  BetaMessageCreate,
  ChatRow,
} from "./types";

function createNativeFs(): OutboxFs {
  return {
    async ensureDir(path: string): Promise<void> {
      try {
        await FileSystem.makeDirectoryAsync(path, { intermediates: true });
      } catch {
        // Already exists; a real filesystem error surfaces on copy.
      }
    },
    async copy(from: string, to: string): Promise<void> {
      await FileSystem.copyAsync({ from, to });
    },
    async exists(uri: string): Promise<boolean> {
      if (uri.startsWith("blob:") || uri.startsWith("data:")) return true;
      const info = await FileSystem.getInfoAsync(uri);
      return Boolean(info.exists);
    },
    async remove(uri: string): Promise<void> {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    },
    async size(uri: string): Promise<number | null> {
      try {
        const info = await FileSystem.getInfoAsync(uri);
        if (info.exists && "size" in info && typeof info.size === "number") {
          return info.size;
        }
      } catch {
        // Fall through to unknown size.
      }
      return null;
    },
    async list(uri: string): Promise<readonly string[]> {
      return FileSystem.readDirectoryAsync(uri);
    },
  };
}

const outboxDir =
  Platform.OS !== "web" && FileSystem.documentDirectory
    ? `${FileSystem.documentDirectory}outbox/`
    : null;

export const outboxStore: OutboxStore = createOutboxStore({
  kv: {
    getItem: (key) => kv.getItem(key),
    setItem: (key, value) => kv.setItem(key, value),
    removeItem: (key) => kv.removeItem(key),
    getAllKeys: async () => kv.getAllKeys(),
  },
  fs: createNativeFs(),
  outboxDir,
});

/* ------------------------------------------------------------- auth state */

let unlocked = false;
let runnerUserId: string | null = null;
let authUserId: string | null = null;
let authQueue: Promise<void> = Promise.resolve();

const runner = createOutboxRunner({
  store: outboxStore,
  getUser: () => runnerUserId,
  isUnlocked: () => unlocked && runnerUserId !== null && authUserId === runnerUserId,
  uploadMedia: async (media, entry) => {
    // Reuse the composer's preparation + upload path: JPEG conversion/resize
    // for JPEG-only sources, view_once, voice_note, width/height/duration.
    // A transfer the composer already started is finished, not repeated.
    return (
      (await takeHandedUpload(entry.client_id)) ?? (await uploadOutboxMedia(media))
    );
  },
  sendMessage: (chatId, body) => api.sendMessage(chatId, body),
  onResult: (event) => handleResult(event),
  describeError,
});

/* ------------------------------------------------------------ cache sync */

function updateMessages(
  chatId: string,
  transform: (data: MessagePages) => MessagePages,
): void {
  const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
  if (!data) return;
  const next = transform(data);
  if (next !== data) {
    queryClient.setQueryData(queryKeys.messages(chatId), next);
  }
}

const resultListeners = new Set<(event: OutboxResultEvent) => void>();

/** Screen-level thread/jump state reconciliation for outbox outcomes. */
export function subscribeOutboxResult(
  listener: (event: OutboxResultEvent) => void,
): () => void {
  resultListeners.add(listener);
  return () => {
    resultListeners.delete(listener);
  };
}

function patchChatRowFailure(
  rows: ChatRow[],
  entry: OutboxEntry,
  metadata: Record<string, unknown>,
): ChatRow[] {
  let changed = false;
  const next = rows.map((row) => {
    if (row.chat.id !== entry.chat_id) return row;
    const last = row.last_message;
    if (
      !last ||
      (last.id !== entry.optimistic_id &&
        (last.client_id ?? "").trim() !== entry.client_id)
    ) {
      return row;
    }
    changed = true;
    return {
      ...row,
      last_message: { ...last, status: "failed" as const, raw_metadata: metadata },
    };
  });
  return changed ? next : rows;
}

function handleResult(event: OutboxResultEvent): void {
  if (event.kind === "sent") {
    const { entry, message } = event;
    void releaseSentDraft(entry.chat_id, entry.client_id).catch(() => undefined);
    appendSentNotificationForMessage(message, {
      chatId: entry.chat_id,
      clientId: entry.client_id,
    });
    updateMessages(entry.chat_id, (data) =>
      applyOutboxSentToPages(data, entry, message),
    );
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
    if (rows) {
      queryClient.setQueryData(
        queryKeys.chats,
        applyOutboxSentToChatRows(rows, entry, message),
      );
    }
    invalidateChatMedia(entry.chat_id);
  } else if (event.kind === "failed") {
    updateMessages(event.entry.chat_id, (data) =>
      applyOutboxFailedToPages(data, event.entry, {
        code: event.code,
        metadata: event.metadata,
      }),
    );
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
    if (rows) {
      queryClient.setQueryData(
        queryKeys.chats,
        patchChatRowFailure(rows, event.entry, event.metadata),
      );
    }
  } else if (event.kind === "media_uploaded") {
    const mediaId = event.media.uploaded_media_id;
    if (mediaId) {
      updateMessages(event.entry.chat_id, (data) =>
        applyOutboxMediaUploadedToPages(data, event.entry, mediaId),
      );
    }
  } else if (event.kind === "retrying" && event.serverMessage) {
    // A 201 returned the server's failed row (bridge down, transient): keep
    // the row reconciled in place while the outbox entry retries with backoff.
    const message = event.serverMessage;
    updateMessages(event.entry.chat_id, (data) =>
      applyOutboxSentToPages(data, event.entry, message),
    );
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
    if (rows) {
      queryClient.setQueryData(
        queryKeys.chats,
        applyOutboxSentToChatRows(rows, event.entry, message),
      );
    }
  }
  for (const listener of [...resultListeners]) {
    try {
      listener(event);
    } catch {
      // A screen listener must never break the runner.
    }
  }
}

/* ------------------------------------------------------------- snapshots */

export interface OutboxSnapshot {
  userId: string | null;
  entries: OutboxEntry[];
  loaded: boolean;
}

let snapshot: OutboxSnapshot = { userId: null, entries: [], loaded: false };
const snapshotListeners = new Set<() => void>();

function refreshSnapshot(): void {
  const user = runnerUserId;
  const entries = user ? outboxStore.getEntries(user) : [];
  const loaded = user ? outboxStore.isLoaded(user) : false;
  if (
    snapshot.userId === user &&
    snapshot.entries === entries &&
    snapshot.loaded === loaded
  ) {
    return;
  }
  snapshot = { userId: user, entries, loaded };
  for (const listener of [...snapshotListeners]) listener();
}

export function getOutboxSnapshot(): OutboxSnapshot {
  return snapshot;
}

export function subscribeOutboxSnapshot(listener: () => void): () => void {
  snapshotListeners.add(listener);
  return () => {
    snapshotListeners.delete(listener);
  };
}

/* ---------------------------------------------------------------- triggers */

let started = false;

/** Explicit trigger (connectivity, foreground, enqueue, server return): flush
 * now without waiting out a stale outage backoff. */
function kickOutbox(): void {
  if (!unlocked || !runnerUserId) return;
  void runner.kick({ ignoreBackoff: true }).catch(() => undefined);
}

function ensureStarted(): void {
  if (started) return;
  started = true;
  outboxStore.subscribe(() => {
    refreshSnapshot();
  });
  outboxStore.subscribeCount(() => {
    refreshSnapshot();
  });
  subscribeConnectivity(() => {
    if (getConnectivity().state === "online") {
      kickOutbox();
    }
  });
  try {
    subscribeUpdateNetwork((network) => {
      if (network === "offline" || network === "unknown") return;
      if (!unlocked || !runnerUserId) return;
      void probeConnectivity()
        .then(() => runner.kick({ ignoreBackoff: true }))
        .catch(() => undefined);
    });
  } catch {
    // Older APK without expo-network: backoff timer + connectivity still work.
  }
}

/** Drop what waits for chats that a restore has just replaced. */
export async function forgetOutbox(userId: string): Promise<void> {
  await outboxStore.clearUser(userId);
  // Loaded again right away: the queue goes on for the restored chats.
  await outboxStore.loadUser(userId);
  refreshSnapshot();
}

export function initOutboxRuntime(): void {
  ensureStarted();
}

async function ensureRunnerFor(userId: string): Promise<void> {
  if (runnerUserId === userId) return;
  runner.stop();
  runnerUserId = userId;
  refreshSnapshot();
  try {
    await runner.start(userId);
  } catch {
    // A transient storage read failure surfaced via getPersistError; do not
    // cache an empty queue or run orphan GC. Foreground/enqueue retries load.
    refreshSnapshot();
    return;
  }
  await outboxStore.cleanupOrphans().catch(() => undefined);
  refreshSnapshot();
}

async function applyAuthState(
  status: AuthStatus,
  nextUserId: string | null,
): Promise<void> {
  ensureStarted();
  if (status === "signed_out" || status === "needs_setup") {
    unlocked = false;
    runner.stop();
    runnerUserId = null;
    authUserId = null;
    cancelledClientIds.clear();
    forgetUploads();
    await stagedDrafts.clear();
    // Always clear persisted outbox state on sign-out, even when the ids are
    // already null (cold signed-out launch, account switch, restore failure).
    await outboxStore.clearAll();
    refreshSnapshot();
    return;
  }
  if (status === "locked") {
    unlocked = false;
    if (nextUserId) {
      if (authUserId && authUserId !== nextUserId) {
        await outboxStore.clearUser(authUserId);
      }
      authUserId = nextUserId;
      await ensureRunnerFor(nextUserId);
      await runner.pause().catch(() => undefined);
    } else if (runnerUserId) {
      await runner.pause();
    }
    refreshSnapshot();
    return;
  }
  if (status === "unlocked" && nextUserId) {
    if (authUserId && authUserId !== nextUserId) {
      await outboxStore.clearUser(authUserId);
    }
    authUserId = nextUserId;
    await ensureRunnerFor(nextUserId);
    unlocked = true;
    refreshSnapshot();
    await runner.resume().catch(() => undefined);
    void sweepCachedMessagesForOutbox().catch(() => undefined);
    return;
  }
  // booting / restore_failed: hold the queue paused until unlocked.
  unlocked = false;
  refreshSnapshot();
}

/** Called by OutboxBridge whenever auth status or signed-in user changes. */
export function setOutboxAuthState(
  status: AuthStatus,
  userId: string | null,
): Promise<void> {
  authQueue = authQueue
    .then(
      () => applyAuthState(status, userId),
      () => applyAuthState(status, userId),
    )
    .catch(() => undefined);
  return authQueue;
}

/** Called on AppState `active`: retry immediately (ignoring backoff). */
export function onOutboxForeground(): void {
  if (!unlocked || !runnerUserId) return;
  const user = runnerUserId;
  const trigger = () =>
    runner.isPaused()
      ? runner.resume().catch(() => undefined)
      : runner.kick({ ignoreBackoff: true }).catch(() => undefined);
  if (outboxStore.getPersistError(user)) {
    void outboxStore
      .retryPersist(user)
      .then(async (ok) => {
        if (!ok) return;
        await outboxStore.cleanupOrphans().catch(() => undefined);
        await trigger();
      })
      .catch(() => undefined);
    return;
  }
  void sweepCachedMessagesForOutbox().catch(() => undefined);
  void trigger();
}

/** Manual banner action: probe the server, then flush queued entries. */
export async function retryOutboxNow(): Promise<void> {
  await probeConnectivity().catch(() => false);
  if (!unlocked || !runnerUserId) return;
  if (runner.isPaused()) {
    await runner.resume().catch(() => undefined);
    return;
  }
  // "Send now" covers stalled queued entries and explicitly retries failed
  // ones (the worker skips failed rows on its own so they never loop).
  const failed = outboxStore
    .getEntries(runnerUserId)
    .filter((entry) => entry.status === "failed");
  for (const entry of failed) {
    await runner.retryEntry(entry.id).catch(() => false);
  }
  await runner.kick({ ignoreBackoff: true }).catch(() => undefined);
}

/* ------------------------------------------------------------- enqueue API */

export interface EnqueueOutboxMessageInput {
  userId: string;
  chatId: string;
  body: BetaMessageCreate | OutboxMessageBody;
  media?: readonly OutboxMediaInput[];
  /** Local optimistic row id (for cache reconciliation). */
  optimisticId?: string;
  /** Existing chat rows for the duplicate-media/content check. */
  messages?: readonly BetaMessage[];
  /** Chat upload target requires JPEG bytes (Instagram user session). */
  convertImagesToJpeg?: boolean;
}

function formatQuotaError(reason: "entries" | "bytes"): OutboxStoreError {
  return new OutboxStoreError(
    reason === "entries" ? "quota_entries" : "quota_bytes",
    translateCurrent("offline.outboxQuota"),
  );
}

/**
 * Persist one outgoing message (and copies of its media) before the composer
 * clears its draft, then wake the runner.
 */
export async function enqueueOutboxMessage(
  input: EnqueueOutboxMessageInput,
): Promise<OutboxEnqueueResult> {
  ensureStarted();
  const user = input.userId || runnerUserId || authUserId;
  if (!user) {
    throw new Error(translateCurrent("offline.outboxQuota"));
  }
  const { media_ids: mediaIds, ...restBody } = input.body;
  const mediaInputs: OutboxMediaInput[] = [];
  if (input.media && input.media.length > 0) {
    mediaInputs.push(...input.media);
  } else if (mediaIds && mediaIds.length > 0) {
    // Already-uploaded server media (e.g. "attach existing photo" offline).
    for (const id of mediaIds) {
      if (!id) continue;
      mediaInputs.push({
        uploaded_media_id: id,
        kind: "image",
        file_name: "",
        mime: "",
      });
    }
  }
  // Prepare each local asset once before persisting it: JPEG conversion/resize
  // for JPEG-only targets lands in the persisted outbox copy, so retries never
  // re-encode or upload raw PNG/HEIC bytes.
  const preparedMediaInputs = await prepareOutboxMediaInputs(
    mediaInputs,
    input.convertImagesToJpeg === true,
  );
  const clientKey = (input.body.client_id ?? "").trim();
  const result = await outboxStore.enqueueEntry(
    user,
    {
      chat_id: input.chatId,
      client_id: input.body.client_id,
      body: restBody,
      ...(input.optimisticId ? { optimistic_id: input.optimisticId } : {}),
    },
    preparedMediaInputs,
    { messages: input.messages },
  );
  if (result.reason) {
    throw formatQuotaError(result.reason);
  }
  // The bubble may have been deleted while its media copy was still running.
  if (clientKey && isCancelledClientId(clientKey)) {
    cancelledClientIds.delete(clientKey);
    if (result.entry && !result.duplicate) {
      await outboxStore.removeEntry(user, result.entry.id, { deleteMedia: true });
      refreshSnapshot();
      return {
        ...result,
        entries: outboxStore.getEntries(user),
        entry: null,
        duplicate: "client_id",
      };
    }
  }
  refreshSnapshot();
  if (
    result.entry &&
    !result.duplicate &&
    outboxStore.getEntry(user, result.entry.id) !== null &&
    unlocked &&
    runnerUserId === user
  ) {
    // New messages flush immediately, even past a stale outage backoff on a
    // blocked chat head.
    void runner.kick({ ignoreBackoff: true }).catch(() => undefined);
  }
  return result;
}

function patchCachedFailedRowToPending(
  message: BetaMessage,
  clientId: string,
): void {
  updateMessages(message.chat_id, (data) =>
    patchMessageInPlace(
      data,
      { id: message.id, client_id: clientId },
      { status: "pending", raw_metadata: null },
      ["failed"],
    ),
  );
}

function outboxUser(): string | null {
  return runnerUserId ?? authUserId;
}

async function enqueueFailedCandidate(
  message: BetaMessage,
  candidate: OutboxFailedRequeue,
  allowExistingRetry: boolean,
): Promise<boolean> {
  const user = outboxUser();
  if (!user) return false;
  const clientId = (candidate.body.client_id ?? "").trim();
  if (!clientId) return false;
  const existing = getOutboxEntryByClientId(clientId);
  if (existing) {
    if (
      allowExistingRetry &&
      (existing.status === "failed" || existing.status === "paused_locked")
    ) {
      return retryOutboxMessage(clientId);
    }
    if (existing.status !== "failed" && existing.status !== "sent") {
      patchCachedFailedRowToPending(message, clientId);
    }
    return false;
  }
  try {
    const result = await enqueueOutboxMessage({
      userId: user,
      chatId: candidate.chatId,
      body: candidate.body,
      optimisticId: candidate.optimisticId,
    });
    if (
      result.entry &&
      result.entry.status !== "failed" &&
      result.entry.status !== "sent"
    ) {
      patchCachedFailedRowToPending(message, clientId);
    }
    return Boolean(result.entry && !result.duplicate);
  } catch {
    // Storage failure leaves the failed bubble in place; a later refresh/sync
    // or manual retry will try again.
  }
  return false;
}

/**
 * Wire/sync/realtime/cache refresh: a server failed row whose error is
 * retryable (including the server's `unconfirmed` expiry) goes back into the
 * outbox under the same `client_id`. The server then reconciles/reclaims the
 * existing row instead of creating a duplicate.
 */
export async function autoRequeueFailedMessage(
  message: BetaMessage,
): Promise<boolean> {
  if (!outboxUser()) return false;
  if (isMessageTombstoned(message)) return false;
  const candidate = autoRequeueCandidate(message);
  if (!candidate) return false;
  return enqueueFailedCandidate(message, candidate, false);
}

/** Manual Try again on a saved failed server row: enqueue, never raw POST. */
export async function retryFailedMessageInOutbox(
  message: BetaMessage,
): Promise<boolean> {
  if (!outboxUser()) return false;
  const candidate = manualRetryCandidate(message);
  if (!candidate) return false;
  return enqueueFailedCandidate(message, candidate, true);
}

/**
 * A canonical server row (WS echo, sync, cache refresh) reached sent/delivered/
 * read with the outbox entry still waiting: drop the entry and reconcile the
 * cache exactly like a successful HTTP result, without a second wire request.
 */
export async function reconcileOutboxMessage(
  message: BetaMessage,
): Promise<boolean> {
  const clientId = messageClientId(message);
  if (!clientId) return false;
  const terminal =
    message.status === "sent" ||
    message.status === "delivered" ||
    message.status === "read";
  const acceptedPending =
    message.status === "pending" && !isOutboxUncertainPending(message);
  if (!terminal && !acceptedPending) {
    return false;
  }
  const user = outboxUser();
  if (!user) return false;
  const entry = getOutboxEntryByClientId(clientId);
  if (!entry) return false;
  try {
    await outboxStore.removeEntry(user, entry.id, { deleteMedia: true });
  } catch {
    return false;
  }
  refreshSnapshot();
  handleResult({
    kind: "sent",
    entry,
    message: acceptedPending ? { ...message, status: "sent" } : message,
  });
  return true;
}

/** One server row from wire/sync/cache: reconcile sent or auto-requeue failed. */
export async function processOutboxServerMessage(
  message: BetaMessage,
): Promise<void> {
  if (message.status === "failed") {
    await autoRequeueFailedMessage(message);
    kickOutbox();
    return;
  }
  await reconcileOutboxMessage(message);
  // Server contact across WS/sync is a reconnect signal too: drop any stale
  // backoff wait on the rest of the queue.
  kickOutbox();
}

export async function processOutboxServerMessages(
  messages: readonly BetaMessage[],
): Promise<void> {
  for (const message of messages) {
    await processOutboxServerMessage(message);
  }
}

// Wire, sync and cache-refresh paths report canonical server rows through this
// dependency-free hook so they never import Expo/React Native modules.
setOutboxServerMessageHandler((messages) =>
  processOutboxServerMessages(messages),
);

/**
 * Scan the hydrated/refreshed message cache for retryable failed outgoing rows
 * (and canonical sent rows) so rows that failed while the app was closed are
 * queued automatically on boot/unlock/foreground.
 */
export async function sweepCachedMessagesForOutbox(): Promise<void> {
  const cache = (
    queryClient as unknown as {
      getQueryCache?: () => {
        findAll: (filters: { queryKey: readonly unknown[] }) => ReadonlyArray<{
          state?: { data?: unknown };
        }>;
      };
    }
  ).getQueryCache?.();
  if (!cache) return;
  for (const query of cache.findAll({ queryKey: ["messages"] })) {
    const data = readMessagePages(query.state?.data);
    if (!data) continue;
    const messages = data.pages.flatMap((page) => page.messages);
    await processOutboxServerMessages(messages);
  }
}

/** Current user's outbox entry for an optimistic/server message client id. */
export function getOutboxEntryByClientId(
  clientId: string | null | undefined,
): OutboxEntry | null {
  const user = runnerUserId ?? authUserId;
  if (!user || !clientId) return null;
  const trimmed = clientId.trim();
  if (!trimmed) return null;
  return (
    outboxStore
      .getEntries(user)
      .find((entry) => entry.client_id.trim() === trimmed) ?? null
  );
}

/** Whether a new message of this chat has to queue behind waiting ones. */
export function outboxBlocksDirectSend(chatId: string): boolean {
  const user = runnerUserId ?? authUserId;
  return Boolean(user) && outboxHoldsChat(outboxStore.getEntries(user!), chatId);
}

/** Client ids of everything this account still has in the outbox. */
export async function outboxClientIds(userId: string): Promise<Set<string>> {
  const entries = await outboxStore.loadUser(userId).catch(() => []);
  return new Set(entries.map((entry) => entry.client_id));
}

/** Whether an outbox entry currently exists (used before enqueueing manually). */
export function hasOutboxEntryForClientId(clientId: string | null | undefined): boolean {
  return getOutboxEntryByClientId(clientId) !== null;
}

/**
 * Cancelled client ids whose enqueue was still copying media when the user
 * deleted the optimistic bubble. Cleared once the enqueue settles (or expires).
 */
const cancelledClientIds = new Map<string, number>();
const CANCELLED_TTL_MS = 5 * 60_000;

function pruneCancelled(now: number): void {
  for (const [key, at] of cancelledClientIds) {
    if (now - at > CANCELLED_TTL_MS) cancelledClientIds.delete(key);
  }
}

function isCancelledClientId(clientId: string | null | undefined): boolean {
  if (!clientId) return false;
  pruneCancelled(Date.now());
  return cancelledClientIds.has(clientId.trim());
}

/** Manual Try again on a failed outbox bubble: same client id, no copy loss. */
export async function retryOutboxMessage(
  clientId: string | null | undefined,
): Promise<boolean> {
  const user = runnerUserId ?? authUserId;
  const entry = getOutboxEntryByClientId(clientId);
  if (!user || !entry) return false;
  updateMessages(entry.chat_id, (data) =>
    patchMessageInPlace(
      data,
      { id: entry.optimistic_id ?? "", client_id: entry.client_id },
      { status: "pending", raw_metadata: null },
      ["failed", "pending"],
    ),
  );
  refreshSnapshot();
  const ok = await runner.retryEntry(entry.id);
  refreshSnapshot();
  return ok;
}

/** Cancel a queued/sending/failed optimistic bubble: remove entry + media. */
export async function cancelOutboxMessage(
  clientId: string | null | undefined,
): Promise<boolean> {
  const trimmed = typeof clientId === "string" ? clientId.trim() : "";
  if (trimmed && !getOutboxEntryByClientId(trimmed)) {
    // Enqueue may still be copying media asynchronously; remember the cancel
    // so the late entry is removed before it ever reaches the wire.
    pruneCancelled(Date.now());
    cancelledClientIds.set(trimmed, Date.now());
  }
  const user = runnerUserId ?? authUserId;
  const entry = getOutboxEntryByClientId(clientId);
  if (!user || !entry) return false;
  await outboxStore.removeEntry(user, entry.id, { deleteMedia: true });
  refreshSnapshot();
  // Messages behind it may only have been waiting for this one's retry.
  if (unlocked && runnerUserId === user) {
    void runner.kick({ ignoreBackoff: true }).catch(() => undefined);
  }
  return true;
}

/** Debug/read helper for tests and badge rendering. */
export function currentOutboxCounts() {
  const user = runnerUserId ?? authUserId;
  return outboxCounts(user ? outboxStore.getEntries(user) : []);
}

export { outboxMediaBytes };
