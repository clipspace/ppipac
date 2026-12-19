import { describe, expect, it } from "vitest";

import {
  DEFAULT_EMOJI_PALETTE,
  GEN_Z_EMOJI_PALETTE,
  emojiPalette,
  type EmojiPalette,
} from "./emoji-palette";

function expectValidPalette(palette: EmojiPalette) {
  expect(palette.quick.length).toBe(6);
  expect(palette.grid.length).toBeGreaterThanOrEqual(24);
  expect(new Set(palette.grid).size).toBe(palette.grid.length);
  for (const emoji of palette.quick) {
    expect(palette.grid).toContain(emoji);
  }
}

describe("emoji palette", () => {
  it("defaults to the classic quick reactions and a fuller grid", () => {
    expectValidPalette(DEFAULT_EMOJI_PALETTE);
    expect(DEFAULT_EMOJI_PALETTE.quick).toEqual([
      "👍",
      "❤️",
      "😂",
      "🎉",
      "👀",
      "🙏",
    ]);
  });

  it("offers the Gen Z set with the most Gen Z emoji first", () => {
    expectValidPalette(GEN_Z_EMOJI_PALETTE);
    expect(GEN_Z_EMOJI_PALETTE.quick).toEqual([
      "💀",
      "😭",
      "🔥",
      "💅",
      "🥀",
      "🤭",
    ]);
    for (const emoji of ["🫡", "😩", "🫶", "🙄", "✨", "🙏", "✌️", "🫠", "🪩"]) {
      expect(GEN_Z_EMOJI_PALETTE.grid).toContain(emoji);
    }
  });

  it("selects the palette from the boolean flag", () => {
    expect(emojiPalette(false)).toBe(DEFAULT_EMOJI_PALETTE);
    expect(emojiPalette(true)).toBe(GEN_Z_EMOJI_PALETTE);
    expect(emojiPalette(true)).not.toBe(emojiPalette(false));
  });
});
