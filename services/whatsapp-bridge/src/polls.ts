import { createHash } from "node:crypto";

import type {
  BridgePoll,
  PollInputOption,
  PollOption,
  PollTotal,
  PollVote,
  PollVoter,
  SendPollInput,
} from "./types.js";
import { isUuid } from "./validation.js";

/**
 * Poll helpers shared by the adapters and the HTTP layer.
 *
 * WhatsApp native polls identify options by SHA-256(option text) in encrypted
 * votes, so option ids stay stable (`opt-1`, `opt-2`, …) and hashes are mapped
 * back through `hashIndexForOptions`.
 */

export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;

export interface NormalizedPollInput {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
}

export function pollOptionId(index: number): string {
  return `opt-${index + 1}`;
}

/**
 * Map any poll id to the server's `Poll.id` contract, which is a UUID.
 *
 * WhatsApp identifies a poll by its creation message id and the mock uses its
 * own prefixed ids, none of which parse as a UUID. A v5-style UUID derived from
 * SHA-256 keeps the mapping deterministic (the same WhatsApp poll keeps the
 * same id across updates and reconnects) while real UUIDs pass through.
 */
export function pollUuid(value: string): string {
  if (isUuid(value)) return value;
  const digest = createHash("sha256").update(value).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x50;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function normalizePollOptions(
  options: Array<string | PollInputOption>,
): PollOption[] {
  return options.map((option, index) => {
    if (typeof option === "string") {
      return { id: pollOptionId(index), text: option };
    }
    return {
      id: option.id ?? pollOptionId(index),
      text: option.text,
    };
  });
}

export function normalizePollInput(
  input: SendPollInput,
  fallbackId: string,
): NormalizedPollInput {
  return {
    id: input.id ?? fallbackId,
    question: input.question,
    options: normalizePollOptions(input.options),
    multiple: input.multiple ?? false,
    // WhatsApp's wire default is a public poll (hideParticipantName unset /
    // false); only an explicit caller request makes it anonymous.
    anonymous: input.anonymous ?? false,
    expires_at: input.expires_at ?? null,
  };
}

export function emptyPoll(
  input: NormalizedPollInput,
  options: {
    id?: string;
    native: boolean;
    /** Only set when the tally is known to be a lower bound. */
    countsPartial?: boolean;
  } = { native: true },
): BridgePoll {
  return {
    // The server deserializes `Poll.id` as a UUID, so never forward a raw
    // WhatsApp message id here.
    id: pollUuid(options.id ?? input.id),
    question: input.question,
    options: input.options,
    multiple: input.multiple,
    anonymous: input.anonymous,
    expires_at: input.expires_at,
    closed: false,
    native: options.native,
    ...(options.countsPartial === true ? { counts_partial: true } : {}),
    votes: [],
    voters: [],
    totals: zeroTotals(input.options),
  };
}

export function zeroTotals(options: PollOption[]): PollTotal[] {
  return options.map((option) => ({ option_id: option.id, count: 0 }));
}

export function computeTotals(
  options: PollOption[],
  votes: PollVote[],
): PollTotal[] {
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.id, 0);
  for (const vote of votes) {
    counts.set(vote.option_id, (counts.get(vote.option_id) ?? 0) + 1);
  }
  return options.map((option) => ({
    option_id: option.id,
    count: counts.get(option.id) ?? 0,
  }));
}

/**
 * Replace a voter's previous ballot. WhatsApp keeps one ballot per voter, so
 * the bridge uses this to accumulate native votes it can decrypt.
 */
export function applyVote(
  poll: BridgePoll,
  voterId: string,
  optionIds: string[],
  voterName: string | null = null,
): BridgePoll {
  const valid = new Set(poll.options.map((option) => option.id));
  const selected = [...new Set(optionIds.filter((id) => valid.has(id)))];
  const at = new Date().toISOString();
  const votes = poll.votes.filter((vote) => vote.voter_id !== voterId);
  for (const optionId of selected) {
    votes.push({ option_id: optionId, voter_id: voterId, voter_name: voterName, at });
  }
  return { ...poll, votes, totals: computeTotals(poll.options, votes) };
}

/**
 * WhatsApp identifies an option by its full 32-byte SHA-256.
 *
 * A ballot's `selectedOptions` carries the complete 32-byte digest of the
 * option text. Truncating it (an early ppipac assumption of 16 bytes) meant
 * real WhatsApp votes never resolved to any option and outgoing ballots were
 * rejected by WhatsApp's `poll_vote_invalid_option_hashes` check.
 */
export const POLL_OPTION_HASH_BYTES = 32;

/**
 * Raw `sha256(option text)` — the exact bytes a `PollVoteMessage` carries.
 * Kept as a named helper so the encoder and the matcher cannot drift again.
 */
export function optionHashBytes(text: string): Uint8Array {
  const digest = createHash("sha256").update(Buffer.from(text, "utf8")).digest();
  return new Uint8Array(digest.subarray(0, POLL_OPTION_HASH_BYTES));
}

/** Hex form of `optionHashBytes`, matching `extractPollVoteHashes`. */
export function optionHash(text: string): string {
  return Buffer.from(optionHashBytes(text)).toString("hex");
}

/**
 * Reuse option ids already known for the same labels.
 *
 * WhatsApp echoes a poll this account created as an ordinary incoming message,
 * and `extractPoll` ids options by position (`opt-1`, …) while the server may
 * have sent its own ids (UUIDs) at creation. Remapping by label keeps a later
 * vote from ppipac resolvable instead of reporting an unknown option.
 */
export function withKnownOptionIds(
  poll: BridgePoll,
  known: PollOption[] | undefined,
): BridgePoll {
  if (known === undefined || known.length === 0) return poll;
  const byText = new Map(known.map((option) => [option.text, option.id]));
  return {
    ...poll,
    options: poll.options.map((option) => {
      const id = byText.get(option.text);
      return id === undefined ? option : { ...option, id };
    }),
  };
}

/** Map SHA-256 option hash (hex) → stable option id. */
export function hashIndexForOptions(options: PollOption[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const option of options) {
    index.set(optionHash(option.text), option.id);
  }
  return index;
}

/** Resolve decrypted vote hashes to unique known option ids. */
export function optionIdsFromHashes(
  options: PollOption[],
  hashes: string[],
): string[] {
  const index = hashIndexForOptions(options);
  const ids: string[] = [];
  for (const hash of hashes) {
    const id = index.get(hash);
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Totals from one ballot per voter. */
export function totalsFromBallots(
  options: PollOption[],
  ballots: Map<string, string[]>,
): PollTotal[] {
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.id, 0);
  for (const optionIds of ballots.values()) {
    for (const optionId of new Set(optionIds)) {
      if (!counts.has(optionId)) continue;
      counts.set(optionId, (counts.get(optionId) ?? 0) + 1);
    }
  }
  return options.map((option) => ({
    option_id: option.id,
    count: counts.get(option.id) ?? 0,
  }));
}

export function pollWithTotals(
  poll: BridgePoll,
  totals: PollTotal[],
): BridgePoll {
  return { ...poll, totals };
}

/**
 * Who voted for what, from one ballot per voter.
 *
 * This is the ballot list this bridge could decrypt, nothing more: WhatsApp's
 * "hide voter names" flag does not change what it sends a linked device, so an
 * anonymous poll keeps the same entries and the `anonymous` flag travels with
 * them for the UI to label. Unknown option ids are dropped, and a retracted
 * ballot simply is not in `ballots` any more.
 */
export function votersFromBallots(
  poll: BridgePoll,
  ballots: Map<string, string[]>,
): PollVoter[] {
  const valid = new Set(poll.options.map((option) => option.id));
  const voters: PollVoter[] = [];
  for (const [id, optionIds] of ballots) {
    if (id === "") continue;
    const options = [...new Set(optionIds)].filter((optionId) =>
      valid.has(optionId),
    );
    if (options.length === 0) continue;
    voters.push({ id, options });
  }
  return voters.sort((left, right) => left.id.localeCompare(right.id));
}

/**
 * Recompute a native poll from its ballots: the per-option tally and who
 * selected what. The poll body (question, options, flags) is kept as is.
 * `nameFor` optionally supplies display names for the rebuilt voter entries.
 */
export function pollWithBallots(
  poll: BridgePoll,
  ballots: Map<string, string[]>,
  nameFor?: (voterId: string) => string | null | undefined,
): BridgePoll {
  const counted: BridgePoll = {
    ...poll,
    totals: totalsFromBallots(poll.options, ballots),
    voters: votersFromBallots(poll, ballots),
  };
  return nameFor === undefined ? counted : withVoterNames(counted, nameFor);
}

/**
 * Fill display names into a poll's voter list.
 *
 * The bridge knows network ids, not address-book names, so the caller passes
 * what it can resolve (a stored push name, the contact map, the chat title of a
 * direct chat). An existing name is never replaced, and a voter with nothing
 * resolvable stays unnamed instead of showing a raw JID as if it were a name.
 */
export function withVoterNames(
  poll: BridgePoll,
  nameFor: (voterId: string) => string | null | undefined,
): BridgePoll {
  if (poll.voters.length === 0) return poll;
  let changed = false;
  const voters = poll.voters.map((voter) => {
    const current = voter.name?.trim();
    if (current !== undefined && current !== "") return voter;
    const name = nameFor(voter.id)?.trim();
    if (name === undefined || name === "") return voter;
    changed = true;
    return { ...voter, name };
  });
  return changed ? { ...poll, voters } : poll;
}

/**
 * Fold one *decrypted* ballot into a voter → selection map.
 *
 * WhatsApp keeps exactly one ballot per voter, so a new selection replaces the
 * previous one and a ballot with no options takes the vote back. An empty
 * `hashes` list is that retraction; hashes that resolve to no known option
 * (the poll's option text changed, or the ballot belongs to another poll) are
 * not a retraction and must leave the ballot the bridge already counted alone.
 */
export function applyDecryptedBallot(
  options: PollOption[],
  ballots: Map<string, string[]>,
  voterId: string,
  hashes: string[],
): Map<string, string[]> {
  const next = new Map(ballots);
  if (voterId === "") return next;
  if (hashes.length === 0) {
    next.delete(voterId);
    return next;
  }
  const optionIds = optionIdsFromHashes(options, hashes);
  if (optionIds.length === 0) return next;
  next.set(voterId, optionIds);
  return next;
}

/**
 * Mark (or clear) the "this tally is a lower bound" flag on a native poll.
 * The field is only serialized when true, so a complete tally stays unchanged.
 */
export function withCountsPartial(
  poll: BridgePoll,
  countsPartial: boolean,
): BridgePoll {
  const { counts_partial: _previous, ...rest } = poll;
  return countsPartial ? { ...rest, counts_partial: true } : rest;
}
