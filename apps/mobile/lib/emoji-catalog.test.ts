import { describe, expect, it } from "vitest";
// @ts-expect-error untyped Unicode data package hoisted by the workspace root
import emojiPresentationModule from "regenerate-unicode-properties/Binary_Property/Emoji_Presentation.js";

import { EMOJI_CATALOG, bareEmoji, emojiEntry } from "./emoji-catalog";
import { GEN_Z_EMOJI, GEN_Z_EMOJI_CHARS } from "./gen-z-emoji";
import { emojiMeme } from "./emoji-memes";

interface CodePointSet {
  contains(codePoint: number): boolean;
}
const presentationModule = emojiPresentationModule as unknown as {
  characters?: CodePointSet;
  default?: { characters?: CodePointSet };
};
const EMOJI_PRESENTATION =
  presentationModule.characters ?? presentationModule.default?.characters;
type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};
const SegmenterCtor = (
  Intl as unknown as {
    Segmenter?: new (
      locale?: string,
      options?: { granularity: "grapheme" },
    ) => GraphemeSegmenter;
  }
).Segmenter;

const EXPECTED_GROUPS = [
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
];

describe("emoji catalog", () => {
  it("is a large full catalog with every group in display order", () => {
    expect(EMOJI_CATALOG.length).toBeGreaterThanOrEqual(600);
    expect(EMOJI_CATALOG.length).toBeLessThanOrEqual(1000);
    const present = new Set(EMOJI_CATALOG.map((entry) => entry.group));
    for (const group of EXPECTED_GROUPS) expect(present.has(group as never), group).toBe(true);
    // Gen Z leads the catalog so flat search results keep it at the top too.
    expect(EMOJI_CATALOG[0]?.group).toBe("Gen Z");
    const firstNonGenZ = EMOJI_CATALOG.findIndex((entry) => entry.group !== "Gen Z");
    expect(firstNonGenZ).toBe(GEN_Z_EMOJI.length);
    // Every group has more than a token handful.
    for (const group of EXPECTED_GROUPS) {
      expect(
        EMOJI_CATALOG.filter((entry) => entry.group === group).length,
        group,
      ).toBeGreaterThanOrEqual(20);
    }
  });

  it("has unique non-empty chars, names, keywords and valid groups", () => {
    const seen = new Set<string>();
    const seenBare = new Set<string>();
    const validGroups = new Set<string>(EXPECTED_GROUPS);
    for (const entry of EMOJI_CATALOG) {
      expect(entry.char.trim(), entry.char).toBe(entry.char);
      expect(entry.char.length, "empty char").toBeGreaterThan(0);
      expect(seen.has(entry.char), `duplicate ${entry.char}`).toBe(false);
      seen.add(entry.char);
      expect(seenBare.has(bareEmoji(entry.char)), `duplicate bare ${entry.char}`).toBe(false);
      seenBare.add(bareEmoji(entry.char));
      expect(entry.name.trim(), entry.name).toBe(entry.name);
      expect(entry.name.length, entry.char).toBeGreaterThan(0);
      expect(entry.keywords.length, `${entry.char} keywords`).toBeGreaterThan(0);
      const keywords = new Set<string>();
      for (const keyword of entry.keywords) {
        expect(keyword.trim(), `${entry.char} keyword`).toBe(keyword);
        expect(keyword.length, `${entry.char} keyword`).toBeGreaterThan(0);
        expect(keywords.has(keyword), `duplicate keyword ${keyword}`).toBe(false);
        keywords.add(keyword);
      }
      expect(validGroups.has(entry.group), entry.group).toBe(true);
    }
  });

  it("ships Czech aliases for common emoji", () => {
    const has = (char: string, alias: string) =>
      emojiEntry(char)?.keywords.includes(alias) ?? false;
    expect(has("❤️", "srdce")).toBe(true);
    expect(has("🔥", "oheň")).toBe(true);
    expect(has("😂", "smích")).toBe(true);
    expect(has("😭", "pláč")).toBe(true);
    expect(has("👍", "palec")).toBe(true);
    expect(has("💀", "lebka")).toBe(true);
  });

  it("keeps the Gen Z list at the front, including ✌️ and the newer set", () => {
    expect(GEN_Z_EMOJI.length).toBeGreaterThanOrEqual(50);
    expect(GEN_Z_EMOJI_CHARS).toContain("✌️");
    for (const emoji of ["🫠", "🫥", "🥹", "🪩", "🩷", "🫰", "🍋‍🟩", "🪐", "🕊️", "🎀"]) {
      expect(GEN_Z_EMOJI_CHARS, emoji).toContain(emoji);
    }
    expect(new Set(GEN_Z_EMOJI_CHARS).size).toBe(GEN_Z_EMOJI_CHARS.length);
    const genZEntries = EMOJI_CATALOG.filter((entry) => entry.group === "Gen Z");
    expect(genZEntries.map((entry) => entry.char)).toEqual([...GEN_Z_EMOJI_CHARS]);
    for (const char of GEN_Z_EMOJI_CHARS) {
      expect(emojiEntry(char)?.group, char).toBe("Gen Z");
      expect(emojiMeme(char), `${char} meme`).not.toBeNull();
    }
  });

  it("finds entries by exact char or without a variation selector", () => {
    expect(emojiEntry("🎧")?.name).toBe("headphone");
    expect(emojiEntry("❤")?.name).toBe("red heart");
    expect(emojiEntry("not-an-emoji")).toBeNull();
  });

  it("keeps every entry one grapheme and RGI-qualified (FE0F after Emoji_Presentation=No bases)", () => {
    expect(EMOJI_PRESENTATION).toBeDefined();
    expect(SegmenterCtor).toBeDefined();
    const segmenter = new SegmenterCtor!("en", { granularity: "grapheme" });
    const problems: string[] = [];
    for (const entry of EMOJI_CATALOG) {
      const graphemes = Array.from(
        segmenter.segment(entry.char),
        (part) => part.segment,
      );
      if (graphemes.length !== 1 || graphemes[0] !== entry.char) {
        problems.push(`${entry.char}: split into ${graphemes.length} graphemes`);
      }
      const codes = Array.from(entry.char, (ch) => ch.codePointAt(0) ?? 0);
      for (let index = 0; index < codes.length; index++) {
        const code = codes[index]!;
        const next = codes[index + 1];
        if (
          code === 0xfe0f ||
          code === 0xfe0e ||
          code === 0x200d ||
          code === 0x20e3 ||
          (code >= 0x1f3fb && code <= 0x1f3ff) ||
          (code >= 0x1f1e6 && code <= 0x1f1ff) ||
          (code >= 0xe0020 && code <= 0xe007f)
        ) {
          continue;
        }
        if (EMOJI_PRESENTATION!.contains(code)) continue;
        if (next !== 0xfe0f) {
          problems.push(`${entry.char}: U+${code.toString(16)} needs FE0F`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("restores FE0F on entries that were minimally qualified", () => {
    for (const char of ["🕳️", "👁️‍🗨️", "🏳️‍🌈", "🏳️‍⚧️"]) {
      expect(emojiEntry(char)?.char).toBe(char);
    }
    expect(emojiEntry("🕳")?.char).toBe("🕳️");
    expect(emojiEntry("🏳‍🌈")?.char).toBe("🏳️‍🌈");
  });
});
