import { describe, expect, it } from "vitest";

import { ringState, type RingPhase } from "./update-ring";

const MB = 1024 * 1024;
const TOTAL = 40 * MB;
const HALF = 18 * MB;

/** Nothing the ring draws may be a NaN, an Infinity or outside 0..1. */
function expectSane(state: ReturnType<typeof ringState>): void {
  expect(Number.isFinite(state.value)).toBe(true);
  expect(state.value).toBeGreaterThanOrEqual(0);
  expect(state.value).toBeLessThanOrEqual(1);
  expect(state.small).not.toMatch(/NaN|Infinity/);
  expect(state.big ?? "").not.toMatch(/NaN|Infinity/);
}

describe("ringState", () => {
  it("spins when the total is unknown, even though bytes are landing", () => {
    const state = ringState("downloading", HALF, 0);
    expect(state.mode).toBe("indeterminate");
    expect(state.measurable).toBe(false);
    // No percentage: 0 % would be a lie while 18 MB are on disk.
    expect(state.big).toBeNull();
    expect(state.small).toBe("18 MB");
    expectSane(state);
  });

  it("says Starting… before the first byte and the first total", () => {
    const state = ringState("downloading", 0, 0);
    expect(state.mode).toBe("indeterminate");
    expect(state.big).toBeNull();
    expect(state.small).toBe("Starting…");
    expectSane(state);
  });

  it("is determinate and full when every byte has landed", () => {
    const state = ringState("downloading", TOTAL, TOTAL);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBe(1);
    expect(state.big).toBe("100%");
    expect(state.small).toBe("40.0 / 40.0 MB");
    expectSane(state);
  });

  it("clamps a resumed download that reports one byte past the total", () => {
    const state = ringState("downloading", TOTAL + MB, TOTAL);
    expect(state.value).toBe(1);
    expect(state.big).toBe("100%");
    // Never `41.0 / 40.0 MB`.
    expect(state.small).toBe("40.0 / 40.0 MB");
    expectSane(state);
  });

  it("freezes a paused download at the real fraction", () => {
    const state = ringState("paused", HALF, TOTAL);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBeCloseTo(0.45, 6);
    expect(state.big).toBe("45%");
    expect(state.small).toBe("18.0 / 40.0 MB · paused");
    expectSane(state);
  });

  it("stays determinate on the first event of a resume, at the offset", () => {
    // "Resume" hands the ring the offset as written, not 0.
    const state = ringState("downloading", HALF, TOTAL);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBeCloseTo(0.45, 6);
    expect(state.big).toBe("45%");
    expect(state.small).toBe("18.0 / 40.0 MB");
    expectSane(state);
  });

  it("restarts flat when the server forced a clean download", () => {
    const state = ringState("downloading", 0, TOTAL);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBe(0);
    expect(state.big).toBe("0%");
    expect(state.small).toBe("0.0 / 40.0 MB");
    expectSane(state);
  });

  it("keeps the reached fraction when the download fails", () => {
    const state = ringState("error", HALF, TOTAL);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBeCloseTo(0.45, 6);
    expect(state.big).toBe("45%");
    expect(state.small).toBe("Stopped");
    expectSane(state);
  });

  it("is a full ring when the build is downloaded", () => {
    for (const phase of ["done", "ready", "permission"] as const) {
      const state = ringState(phase, HALF, TOTAL);
      expect(state.mode).toBe("determinate");
      expect(state.value).toBe(1);
      expect(state.big).toBe("100%");
      expectSane(state);
    }
  });

  it("has no number to show before anything is downloaded", () => {
    const state = ringState("prompt", 0, 0);
    expect(state.mode).toBe("determinate");
    expect(state.value).toBe(0);
    expect(state.big).toBeNull();
    expect(state.small).toBe("Ready to download");
    expectSane(state);
  });

  it("survives NaN and Infinity without leaking them", () => {
    const phases: RingPhase[] = [
      "prompt",
      "downloading",
      "paused",
      "done",
      "error",
      "permission",
      "ready",
    ];
    const numbers = [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
      -5,
      0,
      HALF,
      TOTAL,
      TOTAL * 2,
    ];
    for (const phase of phases) {
      for (const written of numbers) {
        for (const total of numbers) {
          expectSane(ringState(phase, written, total));
        }
      }
    }
  });

  it("never claims determinate without a total", () => {
    for (const phase of ["downloading", "paused", "error"] as const) {
      const state = ringState(phase, HALF, 0);
      if (state.mode === "determinate") {
        expect(state.measurable).toBe(false);
        expect(state.value).toBe(0);
        expect(state.big).toBeNull();
      }
    }
  });
});
