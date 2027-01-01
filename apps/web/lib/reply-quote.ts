/**
 * Reply-quote previews, snapshots and bounded context collection.
 *
 * Mirrors the mobile helper: the server may hydrate `Message.reply`, older
 * servers/bridges only leave `raw_metadata.quoted_snapshot`, and the target
 * itself may live outside the loaded page. Deleted and view-once targets are
 * always reduced to a neutral label, text snippets stay bounded, and the
 * resolved quote exposes enough state for the web bubble and tests.
 */

import type {
  Direction,
  MediaKind,
  Message,
  MessageKind,
  MessageReplyMedia,
  MessageReplyPreview,
} from "@ppipac/contracts";

import { mediaKindLabel, messageKindLabel, truncate } from "@/lib/format";
import {
  canonicalPrivateReplySnippet,
  parsePrivateReplySnapshot,
  privateReplyAuthorLabel,
  privateReplyPreviewFields,
  privateReplyPreviewFromSnapshot,
  privateReplySnippetFields,
  privateReplySnippetKind,
  privateReplySnapshotForMessage,
  type PrivateReplySnippetKind,
  type ReplyPreviewWithPrivate,
} from "@/lib/private-reply";

export const REPLY_TEXT_MAX = 140;

export type ReplyQuoteState = "ready" | "loading" | "unavailable";

export interface ReplyQuote {
  /** Display name for the quoted author, or empty when redacted/neutral. */
  author: string;
  snippet: string;
  timestamp: string | null;
  /** Loaded local id to jump to, or null when the target is not reachable. */
  targetId: string | null;
  deleted: boolean;
  /** True for the loading/unavailable "earlier message" placeholders. */
  pending: boolean;
  /** Explicit state: ready, loading, or terminally unavailable. */
  state: ReplyQuoteState;
  /** True when the quoted preview/target carries media metadata. */
  quotedHasMedia: boolean;
  /** Structured fields used to localize snippet placeholders and icons. */
  snippetKind: PrivateReplySnippetKind;
  kind: MessageKind | null;
  mediaKind: MediaKind | null;
  viewOnce: boolean;
  /** Native cross-chat private reply metadata, when hydrated. */
  privateReply: boolean;
  sourceChatId: string | null;
  sourceMessageId: string | null;
  sourceRemoteId: string | null;
  groupTitle: string | null;
  targetChatId: string | null;
  crossChat: boolean;
}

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

const WHATSAPP_PLACEHOLDER_TEXTS = new Set([
  "waiting for this message. this may take a while. learn more.",
  "waiting for this message. this may take a while.",
]);

const SERVER_VIEW_ONCE_LABEL =
  /^view-once (photo|video|audio|document|sticker|media)$/i;

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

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
): ReplyPreviewWithPrivate | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const id = cleanString(record.id);
  const createdAt = cleanString(record.created_at);
  const privateMeta = parsePrivateReplySnapshot(record);
  if (record.deleted === true || privateMeta?.source_deleted === true) {
    const base: ReplyPreviewWithPrivate = {
      id,
      deleted: true,
      ...(createdAt !== null ? { created_at: createdAt } : {}),
    };
    if (privateMeta) {
      Object.assign(
        base,
        privateReplyPreviewFields(privateMeta, { deleted: true }),
      );
    }
    return base;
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
      : privateMeta?.source_kind ?? null;
  const privateViewOnce = privateMeta?.source_view_once === true;
  const text = privateViewOnce
    ? viewOnceLabel(
        privateMeta?.source_kind ?? privateMeta?.source_media_kind ?? kind,
      )
    : cleanString(record.text);
  const media = privateViewOnce ? null : normalizeMedia(record.media);
  if (
    id === null &&
    direction === null &&
    senderId === null &&
    senderName === null &&
    kind === null &&
    text === null &&
    media === null &&
    createdAt === null &&
    privateMeta === null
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
    ...(privateMeta ? privateReplyPreviewFields(privateMeta) : {}),
  };
}

function viewOnceLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "image":
      return "View-once photo";
    case "video":
      return "View-once video";
    case "audio":
    case "voice":
      return "View-once audio";
    case "document":
      return "View-once document";
    case "sticker":
      return "View-once sticker";
    default:
      return "View-once media";
  }
}

function localizedViewOnceLabel(text: string): string | null {
  const match = SERVER_VIEW_ONCE_LABEL.exec(text.trim());
  if (!match) return null;
  const kind = (match[1] ?? "media").toLowerCase();
  if (kind === "media") return "View-once media";
  if (kind === "photo") return "View-once photo";
  return `View-once ${kind}`;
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
): ReplyPreviewWithPrivate | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const privateMeta = parsePrivateReplySnapshot(record);
  const deleted = record.deleted === true;
  if (deleted) {
    return {
      id: null,
      deleted: true,
      ...(privateMeta
        ? privateReplyPreviewFields(privateMeta, { deleted: true })
        : {}),
    };
  }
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
  const text = viewOnce
    ? viewOnceLabel(kind)
    : cleanString(record.text_snippet);
  const media = viewOnce
    ? null
    : normalizeSnapshotMedia(mediaKindValue, mediaMime);
  if (
    senderId === null &&
    senderName === null &&
    kind === null &&
    text === null &&
    media === null &&
    privateMeta === null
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
    ...(privateMeta ? privateReplyPreviewFields(privateMeta) : {}),
  };
}

/** The same preview from a message's `raw_metadata` envelope. */
export function replyPreviewFromQuotedSnapshot(
  rawMetadata: unknown,
): ReplyPreviewWithPrivate | null {
  if (!rawMetadata || typeof rawMetadata !== "object" || Array.isArray(rawMetadata)) {
    return null;
  }
  const snapshot = (rawMetadata as Record<string, unknown>).quoted_snapshot;
  return snapshot === undefined ? null : replyPreviewFromSnapshot(snapshot);
}

function storedSenderName(message: Message): string | null {
  const direct = cleanText(message.sender_name);
  if (direct) return direct;
  const metadata = message.raw_metadata;
  if (metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
    return cleanString((metadata as Record<string, unknown>).sender_name);
  }
  return null;
}

/**
 * The best available preview for a message: the server-hydrated `reply`
 * first, then the bridge `quoted_snapshot` stored in `raw_metadata`.
 */
export function replyPreviewForMessage(
  message: Pick<Message, "reply" | "raw_metadata">,
): ReplyPreviewWithPrivate | null {
  const hydrated = normalizeReplyPreview(message.reply);
  if (hydrated) return hydrated;
  const privateMeta = parsePrivateReplySnapshot(message.raw_metadata);
  if (privateMeta) return privateReplyPreviewFromSnapshot(privateMeta);
  return replyPreviewFromQuotedSnapshot(message.raw_metadata);
}

/**
 * Build the same bounded, redacted preview the server sends, for targets that
 * are already loaded in the client (optimistic sends, or older servers that do
 * not hydrate `reply`).
 */
export function replyPreviewFromMessage(message: Message): MessageReplyPreview {
  if (message.deleted) {
    return {
      id: message.id,
      deleted: true,
      created_at: message.timestamp,
    };
  }
  const senderName = storedSenderName(message);
  if (message.view_once) {
    return {
      id: message.id,
      direction: message.direction,
      sender_id: message.sender_id || null,
      sender_name: senderName,
      kind: message.kind,
      text: viewOnceLabel(message.kind),
      media: null,
      deleted: false,
      created_at: message.timestamp,
    };
  }
  const text = cleanText(message.text);
  let media: MessageReplyMedia | null = null;
  if (message.media) {
    media = {
      kind: message.media.kind,
      mime_type: message.media.mime_type ?? null,
      width: message.media.width ?? null,
      height: message.media.height ?? null,
    };
  }
  return {
    id: message.id,
    direction: message.direction,
    sender_id: message.sender_id || null,
    sender_name: senderName,
    kind: message.kind,
    text: text ? truncate(text.replace(/\s+/g, " "), REPLY_TEXT_MAX) : null,
    media,
    deleted: false,
    created_at: message.timestamp,
  };
}

function collapseSnippetText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isWhatsAppPlaceholder(text: string): boolean {
  const normalized = collapseSnippetText(text).toLowerCase();
  return WHATSAPP_PLACEHOLDER_TEXTS.has(normalized);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Resolve persisted `@token` mention refs to their display names. */
function resolveMentionRefs(
  text: string,
  mentions: ReadonlyArray<{ token: string; name: string }> | null | undefined,
): string {
  if (!mentions || mentions.length === 0) return text;
  let result = text;
  for (const mention of mentions) {
    const token = mention.token.trim().replace(/^@+/, "");
    const name = mention.name.trim().replace(/^@+/, "");
    if (!token || !name) continue;
    const pattern = new RegExp(
      `(^|[^\\p{L}\\p{N}_@/])@${escapeRegExp(token)}(?![\\p{L}\\p{N}_-])`,
      "gu",
    );
    result = result.replace(pattern, (_match, prefix: string) => `${prefix}@${name}`);
  }
  return result;
}

function kindLabel(kind: string | null | undefined): string {
  if (!kind) return "Message";
  if (kind === "poll") return "Poll";
  if (!MESSAGE_KINDS.has(kind)) return "Message";
  return messageKindLabel(kind as Parameters<typeof messageKindLabel>[0]);
}

function mediaLabel(kind: MediaKind, messageKind?: string | null): string {
  if (messageKind === "voice") return "Voice note";
  return mediaKindLabel(kind);
}

interface AuthorContext {
  chatTitle: string;
  currentUserId: string;
  selfIds?: readonly string[];
  senderNames?: ReadonlyMap<string, string>;
}

function replyAuthor(
  preview: MessageReplyPreview,
  context: AuthorContext,
): string {
  const senderId = cleanText(preview.sender_id) ?? "";
  const senderName = cleanText(preview.sender_name);
  const hasIdentity =
    preview.direction != null || senderId !== "" || senderName !== null;
  if (preview.deleted && !hasIdentity) return "Earlier message";
  let direction: Direction | null | undefined = preview.direction;
  if (direction == null) {
    const ownIds = new Set<string>();
    if (context.currentUserId) ownIds.add(context.currentUserId);
    for (const id of context.selfIds ?? []) {
      if (id) ownIds.add(id);
    }
    direction = senderId !== "" && ownIds.has(senderId) ? "outgoing" : "incoming";
  }
  if (direction === "outgoing") return "You";
  const known = senderId ? cleanText(context.senderNames?.get(senderId)) : null;
  return known ?? senderName ?? context.chatTitle;
}

function replySnippet(
  preview: MessageReplyPreview,
  mentions?: ReadonlyArray<{ token: string; name: string }> | null,
): string {
  if (preview.deleted) return "Message deleted";
  const text = cleanText(preview.text);
  if (text) {
    if (!preview.media) {
      const viewOnce = localizedViewOnceLabel(text);
      if (viewOnce) return viewOnce;
    }
    if (isWhatsAppPlaceholder(text)) return "Message hasn't arrived";
    return truncate(
      resolveMentionRefs(collapseSnippetText(text), mentions),
      REPLY_TEXT_MAX,
    );
  }
  if (preview.media) return mediaLabel(preview.media.kind, preview.kind);
  if (preview.kind) return kindLabel(preview.kind);
  return "Message";
}

function targetSnippet(
  target: Message,
  mentions?: ReadonlyArray<{ token: string; name: string }> | null,
): string {
  if (target.deleted) return "Message deleted";
  if (target.view_once) return viewOnceLabel(target.kind);
  const text = cleanText(target.text);
  if (text) {
    if (isWhatsAppPlaceholder(text)) return "Message hasn't arrived";
    return truncate(
      resolveMentionRefs(
        collapseSnippetText(text),
        mentions ?? target.mentions ?? null,
      ),
      REPLY_TEXT_MAX,
    );
  }
  if (target.media) return mediaLabel(target.media.kind, target.kind);
  if (target.poll) {
    return `Poll: ${truncate(collapseSnippetText(target.poll.question ?? ""), 120)}`;
  }
  if (target.kind && kindLabel(target.kind) !== "Message") {
    return kindLabel(target.kind);
  }
  return cleanText(messageKindLabel(target.kind)) ?? "Message";
}

export interface ResolveReplyQuoteOptions {
  chatTitle: string;
  currentUserId?: string;
  /** Additional own ids (network/remote actor ids) recognized as "You". */
  selfIds?: readonly string[];
  /** Sender id → display name map, used for quoted authors. */
  senderNames?: ReadonlyMap<string, string>;
  /** Target found in the loaded message page, if any. */
  loadedMessage?: Message | null;
  /** Target loaded separately through the context endpoint, if any. */
  contextMessage?: Message | null;
  /** True only after the lazy context lookup terminally failed. */
  targetUnavailable?: boolean;
  /** Explicit subtle loading state while a context lookup is in flight. */
  loading?: boolean;
}

function resolveTargetId(
  message: Message,
  preview: MessageReplyPreview | null,
  target: Message | null,
): string | null {
  if (preview?.id) return preview.id;
  if (target?.id) return target.id;
  const replyTo = cleanText(message.reply_to);
  if (replyTo && !replyTo.startsWith("local:")) return replyTo;
  return null;
}

/**
 * Render a reply quote without requiring the target to be in the loaded page.
 * Priority: the server-hydrated `message.reply` snapshot, then the legacy
 * `raw_metadata.quoted_snapshot`, then a loaded/context target, then an honest
 * loading or unavailable placeholder.
 */
export function resolveReplyQuote(
  message: Message,
  options: ResolveReplyQuoteOptions,
): ReplyQuote | null {
  const preview = replyPreviewForMessage(message);
  const privateMeta =
    (preview ? parsePrivateReplySnapshot(preview) : null) ??
    privateReplySnapshotForMessage(message);
  if (!message.reply_to && !preview && !privateMeta) return null;
  const {
    chatTitle,
    currentUserId = "",
    selfIds = [],
    senderNames,
    loadedMessage = null,
    contextMessage = null,
  } = options;
  const target = loadedMessage ?? contextMessage;
  const targetId = resolveTargetId(message, preview, target);
  const authorContext: AuthorContext = {
    chatTitle,
    currentUserId,
    selfIds,
    senderNames,
  };
  if (privateMeta) {
    const targetMessageId =
      privateMeta.source_message_id ??
      preview?.id ??
      (message.reply_to && !message.reply_to.startsWith("local:")
        ? message.reply_to
        : null);
    const targetChatId = privateMeta.source_chat_id;
    const snippetFields = privateReplySnippetFields({
      deleted: privateMeta.source_deleted || preview?.deleted === true,
      viewOnce: privateMeta.source_view_once,
      text: preview?.text ?? privateMeta.source_text_snapshot,
      kind: privateMeta.source_kind ?? preview?.kind ?? null,
      mediaKind: privateMeta.source_media_kind ?? preview?.media?.kind ?? null,
    });
    const kind = (snippetFields.kind as MessageKind | null) ?? null;
    const author = snippetFields.deleted
      ? "Earlier message"
      : privateReplyAuthorLabel(privateMeta, {
          currentUserId,
          selfIds,
          senderNames,
        });
    return {
      author,
      snippet: canonicalPrivateReplySnippet(snippetFields),
      timestamp: preview?.created_at ?? null,
      targetId: targetMessageId,
      deleted: snippetFields.deleted,
      pending: false,
      state: "ready",
      quotedHasMedia:
        !snippetFields.deleted &&
        !snippetFields.viewOnce &&
        (snippetFields.mediaKind !== null ||
          (snippetFields.kind !== null &&
            (MEDIA_KINDS.has(snippetFields.kind) ||
              snippetFields.kind === "voice"))),
      snippetKind: privateReplySnippetKind(snippetFields),
      kind,
      mediaKind: snippetFields.mediaKind,
      viewOnce: snippetFields.viewOnce,
      privateReply: true,
      sourceChatId: targetChatId,
      sourceMessageId: targetMessageId,
      sourceRemoteId: privateMeta.source_remote_id,
      groupTitle: privateMeta.source_chat_title,
      targetChatId,
      crossChat:
        targetChatId === null ? true : targetChatId !== message.chat_id,
    };
  }
  if (preview) {
    const snippetFields = privateReplySnippetFields({
      deleted: preview.deleted,
      text: preview.text,
      kind: preview.kind ?? null,
      mediaKind: preview.media?.kind ?? null,
    });
    return {
      author: replyAuthor(preview, authorContext),
      snippet: replySnippet(preview),
      timestamp: preview.created_at ?? null,
      targetId,
      deleted: preview.deleted,
      pending: false,
      state: "ready",
      quotedHasMedia: Boolean(preview.media),
      snippetKind: privateReplySnippetKind({
        deleted: preview.deleted,
        viewOnce: snippetFields.viewOnce,
        text: snippetFields.text,
        kind: preview.kind ?? null,
        mediaKind: preview.media?.kind ?? null,
      }),
      kind: (snippetFields.kind as MessageKind | null) ?? null,
      mediaKind: snippetFields.mediaKind,
      viewOnce: snippetFields.viewOnce,
      privateReply: false,
      sourceChatId: null,
      sourceMessageId: null,
      sourceRemoteId: null,
      groupTitle: null,
      targetChatId: null,
      crossChat: false,
    };
  }
  if (target) {
    const snippetFields = privateReplySnippetFields({
      deleted: target.deleted,
      viewOnce: target.view_once,
      text: target.text,
      kind: target.kind,
      mediaKind: target.media?.kind ?? null,
    });
    return {
      author:
        target.direction === "outgoing"
          ? "You"
          : replyAuthor(
              {
                id: target.id,
                direction: target.direction,
                sender_id: target.sender_id ?? null,
                sender_name: target.sender_name ?? storedSenderName(target),
                kind: target.kind,
                text: target.text,
                media: target.media
                  ? {
                      kind: target.media.kind,
                      mime_type: target.media.mime_type ?? null,
                      width: target.media.width ?? null,
                      height: target.media.height ?? null,
                    }
                  : null,
                deleted: target.deleted,
                created_at: target.timestamp,
              },
              authorContext,
            ),
      snippet: targetSnippet(target),
      timestamp: target.timestamp ?? null,
      targetId,
      deleted: target.deleted,
      pending: false,
      state: "ready",
      quotedHasMedia: Boolean(target.media),
      snippetKind: privateReplySnippetKind({
        deleted: target.deleted,
        viewOnce: target.view_once,
        text: target.text,
        kind: target.kind,
        mediaKind: target.media?.kind ?? null,
      }),
      kind: (snippetFields.kind as MessageKind | null) ?? null,
      mediaKind: snippetFields.mediaKind,
      viewOnce: snippetFields.viewOnce,
      privateReply: false,
      sourceChatId: null,
      sourceMessageId: null,
      sourceRemoteId: null,
      groupTitle: null,
      targetChatId: null,
      crossChat: false,
    };
  }
  const loading =
    options.loading === true ||
    (options.loading === undefined && options.targetUnavailable === false);
  if (loading) {
    return {
      author: "Earlier message",
      snippet: "…",
      timestamp: null,
      targetId: null,
      deleted: false,
      pending: true,
      state: "loading",
      quotedHasMedia: false,
      snippetKind: "loading",
      kind: null,
      mediaKind: null,
      viewOnce: false,
      privateReply: false,
      sourceChatId: null,
      sourceMessageId: null,
      sourceRemoteId: null,
      groupTitle: null,
      targetChatId: null,
      crossChat: false,
    };
  }
  return {
    author: "Earlier message",
    snippet: "This reply points to a message outside the loaded history.",
    timestamp: null,
    targetId: null,
    deleted: false,
    pending: true,
    state: "unavailable",
    quotedHasMedia: false,
    snippetKind: "unavailable",
    kind: null,
    mediaKind: null,
    viewOnce: false,
    privateReply: false,
    sourceChatId: null,
    sourceMessageId: null,
    sourceRemoteId: null,
    groupTitle: null,
    targetChatId: null,
    crossChat: false,
  };
}

/**
 * Pick reply targets that still need a bounded context fetch: no hydrated
 * preview, no legacy quoted snapshot, not already in the loaded page or reply
 * lookup map, and not already requested during this conversation session.
 * Preserves message order and returns at most `limit` unique ids.
 */
export function collectMissingReplyTargets(
  messages: readonly Message[],
  loadedIds: ReadonlySet<string>,
  requested: ReadonlySet<string>,
  limit = 8,
): string[] {
  if (limit <= 0) return [];
  const result: string[] = [];
  const queued = new Set<string>();
  for (const message of messages) {
    if (result.length >= limit) break;
    const targetId = cleanText(message.reply_to);
    if (!targetId || targetId.startsWith("local:")) continue;
    if (privateReplySnapshotForMessage(message) !== null) continue;
    if (replyPreviewForMessage(message) !== null) continue;
    if (
      loadedIds.has(targetId) ||
      requested.has(targetId) ||
      queued.has(targetId)
    ) {
      continue;
    }
    queued.add(targetId);
    result.push(targetId);
  }
  return result;
}
