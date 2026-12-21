/**
 * The quick-reaction palettes the message actions sheet reads.
 *
 * Two sets ship: the calm default six quick reactions and the Gen Z set Jachym
 * asked for — dead, crying, fire, nail polish, wilted rose, hand over mouth.
 * The full searchable gallery lives in `emoji-catalog.ts`, with Gen Z first;
 * deriving a second grid here only risked drifting from it, so only the quick
 * rows remain. Switching Gen Z mode in Settings switches them live.
 */

import type { CustomEmojiPalette } from "./custom-emoji-palette";
import { GEN_Z_QUICK_EMOJI } from "./gen-z-emoji";

export interface EmojiPalette {
  /** The short row of one-tap reactions on the message actions sheet. */
  quick: readonly string[];
}

export const DEFAULT_EMOJI_PALETTE: EmojiPalette = Object.freeze({
  quick: Object.freeze(["👍", "❤️", "😂", "🎉", "👀", "🙏"]),
});

export const GEN_Z_EMOJI_PALETTE: EmojiPalette = Object.freeze({
  quick: GEN_Z_QUICK_EMOJI,
});

/**
 * Pick the active palette. An enabled custom palette with quick reactions
 * wins; otherwise `genZ` selects the Gen Z set and `false` keeps the classic
 * one.
 */
export function emojiPalette(
  genZ: boolean,
  custom?: CustomEmojiPalette | null,
): EmojiPalette {
  if (custom?.enabled && custom.quick.length > 0) {
    return Object.freeze({ quick: custom.quick });
  }
  return genZ ? GEN_Z_EMOJI_PALETTE : DEFAULT_EMOJI_PALETTE;
}
