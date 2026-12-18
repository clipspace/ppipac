/**
 * Decide which bubbles should play the send/arrival entrance.
 *
 * The decision is list-level and pure so FlashList recycling can never replay
 * it: the screen keeps the ids it has already seen, and a row only animates
 * when its id is in the freshly planned set. Older pages, re-renders, edits
 * and scrolling all produce an empty set.
 */

import { FRESH_WINDOW_MS, isFresh } from "./message-fresh";

/** How long the bubble entrance runs; keep in sync with MessageRow. */
export const MESSAGE_ENTRANCE_MS = 200;

/** How long the screen keeps the planned ids alive (entrance + a hair). */
export const MESSAGE_ENTRANCE_CLEAR_MS = 260;

const OPTIMISTIC_PREFIX = "local:";

export interface EntranceMessage {
  id: string;
  timestamp: string;
  direction?: "incoming" | "outgoing";
}

export interface MessageEntranceState {
  /** Every message id already present on the previous plan. */
  seen: ReadonlySet<string>;
  /**
   * Oldest timestamp ever seen in this chat, in ms. An older-page merge sits
   * older than this and must stay still even if its timestamp is recent.
   */
  oldestAt: number | null;
  /** False until the first non-empty snapshot becomes the baseline. */
  primed: boolean;
}

export interface MessageEntrancePlan {
  state: MessageEntranceState;
  /** Ids whose bubble should play the entrance exactly once. */
  animate: ReadonlySet<string>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

export function createEntranceState(): MessageEntranceState {
  return { seen: new Set(), oldestAt: null, primed: false };
}

function timeValue(timestamp: string): number {
  const value = new Date(timestamp).getTime();
  return Number.isFinite(value) ? value : NaN;
}

function oldestOf(
  messages: readonly EntranceMessage[],
  previous: number | null,
): number | null {
  let oldest = previous;
  for (const message of messages) {
    const at = timeValue(message.timestamp);
    if (!Number.isFinite(at)) continue;
    oldest = oldest === null ? at : Math.min(oldest, at);
  }
  return oldest;
}

/**
 * Advance the entrance state with the latest message log.
 *
 * - The first non-empty snapshot is a baseline: opening a chat or loading its
 *   history animates nothing.
 * - A later unseen id animates only when it is fresh (sent/received just now)
 *   and not older than the oldest loaded message (so an older-page merge is
 *   silent).
 * - When an optimistic `local:*` id is replaced by its saved server id in the
 *   same update, the saved outgoing id is a replacement, not a new bubble, and
 *   does not animate again.
 * - An empty snapshot keeps the state so a transient empty list cannot make the
 *   loaded history replay as new.
 */
export function planMessageEntrance(
  state: MessageEntranceState,
  messages: readonly EntranceMessage[],
  now: number,
  windowMs = FRESH_WINDOW_MS,
): MessageEntrancePlan {
  if (messages.length === 0) {
    return { state, animate: EMPTY_IDS };
  }

  const ids = new Set<string>();
  for (const message of messages) ids.add(message.id);

  if (!state.primed) {
    return {
      state: { seen: ids, oldestAt: oldestOf(messages, null), primed: true },
      animate: EMPTY_IDS,
    };
  }

  let optimisticVanished = false;
  for (const id of state.seen) {
    if (id.startsWith(OPTIMISTIC_PREFIX) && !ids.has(id)) {
      optimisticVanished = true;
      break;
    }
  }

  const animate = new Set<string>();
  for (const message of messages) {
    if (state.seen.has(message.id)) continue;
    const optimistic = message.id.startsWith(OPTIMISTIC_PREFIX);
    if (optimisticVanished && message.direction === "outgoing") continue;
    const at = timeValue(message.timestamp);
    if (!optimistic) {
      if (!isFresh(message.timestamp, now, windowMs)) continue;
      if (
        state.oldestAt !== null &&
        Number.isFinite(at) &&
        at < state.oldestAt
      ) {
        continue;
      }
    }
    animate.add(message.id);
  }

  return {
    state: {
      seen: ids,
      oldestAt: oldestOf(messages, state.oldestAt),
      primed: true,
    },
    animate: animate.size > 0 ? animate : EMPTY_IDS,
  };
}
