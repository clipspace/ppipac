import { describe, expect, it } from "vitest";

import { loadingMarkColor } from "./boot-mark";
import { contrastRatio } from "./scheme";

describe("loading mark colour", () => {
  it("uses brand brass on the warm graphite ground", () => {
    expect(loadingMarkColor("#141312", "#F2EDE4", "#D9A441")).toBe("#D9A441");
  });

  it("falls back to ink when the accent disappears into a light ground", () => {
    const background = "#EFEAE2";
    const color = loadingMarkColor(background, "#111B21", "#25D366");
    expect(color).toBe("#111B21");
    expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(3);
  });

  it("keeps the accent when it clears 3:1 on a custom palette", () => {
    const background = "#101820";
    const accent = "#7FA9E8";
    const color = loadingMarkColor(background, "#E9EDF5", accent);
    expect(color).toBe(accent);
    expect(contrastRatio(color, background)).toBeGreaterThanOrEqual(3);
  });
});
