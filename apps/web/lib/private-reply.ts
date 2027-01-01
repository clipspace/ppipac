/**
 * Native private-reply helpers: snapshot parsing/building from the server
 * preview and from the source message, composer draft state, localized
 * snippet labels, legacy `> ` blockquote parsing and the 409 fallback.
 *
 * The server accepts `private_reply_message_id` on a normal send in the DM,
 * stores the real `reply_to` plus a source snapshot (`private_reply=true`,
 * `source_chat_*`, `source_sender_*`, `source_message_id`, `source_kind`,
 * `source_text_snapshot`) and hydrates it back on the quote. Older servers or
 * bridges reject the field with 409 `private_reply_unsupported`; the outbox
 * then falls back to a clean prefixed normal message without losing the draft
 * or idempotency key.
 */

import type {
  MediaKind,
  Message,
  MessageKind,
  MessageReplyMedia,
  MessageReplyPreview,
} from "@ppipac/contracts";

import { mediaKindLabel, messageKindLabel, truncate } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n/locales";

export const PRIVATE_REPLY_TEXT_MAX = 180;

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

const VIEW_ONCE_LABEL =
  /^view-once\s+(photo|video|audio|document|sticker|media)\.?$/i;

const WHATSAPP_PLACEHOLDERS = new Set([
  "waiting for this message. this may take a while. learn more.",
  "waiting for this message. this may take a while.",
]);

export interface PrivateReplySnapshot {
  private_reply: true;
  source_chat_id: string | null;
  source_chat_title: string | null;
  source_sender_name: string | null;
  source_sender_id: string | null;
  source_message_id: string | null;
  source_remote_id: string | null;
  source_kind: MessageKind | null;
  source_text_snapshot: string | null;
  source_media_kind: MediaKind | null;
  source_view_once: boolean;
  source_deleted: boolean;
}

export interface PrivateReplyDraft {
  messageId: string;
  chatId: string;
  chatTitle: string;
  senderName: string | null;
  senderId: string | null;
  remoteId: string | null;
  kind: MessageKind;
  text: string | null;
  mediaKind: MediaKind | null;
  viewOnce: boolean;
  deleted: boolean;
}

export type PrivateReplySnippetKind =
  | "text"
  | "not_arrived"
  | "deleted"
  | "view_once"
  | "media"
  | "voice"
  | "poll"
  | "kind"
  | "message"
  | "loading"
  | "unavailable";

/** Contract-shaped reply preview plus the optional private-reply source fields. */
export interface ReplyPreviewWithPrivate extends MessageReplyPreview {
  private_reply?: boolean;
  source_chat_id?: string | null;
  source_chat_title?: string | null;
  source_sender_id?: string | null;
  source_sender_name?: string | null;
  source_message_id?: string | null;
  source_remote_id?: string | null;
  source_kind?: MessageKind | null;
  source_text_snapshot?: string | null;
  source_media_kind?: MediaKind | null;
  source_view_once?: boolean;
  source_deleted?: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cleanMessageKind(value: unknown): MessageKind | null {
  const text = cleanString(value);
  return text !== null && MESSAGE_KINDS.has(text) ? (text as MessageKind) : null;
}

function cleanMediaKind(value: unknown): MediaKind | null {
  const text = cleanString(value);
  return text !== null && MEDIA_KINDS.has(text) ? (text as MediaKind) : null;
}

function cleanSnippetText(value: string): string {
  return truncate(value.replace(/\s+/g, " ").trim(), PRIVATE_REPLY_TEXT_MAX);
}

export function viewOnceKindFromLabel(
  text: string | null | undefined,
): MessageKind | null {
  const match = VIEW_ONCE_LABEL.exec(text?.trim() ?? "");
  if (!match) return null;
  switch ((match[1] ?? "").toLowerCase()) {
    case "photo":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "document":
      return "document";
    case "sticker":
      return "sticker";
    default:
      return null;
  }
}

export function isViewOnceLabel(text: string | null | undefined): boolean {
  return VIEW_ONCE_LABEL.test(text?.trim() ?? "");
}

export function isWhatsAppPlaceholderText(
  text: string | null | undefined,
): boolean {
  return WHATSAPP_PLACEHOLDERS.has(
    (text ?? "").replace(/\s+/g, " ").trim().toLowerCase(),
  );
}

/**
 * Parse a private-reply source snapshot from a hydrated `Message.reply`
 * object, `raw_metadata` or an outbox entry. Accepts both the flat server
 * fields (`private_reply: true, source_chat_id: ...`) and a nested
 * `private_reply` / `source_snapshot` / `source` record.
 */
export function parsePrivateReplySnapshot(
  input: unknown,
): PrivateReplySnapshot | null {
  if (!isRecord(input)) return null;
  const directNested =
    (isRecord(input.private_reply) ? input.private_reply : null) ??
    (isRecord(input.source_snapshot) ? input.source_snapshot : null) ??
    (isRecord(input.source) ? input.source : null);
  const quotedNested = isRecord(input.quoted_snapshot)
    ? input.quoted_snapshot
    : null;
  const sourceKeys = [
    "source_chat_id",
    "source_chat_title",
    "source_sender_name",
    "source_sender_id",
    "source_message_id",
    "source_remote_id",
    "source_kind",
    "source_text_snapshot",
  ] as const;
  const quotedPrivate =
    quotedNested !== null &&
    (quotedNested.private_reply === true ||
      sourceKeys.some((key) => key in quotedNested));
  const nested = directNested ?? (quotedPrivate ? quotedNested : null);
  const hasSourceFields = sourceKeys.some(
    (key) => key in input || (nested !== null && key in nested),
  );
  const flagged =
    input.private_reply === true || directNested !== null || quotedPrivate;
  if (!flagged && !hasSourceFields) return null;
  if (input.private_reply === false && !hasSourceFields) return null;

  const pick = (key: string): unknown => {
    if (nested && key in nested) return nested[key];
    return input[key];
  };

  const sourceKind =
    cleanMessageKind(pick("source_kind")) ??
    cleanMessageKind(pick("kind"));
  const sourceMediaRecord = isRecord(pick("source_media"))
    ? (pick("source_media") as Record<string, unknown>)
    : null;
  const previewMediaRecord = isRecord(pick("media"))
    ? (pick("media") as Record<string, unknown>)
    : null;
  const sourceMediaKind =
    cleanMediaKind(pick("source_media_kind")) ??
    cleanMediaKind(sourceMediaRecord?.kind) ??
    cleanMediaKind(previewMediaRecord?.kind) ??
    cleanMediaKind(pick("media_kind"));
  const rawText =
    cleanString(pick("source_text_snapshot")) ??
    cleanString(pick("text_snippet")) ??
    cleanString(pick("text"));
  const viewOnceLabelKind = viewOnceKindFromLabel(rawText);
  const viewOnce =
    pick("source_view_once") === true ||
    pick("view_once") === true ||
    viewOnceLabelKind !== null ||
    (isViewOnceLabel(rawText) && rawText !== null);
  const deleted =
    pick("source_deleted") === true ||
    (pick("deleted") === true && pick("source_deleted") !== false);
  const snapshot: PrivateReplySnapshot = {
    private_reply: true,
    source_chat_id: cleanString(pick("source_chat_id")),
    source_chat_title: cleanString(pick("source_chat_title")),
    source_sender_name:
      cleanString(pick("source_sender_name")) ??
      cleanString(pick("sender_name")),
    source_sender_id:
      cleanString(pick("source_sender_id")) ??
      cleanString(pick("sender_id")) ??
      cleanString(pick("sender_remote_id")),
    source_message_id:
      cleanString(pick("source_message_id")) ??
      cleanString(pick("id")) ??
      null,
    source_remote_id: cleanString(pick("source_remote_id")),
    source_kind: sourceKind ?? viewOnceLabelKind ?? null,
    source_text_snapshot:
      deleted || viewOnce || isWhatsAppPlaceholderText(rawText)
        ? null
        : rawText,
    source_media_kind: viewOnce ? null : sourceMediaKind,
    source_view_once: viewOnce,
    source_deleted: deleted,
  };
  if (
    !flagged &&
    snapshot.source_chat_id === null &&
    snapshot.source_chat_title === null &&
    snapshot.source_sender_name === null &&
    snapshot.source_sender_id === null &&
    snapshot.source_message_id === null &&
    snapshot.source_remote_id === null &&
    snapshot.source_kind === null &&
    snapshot.source_text_snapshot === null &&
    snapshot.source_media_kind === null &&
    !snapshot.source_view_once &&
    !snapshot.source_deleted
  ) {
    return null;
  }
  return snapshot;
}

/** Snapshot found on a message's hydrated reply, raw metadata or top level. */
export function privateReplySnapshotForMessage(
  message: Pick<Message, "reply" | "raw_metadata"> & {
    private_reply?: unknown;
    private_reply_message_id?: unknown;
  },
): PrivateReplySnapshot | null {
  const fromReply = parsePrivateReplySnapshot(message.reply);
  if (fromReply) return fromReply;
  const fromRaw = parsePrivateReplySnapshot(message.raw_metadata);
  if (fromRaw) return fromRaw;
  if (message.private_reply !== undefined) {
    const top = parsePrivateReplySnapshot({
      private_reply: message.private_reply,
      ...(message.raw_metadata && isRecord(message.raw_metadata)
        ? message.raw_metadata
        : {}),
    });
    if (top) return top;
  }
  return null;
}

function messageRemoteId(message: Message): string | null {
  const record = message as Message & {
    remote_id?: unknown;
    raw_metadata?: Record<string, unknown> | null;
  };
  const direct = cleanString(record.remote_id);
  if (direct) return direct;
  if (record.raw_metadata) return cleanString(record.raw_metadata.remote_id);
  return null;
}

function storedSenderName(message: Message): string | null {
  const direct = cleanString(message.sender_name);
  if (direct) return direct;
  if (isRecord(message.raw_metadata)) {
    return cleanString(message.raw_metadata.sender_name);
  }
  return null;
}

export interface PrivateReplySourceChat {
  id: string;
  title: string;
}

/** Build the snapshot the server will store for a private reply source. */
export function privateReplySnapshotFromMessage(
  message: Message,
  senderName: string | null | undefined,
  chat: PrivateReplySourceChat,
): PrivateReplySnapshot {
  const deleted = message.deleted === true;
  const viewOnce = message.view_once === true;
  const rawText = message.text?.trim() ? cleanSnippetText(message.text) : null;
  const kind = cleanMessageKind(message.kind) ?? "text";
  const mediaKind = viewOnce ? null : cleanMediaKind(message.media?.kind);
  const sender =
    cleanString(senderName) ?? storedSenderName(message);
  const cleanChatTitle = cleanString(chat.title);
  return {
    private_reply: true,
    source_chat_id: cleanString(chat.id),
    source_chat_title: cleanChatTitle,
    source_sender_name: sender,
    source_sender_id: cleanString(message.sender_id),
    source_message_id: cleanString(message.id),
    source_remote_id: messageRemoteId(message),
    source_kind: kind,
    source_text_snapshot:
      deleted || viewOnce || rawText === null ? null : rawText,
    source_media_kind: mediaKind,
    source_view_once: viewOnce,
    source_deleted: deleted,
  };
}

export function privateReplySnapshotFromDraft(
  draft: PrivateReplyDraft,
): PrivateReplySnapshot {
  return {
    private_reply: true,
    source_chat_id: cleanString(draft.chatId),
    source_chat_title: cleanString(draft.chatTitle),
    source_sender_name: cleanString(draft.senderName),
    source_sender_id: cleanString(draft.senderId),
    source_message_id: cleanString(draft.messageId),
    source_remote_id: cleanString(draft.remoteId),
    source_kind: draft.kind,
    source_text_snapshot:
      draft.deleted || draft.viewOnce ? null : cleanString(draft.text),
    source_media_kind: draft.deleted || draft.viewOnce ? null : draft.mediaKind,
    source_view_once: draft.viewOnce,
    source_deleted: draft.deleted,
  };
}

export function privateReplyDraftFromSnapshot(
  snapshot: PrivateReplySnapshot,
): PrivateReplyDraft | null {
  const messageId = cleanString(
    snapshot.source_message_id ?? snapshot.source_remote_id,
  );
  if (!messageId) return null;
  const kind = snapshot.source_kind ?? "text";
  const viewOnceKind = snapshot.source_view_once
    ? (viewOnceKindFromLabel(snapshot.source_text_snapshot) ?? kind)
    : null;
  return {
    messageId,
    chatId: snapshot.source_chat_id ?? "",
    chatTitle: snapshot.source_chat_title ?? "",
    senderName: snapshot.source_sender_name,
    senderId: snapshot.source_sender_id,
    remoteId: snapshot.source_remote_id,
    kind: (viewOnceKind ?? kind) as MessageKind,
    text: snapshot.source_text_snapshot,
    mediaKind: snapshot.source_media_kind,
    viewOnce: snapshot.source_view_once,
    deleted: snapshot.source_deleted,
  };
}

export function privateReplyDraftFromMessage(
  message: Message,
  senderName: string | null | undefined,
  chat: PrivateReplySourceChat,
): PrivateReplyDraft {
  const snapshot = privateReplySnapshotFromMessage(message, senderName, chat);
  return {
    messageId: snapshot.source_message_id ?? message.id,
    chatId: snapshot.source_chat_id ?? chat.id,
    chatTitle: snapshot.source_chat_title ?? "",
    senderName: snapshot.source_sender_name,
    senderId: snapshot.source_sender_id,
    remoteId: snapshot.source_remote_id,
    kind: snapshot.source_kind ?? "text",
    text: snapshot.source_text_snapshot,
    mediaKind: snapshot.source_media_kind,
    viewOnce: snapshot.source_view_once,
    deleted: snapshot.source_deleted,
  };
}

function viewOnceLabelForKind(kind: string | null | undefined): string {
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

/** Contract-shaped source fields spread onto a hydrated/synthetic preview. */
export function privateReplyPreviewFields(
  snapshot: PrivateReplySnapshot,
  options: { deleted?: boolean } = {},
): Pick<
  ReplyPreviewWithPrivate,
  | "private_reply"
  | "source_chat_id"
  | "source_chat_title"
  | "source_sender_id"
  | "source_sender_name"
  | "source_message_id"
  | "source_remote_id"
  | "source_kind"
  | "source_text_snapshot"
  | "source_media_kind"
  | "source_view_once"
  | "source_deleted"
> {
  if (options.deleted) {
    return {
      private_reply: true,
      source_chat_id: snapshot.source_chat_id,
      source_chat_title: snapshot.source_chat_title,
      source_sender_id: null,
      source_sender_name: null,
      source_message_id: snapshot.source_message_id,
      source_remote_id: snapshot.source_remote_id,
      source_kind: null,
      source_text_snapshot: null,
      source_media_kind: null,
      source_view_once: false,
      source_deleted: true,
    };
  }
  return {
    private_reply: true,
    source_chat_id: snapshot.source_chat_id,
    source_chat_title: snapshot.source_chat_title,
    source_sender_id: snapshot.source_sender_id,
    source_sender_name: snapshot.source_sender_name,
    source_message_id: snapshot.source_message_id,
    source_remote_id: snapshot.source_remote_id,
    source_kind: snapshot.source_kind,
    source_text_snapshot: snapshot.source_text_snapshot,
    source_media_kind: snapshot.source_media_kind,
    source_view_once: snapshot.source_view_once,
    source_deleted: snapshot.source_deleted,
  };
}

/** Hydrated preview built from a stored private-reply snapshot. */
export function privateReplyPreviewFromSnapshot(
  snapshot: PrivateReplySnapshot,
): ReplyPreviewWithPrivate {
  if (snapshot.source_deleted) {
    return {
      id: snapshot.source_message_id ?? snapshot.source_remote_id,
      deleted: true,
      ...privateReplyPreviewFields(snapshot, { deleted: true }),
    };
  }
  const kind = snapshot.source_kind ?? snapshot.source_media_kind ?? null;
  const media: MessageReplyMedia | null =
    snapshot.source_view_once || snapshot.source_media_kind === null
      ? null
      : { kind: snapshot.source_media_kind };
  return {
    id: snapshot.source_message_id ?? snapshot.source_remote_id,
    direction: null,
    sender_id: snapshot.source_sender_id,
    sender_name: snapshot.source_sender_name,
    kind: snapshot.source_kind ?? snapshot.source_media_kind,
    text: snapshot.source_view_once
      ? viewOnceLabelForKind(kind)
      : snapshot.source_text_snapshot,
    media,
    deleted: false,
    created_at: null,
    ...privateReplyPreviewFields(snapshot),
  };
}

export function privateReplyPreviewFromDraft(
  draft: PrivateReplyDraft,
): ReplyPreviewWithPrivate {
  return privateReplyPreviewFromSnapshot(
    privateReplySnapshotFromDraft(draft),
  );
}

/** Keep only the presentational preview fields of a snapshot for persistence. */
export function normalizePrivateReplySnapshot(
  input: unknown,
): PrivateReplySnapshot | null {
  return parsePrivateReplySnapshot(input);
}

export function privateReplySnippetFields(input: {
  deleted?: boolean;
  viewOnce?: boolean;
  text?: string | null;
  kind?: string | null;
  mediaKind?: MediaKind | null;
}): {
  deleted: boolean;
  viewOnce: boolean;
  text: string | null;
  kind: string | null;
  mediaKind: MediaKind | null;
} {
  const rawText = cleanString(input.text);
  const labelKind = viewOnceKindFromLabel(rawText);
  const viewOnce =
    input.viewOnce === true || labelKind !== null || isViewOnceLabel(rawText);
  return {
    deleted: input.deleted === true,
    viewOnce,
    text: viewOnce ? null : rawText,
    kind: labelKind ?? input.kind ?? null,
    mediaKind: viewOnce ? null : (input.mediaKind ?? null),
  };
}

export function privateReplySnippetKind(input: {
  deleted?: boolean;
  viewOnce?: boolean;
  text?: string | null;
  kind?: string | null;
  mediaKind?: MediaKind | null;
}): PrivateReplySnippetKind {
  const fields = privateReplySnippetFields(input);
  if (fields.deleted) return "deleted";
  if (fields.viewOnce) return "view_once";
  if (fields.text) {
    if (isWhatsAppPlaceholderText(fields.text)) return "not_arrived";
    return "text";
  }
  if (fields.kind === "voice") return "voice";
  if (fields.mediaKind) return "media";
  if (fields.kind === "poll") return "poll";
  if (fields.kind && fields.kind !== "text" && fields.kind !== "system") {
    return "kind";
  }
  return "message";
}

export function canonicalPrivateReplySnippet(input: {
  deleted?: boolean;
  viewOnce?: boolean;
  text?: string | null;
  kind?: string | null;
  mediaKind?: MediaKind | null;
}): string {
  const fields = privateReplySnippetFields(input);
  if (fields.deleted) return "Message deleted";
  if (fields.viewOnce) return viewOnceLabelForKind(fields.kind);
  if (fields.text) {
    if (isWhatsAppPlaceholderText(fields.text)) return "Message hasn't arrived";
    return cleanSnippetText(fields.text);
  }
  if (fields.kind === "voice") return "Voice note";
  if (fields.mediaKind) return mediaKindLabel(fields.mediaKind);
  if (fields.kind === "poll") return "Poll";
  if (fields.kind && fields.kind !== "text" && fields.kind !== "system") {
    const kind = cleanMessageKind(fields.kind);
    if (kind) return messageKindLabel(kind);
  }
  return "Message";
}

export type ReplySnippetDisplay =
  | { key: TranslationKey; params?: Record<string, string | number> }
  | { text: string };

function mediaPlaceholderKey(
  kind: string | null,
  mediaKind: MediaKind | null,
): TranslationKey {
  if (kind === "voice") return "reply.voice";
  switch (mediaKind ?? kind) {
    case "image":
      return "reply.photo";
    case "video":
      return "reply.video";
    case "audio":
      return "reply.audio";
    case "document":
      return "reply.document";
    case "sticker":
      return "reply.sticker";
    case "poll":
      return "reply.poll";
    default:
      return "reply.message";
  }
}

export function viewOncePlaceholderKey(kind: string | null): TranslationKey {
  switch (kind) {
    case "image":
      return "reply.viewOncePhoto";
    case "video":
      return "reply.viewOnceVideo";
    case "audio":
    case "voice":
      return "reply.viewOnceAudio";
    case "document":
      return "reply.viewOnceDocument";
    case "sticker":
      return "reply.viewOnceSticker";
    default:
      return "reply.viewOnceMedia";
  }
}

/** Pick a localized key or the already-clean text for a quote snippet. */
export function privateReplySnippetDisplay(input: {
  deleted?: boolean;
  viewOnce?: boolean;
  text?: string | null;
  kind?: string | null;
  mediaKind?: MediaKind | null;
}): ReplySnippetDisplay {
  const fields = privateReplySnippetFields(input);
  if (fields.deleted) return { key: "message.messageDeleted" };
  if (fields.viewOnce) {
    return { key: viewOncePlaceholderKey(fields.kind) };
  }
  if (fields.text) {
    if (isWhatsAppPlaceholderText(fields.text)) {
      return { key: "reply.notArrived" };
    }
    return { text: cleanSnippetText(fields.text) };
  }
  if (fields.kind === "voice") return { key: "reply.voice" };
  if (fields.mediaKind) {
    return { key: mediaPlaceholderKey(fields.kind, fields.mediaKind) };
  }
  if (fields.kind === "poll") return { key: "reply.poll" };
  if (fields.kind && fields.kind !== "text" && fields.kind !== "system") {
    return { key: mediaPlaceholderKey(fields.kind, null) };
  }
  return { key: "reply.message" };
}

export interface PrivateReplyFallbackLabels {
  prefix: string;
  snippet: string;
}

/** Clean normal-message fallback (never injects a raw `> ` markdown line). */
export function composePrivateReplyFallbackText(
  labels: PrivateReplyFallbackLabels,
  body: string | null | undefined,
): string {
  const prefix = cleanString(labels.prefix) ?? "";
  const snippet = cleanString(labels.snippet);
  const quoted = snippet ? `“${snippet}”` : "";
  const header = [prefix, quoted].filter(Boolean).join("\n");
  const message = body?.trim() ?? "";
  if (!header) return message;
  return message ? `${header}\n\n${message}` : header;
}

export interface PrivateReplyFallbackInput {
  snapshot: PrivateReplySnapshot | null;
  body: string | null | undefined;
  sender: string;
  group: string | null;
  prefixTemplate: string;
  snippet: string;
}

export function privateReplyFallbackText(
  input: PrivateReplyFallbackInput,
): string {
  const prefix = input.prefixTemplate
    .replace("{sender}", input.sender)
    .replace("{group}", input.group ?? "");
  return composePrivateReplyFallbackText(
    { prefix, snippet: input.snippet },
    input.body,
  );
}

export function privateReplyAuthorLabel(
  snapshot: Pick<
    PrivateReplySnapshot,
    "source_sender_name" | "source_sender_id" | "source_chat_title"
  >,
  options: {
    currentUserId?: string;
    selfIds?: readonly string[];
    senderNames?: ReadonlyMap<string, string> | null;
  } = {},
): string {
  const senderId = snapshot.source_sender_id ?? "";
  const known = senderId
    ? cleanString(options.senderNames?.get(senderId))
    : null;
  if (known) return known;
  if (senderId) {
    const own = new Set<string>();
    if (options.currentUserId) own.add(options.currentUserId);
    for (const id of options.selfIds ?? []) if (id) own.add(id);
    if (own.has(senderId)) return "You";
  }
  return (
    cleanString(snapshot.source_sender_name) ??
    cleanString(snapshot.source_chat_title) ??
    ""
  );
}

export function privateReplySenderLabel(
  snapshot: Pick<
    PrivateReplySnapshot,
    "source_sender_name" | "source_sender_id" | "source_chat_title"
  >,
  options: {
    currentUserId?: string;
    selfIds?: readonly string[];
    senderNames?: ReadonlyMap<string, string> | null;
  } = {},
): string | null {
  const label = privateReplyAuthorLabel(snapshot, options);
  return label === "" ? null : label;
}

export interface LegacyBlockquote {
  lines: string[];
  body: string;
  sender: string | null;
}

/**
 * Parse a legacy plain-text private reply (`> Sender: text\n> more\n\nbody`)
 * or a leading markdown blockquote so it can render as a styled quote card
 * instead of literal `>` lines.
 */
export function parseLegacyBlockquote(
  text: string | null | undefined,
): LegacyBlockquote | null {
  if (!text) return null;
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const quoteLines: string[] = [];
  let index = 0;
  for (; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = /^\s{0,3}>\s?(.*)$/.exec(line);
    if (!match) break;
    quoteLines.push(match[1] ?? "");
  }
  if (quoteLines.length === 0) return null;
  let sender: string | null = null;
  const first = quoteLines[0] ?? "";
  const senderMatch = /^([^:\n]{1,80}):\s(.*)$/.exec(first);
  if (senderMatch) {
    const candidate = (senderMatch[1] ?? "").trim();
    if (candidate && !/^https?$/i.test(candidate)) {
      sender = candidate;
      quoteLines[0] = senderMatch[2] ?? "";
    }
  }
  const body = lines
    .slice(index)
    .join("\n")
    .replace(/^\n+/, "")
    .trimEnd();
  return { lines: quoteLines, body, sender };
}

export interface PrivateReplyJumpResult {
  action: "current" | "navigate" | "unavailable";
  chatId?: string;
  messageId?: string;
  href?: string;
}

export function privateReplyJumpHref(
  chatId: string,
  messageId: string | null,
): string {
  const base = `/app/chat/${encodeURIComponent(chatId)}`;
  const target = cleanString(messageId);
  return target ? `${base}?message=${encodeURIComponent(target)}` : base;
}

export function privateReplyJumpTarget(input: {
  targetChatId?: string | null;
  targetMessageId?: string | null;
  currentChatId?: string | null;
  accessibleChatIds: ReadonlySet<string> | readonly string[];
}): PrivateReplyJumpResult {
  const targetChatId = cleanString(input.targetChatId);
  const targetMessageId = cleanString(input.targetMessageId);
  const currentChatId = cleanString(input.currentChatId);
  const usableMessageId =
    targetMessageId !== null && !targetMessageId.startsWith("local:")
      ? targetMessageId
      : null;
  if (!targetChatId) return { action: "unavailable" };
  if (targetChatId === currentChatId) {
    return usableMessageId
      ? { action: "current", messageId: usableMessageId }
      : { action: "unavailable" };
  }
  const accessible =
    input.accessibleChatIds instanceof Set
      ? input.accessibleChatIds
      : new Set(input.accessibleChatIds);
  if (!accessible.has(targetChatId)) return { action: "unavailable" };
  return {
    action: "navigate",
    chatId: targetChatId,
    ...(usableMessageId ? { messageId: usableMessageId } : {}),
    href: privateReplyJumpHref(targetChatId, usableMessageId),
  };
}

/** Whether a send failure means the server/bridge has no native private reply. */
export function isPrivateReplyUnsupportedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const record = error as Record<string, unknown>;
  const code =
    typeof record.code === "string" ? record.code.trim().toLowerCase() : "";
  const message =
    typeof record.message === "string" ? record.message.toLowerCase() : "";
  const status = typeof record.status === "number" ? record.status : undefined;
  if (
    code === "private_reply_unsupported" ||
    code === "private_reply_unavailable" ||
    code === "private_reply_invalid" ||
    code === "private_reply_source_unavailable" ||
    code.includes("private_reply") ||
    code.includes("private-reply") ||
    code === "unsupported_capability" ||
    code === "cannot_open_direct" ||
    code === "unknown_field" ||
    code === "validation_error" ||
    code === "invalid_request" ||
    code === "bad_request" ||
    code === "unsupported"
  ) {
    return true;
  }
  if (status === 409 || status === 422) return true;
  if (
    message.includes("private_reply") ||
    message.includes("private reply") ||
    message.includes("private-reply")
  ) {
    return true;
  }
  if (status === 400 || status === 404) {
    return (
      code === "" ||
      code === "not_found" ||
      code === "http_400" ||
      code === "http_404" ||
      code === "http_422"
    );
  }
  return false;
}
