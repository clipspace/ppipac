import { describe, expect, it } from "vitest";

import {
  CUSTOM_EMOJI_PALETTE_TOMBSTONE,
  CUSTOM_EMOJI_SECTION_ID,
  EMPTY_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_QUICK_EMOJIS,
  customPickerEmojis,
  customQuickEmojis,
  hasCustomEmojiPalette,
  isCustomEmojiPaletteTombstone,
  normalizeCustomEmojiPalette,
  parseCustomEmojiPalette,
  parseEmojiListInput,
  serializeCustomEmojiPalette,
} from "./custom-emoji-palette";

describe("custom emoji palette", () => {
  it("exposes the mobile limits, section id and empty default", () => {
    expect(MAX_CUSTOM_QUICK_EMOJIS).toBe(6);
    expect(MAX_CUSTOM_EMOJI_PALETTE).toBe(120);
    expect(CUSTOM_EMOJI_SECTION_ID).toBe("custom");
    expect(EMPTY_CUSTOM_EMOJI_PALETTE).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(hasCustomEmojiPalette(EMPTY_CUSTOM_EMOJI_PALETTE)).toBe(false);
  });

  it("parses valid preference JSON and ignores junk", () => {
    const palette = parseCustomEmojiPalette(
      JSON.stringify({ enabled: true, quick: ["👍", "👍", ""], emojis: ["🔥", 3] }),
    );
    expect(palette.enabled).toBe(true);
    expect(palette.quick).toEqual(["👍"]);
    expect(palette.emojis).toEqual(["🔥"]);
    expect(parseCustomEmojiPalette("not json").enabled).toBe(false);
    expect(parseCustomEmojiPalette("").enabled).toBe(false);
    expect(parseCustomEmojiPalette("[]").enabled).toBe(false);
  });

  it("canonicalizes variation selectors and drops non-emoji text", () => {
    const normalized = normalizeCustomEmojiPalette({
      enabled: true,
      quick: ["❤", "❤️", "🔥"],
      emojis: ["💀", "❤️", "💀", "😀", "nope", "☕️"],
    });
    expect(normalized.quick).toEqual(["❤️", "🔥"]);
    expect(normalized.emojis).toEqual(["💀", "❤️", "😀", "☕"]);
    expect(
      normalizeCustomEmojiPalette({
        enabled: true,
        quick: ["1⃣", "🇨🇿"],
        emojis: ["👨‍👩‍👧‍👦", "not-an-emoji"],
      }),
    ).toEqual({
      enabled: true,
      quick: ["1️⃣", "🇨🇿"],
      emojis: ["👨‍👩‍👧‍👦"],
    });
    expect(
      normalizeCustomEmojiPalette({
        enabled: true,
        quick: ["unknown"],
        emojis: ["unknown"],
      }),
    ).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
  });

  it("caps quick reactions at 6 and palette emojis at 120", () => {
    const flags = Array.from({ length: 130 }, (_, index) =>
      String.fromCodePoint(
        0x1f1e6 + (Math.floor(index / 26) % 26),
        0x1f1e6 + (index % 26),
      ),
    );
    const normalized = normalizeCustomEmojiPalette({
      enabled: true,
      quick: flags,
      emojis: flags,
    });
    expect(normalized.quick).toHaveLength(6);
    expect(normalized.emojis).toHaveLength(120);
    expect(normalized.quick).toEqual(flags.slice(0, 6));
    expect(normalized.emojis).toEqual(flags.slice(0, 120));
  });

  it("serializes to compact JSON and clears empty palettes", () => {
    const wire = serializeCustomEmojiPalette({
      enabled: true,
      quick: ["👍"],
      emojis: ["🔥"],
    });
    expect(wire).toBe('{"enabled":true,"quick":["👍"],"emojis":["🔥"]}');
    expect(parseCustomEmojiPalette(wire)).toMatchObject({
      enabled: true,
      quick: ["👍"],
      emojis: ["🔥"],
    });
    expect(
      serializeCustomEmojiPalette({ enabled: true, quick: [], emojis: [] }),
    ).toBe("");
    expect(
      serializeCustomEmojiPalette({ enabled: false, quick: ["👍"], emojis: [] }),
    ).toContain('"enabled":false');
  });

  it("recognizes the shared explicit-delete tombstone", () => {
    expect(CUSTOM_EMOJI_PALETTE_TOMBSTONE).toBe('{"deleted":true}');
    expect(isCustomEmojiPaletteTombstone(CUSTOM_EMOJI_PALETTE_TOMBSTONE)).toBe(
      true,
    );
    expect(
      isCustomEmojiPaletteTombstone({ deleted: true, quick: ["🔥"] }),
    ).toBe(true);
    expect(isCustomEmojiPaletteTombstone("{}")).toBe(false);
    expect(isCustomEmojiPaletteTombstone('{"deleted":false}')).toBe(false);
    expect(isCustomEmojiPaletteTombstone("not json")).toBe(false);
    expect(isCustomEmojiPaletteTombstone("")).toBe(false);
    expect(isCustomEmojiPaletteTombstone(null)).toBe(false);
    expect(isCustomEmojiPaletteTombstone([true])).toBe(false);
    expect(parseCustomEmojiPalette(CUSTOM_EMOJI_PALETTE_TOMBSTONE)).toBe(
      EMPTY_CUSTOM_EMOJI_PALETTE,
    );
  });

  it("only exposes quick/picker emojis when enabled in mobile gallery order", () => {
    const palette = {
      enabled: false,
      quick: ["👍"],
      emojis: ["🔥", "❤"],
    };
    expect(customQuickEmojis(palette)).toEqual([]);
    expect(customPickerEmojis(palette)).toEqual([]);
    const enabled = { ...palette, enabled: true };
    expect(customQuickEmojis(enabled)).toEqual(["👍"]);
    expect(customPickerEmojis(enabled)).toEqual(["🔥", "❤️", "👍"]);
    const overlapping = {
      enabled: true,
      quick: ["❤", "👍"],
      emojis: ["❤️", "🔥"],
    };
    expect(customQuickEmojis(overlapping)).toEqual(["❤️", "👍"]);
    expect(customPickerEmojis(overlapping)).toEqual(["❤️", "🔥", "👍"]);
  });

  it("splits editor input by whitespace or commas and canonicalizes it", () => {
    expect(parseEmojiListInput("👍 🔥,❤")).toEqual(["👍", "🔥", "❤️"]);
    expect(parseEmojiListInput(" 👍,👍 , nope ")).toEqual(["👍"]);
  });
});
