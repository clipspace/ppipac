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
  Reaction,
} from "@ppipac/contracts";

import { canonicalAvatarUri } from "./avatars";
import {
  mergeMediaTranscription,
  messageTranscript,
  normalizeChat,
  normalizeMessage,
} from "./beta";
import { messageSnippet } from "./format";
import {
  isLinkedMediaMessage,
  isReservedClientId,
  mediaGroupInfo,
  stripResidualMediaCaptions,
} from "./media-group";
import { mergeReactionEcho } from "./reaction-feedback";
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

/**
 * How long a locally deleted failed send stays hidden if a timeout-after-accept
 * left a server row behind. The server delete endpoint addresses rows by UUID
 * only, so a local `local:*` placeholder has no addressable row until sync
 * reveals one; the tombstone keeps that late echo from resurrecting it.
 */
export const DELETED_FAILED_TOMBSTONE_MS = 5 * 60_000;

const deletedFailedClientIds = new Map<string, number>();

/** Hide a deleted failed local send's future server echo by its client id. */
export function tombstoneFailedMessage(
  message: Pick<BetaMessage, "client_id">,
  now: number = Date.now(),
): void {
  const clientId = messageClientId(message);
  if (!clientId) return;
  for (const [key, expiresAt] of deletedFailedClientIds) {
    if (expiresAt <= now) deletedFailedClientIds.delete(key);
  }
  deletedFailedClientIds.set(clientId, now + DELETED_FAILED_TOMBSTONE_MS);
}

/** Whether an incoming row belongs to a recently deleted failed local send. */
export function isMessageTombstoned(
  message: Pick<BetaMessage, "client_id">,
  now: number = Date.now(),
): boolean {
  const clientId = messageClientId(message);
  if (!clientId) return false;
  const expiresAt = deletedFailedClientIds.get(clientId);
  if (expiresAt === undefined) return false;
  if (expiresAt <= now) {
    deletedFailedClientIds.delete(clientId);
    return false;
  }
  return true;
}

/** Test seam: forget every failed-delete tombstone. */
export function clearFailedMessageTombstones(): void {
  deletedFailedClientIds.clear();
}

/**
 * Drop chat ids the server reported deleted from an inbox list. Callers
 * apply this before merging upserts, so an id that appears in both keeps its
 * row (the server already filters the sets, this is defensive).
 */
export function withoutDeletedChats(
  rows: ChatRow[],
  deletedIds: readonly string[] | undefined,
): ChatRow[] {
  if (!deletedIds || deletedIds.length === 0) return rows;
  const deleted = new Set(deletedIds);
  return rows.filter((row) => !deleted.has(row.chat.id));
}

/** The client idempotency key on a message, when it has a usable one. */
export function messageClientId(
  message: Pick<BetaMessage, "client_id">,
): string | null {
  const value = message.client_id;
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

const NOTIFICATION_SYNTHETIC_PREFIX = "notification:";

/** Synthetic id used when an old/malformed push has no server message id. */
export function isSyntheticNotificationId(id: string): boolean {
  return id.startsWith(NOTIFICATION_SYNTHETIC_PREFIX);
}

function isNotificationSyntheticRow(message: BetaMessage): boolean {
  return (
    isSyntheticNotificationId(message.id) ||
    message.raw_metadata?.notification_synthetic_id === true
  );
}

function isNotificationSeedRow(message: BetaMessage): boolean {
  return (
    isNotificationSyntheticRow(message) ||
    message.raw_metadata?.notification_seed === true
  );
}

/** A display-only media ref: no server id, so it can never be fetched. */
function isPlaceholderMediaRef(
  media: Pick<BetaMessage["media"] & { id?: string }, "id"> | null | undefined,
): boolean {
  if (!media) return false;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  return !id || id.startsWith("notification-media:");
}

/**
 * A notification-seeded row is a paint-first approximation; its placeholder
 * media (or missing metadata) must be healed by the canonical server row even
 * when the timestamps match exactly. Optimistic `local:*` rows are not server
 * rows and are reconciled by their send/outbox response instead of a head
 * refresh.
 */
function needsCanonicalHeal(message: BetaMessage): boolean {
  if (isOptimisticId(message.id)) return false;
  if (isNotificationSeedRow(message)) return true;
  if (message.raw_metadata?.notification_media_placeholder === true) return true;
  if (
    message.raw_metadata?.notification_picture !== undefined &&
    message.raw_metadata?.notification_picture !== null
  ) {
    return true;
  }
  return isPlaceholderMediaRef(message.media ?? null);
}

/**
 * Whether any cached row (on any page) still needs its canonical server row,
 * not just the newest one. A newer text message can arrive after the
 * notification-seeded media row, leaving the placeholder one row older.
 */
export function needsCanonicalHeadHeal(
  data: MessagePages | undefined,
): boolean {
  if (!data) return false;
  for (const page of data.pages) {
    for (const message of page.messages) {
      if (needsCanonicalHeal(message)) return true;
    }
  }
  return false;
}

/**
 * Stable signature of all rows still awaiting canonical heal, so the head
 * fetch de-dupe key changes when the pending placeholder set changes and goes
 * empty once the canonical rows replace the seeds.
 */
export function canonicalHealSignature(
  data: MessagePages | undefined,
): string {
  if (!data) return "";
  const pending: string[] = [];
  for (const page of data.pages) {
    for (const message of page.messages) {
      if (!needsCanonicalHeal(message)) continue;
      const mediaId =
        typeof message.media?.id === "string" ? message.media.id.trim() : "";
      const flags: string[] = [];
      if (message.raw_metadata?.notification_seed === true) flags.push("seed");
      if (message.raw_metadata?.notification_synthetic_id === true) {
        flags.push("synthetic");
      }
      if (message.raw_metadata?.notification_media_placeholder === true) {
        flags.push("placeholder");
      }
      if (isPlaceholderMediaRef(message.media)) {
        flags.push("media");
      }
      pending.push(
        `${message.id}:${message.timestamp}:${mediaId}:${flags.join(",")}`,
      );
    }
  }
  return pending.sort().join("|");
}

/**
 * Match a synthetic notification-seeded incoming row against its canonical
 * server row when the push carried no message id. Only used for notification
 * synthetic rows, so ordinary equal-text messages never collapse.
 */
export function notificationSeedContentMatches(
  left: Pick<
    BetaMessage,
    "chat_id" | "direction" | "kind" | "text" | "sender_id" | "timestamp"
  >,
  right: Pick<
    BetaMessage,
    "chat_id" | "direction" | "kind" | "text" | "sender_id" | "timestamp"
  >,
): boolean {
  if (left.chat_id !== right.chat_id) return false;
  if (left.direction !== "incoming" || right.direction !== "incoming") {
    return false;
  }
  if ((left.kind ?? "text") !== (right.kind ?? "text")) return false;
  const leftAt = timeValue(left.timestamp);
  const rightAt = timeValue(right.timestamp);
  if (leftAt <= 0 || rightAt <= 0) return false;
  if (Math.abs(leftAt - rightAt) > 60_000) return false;
  const leftSender = left.sender_id?.trim() ?? "";
  const rightSender = right.sender_id?.trim() ?? "";
  if (leftSender && rightSender && leftSender !== rightSender) return false;
  return (left.text ?? "") === (right.text ?? "");
}

/**
 * Stable row identity: the client id survives the optimistic `local:*` →
 * saved server id swap, so the bubble stays mounted (and keeps its entrance
 * animation) across the reconcile.
 */
export function messageKey(
  message: Pick<BetaMessage, "id" | "client_id">,
): string {
  return messageClientId(message) ?? message.id;
}

/** Generate a UUID v4 for a send, falling back to Math.random if needed. */
export function createClientId(): string {
  const cryptoApi = (
    globalThis as { crypto?: { randomUUID?: () => string } }
  ).crypto;
  if (cryptoApi?.randomUUID) return cryptoApi.randomUUID();
  const hex = "0123456789abcdef";
  const bytes = new Array<number>(16);
  for (let index = 0; index < 16; index += 1) {
    bytes[index] = Math.floor(Math.random() * 256);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const joined = bytes.map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${joined.slice(0, 8)}-${joined.slice(8, 12)}-${joined.slice(12, 16)}-${joined.slice(16, 20)}-${joined.slice(20)}`;
}

/** Outgoing optimistic rows match a server echo without a key only nearby. */
export const OUTGOING_MATCH_WINDOW_MS = 60_000;

function normalizedMediaId(message: BetaMessage): string | null {
  return message.pending_media_id ?? message.media?.id ?? null;
}

function sameNullable(left: unknown, right: unknown): boolean {
  return (left ?? null) === (right ?? null);
}

function messageRemoteId(
  message: Pick<BetaMessage, "remote_id">,
): string | null {
  const value =
    typeof message.remote_id === "string" ? message.remote_id.trim() : "";
  return value.length > 0 ? value : null;
}

function sameMessageRemote(
  left: Pick<BetaMessage, "chat_id" | "remote_id">,
  right: Pick<BetaMessage, "chat_id" | "remote_id">,
): boolean {
  if (left.chat_id !== right.chat_id) return false;
  const leftRemote = messageRemoteId(left);
  const rightRemote = messageRemoteId(right);
  return leftRemote !== null && leftRemote === rightRemote;
}

function sameMediaGroupRole(left: BetaMessage, right: BetaMessage): boolean {
  if (left.chat_id !== right.chat_id) return false;
  const leftInfo = mediaGroupInfo(left);
  const rightInfo = mediaGroupInfo(right);
  if (leftInfo === null || rightInfo === null) return false;
  return (
    leftInfo.groupId === rightInfo.groupId && leftInfo.role === rightInfo.role
  );
}

function looksLikeOutgoingEcho(
  temporary: BetaMessage,
  incoming: BetaMessage,
): boolean {
  if (isOptimisticId(incoming.id)) return false;
  if (!isOptimisticId(temporary.id)) return false;
  if (temporary.chat_id !== incoming.chat_id) return false;
  if (temporary.direction !== "outgoing" || incoming.direction !== "outgoing") {
    return false;
  }
  // Prefer an exact key match when both sides carry one; never merge two
  // different keys.
  const tempClient = messageClientId(temporary);
  const incomingClient = messageClientId(incoming);
  if (tempClient && incomingClient && tempClient !== incomingClient) return false;
  if (sameMessageRemote(temporary, incoming)) return true;
  if (!sameNullable(temporary.text, incoming.text)) return false;
  if (!sameNullable(temporary.reply_to, incoming.reply_to)) return false;
  if (!sameNullable(temporary.thread_id, incoming.thread_id)) return false;
  if (!sameNullable(normalizedMediaId(temporary), normalizedMediaId(incoming))) {
    return false;
  }
  const tempAt = timeValue(temporary.timestamp);
  const incomingAt = timeValue(incoming.timestamp);
  if (!Number.isFinite(tempAt) || !Number.isFinite(incomingAt)) return false;
  return Math.abs(tempAt - incomingAt) <= OUTGOING_MATCH_WINDOW_MS;
}

interface LocatedMessage {
  pageIndex: number;
  messageIndex: number;
  message: BetaMessage;
}

function locateMessage(
  data: MessagePages,
  predicate: (message: BetaMessage) => boolean,
): LocatedMessage | null {
  for (let pageIndex = 0; pageIndex < data.pages.length; pageIndex += 1) {
    const page = data.pages[pageIndex]!;
    const messageIndex = page.messages.findIndex(predicate);
    if (messageIndex !== -1) {
      return { pageIndex, messageIndex, message: page.messages[messageIndex]! };
    }
  }
  return null;
}

function allMessages(data: MessagePages): BetaMessage[] {
  return data.pages.flatMap((page) => page.messages);
}

function carryLocalPending(target: BetaMessage, source: BetaMessage): BetaMessage {
  const pendingMentions = target.pending_mentions ?? source.pending_mentions;
  const pendingMentionAll = target.pending_mention_all ?? source.pending_mention_all;
  // A split caption send (Instagram private API) returns only the media row
  // from POST /messages; the linked caption row arrives later over WS/sync.
  // Carry the optimistic caption text on the media row in the meantime so the
  // caption does not flash away, and keep it on a failed media row so a retry
  // resends text + media together (the server splits it again).
  const pendingCaptionText =
    target.text == null &&
    typeof source.text === "string" &&
    source.text.trim() !== "" &&
    isLinkedMediaMessage(target)
      ? source.text
      : undefined;
  if (
    pendingMentions === target.pending_mentions &&
    pendingMentionAll === target.pending_mention_all &&
    (pendingCaptionText === undefined || pendingCaptionText === target.text)
  ) {
    return target;
  }
  return {
    ...target,
    ...(pendingCaptionText !== undefined ? { text: pendingCaptionText } : {}),
    ...(pendingMentions !== undefined
      ? { pending_mentions: [...pendingMentions] }
      : {}),
    ...(pendingMentionAll ? { pending_mention_all: true } : {}),
  };
}

function mergeSavedReads(
  existing: readonly MessageRead[] | undefined,
  incoming: readonly MessageRead[] | undefined,
): MessageRead[] | undefined {
  if (!Array.isArray(incoming)) {
    return existing ? [...existing] : undefined;
  }
  if (!Array.isArray(existing)) return [...incoming];
  const byReader = new Map<string, MessageRead>();
  const consider = (row: MessageRead) => {
    const current = byReader.get(row.remote_id);
    if (!current) {
      byReader.set(row.remote_id, row);
      return;
    }
    const currentAt = timeValue(current.read_at);
    const rowAt = timeValue(row.read_at);
    if (rowAt > currentAt) {
      byReader.set(row.remote_id, {
        ...row,
        name: row.name ?? current.name ?? null,
      });
    } else if (!current.name && row.name) {
      byReader.set(row.remote_id, { ...current, name: row.name });
    }
  };
  for (const row of existing) consider(row);
  for (const row of incoming) consider(row);
  return [...byReader.values()]
    .sort(
      (left, right) =>
        timeValue(left.read_at) - timeValue(right.read_at) ||
        left.remote_id.localeCompare(right.remote_id),
    )
    .slice(0, 100);
}

function mergeSavedReactions(
  existing: readonly Reaction[] | undefined,
  incoming: readonly Reaction[] | undefined,
): Reaction[] | undefined {
  if (!Array.isArray(incoming)) {
    return existing ? [...existing] : undefined;
  }
  if (!Array.isArray(existing)) return [...incoming];
  if (incoming.length === 0 && existing.length === 0) return [];
  // Keep every sender's newest reaction, but never let an older snapshot drop
  // a reaction that arrived concurrently. Same-timestamp echoes prefer the
  // incoming row (with mergeReactionEcho keeping the local glyph).
  const merged = new Map<string, Reaction>();
  const consider = (row: Reaction, fromIncoming: boolean) => {
    const current = merged.get(row.sender_id);
    if (!current) {
      merged.set(row.sender_id, row);
      return;
    }
    const currentAt = timeValue(current.timestamp);
    const rowAt = timeValue(row.timestamp);
    if (rowAt > currentAt || (rowAt === currentAt && fromIncoming)) {
      merged.set(row.sender_id, row);
    }
  };
  for (const row of existing) consider(row, false);
  for (const row of mergeReactionEcho(existing, incoming)) consider(row, true);
  return [...merged.values()].sort(
    (left, right) => timeValue(left.timestamp) - timeValue(right.timestamp),
  );
}

/**
 * Keep the forward-only receipt rule when the same server row arrives twice
 * (for example an HTTP response and a slightly older `message.new` echo).
 * Everything else in the incoming payload is authoritative, except readers and
 * reactions are merged so a stale snapshot cannot clobber concurrent arrivals.
 */
/**
 * Pick the first usable sender avatar while merging rows: blank strings count
 * as absent, and a signed notification URL is rewritten to the canonical
 * avatar route so it cannot linger in the persisted cache.
 */
function mergeSenderAvatar(
  ...sources: Array<string | null | undefined>
): string | null {
  for (const source of sources) {
    const avatar = canonicalAvatarUri(source);
    if (avatar) return avatar;
  }
  return null;
}

function mergeSavedMessage(
  existing: BetaMessage,
  incoming: BetaMessage,
): BetaMessage {
  const existingSeeded = isNotificationSeedRow(existing);
  const incomingSeeded = isNotificationSeedRow(incoming);
  // A late push replay must not downgrade an already-canonical row back to a
  // seed placeholder; keep its real media/text/metadata and only fill gaps.
  if (!existingSeeded && incomingSeeded) {
    return {
      ...existing,
      client_id: existing.client_id ?? incoming.client_id,
      sender_name: existing.sender_name ?? incoming.sender_name ?? null,
      sender_avatar: mergeSenderAvatar(
        existing.sender_avatar,
        incoming.sender_avatar,
      ),
      reply: existing.reply ?? incoming.reply ?? null,
      status: promoteReceiptStatus(existing.status, incoming.status),
    };
  }
  // A canonical server row always supersedes a notification seed, even when
  // the compact row omits `media`/`raw_metadata` or says there is no media.
  // Never let the seed's placeholder/fake media or pending marker survive.
  const dropSeedExtras = existingSeeded && !incomingSeeded;
  const mergedMedia = dropSeedExtras
    ? (incoming.media ?? null)
    : incoming.media !== undefined
      ? mergeMediaTranscription(existing.media, incoming.media)
      : existing.media;
  const mergedTranscript = dropSeedExtras
    ? (mergedMedia?.transcription ?? "").trim() ||
      incoming.transcript?.trim() ||
      null
    : (mergedMedia?.transcription ?? "").trim() ||
      incoming.transcript?.trim() ||
      existing.media?.transcription?.trim() ||
      existing.transcript?.trim() ||
      null;
  const merged: BetaMessage = {
    ...existing,
    ...incoming,
    client_id: incoming.client_id ?? existing.client_id,
    media: mergedMedia,
    raw_metadata: dropSeedExtras
      ? (incoming.raw_metadata ?? null)
      : incoming.raw_metadata !== undefined
        ? incoming.raw_metadata
        : existing.raw_metadata,
    ...(dropSeedExtras
      ? {
          pending_media_id: incoming.pending_media_id ?? null,
          pending_mentions: incoming.pending_mentions,
          pending_mention_all: incoming.pending_mention_all,
        }
      : {}),
    // Compact server rows can omit a sender name/avatar the notification
    // already knew; never blank those while reconciling the same message.
    sender_name: incoming.sender_name ?? existing.sender_name ?? null,
    sender_avatar: mergeSenderAvatar(
      incoming.sender_avatar,
      existing.sender_avatar,
    ),
    // A compact/older echo without a hydrated preview must not erase one.
    reply: incoming.reply ?? existing.reply ?? null,
    status: promoteReceiptStatus(existing.status, incoming.status),
    // A server echo that only drops/adds VS16 on a reaction keeps the glyph
    // already on screen, so the chip is not remounted by the echo.
    reactions:
      mergeSavedReactions(existing.reactions, incoming.reactions) ?? [],
    reads: mergeSavedReads(existing.reads, incoming.reads),
    transcript: mergedTranscript,
    transcript_language:
      incoming.transcript_language ?? existing.transcript_language ?? null,
  };
  return carryLocalPending(merged, dropSeedExtras ? incoming : existing);
}

function findCompatibleOptimistic(
  data: MessagePages,
  incoming: BetaMessage,
): Location | null {
  const candidates: (LocatedMessage & { distance: number })[] = [];
  for (let pageIndex = 0; pageIndex < data.pages.length; pageIndex += 1) {
    const page = data.pages[pageIndex]!;
    for (let messageIndex = 0; messageIndex < page.messages.length; messageIndex += 1) {
      const message = page.messages[messageIndex]!;
      if (message.id === incoming.id) continue;
      if (!looksLikeOutgoingEcho(message, incoming)) continue;
      candidates.push({
        pageIndex,
        messageIndex,
        message,
        distance: Math.abs(
          timeValue(message.timestamp) - timeValue(incoming.timestamp),
        ),
      });
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((left, right) => left.distance - right.distance);
  const best = candidates[0]!;
  return {
    pageIndex: best.pageIndex,
    messageIndex: best.messageIndex,
    message: best.message,
  };
}

type Location = LocatedMessage;

function timeValue(value: string): number {
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? 0 : time;
}

const STATUS_RANK: Record<DeliveryStatus, number> = {
  failed: -1,
  pending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

function messageIdentityKeys(message: BetaMessage): string[] {
  const keys = [`id:${message.id}`];
  const clientId = messageClientId(message);
  if (clientId !== null) keys.push(`client:${clientId.trim()}`);
  const remoteId = messageRemoteId(message);
  if (remoteId !== null) keys.push(`remote:${message.chat_id}:${remoteId}`);
  const groupInfo = mediaGroupInfo(message);
  if (groupInfo !== null) {
    keys.push(
      `group:${message.chat_id}:${groupInfo.groupId}:${groupInfo.role}`,
    );
  }
  return keys;
}

function duplicateStatusScore(status: DeliveryStatus): number {
  if (status === "failed") return 1;
  if (status === "pending") return 0;
  return 2 + (STATUS_RANK[status] ?? 0);
}

function duplicateMessageScore(message: BetaMessage): number[] {
  return [
    isOptimisticId(message.id) ? 0 : 1,
    messageRemoteId(message) !== null ? 1 : 0,
    // A canonical server row always beats a paint-first notification seed,
    // even when both carry the same timestamp/status/media presence.
    isNotificationSeedRow(message) ? 0 : 1,
    duplicateStatusScore(message.status),
    message.media ? 1 : 0,
    timeValue(message.timestamp),
  ];
}

function compareDuplicateScores(left: number[], right: number[]): number {
  for (let index = 0; index < left.length; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function preferredDuplicateStatus(
  left: DeliveryStatus,
  right: DeliveryStatus,
): DeliveryStatus {
  if (left === right) return left;
  // `failed` only loses to a delivered/sent/read acknowledgment; a stale
  // pending echo must not hide a failure (same rule as promoteReceiptStatus).
  if (left === "failed") return right === "pending" ? left : right;
  if (right === "failed") return left === "pending" ? right : left;
  return (STATUS_RANK[left] ?? 0) >= (STATUS_RANK[right] ?? 0) ? left : right;
}

function mergeDuplicateRawMetadata(
  winner: BetaMessage,
  loser: BetaMessage,
): BetaMessage["raw_metadata"] {
  const winnerRaw = winner.raw_metadata;
  const loserRaw = loser.raw_metadata;
  let merged: unknown;
  if (!winnerRaw) merged = loserRaw ?? null;
  else if (!loserRaw) merged = winnerRaw;
  else if (
    typeof winnerRaw !== "object" ||
    Array.isArray(winnerRaw) ||
    typeof loserRaw !== "object" ||
    Array.isArray(loserRaw)
  ) {
    merged = winnerRaw;
  } else {
    merged = {
      ...(loserRaw as Record<string, unknown>),
      ...(winnerRaw as Record<string, unknown>),
    };
  }
  if (
    winner.status !== "failed" &&
    merged &&
    typeof merged === "object" &&
    !Array.isArray(merged) &&
    "send_error" in (merged as Record<string, unknown>)
  ) {
    const copy = { ...(merged as Record<string, unknown>) };
    delete copy.send_error;
    return copy as BetaMessage["raw_metadata"];
  }
  return merged as BetaMessage["raw_metadata"];
}

/**
 * Merge two rows that represent the same message. Prefer the saved row with a
 * remote id/media and a successful status, but keep local caption, reply,
 * mention and view-once metadata from the loser.
 */
function mergeDuplicateMessages(left: BetaMessage, right: BetaMessage): BetaMessage {
  const winner =
    compareDuplicateScores(duplicateMessageScore(left), duplicateMessageScore(right)) >= 0
      ? left
      : right;
  const loser = winner === left ? right : left;
  if (winner === loser) return winner;
  const winnerSeeded = isNotificationSeedRow(winner);
  const loserSeeded = isNotificationSeedRow(loser);
  // A canonical row supersedes the lighter notification seed: never resurrect
  // the seed's fake media ref or pending marker through metadata merging.
  const dropSeedExtras = loserSeeded && !winnerSeeded;
  const layered: BetaMessage = { ...loser, ...winner };
  const carried = carryLocalPending(layered, loser);
  const text =
    carried.text ?? (!carried.deleted && !loser.deleted ? loser.text : null);
  const media = dropSeedExtras
    ? (carried.media ?? null)
    : mergeMediaTranscription(carried.media, loser.media ?? null);
  return {
    ...carried,
    client_id: carried.client_id ?? loser.client_id,
    text,
    media,
    reply_to: carried.reply_to ?? loser.reply_to ?? null,
    reply: carried.reply ?? loser.reply ?? null,
    thread_id: carried.thread_id ?? loser.thread_id ?? null,
    mentions:
      carried.mentions && carried.mentions.length > 0
        ? carried.mentions
        : loser.mentions,
    pending_mentions: carried.pending_mentions ?? loser.pending_mentions,
    pending_mention_all: carried.pending_mention_all ?? loser.pending_mention_all,
    pending_media_id:
      carried.pending_media_id ??
      (carried.media ? null : loser.pending_media_id ?? null),
    status: preferredDuplicateStatus(carried.status, loser.status),
    reactions: mergeSavedReactions(carried.reactions, loser.reactions) ?? [],
    reads: mergeSavedReads(carried.reads, loser.reads),
    raw_metadata: dropSeedExtras
      ? winner.raw_metadata ?? null
      : mergeDuplicateRawMetadata(carried, loser),
    poll: carried.poll ?? loser.poll ?? null,
    viewed_at: carried.viewed_at ?? loser.viewed_at ?? null,
    revealed_at: carried.revealed_at ?? loser.revealed_at ?? null,
    edited_at: carried.edited_at ?? loser.edited_at ?? null,
    starred: carried.starred || loser.starred,
    sender_name: carried.sender_name ?? loser.sender_name ?? null,
    sender_avatar: mergeSenderAvatar(
      carried.sender_avatar,
      loser.sender_avatar,
    ),
    transcript: carried.transcript ?? loser.transcript ?? null,
    transcript_language:
      carried.transcript_language ?? loser.transcript_language ?? null,
    source: carried.source ?? loser.source,
    account_id: carried.account_id ?? loser.account_id ?? null,
    expires_at: carried.expires_at ?? loser.expires_at ?? null,
    ephemeral: carried.ephemeral || loser.ephemeral,
    view_once: carried.view_once || loser.view_once,
    deleted: carried.deleted || loser.deleted,
    deleted_at: carried.deleted_at ?? loser.deleted_at ?? null,
    deleted_reason: carried.deleted_reason ?? loser.deleted_reason ?? null,
  };
}

function collapseDuplicateMessages(messages: readonly BetaMessage[]): {
  result: (BetaMessage | null)[];
  changed: boolean;
} {
  const count = messages.length;
  if (count <= 1) return { result: messages as (BetaMessage | null)[], changed: false };
  // Fast path for the common case (no duplicates): one key scan without DSU
  // arrays or merging, so normal history normalization stays cheap.
  const quickOwners = new Map<string, number>();
  let hasDuplicate = false;
  for (let index = 0; index < count && !hasDuplicate; index += 1) {
    for (const key of messageIdentityKeys(messages[index]!)) {
      if (quickOwners.has(key)) {
        hasDuplicate = true;
        break;
      }
      quickOwners.set(key, index);
    }
  }
  if (!hasDuplicate) return { result: messages as (BetaMessage | null)[], changed: false };
  const parent = Array.from({ length: count }, (_, index) => index);
  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root]!;
    let current = index;
    while (parent[current] !== current) {
      const next = parent[current]!;
      parent[current] = root;
      current = next;
    }
    return root;
  };
  const union = (left: number, right: number): void => {
    const leftRoot = find(left);
    const rightRoot = find(right);
    if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot;
  };
  const owners = new Map<string, number>();
  for (let index = 0; index < count; index += 1) {
    const message = messages[index]!;
    for (const key of messageIdentityKeys(message)) {
      const owner = owners.get(key);
      if (owner === undefined) owners.set(key, index);
      else union(index, owner);
    }
  }
  const groups = new Map<number, number[]>();
  for (let index = 0; index < count; index += 1) {
    const root = find(index);
    const group = groups.get(root);
    if (group) group.push(index);
    else groups.set(root, [index]);
  }
  const result: (BetaMessage | null)[] = [...messages];
  for (const indices of groups.values()) {
    if (indices.length <= 1) continue;
    let merged = messages[indices[0]!]!;
    for (let position = 1; position < indices.length; position += 1) {
      merged = mergeDuplicateMessages(merged, messages[indices[position]!]!);
    }
    result[indices[0]!] = merged;
    for (let position = 1; position < indices.length; position += 1) {
      result[indices[position]!] = null;
    }
  }
  return { result, changed: true };
}

/** Merge duplicate rows sharing an id, non-empty client id or remote id. */
export function dedupeMessages(
  messages: readonly BetaMessage[],
): BetaMessage[] {
  const { result, changed } = collapseDuplicateMessages(messages);
  if (!changed) return messages as BetaMessage[];
  return result.filter((message): message is BetaMessage => message !== null);
}

/** Normalize duplicates across every page without dropping distinct rows. */
export function dedupeMessagePages(data: MessagePages): MessagePages {
  const { result, changed } = collapseDuplicateMessages(allMessages(data));
  if (!changed) return data;
  let flatIndex = 0;
  const pages = data.pages.map((page) => {
    const messages: BetaMessage[] = [];
    for (let index = 0; index < page.messages.length; index += 1) {
      const item = result[flatIndex];
      flatIndex += 1;
      if (item) messages.push(item);
    }
    return { ...page, messages };
  });
  return { ...data, pages };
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
  if (isMessageTombstoned(message)) return rows;
  const index = rows.findIndex((row) => row.chat.id === message.chat_id);
  if (index === -1) return rows;

  const current = rows[index]!;
  const currentStamp = current.last_message?.timestamp ?? current.chat.last_message_at ?? "";
  const currentLast = current.last_message;
  const incomingClient = messageClientId(message);
  // The inbox preview can still point at the optimistic `local:*` row while
  // its saved echo arrives; same client_id means it is the same message.
  const sameAsLast = Boolean(
    currentLast &&
      (currentLast.id === message.id ||
        (incomingClient && messageClientId(currentLast) === incomingClient)),
  );
  const isNewest =
    sameAsLast || timeValue(message.timestamp) >= timeValue(currentStamp);
  // A replay of the same event must not count the unread twice.
  const alreadyCounted = sameAsLast;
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

  const mergedLast =
    sameAsLast && currentLast
      ? (() => {
          const mergedMedia = mergeMediaTranscription(
            currentLast.media,
            message.media,
          );
          const candidate: BetaMessage = {
            ...message,
            media: mergedMedia,
            transcript:
              messageTranscript(message) ??
              message.transcript ??
              currentLast.transcript ??
              null,
            transcript_language:
              message.transcript_language ??
              currentLast.transcript_language ??
              null,
          };
          const transcript = messageTranscript(candidate);
          return transcript ? { ...candidate, transcript } : candidate;
        })()
      : message;
  const next = [...rows];
  next[index] = {
    chat,
    last_message: sameAsLast
      ? mergedLast
      : muted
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

function insertMessageCore(data: MessagePages, message: BetaMessage): MessagePages {
  const incoming = message;
  const incomingClient = messageClientId(incoming);
  if (isMessageTombstoned(incoming)) {
    const drop = (item: BetaMessage) =>
      item.id === incoming.id ||
      (incomingClient !== null && messageClientId(item) === incomingClient);
    if (!allMessages(data).some(drop)) return data;
    return mapPages(data, (messages) => messages.filter((item) => !drop(item)));
  }

  // Reconcile in priority order: server id, client idempotency key, network
  // remote id when exposed, then a content match against a pending outgoing
  // `local:*` row (older servers that do not echo `client_id`).
  const exact = locateMessage(data, (item) => item.id === incoming.id);
  const byClient = incomingClient
    ? locateMessage(
        data,
        (item) => item.id !== incoming.id && messageClientId(item) === incomingClient,
      )
    : null;
  const byRemote = locateMessage(
    data,
    (item) => item.id !== incoming.id && sameMessageRemote(item, incoming),
  );
  const byGroup = locateMessage(
    data,
    (item) => item.id !== incoming.id && sameMediaGroupRole(item, incoming),
  );
  const syntheticMatch = locateMessage(
    data,
    (item) =>
      item.id !== incoming.id &&
      !isSyntheticNotificationId(incoming.id) &&
      isNotificationSyntheticRow(item) &&
      notificationSeedContentMatches(item, incoming),
  );
  const optimisticMatch = findCompatibleOptimistic(data, incoming);
  const primary =
    exact ?? byClient ?? byRemote ?? byGroup ?? syntheticMatch ?? optimisticMatch;
  if (!primary) {
    const first = data.pages[0];
    if (!first) {
      return {
        pages: [{ messages: [incoming], has_more: false, next_cursor: null }],
        pageParams: [null],
      };
    }
    const pages = [...data.pages];
    pages[0] = {
      ...first,
      messages: sortNewestFirst([...first.messages, incoming]),
    };
    return stripCaptionResiduals({ ...data, pages });
  }

  // Remove every row that represents the same message: the primary row, a
  // duplicate server id, a matching client id, a shared remote id, a matching
  // linked media-group half, and any matched optimistic placeholder (only one
  // survives, at the primary location).
  const removeIds = new Set<string>([primary.message.id]);
  if (incomingClient) {
    for (const item of allMessages(data)) {
      if (messageClientId(item) === incomingClient) removeIds.add(item.id);
    }
  }
  for (const item of allMessages(data)) {
    if (
      sameMessageRemote(item, incoming) ||
      sameMediaGroupRole(item, incoming)
    ) {
      removeIds.add(item.id);
    }
  }
  for (const row of [
    exact,
    byClient,
    byRemote,
    byGroup,
    syntheticMatch,
    optimisticMatch,
  ]) {
    if (row) removeIds.add(row.message.id);
  }

  const primaryIsOptimistic = isOptimisticId(primary.message.id);
  const reconciled: BetaMessage = primaryIsOptimistic
    ? carryLocalPending(
        {
          ...incoming,
          client_id:
            incoming.client_id ?? primary.message.client_id ?? undefined,
        },
        primary.message,
      )
    : mergeSavedMessage(primary.message, incoming);

  // Count how many rows before the primary in its page are removed so the
  // replacement lands in the same slot (keeping older pages in place).
  const primaryPage = data.pages[primary.pageIndex]!;
  let mappedIndex = primary.messageIndex;
  for (let index = 0; index < primary.messageIndex; index += 1) {
    if (removeIds.has(primaryPage.messages[index]!.id)) mappedIndex -= 1;
  }

  let placed = false;
  const pages = data.pages.map((page, pageIndex) => {
    const kept = page.messages.filter((item) => !removeIds.has(item.id));
    if (pageIndex === primary.pageIndex) {
      const at = Math.max(0, Math.min(mappedIndex, kept.length));
      kept.splice(at, 0, reconciled);
      placed = true;
    }
    if (pageIndex === primary.pageIndex || kept.length !== page.messages.length) {
      return { ...page, messages: sortNewestFirst(kept) };
    }
    return page;
  });

  if (!placed) {
    return insertMessageCore({ ...data, pages }, reconciled);
  }
  return stripCaptionResiduals({ ...data, pages });
}

/**
 * Insert/reconcile one message. Identity cleanup for the incoming message
 * (id/client_id/remote_id/media group) happens inside the core; full-history
 * duplicate normalization is only run on load/merge boundaries, not per WS
 * event, so large chats stay cheap.
 */
export function insertMessage(data: MessagePages, message: BetaMessage): MessagePages {
  return insertMessageCore(data, message);
}

function stripCaptionResiduals(data: MessagePages): MessagePages {
  let changed = false;
  const pages = data.pages.map((page) => {
    const messages = stripResidualMediaCaptions(page.messages);
    if (messages === page.messages) return page;
    changed = true;
    return { ...page, messages };
  });
  return changed ? { ...data, pages } : data;
}

export function replaceOptimistic(
  data: MessagePages,
  temporaryId: string,
  saved: BetaMessage,
): MessagePages {
  const temporary = locateMessage(data, (item) => item.id === temporaryId)?.message;
  const clientId =
    messageClientId(saved) ??
    (temporary ? messageClientId(temporary) : null) ??
    null;
  // Drop an optimistic placeholder first (if the WS echo already replaced it
  // this is a no-op), then upsert the latest saved payload. A saved server row
  // (for example failed-message retry by UUID) is upserted in place so
  // `insertMessage` merges with the forward-only receipt rule and keeps any
  // concurrent reads/reactions instead of deleting and reinserting an older
  // HTTP snapshot.
  const withoutTemporary =
    temporary && isOptimisticId(temporaryId)
      ? removeMessage(data, temporaryId)
      : data;
  const base: BetaMessage =
    clientId && !messageClientId(saved)
      ? { ...saved, client_id: clientId }
      : saved;
  const reconciled = temporary ? carryLocalPending(base, temporary) : base;
  return insertMessage(withoutTemporary, reconciled);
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

/**
 * Patch a row by id or idempotency key. Used by retry state transitions when
 * an echo may have swapped the row id mid-request.
 */
export function patchMessageInPlace(
  data: MessagePages,
  target: Pick<BetaMessage, "id" | "client_id">,
  patch: Partial<BetaMessage>,
  onlyStatuses?: readonly DeliveryStatus[],
): MessagePages {
  const clientId = messageClientId(target);
  let changed = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const messages = page.messages.map((message) => {
      if (onlyStatuses && !onlyStatuses.includes(message.status)) return message;
      const matches =
        message.id === target.id ||
        (clientId !== null && messageClientId(message) === clientId);
      if (!matches) return message;
      changed = true;
      pageChanged = true;
      return { ...message, ...patch };
    });
    return pageChanged ? { ...page, messages } : page;
  });
  return changed ? { ...data, pages } : data;
}

export function removeMessage(data: MessagePages, id: string): MessagePages {
  return mapPages(data, (messages) => messages.filter((message) => message.id !== id));
}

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

const ROUTINE_STATUS_ORDER: readonly DeliveryStatus[] = [
  "pending",
  "sent",
  "delivered",
  "read",
];

/**
 * Whether a status change should play the tick's short pulse.
 *
 * Routine delivery upgrades (pending → sent → delivered → read) replace the
 * glyph in place: a send often receives several receipts in a row, and pulsing
 * each one made the meta line blink clock → check → checks. Failed states also
 * stay still, both entering failure and recovering out of it; only a
 * non-routine non-failed transition (for example a step backwards) gets the
 * settling pulse.
 */
export function shouldPulseStatusChange(
  previous: DeliveryStatus,
  next: DeliveryStatus,
): boolean {
  if (previous === next) return false;
  if (previous === "failed" || next === "failed") return false;
  const from = ROUTINE_STATUS_ORDER.indexOf(previous);
  const to = ROUTINE_STATUS_ORDER.indexOf(next);
  if (from >= 0 && to > from) return false;
  return true;
}

export function canRetryMessage(
  message: Pick<BetaMessage, "id" | "direction" | "status" | "client_id">,
): boolean {
  if (message.direction !== "outgoing" || message.status !== "failed") {
    return false;
  }
  // An optimistic row is local-only; retrying it allocates a fresh client id.
  // A saved failed row needs its original idempotency key so the server finds
  // and claims the failed row instead of creating a second message. Server
  // internal rows (linked captions) carry reserved client ids the send API
  // refuses, so they are retried through their linked media row instead.
  if (isOptimisticId(message.id)) return true;
  const clientId = messageClientId(message);
  return clientId !== null && !isReservedClientId(clientId);
}

/**
 * Apply a receipt's status to the message log without losing a rejection. */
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
        const remoteId = reader.remote_id?.trim() ?? "";
        if (remoteId === "") continue;
        const row: MessageRead = {
          remote_id: remoteId,
          name: reader.name ?? null,
          read_at: reader.read_at,
        };
        const index = rows.findIndex(
          (existing) => existing.remote_id === row.remote_id,
        );
        if (index < 0) {
          rows = [...rows, row];
          continue;
        }
        const existing = rows[index]!;
        const existingAt = timeValue(existing.read_at);
        const rowAt = timeValue(row.read_at);
        if (rowAt > existingAt) {
          rows = rows.map((current, i) =>
            i === index
              ? {
                  ...row,
                  // A newer receipt without a resolved name must not erase the
                  // one already shown.
                  name: row.name ?? current.name ?? null,
                }
              : current,
          );
        } else if (!existing.name && row.name) {
          rows = rows.map((current, i) =>
            i === index ? { ...current, name: row.name } : current,
          );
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
  let next = dedupeMessagePages(data);
  if (incoming.length === 0) return next;
  for (const message of incoming) next = insertMessage(next, message);
  return next;
}

/** How long a cached row may be missing from a fetched page before dropping it. */
export const PRESERVE_RECENT_WINDOW_MS = 5 * 60_000;

function isRecentRow(message: BetaMessage, now: number): boolean {
  const at = timeValue(message.timestamp);
  if (!Number.isFinite(new Date(message.timestamp).getTime())) return false;
  return Math.abs(now - at) <= PRESERVE_RECENT_WINDOW_MS;
}

function shouldPreserveCachedRow(message: BetaMessage, now: number): boolean {
  if (isOptimisticId(message.id)) return true;
  if (message.status === "pending" || message.status === "failed") return true;
  if (messageClientId(message) !== null) return true;
  return isRecentRow(message, now);
}

/**
 * Keep cached rows the first server page does not know about yet, so an
 * in-flight initial load/refetch cannot wipe a bubble that was just sent or
 * reconciled onto a server id before the page caught up (`local:*` rows,
 * pending/failed sends, and recent or keyed saved rows). Rows the page already
 * contains by id/client_id supersede cached copies, matching `insertMessage`.
 */
export function preserveOptimisticOnPage(
  page: BetaMessagePageData,
  cached: MessagePages | undefined,
  now: number = Date.now(),
): BetaMessagePageData {
  const visible = page.messages.filter((message) => !isMessageTombstoned(message));
  const normalized = dedupeMessages(visible);
  const filteredPage =
    visible.length === page.messages.length && normalized === visible
      ? page
      : { ...page, messages: normalized };
  if (!cached) return filteredPage;
  const candidates = dedupeMessages(
    cached.pages.flatMap((entry, pageIndex) =>
      pageIndex === 0
        ? entry.messages
        : entry.messages.filter((message) => isOptimisticId(message.id)),
    ),
  );
  const covered = (message: BetaMessage, saved: BetaMessage): boolean => {
    if (saved.id === message.id) return true;
    const clientId = messageClientId(message);
    if (clientId !== null && messageClientId(saved) === clientId) return true;
    if (sameMessageRemote(message, saved)) return true;
    return (
      isNotificationSyntheticRow(message) &&
      notificationSeedContentMatches(message, saved)
    );
  };
  const preserved: BetaMessage[] = [];
  for (const candidate of candidates) {
    if (isMessageTombstoned(candidate)) continue;
    if (!shouldPreserveCachedRow(candidate, now)) continue;
    if (filteredPage.messages.some((saved) => covered(candidate, saved))) continue;
    if (preserved.some((kept) => covered(candidate, kept))) continue;
    preserved.push(candidate);
  }
  if (preserved.length === 0) return filteredPage;
  return {
    ...filteredPage,
    messages: dedupeMessages(
      sortNewestFirst([...filteredPage.messages, ...preserved]),
    ),
  };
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
  // A notification seed or placeholder media card is not canonical, even when
  // its timestamp already equals the chat row: force one head refresh so the
  // server row replaces the placeholder with the real media ref. Scan every
  // cached page/row: a newer canonical message can sit above an older seed.
  if (needsCanonicalHeadHeal(data)) return true;
  const cached = newestMessage(data);
  if (cached === null) return knownAt >= 0;
  if (knownAt < 0) return false;
  return timeValue(cached.timestamp) < knownAt;
}
