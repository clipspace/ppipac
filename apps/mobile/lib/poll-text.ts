//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Copy and tally maths for the poll card. The card gets one instruction line,
 * one footer and at most one hint — the wording lives here so it can be tested
 * and so the card never grows back into a paragraph of explanation.
 */

import {
  canClosePoll,
  canVoteInPoll,
  hasVotedInPoll,
  mergePollTotals,
  pollExpiryLabel,
  pollIsOpen,
  pollStateRules,
  pollTotals,
  pollVoteCount,
  votersForOption,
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

/**
 * Multi-choice polls keep ppipac's square checkbox; a single-choice poll is a
 * radio circle. The shape is the one cue that says whether a second tap can
 * add another option.
 */
export type PollChoiceShape = "square" | "circle";

export function pollChoiceShape(
  poll: Pick<Poll, "multiple">,
): PollChoiceShape {
  return poll.multiple ? "square" : "circle";
}

/** `20 votes` / `1 vote`, or the unknown-tally notice, without extra qualifiers. */
export function pollVotesCountLabel(tally: PollTally): string {
  return tally.known
    ? translateCurrent(
        tally.total === 1 ? "poll.voteOne" : "poll.voteOther",
        { count: tally.total },
      )
    : translateCurrent("poll.noVotesSeen");
}

/** `20 votes` plus the subtle partial qualifier when the tally is a lower bound. */
export function pollVotesLabel(tally: PollTally): string {
  const count = pollVotesCountLabel(tally);
  if (!tally.known) return count;
  return `${count}${
    tally.partial ? translateCurrent("poll.partialSuffix") : ""
  }`;
}

/** Footer link copy: `20 votes ›`, opening the votes sheet. */
export function pollVotesLinkLabel(tally: PollTally): string {
  return `${pollVotesLabel(tally)} ›`;
}

/** Closed/expiry note for the card footer; empty when the poll never expires. */
export function pollExpiryText(
  poll: Poll,
  now = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  const closed = rules.honoursClosed && poll.closed;
  const expiring = rules.honoursExpiry && Boolean(poll.expires_at);
  return closed || expiring
    ? pollExpiryLabel(poll, now, source, capabilities)
    : "";
}

/** `7 votes`, the unknown tally, plus the closed/expiry state. */
export function pollFooter(
  poll: Poll,
  tally: PollTally,
  now = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const votes = pollVotesLabel(tally);
  const expiry = pollExpiryText(poll, now, source, capabilities);
  return expiry ? `${votes} · ${expiry}` : votes;
}

/** One voter's display label: contact lookup, stored name, then fallback. */
export function pollVoterLabel(
  voter: PollVoter,
  unknownLabel: string,
  lookup?: PollNameLookup | null,
): string {
  const contact = lookup?.nameFor(voter.id)?.trim();
  if (contact) return contact;
  const name = voter.name?.trim();
  return name ? name : unknownLabel;
}

/** Optional contact/participant lookup, mirroring `ContactDirectory.nameFor`. */
export interface PollNameLookup {
  nameFor(id: string): string | null;
}

export interface PollAvatar {
  /** Identity for the sender avatar fetch; never rendered as text. */
  id: string;
  /** Display label used for initials and the votes sheet. */
  label: string;
}

export interface PollAvatarStack {
  /** Up to `limit` distinct voters in the order they voted. */
  avatars: PollAvatar[];
  /** Distinct voters left off the stack. */
  overflow: number;
  /** Distinct voters available in total. */
  total: number;
}

function pollAvatarLabel(
  voter: PollVoter,
  unknownLabel: string,
  lookup?: PollNameLookup | null,
): string {
  return pollVoterLabel(voter, unknownLabel, lookup);
}

/**
 * The compact voter stack beside an option count: distinct voters only, capped
 * at `limit`, with a contact lookup able to fill a name the bridge missed. An
 * unnamed voter still gets an avatar drawn from initials under the fallback
 * label; the raw id is never shown.
 */
export function pollAvatarStack(
  voters: readonly PollVoter[],
  unknownLabel: string,
  limit = 3,
  lookup?: PollNameLookup | null,
): PollAvatarStack {
  const byId = new Map<string, PollVoter>();
  for (const voter of voters) {
    const id = voter.id?.trim();
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing || (!existing.name?.trim() && voter.name?.trim())) {
      byId.set(id, id === voter.id ? voter : { ...voter, id });
    }
  }
  const unique = [...byId.values()];
  const room = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const avatars = unique.slice(0, room).map((voter) => ({
    id: voter.id,
    label: pollAvatarLabel(voter, unknownLabel, lookup),
  }));
  return {
    avatars,
    overflow: Math.max(0, unique.length - avatars.length),
    total: unique.length,
  };
}

export interface PollOptionRow {
  id: string;
  text: string;
  count: number;
  /** The option's bare count or a dash — never a percentage. */
  countLabel: string;
  checked: boolean;
  avatars: PollAvatar[];
  avatarOverflow: number;
  voterTotal: number;
}

/**
 * The card's option rows as one pure display model: labels, selection, bare
 * vote counts and the voter stack for each option. Percentages and full voter
 * name lines stay out of the card; the votes sheet has the full names.
 */
export function pollOptionRows(
  poll: Poll,
  tally: PollTally,
  selected: readonly string[],
  unknownLabel: string,
  avatarLimit = 3,
  lookup?: PollNameLookup | null,
): PollOptionRow[] {
  const chosen = new Set(selected);
  return poll.options.map((option) => {
    const count =
      tally.counts.find((total) => total.option_id === option.id)?.count ?? 0;
    const stack = pollAvatarStack(
      votersForOption(poll, option.id),
      unknownLabel,
      avatarLimit,
      lookup,
    );
    return {
      id: option.id,
      text: option.text,
      count,
      countLabel: pollCountLabel(count, tally),
      checked: chosen.has(option.id),
      avatars: stack.avatars,
      avatarOverflow: stack.overflow,
      voterTotal: stack.total,
    };
  });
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
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string | null {
  if (affordance === "settled") return translateCurrent("poll.youVoted");
  if (
    affordance === "read_only" &&
    pollIsOpen(poll, now, source, capabilities)
  ) {
    return translateCurrent("poll.resultsOnly");
  }
  return null;
}

/** One pure card-state view so the component and tests share the same gates. */
export interface PollCardState {
  affordance: PollVoteAffordance;
  acceptingVotes: boolean;
  canClose: boolean;
  hint: string | null;
  expiry: string;
}

export function pollCardState(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  source: ChatSource | null | undefined,
  isMine: boolean,
  now = Date.now(),
  accountBacked = false,
): PollCardState {
  const affordance = pollVoteAffordance(
    poll,
    capabilities,
    voterId,
    source,
    now,
    accountBacked,
  );
  return {
    affordance,
    acceptingVotes: affordance !== "read_only",
    canClose: canClosePoll(poll, capabilities, isMine, now, source),
    hint: pollHint(poll, affordance, now, source, capabilities),
    expiry: pollExpiryText(poll, now, source, capabilities),
  };
}
