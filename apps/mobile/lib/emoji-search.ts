/**
 * Search and grouping for the full emoji gallery.
 *
 * Pure functions, no React Native: the gallery renders the result and the
 * tests pin the matching rules. Every query word must match the emoji itself,
 * its English name, a keyword/alias (including Czech aliases) or its group
 * name; case and diacritics are folded so "ohen" finds 🔥 ("oheň").
 */

import {
  EMOJI_CATALOG,
  EMOJI_GROUPS,
  bareEmoji,
  type EmojiEntry,
  type EmojiGroup,
} from "./emoji-catalog";

export interface EmojiSection {
  /** Stable slug for keys, e.g. `gen-z`. */
  id: string;
  label: string;
  entries: readonly EmojiEntry[];
}

/** Fold case and Latin diacritics without relying on Intl / normalize engines. */
export function foldEmojiText(value: string): string {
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

/** Folded searchable text per entry, built once on first use. */
const HAYSTACKS = new WeakMap<EmojiEntry, string>();

function haystackFor(entry: EmojiEntry): string {
  const cached = HAYSTACKS.get(entry);
  if (cached !== undefined) return cached;
  const haystack = foldEmojiText(
    [entry.name, ...entry.keywords, entry.group].join(" "),
  );
  HAYSTACKS.set(entry, haystack);
  return haystack;
}

/** Split a query into non-empty words, preserving the original spelling. */
export function emojiQueryTerms(query: string): string[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/);
}

/** Whether a trimmed query is active (shows flat results instead of groups). */
export function hasEmojiQuery(query: string): boolean {
  return query.trim().length > 0;
}

/**
 * Filter the catalog. A blank query returns every entry in catalog order
 * (Gen Z first); otherwise multiple words are ANDed, each matching any field.
 */
export function searchEmoji(
  query: string,
  entries: readonly EmojiEntry[] = EMOJI_CATALOG,
): readonly EmojiEntry[] {
  const terms = emojiQueryTerms(query);
  if (terms.length === 0) return entries;
  const prepared = terms.map((term) => ({
    raw: term,
    folded: foldEmojiText(term),
    bare: bareEmoji(term),
  }));
  return entries.filter((entry) => {
    const char = entry.char;
    const bareChar = bareEmoji(char);
    const haystack = haystackFor(entry);
    return prepared.every(
      ({ raw, folded, bare }) =>
        (raw.length > 0 && char.includes(raw)) ||
        (bare.length > 0 && (bareChar.includes(bare) || char.includes(bare))) ||
        (folded.length > 0 && haystack.includes(folded)),
    );
  });
}

function groupSlug(group: EmojiGroup): string {
  return group
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Group entries in display order: Gen Z first, then the standard groups.
 * Groups with no entries are omitted.
 */
export function emojiSections(
  entries: readonly EmojiEntry[] = EMOJI_CATALOG,
): EmojiSection[] {
  const byGroup = new Map<EmojiGroup, EmojiEntry[]>();
  for (const entry of entries) {
    const list = byGroup.get(entry.group);
    if (list) list.push(entry);
    else byGroup.set(entry.group, [entry]);
  }
  const sections: EmojiSection[] = [];
  for (const group of EMOJI_GROUPS) {
    const list = byGroup.get(group);
    if (!list || list.length === 0) continue;
    sections.push({ id: groupSlug(group), label: group, entries: list });
  }
  return sections;
}

/** All four entries for one rendered line of the grid. */
export interface EmojiRowItem {
  kind: "row";
  id: string;
  entries: readonly EmojiEntry[];
}

export interface EmojiHeaderItem {
  kind: "header";
  id: string;
  label: string;
  count: number;
}

export type EmojiGridItem = EmojiHeaderItem | EmojiRowItem;

/** Chunk entries into fixed-width rows for the virtualized grid. */
export function chunkEmojiRows(
  entries: readonly EmojiEntry[],
  columns: number,
  idPrefix: string,
): EmojiRowItem[] {
  const width = Math.max(1, Math.floor(columns));
  const rows: EmojiRowItem[] = [];
  for (let index = 0; index < entries.length; index += width) {
    const slice = entries.slice(index, index + width);
    const first = slice[0]?.char ?? "row";
    rows.push({
      kind: "row",
      id: `${idPrefix}:${index}:${first}`,
      entries: slice,
    });
  }
  return rows;
}

/**
 * Build the list data for the empty-query view: a header per group followed by
 * its emoji rows, Gen Z first. Used flat in the virtualized list.
 */
export function groupedEmojiGridItems(
  sections: readonly EmojiSection[],
  columns: number,
): EmojiGridItem[] {
  const items: EmojiGridItem[] = [];
  for (const section of sections) {
    items.push({
      kind: "header",
      id: `header:${section.id}`,
      label: section.label,
      count: section.entries.length,
    });
    for (const row of chunkEmojiRows(section.entries, columns, `section:${section.id}`)) {
      items.push(row);
    }
  }
  return items;
}

/** Build the flat row list for an active query. */
export function searchEmojiGridItems(
  entries: readonly EmojiEntry[],
  columns: number,
): EmojiRowItem[] {
  return chunkEmojiRows(entries, columns, "search");
}
