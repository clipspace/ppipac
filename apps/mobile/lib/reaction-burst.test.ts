import { describe, expect, it, vi } from "vitest";
import {
  anchorFromRect,
  BURST_HOLD_END_MS,
  BURST_MS,
  BURST_PEAK_MS,
  BURST_SETTLE_MS,
  BURST_SIZE,
  burstFrame,
  fireReactionBurst,
  placeBurst,
  sampleBurst,
  subscribeBursts,
  TIMELINE,
} from "./reaction-burst";

describe("reaction burst timeline", () => {
  it("starts almost invisible, tiny and un-lifted", () => {
    const frame = sampleBurst(0);
    expect(frame.phase).toBe("pop");
    expect(frame.scale).toBeCloseTo(0.35, 5);
    expect(frame.scale).toBeCloseTo(TIMELINE.scale.from, 5);
    expect(frame.opacity).toBeCloseTo(0, 5);
    expect(frame.lift).toBeCloseTo(0, 5);
    expect(frame.drift).toBeCloseTo(0, 5);
  });

  it("overshoots past 1.0 at the peak and is fully opaque", () => {
    const frame = sampleBurst(BURST_PEAK_MS);
    expect(frame.phase).toBe("settle");
    expect(frame.scale).toBeCloseTo(1.18, 5);
    expect(frame.scale).toBeCloseTo(TIMELINE.scale.peak, 5);
    expect(frame.scale).toBeGreaterThan(1);
    expect(frame.opacity).toBeCloseTo(1, 5);
    expect(frame.lift).toBeCloseTo(TIMELINE.lift.peak, 5);
    expect(frame.drift).toBeCloseTo(TIMELINE.drift.peak, 5);
  });

  it("settles at scale 1 with the final resting lift", () => {
    const frame = sampleBurst(BURST_SETTLE_MS);
    expect(frame.phase).toBe("hold");
    expect(frame.scale).toBeCloseTo(TIMELINE.scale.rest, 5);
    expect(frame.opacity).toBeCloseTo(1, 5);
    expect(frame.lift).toBeCloseTo(TIMELINE.lift.rest, 5);
  });

  it("holds still for the whole hold phase", () => {
    const start = sampleBurst(BURST_SETTLE_MS + 1);
    const end = sampleBurst(BURST_HOLD_END_MS - 1);
    expect(start.phase).toBe("hold");
    expect(end.phase).toBe("hold");
    expect(end.scale).toBeCloseTo(start.scale, 5);
    expect(end.opacity).toBeCloseTo(start.opacity, 5);
    expect(end.lift).toBeCloseTo(start.lift, 5);
  });

  it("is gone at the end and stays gone", () => {
    for (const t of [BURST_MS, BURST_MS + 1, BURST_MS + 5_000]) {
      const frame = sampleBurst(t);
      expect(frame.phase).toBe("fade");
      expect(frame.opacity).toBeCloseTo(0, 5);
      expect(frame.scale).toBeCloseTo(TIMELINE.scale.gone, 5);
      expect(frame.lift).toBeCloseTo(TIMELINE.lift.gone, 5);
    }
  });

  it("fades monotonically and never dims before the fade", () => {
    let previous = 0;
    for (let t = 0; t <= BURST_MS; t += 4) {
      const { opacity } = sampleBurst(t);
      if (t <= BURST_HOLD_END_MS) {
        expect(opacity).toBeGreaterThanOrEqual(previous - 1e-9);
      } else {
        expect(opacity).toBeLessThanOrEqual(previous + 1e-9);
      }
      previous = opacity;
    }

    // Strictly decreasing across the fade window itself.
    let last = sampleBurst(BURST_HOLD_END_MS).opacity;
    for (let t = BURST_HOLD_END_MS + 1; t <= BURST_MS; t += 4) {
      const { opacity } = sampleBurst(t);
      expect(opacity).toBeLessThan(last);
      last = opacity;
    }
  });

  it("keeps scale and lift monotonic per segment", () => {
    const popStart = sampleBurst(0);
    const popEnd = sampleBurst(BURST_PEAK_MS);
    expect(popEnd.scale).toBeGreaterThan(popStart.scale);
    expect(popEnd.lift).toBeLessThan(popStart.lift);

    const settleEnd = sampleBurst(BURST_SETTLE_MS);
    expect(settleEnd.scale).toBeLessThan(popEnd.scale);
    expect(settleEnd.scale).toBeGreaterThanOrEqual(1);
    expect(settleEnd.lift).toBeLessThan(popEnd.lift);
  });

  it("has a total duration equal to the sum of its phases", () => {
    expect(BURST_MS).toBe(
      TIMELINE.pop + TIMELINE.settle + TIMELINE.hold + TIMELINE.fade,
    );
    expect(BURST_PEAK_MS).toBe(TIMELINE.pop);
    expect(BURST_SETTLE_MS).toBe(TIMELINE.pop + TIMELINE.settle);
    expect(BURST_HOLD_END_MS).toBe(
      TIMELINE.pop + TIMELINE.settle + TIMELINE.hold,
    );
    // The brief asks for a snappy 500–550 ms beat.
    expect(BURST_MS).toBeGreaterThanOrEqual(500);
    expect(BURST_MS).toBeLessThanOrEqual(550);
    expect(TIMELINE.pop).toBeGreaterThanOrEqual(160);
    expect(TIMELINE.pop).toBeLessThanOrEqual(180);
    expect(TIMELINE.hold).toBeGreaterThanOrEqual(60);
    expect(TIMELINE.hold).toBeLessThanOrEqual(100);
    expect(TIMELINE.fade).toBeGreaterThanOrEqual(160);
    expect(TIMELINE.fade).toBeLessThanOrEqual(180);
    expect(TIMELINE.scale.from).toBeCloseTo(0.35, 5);
    expect(TIMELINE.scale.peak).toBeCloseTo(1.18, 5);
    // Lift stays shallow: never deeper than 10 dp from the anchor.
    expect(Math.abs(TIMELINE.lift.gone)).toBeLessThanOrEqual(10);
    expect(Math.abs(TIMELINE.lift.peak)).toBeGreaterThanOrEqual(8);
  });

  it("drifts slightly sideways over the burst", () => {
    let previous = sampleBurst(0).drift;
    for (let t = 0; t <= BURST_MS; t += 10) {
      const { drift } = sampleBurst(t);
      expect(drift).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = drift;
    }
    expect(sampleBurst(BURST_MS).drift).toBeCloseTo(TIMELINE.drift.gone, 5);
  });

  it("clamps out-of-order and non-finite samples", () => {
    expect(sampleBurst(-50)).toEqual(sampleBurst(0));
    expect(sampleBurst(Number.NaN)).toEqual(sampleBurst(0));
    expect(sampleBurst(Number.POSITIVE_INFINITY)).toEqual(sampleBurst(BURST_MS));
  });
});

describe("reduced motion", () => {
  it("short-circuits the whole burst", () => {
    expect(burstFrame(0, true)).toBeNull();
    expect(burstFrame(BURST_PEAK_MS, true)).toBeNull();
    expect(burstFrame(BURST_MS, true)).toBeNull();
  });

  it("returns the sampled frame when motion is allowed", () => {
    expect(burstFrame(BURST_PEAK_MS, false)).toEqual(
      sampleBurst(BURST_PEAK_MS),
    );
  });
});

describe("burst placement", () => {
  it("anchors to the bubble bottom corner on the chip side", () => {
    expect(anchorFromRect({ x: 100, y: 240, width: 180, height: 48 })).toEqual({
      x: 280,
      y: 288,
    });
    expect(
      anchorFromRect({ x: 100, y: 240, width: 180, height: 48 }, "in"),
    ).toEqual({ x: 100, y: 288 });
  });

  it("uses a 24–28 dp glyph by default", () => {
    expect(BURST_SIZE).toBeGreaterThanOrEqual(24);
    expect(BURST_SIZE).toBeLessThanOrEqual(28);
  });

  it("straddles the anchor when there is room", () => {
    const placement = placeBurst(
      { x: 200, y: 300 },
      { size: 20, inset: 4, bounds: { width: 390, height: 800 } },
    );
    expect(placement).toEqual({ left: 190, top: 290 });
  });

  it("clamps inside the bounds for a bubble at the right edge", () => {
    const placement = placeBurst(
      { x: 388, y: 300 },
      { size: 20, inset: 4, bounds: { width: 390, height: 800 } },
    );
    // 390 - 20 - 4 = 366, not 378: the whole glyph stays on screen.
    expect(placement.left).toBe(366);
    expect(placement.left + 20).toBeLessThanOrEqual(390 - 4);
  });

  it("clamps the top and bottom of the first and last row", () => {
    const top = placeBurst(
      { x: 100, y: 2 },
      { size: 20, inset: 4, bounds: { width: 390, height: 800 } },
    );
    expect(top.top).toBe(4);

    const bottom = placeBurst(
      { x: 100, y: 799 },
      { size: 20, inset: 4, bounds: { width: 390, height: 800 } },
    );
    expect(bottom.top).toBe(800 - 20 - 4);
  });

  it("centres the glyph when the bounds are smaller than it", () => {
    const placement = placeBurst(
      { x: 10, y: 10 },
      { size: BURST_SIZE, inset: 4, bounds: { width: 12, height: 12 } },
    );
    expect(placement.left).toBe(0);
    expect(placement.top).toBe(0);
  });

  it("can place without bounds", () => {
    expect(placeBurst({ x: 10, y: 10 }, { size: 20 })).toEqual({
      left: 0,
      top: 0,
    });
  });
});

describe("burst bus", () => {
  it("delivers a request to every subscriber and stops after unsubscribe", () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = subscribeBursts(first);
    const offSecond = subscribeBursts(second);

    expect(fireReactionBurst({ x: 10, y: 20 }, "❤️")).toBe(2);
    expect(first).toHaveBeenCalledWith({ anchor: { x: 10, y: 20 }, emoji: "❤️" });
    expect(second).toHaveBeenCalledWith({ anchor: { x: 10, y: 20 }, emoji: "❤️" });

    offFirst();
    offSecond();
    expect(fireReactionBurst({ x: 0, y: 0 }, "🔥")).toBe(0);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("ignores an empty emoji", () => {
    const listener = vi.fn();
    const off = subscribeBursts(listener);
    expect(fireReactionBurst({ x: 0, y: 0 }, "")).toBe(0);
    expect(listener).not.toHaveBeenCalled();
    off();
  });

  it("does not throw when nothing is mounted", () => {
    expect(fireReactionBurst({ x: 0, y: 0 }, "❤️")).toBe(0);
  });
});
