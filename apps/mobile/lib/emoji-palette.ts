/**
 * The emoji palette the reaction UI reads.
 *
 * Two sets ship: the calm default one (the six quick reactions the sheet has
 * always offered plus a fuller grid for the picker) and the Gen Z set Jachym
 * asked for — dead, crying, fire, nail polish, wilted rose, hand over mouth.
 *
 * The Gen Z grid is the curated list in `gen-z-emoji.ts`, so the Gen Z palette,
 * the Gen Z section at the top of the gallery and the single-emoji memes stay
 * in sync. Pure data and one selector, no React Native: the reaction picker,
 * the settings preview and the tests all read the same lists, and switching
 * Gen Z mode in Settings switches them live.
 */

import { GEN_Z_EMOJI_CHARS, GEN_Z_QUICK_EMOJI } from "./gen-z-emoji";

export interface EmojiPalette {
  /** The short row of one-tap reactions on the message actions sheet. */
  quick: readonly string[];
  /** The full gallery in the reaction picker; starts with `quick`. */
  grid: readonly string[];
}

export const DEFAULT_EMOJI_PALETTE: EmojiPalette = Object.freeze({
  quick: Object.freeze(["👍", "❤️", "😂", "🎉", "👀", "🙏"]),
  grid: Object.freeze([
    "👍", "❤️", "😂", "🎉", "👀", "🙏",
    "😊", "😍", "🥰", "😘", "🤗", "🤔",
    "😅", "😢", "😡", "😱", "🙌", "👏",
    "🔥", "💯", "✅", "❌", "⚡", "✨",
    "🌹", "☕", "🍕", "🎂", "🎁", "💪",
    "🤝", "👋", "🤣", "😎", "😴", "🥳",
  ]),
});

export const GEN_Z_EMOJI_PALETTE: EmojiPalette = Object.freeze({
  quick: GEN_Z_QUICK_EMOJI,
  grid: GEN_Z_EMOJI_CHARS,
});

/** Pick the active palette. `false` (the default) keeps the classic set. */
export function emojiPalette(genZ: boolean): EmojiPalette {
  return genZ ? GEN_Z_EMOJI_PALETTE : DEFAULT_EMOJI_PALETTE;
}
