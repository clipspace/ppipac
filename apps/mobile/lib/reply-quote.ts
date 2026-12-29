/**
 * Reply-quote previews, snapshots and lazy context resolution.
 *
 * The message list only ships the newest page, so a reply can point at a
 * target far outside the loaded history. The server hydrates `Message.reply`
 * in bulk (including the bridge `quoted_snapshot` fallback and redaction for
 * deleted/view-once targets); for older servers and already cached rows this
 * module builds the same preview locally and fetches only missing targets
 * lazily through `/messages/:id/context` with bounded concurrency.
 */

import { isApiError } from "@ppipac/client-core";
import type {
  Direction,
  MediaKind,
  MessageKind,
  MessageReplyMedia,
  MessageReplyPreview,
} from "@ppipac/contracts";

import {
  isWhatsAppPlaceholder,
  mediaKindLabel,
  messageSnippet,
} from "./format";
import { translateCurrent } from "./i18n/locales";
import { mentionSnippet } from "./mentions";
import { senderLabel, type SenderContext } from "./sender-label";
import type { BetaMessage } from "./types";

const DIRECTIONS: ReadonlySet<string> = new Set<Direction>([
  "incoming",
  "outgoing",
]);

const MESSAGE_KINDS: ReadonlySet<string> = new Set<MessageKind>([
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
]);

const MEDIA_KINDS: ReadonlySet<string> = new Set<MediaKind>([
  "image",
  "video",
  "audio",
  "document",
  "sticker",
]);

function cleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function normalizeMedia(input: unknown): MessageReplyMedia | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const kind = cleanString(record.kind);
  if (kind === null || !MEDIA_KINDS.has(kind)) return null;
  const media: MessageReplyMedia = { kind: kind as MediaKind };
  const mime = record.mime_type;
  if (typeof mime === "string") media.mime_type = mime;
  else if (mime === null) media.mime_type = null;
  const width = cleanNumber(record.width);
  if (width !== null) media.width = width;
  const height = cleanNumber(record.height);
  if (height !== null) media.height = height;
  return media;
}

/**
 * Validate and bound a server/cache reply preview. Deleted previews are
 * reduced to `{ id, deleted: true, created_at }` so malformed payloads can
 * never smuggle deleted content through the quote block.
 */
export function normalizeReplyPreview(
  input: unknown,
): MessageReplyPreview | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const id = cleanString(record.id);
  const createdAt = cleanString(record.created_at);
  if (record.deleted === true) {
    return {
      id,
      deleted: true,
      ...(createdAt !== null ? { created_at: createdAt } : {}),
    };
  }
  const directionValue = cleanString(record.direction);
  const direction =
    directionValue !== null && DIRECTIONS.has(directionValue)
      ? (directionValue as Direction)
      : null;
  const senderId = cleanString(record.sender_id);
  const senderName = cleanString(record.sender_name);
  const kindValue = cleanString(record.kind);
  const kind =
    kindValue !== null && MESSAGE_KINDS.has(kindValue)
      ? (kindValue as MessageKind)
      : null;
  const text = cleanString(record.text);
  const media = normalizeMedia(record.media);
  if (
    id === null &&
    direction === null &&
    senderId === null &&
    senderName === null &&
    kind === null &&
    text === null &&
    media === null &&
    createdAt === null
  ) {
    return null;
  }
  return {
    id,
    direction,
    sender_id: senderId,
    sender_name: senderName,
    kind,
    text,
    media,
    deleted: false,
    ...(createdAt !== null ? { created_at: createdAt } : {}),
  };
}

function serverViewOnceLabel(kind: MessageKind | null): string {
  switch (kind) {
    case "image":
      return "View-once photo";
    case "video":
      return "View-once video";
    case "audio":
    case "voice":
      return "View-once audio";
    default:
      return "View-once media";
  }
}

function normalizeSnapshotMedia(
  kindValue: string | null,
  mimeValue: string | null,
): MessageReplyMedia | null {
  if (kindValue === null || !MEDIA_KINDS.has(kindValue)) return null;
  return {
    kind: kindValue as MediaKind,
    ...(mimeValue !== null ? { mime_type: mimeValue } : {}),
  };
}

/**
 * Build a reply preview from the bridge's `raw_metadata.quoted_snapshot`.
 * Mirrors the server hydration fallback for older servers and cached rows:
 * deleted/view-once snapshots never expose content.
 */
export function replyPreviewFromSnapshot(
  input: unknown,
): MessageReplyPreview | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const deleted = record.deleted === true;
  if (deleted) return { id: null, deleted: true };
  const senderId = cleanString(record.sender_remote_id);
  const senderName = cleanString(record.sender_name);
  const kindValue = cleanString(record.kind);
  const kind =
    kindValue !== null && MESSAGE_KINDS.has(kindValue)
      ? (kindValue as MessageKind)
      : null;
  const mediaKindValue = cleanString(record.media_kind);
  const mediaMime = cleanString(record.media_mime_type);
  const viewOnce = record.view_once === true;
  const text = viewOnce ? serverViewOnceLabel(kind) : cleanString(record.text_snippet);
  const media = viewOnce
    ? null
    : normalizeSnapshotMedia(mediaKindValue, mediaMime);
  if (
    senderId === null &&
    senderName === null &&
    kind === null &&
    text === null &&
    media === null
  ) {
    return null;
  }
  return {
    id: null,
    direction: null,
    sender_id: senderId,
    sender_name: senderName,
    kind,
    text,
    media,
    deleted: false,
  };
}

/** The same preview from a message's `raw_metadata` envelope. */
export function replyPreviewFromQuotedSnapshot(
  rawMetadata: unknown,
): MessageReplyPreview | null {
  if (!rawMetadata || typeof rawMetadata !== "object") return null;
  const snapshot = (rawMetadata as Record<string, unknown>).quoted_snapshot;
  return snapshot === undefined ? null : replyPreviewFromSnapshot(snapshot);
}

/**
 * The best available preview for a message: the server-hydrated `reply`
 * first, then the bridge `quoted_snapshot` stored in `raw_metadata`.
 */
export function replyPreviewForMessage(
  message: Pick<BetaMessage, "reply" | "raw_metadata">,
): MessageReplyPreview | null {
  return (
    normalizeReplyPreview(message.reply) ??
    replyPreviewFromQuotedSnapshot(message.raw_metadata)
  );
}

/**
 * ids of quoted targets that need a lazy context lookup: the message has no
 * hydrated preview, no legacy snapshot, and the target is not in the loaded
 * page. Deduplicated and newest-message order preserved.
 */
export function collectMissingReplyTargets(
  messages: readonly BetaMessage[],
  loaded: ReadonlyMap<string, BetaMessage>,
): string[] {
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const message of messages) {
    const targetId = cleanString(message.reply_to);
    if (targetId === null || targetId.startsWith("local:")) continue;
    if (replyPreviewForMessage(message) !== null) continue;
    if (loaded.has(targetId)) continue;
    if (seen.has(targetId)) continue;
    seen.add(targetId);
    missing.push(targetId);
  }
  return missing;
}

function previewKindMedia(kind: MessageKind | null): MediaKind | null {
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

function mediaLabelFor(
  mediaKind: MediaKind,
  messageKind: MessageKind | null,
): string {
  if (messageKind === "voice") return translateCurrent("composer.voiceNote");
  return mediaKindLabel(mediaKind);
}

function kindLabel(kind: MessageKind | null): string {
  const media = previewKindMedia(kind);
  if (media !== null) return mediaLabelFor(media, kind);
  if (kind === "poll") return translateCurrent("composer.poll");
  return translateCurrent("format.messageFallback");
}

const SERVER_VIEW_ONCE_LABEL =
  /^view-once (photo|video|audio|document|sticker|media)$/i;

/**
 * Localize the server's neutral view-once label. The server sends an English
 * label ("View-once photo") without a flag, so an exact label match on a
 * media-less preview is the only way to translate it without exposing content.
 */
function localizedViewOnceLabel(
  preview: MessageReplyPreview,
): string | null {
  if (preview.media) return null;
  const text = preview.text?.trim() ?? "";
  const match = SERVER_VIEW_ONCE_LABEL.exec(text);
  if (!match) return null;
  const kind = match[1]!.toLowerCase();
  if (kind === "media") return translateCurrent("format.viewOnceGeneric");
  const mediaKind: MediaKind | null =
    kind === "photo" ? "image" : (kind as MediaKind);
  if (mediaKind === null || !MEDIA_KINDS.has(mediaKind)) {
    return translateCurrent("format.viewOnceGeneric");
  }
  return translateCurrent("format.viewOnceMedia", {
    kind: mediaKindLabel(mediaKind).toLowerCase(),
  });
}

function previewSnippet(
  preview: MessageReplyPreview,
  mentionNames?: ReadonlyMap<string, string>,
): string {
  if (preview.deleted) return translateCurrent("chat.action.deletedMessage");
  const viewOnce = localizedViewOnceLabel(preview);
  if (viewOnce !== null) return viewOnce;
  const text = preview.text?.trim() ?? "";
  if (text !== "") {
    if (isWhatsAppPlaceholder(text)) {
      return translateCurrent("format.messageNotArrived");
    }
    return mentionSnippet(text, mentionNames);
  }
  if (preview.media) {
    return mediaLabelFor(preview.media.kind, preview.kind ?? null);
  }
  return kindLabel(preview.kind ?? null);
}

function targetSnippet(
  target: BetaMessage,
  mentionNames?: ReadonlyMap<string, string>,
): string {
  if (target.deleted) return translateCurrent("chat.action.deletedMessage");
  if (target.view_once) {
    const snippet = messageSnippet(target);
    if (snippet) return snippet;
  }
  const text = target.text?.trim() ?? "";
  if (text !== "") {
    if (isWhatsAppPlaceholder(text)) {
      return translateCurrent("format.messageNotArrived");
    }
    return mentionSnippet(text, mentionNames);
  }
  if (target.media) {
    return mediaLabelFor(target.media.kind, target.kind);
  }
  if (target.poll) return messageSnippet(target);
  const kindSnippet = kindLabel(target.kind);
  if (kindSnippet !== translateCurrent("format.messageFallback")) {
    return kindSnippet;
  }
  return messageSnippet(target) || translateCurrent("format.messageFallback");
}

function previewAuthor(
  preview: MessageReplyPreview,
  senderContext: SenderContext,
  selfIds?: readonly string[],
  userId?: string | null,
): string {
  const senderId = preview.sender_id?.trim() ?? "";
  const hasIdentity =
    preview.direction != null ||
    senderId !== "" ||
    (preview.sender_name?.trim() ?? "") !== "";
  if (preview.deleted && !hasIdentity) {
    return translateCurrent("message.earlierMessage");
  }
  let direction: Direction | null | undefined = preview.direction;
  if (direction == null) {
    const ownIds = new Set<string>();
    if (userId) ownIds.add(userId);
    for (const id of selfIds ?? []) ownIds.add(id);
    direction = senderId !== "" && ownIds.has(senderId) ? "outgoing" : "incoming";
  }
  if (direction === "outgoing") return translateCurrent("chat.you");
  const proxy = {
    direction,
    sender_id: senderId,
    sender_name: preview.sender_name ?? null,
  } as BetaMessage;
  return senderLabel(proxy, senderContext);
}

export interface ReplyQuoteView {
  author: string;
  snippet: string;
  quotedHasMedia: boolean;
  state: "ready" | "loading" | "unavailable";
  deleted: boolean;
}

export interface ReplyQuoteInput {
  message: Pick<BetaMessage, "reply_to" | "reply" | "raw_metadata">;
  /** Loaded target or lazily resolved context target, when available. */
  target?: BetaMessage | null;
  /** True only after the lazy context lookup terminally failed. */
  targetUnavailable?: boolean;
  senderContext: SenderContext;
  mentionNames?: ReadonlyMap<string, string>;
  selfIds?: readonly string[];
  userId?: string | null;
}

/**
 * What the quote block inside a reply bubble should show.
 *
 * Priority: the hydrated/snapshot reply preview (redaction-safe, works without
 * the target page), then a loaded/lazily fetched target, then a subtle
 * loading state, and only when lookup truly failed an honest unavailable
 * placeholder.
 */
export function resolveReplyQuote({
  message,
  target = null,
  targetUnavailable = false,
  senderContext,
  mentionNames,
  selfIds,
  userId,
}: ReplyQuoteInput): ReplyQuoteView | null {
  const preview = replyPreviewForMessage(message);
  const hasQuote = Boolean(message.reply_to || preview);
  if (!hasQuote) return null;
  if (preview) {
    return {
      author: previewAuthor(preview, senderContext, selfIds, userId),
      snippet: previewSnippet(preview, mentionNames),
      quotedHasMedia: Boolean(preview.media),
      state: "ready",
      deleted: preview.deleted,
    };
  }
  if (target) {
    return {
      author:
        target.direction === "outgoing"
          ? translateCurrent("chat.you")
          : senderLabel(target, senderContext),
      snippet: targetSnippet(target, mentionNames),
      quotedHasMedia: Boolean(target.media),
      state: "ready",
      deleted: target.deleted,
    };
  }
  if (targetUnavailable) {
    return {
      author: translateCurrent("message.earlierMessage"),
      snippet: translateCurrent("message.replyOutsideHistory"),
      quotedHasMedia: false,
      state: "unavailable",
      deleted: false,
    };
  }
  return {
    author: translateCurrent("message.earlierMessage"),
    snippet: "…",
    quotedHasMedia: false,
    state: "loading",
    deleted: false,
  };
}

/* -------------------------------------------------------------------------- */
/* Lazy context resolution queue                                              */
/* -------------------------------------------------------------------------- */

export const REPLY_CONTEXT_CONCURRENCY = 2;
export const REPLY_CONTEXT_MAX_ATTEMPTS = 2;
export const REPLY_CONTEXT_RETRY_BASE_MS = 1000;

export type ReplyContextStatus = "loading" | "ready" | "unavailable";

export interface ReplyContextEntry {
  status: ReplyContextStatus;
  target: BetaMessage | null;
  attempts: number;
  nextAttemptAt: number | null;
}

export type FetchReplyContext = (
  messageId: string,
) => Promise<BetaMessage | null | undefined>;

export interface ReplyContextResolverOptions {
  concurrency?: number;
  maxAttempts?: number;
  retryBaseMs?: number;
  isRetryable?: (error: unknown) => boolean;
  now?: () => number;
}

/** 4xx answers are terminal; network, timeout, 429 and 5xx are retried once. */
export function isReplyContextRetryableError(error: unknown): boolean {
  if (!isApiError(error)) return true;
  if (error.status === 0 || error.status === 408 || error.status === 429) {
    return true;
  }
  return error.status >= 500;
}

const EMPTY_ENTRIES: ReadonlyMap<string, ReplyContextEntry> = new Map();

function queueKey(chatId: string, id: string): string {
  return `${chatId}\u0000${id}`;
}

/**
 * Per-chat lazy lookup cache with a bounded, deduplicated fetch queue.
 * Targets stay in this side map and are never inserted into the paged message
 * list or its ordering; when a target later arrives in the loaded page the
 * renderer prefers the loaded row.
 */
export class ReplyContextResolver {
  private readonly chats = new Map<string, Map<string, ReplyContextEntry>>();
  private readonly queue: Array<{ chatId: string; id: string }> = [];
  private readonly queuedKeys = new Set<string>();
  private readonly inFlightKeys = new Set<string>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly listeners = new Set<(chatId: string) => void>();
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly retryBaseMs: number;
  private readonly isRetryable: (error: unknown) => boolean;
  private readonly now: () => number;

  constructor(
    private readonly fetchContext: FetchReplyContext,
    options: ReplyContextResolverOptions = {},
  ) {
    this.concurrency = Math.max(1, options.concurrency ?? REPLY_CONTEXT_CONCURRENCY);
    this.maxAttempts = Math.max(1, options.maxAttempts ?? REPLY_CONTEXT_MAX_ATTEMPTS);
    this.retryBaseMs = Math.max(0, options.retryBaseMs ?? REPLY_CONTEXT_RETRY_BASE_MS);
    this.isRetryable = options.isRetryable ?? isReplyContextRetryableError;
    this.now = options.now ?? Date.now;
  }

  subscribe(listener: (chatId: string) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getEntry(chatId: string, id: string): ReplyContextEntry | undefined {
    return this.chats.get(chatId)?.get(id);
  }

  getChatEntries(chatId: string): ReadonlyMap<string, ReplyContextEntry> {
    return this.chats.get(chatId) ?? EMPTY_ENTRIES;
  }

  /** Request lookups for missing quoted target ids in one chat. */
  request(chatId: string, ids: readonly string[]): void {
    if (!chatId) return;
    const now = this.now();
    let changed = false;
    let chat = this.chats.get(chatId);
    for (const raw of ids) {
      const id = raw.trim();
      if (id === "") continue;
      if (!chat) {
        chat = new Map();
        this.chats.set(chatId, chat);
      }
      const existing = chat.get(id);
      if (!existing) {
        chat.set(id, {
          status: "loading",
          target: null,
          attempts: 0,
          nextAttemptAt: null,
        });
        this.enqueue(chatId, id);
        changed = true;
        continue;
      }
      if (existing.status !== "loading") continue;
      const key = queueKey(chatId, id);
      if (
        this.queuedKeys.has(key) ||
        this.inFlightKeys.has(key) ||
        this.timers.has(key)
      ) {
        continue;
      }
      if (existing.nextAttemptAt !== null && existing.nextAttemptAt > now) {
        continue;
      }
      existing.nextAttemptAt = null;
      this.enqueue(chatId, id);
    }
    if (changed) this.notify(chatId);
  }

  /** Drop every cached entry, queued item and retry timer (tests/logout). */
  reset(): void {
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    this.queue.length = 0;
    this.queuedKeys.clear();
    this.inFlightKeys.clear();
    this.chats.clear();
  }

  private enqueue(chatId: string, id: string): void {
    const key = queueKey(chatId, id);
    if (this.queuedKeys.has(key) || this.inFlightKeys.has(key)) return;
    this.queuedKeys.add(key);
    this.queue.push({ chatId, id });
    this.pump();
  }

  private pump(): void {
    while (this.inFlightKeys.size < this.concurrency && this.queue.length > 0) {
      const item = this.queue.shift()!;
      const key = queueKey(item.chatId, item.id);
      this.queuedKeys.delete(key);
      if (this.inFlightKeys.has(key)) continue;
      const entry = this.chats.get(item.chatId)?.get(item.id);
      if (!entry || entry.status !== "loading") continue;
      this.inFlightKeys.add(key);
      void this.run(item.chatId, item.id, key).finally(() => {
        this.inFlightKeys.delete(key);
        this.pump();
      });
    }
  }

  private async run(chatId: string, id: string, key: string): Promise<void> {
    const entry = this.chats.get(chatId)?.get(id);
    if (!entry || entry.status !== "loading") return;
    entry.attempts += 1;
    try {
      const target = await this.fetchContext(id);
      const current = this.chats.get(chatId)?.get(id);
      if (current !== entry) return;
      if (!target) {
        entry.status = "unavailable";
        entry.target = null;
        entry.nextAttemptAt = null;
        this.notify(chatId);
        return;
      }
      entry.status = "ready";
      entry.target = target;
      entry.nextAttemptAt = null;
      this.notify(chatId);
    } catch (error) {
      const current = this.chats.get(chatId)?.get(id);
      if (current !== entry) return;
      if (this.isRetryable(error) && entry.attempts < this.maxAttempts) {
        const delay = this.retryBaseMs * 2 ** (entry.attempts - 1);
        entry.status = "loading";
        entry.nextAttemptAt = this.now() + delay;
        const timer = setTimeout(() => {
          this.timers.delete(key);
          const retryEntry = this.chats.get(chatId)?.get(id);
          if (retryEntry !== entry || retryEntry.status !== "loading") return;
          retryEntry.nextAttemptAt = null;
          this.enqueue(chatId, id);
        }, delay);
        (timer as { unref?: () => void }).unref?.();
        this.timers.set(key, timer);
        return;
      }
      entry.status = "unavailable";
      entry.target = null;
      entry.nextAttemptAt = null;
      this.notify(chatId);
    }
  }

  private notify(chatId: string): void {
    for (const listener of this.listeners) listener(chatId);
  }
}
