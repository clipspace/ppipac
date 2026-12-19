import { describe, expect, it } from "vitest";

import { gridMetrics } from "./emoji-grid";

describe("emoji grid metrics", () => {
  it("fits 44 pt targets into the measured width", () => {
    expect(gridMetrics({ width: 240, windowHeight: 800 })).toMatchObject({
      columns: 5,
      cellSize: 44,
    });
    expect(gridMetrics({ width: 320, windowHeight: 800 })).toMatchObject({
      columns: 6,
      cellSize: 50,
    });
    expect(gridMetrics({ width: 400, windowHeight: 800 })).toMatchObject({
      columns: 8,
      cellSize: 46,
    });
    expect(gridMetrics({ width: 600, windowHeight: 800 })).toMatchObject({
      columns: 9,
      cellSize: 52,
    });
  });

  it("clamps the grid height between 200 and 380 points", () => {
    expect(gridMetrics({ width: 320, windowHeight: 800 }).gridHeight).toBe(336);
    expect(gridMetrics({ width: 320, windowHeight: 400 }).gridHeight).toBe(200);
    expect(gridMetrics({ width: 320, windowHeight: 1200 }).gridHeight).toBe(380);
  });

  it("does not subtract the keyboard again when adjustResize already shrank the window", () => {
    const resized = gridMetrics({
      width: 320,
      windowHeight: 540,
      screenHeight: 900,
      keyboardInset: 360,
    });
    expect(resized.keyboardSubtracted).toBe(false);
    expect(resized.availableHeight).toBe(540);
    expect(resized.gridHeight).toBe(227);
  });

  it("subtracts the keyboard when it overlays an unchanged window", () => {
    const overlay = gridMetrics({
      width: 320,
      windowHeight: 900,
      screenHeight: 900,
      keyboardInset: 360,
    });
    expect(overlay.keyboardSubtracted).toBe(true);
    expect(overlay.availableHeight).toBe(540);
    expect(overlay.gridHeight).toBe(227);
    // iOS keeps window height nearly full (status bar only) while the IME overlays.
    const ios = gridMetrics({
      width: 320,
      windowHeight: 800,
      screenHeight: 844,
      keyboardInset: 300,
    });
    expect(ios.keyboardSubtracted).toBe(true);
    expect(ios.availableHeight).toBe(500);
    expect(ios.gridHeight).toBe(210);
  });

  it("ignores a closed or invalid keyboard inset", () => {
    const closed = gridMetrics({
      width: 320,
      windowHeight: 800,
      screenHeight: 844,
      keyboardInset: 0,
    });
    expect(closed.keyboardSubtracted).toBe(false);
    expect(closed.availableHeight).toBe(800);
    const invalid = gridMetrics({
      width: 320,
      windowHeight: 800,
      keyboardInset: -50,
    });
    expect(invalid.keyboardSubtracted).toBe(false);
    expect(invalid.availableHeight).toBe(800);
  });
});
