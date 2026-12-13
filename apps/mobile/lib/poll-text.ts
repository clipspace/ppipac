//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Copy for the poll card. The card gets one instruction line, one footer and at
 * most one hint — the wording lives here so it can be tested and so the card
 * never grows back into a paragraph of explanation.
 */

import { canVoteInPoll, hasVotedInPoll, pollExpiryLabel, pollIsOpen } from "./beta";
import type { Capabilities, ChatSource, Poll } from "./types";

/**
 * What the ballot looks like this render:
 * - `vote`: this card is the ballot and a tap does something.
 * - `settled`: this account already voted; the server refuses changes, so the
 *   marker is history, not a control.
 * - `read_only`: closed, expired, or the source cannot cast a vote here;
 *   results only.
 */
export type PollVoteAffordance = "vote" | "settled" | "read_only";

export function pollVoteAffordance(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  source: ChatSource | null | undefined,
  now = Date.now(),
): PollVoteAffordance {
  if (!canVoteInPoll(poll, capabilities, source, now)) return "read_only";
  return hasVotedInPoll(poll, voterId) ? "settled" : "vote";
}

/** The instruction is only honest while the ballot accepts a vote. */
export function pollPrompt(poll: Poll): string {
  const choice = poll.multiple ? "Select one or more" : "Select one option";
  return poll.anonymous ? `${choice} · anonymous` : choice;
}

/** `7 votes`, plus the closed/expiry state when the poll has one. */
export function pollFooter(poll: Poll, totalVotes: number, now = Date.now()): string {
  // A partial tally is only what this device has seen, so `0 votes` would be a
  // claim the bridge cannot make. Say so instead of guessing.
  const votes = poll.counts_partial
    ? totalVotes === 0
      ? "No votes seen · partial"
      : `${totalVotes} ${totalVotes === 1 ? "vote" : "votes"} · partial`
    : `${totalVotes} ${totalVotes === 1 ? "vote" : "votes"}`;
  const expiry = poll.closed || poll.expires_at ? pollExpiryLabel(poll, now) : "";
  return expiry ? `${votes} · ${expiry}` : votes;
}

/**
 * The right-hand footer note. A settled ballot says so instead of offering the
 * Vote button; a poll that is open but cannot be voted here says why only when
 * no Closed/Expired word already does it.
 */
export function pollHint(
  poll: Poll,
  affordance: PollVoteAffordance,
  now = Date.now(),
): string | null {
  if (affordance === "settled") return "You voted";
  if (affordance === "read_only" && pollIsOpen(poll, now)) return "Results only";
  return null;
}
