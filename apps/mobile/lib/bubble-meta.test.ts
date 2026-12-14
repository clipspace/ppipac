//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { META_GAP, META_GUTTER, metaFitsOnLastLine } from "./bubble-meta";

/** A 240 pt wide bubble, a 44 pt time+ticks row, the default gap. */
const base = {
  lastLineWidth: 60,
  containerWidth: 240,
  metaWidth: 44,
  gap: META_GAP,
};

describe("meta fits on the last line", () => {
  it("fits beside a short last line", () => {
    expect(metaFitsOnLastLine(base)).toBe(true);
  });

  it("does not fit beside a full last line", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 240 })).toBe(false);
  });

  it("does not fit when the last line only leaves room for itself", () => {
    // 240 - 60 = 180 free, the row needs 44 + 4.
    expect(metaFitsOnLastLine({ ...base, metaWidth: 180 })).toBe(false);
  });

  it("treats an empty text bubble as stacked", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 0 })).toBe(false);
  });

  it("fits a single character", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: 8 })).toBe(true);
  });

  it("counts the exact boundary as a fit", () => {
    // 240 - 200 = 40 free == 36 + 4.
    expect(
      metaFitsOnLastLine({ ...base, lastLineWidth: 200, metaWidth: 36 }),
    ).toBe(true);
  });

  it("refuses one point tighter than the boundary", () => {
    expect(
      metaFitsOnLastLine({ ...base, lastLineWidth: 201, metaWidth: 36 }),
    ).toBe(false);
  });

  it("never lets the row collide with the text", () => {
    for (let lastLineWidth = 1; lastLineWidth <= 240; lastLineWidth += 1) {
      for (let metaWidth = 1; metaWidth <= 60; metaWidth += 1) {
        if (
          metaFitsOnLastLine({
            lastLineWidth,
            containerWidth: 240,
            metaWidth,
            gap: META_GAP,
          })
        ) {
          // The row starts after the last glyph plus the gap...
          const rowStart = 240 - metaWidth;
          expect(rowStart).toBeGreaterThanOrEqual(lastLineWidth + META_GAP);
          // ...and it always keeps a strictly positive gap.
          expect(240 - lastLineWidth - metaWidth).toBeGreaterThan(0);
        }
      }
    }
  });

  it("answers stacked before anything is measured", () => {
    expect(metaFitsOnLastLine({ ...base, metaWidth: 0 })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, containerWidth: 0 })).toBe(false);
  });

  it("answers stacked when the free space is not on the right", () => {
    // RTL: the last line starts away from the left edge.
    expect(metaFitsOnLastLine({ ...base, lastLineX: 120 })).toBe(false);
    // A hair of rounding is still flush left.
    expect(metaFitsOnLastLine({ ...base, lastLineX: 0.25 })).toBe(true);
  });

  it("refuses nonsense numbers", () => {
    expect(metaFitsOnLastLine({ ...base, lastLineWidth: Number.NaN })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, containerWidth: Infinity })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, metaWidth: -1 })).toBe(false);
    expect(metaFitsOnLastLine({ ...base, gap: 0 })).toBe(false);
  });

  it("honours the measured WhatsApp gutter", () => {
    // 240 - 192 = 48 free: the row fits at 36 + 11, but not at 36 + 13.
    expect(META_GUTTER).toBe(11);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 192,
        containerWidth: 240,
        metaWidth: 36,
        gap: META_GUTTER,
      }),
    ).toBe(true);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 194,
        containerWidth: 240,
        metaWidth: 36,
        gap: META_GUTTER,
      }),
    ).toBe(false);
  });

  it("honours a custom gap", () => {
    // 240 - 200 = 40 free, 36 + 8 does not fit.
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 200,
        containerWidth: 240,
        metaWidth: 36,
        gap: 8,
      }),
    ).toBe(false);
    expect(
      metaFitsOnLastLine({
        lastLineWidth: 196,
        containerWidth: 240,
        metaWidth: 36,
        gap: 8,
      }),
    ).toBe(true);
  });
});
