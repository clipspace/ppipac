/**
 * Mention display resolution.
 *
 * Two kinds of `@` token can appear in a stored message:
 *
 * - `@125413296730353` — a WhatsApp mention. The digits are the user part of
 *   the mentioned person's JID (`125413296730353@lid`) and are unreadable.
 * - `@Anna` / `@jachym` — either a ppipac username inserted by the composer or
 *   a WhatsApp mention the server already localized at ingest.
 *
 * This module is pure: it never fetches anything. Callers pass an index of
 * identities (`token -> name`) built from persisted message mentions, chat
 * participants, contacts and known senders.
 */

import { validDisplayName } from "./contact-names";

/** One resolved mention the server stored with a message. */
export interface MentionRef {
  token: string;
  name: string;
}

export interface MentionSegment {
  type: "text" | "mention";
  /** Source slice this segment came from (the raw `@token` for mentions). */
  text: string;
  /** What the UI should paint; a mention display already starts with `@`. */
  display: string;
  /** False only for a numeric token nobody could name. */
  resolved: boolean;
  /** The bare identity behind a mention (`420776…`, `Anna`). */
  token?: string;
}

/** A lookup from mention token to display name. */
export type MentionNameIndex =
  | ReadonlyMap<string, string>
  | Record<string, string | null | undefined>
  | null
  | undefined;

/** One person the index can be built from. */
export interface MentionSource {
  /** Network id (`123@lid`, `123@s.whatsapp.net`, a username). */
  id?: string | null;
  /** Phone number in any format; only its digits matter. */
  phone?: string | null;
  name?: string | null;
}

const DIGITS = /^[0-9]+$/;
const TOKEN_BODY = /[A-Za-z0-9_.-]/;
const TOKEN_EDGE = /[._-]+$/;
const WORD = /[A-Za-z0-9_]/;

/** The id part of a mention token: `123@s.whatsapp.net` → `123`, `@Anna` → `Anna`. */
export function mentionToken(value: string): string {
  const body = value.startsWith("@") ? value.slice(1) : value;
  return body.split(/[@:]/)[0] ?? "";
}

function digitsOf(value: string): string {
  return value.replace(/[^0-9]/g, "");
}

function nameFrom(index: MentionNameIndex, token: string): string | undefined {
  if (!index) return undefined;
  const lookup = (key: string): string | undefined => {
    const value =
      index instanceof Map ? index.get(key) : (index as Record<string, string>)[key];
    const name = validDisplayName(value);
    return name === null ? undefined : name;
  };
  return lookup(token) ?? lookup(token.toLowerCase());
}

/** Names in the index, longest first, for matching a localized `@Jakub Sixta`. */
function indexedNames(index: MentionNameIndex): string[] {
  if (!index) return [];
  const values =
    index instanceof Map ? Array.from(index.values()) : Object.values(index);
  const names = new Set<string>();
  for (const value of values) {
    const name = validDisplayName(value);
    if (name !== null && name.length > 1) names.add(name);
  }
  return Array.from(names).sort((left, right) => right.length - left.length);
}

/**
 * An honest placeholder for a token nobody could name: a phone number when the
 * digits look like one, otherwise the first four digits — never a wall.
 */
export function mentionFallback(token: string): string {
  const digits = digitsOf(token);
  if (digits.length === 0 || digits !== token) return `@${token}`;
  if (digits.length >= 9 && digits.length <= 13) return `+${digits}`;
  return `@${digits.slice(0, 4)}…`;
}

interface TokenSpan {
  start: number;
  end: number;
  token: string;
  kind: "digits" | "username";
}

/**
 * A mention token starting at `at` (which must hold `@`), or null.
 *
 * Rejects `@` inside an e-mail address (`a@b.com`) and inside a URL path
 * (`https://x/@user`): the character before the `@` may not be a word
 * character or a path punctuation.
 */
function mentionAllowed(text: string, at: number): boolean {
  const before = at > 0 ? (text[at - 1] ?? "") : "";
  return before === "" || !(/[A-Za-z0-9]/.test(before) || /[@._+\-/\\]/.test(before));
}

function tokenAt(text: string, at: number): TokenSpan | null {
  if (!mentionAllowed(text, at)) return null;
  let end = at + 1;
  while (end < text.length && TOKEN_BODY.test(text[end] ?? "")) end += 1;
  let body = text.slice(at + 1, end).replace(TOKEN_EDGE, "");
  end = at + 1 + body.length;
  if (body === "") return null;
  if (DIGITS.test(body)) {
    if (body.length < 7 || body.length > 20) return null;
    return { start: at, end, token: body, kind: "digits" };
  }
  if (!/^[A-Za-z][A-Za-z0-9_.-]*$/.test(body) || body.length > 64) return null;
  return { start: at, end, token: body, kind: "username" };
}

function nameEndingAt(text: string, start: number, name: string): number | null {
  if (!text.startsWith(name, start)) return null;
  const next = text[start + name.length] ?? "";
  if (next !== "" && (WORD.test(next) || next === "@")) return null;
  return start + name.length;
}

function segmentForToken(
  text: string,
  span: TokenSpan,
  index: MentionNameIndex,
): MentionSegment {
  const source = text.slice(span.start, span.end);
  const name = nameFrom(index, span.token);
  if (name) {
    return {
      type: "mention",
      text: source,
      display: `@${name}`,
      resolved: true,
      token: span.token,
    };
  }
  if (span.kind === "username") {
    // Already the name the user typed; a ppipac username needs no lookup.
    return {
      type: "mention",
      text: source,
      display: `@${span.token}`,
      resolved: true,
      token: span.token,
    };
  }
  return {
    type: "mention",
    text: source,
    display: mentionFallback(span.token),
    resolved: false,
    token: span.token,
  };
}

/**
 * Split `text` into ordered text/mention segments.
 *
 * A known full name wins over tokenizing: the server stores `@Jakub Sixta`, so
 * the whole name stays one mention instead of `@Jakub` + ` Sixta`.
 */
export function mentionSegments(
  text: string,
  index?: MentionNameIndex,
): MentionSegment[] {
  if (text === "") return [];
  const names = indexedNames(index);
  const segments: MentionSegment[] = [];
  let buffer = "";
  let cursor = 0;
  const flush = (until: number) => {
    if (until > cursor) buffer += text.slice(cursor, until);
    if (buffer.length > 0) {
      segments.push({ type: "text", text: buffer, display: buffer, resolved: true });
      buffer = "";
    }
  };

  let at = 0;
  while (at < text.length) {
    const indexAt = text.indexOf("@", at);
    if (indexAt < 0) break;
    let consumed: { end: number; segment: MentionSegment } | null = null;

    for (const name of names) {
      if (!mentionAllowed(text, indexAt)) break;
      const end = nameEndingAt(text, indexAt + 1, name);
      if (end === null) continue;
      consumed = {
        end,
        segment: {
          type: "mention",
          text: text.slice(indexAt, end),
          display: `@${name}`,
          resolved: true,
          token: name,
        },
      };
      break;
    }

    if (!consumed) {
      const span = tokenAt(text, indexAt);
      if (span) {
        consumed = { end: span.end, segment: segmentForToken(text, span, index) };
      }
    }

    if (!consumed) {
      at = indexAt + 1;
      continue;
    }
    flush(indexAt);
    segments.push(consumed.segment);
    cursor = consumed.end;
    at = consumed.end;
  }
  flush(text.length);
  return segments;
}

/** The resolved, single-line text for a quote or a preview. */
export function mentionSnippet(
  text: string | null | undefined,
  index?: MentionNameIndex,
): string {
  if (!text) return "";
  return mentionSegments(text, index)
    .map((segment) => segment.display)
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

/** Index from the mentions the server persisted with a message. */
export function mentionIndexFromRefs(
  mentions?: ReadonlyArray<MentionRef> | null,
): Map<string, string> {
  const index = new Map<string, string>();
  for (const mention of mentions ?? []) {
    const token = mentionToken(mention.token).trim();
    const name = cleanName(mention.name);
    if (token !== "" && name) index.set(token, name);
  }
  return index;
}

function cleanName(name: string | null | undefined): string | undefined {
  return validDisplayName(name) ?? undefined;
}

/**
 * Build a token → name index from any mix of participants, contacts and
 * senders. A LID and its phone-number twin share one name, because a message
 * can mention either form.
 */
/**
 * Whether two mention indexes resolve the same tokens to the same names.
 * Lets the chat screen keep a stable Map identity across message syncs so
 * `MessageRow`'s memo is not defeated by a fresh Map every poll.
 */
export function sameMentionIndex(
  left: ReadonlyMap<string, string> | null | undefined,
  right: ReadonlyMap<string, string> | null | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  if (left.size !== right.size) return false;
  for (const [key, value] of left) {
    if (right.get(key) !== value) return false;
  }
  return true;
}

export function buildMentionIndex(
  sources: ReadonlyArray<MentionSource>,
): Map<string, string> {
  const index = new Map<string, string>();
  const phoneNames = new Map<string, string>();

  for (const source of sources) {
    const clean = cleanName(source.name);
    if (!clean) continue;
    const id = source.id?.trim() ?? "";
    const token = id === "" ? "" : mentionToken(id).trim();
    const phone = source.phone ? digitsOf(source.phone) : "";
    const resolvedName =
      (token !== "" ? phoneNames.get(token) : undefined) ??
      (phone !== "" ? phoneNames.get(phone) : undefined) ??
      clean;
    if (token !== "" && !index.has(token)) index.set(token, resolvedName);
    if (phone.length >= 7 && !phoneNames.has(phone)) {
      phoneNames.set(phone, resolvedName);
    }
    if (
      token !== "" &&
      DIGITS.test(token) &&
      token.length >= 7 &&
      !phoneNames.has(token)
    ) {
      phoneNames.set(token, resolvedName);
    }
  }

  // Second pass: nameless rows (a LID with only a phone number) borrow the
  // name their phone-number twin already carries.
  for (const source of sources) {
    const id = source.id?.trim() ?? "";
    if (id === "") continue;
    const token = mentionToken(id).trim();
    if (token === "" || index.has(token)) continue;
    const phone = source.phone ? digitsOf(source.phone) : "";
    const name = phoneNames.get(phone) ?? phoneNames.get(token);
    if (name) index.set(token, name);
  }

  for (const [phone, name] of phoneNames) {
    if (!index.has(phone)) index.set(phone, name);
  }
  return index;
}
