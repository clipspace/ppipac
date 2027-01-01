import type { MediaKind, MediaRef, Message } from "@ppipac/contracts";

import { isDispatchUncertain, type BetaMessage, type BetaMessageCreate } from "@/lib/beta";
import {
  isLinkedCaptionMessage,
  isLinkedMediaMessage,
  isReservedClientId,
} from "@/lib/media-group";
import { isOptimisticId, sortMessages } from "@/lib/message-store";
import { sanitizeWaveformPeaks } from "@/lib/recorder";
import { buildRetryBody } from "@/lib/send-resilience";
import {
  normalizePrivateReplySnapshot,
  parsePrivateReplySnapshot,
  privateReplyPreviewFromSnapshot,
  type PrivateReplySnapshot,
} from "@/lib/private-reply";

/**
 * Persistent offline outbox helpers for the web client.
 *
 * Everything here is pure (apart from `Date.now()` defaults) so the queue
 * ordering, retry classification, backoff and optimistic-row reconstruction can
 * be tested in Node without a DOM. The browser storage lives in
 * `lib/outbox-store.ts`.
 */

export type OutboxStatus = "queued" | "sending" | "failed";

export type OutboxFailureKind =
  | "network"
  | "transient"
  | "unknown"
  | "auth"
  | "locked"
  | "permanent";

export interface OutboxPendingFile {
  name: string;
  mime_type: string;
  kind: MediaKind;
  view_once: boolean;
  size_bytes: number;
  /** Recorded voice note: keep the flag and metadata through the upload. */
  voice_note?: boolean;
  duration_ms?: number;
  waveform?: number[];
}

export interface OutboxEntry {
  /** Idempotency key generated once when the user first sends. */
  client_id: string;
  /** Local optimistic row id (`local:...`) so the send reconciles in place. */
  temporary_id: string;
  chat_id: string;
  /** Full send payload, including reply/mentions/view-once/thread/poll. */
  body: BetaMessageCreate;
  sender_id: string;
  kind: BetaMessage["kind"] | "poll";
  text: string | null;
  media: MediaRef | null;
  reply_to: string | null;
  /** Source group message id for a native private reply send. */
  private_reply_message_id: string | null;
  /** Source snapshot kept for optimistic quote rendering and 409 fallback. */
  private_reply: PrivateReplySnapshot | null;
  view_once: boolean;
  thread_id: string | null;
  mentions: string[];
  mention_all: boolean;
  source: BetaMessage["source"] | null;
  account_id: string | null;
  created_at: string;
  updated_at: string;
  attempts: number;
  status: OutboxStatus;
  next_attempt_at: string | null;
  last_error: string | null;
  /** Paused until vault unlock / fresh session; not picked by the worker. */
  paused: boolean;
  /** Metadata for a file not uploaded yet; the blob lives in IndexedDB. */
  pending_file: OutboxPendingFile | null;
}

export interface NewOutboxEntry {
  client_id: string;
  temporary_id: string;
  chat_id: string;
  body: BetaMessageCreate;
  sender_id: string;
  kind: OutboxEntry["kind"];
  text?: string | null;
  media?: MediaRef | null;
  reply_to?: string | null;
  private_reply_message_id?: string | null;
  private_reply?: PrivateReplySnapshot | null;
  view_once?: boolean;
  thread_id?: string | null;
  mentions?: string[];
  mention_all?: boolean;
  source?: BetaMessage["source"] | null;
  account_id?: string | null;
  pending_file?: OutboxPendingFile | null;
  created_at?: string;
  status?: OutboxStatus;
  attempts?: number;
  next_attempt_at?: string | null;
  last_error?: string | null;
  paused?: boolean;
  now?: number;
}

export const OUTBOX_BASE_BACKOFF_MS = 1_000;
export const OUTBOX_MAX_BACKOFF_MS = 60_000;
/** Unknown failures retry a few times with backoff, then become permanent. */
export const OUTBOX_MAX_UNKNOWN_ATTEMPTS = 3;
/** A queued row older than this is stuck enough to surface in the UI. */
export const OUTBOX_STALLED_MS = 12_000;

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function matches(entry: OutboxEntry, id: string): boolean {
  return entry.client_id === id || entry.temporary_id === id;
}

export function createOutboxEntry(input: NewOutboxEntry): OutboxEntry {
  const now = input.now ?? Date.now();
  const timestamp = iso(now);
  const clientId = input.client_id.trim();
  const privateReplyMessageId =
    (input.private_reply_message_id ?? "").trim() ||
    (input.body.private_reply_message_id ?? "").trim() ||
    null;
  const privateReply =
    normalizePrivateReplySnapshot(input.private_reply ?? null) ?? null;
  return {
    client_id: clientId,
    temporary_id: input.temporary_id,
    chat_id: input.chat_id,
    body: {
      ...input.body,
      client_id: clientId,
      ...(privateReplyMessageId
        ? { private_reply_message_id: privateReplyMessageId }
        : {}),
    },
    sender_id: input.sender_id,
    kind: input.kind,
    text: input.text ?? null,
    media: input.media ?? null,
    reply_to: input.reply_to ?? null,
    private_reply_message_id: privateReplyMessageId,
    private_reply: privateReply,
    view_once: input.view_once === true,
    thread_id: input.thread_id ?? null,
    mentions: input.mentions ? [...input.mentions] : [],
    mention_all: input.mention_all === true,
    source: input.source ?? null,
    account_id: input.account_id ?? null,
    created_at: input.created_at ?? timestamp,
    updated_at: timestamp,
    attempts: input.attempts ?? 0,
    status: input.status ?? "queued",
    next_attempt_at: input.next_attempt_at ?? null,
    last_error: input.last_error ?? null,
    paused: input.paused === true,
    pending_file: input.pending_file ?? null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isMediaRef(value: unknown): value is MediaRef {
  return (
    isRecord(value) &&
    typeof value.id === "string" &&
    typeof value.kind === "string" &&
    typeof value.mime_type === "string"
  );
}

function isPendingFile(value: unknown): value is OutboxPendingFile {
  return (
    isRecord(value) &&
    typeof value.name === "string" &&
    typeof value.mime_type === "string" &&
    typeof value.kind === "string"
  );
}

function isValidStatus(value: unknown): value is OutboxStatus {
  return value === "queued" || value === "sending" || value === "failed";
}

function parseEntry(value: unknown): OutboxEntry | null {
  if (!isRecord(value)) return null;
  const body = value.body;
  if (!isRecord(body)) return null;
  if (
    typeof value.client_id !== "string" ||
    value.client_id.trim() === "" ||
    typeof value.temporary_id !== "string" ||
    value.temporary_id.trim() === "" ||
    typeof value.chat_id !== "string" ||
    value.chat_id.trim() === "" ||
    typeof value.sender_id !== "string" ||
    typeof value.kind !== "string"
  ) {
    return null;
  }
  const status = isValidStatus(value.status) ? value.status : "queued";
  const created = typeof value.created_at === "string" ? value.created_at : iso(Date.now());
  const updated = typeof value.updated_at === "string" ? value.updated_at : created;
  const clientId = value.client_id.trim();
  const rawMentions = Array.isArray(value.mentions)
    ? value.mentions.filter((item): item is string => typeof item === "string")
    : [];
  const media = isMediaRef(value.media) ? value.media : null;
  const pendingDuration = isPendingFile(value.pending_file)
    ? value.pending_file.duration_ms
    : undefined;
  const pendingWaveform = isPendingFile(value.pending_file)
    ? sanitizeWaveformPeaks(
        value.pending_file.waveform as number[] | null | undefined,
      )
    : [];
  const pendingFile = isPendingFile(value.pending_file)
    ? {
        name: value.pending_file.name,
        mime_type: value.pending_file.mime_type,
        kind: value.pending_file.kind as MediaKind,
        view_once: value.pending_file.view_once === true,
        size_bytes:
          typeof value.pending_file.size_bytes === "number"
            ? value.pending_file.size_bytes
            : 0,
        ...(value.pending_file.voice_note === true ? { voice_note: true } : {}),
        ...(typeof pendingDuration === "number" &&
        Number.isFinite(pendingDuration) &&
        pendingDuration >= 0
          ? { duration_ms: Math.round(pendingDuration) }
          : {}),
        ...(pendingWaveform.length > 0 ? { waveform: pendingWaveform } : {}),
      }
    : null;
  const rawBody = body as unknown as BetaMessageCreate;
  const rawPrivateReplyId =
    typeof value.private_reply_message_id === "string"
      ? value.private_reply_message_id.trim()
      : typeof rawBody.private_reply_message_id === "string"
        ? rawBody.private_reply_message_id.trim()
        : "";
  const privateReplyMessageId = rawPrivateReplyId !== "" ? rawPrivateReplyId : null;
  const privateReply =
    normalizePrivateReplySnapshot(value.private_reply) ?? null;
  return {
    client_id: clientId,
    temporary_id: value.temporary_id,
    chat_id: value.chat_id,
    body: {
      ...rawBody,
      client_id: clientId,
      ...(privateReplyMessageId
        ? { private_reply_message_id: privateReplyMessageId }
        : {}),
    },
    sender_id: value.sender_id,
    kind: value.kind as OutboxEntry["kind"],
    text: typeof value.text === "string" ? value.text : null,
    media,
    reply_to: typeof value.reply_to === "string" ? value.reply_to : null,
    private_reply_message_id: privateReplyMessageId,
    private_reply: privateReply,
    view_once: value.view_once === true,
    thread_id: typeof value.thread_id === "string" ? value.thread_id : null,
    mentions: rawMentions,
    mention_all: value.mention_all === true,
    source:
      typeof value.source === "string"
        ? (value.source as BetaMessage["source"])
        : null,
    account_id: typeof value.account_id === "string" ? value.account_id : null,
    created_at: created,
    updated_at: updated,
    attempts:
      typeof value.attempts === "number" && Number.isFinite(value.attempts)
        ? Math.max(0, Math.floor(value.attempts))
        : 0,
    status,
    next_attempt_at:
      typeof value.next_attempt_at === "string" ? value.next_attempt_at : null,
    last_error: typeof value.last_error === "string" ? value.last_error : null,
    paused: value.paused === true,
    pending_file: pendingFile,
  };
}

export function serializeOutboxEntries(entries: readonly OutboxEntry[]): string {
  return JSON.stringify(entries);
}

export function parseOutboxEntries(raw: string | null | undefined): OutboxEntry[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const seen = new Set<string>();
  const entries: OutboxEntry[] = [];
  for (const item of parsed) {
    const entry = parseEntry(item);
    if (!entry || seen.has(entry.client_id)) continue;
    seen.add(entry.client_id);
    entries.push(entry);
  }
  return entries;
}

/** A crash/reload during a send leaves `sending`; make it queued again. */
export function recoverOutboxEntries(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  const seen = new Set<string>();
  const recovered: OutboxEntry[] = [];
  for (const entry of entries) {
    if (seen.has(entry.client_id)) continue;
    seen.add(entry.client_id);
    if (entry.status === "sending") {
      recovered.push({
        ...entry,
        status: "queued",
        next_attempt_at: null,
        paused: false,
        updated_at: timestamp,
      });
    } else if (entry.paused) {
      recovered.push({
        ...entry,
        next_attempt_at: null,
        paused: false,
        updated_at: timestamp,
      });
    } else {
      recovered.push(entry);
    }
  }
  return recovered;
}

export function upsertOutboxEntry(
  entries: readonly OutboxEntry[],
  entry: OutboxEntry,
): OutboxEntry[] {
  const index = entries.findIndex((item) => item.client_id === entry.client_id);
  if (index === -1) return [...entries, entry];
  const next = [...entries];
  const previous = entries[index];
  next[index] = { ...entry, created_at: previous?.created_at ?? entry.created_at };
  return next;
}

export function findOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry | null {
  return entries.find((entry) => matches(entry, id)) ?? null;
}

export function removeOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
): OutboxEntry[] {
  return entries.filter((entry) => !matches(entry, id));
}

/**
 * Combine this tab's queue with the stored one. An entry known to only one side
 * is kept unless it is in `removed`; of two versions the newer wins, and the
 * stored one when they are equally old, so all tabs settle on the same list.
 * `changed` names entries this tab has just written, which always win.
 */
export function mergeOutboxEntries(
  mine: readonly OutboxEntry[],
  stored: readonly OutboxEntry[],
  removed: { has: (clientId: string) => boolean },
  changed: ReadonlySet<string> = new Set(),
): OutboxEntry[] {
  const merged = new Map(stored.map((entry) => [entry.client_id, entry]));
  for (const entry of mine) {
    const other = merged.get(entry.client_id);
    if (
      !other ||
      changed.has(entry.client_id) ||
      entry.updated_at > other.updated_at
    ) {
      merged.set(entry.client_id, entry);
    }
  }
  return [...merged.values()]
    .filter((entry) => !removed.has(entry.client_id))
    .sort((a, b) =>
      a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0,
    );
}

/**
 * The stored queue as a workspace that just opened should see it. Whatever is
 * being sent stays that way unless this tab is the sender: then the workspace
 * that was doing it has just been replaced.
 */
export function openOutboxEntries(
  stored: readonly OutboxEntry[],
  thisTabSends: boolean,
  nowMs = Date.now(),
): OutboxEntry[] {
  if (thisTabSends) return recoverOutboxEntries(stored, nowMs);
  return stored.flatMap((entry) =>
    entry.status === "sending" ? [entry] : recoverOutboxEntries([entry], nowMs),
  );
}

/** Queue again what a tab that is gone was sending. Paused entries stay paused. */
export function recoverSendingEntries(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): OutboxEntry[] {
  return entries.flatMap((entry) =>
    entry.status === "sending" ? recoverOutboxEntries([entry], nowMs) : [entry],
  );
}

/**
 * Another tab sent or discarded these entries: their local rows have no future.
 * Rows that came from the server stay.
 */
export function dropRemovedRows(
  messages: Message[],
  removed: readonly OutboxEntry[],
): Message[] {
  const ids = new Set(removed.map((entry) => entry.client_id));
  const next = messages.filter(
    (message) =>
      !(isOptimisticId(message.id) && message.client_id && ids.has(message.client_id)),
  );
  return next.length === messages.length ? messages : next;
}

/** Show on already visible rows what another tab did with their entries. */
export function reflectOutboxEntry(messages: Message[], entry: OutboxEntry): Message[] {
  const index = messages.findIndex(
    (message) =>
      message.status !== "sent" &&
      (message.id === entry.temporary_id || message.client_id === entry.client_id),
  );
  const row = messages[index];
  if (!row) return messages;
  const {
    status,
    raw_metadata,
    media,
    text,
    reply_to,
    reply,
  } = optimisticMessageFromEntry(entry, entry.sender_id);
  const next = [...messages];
  const nextRow: BetaMessage = {
    ...(row as BetaMessage),
    status,
    text,
    reply_to,
    reply: reply ?? null,
    private_reply_message_id: entry.private_reply_message_id ?? null,
    raw_metadata: entry.status === "sending" ? null : raw_metadata,
    media: media ?? row.media,
  };
  next[index] = nextRow;
  return next;
}

/** Rewrite a private-reply outbox entry into a normal prefixed fallback send.
 * Keeps the same client_id (idempotency) and attachment fields. */
export function fallbackOutboxPrivateReply(
  entries: readonly OutboxEntry[],
  id: string,
  text: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) => {
    if (!matches(entry, id)) return entry;
    if (
      !entry.private_reply_message_id &&
      !entry.body.private_reply_message_id
    ) {
      return entry;
    }
    const {
      private_reply_message_id: _removedPrivateReplyId,
      reply_to: bodyReplyTo,
      ...restBody
    } = entry.body;
    const keepReplyTo =
      bodyReplyTo && bodyReplyTo !== entry.private_reply_message_id
        ? bodyReplyTo
        : undefined;
    const nextText = text.trim() !== "" ? text : entry.text;
    const nextBody: BetaMessageCreate = {
      ...restBody,
      ...(nextText ? { text: nextText } : {}),
      ...(keepReplyTo ? { reply_to: keepReplyTo } : {}),
    };
    return {
      ...entry,
      body: nextBody,
      text: nextText,
      reply_to: keepReplyTo ?? null,
      private_reply_message_id: null,
      private_reply: null,
      status: "queued",
      attempts: 0,
      next_attempt_at: null,
      last_error: null,
      paused: false,
      updated_at: timestamp,
    };
  });
}

function carriesAttachment(entry: OutboxEntry): boolean {
  return entry.pending_file !== null || (entry.body.media_ids?.length ?? 0) > 0;
}

/**
 * Strict FIFO per chat: the first row is the chat's head and no later row in
 * the same chat may overtake it (including failed, paused, sending or backing
 * off heads). Different chats are independent, so a ready head of another
 * chat can proceed while one chat waits.
 *
 * The one exception is an attachment refused for good (too large, wrong type):
 * holding up everything written after it would leave the chat stuck until the
 * file is discarded.
 */
function outboxChatHeads(entries: readonly OutboxEntry[]): OutboxEntry[] {
  const blockedChats = new Set<string>();
  const heads: OutboxEntry[] = [];
  for (const entry of entries) {
    if (blockedChats.has(entry.chat_id)) continue;
    if (entry.status === "failed" && carriesAttachment(entry)) continue;
    blockedChats.add(entry.chat_id);
    heads.push(entry);
  }
  return heads;
}

/** FIFO per chat: the first chat head whose backoff has elapsed. */
export function nextOutboxEntry(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): OutboxEntry | null {
  for (const head of outboxChatHeads(entries)) {
    if (head.status !== "queued" || head.paused) continue;
    if (head.next_attempt_at === null) return head;
    const at = Date.parse(head.next_attempt_at);
    if (!Number.isFinite(at) || at <= nowMs) return head;
  }
  return null;
}

export function nextOutboxRetryAt(entries: readonly OutboxEntry[]): number | null {
  let earliest: number | null = null;
  for (const head of outboxChatHeads(entries)) {
    if (head.status !== "queued" || head.paused || head.next_attempt_at === null) {
      continue;
    }
    const at = Date.parse(head.next_attempt_at);
    if (!Number.isFinite(at)) continue;
    if (earliest === null || at < earliest) earliest = at;
  }
  return earliest;
}

/** Clear paused markers when the user asks to send now or auth is restored. */
export function resumePausedOutboxEntries(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    entry.status === "queued" && entry.paused
      ? {
          ...entry,
          paused: false,
          next_attempt_at: null,
          updated_at: timestamp,
        }
      : entry,
  );
}

/** Clear queued retry delays so a reconnect/unlock/foreground flushes now. */
export function clearOutboxBackoff(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  let changed = false;
  const next = entries.map((entry) => {
    if (
      entry.status !== "queued" ||
      entry.paused ||
      entry.next_attempt_at === null
    ) {
      return entry;
    }
    changed = true;
    return { ...entry, next_attempt_at: null, updated_at: timestamp };
  });
  return changed ? next : (entries as OutboxEntry[]);
}

export function outboxBackoffMs(attempts: number): number {
  const count = Math.max(1, Math.floor(attempts));
  return Math.min(
    OUTBOX_MAX_BACKOFF_MS,
    OUTBOX_BASE_BACKOFF_MS * 2 ** (count - 1),
  );
}

export function markOutboxSending(
  entries: readonly OutboxEntry[],
  id: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "sending",
          attempts: entry.attempts + 1,
          next_attempt_at: null,
          paused: false,
          updated_at: timestamp,
        }
      : entry,
  );
}

export function markOutboxRetry(
  entries: readonly OutboxEntry[],
  id: string,
  errorCode: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "queued",
          next_attempt_at: iso(nowMs + outboxBackoffMs(entry.attempts)),
          last_error: errorCode,
          paused: false,
          updated_at: timestamp,
        }
      : entry,
  );
}

/** Pause for vault lock or an expired session; no retry timer until unlocked. */
export function markOutboxPaused(
  entries: readonly OutboxEntry[],
  id: string,
  errorCode: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "queued",
          next_attempt_at: null,
          last_error: errorCode,
          paused: true,
          updated_at: timestamp,
        }
      : entry,
  );
}

export function markOutboxFailed(
  entries: readonly OutboxEntry[],
  id: string,
  errorCode: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "failed",
          next_attempt_at: null,
          last_error: errorCode,
          paused: false,
          updated_at: timestamp,
        }
      : entry,
  );
}

/** Auto-rengue a failed row without losing the retry reason for the UI. */
export function autoRequeueOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
  errorCode: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "queued",
          attempts: 0,
          next_attempt_at: timestamp,
          last_error: errorCode,
          paused: false,
          updated_at: timestamp,
        }
      : entry,
  );
}

/** Manual Try again: reuse the same client_id and send immediately. */
export function retryOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "queued",
          attempts: 0,
          next_attempt_at: timestamp,
          last_error: null,
          paused: false,
          updated_at: timestamp,
        }
      : entry,
  );
}

export function updateOutboxAfterUpload(
  entries: readonly OutboxEntry[],
  id: string,
  media: MediaRef,
  nowMs = Date.now(),
): OutboxEntry[] {
  const timestamp = iso(nowMs);
  return entries.map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          media,
          pending_file: null,
          body: { ...entry.body, media_ids: [media.id] },
          updated_at: timestamp,
        }
      : entry,
  );
}

/** The attachment is on the server: the entry is ready to be sent right away. */
export function markOutboxUploaded(
  entries: readonly OutboxEntry[],
  id: string,
  media: MediaRef,
  nowMs = Date.now(),
): OutboxEntry[] {
  return updateOutboxAfterUpload(entries, id, media, nowMs).map((entry) =>
    matches(entry, id)
      ? {
          ...entry,
          status: "queued",
          // Attempts count sends; the upload had its own.
          attempts: 0,
          next_attempt_at: iso(nowMs),
          last_error: null,
          paused: false,
        }
      : entry,
  );
}

/** Move an entry's optimistic row id to the server row id after a 201 failed
 * response reconciles the temp row in place, so later updates hit the row. */
export function rekeyOutboxEntry(
  entries: readonly OutboxEntry[],
  id: string,
  temporaryId: string,
): OutboxEntry[] {
  return entries.map((entry) =>
    matches(entry, id) ? { ...entry, temporary_id: temporaryId } : entry,
  );
}

export function outboxCounts(entries: readonly OutboxEntry[]): {
  queued: number;
  sending: number;
  failed: number;
  paused: number;
} {
  let queued = 0;
  let sending = 0;
  let failed = 0;
  let paused = 0;
  for (const entry of entries) {
    if (entry.status === "queued") {
      if (entry.paused) paused += 1;
      else queued += 1;
    } else if (entry.status === "sending") {
      sending += 1;
    } else {
      failed += 1;
    }
  }
  return { queued, sending, failed, paused };
}

interface ErrorShape {
  status?: number;
  code?: string;
  kind?: string;
  name?: string;
  message?: string;
}

function errorShape(error: unknown): ErrorShape {
  if (!error || typeof error !== "object") return {};
  const record = error as Record<string, unknown>;
  return {
    ...(typeof record.status === "number" ? { status: record.status } : {}),
    ...(typeof record.code === "string" ? { code: record.code } : {}),
    ...(typeof record.kind === "string" ? { kind: record.kind } : {}),
    ...(typeof record.name === "string" ? { name: record.name } : {}),
    ...(typeof record.message === "string" ? { message: record.message } : {}),
  };
}

const NETWORK_CODES = new Set([
  "network_error",
  "offline",
  "timeout",
  "econnrefused",
  "server_unreachable",
  "upload_aborted",
  "aborted",
  "abort",
  "request_aborted",
]);

const PERMANENT_CODES = new Set([
  "bridge_config",
  "unsupported_capability",
  "unsupported",
  "bad_request",
  "invalid_request",
  "validation_error",
  "file_too_large",
  "media_too_large",
  "payload_too_large",
  "media_type_unsupported",
  "forbidden",
  "not_found",
  "account_not_found",
  "conflict",
  "gone",
  "poll_closed",
  "already_voted",
  "media_upload_failed",
  "upload_failed",
  "media_fetch_failed",
  "media_storage_failed",
  "media_missing",
]);

const TRANSIENT_CODES = new Set([
  "rate_limited",
  "rate_limit",
  "too_many_requests",
  "throttled",
  "http_429",
  "http_408",
  "bridge_unavailable",
  "bridge_error",
  "bridge_down",
  "bridge_timeout",
  "not_connected",
  "unconfirmed",
  "pending",
  "connection_error",
  "econnreset",
  "econnaborted",
  "temporarily_unavailable",
  "retry_later",
  "service_unavailable",
  "bad_gateway",
  "gateway_timeout",
  "internal_error",
  "internal",
  "server_error",
  "overloaded",
  "http_502",
  "http_503",
  "http_504",
]);

/** No answer at all, as opposed to a server that answered it is unwell. */
export function isConnectionFailure(error: unknown): boolean {
  const { status, code } = errorShape(error);
  return status === 0 || NETWORK_CODES.has((code ?? "").trim().toLowerCase());
}

/** Classify a send/upload failure into retryable, paused or permanent. */
export function classifySendFailure(
  error: unknown,
  options: { online?: boolean } = {},
): OutboxFailureKind {
  if (options.online === false) return "network";
  const shape = errorShape(error);
  const code = (shape.code ?? "").trim().toLowerCase();
  const kind = (shape.kind ?? "").trim().toLowerCase();
  const message = (shape.message ?? "").toLowerCase();
  const status = shape.status;

  if (
    status === 401 ||
    code === "unauthorized" ||
    code === "http_401" ||
    kind === "unauthorized"
  ) {
    return "auth";
  }
  if (
    status === 423 ||
    code === "locked" ||
    code === "http_423" ||
    code === "session_locked" ||
    code === "vault_locked" ||
    code === "token_expired" ||
    kind === "locked"
  ) {
    return "locked";
  }
  if (
    status === 0 ||
    kind === "server_unreachable" ||
    shape.name === "AbortError" ||
    NETWORK_CODES.has(code)
  ) {
    return "network";
  }
  if (TRANSIENT_CODES.has(code)) return "transient";
  if (PERMANENT_CODES.has(code)) return "permanent";
  if (status !== undefined) {
    if (status === 408 || status === 425 || status === 429) return "transient";
    if (status >= 500) return "transient";
    if (status >= 400) return "permanent";
  }
  if (
    kind === "bridge_unavailable" ||
    kind === "internal_error" ||
    kind === "server_error"
  ) {
    return "transient";
  }
  if (code.startsWith("http_5")) return "transient";
  if (code.startsWith("http_4")) return "permanent";
  if (shape.name === "TypeError" || shape.name === "AbortError") {
    return "network";
  }
  if (
    /(network|failed to fetch|offline|timed? ?out|load failed|aborted|abort)/.test(
      message,
    )
  ) {
    return "network";
  }
  // Unknown failures are not assumed to be network errors forever: the
  // outbox retries them with backoff up to OUTBOX_MAX_UNKNOWN_ATTEMPTS.
  return "unknown";
}

export type OutboxFailureDisposition = "retry" | "pause" | "fail";

/** Decide what the worker does after an attempt; bounds unknown errors. */
export function outboxFailureDisposition(
  kind: OutboxFailureKind,
  attempts: number,
): OutboxFailureDisposition {
  if (kind === "permanent") return "fail";
  if (kind === "auth" || kind === "locked") return "pause";
  if (kind === "unknown") {
    return attempts >= OUTBOX_MAX_UNKNOWN_ATTEMPTS ? "fail" : "retry";
  }
  return "retry";
}

export function isRetryableFailure(kind: OutboxFailureKind): boolean {
  return kind === "network" || kind === "transient" || kind === "unknown";
}

export function sendFailureCode(error: unknown): string {
  const shape = errorShape(error);
  const code = shape.code?.trim().toLowerCase();
  if (code) return code;
  const kind = shape.kind?.trim().toLowerCase();
  if (kind) return kind;
  if (shape.status !== undefined) {
    return shape.status > 0 ? `http_${shape.status}` : "network_error";
  }
  if (shape.name === "TypeError" || shape.name === "AbortError") {
    return "network_error";
  }
  return "send_failed";
}

export interface ServerSendError {
  code: string;
  message: string;
}

/** Read the server's `raw_metadata.send_error` from a 201 returned row. */
export function parseServerSendError(
  message: Pick<BetaMessage, "raw_metadata">,
): ServerSendError | null {
  const raw = message.raw_metadata;
  if (!isRecord(raw)) return null;
  const rawError = raw.send_error;
  if (!isRecord(rawError)) return null;
  const code =
    typeof rawError.code === "string" && rawError.code.trim()
      ? rawError.code.trim().toLowerCase()
      : "send_failed";
  const text =
    typeof rawError.message === "string" && rawError.message.trim()
      ? rawError.message.trim()
      : code;
  return { code, message: text };
}

export type ServerFailedAction = "reconcile" | "retry" | "pause" | "fail";

export interface ServerFailedDecision {
  action: ServerFailedAction;
  code: string;
  message: string;
}

/**
 * Decide what to do when the send endpoint answers 201 with a row whose
 * status is "failed". A remote id means the bridge dispatched it, so reconcile
 * once. Without one, retryable source errors keep the entry queued under the
 * same client_id; auth/locked pauses; permanent/unknown-exhausted fails.
 */
export function decideServerFailedMessage(
  message: Pick<BetaMessage, "raw_metadata"> & { remote_id?: string | null },
  attempts: number,
): ServerFailedDecision {
  const info = parseServerSendError(message) ?? {
    code: "send_failed",
    message: "Send failed",
  };
  const remoteId =
    typeof message.remote_id === "string" && message.remote_id.trim().length > 0;
  if (remoteId) return { action: "reconcile", ...info };
  const kind = classifySendFailure({ code: info.code, message: info.message });
  const disposition = outboxFailureDisposition(kind, attempts);
  if (disposition === "pause") return { action: "pause", ...info };
  if (disposition === "fail") return { action: "fail", ...info };
  return { action: "retry", ...info };
}

/** Network id that proves the bridge dispatched the row, when exposed. */
export function serverMessageRemoteId(
  message: Pick<Message, "raw_metadata"> & { remote_id?: string | null },
): string | null {
  const direct =
    typeof message.remote_id === "string" ? message.remote_id.trim() : "";
  if (direct !== "") return direct;
  const raw = message.raw_metadata;
  if (isRecord(raw)) {
    const nested = raw.remote_id;
    if (typeof nested === "string" && nested.trim() !== "") {
      return nested.trim();
    }
  }
  return null;
}

/**
 * True only when the server row is settled or was dispatched: sent/delivered/
 * read, or pending with a bridge remote id and no explicit
 * `dispatch_uncertain` flag. Uncertain pending rows must stay in the outbox for
 * idempotent retry.
 */
export function isServerMessageConfirmed(
  message: Pick<Message, "status" | "raw_metadata" | "dispatch_uncertain"> & {
    remote_id?: string | null;
  },
): boolean {
  if (
    message.status === "sent" ||
    message.status === "delivered" ||
    message.status === "read"
  ) {
    return true;
  }
  return (
    message.status === "pending" &&
    serverMessageRemoteId(message) !== null &&
    !isDispatchUncertain(message)
  );
}

export function isUncertainServerPending(
  message: Pick<Message, "status" | "raw_metadata" | "dispatch_uncertain"> & {
    remote_id?: string | null;
  },
): boolean {
  if (message.status !== "pending") return false;
  if (isDispatchUncertain(message)) return true;
  return serverMessageRemoteId(message) === null;
}

/**
 * A pending row that carries a bridge remote id (and is not explicitly
 * `dispatch_uncertain`) was accepted by the bridge: present it as sent, not as
 * still queued. Failed/sent/delivered rows keep their own status.
 */
export function acceptedServerRow<
  T extends {
    status: string;
    raw_metadata?: Message["raw_metadata"];
    dispatch_uncertain?: boolean;
  } & {
    remote_id?: string | null;
  },
>(message: T): T {
  if (message.status !== "pending") return message;
  if (
    isUncertainServerPending(
      message as Pick<
        Message,
        "status" | "raw_metadata" | "dispatch_uncertain"
      > & { remote_id?: string | null },
    )
  ) {
    return message;
  }
  return { ...message, status: "sent" };
}

export type ServerSendAction =
  | "reconcile"
  | "retry"
  | "pause"
  | "fail"
  | "uncertain";

export interface ServerSendDecision {
  action: ServerSendAction;
  code: string;
  message: string;
}

/**
 * Decide what to do with the row a send request returned (201). A failed row
 * follows the retry/pause/fail rules; a pending row without a bridge remote id
 * is uncertain (keep queued and retry the same client_id); sent/delivered/read
 * or pending with a remote id is settled.
 */
export function decideServerSendResponse(
  message: Pick<BetaMessage, "raw_metadata" | "status"> & {
    remote_id?: string | null;
  },
  attempts: number,
): ServerSendDecision {
  if (message.status === "failed") {
    return decideServerFailedMessage(message, attempts);
  }
  if (isUncertainServerPending(message)) {
    return {
      action: "uncertain",
      code: "unconfirmed",
      message: "Waiting for delivery confirmation",
    };
  }
  return { action: "reconcile", code: "", message: "" };
}

/**
 * Error code for a server `failed` outgoing row that may be requeued
 * automatically. Auth/locked and permanent rejections return null, as do rows
 * with a bridge remote id (already dispatched) and special rows whose retry
 * needs companion lookup.
 */
export function serverFailedAutoRequeueCode(
  message: Pick<Message, "raw_metadata" | "status" | "direction" | "deleted" | "client_id" | "kind" | "media"> & {
    remote_id?: string | null;
  },
): string | null {
  if (
    message.direction !== "outgoing" ||
    message.deleted ||
    message.status !== "failed"
  ) {
    return null;
  }
  const clientId = (message.client_id ?? "").trim();
  if (!clientId || isReservedClientId(clientId)) return null;
  if (message.kind === "poll") return null;
  if (isLinkedCaptionMessage(message) || isLinkedMediaMessage(message)) {
    return null;
  }
  if (serverMessageRemoteId(message) !== null) return null;
  if (!parseServerSendError(message)) return null;
  const decision = decideServerFailedMessage(message, 1);
  if (decision.action !== "retry") return null;
  const kind = classifySendFailure({
    code: decision.code,
    message: decision.message,
  });
  if (kind !== "network" && kind !== "transient") return null;
  return decision.code;
}

export interface ServerFailedRequeueOptions {
  senderId: string;
  nowMs?: number;
  source?: BetaMessage["source"] | null;
  accountId?: string | null;
}

/** Build an outbox entry for a retryable/unconfirmed server failed row. */
export function outboxEntryFromServerFailedMessage(
  message: BetaMessage,
  options: ServerFailedRequeueOptions,
): OutboxEntry | null {
  const code = serverFailedAutoRequeueCode(message);
  if (!code) return null;
  const clientId = (message.client_id ?? "").trim();
  const body = buildRetryBody(message, { newClientId: clientId });
  if (!body) return null;
  const privateMeta =
    parsePrivateReplySnapshot(message.reply) ??
    parsePrivateReplySnapshot(message.raw_metadata);
  const privateReplyMessageId =
    (message.private_reply_message_id ?? "").trim() ||
    body.private_reply_message_id ||
    privateMeta?.source_message_id ||
    null;
  const now = options.nowMs ?? Date.now();
  const created =
    typeof message.timestamp === "string" && message.timestamp.trim() !== ""
      ? message.timestamp
      : iso(now);
  return createOutboxEntry({
    client_id: clientId,
    temporary_id: message.id,
    chat_id: message.chat_id,
    body,
    sender_id: options.senderId,
    kind: message.kind,
    text: message.text ?? null,
    media: message.media ?? null,
    reply_to: message.reply_to ?? body.reply_to ?? null,
    private_reply_message_id: privateReplyMessageId,
    private_reply: privateMeta,
    view_once: message.view_once === true,
    thread_id: message.thread_id ?? body.thread_id ?? null,
    mentions: body.mentions ?? [],
    mention_all: body.mention_all === true,
    source: message.source ?? options.source ?? null,
    account_id: message.account_id ?? options.accountId ?? null,
    created_at: created,
    status: "queued",
    attempts: 0,
    next_attempt_at: null,
    last_error: code,
    paused: false,
    now,
  });
}

export interface ServerFailedRequeueResult {
  entries: OutboxEntry[];
  /** Entries whose row should now render as queued/retrying. */
  requeued: OutboxEntry[];
  changed: boolean;
}

/**
 * Fold retryable/unconfirmed server failed rows into the outbox under the
 * same client_id, once per row. An entry that already failed client-side is
 * requeued; one already queued/sending is kept and only reflected.
 */
export function requeueServerFailedOutbox(
  messages: readonly Message[],
  entries: readonly OutboxEntry[],
  options: ServerFailedRequeueOptions,
): ServerFailedRequeueResult {
  const now = options.nowMs ?? Date.now();
  let nextEntries = [...entries];
  const requeued: OutboxEntry[] = [];
  const seen = new Set<string>();
  let changed = false;
  for (const raw of messages) {
    const message = raw as BetaMessage;
    const clientId = (message.client_id ?? "").trim();
    if (!clientId || seen.has(clientId)) continue;
    const code = serverFailedAutoRequeueCode(message);
    if (!code) continue;
    seen.add(clientId);
    const existing =
      nextEntries.find(
        (entry) =>
          entry.client_id === clientId || entry.temporary_id === message.id,
      ) ?? null;
    if (existing) {
      if (existing.paused) continue;
      if (existing.status === "failed") {
        nextEntries = autoRequeueOutboxEntry(
          nextEntries,
          existing.client_id,
          code,
          now,
        );
        const updated = findOutboxEntry(nextEntries, existing.client_id);
        if (updated) requeued.push(updated);
        changed = true;
      } else {
        requeued.push(existing);
      }
      continue;
    }
    const created = outboxEntryFromServerFailedMessage(message, {
      ...options,
      nowMs: now,
    });
    if (!created) continue;
    nextEntries = upsertOutboxEntry(nextEntries, created);
    requeued.push(created);
    changed = true;
  }
  return { entries: nextEntries, requeued, changed };
}

function waitingOutboxEntries(
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  const busyChats = new Set(
    outboxChatHeads(entries)
      .filter((head) => head.status === "sending")
      .map((head) => head.chat_id),
  );
  return entries.filter(
    (entry) =>
      entry.status === "queued" && !entry.paused && !busyChats.has(entry.chat_id),
  );
}

/**
 * Queued messages worth announcing. One that only waits for the message before
 * it to finish sending or uploading is on its way, not stuck.
 */
export function waitingOutboxCount(entries: readonly OutboxEntry[]): number {
  return waitingOutboxEntries(entries).length;
}

/** Queued rows that have been stuck for longer than the calm threshold. */
export function stalledOutboxCount(
  entries: readonly OutboxEntry[],
  nowMs = Date.now(),
): number {
  return waitingOutboxEntries(entries).filter((entry) => {
    // `updated_at` moves on every transition/attempt, matching the optimistic
    // row's `outbox.at` so a fresh retry gets a full calm window.
    const updated = Date.parse(entry.updated_at);
    return Number.isFinite(updated) && nowMs - updated >= OUTBOX_STALLED_MS;
  }).length;
}

export interface OutboxBannerVisibility {
  queued: number;
  paused: number;
  failed: number;
  stalled: number;
}

/**
 * Online, a healthy queue being delivered is quiet. Offline, locked, failed
 * or genuinely stalled queues still get the banner.
 */
export function outboxBannerVisible(
  status: OutboxBannerVisibility,
  online: boolean,
): boolean {
  if (!online) return true;
  if (status.paused > 0 || status.failed > 0) return true;
  return status.queued > 0 && status.stalled > 0;
}

export interface OutboxMessageOutboxMetadata {
  queued: boolean;
  paused: boolean;
  error: string | null;
}

export function outboxMessageMetadata(
  metadata: Message["raw_metadata"] | undefined,
): OutboxMessageOutboxMetadata | null {
  if (!isRecord(metadata)) return null;
  const raw = metadata.outbox;
  if (!isRecord(raw)) return null;
  return {
    queued: raw.queued === true,
    paused: raw.paused === true,
    error: typeof raw.error === "string" ? raw.error : null,
  };
}

export function isOutboxQueuedMessage(
  message: Pick<Message, "status" | "raw_metadata">,
): boolean {
  if (message.status !== "pending") return false;
  const meta = outboxMessageMetadata(message.raw_metadata);
  return meta?.queued === true && !meta.paused;
}

function outboxQueuedAtMs(
  message: Pick<Message, "raw_metadata">,
): number | null {
  if (!isRecord(message.raw_metadata)) return null;
  const outbox = message.raw_metadata.outbox;
  if (!isRecord(outbox) || typeof outbox.at !== "string") return null;
  const at = Date.parse(outbox.at);
  return Number.isFinite(at) ? at : null;
}

export function isOutboxMessageStalled(
  message: Pick<Message, "status" | "raw_metadata">,
  nowMs = Date.now(),
): boolean {
  if (!isOutboxQueuedMessage(message)) return false;
  const at = outboxQueuedAtMs(message);
  return at !== null && nowMs - at >= OUTBOX_STALLED_MS;
}

/**
 * Why a queued row is not going out right now: `connection` needs the network
 * back, `retry` waits for the next attempt, `null` means it is simply being
 * sent/uploaded or freshly waiting while online, so the UI stays quiet.
 */
export function outboxWaitReason(
  message: Pick<Message, "status" | "raw_metadata">,
  online: boolean,
  nowMs = Date.now(),
): "connection" | "retry" | null {
  if (!isOutboxQueuedMessage(message)) return null;
  if (!online) return "connection";
  if (!isOutboxMessageStalled(message, nowMs)) return null;
  const code = outboxMessageMetadata(message.raw_metadata)?.error;
  // A pending-acceptance probe is normal in-flight retry accounting; it must
  // never surface the verbose queue copy.
  if (code === "pending") return null;
  if (!code) return "retry";
  return isConnectionFailure({ code }) ? "connection" : "retry";
}

export function isOutboxPausedMessage(
  message: Pick<Message, "status" | "raw_metadata">,
): boolean {
  if (message.status !== "pending") return false;
  return outboxMessageMetadata(message.raw_metadata)?.paused === true;
}

export function sendErrorMetadata(
  code: string,
  at = new Date().toISOString(),
): Message["raw_metadata"] {
  return {
    send_error: {
      code,
      message: "",
      at,
    },
  };
}
export function queuedMetadata(
  code: string | null,
  at = new Date().toISOString(),
): Message["raw_metadata"] {
  return {
    outbox: {
      queued: true,
      error: code,
      at,
    },
  };
}

export function pausedMetadata(
  code: string | null,
  at = new Date().toISOString(),
): Message["raw_metadata"] {
  return {
    outbox: {
      queued: true,
      paused: true,
      error: code,
      at,
    },
  };
}

export function markOptimisticQueued(
  messages: Message[],
  temporaryId: string,
  code: string | null = null,
  nowMs = Date.now(),
): Message[] {
  const metadata = queuedMetadata(code, iso(nowMs));
  return messages.map((message) =>
    message.id === temporaryId
      ? { ...message, status: "pending", raw_metadata: metadata }
      : message,
  );
}

export function markOptimisticPaused(
  messages: Message[],
  temporaryId: string,
  code: string | null = null,
  nowMs = Date.now(),
): Message[] {
  const metadata = pausedMetadata(code, iso(nowMs));
  return messages.map((message) =>
    message.id === temporaryId
      ? { ...message, status: "pending", raw_metadata: metadata }
      : message,
  );
}

export function attachOptimisticMedia(
  messages: Message[],
  temporaryId: string,
  media: MediaRef,
): Message[] {
  return messages.map((message) =>
    message.id === temporaryId
      ? { ...message, media, kind: media.kind }
      : message,
  );
}

export function optimisticMessageFromEntry(
  entry: OutboxEntry,
  senderId: string,
): BetaMessage {
  const failed = entry.status === "failed";
  const metadata: Message["raw_metadata"] = failed
    ? sendErrorMetadata(entry.last_error ?? "send_failed", entry.updated_at)
    : entry.paused && entry.status === "queued"
      ? pausedMetadata(entry.last_error, entry.updated_at)
      : queuedMetadata(entry.last_error, entry.updated_at);
  const mentions = entry.mentions.length > 0 ? [...entry.mentions] : null;
  const privateReplyPreview = entry.private_reply
    ? privateReplyPreviewFromSnapshot(entry.private_reply)
    : null;
  return {
    id: entry.temporary_id,
    chat_id: entry.chat_id,
    client_id: entry.client_id,
    sender_id: senderId || entry.sender_id,
    direction: "outgoing",
    kind: entry.kind,
    text: entry.text,
    media: entry.media,
    timestamp: entry.created_at,
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: entry.view_once,
    viewed_at: null,
    reply_to: entry.reply_to ?? entry.private_reply_message_id ?? null,
    ...(privateReplyPreview ? { reply: privateReplyPreview } : {}),
    ...(entry.private_reply_message_id
      ? { private_reply_message_id: entry.private_reply_message_id }
      : {}),
    reactions: [],
    status: failed ? "failed" : "pending",
    raw_metadata: metadata,
    ...(entry.source ? { source: entry.source } : {}),
    account_id: entry.account_id,
    ...(entry.thread_id ? { thread_id: entry.thread_id } : {}),
    ...(mentions ? { pending_mentions: mentions } : {}),
    ...(entry.mention_all ? { pending_mention_all: true } : {}),
  };
}

/** Add optimistic rows for persisted entries that are not in the list yet. */
export function mergeOutboxMessages(
  messages: Message[],
  entries: readonly OutboxEntry[],
  senderId: string,
): Message[] {
  if (entries.length === 0) return messages;
  let changed = false;
  const next = [...messages];
  for (const entry of entries) {
    const exists = next.some(
      (message) =>
        message.id === entry.temporary_id ||
        (entry.client_id !== "" && message.client_id === entry.client_id),
    );
    if (exists) continue;
    next.push(optimisticMessageFromEntry(entry, senderId));
    changed = true;
  }
  if (!changed) return messages;
  return sortMessages(next);
}

export interface OutboxFlushGate {
  flushing: boolean;
  resumePending: boolean;
}

/**
 * Single-worker gate: an explicit resume request while a flush is in flight is
 * remembered so the worker reruns once the current pass finishes.
 */
export function requestOutboxFlush(
  gate: OutboxFlushGate,
  options: { resumePaused?: boolean; ignoreBackoff?: boolean } = {},
): { gate: OutboxFlushGate; start: boolean } {
  const resume = options.resumePaused === true || options.ignoreBackoff === true;
  if (gate.flushing) {
    return {
      gate: {
        flushing: true,
        resumePending: gate.resumePending || resume,
      },
      start: false,
    };
  }
  return { gate: { flushing: true, resumePending: false }, start: true };
}

export function finishOutboxFlush(gate: OutboxFlushGate): {
  gate: OutboxFlushGate;
  rerun: boolean;
} {
  return {
    gate: { flushing: false, resumePending: false },
    rerun: gate.resumePending,
  };
}

/**
 * Entries already represented by a settled server-owned row with the same
 * client_id. Pending rows without a remote id are uncertain, not confirmed;
 * failed server rows stay visible while their outbox entry remains as the
 * chat's FIFO head until retry or delete.
 */
export function confirmedOutboxIds(
  messages: readonly Message[],
  entries: readonly OutboxEntry[],
): string[] {
  const confirmed: string[] = [];
  for (const entry of entries) {
    const found = messages.some(
      (message) =>
        message.client_id === entry.client_id &&
        !isOptimisticId(message.id) &&
        isServerMessageConfirmed(message as BetaMessage),
    );
    if (found) confirmed.push(entry.client_id);
  }
  return confirmed;
}
