import { createHash, randomUUID } from "node:crypto";

import type {
  PollInput,
  PollOption,
  PollState,
  PollVote,
} from "../types.js";
import { isUuid } from "../validation.js";

interface LocalPollRecord {
  poll: PollState;
  chat_remote_id: string;
  message_remote_id: string;
  created_at_ms: number;
}

const MAX_STORED_POLLS = 500;

/**
 * The server deserializes `Poll.id` as a UUID. Meta's local polls use random
 * ids and inbound polls use network ids, so map both to a stable v5-style UUID.
 */
export function pollUuid(value: string): string {
  if (isUuid(value)) return value;
  const digest = createHash("sha256").update(value).digest();
  digest[6] = (digest[6]! & 0x0f) | 0x50;
  digest[8] = (digest[8]! & 0x3f) | 0x80;
  const hex = digest.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

function messageKey(chatId: string, messageId: string): string {
  return `${chatId}\u0000${messageId}`;
}

function clonePoll(poll: PollState): PollState {
  return {
    ...poll,
    options: poll.options.map((option) => ({ ...option })),
    votes: poll.votes.map((vote) => ({ ...vote })),
    totals: poll.totals.map((total) => ({ ...total })),
  };
}

function uniqueOptions(input: PollOption[]): PollOption[] {
  const seen = new Set<string>();
  const result: PollOption[] = [];
  input.forEach((option, index) => {
    let id = option.id.trim();
    if (id === "") id = `opt-${index + 1}`;
    while (seen.has(id)) id = `${id}-${index + 1}`;
    seen.add(id);
    result.push({ id, text: option.text });
  });
  return result;
}

/** Create a renderable poll state before the card has a remote message id. */
export function draftPollState(input: PollInput): PollState {
  const options = uniqueOptions(input.options);
  const requestedId = input.id?.trim() ?? "";
  return {
    id: pollUuid(requestedId === "" ? `local-${randomUUID()}` : requestedId),
    question: input.question,
    options,
    multiple: input.multiple,
    anonymous: input.anonymous,
    expires_at: input.expires_at,
    closed: input.closed,
    native: false,
    votes: [],
    totals: options.map((option) => ({ option_id: option.id, count: 0 })),
  };
}

function recomputeTotals(poll: PollState): void {
  poll.totals = poll.options.map((option) => ({
    option_id: option.id,
    count: poll.votes.filter((vote) => vote.option_id === option.id).length,
  }));
}

function isWritable(poll: PollState, nowMs: number): boolean {
  if (poll.closed) return false;
  if (poll.expires_at === null) return true;
  const expires = Date.parse(poll.expires_at);
  return Number.isFinite(expires) ? expires > nowMs : true;
}

function normaliseText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, " ");
}

function optionIndexFromToken(
  token: string,
  options: PollOption[],
): string | null {
  const cleaned = token
    .replace(/^[#.]/, "")
    .replace(/[.):,]+$/, "")
    .trim();
  if (cleaned === "") return null;

  const numeric = /^(?:option|opt|choice)?\s*(\d{1,2})$/.exec(cleaned);
  if (numeric !== null) {
    const index = Number(numeric[1]) - 1;
    return options[index]?.id ?? null;
  }

  const letter = /^([a-z])$/.exec(cleaned);
  if (letter !== null) {
    const index = letter[1]?.charCodeAt(0);
    if (index === undefined) return null;
    return options[index - 97]?.id ?? null;
  }

  const match = options.find(
    (option) => normaliseText(option.text) === cleaned,
  );
  return match?.id ?? null;
}

/**
 * Parse a reply such as `2`, `1,3`, `option 2`, `A`, or the exact option text.
 * Invalid tokens are ignored; when `multiple` is false only the first match is
 * returned.
 */
export function parseVoteText(
  text: string,
  options: PollOption[],
  multiple: boolean,
): string[] {
  const normalised = normaliseText(text);
  if (normalised === "") return [];

  const withoutPrefix = normalised
    .replace(/^(?:\/|!)?vote\b/, "")
    .replace(/^[#.]/, "")
    .trim();
  if (withoutPrefix === "") return [];

  const exact = options.find(
    (option) => normaliseText(option.text) === withoutPrefix,
  );
  if (exact !== undefined) return [exact.id];

  const tokens = withoutPrefix
    .split(/[\s,;/+&]+|\band\b/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);

  const result: string[] = [];
  for (const token of tokens) {
    const optionId = optionIndexFromToken(token, options);
    if (optionId !== null && !result.includes(optionId)) {
      result.push(optionId);
    }
  }

  return multiple ? result : result.slice(0, 1);
}

const KEYCAP_DIGITS: Record<string, number> = {
  "1": 1,
  "2": 2,
  "3": 3,
  "4": 4,
  "5": 5,
  "6": 6,
  "7": 7,
  "8": 8,
  "9": 9,
  "10": 10,
  "\u{1F51F}": 10,
};

/**
 * Map a reaction to an option. Supports keycap digits (1️⃣…9️⃣, 🔟) and single
 * regional-indicator letters (🇦…🇿). Other emoji are not treated as votes.
 */
export function parseReactionVote(
  emoji: string,
  options: PollOption[],
): string | null {
  const stripped = emoji
    .replace(/[\uFE0F\uFE0E\u20E3]/g, "")
    .replace(/\s+/g, "");
  if (stripped === "") return null;

  const digit = KEYCAP_DIGITS[stripped];
  if (digit !== undefined) {
    return options[digit - 1]?.id ?? null;
  }

  const codePoint = stripped.codePointAt(0);
  if (codePoint !== undefined && stripped.length <= 2) {
    if (codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff) {
      const index = codePoint - 0x1f1e6;
      return options[index]?.id ?? null;
    }
  }

  return null;
}

/**
 * Human-readable poll card for networks without a native poll API. This is
 * deliberately labelled as a ppipac local poll.
 */
export function renderPollCard(poll: PollState): string {
  const lines: string[] = [
    "📊 ppipac local poll",
    poll.question,
    "",
  ];

  poll.options.forEach((option, index) => {
    lines.push(`${index + 1}. ${option.text}`);
  });

  lines.push(
    "",
    "Reply to this message with a number to vote (e.g. 1, or 1,2 for multiple).",
    "React with 1️⃣ 2️⃣ … to vote.",
  );
  if (poll.multiple) lines.push("Multiple choice: yes");
  if (poll.anonymous) lines.push("Anonymous: yes");
  if (poll.expires_at !== null) lines.push(`Closes: ${poll.expires_at}`);
  lines.push(
    "",
    "Votes are recorded by ppipac. This is a local poll, not a native " +
      "Facebook/Instagram poll; votes are never synced to Meta.",
  );

  return lines.join("\n").slice(0, 2000);
}

/**
 * In-memory local poll registry. The ppipac server remains the durable source
 * of truth; the bridge keeps this table so it can turn DM replies/reactions
 * into `poll_update` events.
 */
export class LocalPollStore {
  private readonly byMessage = new Map<string, LocalPollRecord>();
  private readonly byId = new Map<string, LocalPollRecord>();

  register(
    input: PollInput,
    chatId: string,
    messageId: string,
    nowMs: number = Date.now(),
  ): PollState {
    this.prune(nowMs);

    let pollId = input.id?.trim() ?? "";
    if (pollId === "" || this.byId.has(pollId)) {
      pollId = `local-${randomUUID()}`;
    }
    pollId = pollUuid(pollId);

    const options = uniqueOptions(input.options);
    const poll: PollState = {
      id: pollId,
      question: input.question,
      options,
      multiple: input.multiple,
      anonymous: input.anonymous,
      expires_at: input.expires_at,
      closed: input.closed,
      native: false,
      votes: [],
      totals: options.map((option) => ({ option_id: option.id, count: 0 })),
    };

    const record: LocalPollRecord = {
      poll,
      chat_remote_id: chatId,
      message_remote_id: messageId,
      created_at_ms: nowMs,
    };
    this.byMessage.set(messageKey(chatId, messageId), record);
    this.byId.set(pollId, record);
    return clonePoll(poll);
  }

  findByMessage(chatId: string, messageId: string): PollState | null {
    const record = this.byMessage.get(messageKey(chatId, messageId));
    return record === undefined ? null : clonePoll(record.poll);
  }

  findById(pollId: string): PollState | null {
    const record = this.byId.get(pollId);
    return record === undefined ? null : clonePoll(record.poll);
  }

  /** The card message id for a poll, needed to record a text vote. */
  messageIdForPoll(pollId: string): string | null {
    const record = this.byId.get(pollId);
    return record === undefined ? null : record.message_remote_id;
  }

  /** Most recently registered open poll in a chat, for `/vote 2` style text. */
  findOpenByChat(chatId: string, nowMs: number = Date.now()): PollState | null {
    let latest: LocalPollRecord | null = null;
    for (const record of this.byMessage.values()) {
      if (record.chat_remote_id !== chatId) continue;
      if (!isWritable(record.poll, nowMs)) continue;
      if (latest === null || record.created_at_ms > latest.created_at_ms) {
        latest = record;
      }
    }
    return latest === null ? null : clonePoll(latest.poll);
  }

  /** Record a vote parsed from a direct reply to the poll card. */
  recordTextVote(
    chatId: string,
    messageId: string,
    voterId: string,
    voterName: string | null,
    text: string,
    nowMs: number = Date.now(),
  ): PollState | null {
    const record = this.byMessage.get(messageKey(chatId, messageId));
    if (record === undefined || !isWritable(record.poll, nowMs)) return null;

    const optionIds = parseVoteText(text, record.poll.options, record.poll.multiple);
    if (optionIds.length === 0) return null;

    this.replaceVotes(record, voterId, voterName, optionIds, nowMs);
    return clonePoll(record.poll);
  }

  /** Record a specific option selected from a quick-reply button. */
  recordOptionVote(
    chatId: string,
    pollId: string,
    voterId: string,
    voterName: string | null,
    optionId: string,
    nowMs: number = Date.now(),
  ): PollState | null {
    const record = this.byId.get(pollId);
    if (
      record === undefined ||
      record.chat_remote_id !== chatId ||
      !isWritable(record.poll, nowMs)
    ) {
      return null;
    }
    if (!record.poll.options.some((option) => option.id === optionId)) {
      return null;
    }

    if (record.poll.multiple) {
      const existing = record.poll.votes.some(
        (vote) => vote.voter_id === voterId && vote.option_id === optionId,
      );
      if (existing) {
        record.poll.votes = record.poll.votes.filter(
          (vote) =>
            !(vote.voter_id === voterId && vote.option_id === optionId),
        );
      } else {
        this.addVote(record, voterId, voterName, optionId, nowMs);
      }
      recomputeTotals(record.poll);
      return clonePoll(record.poll);
    }

    this.replaceVotes(record, voterId, voterName, [optionId], nowMs);
    return clonePoll(record.poll);
  }

  /** Record a vote parsed from a reaction to the poll card. */
  recordReactionVote(
    chatId: string,
    messageId: string,
    voterId: string,
    voterName: string | null,
    emoji: string,
    remove: boolean,
    nowMs: number = Date.now(),
  ): PollState | null {
    const record = this.byMessage.get(messageKey(chatId, messageId));
    if (record === undefined || !isWritable(record.poll, nowMs)) return null;

    if (remove) {
      this.removeVoter(record, voterId);
      return clonePoll(record.poll);
    }

    const optionId = parseReactionVote(emoji, record.poll.options);
    if (optionId === null) return null;

    if (record.poll.multiple) {
      const existing = record.poll.votes.some(
        (vote) => vote.voter_id === voterId && vote.option_id === optionId,
      );
      if (existing) {
        record.poll.votes = record.poll.votes.filter(
          (vote) =>
            !(vote.voter_id === voterId && vote.option_id === optionId),
        );
      } else {
        this.addVote(record, voterId, voterName, optionId, nowMs);
      }
      recomputeTotals(record.poll);
      return clonePoll(record.poll);
    }

    this.replaceVotes(record, voterId, voterName, [optionId], nowMs);
    return clonePoll(record.poll);
  }

  closeByMessage(chatId: string, messageId: string): PollState | null {
    const record = this.byMessage.get(messageKey(chatId, messageId));
    if (record === undefined) return null;
    record.poll.closed = true;
    return clonePoll(record.poll);
  }

  closeById(pollId: string): PollState | null {
    const record = this.byId.get(pollId);
    if (record === undefined) return null;
    record.poll.closed = true;
    return clonePoll(record.poll);
  }

  private replaceVotes(
    record: LocalPollRecord,
    voterId: string,
    voterName: string | null,
    optionIds: string[],
    nowMs: number,
  ): void {
    record.poll.votes = record.poll.votes.filter(
      (vote) => vote.voter_id !== voterId,
    );
    for (const optionId of optionIds) {
      this.addVote(record, voterId, voterName, optionId, nowMs);
    }
    recomputeTotals(record.poll);
  }

  private addVote(
    record: LocalPollRecord,
    voterId: string,
    voterName: string | null,
    optionId: string,
    nowMs: number,
  ): void {
    const vote: PollVote = {
      option_id: optionId,
      voter_id: voterId,
      at: new Date(nowMs).toISOString(),
    };
    if (!record.poll.anonymous && voterName !== null && voterName !== "") {
      vote.voter_name = voterName;
    }
    record.poll.votes.push(vote);
  }

  private removeVoter(record: LocalPollRecord, voterId: string): void {
    record.poll.votes = record.poll.votes.filter(
      (vote) => vote.voter_id !== voterId,
    );
    recomputeTotals(record.poll);
  }

  private prune(nowMs: number): void {
    if (this.byId.size < MAX_STORED_POLLS) return;
    for (const [key, record] of this.byMessage) {
      const expired =
        record.poll.expires_at !== null &&
        Date.parse(record.poll.expires_at) <= nowMs;
      const old = nowMs - record.created_at_ms > RETENTION_MS;
      if ((record.poll.closed || expired) && old) {
        this.byMessage.delete(key);
        this.byId.delete(record.poll.id);
      }
    }
  }
}
