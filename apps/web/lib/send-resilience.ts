import type { Message } from "@ppipac/contracts";

import type { BetaMessageCreate } from "@/lib/beta";
import { isReservedClientId, type CaptionRetryTarget } from "@/lib/media-group";
import {
  parsePrivateReplySnapshot,
  type PrivateReplySnapshot,
} from "@/lib/private-reply";

/** Whether a failed outgoing row can be retried through the send endpoint. */
export function canRetryMessage(
  message: Pick<Message, "id" | "direction" | "status" | "client_id">,
): boolean {
  if (message.direction !== "outgoing" || message.status !== "failed") {
    return false;
  }
  if (message.id.startsWith("local:")) return true;
  const clientId = message.client_id?.trim() ?? "";
  return clientId !== "" && !isReservedClientId(clientId);
}

type RetrySource = Pick<
  Message,
  | "id"
  | "client_id"
  | "direction"
  | "status"
  | "text"
  | "media"
  | "reply_to"
  | "view_once"
  | "mentions"
  | "raw_metadata"
  | "reply"
> & {
  thread_id?: string | null;
  pending_mentions?: string[];
  pending_mention_all?: boolean;
  pending_media_id?: string | null;
  private_reply_message_id?: string | null;
};

function retryPrivateReplyMeta(message: unknown): PrivateReplySnapshot | null {
  if (!message || typeof message !== "object") return null;
  const record = message as Record<string, unknown>;
  return (
    parsePrivateReplySnapshot(record.reply) ??
    parsePrivateReplySnapshot(record.raw_metadata)
  );
}

/**
 * Rebuild the idempotent send body for a failed row. Reuses the original
 * `client_id` so the server claims the failed row instead of duplicating it,
 * and preserves reply/thread/view-once/mentions metadata.
 */
export function buildRetryBody(
  message: RetrySource,
  options: {
    newClientId?: string;
    mentionIds?: readonly string[] | null;
  } = {},
): BetaMessageCreate | null {
  const clientId = (message.client_id ?? "").trim() || options.newClientId?.trim();
  if (!clientId || isReservedClientId(clientId)) return null;
  const text = message.text && message.text.trim() !== "" ? message.text : undefined;
  const mediaId = message.media?.id ?? message.pending_media_id ?? undefined;
  if (!text && !mediaId) return null;
  const mapped =
    options.mentionIds && options.mentionIds.length > 0
      ? [...options.mentionIds]
      : message.pending_mentions && message.pending_mentions.length > 0
        ? [...message.pending_mentions]
        : (message.mentions ?? [])
            .map((mention) => mention.token?.trim() ?? "")
            .filter((token) => token !== "");
  const raw = message.raw_metadata;
  const mentionAll =
    message.pending_mention_all === true ||
    Boolean(raw && typeof raw === "object" && (raw as Record<string, unknown>).mention_all === true);
  const privateMeta = retryPrivateReplyMeta(message);
  const privateReplyId =
    (message.private_reply_message_id ?? "").trim() ||
    privateMeta?.source_message_id ||
    null;
  return {
    client_id: clientId,
    ...(text ? { text } : {}),
    ...(mediaId ? { media_ids: [mediaId] } : {}),
    ...(privateReplyId
      ? { private_reply_message_id: privateReplyId }
      : message.reply_to
        ? { reply_to: message.reply_to }
        : {}),
    ...(message.thread_id ? { thread_id: message.thread_id } : {}),
    ...(message.view_once ? { view_once: true } : {}),
    ...(mapped.length > 0 ? { mentions: mapped } : {}),
    ...(mentionAll ? { mention_all: true } : {}),
  };
}

/** Rebuild a linked caption retry via its companion media send. */
export function buildCaptionRetryBody(
  caption: Pick<Message, "text" | "mentions" | "raw_metadata"> & {
    pending_mentions?: string[];
    pending_mention_all?: boolean;
  },
  target: CaptionRetryTarget,
): BetaMessageCreate {
  const text = caption.text ?? "";
  const mapped =
    caption.pending_mentions && caption.pending_mentions.length > 0
      ? [...caption.pending_mentions]
      : (caption.mentions ?? [])
          .map((mention) => mention.token?.trim() ?? "")
          .filter((token) => token !== "");
  const raw = caption.raw_metadata;
  const mentionAll =
    caption.pending_mention_all === true ||
    Boolean(raw && typeof raw === "object" && (raw as Record<string, unknown>).mention_all === true);
  return {
    client_id: target.clientId,
    ...(text ? { text } : {}),
    media_ids: [target.mediaId],
    ...(target.replyTo ? { reply_to: target.replyTo } : {}),
    ...(target.threadId ? { thread_id: target.threadId } : {}),
    ...(target.viewOnce ? { view_once: true } : {}),
    ...(mapped.length > 0 ? { mentions: mapped } : {}),
    ...(mentionAll ? { mention_all: true } : {}),
  };
}
