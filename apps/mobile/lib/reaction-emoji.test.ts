import { describe, expect, it } from "vitest";

import { SOURCE_META } from "./beta";
import {
  canReactToMessage,
  ownReactionEmoji,
  QUICK_REACTIONS,
  quickReactionsFor,
  REACTION_EMOJI_GROUPS,
  reactionChoice,
  reactionEmojiGroups,
  reactionEmojisFor,
} from "./reaction-emoji";

function reaction(emoji: string, sender_id: string, timestamp: string) {
  return { emoji, sender_id, timestamp };
}

describe("reaction emoji gallery data", () => {
  it("offers common reactions first and a wide grouped gallery", () => {
    expect(QUICK_REACTIONS).toEqual(["👍", "❤️", "😂", "🎉", "👀", "🙏"]);
    expect(REACTION_EMOJI_GROUPS.length).toBeGreaterThanOrEqual(6);
    const all = reactionEmojisFor("whatsapp");
    expect(all.length).toBeGreaterThanOrEqual(100);
    for (const emoji of QUICK_REACTIONS) {
      expect(all, emoji).toContain(emoji);
    }
  });

  it("has no duplicate or blank emoji across groups", () => {
    const seen = new Set<string>();
    for (const group of REACTION_EMOJI_GROUPS) {
      expect(group.id).not.toBe("");
      expect(group.label).not.toBe("");
      expect(group.emoji.length).toBeGreaterThan(0);
      for (const emoji of group.emoji) {
        expect(emoji.trim(), `${group.id}:${emoji}`).toBe(emoji);
        expect(emoji, `${group.emoji.join(" ")}`).not.toBe("");
        expect(seen.has(emoji), `duplicate ${emoji}`).toBe(false);
        seen.add(emoji);
      }
    }
  });

  it("keeps Instagram and WhatsApp on the full list", () => {
    expect(reactionEmojiGroups("instagram")).toBe(REACTION_EMOJI_GROUPS);
    expect(reactionEmojiGroups("whatsapp")).toBe(REACTION_EMOJI_GROUPS);
    expect(quickReactionsFor("instagram")).toBe(QUICK_REACTIONS);
    expect(quickReactionsFor("whatsapp")).toBe(QUICK_REACTIONS);
  });

  it("restricts Messenger to its mapped reactions", () => {
    const groups = reactionEmojiGroups("facebook");
    expect(groups).toHaveLength(1);
    expect(groups[0]?.emoji).toEqual([
      "👍",
      "❤️",
      "😂",
      "😮",
      "😢",
      "😡",
      "👎",
    ]);
    expect(quickReactionsFor("facebook")).toHaveLength(6);
    expect(quickReactionsFor("facebook")).not.toContain("🎉");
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
