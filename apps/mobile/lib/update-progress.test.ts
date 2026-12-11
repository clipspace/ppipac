import { describe, expect, it } from "vitest";

import {
  bytesPair,
  downloadProgress,
  formatBytes,
  progressLine,
} from "./update-progress";

describe("update progress", () => {
  it("turns bytes into a clamped fraction", () => {
    expect(downloadProgress(50, 100)).toEqual({
      fraction: 0.5,
      percent: 50,
      measurable: true,
      written: 50,
      total: 100,
    });
    expect(downloadProgress(150, 100).fraction).toBe(1);
    expect(downloadProgress(-4, 100).fraction).toBe(0);
  });

  it("stays indeterminate without a total", () => {
    for (const total of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const progress = downloadProgress(10, total);
      expect(progress.measurable).toBe(false);
      expect(progress.percent).toBe(0);
      expect(progressLine(progress)).toBe("Downloading…");
    }
    expect(downloadProgress(Number.NaN, 100).written).toBe(0);
  });

  it("formats sizes and the progress line", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
    expect(formatBytes(116 * 1024 * 1024)).toBe("116 MB");
    expect(progressLine(downloadProgress(58 * 1024 * 1024, 116 * 1024 * 1024))).toBe(
      "50% · 58 MB of 116 MB",
    );
  });

  it("prints the byte pair under the ring", () => {
    expect(bytesPair(downloadProgress(15.4 * 1024 * 1024, 48 * 1024 * 1024))).toBe(
      "15.4 / 48.0 MB",
    );
    expect(bytesPair(downloadProgress(0, 48 * 1024 * 1024))).toBe("0.0 / 48.0 MB");
    // Without a Content-Length there is no honest total to show.
    expect(bytesPair(downloadProgress(3 * 1024 * 1024, 0))).toBe("3.0 MB");
  });
});
