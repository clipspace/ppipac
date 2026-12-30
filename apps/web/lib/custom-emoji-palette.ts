/**
 * User-defined emoji reaction palette shared with the server preference
 * `messaging.custom_emoji_palette` (JSON text): an `enabled` flag, up to 6
 * quick reactions and up to 120 picker emojis.
 */

export const MAX_CUSTOM_EMOJI_PALETTE = 120;
export const MAX_CUSTOM_QUICK_EMOJIS = 6;

/** Stable section id used when the custom group is prepended to the picker. */
export const CUSTOM_EMOJI_SECTION_ID = "custom";

/**
 * Explicit-delete marker shared with the mobile client: an empty palette
 * serializes to `""`, so a tombstone distinguishes "deleted" from corrupt
 * local state when syncing.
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

const EXTENDED_PICTOGRAPHIC = /\p{Extended_Pictographic}/u;
const EMOJI_PRESENTATION = /\p{Emoji_Presentation}/u;
const KEYCAP = /^[0-9#*]\uFE0F?\u20E3$/u;
const REGIONAL_FLAG = /^[\u{1F1E6}-\u{1F1FF}]{2}$/u;
const VS15 = "\uFE0E";
const VS16 = "\uFE0F";

/**
 * Normalize one emoji to the canonical presentation the mobile catalog stores:
 * emoji-default pictographs carry no `VS16`, text-default ones gain it, and
 * non-emoji text is dropped. Keeps parity without shipping the full catalog.
 */
function canonicalEmoji(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 32) return null;
  if (KEYCAP.test(trimmed)) {
    return `${trimmed[0]}${VS16}\u20E3`;
  }
  if (
    !EXTENDED_PICTOGRAPHIC.test(trimmed) &&
    !REGIONAL_FLAG.test(trimmed)
  ) {
    return null;
  }
  const chars = Array.from(trimmed);
  let result = "";
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index]!;
    if (char === VS15 || char === VS16) continue;
    result += char;
    if (!EXTENDED_PICTOGRAPHIC.test(char)) continue;
    while (index + 1 < chars.length) {
      const next = chars[index + 1]!;
      if (next === VS15 || next === VS16) {
        index += 1;
        continue;
      }
      break;
    }
    if (!EMOJI_PRESENTATION.test(char)) result += VS16;
  }
  return result;
}

function normalizeList(value: unknown, max: number): readonly string[] {
  if (!Array.isArray(value)) return Object.freeze([]);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (result.length >= max) break;
    if (typeof item !== "string") continue;
    const canonical = canonicalEmoji(item);
    if (!canonical) continue;
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    result.push(canonical);
  }
  return result.length === 0 ? Object.freeze([]) : Object.freeze(result);
}

export function normalizeCustomEmojiPalette(input: unknown): CustomEmojiPalette {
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

/** Whether a stored/wire record is the explicit-delete marker. */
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

export function hasCustomEmojiPalette(p: CustomEmojiPalette): boolean {
  return p.quick.length > 0 || p.emojis.length > 0;
}

export function serializeCustomEmojiPalette(p: CustomEmojiPalette): string {
  const normalized = normalizeCustomEmojiPalette(p);
  if (!hasCustomEmojiPalette(normalized)) return "";
  return JSON.stringify({
    enabled: normalized.enabled,
    quick: [...normalized.quick],
    emojis: [...normalized.emojis],
  });
}

export function customQuickEmojis(p: CustomEmojiPalette): string[] {
  if (!p.enabled) return [];
  return [...normalizeList(p.quick, MAX_CUSTOM_QUICK_EMOJIS)];
}

/**
 * Picker emojis in mobile gallery order: palette emojis first, then quick
 * reactions that are not already listed.
 */
export function customPickerEmojis(p: CustomEmojiPalette): string[] {
  if (!p.enabled) return [];
  const emojis = normalizeList(p.emojis, MAX_CUSTOM_EMOJI_PALETTE);
  const quick = normalizeList(p.quick, MAX_CUSTOM_QUICK_EMOJIS);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const emoji of [...emojis, ...quick]) {
    if (seen.has(emoji)) continue;
    seen.add(emoji);
    result.push(emoji);
  }
  return result;
}

/** Split a comma/whitespace separated editor string into normalized emoji. */
export function parseEmojiListInput(text: string): string[] {
  return normalizeList(
    text
      .split(/[\s,]+/)
      .map((value) => value.trim())
      .filter(Boolean),
    MAX_CUSTOM_EMOJI_PALETTE,
  ) as string[];
}
