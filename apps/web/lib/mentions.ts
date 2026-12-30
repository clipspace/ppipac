/**
 * Composer mention helpers. Mirrors the server's `mentions.rs` token
 * boundaries so a selected participant is only sent while the text still
 * carries their standalone `@Name`, and a longer name (`@Anna`) never counts
 * as `@Ann`.
 */

const MENTION_QUERY_TAIL = /^[A-Za-z0-9_.-]*$/;

/** Trimmed display name usable by the server's `apply_mentions` rewrite. */
export function usableMentionName(
  participant: { name?: string | null } | null | undefined,
): string | null {
  const name = (participant?.name ?? "").trim().replace(/^@+/, "").trim();
  return name === "" ? null : name;
}

/**
 * Replace the `@query` at the end of `text` with `@name ` (single separator,
 * keeping the prefix character that was already in the text).
 */
export function insertMentionAtQuery(text: string, name: string): string | null {
  const at = text.lastIndexOf("@");
  if (at < 0) return null;
  const query = text.slice(at + 1);
  if (!MENTION_QUERY_TAIL.test(query)) return null;
  if (isBlockedBefore(codePointBefore(text, at))) return null;
  const label = name.trim().replace(/^@+/, "").trim();
  if (label === "") return null;
  return `${text.slice(0, at)}@${label} `;
}

function isBlockedBefore(ch: string | undefined): boolean {
  if (!ch) return false;
  return /\p{L}|\p{N}/u.test(ch) || /[@._+\-/\\]/.test(ch);
}

function isAlphaNumeric(ch: string): boolean {
  return /\p{L}|\p{N}/u.test(ch);
}

function codePointBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const low = text.charCodeAt(index - 1);
  if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
    const high = text.charCodeAt(index - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
  }
  return text[index - 1];
}

function codePointAt(
  text: string,
  index: number,
): { ch: string; length: number } | undefined {
  if (index >= text.length) return undefined;
  const first = text.charCodeAt(index);
  if (first >= 0xd800 && first <= 0xdbff && index + 1 < text.length) {
    const second = text.charCodeAt(index + 1);
    if (second >= 0xdc00 && second <= 0xdfff) {
      return { ch: text.slice(index, index + 2), length: 2 };
    }
  }
  return { ch: text.charAt(index), length: 1 };
}

function isBlockedAfter(text: string, afterIndex: number): boolean {
  const after = codePointAt(text, afterIndex);
  if (!after) return false;
  if (
    isAlphaNumeric(after.ch) ||
    after.ch === "_" ||
    after.ch === "-" ||
    after.ch === "+"
  ) {
    return true;
  }
  if (after.ch === ".") {
    const next = codePointAt(text, afterIndex + after.length);
    return (
      next !== undefined &&
      (isAlphaNumeric(next.ch) || next.ch === "_" || next.ch === "-")
    );
  }
  return false;
}

/** Standalone `@token` in `text`, using the server's boundary rules. */
export function containsMentionToken(text: string, token: string): boolean {
  const body = token.trim().replace(/^@+/, "").trim();
  if (!body) return false;
  const needle = `@${body}`;
  let from = 0;
  while (from <= text.length) {
    const at = text.indexOf(needle, from);
    if (at < 0) return false;
    if (
      !isBlockedBefore(codePointBefore(text, at)) &&
      !isBlockedAfter(text, at + needle.length)
    ) {
      return true;
    }
    from = at + needle.length;
  }
  return false;
}
