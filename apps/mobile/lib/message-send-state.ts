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
  /** Show the quiet clock glyph on the bubble while the send is not accepted. */
  pending: boolean;
  /** Verbose copy is only for offline / long-stalled / failed states. */
  verbose: boolean;
}

export interface MessageSendContext {
  /** The device or server is offline right now. */
  offline?: boolean;
  /** The send passed the stall threshold without progress. */
  stalled?: boolean;
}

/**
 * A send without progress for this long stops being "in flight" and may show
 * the verbose queue copy; normal sends are silent with just a clock.
 */
export const MESSAGE_SEND_STALLED_AFTER_MS = 12_000;

export function messageSendState(
  message: Pick<BetaMessage, "status" | "direction">,
  entry: Pick<OutboxEntry, "status" | "attempts"> | null | undefined,
  manualRetrying = false,
  context: MessageSendContext = {},
): MessageSendState {
  const active =
    entry !== null &&
    entry !== undefined &&
    entry.status !== "sent" &&
    entry.status !== "failed";
  const retrying = manualRetrying || (active && entry.attempts > 0);
  let queued = false;
  if (active) {
    queued =
      !retrying &&
      (message.status === "pending" || message.direction === "outgoing");
  } else if (
    message.status === "pending" &&
    message.direction === "outgoing" &&
    !manualRetrying
  ) {
    // The optimistic bubble exists synchronously before its outbox row is
    // persisted: still show the quiet clock/first-send state, never an error.
    queued = true;
  }
  const pending = active || queued || retrying;
  const verbose =
    pending && Boolean(context.offline || context.stalled);
  return { queued, retrying, pending, verbose };
}

export function messageSendStatusLabelKey(
  state: MessageSendState,
): "message.retrying" | "message.queued" | null {
  // Online, in-flight sends stay quiet (subtle clock only). Verbose copy is
  // reserved for offline or genuinely stalled sends.
  if (!state.verbose) return null;
  if (state.retrying) return "message.retrying";
  if (state.queued) return "message.queued";
  return null;
}
