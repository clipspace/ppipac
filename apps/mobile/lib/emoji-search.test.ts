import { describe, expect, it } from "vitest";

import { EMOJI_CATALOG } from "./emoji-catalog";
import {
  chunkEmojiRows,
  emojiSections,
  foldEmojiText,
  groupedEmojiGridItems,
  hasEmojiQuery,
  searchEmoji,
  searchEmojiGridItems,
} from "./emoji-search";
import { GEN_Z_EMOJI_CHARS } from "./gen-z-emoji";

describe("emoji search", () => {
  it("folds case and Czech diacritics", () => {
    expect(foldEmojiText("  Oheň ")).toBe("ohen");
    expect(foldEmojiText("PLÁČ")).toBe("plac");
    expect(foldEmojiText("Ř")).toBe("r");
  });

  it("matches English names, keywords and Czech aliases", () => {
    const chars = (query: string) => searchEmoji(query).map((entry) => entry.char);
    expect(chars("fire")).toContain("🔥");
    expect(chars("oheň")).toContain("🔥");
    expect(chars("ohen")).toContain("🔥");
    expect(chars("srdce")).toContain("❤️");
    expect(chars("pláč")).toContain("😭");
    expect(chars("plac")).toContain("😭");
    expect(chars("lebka")).toContain("💀");
    expect(chars("palec")).toContain("👍");
    expect(chars("skull")).toContain("💀");
  });

  it("is case-insensitive and trims the query", () => {
    const lower = searchEmoji("heart").map((entry) => entry.char);
    const upper = searchEmoji("  HEART  ").map((entry) => entry.char);
    expect(upper).toEqual(lower);
    expect(upper.length).toBeGreaterThan(0);
    expect(upper).toContain("❤️");
  });

  it("matches raw emoji characters, including hearts without FE0F", () => {
    expect(searchEmoji("🔥").map((entry) => entry.char)).toContain("🔥");
    expect(searchEmoji("❤").map((entry) => entry.char)).toContain("❤️");
    expect(searchEmoji("✌️").map((entry) => entry.char)).toContain("✌️");
    expect(searchEmoji("🍋‍🟩").map((entry) => entry.char)).toContain("🍋‍🟩");
  });

  it("matches skin-tone variants and ZWJ sequences without VS16", () => {
    expect(searchEmoji("👍🏽").map((entry) => entry.char)).toContain("👍");
    expect(searchEmoji("❤‍🔥").map((entry) => entry.char)).toContain("❤️‍🔥");
    expect(searchEmoji("🏳‍🌈").map((entry) => entry.char)).toContain("🏳️‍🌈");
    expect(searchEmoji("👁‍🗨").map((entry) => entry.char)).toContain("👁️‍🗨️");
  });

  it("ANDs multiple words", () => {
    const chars = searchEmoji("crying face").map((entry) => entry.char);
    expect(chars).toContain("😭");
    expect(searchEmoji("fire pizza").length).toBe(0);
    expect(searchEmoji("ohen ohni").length).toBe(0);
    for (const entry of searchEmoji("crying face")) {
      const hay = [entry.name, ...entry.keywords].join(" ").toLowerCase();
      expect(hay.includes("crying") && hay.includes("face"), entry.char).toBe(true);
    }
  });

  it("matches group names and indicates active queries", () => {
    const flags = searchEmoji("flags");
    expect(flags.length).toBeGreaterThan(0);
    expect(flags.some((entry) => entry.group === "Flags")).toBe(true);
    expect(flags.every((entry) => entry.group === "Flags" || entry.char === "🎏")).toBe(
      true,
    );
    const animals = searchEmoji("animals");
    expect(animals.length).toBeGreaterThan(0);
    expect(animals.every((entry) => entry.group === "Animals & Nature")).toBe(true);
    expect(hasEmojiQuery("   ")).toBe(false);
    expect(hasEmojiQuery(" fire ")).toBe(true);
  });

  it("returns no matches for gibberish", () => {
    expect(searchEmoji("zzzzzznotanemoji")).toEqual([]);
  });

  it("returns the full catalog for a blank query", () => {
    expect(searchEmoji("")).toEqual(EMOJI_CATALOG);
    expect(searchEmoji("   ")).toEqual(EMOJI_CATALOG);
  });
});

describe("emoji grouping and grid rows", () => {
  it("puts Gen Z first and then every standard group with no duplicates", () => {
    const sections = emojiSections(searchEmoji(""));
    expect(sections[0]?.id).toBe("gen-z");
    expect(sections[0]?.label).toBe("Gen Z");
    expect(sections[0]?.entries.map((entry) => entry.char)).toEqual([
      ...GEN_Z_EMOJI_CHARS,
    ]);
    expect(sections.map((section) => section.label)).toEqual([
      "Gen Z",
      "Smileys & Emotion",
      "People & Body",
      "Hearts",
      "Animals & Nature",
      "Food & Drink",
      "Activities",
      "Travel & Places",
      "Objects",
      "Symbols",
      "Flags",
    ]);
    const total = sections.reduce((sum, section) => sum + section.entries.length, 0);
    expect(total).toBe(EMOJI_CATALOG.length);
    const chars = sections.flatMap((section) =>
      section.entries.map((entry) => entry.char),
    );
    expect(new Set(chars).size).toBe(chars.length);
    for (const section of sections) {
      expect(section.entries.length).toBeGreaterThan(0);
    }
  });

  it("chunks rows and builds grouped grid items with Gen Z header first", () => {
    const rows = chunkEmojiRows(EMOJI_CATALOG.slice(0, 10), 4, "t");
    expect(rows.map((row) => row.entries.length)).toEqual([4, 4, 2]);
    expect(rows.flatMap((row) => row.entries)).toEqual(EMOJI_CATALOG.slice(0, 10));
    const items = groupedEmojiGridItems(emojiSections(searchEmoji("")), 6);
    expect(items[0]?.kind).toBe("header");
    expect(items[0]?.id).toBe("header:gen-z");
    expect(items[0]?.kind === "header" && items[0].label).toBe("Gen Z");
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    const emojiCount = items.reduce(
      (sum, item) => sum + (item.kind === "row" ? item.entries.length : 0),
      0,
    );
    expect(emojiCount).toBe(EMOJI_CATALOG.length);
  });

  it("builds flat search rows without headers", () => {
    const results = searchEmoji("heart");
    const rows = searchEmojiGridItems(results, 5);
    expect(rows.every((row) => row.entries.length <= 5)).toBe(true);
    expect(rows.flatMap((row) => row.entries)).toEqual(results);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });
});
