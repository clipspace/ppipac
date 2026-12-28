import { describe, expect, it } from "vitest";

import { emojiGlyphBox, isRedHeartEmoji } from "./emoji-glyph";

describe("emoji glyph box", () => {
  it("is large enough for a colour emoji and stays centred", () => {
    for (const size of [20, 26, 96]) {
      const box = emojiGlyphBox(size);
      expect(box.fontSize).toBe(size);
      expect(box.width).toBeGreaterThanOrEqual(size * 1.3);
      expect(box.height).toBeGreaterThanOrEqual(size * 1.3);
      expect(box.lineHeight).toBe(box.height);
      expect(box.left + box.width / 2).toBeCloseTo(size / 2);
      expect(box.top + box.height / 2).toBeCloseTo(size / 2);
    }
  });

  it("collapses invalid sizes", () => {
    expect(emojiGlyphBox(Number.NaN).width).toBe(0);
    expect(emojiGlyphBox(-3).left).toBe(0);
  });
});

describe("red heart detection", () => {
  it("accepts only the plain heart", () => {
    expect(isRedHeartEmoji("❤️")).toBe(true);
    expect(isRedHeartEmoji("\u2764")).toBe(true);
    expect(isRedHeartEmoji("❤️‍🔥")).toBe(false);
    expect(isRedHeartEmoji("💙")).toBe(false);
    expect(isRedHeartEmoji(null)).toBe(false);
  });
});
