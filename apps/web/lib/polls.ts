import type { ChatSource, Poll, PollCreateRequest, PollVote } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";

export const MIN_POLL_OPTIONS = 2;
export const MAX_POLL_OPTIONS = 10;
export const MAX_POLL_QUESTION = 500;
export const MAX_POLL_OPTION = 200;

export interface PollDraft {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  /** `datetime-local` value, or an empty string for no expiry. */
  expiresAt: string;
}

export type PollDraftErrors = Record<string, string>;

export type PollDraftResult =
  | { ok: true; request: PollCreateRequest }
  | { ok: false; errors: PollDraftErrors };

export function newPollDraft(): PollDraft {
  return {
    question: "",
    options: ["", ""],
    multiple: false,
    anonymous: false,
    expiresAt: "",
  };
}

export function canAddPollOption(draft: PollDraft): boolean {
  return draft.options.length < MAX_POLL_OPTIONS;
}

export function canRemovePollOption(draft: PollDraft): boolean {
  return draft.options.length > MIN_POLL_OPTIONS;
}

export function validatePollDraft(
  draft: PollDraft,
  now: Date = new Date(),
): PollDraftResult {
  const errors: PollDraftErrors = {};
  const question = draft.question.trim();

  if (!question) {
    errors.question = "Write a question.";
  } else if (question.length > MAX_POLL_QUESTION) {
    errors.question = `Keep the question under ${MAX_POLL_QUESTION} characters.`;
  }

  const options: string[] = [];
  const seen = new Set<string>();
  draft.options.forEach((raw, index) => {
    const value = raw.trim();
    if (!value) {
      errors[`option-${index}`] = "Write text for this option.";
      return;
    }
    if (value.length > MAX_POLL_OPTION) {
      errors[`option-${index}`] = `Keep this option under ${MAX_POLL_OPTION} characters.`;
      return;
    }
    const fingerprint = value.toLocaleLowerCase();
    if (seen.has(fingerprint)) {
      errors[`option-${index}`] = "Each option needs different text.";
      return;
    }
    seen.add(fingerprint);
    options.push(value);
  });

  if (draft.options.length < MIN_POLL_OPTIONS) {
    errors.options = `Add at least ${MIN_POLL_OPTIONS} options.`;
  } else if (draft.options.length > MAX_POLL_OPTIONS) {
    errors.options = `A poll can have at most ${MAX_POLL_OPTIONS} options.`;
  }

  let expiresAt: string | undefined;
  if (draft.expiresAt.trim()) {
    const parsed = new Date(draft.expiresAt);
    if (Number.isNaN(parsed.getTime())) {
      errors.expiresAt = "That expiry date is not valid.";
    } else if (parsed.getTime() <= now.getTime()) {
      errors.expiresAt = "The expiry must be in the future.";
    } else {
      expiresAt = parsed.toISOString();
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };

  return {
    ok: true,
    request: {
      question,
      options,
      multiple: draft.multiple,
      anonymous: draft.anonymous,
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    },
  };
}

function votesFor(poll: Poll): PollVote[] {
  return Array.isArray(poll.votes) ? poll.votes : [];
}

/**
 * Native polls may only expose aggregate totals; local polls expose votes and
 * totals. Prefer totals when the server sends them, otherwise count votes.
 */
export function pollOptionCounts(poll: Poll): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const option of poll.options ?? []) counts[option.id] = 0;

  if (Array.isArray(poll.totals) && poll.totals.length > 0) {
    for (const total of poll.totals) {
      if (!total || typeof total.option_id !== "string") continue;
      counts[total.option_id] = Math.max(0, Math.round(total.count ?? 0));
    }
    return counts;
  }

  for (const vote of votesFor(poll)) {
    if (!vote || typeof vote.option_id !== "string") continue;
    counts[vote.option_id] = (counts[vote.option_id] ?? 0) + 1;
  }
  return counts;
}

export function pollTotalVotes(poll: Poll): number {
  const counts = pollOptionCounts(poll);
  return Object.values(counts).reduce((sum, count) => sum + count, 0);
}

export function pollPercent(count: number, total: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((Math.max(0, count) / total) * 100);
}

export function selectedOptionIds(poll: Poll, voterId: string | null): string[] {
  if (!voterId) return [];
  const ids = new Set<string>();
  for (const vote of votesFor(poll)) {
    if (vote.voter_id === voterId) ids.add(vote.option_id);
  }
  return [...ids];
}

export function hasVoted(poll: Poll, voterId: string | null): boolean {
  return selectedOptionIds(poll, voterId).length > 0;
}

export function votersForOption(poll: Poll, optionId: string): PollVote[] {
  return votesFor(poll).filter((vote) => vote.option_id === optionId);
}

export function voterNamesForOption(poll: Poll, optionId: string): string[] {
  if (poll.anonymous) return [];
  return votersForOption(poll, optionId)
    .map((vote) => vote.voter_name?.trim() ?? "")
    .filter((name) => name.length > 0);
}

export function isPollExpired(poll: Poll, now: Date = new Date()): boolean {
  if (!poll.expires_at) return false;
  const target = new Date(poll.expires_at).getTime();
  return !Number.isNaN(target) && target <= now.getTime();
}

export function isPollClosed(poll: Poll, now: Date = new Date()): boolean {
  return poll.closed === true || isPollExpired(poll, now);
}

export function pollStatusLabel(poll: Poll, now: Date = new Date()): string {
  if (poll.closed) return "Closed";
  if (isPollExpired(poll, now)) return "Expired";
  if (poll.native) return "Native poll";
  return "Local poll";
}

/** Honest copy about who can vote on a native poll. */
export function pollVoteHint(poll: Poll, source: ChatSource | null): string {
  if (poll.closed) {
    return "This poll is closed. Totals are kept in the conversation.";
  }
  if (isPollExpired(poll)) {
    return "This poll has expired. Totals are kept in the conversation.";
  }
  if (poll.native) {
    const label = source ? SOURCE_LABELS[source] : "the source";
    return `Votes arrive from ${label}. A bot cannot vote as a person, so ppipac only records votes the network reports.`;
  }
  return "This is a local poll. ppipac counts the votes on your server and posts the result to the chat.";
}

export function pollJoinOptions(options: string[]): string {
  return options.length === 1
    ? options[0] ?? ""
    : `${options.slice(0, -1).join(", ")} and ${options[options.length - 1] ?? ""}`;
}
