import { describe, expect, it, vi } from "vitest";

import {
  appendFlyingLike,
  DEFAULT_FLYING_LIKE_PATH,
  defaultFlyingLikeTarget,
  FLYING_LIKE_APPEAR_MS,
  FLYING_LIKE_ARC_HEIGHT,
  FLYING_LIKE_ARRIVE_MS,
  FLYING_LIKE_HOLD_MS,
  FLYING_LIKE_MAX_CONCURRENT,
  FLYING_LIKE_MS,
  FLYING_LIKE_SIZE,
  FLYING_LIKE_TIMELINE,
  fireFlyingLike,
  flyingLikeControlPoint,
  flyingLikeFrame,
  forgetReactionChipRect,
  forgetReactionChipRects,
  normalizeFlyingLikeDuration,
  pulseReactionChip,
  reactionChipRect,
  rememberReactionChipRect,
  sampleFlyingLike,
  subscribeFlyingLikes,
  subscribeReactionChipPulse,
  subscribeReactionChipRects,
  type FlyingLikePath,
  type FlyingLikeRequest,
} from "./flying-like";

const path: FlyingLikePath = {
  from: { x: 40, y: 300 },
  to: { x: 240, y: 180 },
};

describe("flying like timeline", () => {
  it("starts tiny and invisible at the origin", () => {
    const frame = sampleFlyingLike(0, path);
    expect(frame.phase).toBe("appear");
    expect(frame.x).toBeCloseTo(40, 5);
    expect(frame.y).toBeCloseTo(300, 5);
    expect(frame.scale).toBeCloseTo(0.2, 5);
    expect(frame.opacity).toBeCloseTo(0, 5);
  });

  it("pops to 1.18 then settles to 1.0 during the appear phase", () => {
    const peakAt = FLYING_LIKE_APPEAR_MS * FLYING_LIKE_TIMELINE.peakAt;
    const peak = sampleFlyingLike(peakAt, path);
    expect(peak.phase).toBe("appear");
    expect(peak.scale).toBeCloseTo(1.18, 5);
    expect(peak.opacity).toBeCloseTo(1, 5);

    const settling = sampleFlyingLike(FLYING_LIKE_APPEAR_MS - 0.001, path);
    expect(settling.phase).toBe("appear");
    expect(settling.scale).toBeCloseTo(1.0, 3);

    const hold = sampleFlyingLike(FLYING_LIKE_APPEAR_MS, path);
    expect(hold.phase).toBe("hold");
    expect(hold.x).toBeCloseTo(40, 5);
    expect(hold.y).toBeCloseTo(300, 5);
    expect(hold.scale).toBeCloseTo(1.0, 5);
    expect(hold.opacity).toBeCloseTo(1, 5);

    const flyStart = sampleFlyingLike(
      FLYING_LIKE_APPEAR_MS + FLYING_LIKE_HOLD_MS,
      path,
    );
    expect(flyStart.phase).toBe("fly");
    expect(flyStart.scale).toBeCloseTo(1.0, 5);
  });

  it("reaches the target at arrival and stays there through the tail", () => {
    const arrival = sampleFlyingLike(FLYING_LIKE_ARRIVE_MS, path);
    expect(arrival.phase).toBe("landed");
    expect(arrival.x).toBeCloseTo(path.to.x, 5);
    expect(arrival.y).toBeCloseTo(path.to.y, 5);
    expect(arrival.scale).toBeCloseTo(0.3, 5);
    expect(arrival.opacity).toBeCloseTo(0, 5);

    for (const t of [FLYING_LIKE_MS, FLYING_LIKE_MS + 1, FLYING_LIKE_MS + 5000]) {
      const done = sampleFlyingLike(t, path);
      expect(done.phase).toBe("landed");
      expect(done.x).toBeCloseTo(path.to.x, 5);
      expect(done.y).toBeCloseTo(path.to.y, 5);
      expect(done.opacity).toBeCloseTo(0, 5);
      expect(done.scale).toBeCloseTo(0.26, 5);
    }
  });

  it("clamps non-finite elapsed values safely", () => {
    expect(sampleFlyingLike(Number.NaN, path).phase).toBe("appear");
    expect(sampleFlyingLike(Number.POSITIVE_INFINITY, path).phase).toBe("landed");
    expect(sampleFlyingLike(Number.NEGATIVE_INFINITY, path).x).toBe(path.from.x);
  });

  it("keeps the exact phase boundary durations and big glyph size", () => {
    expect(FLYING_LIKE_MS).toBe(
      FLYING_LIKE_TIMELINE.appear +
        FLYING_LIKE_TIMELINE.hold +
        FLYING_LIKE_TIMELINE.fly +
        FLYING_LIKE_TIMELINE.tail,
    );
    expect(FLYING_LIKE_ARRIVE_MS).toBe(
      FLYING_LIKE_TIMELINE.appear +
        FLYING_LIKE_TIMELINE.hold +
        FLYING_LIKE_TIMELINE.fly,
    );
    expect(FLYING_LIKE_MS).toBe(600);
    expect(FLYING_LIKE_ARRIVE_MS).toBe(560);
    expect(FLYING_LIKE_APPEAR_MS).toBe(90);
    expect(FLYING_LIKE_HOLD_MS).toBe(50);
    expect(FLYING_LIKE_SIZE).toBe(96);
    // The landing scale shrinks the 96 dp glyph to roughly the rail heart.
    expect(FLYING_LIKE_SIZE * FLYING_LIKE_TIMELINE.scale.land).toBeCloseTo(
      28.8,
      1,
    );
  });

  it("scales all phases with an explicit duration", () => {
    const normal = sampleFlyingLike(100, path);
    const half = sampleFlyingLike(100, path, FLYING_LIKE_MS * 2);
    // At 100 ms the default flight is in its 50 ms hold (90–140 ms), while a
    // doubled flight is still in its 180 ms appearance.
    expect(normal.phase).toBe("hold");
    expect(half.phase).toBe("appear");
    expect(
      sampleFlyingLike(
        FLYING_LIKE_APPEAR_MS + FLYING_LIKE_HOLD_MS + 1,
        path,
      ).phase,
    ).toBe("fly");
    expect(sampleFlyingLike(FLYING_LIKE_MS * 2, path, FLYING_LIKE_MS * 2).phase).toBe(
      "landed",
    );
    expect(normalizeFlyingLikeDuration(undefined)).toBe(FLYING_LIKE_MS);
    expect(normalizeFlyingLikeDuration(0)).toBe(FLYING_LIKE_MS);
    expect(normalizeFlyingLikeDuration(600)).toBe(600);
    expect(normalizeFlyingLikeDuration(10)).toBe(120);
  });

  it("follows a quadratic Bezier arc that bows upward from the chord", () => {
    const horizontal: FlyingLikePath = {
      from: { x: 0, y: 300 },
      to: { x: 200, y: 300 },
    };
    const control = flyingLikeControlPoint(horizontal.from, horizontal.to);
    expect(control).toEqual({ x: 100, y: 300 - FLYING_LIKE_ARC_HEIGHT });

    // q = 0.5 happens at raw = 1 - cbrt(0.5) for easeOutCubic.
    const rawAtHalf = 1 - Math.cbrt(0.5);
    const tAtHalf =
      FLYING_LIKE_APPEAR_MS +
      FLYING_LIKE_HOLD_MS +
      rawAtHalf * FLYING_LIKE_TIMELINE.fly;
    const midway = sampleFlyingLike(tAtHalf, horizontal);
    expect(midway.x).toBeCloseTo(100, 3);
    // Midpoint of the Bezier sits half the control offset off the chord.
    expect(midway.y).toBeCloseTo(300 - FLYING_LIKE_ARC_HEIGHT / 2, 3);
    expect(midway.y).toBeLessThan(300);
  });

  it("still arcs upward for a vertical or diagonal chord", () => {
    const vertical = flyingLikeControlPoint(
      { x: 50, y: 100 },
      { x: 50, y: 400 },
    );
    expect(vertical.y).toBeLessThan(250);
    const diagonal = flyingLikeControlPoint(
      { x: 0, y: 0 },
      { x: 100, y: 100 },
    );
    expect(diagonal.y).toBeLessThan(50);
    expect(Number.isFinite(diagonal.x)).toBe(true);
  });

  it("shrinks monotonically while flying, opacity stays 1, then fades over the last 100 ms", () => {
    const flyStart = FLYING_LIKE_APPEAR_MS + FLYING_LIKE_HOLD_MS;
    let previousScale = sampleFlyingLike(flyStart, path).scale;
    expect(previousScale).toBeCloseTo(1.0, 5);
    let previousOpacity = 1;
    for (let t = flyStart + 1; t < FLYING_LIKE_ARRIVE_MS; t += 4) {
      const frame = sampleFlyingLike(t, path);
      expect(frame.scale).toBeLessThanOrEqual(previousScale + 1e-9);
      expect(frame.opacity).toBeLessThanOrEqual(previousOpacity + 1e-9);
      previousScale = frame.scale;
      previousOpacity = frame.opacity;
    }
    expect(sampleFlyingLike(flyStart + 1, path).opacity).toBeCloseTo(1, 5);
    const fadeStartT =
      flyStart +
      (1 - FLYING_LIKE_TIMELINE.fadeTailMs / FLYING_LIKE_TIMELINE.fly) *
        FLYING_LIKE_TIMELINE.fly;
    expect(sampleFlyingLike(fadeStartT, path).opacity).toBeCloseTo(1, 3);
    expect(sampleFlyingLike(FLYING_LIKE_ARRIVE_MS - 1, path).opacity).toBeLessThan(0.05);
    expect(sampleFlyingLike(FLYING_LIKE_ARRIVE_MS - 1, path).scale).toBeLessThan(0.35);
  });

  it("drops everything in reduced motion", () => {
    expect(flyingLikeFrame(0, true, path)).toBeNull();
    expect(flyingLikeFrame(200, true, path)).toBeNull();
    expect(flyingLikeFrame(200, false, path)).not.toBeNull();
  });

  it("supports the default path and a default upward target", () => {
    const start = sampleFlyingLike(0);
    expect(start.x).toBe(DEFAULT_FLYING_LIKE_PATH.from.x);
    expect(start.y).toBe(DEFAULT_FLYING_LIKE_PATH.from.y);
    expect(defaultFlyingLikeTarget({ x: 10, y: 200 })).toEqual({
      x: 10,
      y: 60,
    });
  });
});

describe("flying like concurrency", () => {
  it("keeps multiple flights with distinct ids instead of overwriting", () => {
    let flights: Array<{ id: number }> = [];
    flights = appendFlyingLike(flights, { id: 1 });
    flights = appendFlyingLike(flights, { id: 2 });
    flights = appendFlyingLike(flights, { id: 3 });
    expect(flights.map((f) => f.id)).toEqual([1, 2, 3]);
  });

  it("caps live flights and evicts the oldest", () => {
    let flights: Array<{ id: number }> = [];
    for (let id = 1; id <= FLYING_LIKE_MAX_CONCURRENT + 2; id += 1) {
      flights = appendFlyingLike(flights, { id });
    }
    expect(flights).toHaveLength(FLYING_LIKE_MAX_CONCURRENT);
    expect(flights.map((f) => f.id)).toEqual([3, 4, 5, 6, 7, 8]);
  });
});

describe("flying like request bus", () => {
  it("notifies subscribed overlays and defaults the emoji", () => {
    const seen: FlyingLikeRequest[] = [];
    const unsubscribe = subscribeFlyingLikes((request) => seen.push(request));
    try {
      expect(
        fireFlyingLike({ from: { x: 10, y: 20 }, to: { x: 30, y: 40 } }),
      ).toBe(1);
      expect(seen[0]).toMatchObject({
        from: { x: 10, y: 20 },
        to: { x: 30, y: 40 },
        emoji: "❤️",
      });
      expect(fireFlyingLike({ from: { x: 1, y: 2 }, emoji: "🔥" })).toBe(1);
      expect(seen[1]!.emoji).toBe("🔥");
      expect(seen[1]!.to).toBeUndefined();
    } finally {
      unsubscribe();
    }
    expect(fireFlyingLike({ from: { x: 0, y: 0 } })).toBe(0);
  });

  it("rejects invalid coordinates and empty emoji", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFlyingLikes(listener);
    try {
      expect(fireFlyingLike({ from: { x: Number.NaN, y: 0 } })).toBe(0);
      expect(
        fireFlyingLike({ from: { x: 0, y: 0 }, to: { x: Infinity, y: 0 } }),
      ).toBe(0);
      expect(fireFlyingLike({ from: { x: 0, y: 0 }, emoji: "" })).toBe(0);
      expect(listener).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });
});

describe("reaction chip geometry and pulse registry", () => {
  it("remembers, broadcasts and forgets chip rects", () => {
    const seen: Array<[string, string, number]> = [];
    const unsubscribe = subscribeReactionChipRects((messageId, emojiKey, rect) =>
      seen.push([messageId, emojiKey, rect.x]),
    );
    try {
      const rect = { x: 12, y: 34, width: 40, height: 24 };
      rememberReactionChipRect("m1", "❤️", rect);
      expect(reactionChipRect("m1", "❤️")).toEqual(rect);
      expect(seen).toEqual([["m1", "❤️", 12]]);
      rememberReactionChipRect("m1", "🔥", rect);
      forgetReactionChipRect("m1", "❤️");
      expect(reactionChipRect("m1", "❤️")).toBeNull();
      expect(reactionChipRect("m1", "🔥")).toEqual(rect);
      forgetReactionChipRects("m1");
      expect(reactionChipRect("m1", "🔥")).toBeNull();
      rememberReactionChipRect("m1", "❤️", { x: 0, y: 0, width: 0, height: 20 });
      expect(reactionChipRect("m1", "❤️")).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it("keeps the newest chip rect when an older chip instance unmounts", () => {
    const ownerA = {};
    const ownerB = {};
    const rectA = { x: 1, y: 2, width: 30, height: 20 };
    const rectB = { x: 50, y: 60, width: 30, height: 20 };
    rememberReactionChipRect("m1", "❤️", rectA, ownerA);
    rememberReactionChipRect("m1", "❤️", rectB, ownerB);
    expect(reactionChipRect("m1", "❤️")).toEqual(rectB);
    forgetReactionChipRect("m1", "❤️", ownerA);
    expect(reactionChipRect("m1", "❤️")).toEqual(rectB);
    forgetReactionChipRect("m1", "❤️", ownerB);
    expect(reactionChipRect("m1", "❤️")).toBeNull();
  });

  it("pulses all handlers for one chip only", () => {
    const first = vi.fn();
    const second = vi.fn();
    const other = vi.fn();
    const unsubFirst = subscribeReactionChipPulse("m1", "❤️", first);
    const unsubSecond = subscribeReactionChipPulse("m1", "❤️", second);
    const unsubOther = subscribeReactionChipPulse("m1", "🔥", other);
    try {
      expect(pulseReactionChip("m1", "❤️")).toBe(2);
      expect(first).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledTimes(1);
      expect(other).not.toHaveBeenCalled();
      unsubFirst();
      unsubSecond();
      expect(pulseReactionChip("m1", "❤️")).toBe(0);
    } finally {
      unsubFirst();
      unsubSecond();
      unsubOther();
    }
  });
});
