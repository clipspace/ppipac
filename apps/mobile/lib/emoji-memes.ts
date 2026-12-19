/**
 * Bundled Gen Z single-emoji meme captions.
 *
 * There are no bitmap assets to download or bundle yet, so each entry is a
 * large animated glyph with a short caption — the same look as a sticker,
 * without adding megabytes to the APK. Add a `source` later if real images
 * are introduced; the lookup stays keyed by the bare emoji.
 */

import { bareEmoji } from "./emoji-catalog";

export interface EmojiMeme {
  /** The emoji the treatment was requested for. */
  glyph: string;
  /** Short Gen Z caption under the glyph. */
  caption: string;
}

const CAPTIONS: Readonly<Record<string, string>> = Object.freeze({
  "💀": "I'm dead",
  "😭": "crying rn",
  "🔥": "this is fire",
  "💅": "slay",
  "🥀": "wilted",
  "🤭": "oops",
  "🫡": "yes sir",
  "😩": "I can't",
  "🫶": "love u",
  "🙄": "whatever",
  "✨": "main character",
  "🙏": "praying",
  "😮‍💨": "big sigh",
  "💔": "heartbroken",
  "🥺": "pleading",
  "😤": "huffing",
  "🤨": "sus",
  "🤡": "clown",
  "😎": "cool",
  "🥶": "freezing",
  "🤞": "fingers crossed",
  "🙌": "let's go",
  "👀": "watching",
  "💯": "facts",
  "🗿": "stone face",
  "🫠": "melting",
  "😈": "mischief",
  "🫣": "peeking",
  "🤪": "zany",
  "👻": "boo",
  "❤️‍🔥": "burning love",
  "🤌": "chef's kiss",
  "🫧": "bubbles",
  "🚩": "red flag",
  "💩": "poop",
  "😂": "lmao",
  "✌️": "peace out",
  "🫥": "disappearing",
  "🥹": "holding back tears",
  "🫢": "gasp",
  "🫰": "finger heart",
  "🫵": "you",
  "🎀": "coquette",
  "🍿": "popcorn",
  "🩷": "pink heart",
  "🪩": "disco",
  "🫀": "real heart",
  "🧸": "soft",
  "🍒": "cherry",
  "🍋‍🟩": "lime",
  "🪐": "saturn",
  "🌷": "tulip",
  "🕊️": "peace",
  "🧍": "standing here",
  "🧎": "on my knees",
  "💃": "dance",
  "🕺": "dance",
  "🎧": "locked in",
  "📿": "praying",
  "🛐": "worship",
  "🧋": "boba",
  "🧊": "iced",
  "🍓": "strawberry",
  "🍣": "sushi",
  "🥲": "smiling through it",
  "😵‍💫": "dizzy",
  "🤯": "mind blown",
  "🤙": "hang loose",
  "🦋": "butterflies",
});

/** Re-exported for callers that normalized glyphs here before. */
export { bareEmoji };

/** Captions keyed without variation selectors, for a tolerant lookup. */
const NORMALIZED_CAPTIONS: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(
    Object.entries(CAPTIONS).map(([emoji, caption]) => [bareEmoji(emoji), caption]),
  ),
);

/** Look up the bundled sticker caption for one emoji, or null. */
export function emojiMeme(emoji: string | null | undefined): EmojiMeme | null {
  if (!emoji) return null;
  const trimmed = emoji.trim();
  const caption = CAPTIONS[trimmed] ?? NORMALIZED_CAPTIONS[bareEmoji(trimmed)];
  if (!caption) return null;
  return { glyph: trimmed, caption };
}

/** Every bundled meme glyph, in palette order for tests/settings hints. */
export const GEN_Z_MEME_EMOJI: readonly string[] = Object.freeze(
  Object.keys(CAPTIONS),
);
