import type {
  Message,
  MessageReplyMedia,
  MessageReplyPreview,
} from "@ppipac/contracts";

import { mediaKindLabel, messageKindLabel, truncate } from "@/lib/format";

const REPLY_TEXT_MAX = 140;

export interface ReplyQuote {
  /** Display name for the quoted author, or empty when redacted/neutral. */
  author: string;
  snippet: string;
  timestamp: string | null;
  /** Loaded local id to jump to, or null when the target is not reachable. */
  targetId: string | null;
  deleted: boolean;
  /** True when only the honest "earlier message" placeholder is available. */
  pending: boolean;
}

function cleanText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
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
    default:
      return "View-once media";
  }
}

function kindLabel(kind: string): string {
  if (kind === "poll") return "Poll";
  return messageKindLabel(kind as Parameters<typeof messageKindLabel>[0]);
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
  if (message.view_once) {
    return {
      id: message.id,
      direction: message.direction,
      sender_id: message.sender_id || null,
      sender_name: message.sender_name ?? null,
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
    sender_name: message.sender_name ?? null,
    kind: message.kind,
    text: text ? truncate(text.replace(/\s+/g, " "), REPLY_TEXT_MAX) : null,
    media,
    deleted: false,
    created_at: message.timestamp,
  };
}

function replyAuthor(
  preview: MessageReplyPreview,
  chatTitle: string,
  currentUserId: string,
): string {
  if (preview.direction === "outgoing") return "You";
  if (
    preview.direction !== "incoming" &&
    currentUserId &&
    preview.sender_id === currentUserId
  ) {
    return "You";
  }
  return cleanText(preview.sender_name) ?? chatTitle;
}

function replySnippet(preview: MessageReplyPreview): string {
  if (preview.deleted) return "Message deleted";
  const text = cleanText(preview.text);
  if (text) return truncate(text.replace(/\s+/g, " "), REPLY_TEXT_MAX);
  if (preview.media) return mediaKindLabel(preview.media.kind);
  if (preview.kind) return kindLabel(preview.kind);
  return "Attachment";
}

function quoteFromPreview(
  preview: MessageReplyPreview,
  chatTitle: string,
  currentUserId: string,
  targetIdOverride?: string | null,
): ReplyQuote {
  if (preview.deleted) {
    return {
      author: "",
      snippet: "Message deleted",
      timestamp: preview.created_at ?? null,
      targetId: preview.id ?? targetIdOverride ?? null,
      deleted: true,
      pending: false,
    };
  }
  return {
    author: replyAuthor(preview, chatTitle, currentUserId),
    snippet: replySnippet(preview),
    timestamp: preview.created_at ?? null,
    targetId: preview.id ?? targetIdOverride ?? null,
    deleted: false,
    pending: false,
  };
}

export interface ResolveReplyQuoteOptions {
  chatTitle: string;
  currentUserId?: string;
  /** Target found in the loaded message page, if any. */
  loadedMessage?: Message | null;
  /** Target loaded separately through the context endpoint, if any. */
  contextMessage?: Message | null;
}

/**
 * Render a reply quote without requiring the target to be in the loaded page.
 * Priority: the server-hydrated `message.reply` snapshot, then a loaded/context
 * target, then an honest placeholder while unavailable or loading.
 */
export function resolveReplyQuote(
  message: Message,
  options: ResolveReplyQuoteOptions,
): ReplyQuote | null {
  if (!message.reply_to && !message.reply) return null;
  const { chatTitle, currentUserId = "", loadedMessage = null, contextMessage = null } =
    options;
  if (message.reply) {
    return quoteFromPreview(
      message.reply,
      chatTitle,
      currentUserId,
      loadedMessage?.id ?? contextMessage?.id ?? null,
    );
  }
  const target = loadedMessage ?? contextMessage;
  if (target) {
    return quoteFromPreview(
      replyPreviewFromMessage(target),
      chatTitle,
      currentUserId,
      target.id,
    );
  }
  return {
    author: "Earlier message",
    snippet: "This reply points to a message outside the loaded history.",
    timestamp: null,
    targetId: null,
    deleted: false,
    pending: true,
  };
}

/**
 * Pick reply targets that still need a bounded context fetch: no hydrated
 * preview, not already in the loaded page or reply lookup map, and not already
 * requested during this conversation session. Preserves message order and
 * returns at most `limit` unique ids.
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
    const targetId = message.reply_to;
    if (!targetId || message.reply) continue;
    if (targetId.startsWith("local:")) continue;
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
