//Co-created by ai DeepSeek V4.1 Flash 1214
import { pollUuid } from "../meta/polls.js";
import type { PollOption, PollState, PollTotal, PollVoter } from "../types.js";

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

function asId(value: unknown): string | null {
  if (typeof value === "string" && value.trim() !== "") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function asBool(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return null;
}

/** Locate the poll body across the known private-API item layouts. */
export function instagramPollContainer(item: Json): Json | null {
  for (const key of [
    "poll",
    "poll_message_content",
    "direct_poll_message_content",
    "xma_poll",
  ]) {
    const value = item[key];
    const direct = asRecord(value);
    if (direct !== null) return direct;
    const first = asRecord(asArray(value)[0]);
    if (first !== null) return first;
  }
  const type = asString(item["item_type"]) ?? "";
  if (type === "poll" || type === "xma_poll" || type.includes("poll")) {
    return item;
  }
  return null;
}

/** True when an item looks poll-like even if its exact shape is unknown. */
export function isPollLikeItem(item: Json, type: string): boolean {
  if (type === "poll" || type === "poll_vote" || type === "xma_poll") return true;
  if (type.includes("poll")) return true;
  if (instagramPollContainer(item) !== null) return true;
  return Object.keys(item).some((key) => /poll/i.test(key));
}

/** Sanitized key names only, for safe debug logging of unknown poll shapes. */
export function pollShapeKeys(item: Json): string[] {
  const container = instagramPollContainer(item) ?? item;
  return [...new Set([...Object.keys(item), ...Object.keys(container)])].sort();
}

function questionText(poll: Json): string | null {
  for (const key of ["question", "question_text", "title", "prompt", "text", "poll_question"]) {
    const value = poll[key];
    const string = asString(value);
    if (string !== null) return string;
    const nested = asRecord(value);
    const nestedText = asString(nested?.["text"]);
    if (nestedText !== null) return nestedText;
  }
  return null;
}

interface RawOption {
  id: string;
  text: string;
  count: number | null;
  index: number;
  raw: Json;
}

function rawOptions(poll: Json): RawOption[] {
  let list: unknown[] =
    Array.isArray(poll["options"]) ? poll["options"]
    : Array.isArray(poll["poll_options"]) ? poll["poll_options"]
    : Array.isArray(poll["choices"]) ? poll["choices"]
    : Array.isArray(poll["option_list"]) ? poll["option_list"]
    : [];
  if (list.length === 0) {
    // Some payloads use parallel arrays: option_texts / option_ids.
    const texts = asArray(poll["option_texts"]);
    if (texts.length > 0) {
      const ids = asArray(poll["option_ids"]);
      list = texts.map((text, index) => ({
        id: ids[index],
        text,
      }));
    }
  }
  const result: RawOption[] = [];
  list.forEach((entry, index) => {
    const object = asRecord(entry);
    if (object === null) {
      const text = asString(entry);
      if (text !== null) {
        result.push({
          id: `opt-${index + 1}`,
          text,
          count: null,
          index,
          raw: {},
        });
      }
      return;
    }
    const text =
      asString(object["text"]) ??
      asString(object["option_text"]) ??
      asString(object["label"]) ??
      asString(object["title"]) ??
      asString(object["name"]);
    if (text === null) return;
    const id =
      asId(object["id"]) ??
      asId(object["option_id"]) ??
      asId(object["option_index"]) ??
      asId(object["index"]) ??
      `opt-${result.length + 1}`;
    const count =
      asNumber(object["vote_count"]) ??
      asNumber(object["vote_count_total"]) ??
      asNumber(object["votes"]) ??
      asNumber(object["count"]) ??
      asNumber(object["total_count"]) ??
      asNumber(object["tally"]);
    result.push({
      id,
      text,
      count: count === null ? null : Math.max(0, Math.trunc(count)),
      index: result.length,
      raw: object,
    });
  });
  return result;
}

function resolveOptionId(
  rawValue: unknown,
  options: PollOption[],
  raw: RawOption[],
): string | null {
  if (rawValue === undefined || rawValue === null) return null;
  const record = asRecord(rawValue);
  if (record !== null) {
    return (
      resolveOptionId(record["option_id"], options, raw) ??
      resolveOptionId(record["id"], options, raw) ??
      resolveOptionId(record["option_index"], options, raw) ??
      resolveOptionId(record["option"], options, raw) ??
      resolveOptionId(record["text"], options, raw)
    );
  }
  const id = asId(rawValue);
  if (id !== null) {
    const byId = options.find((option) => option.id === id);
    if (byId !== undefined) return byId.id;
    const byText = options.find((option) => option.text === id);
    if (byText !== undefined) return byText.id;
    const rawById = raw.find((option) => option.id === id);
    if (rawById !== undefined) return options[rawById.index]?.id ?? null;
  }
  const number = asNumber(rawValue);
  if (number !== null && Number.isInteger(number)) {
    const index = raw.findIndex((option) => option.index === number);
    if (index >= 0) return options[index]?.id ?? null;
    if (number >= 0 && number < options.length) {
      return options[number]?.id ?? null;
    }
    if (number >= 1 && number <= options.length) {
      return options[number - 1]?.id ?? null;
    }
  }
  const text = asString(rawValue);
  if (text !== null) {
    return options.find((option) => option.text === text)?.id ?? null;
  }
  return null;
}

function voterIdentity(value: Json): string | null {
  return (
    asId(value["user_id"]) ??
    asId(value["pk"]) ??
    asId(value["id"]) ??
    asId(value["user"]) ??
    asId(value["sender_id"])
  );
}

function voterName(value: Json): string | null {
  const user = asRecord(value["user"]) ?? value;
  return (
    asString(user["full_name"]) ??
    asString(user["fullName"]) ??
    asString(user["username"]) ??
    asString(user["name"])
  );
}

function collectVoters(
  poll: Json,
  options: PollOption[],
  raw: RawOption[],
): PollVoter[] {
  const byVoter = new Map<string, { id: string; name: string | null; options: Set<string> }>();
  const add = (voter: Json, optionValue: unknown): void => {
    const id = voterIdentity(voter);
    if (id === null) return;
    const optionId = resolveOptionId(optionValue, options, raw);
    if (optionId === null) return;
    const existing = byVoter.get(id) ?? {
      id,
      name: voterName(voter),
      options: new Set<string>(),
    };
    if (existing.name === null) existing.name = voterName(voter);
    existing.options.add(optionId);
    byVoter.set(id, existing);
  };

  const visitVoterList = (value: unknown, fallbackOption: unknown): void => {
    for (const entry of asArray(value)) {
      const voter = asRecord(entry);
      if (voter === null) continue;
      add(
        voter,
        voter["option_id"] ??
          voter["option_index"] ??
          voter["option"] ??
          voter["vote"] ??
          voter["choice"] ??
          voter["selected_option"] ??
          fallbackOption,
      );
    }
  };

  for (const key of ["voters", "votes", "ballots"]) {
    const value = poll[key];
    if (Array.isArray(value)) {
      visitVoterList(value, null);
    } else {
      const map = asRecord(value);
      if (map !== null) {
        for (const [optionKey, entries] of Object.entries(map)) {
          if (Array.isArray(entries)) visitVoterList(entries, optionKey);
        }
      }
    }
  }
  for (const option of raw) {
    if (option.raw["voters"] !== undefined) {
      visitVoterList(option.raw["voters"], option.id);
    }
  }
  return [...byVoter.values()].map((voter) => ({
    id: voter.id,
    ...(voter.name === null ? {} : { name: voter.name }),
    options: [...voter.options],
  }));
}

function expiresIso(value: unknown): string | null {
  let raw: number | null;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return null;
    if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      // Numeric strings are epoch timestamps; Date.parse("0") would instead
      // mean year 2000 and a numeric epoch would not parse as a date at all.
      const parsed = Number(trimmed);
      if (!Number.isFinite(parsed)) return null;
      raw = parsed;
    } else {
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
    }
  } else {
    raw = asNumber(value);
  }
  if (raw === null || raw <= 0) return null;
  let ms: number;
  if (raw > 1e14) ms = Math.trunc(raw / 1_000);
  else if (raw > 1e11) ms = Math.trunc(raw);
  else ms = Math.trunc(raw * 1_000);
  const date = new Date(ms);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

/**
 * Normalize an Instagram Direct poll item into the shared PollState shape.
 *
 * The private API has several generations of poll payloads; all variants seen
 * in the wild keep the question, ordered options with counts, and either a
 * voter list or a tally. Unknowns stay honest: when no explicit tally exists
 * the counts are derived from the visible voters and marked `counts_partial`.
 */
export function normalizeInstagramPoll(
  item: Json,
  fallbackId?: string,
): PollState | null {
  const container = instagramPollContainer(item);
  if (container === null) return null;
  const question = questionText(container);
  if (question === null) return null;
  const raw = rawOptions(container);
  if (raw.length < 2) return null;
  const options: PollOption[] = raw.map((option, index) => ({
    id: option.id || `opt-${index + 1}`,
    text: option.text,
  }));
  const voters = collectVoters(container, options, raw);

  const allExplicitCounts = raw.every((option) => option.count !== null);
  const totals: PollTotal[] = options.map((option, index) => {
    const explicit = raw[index]?.count;
    if (explicit !== null && explicit !== undefined) {
      return { option_id: option.id, count: explicit };
    }
    const derived = voters.filter((voter) => voter.options.includes(option.id)).length;
    return { option_id: option.id, count: derived };
  });
  const pollId =
    asId(container["poll_id"]) ??
    asId(container["id"]) ??
    asId(container["pollId"]) ??
    asId(item["poll_id"]) ??
    asId(item["item_id"]) ??
    fallbackId ??
    "instagram-poll";
  const expiresAt =
    expiresIso(container["expires_at"]) ??
    expiresIso(container["expiration_time"]) ??
    expiresIso(container["expires_at_ms"]) ??
    expiresIso(item["expires_at"]);
  const closedFlag =
    asBool(container["closed"]) ??
    asBool(container["is_closed"]) ??
    asBool(container["is_expired"]) ??
    asBool(item["is_expired"]);
  const expired = expiresAt !== null && Date.parse(expiresAt) <= Date.now();
  const anonymous =
    asBool(container["anonymous"]) ??
    asBool(container["is_anonymous"]) ??
    asBool(item["is_anonymous"]) ??
    false;
  const multiple =
    asBool(container["multiple"]) ??
    asBool(container["allow_multiple_choice"]) ??
    asBool(container["multiple_choice"]) ??
    asBool(container["allow_multiple_options"]) ??
    false;
  const partialFlag =
    asBool(container["counts_partial"]) ??
    asBool(container["is_partial"]);
  return {
    id: pollUuid(pollId),
    question,
    options,
    multiple,
    anonymous,
    expires_at: expiresAt,
    closed: (closedFlag ?? false) || expired,
    native: true,
    votes: [],
    voters,
    totals,
    // Any option whose count came from the visible voter list is only a lower
    // bound, even when another option carried an explicit tally. An explicit
    // `counts_partial: false` cannot make derived counts complete.
    counts_partial: partialFlag === true || !allExplicitCounts,
  };
}

/** Native poll identifier (not the server's UUID) for voting/broadcast calls. */
export function instagramPollNativeId(item: Json, fallbackId: string): string {
  const container = instagramPollContainer(item) ?? item;
  return (
    asId(container["poll_id"]) ??
    asId(container["id"]) ??
    asId(container["pollId"]) ??
    asId(item["poll_id"]) ??
    asId(item["item_id"]) ??
    fallbackId
  );
}

/** Stable snapshot hash for detecting poll tally/vote changes. */
export function pollSnapshotSignature(poll: PollState): string {
  return JSON.stringify({
    id: poll.id,
    question: poll.question,
    options: poll.options,
    multiple: poll.multiple,
    anonymous: poll.anonymous,
    expires_at: poll.expires_at,
    closed: poll.closed,
    voters: poll.voters ?? [],
    totals: poll.totals,
    counts_partial: poll.counts_partial === true,
  });
}
