/**
 * Pure rules for moving an existing server-side failed outgoing row back into
 * the persistent outbox. The server already stored the row (with its
 * `client_id` and uploaded media id), so a retry is just another queued send
 * with the same idempotency key: wire/sync/realtime/cache refresh can all call
 * this without needing the composer or a live screen.
 *
 * Deliberately pure so every rule is testable in Node.
 */

import {
  classifyOutboxFailure,
  isOutboxLocalMediaMarker,
  parseServerSendError,
} from "./outbox";
import {
  isLinkedCaptionMessage,
  isReservedClientId,
} from "./media-group";
import { isOptimisticId, messageClientId } from "./message-cache";
import type { BetaMessage, BetaMessageCreate } from "./types";

export interface OutboxFailedRequeue {
  chatId: string;
  optimisticId: string;
  body: BetaMessageCreate;
}

const MEDIA_KINDS = new Set([
  "image",
  "video",
  "audio",
  "voice",
  "document",
  "sticker",
]);

function failedMessageMediaId(message: BetaMessage): string | null {
  const mediaId = message.media?.id;
  if (typeof mediaId === "string" && mediaId.trim().length > 0) {
    return mediaId.trim();
  }
  const pending = message.pending_media_id;
  if (
    typeof pending === "string" &&
    pending.trim().length > 0 &&
    !isOutboxLocalMediaMarker(pending)
  ) {
    return pending.trim();
  }
  return null;
}

/** Build the outbox send body for a saved failed server row. */
export function outboxBodyFromFailedMessage(
  message: BetaMessage,
): BetaMessageCreate | null {
  if (message.direction !== "outgoing" || message.status !== "failed") {
    return null;
  }
  if (message.deleted) return null;
  if (isOptimisticId(message.id)) return null;
  const clientId = messageClientId(message);
  if (!clientId) return null;
  // Reserved caption rows cannot be posted directly; the linked media row owns
  // the retryable client id (handled by the screen's caption retry path).
  if (isReservedClientId(clientId) || isLinkedCaptionMessage(message)) {
    return null;
  }
  const text = message.text?.trim() ? message.text : undefined;
  const mediaId = failedMessageMediaId(message);
  const poll =
    message.poll && !message.poll.closed
      ? {
          question: message.poll.question,
          options: message.poll.options.map((option) => option.text),
          multiple: message.poll.multiple,
          anonymous: message.poll.anonymous,
          expires_at: message.poll.expires_at ?? null,
        }
      : undefined;
  if (!text && !mediaId && !poll) return null;
  if (MEDIA_KINDS.has(message.kind) && !mediaId && !text && !poll) {
    return null;
  }
  const mentionIds = (message.mentions ?? [])
    .map((mention) => mention.token?.trim() ?? "")
    .filter((token) => token.length > 0);
  return {
    client_id: clientId,
    ...(text ? { text } : {}),
    ...(mediaId ? { media_ids: [mediaId] } : {}),
    ...(message.reply_to ? { reply_to: message.reply_to } : {}),
    ...(message.thread_id ? { thread_id: message.thread_id } : {}),
    ...(message.view_once ? { view_once: true } : {}),
    ...(mentionIds.length > 0 ? { mentions: mentionIds } : {}),
    ...(message.pending_mention_all ? { mention_all: true } : {}),
    ...(poll ? { poll } : {}),
  } as BetaMessageCreate;
}

/** Whether a failed server row should be auto-requeued without user action. */
export function shouldAutoRequeueFailedMessage(message: BetaMessage): boolean {
  if (message.direction !== "outgoing" || message.status !== "failed") {
    return false;
  }
  if (message.deleted || isOptimisticId(message.id)) return false;
  const error = parseServerSendError(message);
  if (!error) return false;
  return classifyOutboxFailure({ code: error.code }) === "retryable";
}

/** Full candidate for auto-requeueing a failed server row, or null. */
export function autoRequeueCandidate(
  message: BetaMessage,
): OutboxFailedRequeue | null {
  if (!shouldAutoRequeueFailedMessage(message)) return null;
  const body = outboxBodyFromFailedMessage(message);
  if (!body) return null;
  return {
    chatId: message.chat_id,
    optimisticId: message.id,
    body,
  };
}

/** Candidate for a manual Try again on any failed server row. */
export function manualRetryCandidate(
  message: BetaMessage,
): OutboxFailedRequeue | null {
  if (message.direction !== "outgoing" || message.status !== "failed") {
    return null;
  }
  if (isOptimisticId(message.id)) return null;
  const body = outboxBodyFromFailedMessage(message);
  if (!body) return null;
  return {
    chatId: message.chat_id,
    optimisticId: message.id,
    body,
  };
}
