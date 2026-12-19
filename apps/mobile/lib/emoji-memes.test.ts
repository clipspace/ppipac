import { describe, expect, it } from "vitest";

import { bareEmoji, emojiMeme, GEN_Z_MEME_EMOJI } from "./emoji-memes";
import { GEN_Z_EMOJI_CHARS } from "./gen-z-emoji";

describe("Gen Z single-emoji memes", () => {
  it("maps the Gen Z starter set to captions", () => {
    for (const emoji of ["💀", "😭", "🔥", "💅", "🥀", "🤭", "🫡", "😩", "🫶", "🙄", "✨"]) {
      const meme = emojiMeme(emoji);
      expect(meme, emoji).not.toBeNull();
      expect(meme?.glyph, emoji).toBe(emoji);
      expect(meme?.caption.length, emoji).toBeGreaterThan(0);
    }
    expect(GEN_Z_MEME_EMOJI).toContain("💀");
    // Palette, Gen Z section and memes stay in sync in the same order.
    expect(GEN_Z_MEME_EMOJI).toEqual([...GEN_Z_EMOJI_CHARS]);
    // No collisions in the raw glyph or the normalized meme lookup key.
    expect(new Set(GEN_Z_MEME_EMOJI).size).toBe(GEN_Z_MEME_EMOJI.length);
    expect(new Set(GEN_Z_MEME_EMOJI.map(bareEmoji)).size).toBe(
      GEN_Z_MEME_EMOJI.length,
    );
    const captions = new Set(
      GEN_Z_MEME_EMOJI.map((emoji) => emojiMeme(emoji)?.caption ?? ""),
    );
    expect(captions.has("")).toBe(false);
  });

  it("returns null for unknown, text or empty input", () => {
    expect(emojiMeme(null)).toBeNull();
    expect(emojiMeme("")).toBeNull();
    expect(emojiMeme("ahoj")).toBeNull();
    expect(emojiMeme("🦄")).toBeNull();
  });

  it("ignores surrounding whitespace and a missing variation selector", () => {
    expect(emojiMeme(" 💀 ")).toEqual({ glyph: "💀", caption: "I'm dead" });
    expect(bareEmoji("❤️")).toBe("❤");
    expect(emojiMeme("❤‍🔥")).toEqual({
      glyph: "❤‍🔥",
      caption: "burning love",
    });
  });

  it("normalizes skin tones and FE0E text selectors for lookup", () => {
    expect(bareEmoji("💅🏽")).toBe("💅");
    expect(bareEmoji("❤︎")).toBe("❤");
    expect(emojiMeme("💅🏽")).toEqual({ glyph: "💅🏽", caption: "slay" });
    expect(emojiMeme("😭🏽")).toEqual({
      glyph: "😭🏽",
      caption: "crying rn",
    });
    expect(emojiMeme("💀︎")).toEqual({ glyph: "💀︎", caption: "I'm dead" });
    expect(emojiMeme("❤️‍🔥🏽")).toEqual({
      glyph: "❤️‍🔥🏽",
      caption: "burning love",
    });
    expect(emojiMeme("👍🏽")).toBeNull();
  });
});
