//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Draft rules for the composer field.
 *
 * The field is fully controlled (`value={text}`), so every `setText` is a
 * rollback waiting to happen: if anything re-seeds the field while the user is
 * typing, the keystrokes since the last seed are silently dropped. The draft
 * store is exactly such a source — it lives one screen above, it trims what it
 * saves, and it notifies on every change.
 *
 * So the decisions are pure here and tested: what a keystroke turns into, when
 * a restored draft may seed the field, what a draft keeps verbatim, and what
 * leaves as a message.
 */

import { validDisplayName } from "./contact-names";

export interface DraftSeedInput {
  /** Who owns the field right now: the chat, or the message being edited. */
  owner: string;
  /** The draft the store currently reports. */
  draft: string;
  /** The live field value. */
  text: string;
  /** True once this field received a change from the user or the IME. */
  touched: boolean;
  /** The owner the field was last seeded for; `null` before the first seed. */
  seededOwner: string | null;
}

/**
 * The value to seed the field with, or `null` to leave the live text alone.
 *
 * A different owner always wins — opening another chat or another edited
 * message is a new field, not a rollback. Within one owner the draft may only
 * fill a field the user has not typed in yet: an untouched, still empty field
 * (the store loads asynchronously, so the first real draft can arrive a tick
 * after mount). After the first keystroke the live value is authoritative, and
 * a late, stale draft may not touch it.
 */
export function draftSeed({
  owner,
  draft,
  text,
  touched,
  seededOwner,
}: DraftSeedInput): string | null {
  if (owner !== seededOwner) return draft;
  if (touched) return null;
  if (text !== "") return null;
  return draft;
}

/** `chat:<id>` or `edit:<message id>`; the field is reseeded only on a change. */
export function composerOwner(
  chatId: string,
  editing: { id: string } | null,
): string {
  return editing ? `edit:${editing.id}` : `chat:${chatId}`;
}

/**
 * What the draft store keeps: exactly what was typed, trailing space and
 * newlines included, or nothing at all. Trimming here is what put a stale
 * `"ahoj"` into the field while the user had already typed `"ahoj "`.
 */
export function storedDraft(text: string): string | null {
  return text.length > 0 ? text : null;
}

/** The field value a stored draft restores to; never altered on the way back. */
export function restoredDraft(value: string | null | undefined): string {
  return value ?? "";
}

/**
 * How long a late native `onChangeText` echo of just-sent text is ignored.
 * Android's controlled `ReactEditText` can deliver the old value a tick after
 * the composer cleared the field; past this window the same text is a genuine
 * retype and must be accepted.
 */
export const STALE_DRAFT_ECHO_MS = 400;

export interface SentEchoGuard {
  text: string;
  at: number;
}

/**
 * Whether an incoming `onChangeText` value is a stale echo of text that was
 * just sent and cleared, rather than new input. Pure so the timing rule is
 * testable without a native TextInput.
 *
 * Only the exact sent text is ignored, and only inside the short window.
 * A genuine identical retype within that window is indistinguishable from a
 * native echo without input-method events; this tradeoff is intentional.
 */
export function isStaleDraftEcho(
  incoming: string,
  guard: SentEchoGuard | null,
  now: number,
  windowMs: number = STALE_DRAFT_ECHO_MS,
): boolean {
  if (!guard || guard.text.length === 0) return false;
  if (incoming !== guard.text) return false;
  const elapsed = now - guard.at;
  return elapsed >= 0 && elapsed <= windowMs;
}

/** The message body. Trimming belongs here and nowhere else. */
export function sendText(text: string): string {
  return text.trim();
}

/**
 * Stable idempotency keys for one submitted draft, one per message body in
 * pick order.
 *
 * A repeated submit of the same draft (a queued tap before the UI settles, a
 * double event, a retried handoff) must produce the same keys so the server
 * returns the original messages instead of sending duplicates. Passing `null`
 * for a brand-new draft allocates a fresh id for every body; multi-media
 * albums therefore get distinct ids while each row stays stable on retries.
 */
export function draftClientIds(
  bodyCount: number,
  existing: readonly string[] | null,
  makeId: () => string,
): string[] {
  const count = Math.max(0, Math.floor(bodyCount));
  if (
    existing &&
    existing.length === count &&
    existing.every((id) => id.length > 0)
  ) {
    return [...existing];
  }
  return Array.from({ length: count }, () => makeId());
}

/**
 * Complete the mention the field is currently typing: the trailing `@token`
 * becomes `@Name ` and everything else — including whatever the user typed
 * after the token — is kept byte for byte. `null` when there is no `@` left.
 */
export function insertMentionText(text: string, name: string): string | null {
  const at = text.lastIndexOf("@");
  if (at === -1) return null;
  const rest = text.slice(at + 1);
  const start = rest.search(/\s/);
  const end = at + 1 + (start === -1 ? rest.length : start);
  const tail = text.slice(end);
  // The space after the name is the one the composer owes the user, but it is
  // never doubled and never removed when the field already has one there.
  return `${text.slice(0, at)}@${name.trim()}${tail === "" ? " " : ""}${tail}`;
}

/**
 * Lowercase and strip Latin diacritics so `@vš` and `@vs` match the same row.
 * Mirrors `foldEmojiText` (lib/emoji-search.ts) without pulling the emoji
 * catalog into the composer's module graph.
 */
function foldMentionText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[áàâäãå]/g, "a")
    .replace(/[čçć]/g, "c")
    .replace(/ď/g, "d")
    .replace(/[éèêëě]/g, "e")
    .replace(/[íìîï]/g, "i")
    .replace(/[ĺľ]/g, "l")
    .replace(/[ńňñ]/g, "n")
    .replace(/[óòôöõ]/g, "o")
    .replace(/[ŕř]/g, "r")
    .replace(/[śš]/g, "s")
    .replace(/ť/g, "t")
    .replace(/[úùûüů]/g, "u")
    .replace(/[ýÿ]/g, "y")
    .replace(/[źž]/g, "z")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ß/g, "ss");
}

/**
 * Words that stand for the whole group, already folded. The row is offered
 * while the typed query is a prefix of any of them, so `@all`, `@every` and
 * `@vš` all reach it.
 */
const MENTION_ALL_WORDS = [
  "all",
  "everyone",
  "everybody",
  "alle",
  "todos",
  "tous",
  "tutti",
  "wszyscy",
  "vsichni",
  "vsem",
];

/** True when the `@` query should offer the "tag everyone" row. */
export function mentionAllMatches(query: string): boolean {
  const folded = foldMentionText(query);
  if (folded === "") return true;
  return MENTION_ALL_WORDS.some((word) => word.startsWith(folded));
}

/** One row of the @ picker, in display order. */
export type MentionRow =
  | { kind: "participant"; index: number }
  | { kind: "all" };

/** Minimal participant shape the @ picker reads. */
export interface MentionParticipant {
  id: string;
  name: string | null;
  phone_number: string | null;
}

/** Minimal device-contact shape (see lib/device-contacts.ts). */
export interface MentionContact {
  name: string;
  phoneDigits: string;
}

/**
 * One searchable participant, with every per-participant string precomputed
 * once per chat/address-book change so a keystroke is a single linear scan
 * instead of a device-contact lookup, a phone normalisation and several
 * lowercases per member.
 */
export interface MentionIndexEntry<
  P extends MentionParticipant = MentionParticipant,
> {
  participant: P & { name: string };
  /** Saved device name when the address book knows the phone, else participant name. */
  primary: string;
  /** Canonical `@handle` shown dim under a saved device name. */
  secondary: string | null;
  /** Searchable digits: normalised phone, or numeric fallback JID local part. */
  phoneDigits: string;
  /** Folded participant name, for case/diacritic-insensitive matching. */
  foldedName: string;
  /** Folded saved device name, or `""` when there is none. */
  foldedSavedName: string;
}

export type MentionIndex<P extends MentionParticipant = MentionParticipant> =
  MentionIndexEntry<P>[];

/** Same floor as `lib/device-contacts.ts` for a usable phone match. */
const MENTION_MIN_PHONE_DIGITS = 6;

/** Mirror of `phoneDigits` in lib/device-contacts.ts (kept pure for tests). */
function mentionPhoneDigits(value: string | null | undefined): string {
  return (value ?? "").replace(/\D/g, "");
}

/**
 * Build the @ search index once for a participant list and address book.
 *
 * Device contacts are bucketed into a `phoneDigits -> name` map once (first
 * saved entry wins, like `savedNameForPhone`'s linear `.find`) so each member
 * resolves its saved name in O(1) instead of O(contact count). Entries are
 * sorted by display name here, once; `queryMentionParticipants` then preserves
 * that order, so no sort runs per keystroke.
 */
export function buildMentionIndex<
  P extends MentionParticipant,
  C extends MentionContact,
>(
  participants: readonly P[],
  deviceContacts: readonly C[],
): MentionIndex<P> {
  const savedNames = new Map<string, string>();
  for (const contact of deviceContacts) {
    const savedName = validDisplayName(contact.name);
    if (savedName && !savedNames.has(contact.phoneDigits)) {
      savedNames.set(contact.phoneDigits, savedName);
    }
  }

  const entries: MentionIndex<P> = [];
  for (const participant of participants) {
    const participantName = validDisplayName(participant.name);
    if (!participantName) continue;
    const fallbackId = participant.id.split("@")[0] ?? "";
    const fallbackDigits =
      !participant.phone_number && /^\d{6,}$/.test(fallbackId)
        ? fallbackId
        : "";
    const contactDigits = participant.phone_number
      ? mentionPhoneDigits(participant.phone_number)
      : fallbackDigits;
    const savedName =
      contactDigits.length >= MENTION_MIN_PHONE_DIGITS
        ? savedNames.get(contactDigits)
        : undefined;
    entries.push({
      participant: participant as P & { name: string },
      primary: savedName || participantName,
      secondary: savedName ? `@${participantName}` : null,
      phoneDigits: contactDigits,
      foldedName: foldMentionText(participantName),
      foldedSavedName: savedName ? foldMentionText(savedName) : "",
    });
  }

  // Stable sort keeps the original participant order for equal display names,
  // matching sorting the filtered matches directly.
  entries.sort((left, right) => left.primary.localeCompare(right.primary));
  return entries;
}

/**
 * Every participant whose name, saved device name or phone digits contains the
 * query. One O(P) pass over the prebuilt index, no result cap, order preserved
 * (people sorted by display name, ready for `mentionRows` to append `@all`).
 */
export function queryMentionParticipants<
  P extends MentionParticipant,
>(
  index: MentionIndex<P>,
  query: string,
): MentionIndexEntry<P>[] {
  const needle = foldMentionText(query);
  const needleDigits = mentionPhoneDigits(query);
  const matches: MentionIndexEntry<P>[] = [];
  for (const entry of index) {
    const matchesName =
      entry.foldedName.includes(needle) ||
      entry.foldedSavedName.includes(needle);
    const matchesPhone =
      needleDigits.length > 0 && entry.phoneDigits.includes(needleDigits);
    if (matchesName || matchesPhone) matches.push(entry);
  }
  return matches;
}

/**
 * Stack the @ picker: people first, the whole-group row last.
 *
 * A short query like `@a` matches both Anna and "all", so the group row must
 * never sit above a person - a stray tap or Enter would tag everyone instead
 * of Anna. The group row is the first row (and so the default one) only when
 * no participant matches.
 */
export function mentionRows(
  participantCount: number,
  mentionAllVisible: boolean,
): MentionRow[] {
  const rows: MentionRow[] = [];
  for (let index = 0; index < Math.max(0, participantCount); index++) {
    rows.push({ kind: "participant", index });
  }
  if (mentionAllVisible) rows.push({ kind: "all" });
  return rows;
}
