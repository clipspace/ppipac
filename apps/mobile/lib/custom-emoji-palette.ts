/**
 * User-defined emoji reaction palette: pure model, parsing and helpers.
 *
 * A custom palette is a small JSON record shared with the server preference
 * `messaging.custom_emoji_palette`: an `enabled` flag, up to 6 quick reactions
 * and up to 120 picker emojis. Every emoji resolves through the catalog so the
 * stored strings always use the catalog's canonical variation selector, and
 * anything unknown is dropped instead of breaking the picker.
 */

import { emojiEntry, type EmojiEntry } from "./emoji-catalog";
import type { EmojiSection } from "./emoji-search";

export const MAX_CUSTOM_EMOJI_PALETTE = 120;
export const MAX_CUSTOM_QUICK_EMOJIS = 6;

/** Stable section id used when the custom group is prepended to the picker. */
export const CUSTOM_EMOJI_SECTION_ID = "custom";

/**
 * Device-local kv marker for an explicit Delete. It is written instead of an
 * empty palette so a corrupt/empty record can never be mistaken for a delete,
 * and it is removed once the cleared state is confirmed on the server.
 */
export const CUSTOM_EMOJI_PALETTE_TOMBSTONE = '{"deleted":true}';

export interface CustomEmojiPalette {
  readonly enabled: boolean;
  readonly quick: readonly string[];
  readonly emojis: readonly string[];
}

export const EMPTY_CUSTOM_EMOJI_PALETTE: CustomEmojiPalette = Object.freeze({
  enabled: false,
  quick: Object.freeze([]),
  emojis: Object.freeze([]),
});

function normalizeList(value: unknown, max: number): readonly string[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (result.length >= max) break;
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const entry = emojiEntry(trimmed);
    if (!entry) continue;
    if (seen.has(entry.char)) continue;
    seen.add(entry.char);
    result.push(entry.char);
  }
  return result.length === 0 ? Object.freeze([]) : Object.freeze(result);
}

/** Tolerant normalization from a stored/wire object; never throws. */
export function normalizeCustomEmojiPalette(
  input: unknown,
): CustomEmojiPalette {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return EMPTY_CUSTOM_EMOJI_PALETTE;
  }
  const record = input as Record<string, unknown>;
  const quick = normalizeList(record.quick, MAX_CUSTOM_QUICK_EMOJIS);
  const emojis = normalizeList(record.emojis, MAX_CUSTOM_EMOJI_PALETTE);
  if (quick.length === 0 && emojis.length === 0) {
    return EMPTY_CUSTOM_EMOJI_PALETTE;
  }
  return Object.freeze({
    enabled: record.enabled === true,
    quick,
    emojis,
  });
}

/**
 * Parse either the preference wire string (compact JSON, or `""` for none) or
 * an already-decoded kv object. Blank/invalid JSON yields the empty palette.
 */
export function parseCustomEmojiPalette(raw: unknown): CustomEmojiPalette {
  if (typeof raw === "string") {
    const text = raw.trim();
    if (!text) return EMPTY_CUSTOM_EMOJI_PALETTE;
    try {
      return normalizeCustomEmojiPalette(JSON.parse(text) as unknown);
    } catch {
      return EMPTY_CUSTOM_EMOJI_PALETTE;
    }
  }
  return normalizeCustomEmojiPalette(raw);
}

/** Whether a kv record is the explicit-delete tombstone marker. */
export function isCustomEmojiPaletteTombstone(raw: unknown): boolean {
  let value = raw;
  if (typeof value === "string") {
    const text = value.trim();
    if (!text) return false;
    try {
      value = JSON.parse(text) as unknown;
    } catch {
      return false;
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  return (value as Record<string, unknown>).deleted === true;
}

/**
 * Compact JSON for the server preference. An empty palette serializes to `""`
 * so clearing sends the contract default and the server stores no stale data.
 */
export function serializeCustomEmojiPalette(p: CustomEmojiPalette): string {
  const normalized = normalizeCustomEmojiPalette(p);
  if (!hasCustomEmojiPalette(normalized)) return "";
  return JSON.stringify({
    enabled: normalized.enabled,
    quick: [...normalized.quick],
    emojis: [...normalized.emojis],
  });
}

export function hasCustomEmojiPalette(p: CustomEmojiPalette): boolean {
  return p.quick.length > 0 || p.emojis.length > 0;
}

/** Catalog entries for the custom group: palette emojis first, then quick. */
export function customEmojiEntries(p: CustomEmojiPalette): EmojiEntry[] {
  const seen = new Set<string>();
  const entries: EmojiEntry[] = [];
  for (const char of [...p.emojis, ...p.quick]) {
    if (typeof char !== "string") continue;
    const entry = emojiEntry(char);
    if (!entry || seen.has(entry.char)) continue;
    seen.add(entry.char);
    entries.push(entry);
  }
  return entries;
}

/** Canonical quick reactions chosen for the custom palette, in order. */
export function customQuickEmojis(p: CustomEmojiPalette): string[] {
  return [...normalizeList(p.quick, MAX_CUSTOM_QUICK_EMOJIS)];
}

/** The picker section for a saved, enabled palette, or null when inactive. */
export function customEmojiSection(
  p: CustomEmojiPalette,
  label: string,
): EmojiSection | null {
  if (!p.enabled) return null;
  const entries = customEmojiEntries(p);
  if (entries.length === 0) return null;
  return { id: CUSTOM_EMOJI_SECTION_ID, label, entries };
}
