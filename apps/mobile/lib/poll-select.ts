//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Ballot selection rules for the poll card.
 *
 * WhatsApp polls are not vote-once: tapping another option moves the ballot,
 * and tapping the option you already chose takes it back. The card sends the
 * *full* new selection every time (an empty one is a retraction), so the rules
 * live here as pure functions that can be tested without React.
 */

import type { Poll } from "./types";

/**
 * The selection a tap produces.
 * - single choice: another option replaces the ballot, the current one clears it;
 * - multi choice: the tapped option toggles in or out.
 */
export function nextPollBallot(
  poll: Poll,
  current: string[],
  tapped: string,
): string[] {
  if (!poll.options.some((option) => option.id === tapped)) return [...current];
  if (poll.multiple) {
    return current.includes(tapped)
      ? current.filter((id) => id !== tapped)
      : [...current, tapped];
  }
  return current.includes(tapped) ? [] : [tapped];
}

/** Order-insensitive comparison of two ballots. */
export function sameBallot(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a);
  return b.every((id) => seen.has(id));
}

/**
 * The ballot a tap should send, or `null` when nothing may be sent.
 *
 * `pending` is the card's "a request is in flight" flag: a second tap during a
 * save must never fire a competing ballot, because both would be applied in
 * arrival order and the loser would silently overwrite the winner.
 */
export function ballotToSend(
  poll: Poll,
  current: string[],
  tapped: string,
  pending: boolean,
): string[] | null {
  if (pending) return null;
  const next = nextPollBallot(poll, current, tapped);
  return sameBallot(current, next) ? null : next;
}
