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

/** The message body. Trimming belongs here and nowhere else. */
export function sendText(text: string): string {
  return text.trim();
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
