import { afterEach, describe, expect, it } from "vitest";

import {
  fireReactionBurstFromRect,
  forgetReactionBubbleRect,
  isBurstRectVisible,
  reactionBubbleRect,
  rememberReactionBubbleRect,
  subscribeBursts,
  type BurstRequest,
  type BurstRect,
} from "./reaction-burst";

const rect: BurstRect = { x: 10, y: 20, width: 120, height: 40 };

afterEach(() => {
  forgetReactionBubbleRect("m1");
});

describe("reaction burst bubble rects", () => {
  it("remembers and forgets the measured bubble rect by message id", () => {
    rememberReactionBubbleRect("m1", rect);
    expect(reactionBubbleRect("m1")).toEqual(rect);
    forgetReactionBubbleRect("m1");
    expect(reactionBubbleRect("m1")).toBeNull();
  });

  it("ignores invalid rects", () => {
    rememberReactionBubbleRect("m1", { x: 0, y: 0, width: 0, height: 10 });
    expect(reactionBubbleRect("m1")).toBeNull();
  });

  it("checks whether any part of the rect is on screen", () => {
    expect(isBurstRectVisible(rect, { width: 400, height: 800 })).toBe(true);
    expect(isBurstRectVisible(rect, { width: 0, height: 800 })).toBe(false);
    expect(
      isBurstRectVisible({ x: -200, y: 0, width: 100, height: 40 }, {
        width: 400,
        height: 800,
      }),
    ).toBe(false);
    expect(
      isBurstRectVisible({ x: 10, y: 900, width: 100, height: 40 }, {
        width: 400,
        height: 800,
      }),
    ).toBe(false);
  });

  it("fires from a valid rect at its bottom-right anchor and skips invalid ones", () => {
    const seen: BurstRequest[] = [];
    const unsubscribe = subscribeBursts((request) => seen.push(request));
    try {
      expect(fireReactionBurstFromRect(rect, "❤️")).toBe(1);
      expect(fireReactionBurstFromRect(rect, "🔥", "in")).toBe(1);
      expect(seen).toEqual([
        { anchor: { x: 130, y: 60 }, emoji: "❤️" },
        { anchor: { x: 10, y: 60 }, emoji: "🔥" },
      ]);
      expect(fireReactionBurstFromRect(null, "❤️")).toBe(0);
      expect(
        fireReactionBurstFromRect({ x: 0, y: 0, width: 0, height: 10 }, "❤️"),
      ).toBe(0);
      expect(seen).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });
});
