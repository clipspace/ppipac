import { describe, expect, it } from "vitest";

import {
  classifyEmoji,
  countEmoji,
  EMOJI_SIZE,
  emojiSize,
  emojiSizeTier,
  isEmojiOnlyText,
} from "./emoji-size";

describe("emoji classification", () => {
  it("classifies single emoji, including skin tones, ZWJ and keycaps", () => {
    for (const text of [
      "💀",
      "👍🏽",
      "👨‍👩‍👧",
      "❤️‍🔥",
      "🏳️‍🌈",
      "1️⃣",
      "1⃣",
      "#️⃣",
      "🏴󠁧󠁢󠁥󠁮󠁧󠁿",
      " 😀 ",
    ]) {
      const result = classifyEmoji(text);
      expect(result.kind, text).toBe("emoji-only");
      expect(result.emojiOnly, text).toBe(true);
      expect(result.count, text).toBe(1);
      expect(result.tier, text).toBe("single");
    }
  });

  it("treats paired regional indicators as one flag, not two letters", () => {
    expect(classifyEmoji("🇨🇿")).toMatchObject({
      emojiOnly: true,
      count: 1,
      tier: "single",
    });
    expect(classifyEmoji("🇨🇿🇺🇸")).toMatchObject({
      emojiOnly: true,
      count: 2,
      tier: "few",
    });
    expect(classifyEmoji("🇨🇿🇺🇸🇩🇪")).toMatchObject({
      emojiOnly: true,
      count: 3,
      tier: "few",
    });
  });

  it("counts skin-tone and ZWJ sequences as single emoji each", () => {
    expect(countEmoji("👍🏽👍🏻")).toBe(2);
    expect(classifyEmoji("👨‍👩‍👧‍👦")).toMatchObject({
      emojiOnly: true,
      count: 1,
      tier: "single",
    });
    expect(classifyEmoji("👍🏽🔥💅")).toMatchObject({
      emojiOnly: true,
      count: 3,
      tier: "few",
    });
  });

  it("groups 2–3 as few and 4+ as many, with whitespace ignored", () => {
    expect(classifyEmoji("😀😀")).toMatchObject({
      emojiOnly: true,
      count: 2,
      tier: "few",
    });
    expect(classifyEmoji("😀 😭 🔥")).toMatchObject({
      emojiOnly: true,
      count: 3,
      tier: "few",
    });
    expect(classifyEmoji("😀😭🔥💅")).toMatchObject({
      emojiOnly: true,
      count: 4,
      tier: "many",
    });
    expect(classifyEmoji("😀 😭 🔥 💅 🥀")).toMatchObject({
      emojiOnly: true,
      count: 5,
      tier: "many",
    });
  });

  it("rejects mixed text, bare digits, punctuation and empty input", () => {
    for (const text of [
      "",
      "   ",
      null,
      undefined,
      "ahoj",
      "😀 ahoj",
      "123",
      "!",
      "1",
      "😀!",
      "1️⃣2",
    ]) {
      const result = classifyEmoji(text);
      expect(result.kind, String(text)).toBe("none");
      expect(result.emojiOnly, String(text)).toBe(false);
      expect(result.tier, String(text)).toBeNull();
    }
  });

  it("still reports the emoji count inside mixed text", () => {
    expect(classifyEmoji("ahoj 😀😭")).toMatchObject({
      kind: "none",
      emojiOnly: false,
      count: 2,
      tier: null,
    });
    expect(countEmoji("no emoji")).toBe(0);
  });

  it("keeps the boolean helper in sync", () => {
    expect(isEmojiOnlyText("💀")).toBe(true);
    expect(isEmojiOnlyText("💀 text")).toBe(false);
  });
});

describe("emoji size tiers", () => {
  it("maps counts to the tier ladder", () => {
    expect(emojiSizeTier(0)).toBeNull();
    expect(emojiSizeTier(-1)).toBeNull();
    expect(emojiSizeTier(Number.NaN)).toBeNull();
    expect(emojiSizeTier(1)).toBe("single");
    expect(emojiSizeTier(2)).toBe("few");
    expect(emojiSizeTier(3)).toBe("few");
    expect(emojiSizeTier(4)).toBe("many");
    expect(emojiSizeTier(10)).toBe("many");
  });

  it("orders single > few > many > 16 pt body text", () => {
    expect(EMOJI_SIZE.single.fontSize).toBeGreaterThan(EMOJI_SIZE.few.fontSize);
    expect(EMOJI_SIZE.few.fontSize).toBeGreaterThan(EMOJI_SIZE.many.fontSize);
    expect(EMOJI_SIZE.many.fontSize).toBeGreaterThan(16);
    expect(EMOJI_SIZE.single.lineHeight).toBeGreaterThan(
      EMOJI_SIZE.single.fontSize,
    );
    expect(emojiSize("single")).toBe(EMOJI_SIZE.single);
    expect(emojiSize(null)).toBeNull();
  });
});
