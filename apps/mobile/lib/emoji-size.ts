/**
 * Pure emoji-only classification and size tiers for chat messages.
 *
 * Hermes does not guarantee `Intl.Segmenter` or Unicode property escapes, so
 * the clusters are parsed from the same code-point ranges the rest of the app
 * uses: bases, skin tones, variation selectors, keycaps, tag sequences, ZWJ
 * joins and paired regional indicators (flags).
 */

export type EmojiSizeTier = "single" | "few" | "many";
export type EmojiKind = "none" | "emoji-only";

export interface EmojiClassification {
  kind: EmojiKind;
  emojiOnly: boolean;
  /** Number of emoji clusters, even when the message mixes text and emoji. */
  count: number;
  tier: EmojiSizeTier | null;
}

export interface EmojiSize {
  fontSize: number;
  lineHeight: number;
}

/**
 * Body text is 16 pt. One emoji is a sticker-sized accent, two or three are a
 * medium burst, and four or more stay readable while still larger than text.
 */
export const EMOJI_SIZE: Readonly<Record<EmojiSizeTier, EmojiSize>> = Object.freeze({
  single: Object.freeze({ fontSize: 64, lineHeight: 78 }),
  few: Object.freeze({ fontSize: 40, lineHeight: 50 }),
  many: Object.freeze({ fontSize: 24, lineHeight: 31 }),
});

/** Same ranges as `appearance-choices.ts` historically used. */
const EMOJI_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00a9, 0x00a9],
  [0x00ae, 0x00ae],
  [0x203c, 0x203c],
  [0x2049, 0x2049],
  [0x2122, 0x2122],
  [0x2139, 0x2139],
  [0x2194, 0x21aa],
  [0x231a, 0x23ff],
  [0x24c2, 0x24c2],
  [0x25aa, 0x25fe],
  [0x2600, 0x27bf],
  [0x2934, 0x2935],
  [0x2b05, 0x2b55],
  [0x3030, 0x3030],
  [0x303d, 0x303d],
  [0x3297, 0x3297],
  [0x3299, 0x3299],
  [0x1f000, 0x1faff],
];

const ZWJ = 0x200d;
const KEYCAP = 0x20e3;
const VARIATION_SELECTORS = new Set([0xfe0e, 0xfe0f]);
const KEYCAP_BASES = new Set(["#", "*", ..."0123456789"]);

function isRegionalIndicator(codePoint: number): boolean {
  return codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff;
}

function isSkinTone(codePoint: number): boolean {
  return codePoint >= 0x1f3fb && codePoint <= 0x1f3ff;
}

function isTag(codePoint: number): boolean {
  return codePoint >= 0xe0020 && codePoint <= 0xe007f;
}

function isClusterModifier(codePoint: number): boolean {
  return (
    VARIATION_SELECTORS.has(codePoint) ||
    codePoint === ZWJ ||
    codePoint === KEYCAP ||
    isSkinTone(codePoint) ||
    isTag(codePoint)
  );
}

function isEmojiBase(codePoint: number): boolean {
  // Skin tones and regional indicators are handled before this check.
  if (isSkinTone(codePoint)) return false;
  return EMOJI_RANGES.some(
    ([start, end]) => codePoint >= start && codePoint <= end,
  );
}

function isKeycapBase(char: string): boolean {
  return KEYCAP_BASES.has(char);
}

function codePointOfChar(char: string): number {
  return char.codePointAt(0) ?? 0;
}

interface EmojiParseResult {
  emojiOnly: boolean;
  count: number;
}

function parseEmoji(text: string | null | undefined): EmojiParseResult {
  if (!text) return { emojiOnly: false, count: 0 };
  const trimmed = text.trim();
  if (!trimmed) return { emojiOnly: false, count: 0 };

  // Array.from splits by code point, so surrogate pairs stay intact.
  const chars = Array.from(trimmed);
  let count = 0;
  let emojiOnly = true;
  let sawEmoji = false;
  let i = 0;

  while (i < chars.length) {
    const char = chars[i]!;
    const cp = codePointOfChar(char);

    if (/\s/u.test(char)) {
      i++;
      continue;
    }

    if (isKeycapBase(char)) {
      // A bare digit or #/* is text; it only joins an emoji cluster when the
      // enclosing keycap mark follows (with or without VS16).
      const next = chars[i + 1] ? codePointOfChar(chars[i + 1]!) : 0;
      const next2 = chars[i + 2] ? codePointOfChar(chars[i + 2]!) : 0;
      const keycap =
        next === KEYCAP ||
        (VARIATION_SELECTORS.has(next) && next2 === KEYCAP);
      if (!keycap) {
        emojiOnly = false;
        i++;
        continue;
      }
      count++;
      sawEmoji = true;
      i++;
      while (
        i < chars.length &&
        isClusterModifier(codePointOfChar(chars[i]!))
      ) {
        i++;
      }
      continue;
    }

    if (isRegionalIndicator(cp)) {
      // Two regional indicators make one flag; a third starts the next.
      count++;
      sawEmoji = true;
      i++;
      if (
        i < chars.length &&
        isRegionalIndicator(codePointOfChar(chars[i]!))
      ) {
        i++;
      }
      while (
        i < chars.length &&
        isClusterModifier(codePointOfChar(chars[i]!))
      ) {
        i++;
      }
      continue;
    }

    if (isEmojiBase(cp)) {
      count++;
      sawEmoji = true;
      i++;
      while (i < chars.length) {
        const nextCp = codePointOfChar(chars[i]!);
        if (nextCp === ZWJ) {
          i++;
          // A ZWJ joins the following base (or modifier) into this cluster.
          if (
            i < chars.length &&
            (isEmojiBase(codePointOfChar(chars[i]!)) ||
              isClusterModifier(codePointOfChar(chars[i]!)))
          ) {
            i++;
          }
          continue;
        }
        if (isClusterModifier(nextCp)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }

    // Any other character (letter, punctuation, standalone modifier) means
    // the message is not emoji-only.
    emojiOnly = false;
    i++;
  }

  return { emojiOnly: emojiOnly && sawEmoji && count > 0, count };
}

/** Count emoji clusters in any text (0 for empty or text-only). */
export function countEmoji(text: string | null | undefined): number {
  return parseEmoji(text).count;
}

/** Tier for a cluster count: 1 = single, 2–3 = few, 4+ = many. */
export function emojiSizeTier(count: number): EmojiSizeTier | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  if (count === 1) return "single";
  if (count <= 3) return "few";
  return "many";
}

/** Font metrics for a tier; null falls back to normal message text. */
export function emojiSize(tier: EmojiSizeTier | null): EmojiSize | null {
  return tier ? EMOJI_SIZE[tier] : null;
}

/** Classify one message text as emoji-only or ordinary text. */
export function classifyEmoji(
  text: string | null | undefined,
): EmojiClassification {
  const { emojiOnly, count } = parseEmoji(text);
  return {
    kind: emojiOnly ? "emoji-only" : "none",
    emojiOnly,
    count,
    tier: emojiOnly ? emojiSizeTier(count) : null,
  };
}

/** Backwards-compatible boolean used by the appearance choices. */
export function isEmojiOnlyText(text: string | null | undefined): boolean {
  return parseEmoji(text).emojiOnly;
}
