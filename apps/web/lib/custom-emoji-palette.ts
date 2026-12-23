/**
 * User-defined emoji reaction palette shared with the server preference
 * `messaging.custom_emoji_palette` (JSON text): an `enabled` flag, up to 6
 * quick reactions and up to 120 picker emojis.
 */

export const MAX_CUSTOM_EMOJI_PALETTE = 120;
export const MAX_CUSTOM_QUICK_EMOJIS = 6;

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
    if (!trimmed || trimmed.length > 32) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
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
  return [...p.quick];
}

export function customPickerEmojis(p: CustomEmojiPalette): string[] {
  if (!p.enabled) return [];
  return [...new Set([...p.quick, ...p.emojis])];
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
