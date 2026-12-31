import type {
  Capabilities,
  ChatSource,
  Poll,
  PollCreateRequest,
  PollOption,
  PollTotal,
  PollVote,
  PollVoter,
} from "@/lib/beta";
import {
  SOURCE_LABELS,
  supportsNativePollVoting,
} from "@/lib/capabilities";
import { translate, type TranslationKey } from "@/lib/i18n/locales";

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

export type PollOptionsResult =
  | { ok: true; options: string[] }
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

/**
 * Composer option rules shared with the draft validator: trim each option,
 * refuse blanks, reject case-insensitive duplicates and enforce the 2..10
 * count and length limits. Errors are keyed by `option-<index>` so the web
 * form can stay field-level.
 */
export function validatePollOptions(
  rawOptions: readonly string[],
): PollOptionsResult {
  const errors: PollDraftErrors = {};
  const options: string[] = [];
  const seen = new Set<string>();
  const list = Array.isArray(rawOptions) ? rawOptions : [];

  list.forEach((raw, index) => {
    const value = typeof raw === "string" ? raw.trim() : "";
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

  if (list.length < MIN_POLL_OPTIONS) {
    errors.options = `Add at least ${MIN_POLL_OPTIONS} options.`;
  } else if (list.length > MAX_POLL_OPTIONS) {
    errors.options = `A poll can have at most ${MAX_POLL_OPTIONS} options.`;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, options };
}

export interface PollDraftContext {
  /** Target source for the poll. */
  source?: ChatSource | null;
  /** Resolved capabilities for the chat. */
  capabilities?: Capabilities | null;
  /** Whether this request becomes a native poll (defaults to `native_polls`). */
  native?: boolean;
}

/** Whether the composer should offer (and send) an expiry for this target. */
export function pollDraftSupportsExpiry(context: PollDraftContext = {}): boolean {
  const native =
    typeof context.native === "boolean"
      ? context.native
      : context.capabilities
        ? context.capabilities.native_polls === true
        : Boolean(context.source && context.source !== "local");
  return pollStateRules({ native }, context.source, context.capabilities)
    .honoursExpiry;
}

export function validatePollDraft(
  draft: PollDraft,
  now: Date = new Date(),
  context: PollDraftContext = {},
): PollDraftResult {
  const errors: PollDraftErrors = {};
  const question = (draft.question ?? "").trim();

  if (!question) {
    errors.question = "Write a question.";
  } else if (question.length > MAX_POLL_QUESTION) {
    errors.question = `Keep the question under ${MAX_POLL_QUESTION} characters.`;
  }

  const optionsResult = validatePollOptions(draft.options);
  if (!optionsResult.ok) Object.assign(errors, optionsResult.errors);

  let expiresAt: string | undefined;
  const expiresRaw = (draft.expiresAt ?? "").trim();
  if (expiresRaw && pollDraftSupportsExpiry(context)) {
    const parsed = new Date(expiresRaw);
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
      options: optionsResult.ok ? optionsResult.options : [],
      multiple: draft.multiple,
      anonymous: draft.anonymous,
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    },
  };
}

const POLL_DRAFT_ERROR_KEYS: Record<string, TranslationKey> = {
  "Write a question.": "poll.errorQuestionRequired",
  "Keep the question under 500 characters.": "poll.errorQuestionTooLong",
  "Add at least two options.": "poll.errorMinOptions",
  "A poll can have at most ten options.": "poll.errorMaxOptions",
  "Each option needs different text.": "poll.errorDuplicateOptions",
  "Keep this option under 200 characters.": "poll.errorOptionTooLong",
  "Write text for this option.": "poll.errorMinOptions",
  "That expiry date is not valid.": "pollComposer.closesHint",
  "The expiry must be in the future.": "pollComposer.closesHint",
};

/** Existing i18n key for a validation string, so the UI never shows English copy. */
export function pollDraftErrorKey(raw: string | null | undefined): TranslationKey | null {
  if (typeof raw !== "string") return null;
  return POLL_DRAFT_ERROR_KEYS[raw.trim()] ?? null;
}

/* -------------------------------------------------------------------------- */
/* Payload normalization (mobile `normalizePoll` parity)                       */
/* -------------------------------------------------------------------------- */

function normalizeString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function normalizeId(value: unknown): string | null {
  if (typeof value === "string" && value.length > 0) return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function normalizeCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function normalizePollOptions(input: unknown): PollOption[] {
  if (!Array.isArray(input)) return [];
  const options: PollOption[] = [];
  input.forEach((option, index) => {
    if (typeof option === "string") {
      if (option.length > 0) {
        options.push({ id: `option-${index + 1}`, text: option });
      }
      return;
    }
    if (!option || typeof option !== "object" || Array.isArray(option)) return;
    const record = option as Record<string, unknown>;
    const text =
      normalizeString(record.text) ??
      normalizeString(record.title) ??
      normalizeString(record.label);
    if (!text) return;
    options.push({
      id: normalizeId(record.id) ?? `option-${index + 1}`,
      text,
    });
  });
  return options;
}

function normalizePollVotes(input: unknown): PollVote[] {
  if (!Array.isArray(input)) return [];
  const votes: PollVote[] = [];
  for (const vote of input) {
    if (!vote || typeof vote !== "object" || Array.isArray(vote)) continue;
    const record = vote as Record<string, unknown>;
    const optionId =
      normalizeId(record.option_id) ?? normalizeId(record.optionId);
    if (!optionId) continue;
    votes.push({
      option_id: optionId,
      voter_id:
        normalizeId(record.voter_id) ??
        normalizeId(record.voterId) ??
        "unknown",
      voter_name:
        normalizeString(record.voter_name) ??
        normalizeString(record.voterName) ??
        null,
      at: normalizeString(record.at) ?? new Date().toISOString(),
    });
  }
  return votes;
}

function normalizePollVoters(
  input: unknown,
  options: PollOption[],
): PollVoter[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set(options.map((option) => option.id));
  const voters: PollVoter[] = [];
  for (const voter of input) {
    if (!voter || typeof voter !== "object" || Array.isArray(voter)) continue;
    const record = voter as Record<string, unknown>;
    const id =
      normalizeId(record.id) ??
      normalizeId(record.voter_id) ??
      normalizeId(record.voterId);
    if (!id) continue;
    const selected = Array.isArray(record.options)
      ? record.options.filter(
          (option): option is string =>
            typeof option === "string" && valid.has(option),
        )
      : [];
    const name =
      normalizeString(record.name) ??
      normalizeString(record.voter_name) ??
      normalizeString(record.voterName) ??
      undefined;
    voters.push({ id, name, options: selected });
  }
  return voters;
}

function normalizePollTotals(
  input: unknown,
  options: PollOption[],
): PollTotal[] {
  if (Array.isArray(input)) {
    const totals: PollTotal[] = [];
    for (const entry of input) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const optionId =
        normalizeId(record.option_id) ?? normalizeId(record.optionId);
      if (!optionId) continue;
      totals.push({ option_id: optionId, count: normalizeCount(record.count) });
    }
    if (totals.length > 0) return totals;
  } else if (input && typeof input === "object") {
    return Object.entries(input as Record<string, unknown>).map(
      ([optionId, count]) => ({
        option_id: optionId,
        count: normalizeCount(count),
      }),
    );
  }
  return options.map((option) => ({ option_id: option.id, count: 0 }));
}

/**
 * Defensive poll normalizer mirroring mobile `normalizePoll`: accepts either
 * `question` or `title`, string options or option objects, camelCase aliases
 * from older bridges, totals as a list or an id->count map, and keeps anonymous
 * voters as data (the UI decides labels). Returns null when there is no usable
 * question/options pair.
 */
export function normalizePoll(input: unknown): Poll | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  const question =
    normalizeString(record.question) ?? normalizeString(record.title);
  if (!question) return null;
  const options = normalizePollOptions(record.options ?? record.choices);
  if (options.length === 0) return null;
  const votes = normalizePollVotes(record.votes);
  const voters = normalizePollVoters(record.voters, options);
  const totals = normalizePollTotals(record.totals, options);
  return {
    id: normalizeId(record.id) ?? "poll",
    question,
    options,
    multiple: Boolean(record.multiple),
    anonymous: Boolean(record.anonymous),
    expires_at:
      normalizeString(record.expires_at) ??
      normalizeString(record.expiresAt) ??
      null,
    closed: Boolean(record.closed),
    native: Boolean(record.native),
    counts_partial: record.counts_partial === true,
    votes,
    voters,
    totals,
  };
}

/**
 * The poll endpoints return the Poll directly; message endpoints may wrap it.
 * Accept both shapes so a server that starts wrapping responses still works.
 */
export function pollFromResponse(input: unknown): Poll | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const record = input as Record<string, unknown>;
  return normalizePoll("poll" in record ? record.poll : record);
}

/* -------------------------------------------------------------------------- */
/* Tally maths (mobile `pollTotals`/`mergePollTotals`/`pollTally` parity)      */
/* -------------------------------------------------------------------------- */

function votesFor(poll: Poll): PollVote[] {
  return Array.isArray(poll.votes) ? poll.votes : [];
}

function votersOf(poll: Poll): PollVoter[] {
  return Array.isArray(poll.voters) ? poll.voters : [];
}

function totalsOf(poll: Poll): PollTotal[] {
  return Array.isArray(poll.totals) ? poll.totals : [];
}

function optionsOf(poll: Poll): PollOption[] {
  return Array.isArray(poll.options) ? poll.options : [];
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
   * bridge saw no ballot at all (`counts_partial` with a zero total).
   */
  known: boolean;
}

/** Per-option totals in poll option order, with ids missing at zero. */
export function pollTotals(poll: Poll): PollTotal[] {
  const options = optionsOf(poll);
  const counts = new Map<string, number>();
  for (const option of options) counts.set(option.id, 0);
  for (const total of totalsOf(poll)) {
    if (!total || typeof total.option_id !== "string") continue;
    if (!counts.has(total.option_id)) continue;
    const value = Number.isFinite(total.count)
      ? Math.max(0, Math.round(total.count))
      : 0;
    counts.set(total.option_id, (counts.get(total.option_id) ?? 0) + value);
  }

  // A local server may return votes without totals; prefer counted votes.
  // Native polls can expose totals without individual votes, so trust totals.
  const votes = votesFor(poll);
  if (!poll.native && votes.length > 0) {
    const fromVotes = new Map<string, number>();
    for (const option of options) fromVotes.set(option.id, 0);
    for (const vote of votes) {
      if (!vote || typeof vote.option_id !== "string") continue;
      if (!fromVotes.has(vote.option_id)) continue;
      fromVotes.set(vote.option_id, (fromVotes.get(vote.option_id) ?? 0) + 1);
    }
    let differs = false;
    for (const option of options) {
      if ((counts.get(option.id) ?? 0) !== (fromVotes.get(option.id) ?? 0)) {
        differs = true;
        break;
      }
    }
    if (differs) {
      return options.map((option) => ({
        option_id: option.id,
        count: fromVotes.get(option.id) ?? 0,
      }));
    }
  }

  return options.map((option) => ({
    option_id: option.id,
    count: counts.get(option.id) ?? 0,
  }));
}

/**
 * Merge this instance's own ballot into the network's per-option totals. The
 * network total is never replaced; the local ballot only fills an option the
 * network clearly never saw (a zero), so a decrypted ballot is not counted
 * twice.
 */
export function mergePollTotals(poll: Poll): PollTotal[] {
  const totals = pollTotals(poll);
  const votes = votesFor(poll);
  if (!poll.native || votes.length === 0) return totals;
  const own = new Map<string, number>();
  for (const vote of votes) {
    if (!vote || typeof vote.option_id !== "string") continue;
    own.set(vote.option_id, (own.get(vote.option_id) ?? 0) + 1);
  }
  return totals.map((total) => {
    const mine = own.get(total.option_id) ?? 0;
    return mine > total.count ? { ...total, count: mine } : total;
  });
}

export function pollVoteCount(poll: Poll): number {
  const votes = votesFor(poll);
  if (poll.native) {
    return mergePollTotals(poll).reduce((sum, total) => sum + total.count, 0);
  }
  if (votes.length > 0) {
    if (poll.multiple) {
      return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
    }
    return new Set(votes.map((vote) => vote.voter_id)).size;
  }
  return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
}

/**
 * Split "we counted this" from "we have no idea". A native partial tally with
 * zero seen votes means unknown, not zero; only an unflagged zero is a real
 * empty poll.
 */
export function pollTally(poll: Poll): PollTally {
  const partial = poll.native === true && poll.counts_partial === true;
  const counts = mergePollTotals(poll);
  const total = pollVoteCount(poll);
  const network = pollTotals(poll).reduce((sum, entry) => sum + entry.count, 0);
  return {
    counts,
    total,
    partial,
    known: !partial || network > 0,
  };
}

/**
 * Native polls may only expose aggregate totals; local polls expose votes and
 * totals. Prefer totals when the server sends them, otherwise count votes.
 */
export function pollOptionCounts(poll: Poll): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const total of mergePollTotals(poll)) {
    counts[total.option_id] = total.count;
  }
  return counts;
}

export function pollTotalVotes(poll: Poll): number {
  return pollVoteCount(poll);
}

export function pollPercent(count: number, total: number): number {
  if (!Number.isFinite(count) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.round((Math.max(0, count) / total) * 100);
}

export function pollOptionPercentages(
  poll: Poll,
  tally: PollTally = pollTally(poll),
): Record<string, number> {
  const countsByName = new Map(
    tally.counts.map((total) => [total.option_id, total.count]),
  );
  const percentages: Record<string, number> = {};
  for (const option of optionsOf(poll)) {
    percentages[option.id] = pollPercent(
      countsByName.get(option.id) ?? 0,
      tally.total,
    );
  }
  return percentages;
}

export function selectedOptionIds(
  poll: Poll,
  voterId: string | null,
): string[] {
  if (!voterId) return [];
  const ids = new Set<string>();
  for (const vote of votesFor(poll)) {
    if (!vote || typeof vote !== "object") continue;
    if (vote.voter_id === voterId) ids.add(vote.option_id);
  }
  return [...ids];
}

export function selectedPollOptions(poll: Poll, voterId: string): string[] {
  return selectedOptionIds(poll, voterId);
}

export function hasVoted(poll: Poll, voterId: string | null): boolean {
  return selectedOptionIds(poll, voterId).length > 0;
}

export function hasVotedInPoll(poll: Poll, voterId: string): boolean {
  return hasVoted(poll, voterId);
}

/* -------------------------------------------------------------------------- */
/* Ballot selection rules (mobile `poll-select` parity)                        */
/* -------------------------------------------------------------------------- */

export function pollMaxSelections(
  poll: Pick<Poll, "multiple" | "options">,
): number {
  return poll.multiple ? (poll.options ?? []).length : 1;
}

/**
 * The selection a tap produces.
 * - single choice: another option replaces the ballot, the current one clears it;
 * - multi choice: the tapped option toggles in or out, capped at the option count.
 */
export function nextPollBallot(
  poll: Poll,
  current: readonly string[],
  tapped: string,
): string[] {
  const valid = new Set(optionsOf(poll).map((option) => option.id));
  if (!valid.has(tapped)) return [...current];
  const base = [...new Set(current.filter((id) => valid.has(id)))];
  if (poll.multiple) {
    if (base.includes(tapped)) return base.filter((id) => id !== tapped);
    if (base.length >= pollMaxSelections(poll)) return base;
    return [...base, tapped];
  }
  return base.includes(tapped) ? [] : [tapped];
}

/** Order-insensitive comparison of two ballots. */
export function sameBallot(
  a: readonly string[],
  b: readonly string[],
): boolean {
  if (a.length !== b.length) return false;
  const seen = new Set(a);
  return b.every((id) => seen.has(id));
}

/**
 * The ballot a tap should send, or `null` when nothing may be sent. `pending`
 * blocks a second tap while a save is in flight so competing ballots cannot
 * cross.
 */
export function ballotToSend(
  poll: Poll,
  current: readonly string[],
  tapped: string,
  pending: boolean,
): string[] | null {
  if (pending) return null;
  const next = nextPollBallot(poll, current, tapped);
  return sameBallot(current, next) ? null : next;
}

/** Multi-choice keeps the square checkbox; single choice is a radio circle. */
export type PollChoiceShape = "square" | "circle";

export function pollChoiceShape(
  poll: Pick<Poll, "multiple">,
): PollChoiceShape {
  return poll.multiple ? "square" : "circle";
}

/* -------------------------------------------------------------------------- */
/* Voters, avatars, directory lookup and display model                         */
/* -------------------------------------------------------------------------- */

/** Optional contact/participant lookup, mirroring mobile `PollNameLookup`. */
export interface PollNameLookup {
  nameFor(id: string): string | null;
}

export interface PollVoterEntry {
  /** Stable dedupe key: voter id when present, otherwise the trimmed name. */
  key: string;
  id: string;
  name: string | null;
}

export type PollDirectoryInput =
  | PollNameLookup
  | ReadonlyMap<string, unknown>
  | Readonly<Record<string, unknown>>
  | readonly unknown[]
  | null
  | undefined;

function cleanText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function directoryId(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function directoryName(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    return (
      directoryName(record.name) ??
      directoryName(record.display_name) ??
      directoryName(record.displayName) ??
      directoryName(record.nickname) ??
      directoryName(record.title) ??
      directoryName(record.label) ??
      null
    );
  }
  return null;
}

const DIRECTORY_COLLECTION_KEYS = new Set([
  "contacts",
  "participants",
  "users",
  "members",
]);

function collectDirectoryEntries(
  input: unknown,
  map: Map<string, string>,
): void {
  if (!input || typeof input !== "object") return;
  if (input instanceof Map) {
    for (const [key, value] of input) {
      const id = directoryId(key);
      const name = directoryName(value);
      if (id && name) map.set(id, name);
    }
    return;
  }
  if (Array.isArray(input)) {
    for (const entry of input) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const record = entry as Record<string, unknown>;
      const id =
        directoryId(record.id) ||
        directoryId(record.userId) ||
        directoryId(record.user_id) ||
        directoryId(record.remote_id) ||
        directoryId(record.remoteId) ||
        directoryId(record.jid) ||
        directoryId(record.sender_id);
      const name = directoryName(entry);
      if (id && name) map.set(id, name);
    }
    return;
  }
  const record = input as Record<string, unknown>;
  for (const key of DIRECTORY_COLLECTION_KEYS) {
    if (Array.isArray(record[key])) collectDirectoryEntries(record[key], map);
  }
  for (const [key, value] of Object.entries(record)) {
    if (DIRECTORY_COLLECTION_KEYS.has(key)) continue;
    if (
      typeof value === "string" ||
      (value && typeof value === "object" && !Array.isArray(value))
    ) {
      const id = directoryId(key);
      const name = directoryName(value);
      if (id && name) map.set(id, name);
    }
  }
}

/**
 * Normalize a directory into the `PollNameLookup` shape the poll helpers and
 * `components/poll-card.tsx` expect. Accepts an existing lookup object, a
 * Map, a plain id->name record or an array of contact/participant rows.
 */
export function normalizePollDirectory(
  input: unknown,
): PollNameLookup | null {
  if (!input || typeof input !== "object") return null;
  const candidate = input as { nameFor?: unknown };
  if (typeof candidate.nameFor === "function") {
    const source = input as PollNameLookup;
    return {
      nameFor(id: string): string | null {
        if (typeof id !== "string") return null;
        try {
          const value = source.nameFor(id);
          if (typeof value !== "string") return null;
          const trimmed = value.trim();
          return trimmed ? trimmed : null;
        } catch {
          return null;
        }
      },
    };
  }
  const map = new Map<string, string>();
  collectDirectoryEntries(input, map);
  return {
    nameFor(id: string): string | null {
      if (typeof id !== "string") return null;
      const direct = map.get(id);
      if (direct) return direct;
      const trimmed = id.trim();
      if (!trimmed) return null;
      return map.get(trimmed) ?? null;
    },
  };
}

export function pollDirectoryName(
  directory: PollDirectoryInput,
  id: string,
): string | null {
  if (!directory || typeof id !== "string" || !id.trim()) return null;
  return normalizePollDirectory(directory)?.nameFor(id) ?? null;
}

export function pollVoterLabel(
  voter: PollVoter,
  unknownLabel: string,
): string {
  const name = cleanText(voter.name);
  return name ? name : unknownLabel;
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

/**
 * The people a poll shows as having picked one option. Native polls carry
 * `voters` (anonymous included); a local poll or older server keeps
 * identities on `votes`, deduplicated per voter id. A nameless voter is kept.
 */
export function pollVoterListForOption(
  poll: Poll,
  optionId: string,
): PollVoter[] {
  const natives = votersOf(poll);
  if (natives.length > 0) {
    return natives.filter(
      (voter) =>
        voter !== null &&
        typeof voter === "object" &&
        Array.isArray(voter.options) &&
        voter.options.includes(optionId),
    );
  }
  const fromVotes = new Map<string, PollVoter>();
  for (const vote of votesFor(poll)) {
    if (!vote || typeof vote !== "object") continue;
    if (vote.option_id !== optionId) continue;
    const id = typeof vote.voter_id === "string" ? vote.voter_id : "";
    const incomingName = cleanText(vote.voter_name);
    const existing = fromVotes.get(id);
    if (existing) {
      if (!cleanText(existing.name) && incomingName) existing.name = incomingName;
      continue;
    }
    fromVotes.set(id, {
      id,
      name: incomingName || undefined,
      options: [optionId],
    });
  }
  return [...fromVotes.values()];
}

/** Native ballot entries the server reported for one option. */
export function pollVotersForOption(poll: Poll, optionId: string): PollVoter[] {
  return votersOf(poll).filter(
    (voter) =>
      voter !== null &&
      typeof voter === "object" &&
      Array.isArray(voter.options) &&
      voter.options.includes(optionId),
  );
}

export function votersForOption(poll: Poll, optionId: string): PollVote[] {
  return votesFor(poll).filter(
    (vote) => vote && typeof vote === "object" && vote.option_id === optionId,
  );
}

/**
 * Names behind one option, anonymous polls included: `voters` is the native
 * ballot list (with bridge/server-resolved names) and `votes` still names the
 * ballots of local polls. A ballot is deduplicated by voter id when it has one,
 * falling back to the trimmed name when ids are missing, so two different
 * people with the same display name stay visible; a ballot with no name adds
 * nothing.
 */
export function voterNamesForOption(poll: Poll, optionId: string): string[] {
  const names: string[] = [];
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const add = (
    id: string | null | undefined,
    rawName: string | null | undefined,
  ) => {
    const name = rawName?.trim() ?? "";
    if (!name) return;
    const voterId = id?.trim() ?? "";
    if (voterId !== "") {
      if (seenIds.has(voterId)) return;
      seenIds.add(voterId);
    } else {
      if (seenNames.has(name)) return;
      seenNames.add(name);
    }
    names.push(name);
  };
  for (const voter of pollVotersForOption(poll, optionId)) {
    add(voter.id, voter.name);
  }
  for (const vote of votersForOption(poll, optionId)) {
    add(vote.voter_id, vote.voter_name);
  }
  return names;
}

/**
 * Distinct voters for every option, merging native ballots (`poll.voters`) and
 * local votes (`poll.votes`). Directory names fill gaps the bridge left, and
 * ids win over names for deduplication.
 */
export function pollVotersByOption(
  poll: Poll,
  directory?: PollDirectoryInput,
): Record<string, PollVoterEntry[]> {
  const lookup = normalizePollDirectory(directory);
  const voters = votersOf(poll);
  const votes = votesFor(poll);
  const byOption: Record<string, PollVoterEntry[]> = {};

  for (const option of optionsOf(poll)) {
    const entries: PollVoterEntry[] = [];
    const seen = new Map<string, PollVoterEntry>();

    const add = (
      rawId: string | null | undefined,
      rawName: string | null | undefined,
    ) => {
      const id = cleanText(rawId);
      const contact = id ? cleanText(lookup?.nameFor(id)) : "";
      const name = contact || cleanText(rawName);
      if (!id && !name) return;
      const key = id ? `id:${id}` : `name:${name.toLocaleLowerCase()}`;
      const existing = seen.get(key);
      if (existing) {
        if (!existing.name && name) existing.name = name;
        return;
      }
      const entry: PollVoterEntry = { key, id, name: name || null };
      seen.set(key, entry);
      entries.push(entry);
    };

    for (const voter of voters) {
      if (
        !voter ||
        typeof voter !== "object" ||
        !Array.isArray(voter.options) ||
        !voter.options.includes(option.id)
      ) {
        continue;
      }
      add(voter.id, voter.name);
    }
    for (const vote of votes) {
      if (
        !vote ||
        typeof vote !== "object" ||
        vote.option_id !== option.id
      ) {
        continue;
      }
      add(vote.voter_id, vote.voter_name);
    }
    byOption[option.id] = entries;
  }

  return byOption;
}

/** Distinct people across all options (one person can pick several options). */
export function pollKnownVoterCount(
  votersByOption: Record<string, PollVoterEntry[]>,
): number {
  const seen = new Set<string>();
  for (const entries of Object.values(votersByOption)) {
    for (const entry of entries) seen.add(entry.key);
  }
  return seen.size;
}

/**
 * The compact voter stack beside an option count: distinct voters only, capped
 * at `limit`, with a contact lookup able to fill a name the bridge missed. An
 * unnamed voter still gets an avatar under the fallback label; the raw id is
 * never shown.
 */
export function pollAvatarStack(
  voters: readonly PollVoter[],
  unknownLabel: string,
  limit = 3,
  lookup?: PollDirectoryInput,
): PollAvatarStack {
  const directory = normalizePollDirectory(lookup);
  const byId = new Map<string, PollVoter>();
  for (const voter of voters ?? []) {
    if (!voter || typeof voter !== "object") continue;
    const id = cleanText(voter.id);
    if (!id) continue;
    const existing = byId.get(id);
    if (!existing || (!cleanText(existing.name) && cleanText(voter.name))) {
      byId.set(id, id === voter.id ? voter : { ...voter, id });
    }
  }
  const unique = [...byId.values()];
  const room = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 0;
  const avatars = unique.slice(0, room).map((voter) => {
    const contact = cleanText(directory?.nameFor(voter.id));
    return {
      id: voter.id,
      label: contact || pollVoterLabel(voter, unknownLabel),
    };
  });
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
 * vote counts and the voter stack for each option.
 */
export function pollOptionRows(
  poll: Poll,
  tally: PollTally,
  selected: readonly string[],
  unknownLabel: string,
  avatarLimit = 3,
  lookup?: PollDirectoryInput,
): PollOptionRow[] {
  const chosen = new Set(selected);
  const directory = normalizePollDirectory(lookup);
  return optionsOf(poll).map((option) => {
    const count =
      tally.counts.find((total) => total.option_id === option.id)?.count ?? 0;
    const stack = pollAvatarStack(
      pollVoterListForOption(poll, option.id),
      unknownLabel,
      avatarLimit,
      directory,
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
 * `limit` labels.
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
    const name = cleanText(voter.name);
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

/* -------------------------------------------------------------------------- */
/* Copy and tally labels                                                       */
/* -------------------------------------------------------------------------- */

export function pollCountLabel(count: number, tally: PollTally): string {
  return tally.known ? String(count) : "–";
}

export function pollPrompt(poll: Poll): string {
  const choice = poll.multiple ? "Select one or more" : "Select one option";
  return poll.anonymous ? `${choice} · anonymous` : choice;
}

export function pollVotesCountLabel(tally: PollTally): string {
  if (!tally.known) return "No votes seen on this device";
  return tally.total === 1 ? "1 vote" : `${tally.total} votes`;
}

export function pollVotesLabel(tally: PollTally): string {
  const count = pollVotesCountLabel(tally);
  if (!tally.known) return count;
  return `${count}${tally.partial ? " · partial" : ""}`;
}

export function pollVotesLinkLabel(tally: PollTally): string {
  return `${pollVotesLabel(tally)} ›`;
}

/* -------------------------------------------------------------------------- */
/* Closed / settled / capability state                                         */
/* -------------------------------------------------------------------------- */

type NowInput = Date | number;

function timeOf(now: NowInput): number {
  return now instanceof Date ? now.getTime() : now;
}

/**
 * What a poll's own lifecycle fields mean for a source. WhatsApp native polls
 * cannot be closed or expired by anyone, so any stale `closed` / `expires_at`
 * cached from an older server is ignored and the poll stays open and votable.
 * Sources whose providers genuinely finalize or expire polls keep those flags;
 * Matrix has no expiry but can be closed, and Discord only finalizes on its
 * own schedule (no early close from ppipac). Local polls always honour both.
 */
export interface PollStateRules {
  /** The provider can genuinely close/finalize the poll; `closed` is real. */
  honoursClosed: boolean;
  /** The source supports poll expiry; `expires_at` is real. */
  honoursExpiry: boolean;
  /** This account may close a native poll from ppipac on this source. */
  canCloseNative: boolean;
}

function optionalCapabilityBoolean(
  capabilities: Capabilities | null | undefined,
  keys: readonly string[],
): boolean | undefined {
  if (!capabilities) return undefined;
  const record = capabilities as unknown as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

export function pollStateRules(
  poll: Pick<Poll, "native">,
  source: ChatSource | null | undefined,
  capabilities?: Capabilities | null,
): PollStateRules {
  if (!poll.native) {
    return { honoursClosed: true, honoursExpiry: true, canCloseNative: false };
  }
  // Hard override even if an older server still advertises stale capabilities.
  if (source === "whatsapp") {
    return { honoursClosed: false, honoursExpiry: false, canCloseNative: false };
  }
  if ((source as string | null | undefined) === "mock") {
    return { honoursClosed: true, honoursExpiry: true, canCloseNative: true };
  }
  const declaredClose = optionalCapabilityBoolean(capabilities, [
    "native_poll_close",
    "poll_close",
  ]);
  const declaredExpiry = optionalCapabilityBoolean(capabilities, [
    "native_poll_expiry",
    "poll_expiry",
  ]);
  const nativeSupported = capabilities?.native_polls === true;
  const close = (fallback: boolean): boolean =>
    nativeSupported && (declaredClose ?? fallback);
  switch (source) {
    case "matrix":
      // Matrix polls can be closed from ppipac, but have no server expiry.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? false,
        canCloseNative: close(true),
      };
    case "instagram":
      // Instagram user sessions cannot close polls; the provider can end one.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
    case "discord":
      // Discord polls finalize on their own duration; there is no early close.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
    case "telegram":
      // Telegram bot polls can close; user sessions cannot (they also cannot
      // create native polls). Respect an explicit close capability when sent.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(capabilities?.native_poll_create !== false),
      };
    case "slack":
      // Slack native polls are normally disabled; bridge-created native polls
      // can still be closed when the account advertises native_polls.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(true),
      };
    default:
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
  }
}

export function pollExpired(
  poll: Poll,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  if (!pollStateRules(poll, source, capabilities).honoursExpiry) return false;
  if (!poll.expires_at) return false;
  const expires = new Date(poll.expires_at).getTime();
  return Number.isFinite(expires) && expires <= timeOf(now);
}

export function isPollExpired(
  poll: Poll,
  now: NowInput = new Date(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  return pollExpired(poll, now, source, capabilities);
}

export function isPollClosed(
  poll: Poll,
  now: NowInput = new Date(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  const rules = pollStateRules(poll, source, capabilities);
  return (
    (rules.honoursClosed && poll.closed === true) ||
    pollExpired(poll, now, source, capabilities)
  );
}

export function pollIsOpen(
  poll: Poll,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  return !isPollClosed(poll, now, source, capabilities);
}

/** Closed/expiry note for the card footer, mirroring mobile copy. */
export function pollExpiryLabel(
  poll: Poll,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  if (rules.honoursClosed && poll.closed) return "Closed";
  if (!poll.expires_at || !rules.honoursExpiry) return "No expiry";
  if (pollExpired(poll, now, source, capabilities)) return "Expired";
  const remaining = new Date(poll.expires_at).getTime() - timeOf(now);
  const minutes = Math.max(1, Math.round(remaining / 60_000));
  if (minutes < 60) return `Closes in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Closes in ${hours} h`;
  const date = new Date(poll.expires_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
  return `Closes ${date}`;
}

/** Closed/expiry note; empty when the poll never expires. */
export function pollExpiryText(
  poll: Poll,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  const closed = rules.honoursClosed && Boolean(poll.closed);
  const expiring = rules.honoursExpiry && Boolean(poll.expires_at);
  return closed || expiring
    ? pollExpiryLabel(poll, now, source, capabilities)
    : "";
}

/** `7 votes`, the unknown tally, plus the closed/expiry state. */
export function pollFooter(
  poll: Poll,
  tally: PollTally,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const votes = pollVotesLabel(tally);
  const expiry = pollExpiryText(poll, now, source, capabilities);
  return expiry ? `${votes} · ${expiry}` : votes;
}

export type PollVoteAffordance = "vote" | "settled" | "read_only";

export function pollVoteAffordance(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  source: ChatSource | null | undefined,
  now: NowInput = Date.now(),
  accountBacked = false,
): PollVoteAffordance {
  if (
    !canVoteInPoll(poll, capabilities, source, {
      now,
      accountBacked: Boolean(accountBacked),
    })
  ) {
    return "read_only";
  }
  return hasVoted(poll, voterId) ? "settled" : "vote";
}

/**
 * Right-hand footer note: a settled ballot says so, and an open read-only poll
 * explains why only when Closed/Expired in the footer does not already say it.
 */
export function pollHint(
  poll: Poll,
  affordance: PollVoteAffordance,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string | null {
  if (affordance === "settled") return "You voted";
  if (
    affordance === "read_only" &&
    pollIsOpen(poll, now, source, capabilities)
  ) {
    return "Results only";
  }
  return null;
}

/**
 * Whether this device may cast a ballot right now. A native poll needs the
 * source to advertise `native_polls` *and* to be able to vote as the paired
 * account (see `supportsNativePollVoting`). A local poll needs `local_polls`.
 */
export interface PollVoteGateOptions {
  now?: NowInput;
  /** True when a voter already cast a ballot. */
  voted?: boolean;
  /** Disable voting while another action is pending. */
  disabled?: boolean;
  /** Whether a bridge account backs this chat (needed for IG native vote). */
  accountBacked?: boolean;
}

export function canVoteInPoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  source: ChatSource | null | undefined,
  optionsOrNow: PollVoteGateOptions | NowInput = {},
  accountBackedMaybe?: boolean | { id?: string } | null,
): boolean {
  const options: PollVoteGateOptions =
    optionsOrNow instanceof Date || typeof optionsOrNow === "number"
      ? {
          now: optionsOrNow,
          accountBacked: Boolean(accountBackedMaybe),
        }
      : (optionsOrNow ?? {});
  if (options.disabled || options.voted) return false;
  if (!pollIsOpen(poll, options.now ?? new Date(), source, capabilities)) {
    return false;
  }
  if (poll.native) {
    return (
      capabilities?.native_polls === true &&
      supportsNativePollVoting(source, capabilities, options.accountBacked === true)
    );
  }
  return capabilities?.local_polls === true;
}

/**
 * Mobile-compatible alias for `canVoteInPoll`. A past vote is not a lock:
 * native ballots can move or be taken back, so `voterId` is accepted for
 * signature parity and does not gate the result.
 */
export function canCastPollVote(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  source: ChatSource | null | undefined,
  now: NowInput = Date.now(),
  accountBacked: boolean | { id?: string } | null = false,
): boolean {
  void voterId;
  return canVoteInPoll(poll, capabilities, source, {
    now,
    accountBacked: Boolean(accountBacked),
  });
}

/**
 * Close is offered for local ppipac polls where the account supports them, or
 * for a native poll only when the source itself can close one (Matrix, Telegram
 * bots, and Slack's bridge-created polls). WhatsApp and Instagram native polls
 * cannot be closed by the user, and Discord only finalizes by expiry.
 */
export function canClosePoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  isMine: boolean,
  now: NowInput = Date.now(),
  source?: ChatSource | null,
): boolean {
  if (!isMine || !pollIsOpen(poll, now, source, capabilities)) return false;
  if (poll.native) {
    return pollStateRules(poll, source, capabilities).canCloseNative;
  }
  return capabilities?.local_polls === true;
}

export type PollVoteDisplayState = "open" | "voted" | "readonly";

/**
 * The visual state of the vote affordance. A closed/expired poll is always
 * results-only, even for someone who voted before it closed. An open poll this
 * viewer already voted in is settled; otherwise the capability gate decides
 * between an interactive ballot and read-only results.
 */
export function pollVoteDisplayState(
  poll: Poll,
  options: {
    canVote: boolean;
    voted: boolean;
    now?: NowInput;
    source?: ChatSource | null;
    capabilities?: Capabilities | null;
  },
): PollVoteDisplayState {
  if (isPollClosed(poll, options.now, options.source, options.capabilities)) {
    return "readonly";
  }
  if (options.voted) return "voted";
  return options.canVote ? "open" : "readonly";
}

/**
 * True when a native poll's tallies only cover ballots this instance received.
 * The server sets it when the bridge reconnected or the poll came from
 * history, because votes cast while offline cannot be recovered.
 */
export function pollCountsArePartial(poll: Poll): boolean {
  return poll.native === true && poll.counts_partial === true;
}

export function pollStatusLabel(
  poll: Poll,
  now: NowInput = new Date(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  if (rules.honoursClosed && poll.closed) return "Closed";
  if (pollExpired(poll, now, source, capabilities)) return "Expired";
  if (poll.native) return "Native poll";
  return "Local poll";
}

/** Honest copy about who can vote on a native poll. */
export function pollVoteHint(
  poll: Poll,
  source: ChatSource | null,
  now: NowInput = new Date(),
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  if (rules.honoursClosed && poll.closed) {
    return "This poll is closed. Totals are kept in the conversation.";
  }
  if (pollExpired(poll, now, source, capabilities)) {
    return "This poll has expired. Totals are kept in the conversation.";
  }
  if (poll.native) {
    const label = source ? SOURCE_LABELS[source] : "the source";
    if (!supportsNativePollVoting(source)) {
      return `${label} owns the poll. Voting happens there; ppipac shows the totals it receives.`;
    }
    return `${label} owns the poll. Votes cast here are sent as your paired account; the network reports the totals.`;
  }
  return "This is a local poll. ppipac counts the votes on your server and posts the result to the chat.";
}

export function pollJoinOptions(options: string[]): string {
  return options.length === 1
    ? options[0] ?? ""
    : `${options.slice(0, -1).join(", ")} and ${options[options.length - 1] ?? ""}`;
}

/* -------------------------------------------------------------------------- */
/* Optimistic ballot updates and failed-vote rollback                          */
/* -------------------------------------------------------------------------- */

/**
 * Fold this voter's optimistic ballot into a poll. Single choice keeps at most
 * one option; multi choice dedupes and keeps the allowed option order. Ballots
 * for other voters are untouched.
 */
export function applyPollVote(
  poll: Poll,
  optionIds: readonly string[],
  voter: { id: string; name?: string | null },
  now = new Date().toISOString(),
): Poll {
  const options = optionsOf(poll);
  const allowed = new Set(options.map((option) => option.id));
  const wanted = poll.multiple
    ? Array.from(new Set(optionIds.filter((id) => allowed.has(id))))
    : optionIds.filter((id) => allowed.has(id)).slice(0, 1);
  const votes = votesFor(poll).filter((vote) => vote.voter_id !== voter.id);
  for (const optionId of wanted) {
    votes.push({
      option_id: optionId,
      voter_id: voter.id,
      voter_name: voter.name ?? null,
      at: now,
    });
  }
  const next = { ...poll, votes };
  // Local totals must be recomputed from the new ballot even when it becomes
  // empty; keeping the previous optimistic totals would leave a ghost vote.
  const totals = poll.native
    ? pollTotals(next)
    : pollTotals({ ...next, totals: [] });
  return { ...next, totals };
}

/**
 * Fold a `poll_update` into the poll on screen. A native poll's update is
 * authoritative only when it is a complete snapshot (not partial and carrying
 * a tally row for every option); partial/sparse updates merge monotonically
 * and stay partial. This instance's own ballot is always kept.
 */
export function mergePollUpdate(current: Poll, incoming: Poll): Poll {
  if (!current.native || !incoming.native) return incoming;
  const currentVoters = votersOf(current);
  const incomingVoters = votersOf(incoming);
  const incomingTotals = totalsOf(incoming);
  const currentTotals = totalsOf(current);
  const currentOptions = optionsOf(current);
  const incomingOptions = optionsOf(incoming);
  const optionIds = [
    ...new Set([
      ...currentOptions.map((option) => option.id),
      ...incomingOptions.map((option) => option.id),
    ]),
  ];
  const incomingCountFor = (optionId: string): number | undefined =>
    incomingTotals.find((total) => total.option_id === optionId)?.count;
  const completeSnapshot =
    incoming.counts_partial !== true &&
    incomingTotals.length > 0 &&
    incomingOptions.length > 0 &&
    optionIds.length > 0 &&
    optionIds.every((optionId) => incomingCountFor(optionId) !== undefined);

  const options = currentOptions.map((option) => ({ ...option }));
  for (const option of incomingOptions) {
    if (!options.some((known) => known.id === option.id)) {
      options.push({ ...option });
    }
  }
  const incomingById = new Map(
    incomingTotals.map((total) => [total.option_id, total.count]),
  );
  const totals = options.map((option) => {
    const currentCount =
      currentTotals.find((total) => total.option_id === option.id)?.count ?? 0;
    const incomingCount = incomingById.get(option.id);
    const count = completeSnapshot
      ? (incomingCount ?? currentCount)
      : incomingCount === undefined
        ? currentCount
        : Math.max(currentCount, incomingCount);
    return { option_id: option.id, count };
  });

  const preserveNames = (voter: PollVoter): PollVoter => {
    if (voter.name && voter.name.trim() !== "") return voter;
    const oldName = currentVoters
      .find((old) => old.id === voter.id)
      ?.name?.trim();
    return oldName ? { ...voter, name: oldName } : voter;
  };

  let voters: PollVoter[];
  if (completeSnapshot) {
    const positive = totals.some((total) => total.count > 0);
    voters =
      incomingVoters.length === 0 && positive && currentVoters.length > 0
        ? currentVoters
        : incomingVoters.map(preserveNames);
  } else {
    voters = currentVoters.map((voter) => ({
      ...voter,
      options: [...voter.options],
    }));
    for (const voter of incomingVoters) {
      const position = voters.findIndex((old) => old.id === voter.id);
      if (position >= 0) {
        const previous = voters[position]!;
        const oldName = previous.name?.trim();
        const incomingName =
          voter.name && voter.name.trim() !== "" ? voter.name : oldName;
        voters[position] = {
          ...voter,
          options: [...voter.options],
          ...(incomingName ? { name: incomingName } : {}),
        };
      } else {
        voters.push(preserveNames({ ...voter, options: [...voter.options] }));
      }
    }
  }

  return {
    ...incoming,
    options,
    anonymous: current.anonymous || incoming.anonymous,
    totals,
    votes: votesFor(current),
    voters,
    counts_partial: !completeSnapshot,
  };
}

function pollVoteApiError(cause: unknown): { status: number; code: string } | null {
  if (!cause || typeof cause !== "object") return null;
  const record = cause as { status?: unknown; code?: unknown };
  if (typeof record.status === "number" && typeof record.code === "string") {
    return { status: record.status, code: record.code };
  }
  return null;
}

const KNOWN_SAFE_VOTE_ERRORS: Record<string, TranslationKey> = {
  "This poll is closed.": "err.votePollClosed",
  "You have already voted in this poll.": "err.alreadyVoted",
  "This source does not support that action.": "err.voteUnavailable",
  "That account is no longer connected.": "err.accountNotFound",
  "That account is no longer on this server.": "err.accountNotFound",
  "Your session has ended. Sign in again.": "err.sessionEnded",
  "The vault is locked. Unlock to continue.": "err.vaultLocked",
  "The server did not answer in time.": "err.timeout",
  "The server cannot be reached. Check that it is running.": "err.couldNotReachServer",
  "The bridge for this source is not reachable.":
    "err.voteBridgeDown",
};

function bridgeDownKey(source?: ChatSource | null): TranslationKey {
  return source && source !== "whatsapp"
    ? "err.voteBridgeDownOther"
    : "err.voteBridgeDown";
}

/**
 * Localized copy key for a rejected vote. Server message text is never
 * printed: the key comes from the ApiError code/status, or from a known-safe
 * API display message when the error was wrapped by the workspace. Anything
 * else falls back to the generic "vote not saved" key.
 */
export function pollVoteErrorKey(
  cause: unknown,
  source?: ChatSource | null,
): TranslationKey {
  const api = pollVoteApiError(cause);
  if (api) {
    if (api.status === 0) {
      return api.code === "timeout" ? "err.timeout" : "err.voteOffline";
    }
    switch (api.code) {
      case "unsupported_capability":
        return "err.voteUnavailable";
      case "poll_secret_unavailable":
        return "err.voteSecretUnavailable";
      case "poll_closed":
      case "gone":
        return "err.votePollClosed";
      case "already_voted":
        return "err.alreadyVoted";
      case "bad_request":
        return "err.badChoice";
      case "bridge_unavailable":
        return bridgeDownKey(source);
      case "account_not_found":
        return "err.accountNotFound";
      default:
        break;
    }
    switch (api.status) {
      case 401:
        return "err.sessionEnded";
      case 410:
        return "err.votePollClosed";
      case 423:
        return "err.vaultLocked";
      case 502:
        return bridgeDownKey(source);
      default:
        return "err.voteNotSaved";
    }
  }
  if (cause instanceof Error) {
    const known = KNOWN_SAFE_VOTE_ERRORS[cause.message.trim()];
    if (known) {
      if (known === "err.voteBridgeDown") return bridgeDownKey(source);
      return known;
    }
  }
  return "err.voteNotSaved";
}

/**
 * Map a rejected vote to short, safe English copy. Server message text is
 * never printed; unknown non-ApiError messages collapse to generic copy.
 */
export function pollVoteErrorMessage(
  cause: unknown,
  source?: ChatSource | null,
): string {
  return translate("en", pollVoteErrorKey(cause, source));
}

export const voteErrorMessage = pollVoteErrorMessage;

export interface PollVoteFailure {
  /** The ballot to put back, exactly as it was before the tap. */
  selected: string[];
  /** One short sentence to show where the vote was tapped. */
  error: string;
}

export function pollVoteFailure(
  previous: readonly string[],
  cause: unknown,
  source?: ChatSource | null,
): PollVoteFailure {
  return {
    selected: [...previous],
    error: pollVoteErrorMessage(cause, source),
  };
}

/**
 * The poll to put back in the cache after a rejected ballot: a fresh server
 * poll wins when one arrived, otherwise the pre-vote poll is restored so a
 * refused optimistic vote never stays cached.
 */
export function rollbackPollVote(
  original: Poll | null | undefined,
  fresh: Poll | null | undefined,
): Poll | null | undefined {
  return fresh ?? original;
}
