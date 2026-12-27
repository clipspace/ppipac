//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Copy and tally maths for the poll card. The card gets one instruction line,
 * one footer and at most one hint — the wording lives here so it can be tested
 * and so the card never grows back into a paragraph of explanation.
 */

import {
  canVoteInPoll,
  hasVotedInPoll,
  mergePollTotals,
  pollExpiryLabel,
  pollIsOpen,
  pollTotals,
  pollVoteCount,
} from "./beta";
import { translateCurrent } from "./i18n/locales";
import type {
  Capabilities,
  ChatSource,
  Poll,
  PollTotal,
  PollVoter,
} from "./types";

/**
 * What the ballot looks like this render:
 * - `vote`: this card is the ballot and a tap does something.
 * - `settled`: this account already voted; the marker is still a control,
 *   because a tap moves or takes back the ballot.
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
  accountBacked = false,
): PollVoteAffordance {
  if (!canVoteInPoll(poll, capabilities, source, now, accountBacked)) {
    return "read_only";
  }
  return hasVotedInPoll(poll, voterId) ? "settled" : "vote";
}

/** The instruction is only honest while the ballot accepts a vote. */
export function pollPrompt(poll: Poll): string {
  const choice = translateCurrent(
    poll.multiple ? "poll.selectOneMore" : "poll.selectOne",
  );
  return poll.anonymous ? `${choice}${translateCurrent("poll.anonymousSuffix")}` : choice;
}

export interface PollTally {
  /** Per-option counts exactly as the poll reports them. */
  counts: PollTotal[];
  /** Votes this client can see; a lower bound when `partial`. */
  total: number;
  /** The network's tally is only what this bridge counted. */
  partial: boolean;
  /**
   * False when the network's tally is simply unknown: a native poll whose
   * bridge saw no ballot at all (`counts_partial` with a zero total). `total`
   * is meaningless then and must never be rendered as a number.
   */
  known: boolean;
}

/**
 * Split "we counted this" from "we have no idea".
 *
 * WhatsApp hands a linked device no tally it did not count itself, and never
 * resends ballots. A zero seen with the `counts_partial` flag therefore means
 * "nothing reached us", not "nobody voted" — only an unflagged zero is a real
 * empty poll.
 */
export function pollTally(poll: Poll): PollTally {
  const partial = poll.native === true && poll.counts_partial === true;
  // The network tally is the count; the local ballot only fills a zero it
  // clearly missed.
  const counts = mergePollTotals(poll);
  const total = pollVoteCount(poll);
  // Knownness is the network's, not the local ballot's: a partial tally that
  // counted nothing is unknown even when this device knows its own vote.
  const network = pollTotals(poll).reduce((sum, entry) => sum + entry.count, 0);
  return {
    counts,
    total,
    partial,
    known: !partial || network > 0,
  };
}

/** The count for one option, or a dash when the tally is unknown. */
export function pollCountLabel(count: number, tally: PollTally): string {
  return tally.known ? String(count) : "–";
}

/** `7 votes`, the unknown tally, plus the closed/expiry state. */
export function pollFooter(
  poll: Poll,
  tally: PollTally,
  now = Date.now(),
): string {
  const votes = tally.known
    ? `${translateCurrent(
        tally.total === 1 ? "poll.voteOne" : "poll.voteOther",
        { count: tally.total },
      )}${tally.partial ? translateCurrent("poll.partialSuffix") : ""}`
    : translateCurrent("poll.noVotesSeen");
  const expiry = poll.closed || poll.expires_at ? pollExpiryLabel(poll, now) : "";
  return expiry ? `${votes} · ${expiry}` : votes;
}

/** One voter's display label, falling back when the bridge never named them. */
export function pollVoterLabel(
  voter: PollVoter,
  unknownLabel: string,
): string {
  const name = voter.name?.trim();
  return name ? name : unknownLabel;
}

export interface PollVoterSummary {
  /** Display labels, capped at `limit`; unnamed voters share one `×N` label. */
  labels: string[];
  /** Voters left off the inline summary. */
  extra: number;
}

/**
 * The inline list under an option: distinct named voters first, then one
 * aggregated fallback for the unnamed ones (`Unknown voter ×3`), at most
 * `limit` labels. Collapsing the fallback keeps a row from reading
 * "Unknown voter, Unknown voter, Unknown voter".
 */
export function pollVoterSummary(
  voters: readonly PollVoter[],
  unknownLabel: string,
  limit = 4,
): PollVoterSummary {
  const room = Math.max(0, limit);
  const labels: string[] = [];
  const named = new Set<string>();
  let unnamed = 0;
  let covered = 0;
  for (const voter of voters) {
    const name = voter.name?.trim();
    if (!name) {
      unnamed += 1;
      continue;
    }
    if (named.has(name)) continue;
    named.add(name);
    if (labels.length < room) {
      labels.push(name);
      covered += 1;
    }
  }
  if (unnamed > 0 && labels.length < room) {
    labels.push(unnamed === 1 ? unknownLabel : `${unknownLabel} ×${unnamed}`);
    covered += unnamed;
  }
  return { labels, extra: Math.max(0, voters.length - covered) };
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
  if (affordance === "settled") return translateCurrent("poll.youVoted");
  if (affordance === "read_only" && pollIsOpen(poll, now)) {
    return translateCurrent("poll.resultsOnly");
  }
  return null;
}
