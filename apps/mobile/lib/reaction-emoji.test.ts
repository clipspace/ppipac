import { describe, expect, it } from "vitest";

import { SOURCE_META, toggleReaction } from "./beta";
import {
  DEFAULT_EMOJI_PALETTE,
  GEN_Z_EMOJI_PALETTE,
} from "./emoji-palette";
import { EMOJI_CATALOG } from "./emoji-catalog";
import { GEN_Z_EMOJI_CHARS } from "./gen-z-emoji";
import {
  MESSENGER_REACTION_EMOJIS,
  canReactToMessage,
  isRestrictedReactionSource,
  ownReactionEmoji,
  quickReactionsFor,
  reactionCatalogEntries,
  reactionChoice,
  reactionEmojiGroups,
  reactionEmojisFor,
  sameReactionEmoji,
  searchReactionEmoji,
} from "./reaction-emoji";

function reaction(emoji: string, sender_id: string, timestamp: string) {
  return { emoji, sender_id, timestamp };
}

describe("reaction emoji gallery data", () => {
  it("uses the default quick palette when Gen Z mode is off", () => {
    expect(quickReactionsFor("whatsapp")).toBe(DEFAULT_EMOJI_PALETTE.quick);
    expect(quickReactionsFor("instagram", false)).toBe(DEFAULT_EMOJI_PALETTE.quick);
  });

  it("uses the Gen Z quick palette when Gen Z mode is on", () => {
    expect(quickReactionsFor("whatsapp", true)).toBe(GEN_Z_EMOJI_PALETTE.quick);
    expect(quickReactionsFor("instagram", true)).toBe(GEN_Z_EMOJI_PALETTE.quick);
    expect(GEN_Z_EMOJI_CHARS).toContain("✌️");
  });

  it("prefers enabled custom quick reactions on non-restricted sources", () => {
    const custom = { enabled: true, quick: ["🔥", "💀"], emojis: ["😀"] };
    expect(quickReactionsFor("whatsapp", false, custom)).toEqual(["🔥", "💀"]);
    expect(quickReactionsFor("instagram", true, custom)).toEqual(["🔥", "💀"]);
    expect(quickReactionsFor(null, false, custom)).toEqual(["🔥", "💀"]);
    expect(quickReactionsFor("whatsapp", true, { ...custom, enabled: false })).toBe(
      GEN_Z_EMOJI_PALETTE.quick,
    );
    expect(quickReactionsFor("whatsapp", false, { ...custom, quick: [] })).toBe(
      DEFAULT_EMOJI_PALETTE.quick,
    );
    const facebookQuick = quickReactionsFor("facebook", false, custom);
    expect(facebookQuick).toHaveLength(6);
    expect(facebookQuick).not.toContain("🔥");
  });

  it("prepends the custom section with its label and ordered entries", () => {
    const palette = {
      enabled: true,
      quick: ["🔥", "💀"],
      emojis: ["😀", "❤"],
    };
    const groups = reactionEmojiGroups("whatsapp", false, {
      palette,
      label: "Custom",
    });
    expect(groups[0]?.id).toBe("custom");
    expect(groups[0]?.label).toBe("Custom");
    expect(groups[0]?.emoji).toEqual(["😀", "❤️", "🔥", "💀"]);
    expect(groups[0]?.entries.map((entry) => entry.char)).toEqual([
      "😀",
      "❤️",
      "🔥",
      "💀",
    ]);
    expect(groups[1]?.id).toBe("gen-z");
    expect(groups.length).toBeGreaterThan(6);

    const disabled = reactionEmojiGroups("whatsapp", false, {
      palette: { ...palette, enabled: false },
      label: "Custom",
    });
    expect(disabled[0]?.id).toBe("gen-z");

    const facebook = reactionEmojiGroups("facebook", false, {
      palette,
      label: "Custom",
    });
    expect(facebook).toHaveLength(1);
    expect(facebook[0]?.id).toBe("facebook");

    expect(
      reactionEmojisFor("whatsapp", false, { palette, label: "Custom" })[0],
    ).toBe("😀");
    expect(searchReactionEmoji("whatsapp", "fire").map((entry) => entry.char)).toContain(
      "🔥",
    );
    expect(searchReactionEmoji("facebook", "fire")).toEqual([]);
  });

  it("always puts the full Gen Z section first, then the rest of the catalog", () => {
    for (const genZ of [false, true]) {
      const groups = reactionEmojiGroups("whatsapp", genZ);
      expect(groups[0]?.id).toBe("gen-z");
      expect(groups[0]?.label).toBe("Gen Z");
      expect(groups[0]?.emoji).toEqual([...GEN_Z_EMOJI_CHARS]);
      expect(groups.length).toBeGreaterThan(5);
      expect(reactionEmojisFor("instagram", genZ)).toEqual(
        EMOJI_CATALOG.map((entry) => entry.char),
      );
      const flat = reactionEmojiGroups("whatsapp", genZ).flatMap(
        (group) => group.emoji,
      );
      expect(flat).toHaveLength(EMOJI_CATALOG.length);
      expect(new Set(flat).size).toBe(flat.length);
      for (const group of groups) {
        expect(group.entries.map((entry) => entry.char)).toEqual([...group.emoji]);
      }
    }
  });

  it("keeps every quick reaction unique, trimmed and present in the catalog", () => {
    for (const genZ of [false, true]) {
      const palette = genZ ? GEN_Z_EMOJI_PALETTE : DEFAULT_EMOJI_PALETTE;
      expect(palette.quick).toHaveLength(6);
      expect(new Set(palette.quick).size).toBe(palette.quick.length);
      for (const emoji of palette.quick) {
        expect(emoji.trim(), emoji).toBe(emoji);
        expect(emoji).not.toBe("");
        expect(
          EMOJI_CATALOG.some((entry) => entry.char === emoji),
          emoji,
        ).toBe(true);
      }
    }
  });

  it("restricts Messenger to its mapped reactions in both palettes", () => {
    const supported = ["👍", "❤️", "😂", "😮", "😢", "😡", "👎"];
    expect(MESSENGER_REACTION_EMOJIS).toEqual(supported);
    for (const genZ of [false, true]) {
      const groups = reactionEmojiGroups("facebook", genZ);
      expect(groups).toHaveLength(1);
      expect(groups[0]?.label).toBe("Messenger reactions");
      expect(groups[0]?.emoji).toEqual(supported);
      expect(groups[0]?.entries.map((entry) => entry.char)).toEqual(supported);
      const quick = quickReactionsFor("facebook", genZ);
      expect(quick).toHaveLength(6);
      for (const emoji of quick) expect(supported).toContain(emoji);
      for (const emoji of reactionEmojisFor("facebook", genZ)) {
        expect(supported).toContain(emoji);
      }
      expect(reactionCatalogEntries("facebook").map((entry) => entry.char)).toEqual(
        supported,
      );
      expect(isRestrictedReactionSource("facebook")).toBe(true);
    }
    expect(quickReactionsFor("facebook", true)).not.toContain("💀");
    expect(isRestrictedReactionSource("whatsapp")).toBe(false);
    expect(isRestrictedReactionSource("instagram")).toBe(false);
    expect(isRestrictedReactionSource(null)).toBe(false);
  });

  it("searches only what the source allows", () => {
    expect(searchReactionEmoji("facebook", "skull")).toEqual([]);
    expect(searchReactionEmoji("facebook", "pizza")).toEqual([]);
    expect(searchReactionEmoji("facebook", "thumbs").map((entry) => entry.char)).toEqual([
      "👍",
      "👎",
    ]);
    expect(searchReactionEmoji("facebook", "laugh").map((entry) => entry.char)).toEqual([
      "😂",
    ]);
    expect(searchReactionEmoji("facebook", "❤").map((entry) => entry.char)).toEqual([
      "❤️",
    ]);
    for (const entry of searchReactionEmoji("facebook", "face")) {
      expect(MESSENGER_REACTION_EMOJIS).toContain(entry.char);
    }
    expect(searchReactionEmoji("whatsapp", "srdce").map((entry) => entry.char)).toContain(
      "❤️",
    );
    expect(searchReactionEmoji("instagram", "fire").map((entry) => entry.char)).toContain(
      "🔥",
    );
    expect(searchReactionEmoji(null, "lebka").map((entry) => entry.char)).toContain(
      "💀",
    );
  });
});

describe("reaction selection", () => {
  it("finds the user's own reaction and ignores other people's", () => {
    const reactions = [
      reaction("👍", "u2", "2026-01-01T10:00:00Z"),
      reaction("🔥", "u1", "2026-01-01T10:01:00Z"),
    ];
    expect(ownReactionEmoji(reactions, "u1")).toBe("🔥");
    expect(ownReactionEmoji(reactions, "u2")).toBe("👍");
    expect(ownReactionEmoji(reactions, "u3")).toBeNull();
    expect(ownReactionEmoji(reactions, null)).toBeNull();
  });

  it("keeps the newest reaction when a legacy row has several", () => {
    const reactions = [
      reaction("👍", "u1", "2026-01-01T10:00:00Z"),
      reaction("🔥", "u1", "2026-01-01T10:02:00Z"),
    ];
    expect(ownReactionEmoji(reactions, "u1")).toBe("🔥");
  });

  it("marks the active emoji as selected and removing it on tap", () => {
    const reactions = [reaction("❤️", "u1", "2026-01-01T10:00:00Z")];
    expect(reactionChoice(reactions, "u1", "❤️")).toEqual({
      emoji: "❤️",
      selected: true,
      removes: true,
    });
    expect(reactionChoice(reactions, "u1", "👍")).toEqual({
      emoji: "👍",
      selected: false,
      removes: false,
    });
    expect(reactionChoice([], "u1", "👍").selected).toBe(false);
  });

  it("compares stored reactions tolerantly across variation selectors only", () => {
    expect(sameReactionEmoji("❤", "❤️")).toBe(true);
    expect(sameReactionEmoji("👍", "👍🏽")).toBe(false);
    expect(sameReactionEmoji("💅🏽", "💅")).toBe(false);
    expect(sameReactionEmoji("🔥", "💧")).toBe(false);
    expect(sameReactionEmoji(null, "❤️")).toBe(false);
  });

  it("selects quick reactions tolerantly for VS16 but keeps skin tones distinct", () => {
    const noVs = [reaction("❤", "u1", "2026-01-01T10:00:00Z")];
    expect(reactionChoice(noVs, "u1", "❤️")).toEqual({
      emoji: "❤️",
      selected: true,
      removes: true,
    });
    const toned = [reaction("💅🏽", "u1", "2026-01-01T10:00:00Z")];
    expect(reactionChoice(toned, "u1", "💅🏽").selected).toBe(true);
    expect(reactionChoice(toned, "u1", "💅").selected).toBe(false);
    expect(reactionChoice(noVs, "u1", "🔥").selected).toBe(false);
    expect(reactionChoice(noVs, "u2", "❤️").selected).toBe(false);
  });

  it("toggles off VS16 forms and replaces across skin-tone variants", () => {
    const noVs = [reaction("❤", "u1", "2026-01-01T10:00:00Z")];
    expect(toggleReaction(noVs, "❤️", "u1")).toEqual([]);
    const toned = [reaction("💅🏽", "u1", "2026-01-01T10:00:00Z")];
    expect(toggleReaction(toned, "💅🏽", "u1")).toEqual([]);
    expect(
      toggleReaction(toned, "💅", "u1", "2026-01-01T10:01:00Z"),
    ).toEqual([
      { emoji: "💅", sender_id: "u1", timestamp: "2026-01-01T10:01:00Z" },
    ]);
    // Choosing a different emoji still replaces the old one.
    expect(
      toggleReaction(noVs, "🔥", "u1", "2026-01-01T10:01:00Z"),
    ).toEqual([
      { emoji: "🔥", sender_id: "u1", timestamp: "2026-01-01T10:01:00Z" },
    ]);
  });
});

describe("reaction capability gating", () => {
  it("requires the source capability, a handler and a live message", () => {
    const caps = SOURCE_META.instagram.capabilities;
    expect(caps.reactions).toBe(true);
    expect(canReactToMessage(caps, { hasHandler: true })).toBe(true);
    expect(canReactToMessage(caps, { hasHandler: false })).toBe(false);
    expect(canReactToMessage(caps, { hasHandler: true, deleted: true })).toBe(false);
    expect(canReactToMessage({ ...caps, reactions: false })).toBe(false);
    expect(canReactToMessage(null)).toBe(false);
    expect(canReactToMessage(undefined, { hasHandler: true })).toBe(false);
  });
});
