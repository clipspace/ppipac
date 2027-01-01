/**
 * Opening a private 1:1 chat with the sender of a group message.
 *
 * The server owns the actual "open or reuse" decision
 * (`POST /api/v1/chats/direct/from-message`). This module answers the
 * question the actions sheet needs before offering the row, maps a server
 * refusal to honest copy, builds the cross-chat source snapshot for a native
 * private reply, and keeps the navigation/fallback rules pure and testable.
 */

import { isApiError } from "@ppipac/client-core";
import type { MediaKind, MessageKind } from "@ppipac/contracts";

import type { TranslationKey } from "./i18n";
import { translateCurrent } from "./i18n/locales";
import {
  normalizePrivateReplySnapshot,
  privateReplyPreviewFromSnapshot,
  privateReplySnapshotFromMessageRecord,
  privateReplySourceLabel,
  privateReplySourceParts,
  replyPreviewText,
} from "./reply-quote";
import { isPersonJid } from "./sender-label";
import type {
  BetaMessage,
  Capabilities,
  ChatSource,
  PrivateReplySnapshot,
} from "./types";

export { privateReplyPreviewFromSnapshot } from "./reply-quote";

export type PrivateReplyUnavailableReason =
  | "not_group"
  | "not_incoming"
  | "self"
  | "missing_sender"
  | "not_person"
  | "deleted"
  | "unsupported_source"
  | "capability_disabled";

export interface PrivateReplyContext {
  chatKind?: string | null;
  direction?: string | null;
  senderId?: string | null;
  selfId?: string | null;
  source?: ChatSource | string | null;
  capabilities?: Partial<Capabilities> | null;
  deleted?: boolean;
  /**
   * View-once messages can still start a private chat, but their content is
   * never copied into the draft or snapshot.
   */
  viewOnce?: boolean;
}

/**
 * Why the "Reply privately" action cannot be offered, or `null` when it can.
 *
 * Mirrors the server gate: only a group chat, an incoming message from another
 * person, a live (non-deleted) message, and a source that advertises
 * `private_reply` (WhatsApp today; the server also hard-codes WhatsApp).
 */
export function privateReplyUnavailableReason(
  input: PrivateReplyContext,
): PrivateReplyUnavailableReason | null {
  if (input.chatKind !== "group") return "not_group";
  if (input.deleted) return "deleted";
  if (input.direction !== "incoming") return "not_incoming";
  const sender = input.senderId?.trim() ?? "";
  if (sender === "") return "missing_sender";
  const self = input.selfId?.trim() ?? "";
  if (self !== "" && sender === self) return "self";
  if (input.source !== "whatsapp") return "unsupported_source";
  if (input.capabilities?.private_reply !== true) return "capability_disabled";
  if (!isPersonJid(sender)) return "not_person";
  return null;
}

export function canReplyPrivately(input: PrivateReplyContext): boolean {
  return privateReplyUnavailableReason(input) === null;
}

function errorStatusAndCode(cause: unknown): {
  status: number | null;
  code: string;
} {
  if (isApiError(cause)) {
    return { status: cause.status, code: cause.code.trim().toLowerCase() };
  }
  if (!cause || typeof cause !== "object") {
    return { status: null, code: "" };
  }
  const record = cause as { status?: unknown; code?: unknown };
  return {
    status: typeof record.status === "number" ? record.status : null,
    code:
      typeof record.code === "string" ? record.code.trim().toLowerCase() : "",
  };
}

/** Translation key for a failed private-reply request. */
export function privateReplyErrorKey(cause: unknown): TranslationKey {
  const { status, code } = errorStatusAndCode(cause);
  if (
    code === "private_reply_unsupported" ||
    code === "private_reply_unavailable" ||
    code === "unsupported_capability" ||
    status === 409
  ) {
    return "chat.replyPrivatelyUnsupported";
  }
  if (
    code === "private_reply_peer_mismatch" ||
    code === "private_reply_self" ||
    code === "private_reply_not_group" ||
    code === "private_reply_not_direct" ||
    code === "invalid_private_reply" ||
    code === "cannot_open_direct" ||
    code === "not_found" ||
    code === "bad_request" ||
    status === 400 ||
    status === 403 ||
    status === 404
  ) {
    return "chat.replyPrivatelyUnavailable";
  }
  return "chat.replyPrivatelyFailed";
}

const MAX_SENDER_NAME_LENGTH = 80;
const MAX_CHAT_TITLE_LENGTH = 120;
const MAX_QUOTE_TEXT_LENGTH = 500;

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

function truncateQuoted(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** Keep a sender label on one line so a name cannot forge extra quote lines. */
function sanitizeSenderName(value: string | null | undefined): string {
  const cleaned = (value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return translateCurrent("beta.unknownMember");
  return truncateQuoted(cleaned, MAX_SENDER_NAME_LENGTH);
}

function sanitizeChatTitle(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned === "") return null;
  return truncateQuoted(cleaned, MAX_CHAT_TITLE_LENGTH);
}

/** Normalize line breaks, strip control characters and cap the quoted body. */
function sanitizeQuoteText(value: string): string {
  const cleaned = value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .trim();
  return truncateQuoted(cleaned, MAX_QUOTE_TEXT_LENGTH);
}

function asMessageKind(value: string | null | undefined): MessageKind | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return MESSAGE_KINDS.has(trimmed) ? (trimmed as MessageKind) : null;
}

function asMediaKind(value: string | null | undefined): MediaKind | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return MEDIA_KINDS.has(trimmed) ? (trimmed as MediaKind) : null;
}

function mediaKindForMessage(
  message: Pick<BetaMessage, "kind" | "media">,
): MediaKind | null {
  if (message.media?.kind) return message.media.kind;
  switch (message.kind) {
    case "image":
    case "video":
    case "audio":
    case "document":
    case "sticker":
      return message.kind;
    case "voice":
      return "audio";
    default:
      return null;
  }
}

export interface CreatePrivateReplySnapshotContext {
  chatId?: string | null;
  chatTitle?: string | null;
  senderName?: string | null;
}

/**
 * Build the source snapshot used by the composer quote card, the optimistic
 * bubble, the outbox retry payload and the clean-text fallback. View-once and
 * deleted content is always redacted; media-only messages keep their kind so
 * the quote shows a localized placeholder instead of an empty prefix.
 */
export function createPrivateReplySnapshot(
  message: Pick<
    BetaMessage,
    | "id"
    | "chat_id"
    | "sender_id"
    | "sender_name"
    | "kind"
    | "text"
    | "media"
    | "view_once"
    | "deleted"
    | "remote_id"
  >,
  context: CreatePrivateReplySnapshotContext = {},
): PrivateReplySnapshot {
  const viewOnce = Boolean(message.view_once);
  const deleted = Boolean(message.deleted);
  const rawText = message.text?.trim() ? sanitizeQuoteText(message.text) : null;
  const sourceText =
    viewOnce || deleted || rawText === null || rawText === "" ? null : rawText;
  const kind = asMessageKind(message.kind);
  return {
    private_reply: true,
    source_chat_id:
      (context.chatId ?? message.chat_id)?.trim() || null,
    source_chat_title: sanitizeChatTitle(context.chatTitle),
    source_sender_name: sanitizeSenderName(
      context.senderName ?? message.sender_name,
    ),
    source_sender_id: message.sender_id?.trim() || null,
    source_message_id: message.id?.trim() || null,
    source_remote_id: message.remote_id?.trim() || null,
    source_kind: kind,
    source_text_snapshot: sourceText,
    source_media_kind: mediaKindForMessage(message),
    source_view_once: viewOnce,
    source_deleted: deleted,
  };
}

/** `raw_metadata` mirror stored on the optimistic row. */
export function privateReplyRawMetadata(
  snapshot: PrivateReplySnapshot,
): BetaMessage["raw_metadata"] {
  return {
    private_reply: true,
    source_chat_id: snapshot.source_chat_id,
    source_chat_title: snapshot.source_chat_title,
    source_sender_name: snapshot.source_sender_name,
    source_sender_id: snapshot.source_sender_id,
    source_message_id: snapshot.source_message_id,
    source_remote_id: snapshot.source_remote_id,
    source_kind: snapshot.source_kind,
    source_text_snapshot: snapshot.source_text_snapshot,
    source_media_kind: snapshot.source_media_kind,
    source_view_once: snapshot.source_view_once,
    source_deleted: snapshot.source_deleted,
  } as unknown as BetaMessage["raw_metadata"];
}

/** Synthetic reply-target message seeded into the DM composer. */
export function privateReplyTargetMessage(
  snapshot: PrivateReplySnapshot,
): BetaMessage {
  const preview = privateReplyPreviewFromSnapshot(snapshot);
  return {
    id: snapshot.source_message_id ?? "",
    chat_id: snapshot.source_chat_id ?? "",
    sender_id: snapshot.source_sender_id ?? "",
    sender_name: snapshot.source_sender_name,
    direction: "incoming",
    kind: snapshot.source_kind ?? "text",
    text: snapshot.source_text_snapshot,
    media: null,
    timestamp: "",
    edited_at: null,
    deleted: snapshot.source_deleted,
    deleted_at: null,
    deleted_reason: null,
    view_once: snapshot.source_view_once,
    viewed_at: null,
    reply_to: null,
    reply: preview,
    reactions: [],
    status: "sent",
    raw_metadata: privateReplyRawMetadata(snapshot),
    poll: null,
    pending_private_reply: snapshot,
  } as unknown as BetaMessage;
}

/** The private-reply snapshot embedded in a composer reply target, if any. */
export function privateReplySnapshotForTarget(
  target: Pick<BetaMessage, "pending_private_reply"> | null | undefined,
): PrivateReplySnapshot | null {
  if (!target?.pending_private_reply) return null;
  return normalizePrivateReplySnapshot(target.pending_private_reply);
}

/** Snapshot for any message row (optimistic, failed, server echoed). */
export function privateReplySnapshotFromMessage(
  message: unknown,
): PrivateReplySnapshot | null {
  return privateReplySnapshotFromMessageRecord(message);
}

export interface PrivateReplySendFields {
  private_reply_message_id: string;
  private_reply_snapshot: PrivateReplySnapshot;
}

/**
 * Native private-reply fields for a normal send/outbox body. Returns null
 * when the source id is missing so the caller falls back to clean text instead
 * of posting an unusable native quote.
 */
export function privateReplySendFields(
  snapshot: PrivateReplySnapshot | null | undefined,
): PrivateReplySendFields | null {
  if (!snapshot || !snapshot.source_message_id) return null;
  return {
    private_reply_message_id: snapshot.source_message_id,
    private_reply_snapshot: snapshot,
  };
}

/** `Sender · Group` card title shown in the composer reply banner. */
export function privateReplyBannerTitle(snapshot: PrivateReplySnapshot): string {
  return privateReplySourceLabel({
    source_sender_name: snapshot.source_sender_name,
    source_chat_title: snapshot.source_chat_title,
  });
}

/** Localized media/voice/view-once-safe snippet for the composer banner. */
export function privateReplyBannerSnippet(
  snapshot: PrivateReplySnapshot,
): string {
  return replyPreviewText(privateReplyPreviewFromSnapshot(snapshot));
}

/** Clean one-line fallback quote used when native private reply is refused. */
export function privateReplyFallbackLine(
  snapshot: PrivateReplySnapshot,
): string {
  const snippet = replyPreviewText(privateReplyPreviewFromSnapshot(snapshot))
    .replace(/\s+/g, " ")
    .trim();
  const text = truncateQuoted(
    snippet || translateCurrent("format.messageFallback"),
    MAX_QUOTE_TEXT_LENGTH,
  );
  const { sender, group } = privateReplySourceParts({
    source_sender_name: snapshot.source_sender_name,
    source_chat_title: snapshot.source_chat_title,
  });
  return group
    ? translateCurrent("privateReply.fallbackQuote", {
        sender,
        group,
        text,
      })
    : translateCurrent("privateReply.fallbackQuoteNoGroup", { sender, text });
}

/**
 * Prefix a message body with the clean fallback quote exactly once. Never
 * emits the old raw `>` marker; keeps the user's draft intact after it.
 */
export function privateReplyFallbackBodyText(
  snapshot: PrivateReplySnapshot,
  existing: string | null | undefined,
): string {
  const line = privateReplyFallbackLine(snapshot);
  if (line === "") return existing ?? "";
  const body = existing ?? "";
  if (body.trim() === "") return line;
  if (body.startsWith(line)) return body;
  return `${line}\n\n${body}`;
}

/**
 * Rewrite an outbox/request body from a native private reply to the clean
 * text fallback: same client_id/media, source id and local snapshot stripped.
 */
export function privateReplyFallbackEntryBody<
  T extends {
    text?: string;
    private_reply_message_id?: string | null;
    private_reply_snapshot?: PrivateReplySnapshot | null;
  },
>(body: T): T | null {
  if (
    !body.private_reply_message_id &&
    !body.private_reply_snapshot
  ) {
    return null;
  }
  const {
    private_reply_message_id: _privateReplyMessageId,
    private_reply_snapshot: rawSnapshot,
    ...rest
  } = body;
  const snapshot = normalizePrivateReplySnapshot(rawSnapshot);
  const text = snapshot
    ? privateReplyFallbackBodyText(snapshot, body.text)
    : body.text;
  return {
    ...rest,
    ...(text !== undefined ? { text } : {}),
  } as T;
}

const PRIVATE_REPLY_FALLBACK_CODES = new Set([
  "private_reply_unsupported",
  "private_reply_unavailable",
  "private_reply_invalid",
  "private_reply_source_unavailable",
  "invalid_private_reply",
  "private_reply_peer_mismatch",
  "private_reply_self",
  "private_reply_not_group",
  "private_reply_not_direct",
  "unsupported_capability",
  "cannot_open_direct",
  "validation_error",
  "invalid_request",
  "bad_request",
  "unknown_field",
  "unsupported",
]);

/**
 * Server refusal that should transparently downgrade a native private reply
 * to the clean-text fallback (unsupported source, legacy server, validation).
 */
export function isPrivateReplyFallbackError(cause: unknown): boolean {
  const { status, code } = errorStatusAndCode(cause);
  if (PRIVATE_REPLY_FALLBACK_CODES.has(code)) return true;
  if (status === 409 || status === 422) return true;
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

/**
 * Clean formatted fallback prefix for legacy/no-native-send paths. Kept for
 * callers that only have message parts; the native flow builds a full snapshot.
 */
export function quoteForPrivateReply(input: {
  text?: string | null;
  senderName?: string | null;
  chatTitle?: string | null;
  kind?: string | null;
  mediaKind?: string | null;
  viewOnce?: boolean;
  deleted?: boolean;
}): string {
  const viewOnce = Boolean(input.viewOnce);
  const deleted = Boolean(input.deleted);
  const rawText =
    !viewOnce && !deleted && (input.text ?? "").trim() !== ""
      ? sanitizeQuoteText(input.text ?? "")
      : null;
  const kind = asMessageKind(input.kind);
  const mediaKind =
    asMediaKind(input.mediaKind) ??
    (kind === "image" ||
    kind === "video" ||
    kind === "audio" ||
    kind === "document" ||
    kind === "sticker"
      ? kind
      : kind === "voice"
        ? "audio"
        : null);
  const snapshot: PrivateReplySnapshot = {
    private_reply: true,
    source_chat_id: null,
    source_chat_title: sanitizeChatTitle(input.chatTitle),
    source_sender_name: sanitizeSenderName(input.senderName),
    source_sender_id: null,
    source_message_id: null,
    source_remote_id: null,
    source_kind: kind,
    source_text_snapshot: rawText === "" ? null : rawText,
    source_media_kind: mediaKind,
    source_view_once: viewOnce,
    source_deleted: deleted,
  };
  const line = privateReplyFallbackLine(snapshot);
  return line === "" ? "" : `${line}\n\n`;
}

/**
 * Add a private-reply quote to an existing draft exactly once. Retrying the
 * action (or opening the same chat again) must not stack duplicate quotes.
 */
export function prependPrivateReplyQuote(
  existing: string,
  quote: string,
): string {
  if (quote === "") return existing;
  return existing.startsWith(quote) ? existing : quote + existing;
}

/* -------------------------------------------------------------------------- */
/* Pending seed across navigation (group action -> DM screen)                 */
/* -------------------------------------------------------------------------- */

const pendingPrivateReplies = new Map<string, PrivateReplySnapshot>();
const pendingPrivateReplyListeners = new Set<(chatId: string) => void>();

/** Store a source snapshot for the DM screen that is about to open. */
export function stashPendingPrivateReply(
  chatId: string,
  snapshot: PrivateReplySnapshot,
): void {
  const id = chatId.trim();
  if (!id) return;
  pendingPrivateReplies.set(id, snapshot);
  for (const listener of [...pendingPrivateReplyListeners]) listener(id);
}

/** Consume the pending seed for one chat (only once). */
export function takePendingPrivateReply(
  chatId: string,
): PrivateReplySnapshot | null {
  const id = chatId.trim();
  if (!id) return null;
  const snapshot = pendingPrivateReplies.get(id) ?? null;
  if (snapshot) pendingPrivateReplies.delete(id);
  return snapshot;
}

export function peekPendingPrivateReply(
  chatId: string,
): PrivateReplySnapshot | null {
  return pendingPrivateReplies.get(chatId.trim()) ?? null;
}

export function clearPendingPrivateReply(chatId: string): void {
  pendingPrivateReplies.delete(chatId.trim());
}

export function clearAllPendingPrivateReplies(): void {
  pendingPrivateReplies.clear();
}

export function subscribePendingPrivateReply(
  listener: (chatId: string) => void,
): () => void {
  pendingPrivateReplyListeners.add(listener);
  return () => {
    pendingPrivateReplyListeners.delete(listener);
  };
}

/* -------------------------------------------------------------------------- */
/* Quote jump to the source group chat                                        */
/* -------------------------------------------------------------------------- */

export interface PrivateReplyJumpTarget {
  sourceChatId?: string | null;
  sourceMessageId?: string | null;
  sourceChatTitle?: string | null;
  sourceSenderName?: string | null;
}

export type PrivateReplyJumpPlan =
  | { kind: "same_chat"; messageId: string }
  | { kind: "open_chat"; chatId: string; messageId: string }
  | { kind: "unavailable" };

/** Decide where tapping a private-reply quote card goes. */
export function planPrivateReplyJump(
  target: PrivateReplyJumpTarget,
  currentChatId: string,
): PrivateReplyJumpPlan {
  const chatId = target.sourceChatId?.trim() ?? "";
  const messageId = target.sourceMessageId?.trim() ?? "";
  if (chatId === "" || messageId === "") return { kind: "unavailable" };
  if (chatId === currentChatId.trim()) {
    return { kind: "same_chat", messageId };
  }
  return { kind: "open_chat", chatId, messageId };
}

/* -------------------------------------------------------------------------- */
/* Legacy plain-text `> ...` quotes (sent by older clients)                    */
/* -------------------------------------------------------------------------- */

export interface LegacyQuotedText {
  quote: string;
  body: string;
}

/**
 * Split a legacy `> Sender: text` prefix from the reply body so the renderer
 * can draw a styled blockquote instead of a literal greater-than character.
 */
export function splitLegacyQuotedText(
  text: string | null | undefined,
): LegacyQuotedText | null {
  if (typeof text !== "string" || text === "") return null;
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (!/^> ?/.test(lines[0] ?? "")) return null;
  let index = 0;
  const quoteLines: string[] = [];
  while (index < lines.length && /^>/.test(lines[index]!)) {
    quoteLines.push(lines[index]!.replace(/^> ?/, ""));
    index += 1;
  }
  while (index < lines.length && lines[index]!.trim() === "") index += 1;
  const body = lines.slice(index).join("\n");
  const quote = quoteLines.join("\n").replace(/\s+$/, "");
  if (quote === "" && body === "") return null;
  return { quote, body };
}
