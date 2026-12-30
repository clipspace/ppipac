/**
 * Pure bubble/send status copy rules. Kept separate from `message-row.tsx` so
 * the queued / retrying / failed precedence is testable in Node and the chat
 * screen can pass one derived state per bubble.
 */

import type { OutboxEntry } from "./outbox";
import type { BetaMessage } from "./types";

export interface MessageSendState {
  /** Outbox entry is queued/uploading/sending without a failed attempt yet. */
  queued: boolean;
  /** An outbox/manual retry is in flight or waiting out backoff. */
  retrying: boolean;
}

export function messageSendState(
  message: Pick<BetaMessage, "status" | "direction">,
  entry: Pick<OutboxEntry, "status" | "attempts"> | null | undefined,
  manualRetrying = false,
): MessageSendState {
  const active =
    entry !== null &&
    entry !== undefined &&
    entry.status !== "sent" &&
    entry.status !== "failed";
  if (manualRetrying || (active && entry.attempts > 0)) {
    return { queued: false, retrying: true };
  }
  if (active) {
    return { queued: message.status === "pending" || message.direction === "outgoing", retrying: false };
  }
  // The optimistic bubble exists synchronously before its outbox row is
  // persisted: still show the quiet queued/first-send state, never an error.
  if (message.status === "pending" && message.direction === "outgoing") {
    return { queued: true, retrying: false };
  }
  return { queued: false, retrying: false };
}

export function messageSendStatusLabelKey(
  state: MessageSendState,
): "message.retrying" | "message.queued" | null {
  if (state.retrying) return "message.retrying";
  if (state.queued) return "message.queued";
  return null;
}
