import { describe, expect, it } from "vitest";

import {
  customPickerEmojis,
  customQuickEmojis,
  parseCustomEmojiPalette,
  parseEmojiListInput,
  serializeCustomEmojiPalette,
} from "./custom-emoji-palette";

describe("custom emoji palette", () => {
  it("parses valid preference JSON and ignores junk", () => {
    const palette = parseCustomEmojiPalette(
      JSON.stringify({ enabled: true, quick: ["👍", "👍", ""], emojis: ["🔥", 3] }),
    );
    expect(palette.enabled).toBe(true);
    expect(palette.quick).toEqual(["👍"]);
    expect(palette.emojis).toEqual(["🔥"]);
    expect(parseCustomEmojiPalette("not json").enabled).toBe(false);
  });

  it("serializes to compact JSON and clears empty palettes", () => {
    const wire = serializeCustomEmojiPalette({
      enabled: true,
      quick: ["👍"],
      emojis: ["🔥"],
    });
    expect(parseCustomEmojiPalette(wire)).toMatchObject({
      enabled: true,
      quick: ["👍"],
      emojis: ["🔥"],
    });
    expect(
      serializeCustomEmojiPalette({ enabled: true, quick: [], emojis: [] }),
    ).toBe("");
  });

  it("only exposes quick/picker emojis when enabled", () => {
    const palette = { enabled: false, quick: ["👍"], emojis: ["🔥"] };
    expect(customQuickEmojis(palette)).toEqual([]);
    expect(customPickerEmojis(palette)).toEqual([]);
    const enabled = { ...palette, enabled: true };
    expect(customQuickEmojis(enabled)).toEqual(["👍"]);
    expect(customPickerEmojis(enabled)).toEqual(["👍", "🔥"]);
  });

  it("splits editor input by whitespace or commas", () => {
    expect(parseEmojiListInput("👍 🔥,❤️")).toEqual(["👍", "🔥", "❤️"]);
  });
});
