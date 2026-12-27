import { describe, expect, it } from "vitest";

import {
  CUSTOM_EMOJI_PALETTE_TOMBSTONE,
  CUSTOM_EMOJI_SECTION_ID,
  EMPTY_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_QUICK_EMOJIS,
  customEmojiEntries,
  customEmojiSection,
  customQuickEmojis,
  hasCustomEmojiPalette,
  isCustomEmojiPaletteTombstone,
  normalizeCustomEmojiPalette,
  parseCustomEmojiPalette,
  serializeCustomEmojiPalette,
  type CustomEmojiPalette,
} from "./custom-emoji-palette";
import { EMOJI_CATALOG } from "./emoji-catalog";

const CHARS = EMOJI_CATALOG.map((entry) => entry.char);

describe("custom emoji palette model", () => {
  it("exposes the limits and an empty default", () => {
    expect(MAX_CUSTOM_QUICK_EMOJIS).toBe(6);
    expect(MAX_CUSTOM_EMOJI_PALETTE).toBe(120);
    expect(EMPTY_CUSTOM_EMOJI_PALETTE).toEqual({
      enabled: false,
      quick: [],
      emojis: [],
    });
    expect(hasCustomEmojiPalette(EMPTY_CUSTOM_EMOJI_PALETTE)).toBe(false);
  });

  it("normalizes leniently and drops unknown or malformed values", () => {
    expect(normalizeCustomEmojiPalette(null)).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(normalizeCustomEmojiPalette("nope")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(normalizeCustomEmojiPalette([1, 2])).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(normalizeCustomEmojiPalette({})).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(
      normalizeCustomEmojiPalette({
        enabled: "yes",
        quick: ["🔥", null, 4, "", "  ", "not-an-emoji"],
        emojis: "🔥",
      }),
    ).toEqual({ enabled: false, quick: ["🔥"], emojis: [] });
    expect(
      normalizeCustomEmojiPalette({
        enabled: true,
        quick: "🔥",
        emojis: ["💀", 7, "", "nope"],
      }),
    ).toEqual({ enabled: true, quick: [], emojis: ["💀"] });
  });

  it("canonicalizes variation selectors and dedupes preserving order", () => {
    const normalized = normalizeCustomEmojiPalette({
      enabled: true,
      quick: ["❤", "❤️", "🔥"],
      emojis: ["💀", "❤️", "💀", "😀"],
    });
    expect(normalized.quick).toEqual(["❤️", "🔥"]);
    expect(normalized.emojis).toEqual(["💀", "❤️", "😀"]);
    // The same emoji may appear in both lists independently.
    expect(normalized.emojis).toContain("❤️");
    expect(normalized.quick).toContain("❤️");
  });

  it("caps quick reactions at 6 and palette emojis at 120", () => {
    const normalized = normalizeCustomEmojiPalette({
      enabled: true,
      quick: CHARS,
      emojis: CHARS,
    });
    expect(normalized.quick).toHaveLength(6);
    expect(normalized.emojis).toHaveLength(120);
    expect(normalized.quick).toEqual(CHARS.slice(0, 6));
    expect(normalized.emojis).toEqual(CHARS.slice(0, 120));
  });

  it("returns the empty palette when both lists end up empty", () => {
    expect(
      normalizeCustomEmojiPalette({ enabled: true, quick: [], emojis: [] }),
    ).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(
      normalizeCustomEmojiPalette({
        enabled: true,
        quick: ["unknown"],
        emojis: ["unknown"],
      }),
    ).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
  });
});

describe("parse and serialize", () => {
  const palette: CustomEmojiPalette = {
    enabled: true,
    quick: ["🔥", "💀"],
    emojis: ["😀", "❤️"],
  };

  it("parses wire strings, objects and blank/invalid input", () => {
    expect(parseCustomEmojiPalette("")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(parseCustomEmojiPalette("   ")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(parseCustomEmojiPalette("{not json")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(parseCustomEmojiPalette("null")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(parseCustomEmojiPalette("[]")).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(parseCustomEmojiPalette(null)).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    const wire = JSON.stringify(palette);
    expect(parseCustomEmojiPalette(wire)).toEqual(palette);
    expect(parseCustomEmojiPalette(palette)).toEqual(palette);
    expect(
      parseCustomEmojiPalette({ ...palette, quick: ["❤"] }).quick,
    ).toEqual(["❤️"]);
  });

  it("serializes compact JSON and uses empty string for an empty palette", () => {
    expect(serializeCustomEmojiPalette(EMPTY_CUSTOM_EMOJI_PALETTE)).toBe("");
    expect(
      serializeCustomEmojiPalette({
        enabled: true,
        quick: [],
        emojis: [],
      }),
    ).toBe("");
    const wire = serializeCustomEmojiPalette(palette);
    expect(wire).toBe(
      '{"enabled":true,"quick":["🔥","💀"],"emojis":["😀","❤️"]}',
    );
    expect(parseCustomEmojiPalette(wire)).toEqual(palette);
  });

  it("keeps a saved-but-disabled palette in the wire format", () => {
    const off: CustomEmojiPalette = { ...palette, enabled: false };
    const wire = serializeCustomEmojiPalette(off);
    expect(wire).toContain('"enabled":false');
    expect(parseCustomEmojiPalette(wire)).toEqual(off);
  });

  it("recognizes the explicit delete tombstone tolerance-style", () => {
    expect(CUSTOM_EMOJI_PALETTE_TOMBSTONE).toBe('{"deleted":true}');
    expect(isCustomEmojiPaletteTombstone(CUSTOM_EMOJI_PALETTE_TOMBSTONE)).toBe(
      true,
    );
    expect(
      isCustomEmojiPaletteTombstone({ deleted: true, quick: ["🔥"] }),
    ).toBe(true);
    expect(
      parseCustomEmojiPalette(CUSTOM_EMOJI_PALETTE_TOMBSTONE),
    ).toBe(EMPTY_CUSTOM_EMOJI_PALETTE);
    expect(isCustomEmojiPaletteTombstone("{}")).toBe(false);
    expect(isCustomEmojiPaletteTombstone({ deleted: false })).toBe(false);
    expect(isCustomEmojiPaletteTombstone("not-json")).toBe(false);
    expect(isCustomEmojiPaletteTombstone("")).toBe(false);
    expect(isCustomEmojiPaletteTombstone(null)).toBe(false);
    expect(isCustomEmojiPaletteTombstone([true])).toBe(false);
  });
});

describe("custom palette helpers", () => {
  it("lists palette emojis first, then quick reactions not already listed", () => {
    const palette: CustomEmojiPalette = {
      enabled: true,
      quick: ["🔥", "❤️", "💀"],
      emojis: ["😀", "❤️", "🎉"],
    };
    const entries = customEmojiEntries(palette);
    expect(entries.map((entry) => entry.char)).toEqual([
      "😀",
      "❤️",
      "🎉",
      "🔥",
      "💀",
    ]);
    expect(customQuickEmojis(palette)).toEqual(["🔥", "❤️", "💀"]);
  });

  it("builds a custom picker section only when enabled and non-empty", () => {
    const palette: CustomEmojiPalette = {
      enabled: true,
      quick: ["🔥"],
      emojis: ["😀"],
    };
    const section = customEmojiSection(palette, "Custom");
    expect(section).not.toBeNull();
    expect(section?.id).toBe(CUSTOM_EMOJI_SECTION_ID);
    expect(section?.id).toBe("custom");
    expect(section?.label).toBe("Custom");
    expect(section?.entries.map((entry) => entry.char)).toEqual(["😀", "🔥"]);
    expect(
      customEmojiSection({ ...palette, enabled: false }, "Custom"),
    ).toBeNull();
    expect(
      customEmojiSection(EMPTY_CUSTOM_EMOJI_PALETTE, "Custom"),
    ).toBeNull();
  });
});
