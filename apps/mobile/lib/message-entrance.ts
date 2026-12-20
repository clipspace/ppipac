/**
 * Decide which bubbles should play the send/arrival entrance.
 *
 * The decision is list-level and pure so FlashList recycling can never replay
 * it: the screen keeps the ids it has already seen, and a row only animates
 * when its id is in the freshly planned set. Older pages, re-renders, edits
 * and scrolling all produce an empty set.
 */

import { FRESH_WINDOW_MS, isFresh } from "./message-fresh";

/** How long an incoming bubble entrance runs; keep in sync with MessageRow. */
export const MESSAGE_ENTRANCE_MS = 200;

/** Outgoing sends get a slightly longer slide-up from the composer. */
export const MESSAGE_SEND_ENTRANCE_MS = 300;

/** How long the screen keeps the planned ids alive (entrance + a hair). */
export const MESSAGE_ENTRANCE_CLEAR_MS = MESSAGE_SEND_ENTRANCE_MS + 60;

const OPTIMISTIC_PREFIX = "local:";

export interface EntranceMessage {
  id: string;
  client_id?: string | null;
  timestamp: string;
  direction?: "incoming" | "outgoing";
}

export interface MessageEntranceState {
  /** Every stable message key (`client_id ?? id`) on the previous plan. */
  seen: ReadonlySet<string>;
  /** Keys whose row was an optimistic `local:*` placeholder. */
  optimistic: ReadonlySet<string>;
  /**
   * Oldest timestamp ever seen in this chat, in ms. An older-page merge sits
   * older than this and must stay still even if its timestamp is recent.
   */
  oldestAt: number | null;
  /** False until the first non-empty snapshot becomes the baseline. */
  primed: boolean;
}

/** Stable identity across the optimistic → saved swap. */
export function entranceKey(message: {
  id: string;
  client_id?: string | null;
}): string {
  return message.client_id || message.id;
}

/**
 * Only a locally composed send grows out of the composer. Locally sent
 * optimistic rows always carry their idempotency `client_id`; outgoing echoes
 * from another device/bridge have none, so they keep the quieter entrance.
 */
export function isLocalSend(message: {
  direction?: "incoming" | "outgoing";
  client_id?: string | null;
}): boolean {
  return (
    message.direction === "outgoing" &&
    typeof message.client_id === "string" &&
    message.client_id.trim().length > 0
  );
}

export interface MessageEntrancePlan {
  state: MessageEntranceState;
  /** Ids whose bubble should play the entrance exactly once. */
  animate: ReadonlySet<string>;
}

const EMPTY_IDS: ReadonlySet<string> = new Set();

export function createEntranceState(): MessageEntranceState {
  return {
    seen: new Set(),
    optimistic: new Set(),
    oldestAt: null,
    primed: false,
  };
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
  const optimisticKeys = new Set<string>();
  for (const message of messages) {
    const key = entranceKey(message);
    ids.add(key);
    if (message.id.startsWith(OPTIMISTIC_PREFIX)) optimisticKeys.add(key);
  }

  if (!state.primed) {
    return {
      state: {
        seen: ids,
        optimistic: optimisticKeys,
        oldestAt: oldestOf(messages, null),
        primed: true,
      },
      animate: EMPTY_IDS,
    };
  }

  const previousOptimistic = state.optimistic ?? new Set<string>();
  let optimisticVanished = false;
  for (const key of state.seen) {
    const wasOptimistic =
      previousOptimistic.has(key) || key.startsWith(OPTIMISTIC_PREFIX);
    if (wasOptimistic && !ids.has(key)) {
      optimisticVanished = true;
      break;
    }
  }

  const animate = new Set<string>();
  for (const message of messages) {
    const key = entranceKey(message);
    if (state.seen.has(key)) continue;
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
    animate.add(key);
  }

  return {
    state: {
      seen: ids,
      optimistic: optimisticKeys,
      oldestAt: oldestOf(messages, state.oldestAt),
      primed: true,
    },
    animate: animate.size > 0 ? animate : EMPTY_IDS,
  };
}
