import { describe, expect, it } from "vitest";

import { bareEmoji, emojiMeme, GEN_Z_MEME_EMOJI } from "./emoji-memes";

describe("Gen Z single-emoji memes", () => {
  it("maps the Gen Z starter set to captions", () => {
    for (const emoji of ["💀", "😭", "🔥", "💅", "🥀", "🤭", "🫡", "😩", "🫶", "🙄", "✨"]) {
      const meme = emojiMeme(emoji);
      expect(meme, emoji).not.toBeNull();
      expect(meme?.glyph, emoji).toBe(emoji);
      expect(meme?.caption.length, emoji).toBeGreaterThan(0);
    }
    expect(GEN_Z_MEME_EMOJI).toContain("💀");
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
});
