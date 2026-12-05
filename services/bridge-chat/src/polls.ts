import { createHash } from "node:crypto";

import { nowRfc3339 } from "./util.js";
import { isUuid } from "./validation.js";
import type {
  Poll,
  PollInput,
  PollInputOption,
  PollOption,
  PollTotal,
  PollVote,
} from "./types.js";

export interface NormalizedPollInput {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
}

/**
 * Map any network poll id to the server's `Poll.id` contract, which is a UUID.
 *
 * Telegram/Discord/Slack/Matrix all identify a poll by a network message or
 * event id that is not a UUID. Deriving a stable v5-style UUID from SHA-256
 * keeps the same poll id across updates and reconnects; real UUIDs pass through.
 */
export function pollUuid(value: string): string {
  if (isUuid(value)) return value;
  const digest = createHash("sha256").update(value).digest();
  digest[6] = (digest[6]! & 0x0f) | 0x50;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function normalizePollOptions(
  options: Array<string | PollInputOption>,
): PollOption[] {
  return options.map((option, index) => {
    if (typeof option === "string") {
      return { id: `opt-${index + 1}`, text: option };
    }
    return {
      id: option.id ?? `opt-${index + 1}`,
      text: option.text,
    };
  });
}

export function normalizePollInput(input: PollInput, fallbackId: string): NormalizedPollInput {
  return {
    id: pollUuid(input.id ?? fallbackId),
    question: input.question,
    options: normalizePollOptions(input.options),
    multiple: input.multiple ?? false,
    anonymous: input.anonymous ?? true,
    expires_at: input.expires_at ?? null,
  };
}

export function emptyPoll(
  input: NormalizedPollInput,
  native: boolean,
  pollId: string = input.id,
): Poll {
  return {
    id: pollUuid(pollId),
    question: input.question,
    options: input.options,
    multiple: input.multiple,
    anonymous: input.anonymous,
    expires_at: input.expires_at,
    closed: false,
    native,
    votes: [],
    totals: input.options.map((option) => ({ option_id: option.id, count: 0 })),
  };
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

/** Replace a voter's previous choices (polls accept one ballot per voter). */
export function applyVote(
  poll: Poll,
  voterId: string,
  optionIds: string[],
  voterName: string | null = null,
): Poll {
  const valid = new Set(poll.options.map((option) => option.id));
  const selected = optionIds.filter((id) => valid.has(id));
  const at = nowRfc3339();
  const votes = poll.votes.filter((vote) => vote.voter_id !== voterId);
  const unique = [...new Set(selected)];
  for (const optionId of unique) {
    votes.push({ option_id: optionId, voter_id: voterId, voter_name: voterName, at });
  }
  return {
    ...poll,
    votes,
    totals: computeTotals(poll.options, votes),
  };
}

export function closePoll(poll: Poll): Poll {
  return {
    ...poll,
    closed: true,
    totals: computeTotals(poll.options, poll.votes),
  };
}

export function pollFromVotes(
  poll: Poll,
  votes: PollVote[],
): Poll {
  return {
    ...poll,
    votes,
    totals: computeTotals(poll.options, votes),
  };
}
