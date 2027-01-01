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
import type {
  BetaMessage,
  BetaReplyPreview,
  PrivateReplySnapshot,
} from "./types";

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

function cleanDisplayLabel(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return "";
  if (cleaned.length <= max) return cleaned;
  return `${cleaned.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

function normalizeMessageKind(value: unknown): MessageKind | null {
  const kind = cleanString(value);
  return kind !== null && MESSAGE_KINDS.has(kind) ? (kind as MessageKind) : null;
}

function normalizeMediaKind(value: unknown): MediaKind | null {
  const kind = cleanString(value);
  return kind !== null && MEDIA_KINDS.has(kind) ? (kind as MediaKind) : null;
}

/**
 * Parse the cross-chat source snapshot stored with a native private reply.
 * Accepts the fields at the top level or nested under `private_reply`.
 */
export function normalizePrivateReplySnapshot(
  input: unknown,
): PrivateReplySnapshot | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const nested = record.private_reply;
  const nestedObject =
    nested && typeof nested === "object" && !Array.isArray(nested)
      ? (nested as Record<string, unknown>)
      : null;
  const source = nestedObject ? { ...record, ...nestedObject } : record;
  const flag = record.private_reply === true || nestedObject !== null;
  const sourceChatId = cleanString(source.source_chat_id);
  const sourceChatTitle = cleanDisplayLabel(source.source_chat_title, 120) || null;
  const sourceSenderName =
    cleanDisplayLabel(source.source_sender_name, 80) || null;
  const sourceSenderId = cleanString(source.source_sender_id);
  const sourceMessageId = cleanString(source.source_message_id);
  const sourceRemoteId = cleanString(source.source_remote_id);
  const sourceKind = normalizeMessageKind(source.source_kind);
  const sourceMediaKind = normalizeMediaKind(source.source_media_kind);
  const sourceTextSnapshot = cleanString(source.source_text_snapshot);
  const sourceViewOnce = source.source_view_once === true;
  const sourceDeleted = source.source_deleted === true;
  const marked =
    flag ||
    sourceChatId !== null ||
    sourceChatTitle !== null ||
    sourceSenderName !== null ||
    sourceSenderId !== null ||
    sourceMessageId !== null ||
    sourceRemoteId !== null ||
    sourceKind !== null ||
    sourceMediaKind !== null ||
    sourceTextSnapshot !== null ||
    sourceViewOnce ||
    sourceDeleted;
  if (!marked) return null;
  return {
    private_reply: true,
    source_chat_id: sourceChatId,
    source_chat_title: sourceChatTitle,
    source_sender_name: sourceSenderName,
    source_sender_id: sourceSenderId,
    source_message_id: sourceMessageId,
    source_remote_id: sourceRemoteId,
    source_kind: sourceKind,
    source_text_snapshot:
      sourceViewOnce || sourceDeleted ? null : sourceTextSnapshot,
    source_media_kind: sourceMediaKind,
    source_view_once: sourceViewOnce,
    source_deleted: sourceDeleted,
  };
}

/**
 * Build a canonical private-reply snapshot from any server/cached message
 * record: metadata may live in `raw_metadata`, on the hydrated `reply`
 * preview, or mirrored on the message itself.
 */
export function privateReplySnapshotFromMessageRecord(
  input: unknown,
): PrivateReplySnapshot | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const reply =
    record.reply && typeof record.reply === "object" && !Array.isArray(record.reply)
      ? (record.reply as Record<string, unknown>)
      : null;
  const rawMetadata =
    record.raw_metadata &&
    typeof record.raw_metadata === "object" &&
    !Array.isArray(record.raw_metadata)
      ? (record.raw_metadata as Record<string, unknown>)
      : null;
  const quoted =
    rawMetadata?.quoted_snapshot &&
    typeof rawMetadata.quoted_snapshot === "object" &&
    !Array.isArray(rawMetadata.quoted_snapshot)
      ? (rawMetadata.quoted_snapshot as Record<string, unknown>)
      : null;
  const fromRecord = normalizePrivateReplySnapshot(record);
  const fromRaw = normalizePrivateReplySnapshot(rawMetadata);
  const fromQuoted = normalizePrivateReplySnapshot(quoted);
  const fromReply = normalizePrivateReplySnapshot(reply);
  const fromPending = normalizePrivateReplySnapshot(record.pending_private_reply);
  if (!fromRecord && !fromRaw && !fromQuoted && !fromReply && !fromPending) {
    return null;
  }

  const sourceChatId =
    fromPending?.source_chat_id ??
    fromQuoted?.source_chat_id ??
    fromRaw?.source_chat_id ??
    fromReply?.source_chat_id ??
    fromRecord?.source_chat_id ??
    null;
  const sourceChatTitle =
    fromPending?.source_chat_title ??
    fromQuoted?.source_chat_title ??
    fromRaw?.source_chat_title ??
    fromReply?.source_chat_title ??
    fromRecord?.source_chat_title ??
    null;
  const sourceSenderName =
    fromPending?.source_sender_name ??
    fromQuoted?.source_sender_name ??
    fromRaw?.source_sender_name ??
    fromReply?.source_sender_name ??
    fromRecord?.source_sender_name ??
    (cleanDisplayLabel(reply?.sender_name ?? quoted?.sender_name, 80) || null);
  const sourceSenderId =
    fromPending?.source_sender_id ??
    fromQuoted?.source_sender_id ??
    fromRaw?.source_sender_id ??
    fromReply?.source_sender_id ??
    fromRecord?.source_sender_id ??
    cleanString(reply?.sender_id) ??
    cleanString(quoted?.sender_remote_id);
  const sourceRemoteId =
    fromPending?.source_remote_id ??
    fromQuoted?.source_remote_id ??
    fromRaw?.source_remote_id ??
    fromReply?.source_remote_id ??
    fromRecord?.source_remote_id ??
    cleanString(quoted?.remote_id);
  const replyKind = normalizeMessageKind(reply?.kind ?? quoted?.kind);
  const sourceKind =
    fromPending?.source_kind ??
    fromQuoted?.source_kind ??
    fromRaw?.source_kind ??
    fromReply?.source_kind ??
    fromRecord?.source_kind ??
    replyKind;
  const replyMedia =
    reply?.media && typeof reply.media === "object" && !Array.isArray(reply.media)
      ? (reply.media as Record<string, unknown>)
      : null;
  const sourceMediaKind =
    fromPending?.source_media_kind ??
    fromQuoted?.source_media_kind ??
    fromRaw?.source_media_kind ??
    fromReply?.source_media_kind ??
    fromRecord?.source_media_kind ??
    normalizeMediaKind(replyMedia?.kind) ??
    normalizeMediaKind(quoted?.media_kind) ??
    (sourceKind !== null ? previewKindMedia(sourceKind) : null);
  const deleted =
    fromPending?.source_deleted === true ||
    fromQuoted?.source_deleted === true ||
    fromRaw?.source_deleted === true ||
    fromReply?.source_deleted === true ||
    fromRecord?.source_deleted === true ||
    reply?.deleted === true ||
    quoted?.deleted === true;
  const viewOnce =
    fromPending?.source_view_once === true ||
    fromQuoted?.source_view_once === true ||
    fromRaw?.source_view_once === true ||
    fromReply?.source_view_once === true ||
    fromRecord?.source_view_once === true ||
    quoted?.view_once === true;
  let sourceTextSnapshot =
    fromPending?.source_text_snapshot ??
    fromQuoted?.source_text_snapshot ??
    fromRaw?.source_text_snapshot ??
    fromReply?.source_text_snapshot ??
    fromRecord?.source_text_snapshot ??
    null;
  if (sourceTextSnapshot === null && !deleted && !viewOnce) {
    sourceTextSnapshot = cleanString(reply?.text) ?? cleanString(quoted?.text_snippet);
  }
  const sourceMessageId =
    fromPending?.source_message_id ??
    fromQuoted?.source_message_id ??
    fromRaw?.source_message_id ??
    fromReply?.source_message_id ??
    fromRecord?.source_message_id ??
    cleanString(record.reply_to) ??
    cleanString(reply?.id);
  return {
    private_reply: true,
    source_chat_id: sourceChatId,
    source_chat_title: sourceChatTitle,
    source_sender_name: sourceSenderName,
    source_sender_id: sourceSenderId,
    source_message_id: sourceMessageId,
    source_remote_id: sourceRemoteId,
    source_kind: sourceKind,
    source_text_snapshot: deleted || viewOnce ? null : sourceTextSnapshot,
    source_media_kind: sourceMediaKind,
    source_view_once: viewOnce,
    source_deleted: deleted,
  };
}

/** Build the reply-preview shown on an optimistic/local private reply row. */
export function privateReplyPreviewFromSnapshot(
  snapshot: PrivateReplySnapshot,
): BetaReplyPreview {
  return mergePrivateReplyIntoPreview(null, snapshot);
}

function mergePrivateReplyIntoPreview(
  preview: BetaReplyPreview | null,
  snapshot: PrivateReplySnapshot,
): BetaReplyPreview {
  const base: BetaReplyPreview = preview ?? {
    id: snapshot.source_message_id,
    direction: "incoming",
    sender_id: snapshot.source_sender_id,
    sender_name: snapshot.source_sender_name,
    kind: snapshot.source_kind,
    text: snapshot.source_text_snapshot,
    media: snapshot.source_media_kind
      ? { kind: snapshot.source_media_kind }
      : null,
    deleted: snapshot.source_deleted,
  };
  const deleted = Boolean(base.deleted || snapshot.source_deleted);
  const sourceFields: Partial<BetaReplyPreview> = {
    private_reply: true,
    source_chat_id: snapshot.source_chat_id,
    source_chat_title: snapshot.source_chat_title,
    source_sender_name: snapshot.source_sender_name ?? base.sender_name ?? null,
    source_sender_id: snapshot.source_sender_id,
    source_message_id:
      snapshot.source_message_id ?? base.id ?? null,
    source_remote_id: snapshot.source_remote_id,
    source_kind: snapshot.source_kind,
    source_text_snapshot: snapshot.source_text_snapshot,
    source_media_kind: snapshot.source_media_kind,
    source_view_once: snapshot.source_view_once,
    source_deleted: deleted,
  };
  if (deleted) {
    return {
      id: base.id ?? snapshot.source_message_id,
      deleted: true,
      ...(base.created_at !== undefined && base.created_at !== null
        ? { created_at: base.created_at }
        : {}),
      ...sourceFields,
      source_deleted: true,
      source_view_once: snapshot.source_view_once,
    };
  }
  if (snapshot.source_view_once) {
    return {
      ...base,
      id: base.id ?? snapshot.source_message_id,
      direction: base.direction ?? "incoming",
      kind: base.kind ?? snapshot.source_kind,
      text: null,
      media: null,
      deleted: false,
      ...sourceFields,
      source_view_once: true,
    };
  }
  return {
    ...base,
    id: base.id ?? snapshot.source_message_id,
    direction: base.direction ?? "incoming",
    sender_id: base.sender_id ?? snapshot.source_sender_id,
    sender_name: base.sender_name ?? snapshot.source_sender_name,
    kind: base.kind ?? snapshot.source_kind,
    text: base.text ?? snapshot.source_text_snapshot,
    media:
      base.media ??
      (snapshot.source_media_kind
        ? { kind: snapshot.source_media_kind }
        : null),
    deleted: false,
    ...sourceFields,
  };
}

/**
 * Validate and bound a server/cache reply preview. Deleted previews are
 * reduced to `{ id, deleted: true, created_at }` so malformed payloads can
 * never smuggle deleted content through the quote block. Native private
 * reply source metadata is kept so the quote card can show and jump to the
 * source group chat.
 */
export function normalizeReplyPreview(
  input: unknown,
): BetaReplyPreview | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const id = cleanString(record.id);
  const createdAt = cleanString(record.created_at);
  const privateMeta = normalizePrivateReplySnapshot(record);
  if (record.deleted === true) {
    const deleted: BetaReplyPreview = {
      id,
      deleted: true,
      ...(createdAt !== null ? { created_at: createdAt } : {}),
    };
    return privateMeta
      ? mergePrivateReplyIntoPreview(deleted, {
          ...privateMeta,
          source_deleted: true,
        })
      : deleted;
  }
  const directionValue = cleanString(record.direction);
  const direction =
    directionValue !== null && DIRECTIONS.has(directionValue)
      ? (directionValue as Direction)
      : null;
  const senderId = cleanString(record.sender_id);
  const senderName = cleanString(record.sender_name);
  const kind = normalizeMessageKind(record.kind);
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
    createdAt === null &&
    privateMeta === null
  ) {
    return null;
  }
  const base: BetaReplyPreview = {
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
  return privateMeta ? mergePrivateReplyIntoPreview(base, privateMeta) : base;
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
 * first, the cross-chat private-reply source snapshot, then the bridge
 * `quoted_snapshot` stored in `raw_metadata`.
 */
export function replyPreviewForMessage(message: {
  reply?: unknown;
  raw_metadata?: unknown;
  reply_to?: string | null;
  [key: string]: unknown;
} | null | undefined): BetaReplyPreview | null {
  if (!message || typeof message !== "object") return null;
  const normalized = normalizeReplyPreview(message.reply);
  const quoted = replyPreviewFromQuotedSnapshot(message.raw_metadata);
  const snapshot = privateReplySnapshotFromMessageRecord(message);
  if (snapshot) {
    return mergePrivateReplyIntoPreview(normalized ?? quoted, snapshot);
  }
  return normalized ?? quoted;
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

function viewOnceSnippetLabel(
  kind: MessageKind | null,
  mediaKind: MediaKind | null,
): string {
  const effective = previewKindMedia(kind) ?? mediaKind;
  if (effective === null) return translateCurrent("format.viewOnceGeneric");
  return translateCurrent("format.viewOnceMedia", {
    kind: mediaKindLabel(effective).toLowerCase(),
  });
}

export type ReplyPreviewWithPrivateMeta = MessageReplyPreview &
  Partial<BetaReplyPreview>;

function previewSnippet(
  preview: ReplyPreviewWithPrivateMeta,
  mentionNames?: ReadonlyMap<string, string>,
): string {
  if (preview.deleted || preview.source_deleted === true) {
    return translateCurrent("chat.action.deletedMessage");
  }
  if (preview.source_view_once === true) {
    return viewOnceSnippetLabel(
      preview.source_kind ?? preview.kind ?? null,
      preview.source_media_kind ?? preview.media?.kind ?? null,
    );
  }
  const viewOnce = localizedViewOnceLabel(preview);
  if (viewOnce !== null) return viewOnce;
  const text = preview.text?.trim() ?? "";
  if (text !== "") {
    if (isWhatsAppPlaceholder(text)) {
      return translateCurrent("format.messageNotArrived");
    }
    return mentionSnippet(text, mentionNames);
  }
  const mediaKind = preview.media?.kind ?? preview.source_media_kind ?? null;
  if (mediaKind !== null) {
    return mediaLabelFor(mediaKind, preview.kind ?? preview.source_kind ?? null);
  }
  return kindLabel(preview.kind ?? preview.source_kind ?? null);
}

/** Localized snippet for any reply/private-reply preview (composer + bubble). */
export function replyPreviewText(
  preview: MessageReplyPreview,
  mentionNames?: ReadonlyMap<string, string>,
): string {
  return previewSnippet(preview as ReplyPreviewWithPrivateMeta, mentionNames);
}

export interface PrivateReplySourceLabelInput {
  source_sender_name?: string | null;
  source_chat_title?: string | null;
  sender_name?: string | null;
  sourceSenderName?: string | null;
  sourceChatTitle?: string | null;
  senderName?: string | null;
}

/** Clean, one-line sender/group parts for a private-reply quote card. */
export function privateReplySourceParts(
  input: PrivateReplySourceLabelInput,
): { sender: string; group: string | null } {
  const sender =
    cleanDisplayLabel(
      input.source_sender_name ??
        input.sourceSenderName ??
        input.sender_name ??
        input.senderName,
      80,
    ) || translateCurrent("beta.unknownMember");
  const group =
    cleanDisplayLabel(
      input.source_chat_title ?? input.sourceChatTitle,
      120,
    ) || null;
  return { sender, group };
}

/** `Sender · Group` (or just `Sender`) used in quote cards and banners. */
export function privateReplySourceLabel(
  input: PrivateReplySourceLabelInput,
): string {
  const { sender, group } = privateReplySourceParts(input);
  return group
    ? translateCurrent("privateReply.sourceLabel", { sender, group })
    : translateCurrent("privateReply.sourceLabelNoGroup", { sender });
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

function hasPrivateReplyMeta(
  preview: ReplyPreviewWithPrivateMeta,
): boolean {
  return (
    preview.private_reply === true ||
    preview.source_chat_id != null ||
    preview.source_chat_title != null ||
    preview.source_sender_name != null ||
    preview.source_message_id != null
  );
}

function previewAuthor(
  preview: ReplyPreviewWithPrivateMeta,
  senderContext: SenderContext,
  selfIds?: readonly string[],
  userId?: string | null,
): string {
  if (
    hasPrivateReplyMeta(preview) &&
    (preview.source_sender_name?.trim() ||
      preview.sender_name?.trim() ||
      preview.source_chat_title?.trim())
  ) {
    return privateReplySourceLabel({
      source_sender_name: preview.source_sender_name ?? preview.sender_name,
      source_chat_title: preview.source_chat_title,
    });
  }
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
  /** Kind icon data for the quote card. */
  kind?: MessageKind | null;
  mediaKind?: MediaKind | null;
  /** Present for native cross-chat private replies. */
  privateReply?: boolean;
  sourceChatId?: string | null;
  sourceChatTitle?: string | null;
  sourceSenderName?: string | null;
  sourceMessageId?: string | null;
  sourceKind?: MessageKind | null;
  sourceMediaKind?: MediaKind | null;
  sourceViewOnce?: boolean;
  sourceDeleted?: boolean;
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
    const privateReply = hasPrivateReplyMeta(preview);
    const deleted = preview.deleted || preview.source_deleted === true;
    return {
      author: previewAuthor(preview, senderContext, selfIds, userId),
      snippet: previewSnippet(preview, mentionNames),
      quotedHasMedia: Boolean(preview.media || preview.source_media_kind),
      state: "ready",
      deleted,
      kind: preview.kind ?? preview.source_kind ?? null,
      mediaKind: preview.media?.kind ?? preview.source_media_kind ?? null,
      ...(privateReply
        ? {
            privateReply: true,
            sourceChatId: preview.source_chat_id ?? null,
            sourceChatTitle: preview.source_chat_title ?? null,
            sourceSenderName:
              preview.source_sender_name ?? preview.sender_name ?? null,
            sourceMessageId:
              preview.source_message_id ?? preview.id ?? null,
            sourceKind: preview.source_kind ?? preview.kind ?? null,
            sourceMediaKind:
              preview.source_media_kind ?? preview.media?.kind ?? null,
            sourceViewOnce: preview.source_view_once === true,
            sourceDeleted: deleted,
          }
        : {}),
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
      kind: target.kind,
      mediaKind: target.media?.kind ?? null,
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
