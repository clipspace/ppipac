import { describe, expect, it } from "vitest";

import { EMOJI_CATALOG } from "./emoji-catalog";
import {
  DEFAULT_EMOJI_PALETTE,
  GEN_Z_EMOJI_PALETTE,
  emojiPalette,
  type EmojiPalette,
} from "./emoji-palette";
import { GEN_Z_QUICK_EMOJI } from "./gen-z-emoji";

function expectValidPalette(palette: EmojiPalette) {
  expect(palette.quick.length).toBe(6);
  expect(new Set(palette.quick).size).toBe(palette.quick.length);
  for (const emoji of palette.quick) {
    expect(emoji.trim()).toBe(emoji);
    expect(emoji).not.toBe("");
    expect(EMOJI_CATALOG.some((entry) => entry.char === emoji), emoji).toBe(true);
  }
}

describe("emoji palette", () => {
  it("defaults to the classic quick reactions", () => {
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

  it("offers the Gen Z quick row from the shared curated list", () => {
    expectValidPalette(GEN_Z_EMOJI_PALETTE);
    expect(GEN_Z_EMOJI_PALETTE.quick).toBe(GEN_Z_QUICK_EMOJI);
    expect(GEN_Z_EMOJI_PALETTE.quick).toEqual([
      "💀",
      "😭",
      "🔥",
      "💅",
      "🥀",
      "🤭",
    ]);
  });

  it("selects the palette from the boolean flag", () => {
    expect(emojiPalette(false)).toBe(DEFAULT_EMOJI_PALETTE);
    expect(emojiPalette(true)).toBe(GEN_Z_EMOJI_PALETTE);
    expect(emojiPalette(true)).not.toBe(emojiPalette(false));
  });

  it("prefers enabled custom quick reactions over both built-in palettes", () => {
    const custom = { enabled: true, quick: ["🔥", "💀"], emojis: ["😀"] };
    expect(emojiPalette(false, custom).quick).toEqual(["🔥", "💀"]);
    expect(emojiPalette(true, custom).quick).toEqual(["🔥", "💀"]);
    expect(emojiPalette(false, { ...custom, enabled: false })).toBe(
      DEFAULT_EMOJI_PALETTE,
    );
    expect(emojiPalette(true, { ...custom, enabled: false })).toBe(
      GEN_Z_EMOJI_PALETTE,
    );
    expect(emojiPalette(true, { ...custom, quick: [] })).toBe(
      GEN_Z_EMOJI_PALETTE,
    );
    expect(emojiPalette(false, null)).toBe(DEFAULT_EMOJI_PALETTE);
  });
});
