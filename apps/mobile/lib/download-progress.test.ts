import { describe, expect, it } from "vitest";

import {
  clampDownloadProgress,
  mapDownloadProgress,
  progressEmissionKey,
  shouldEmitDownloadProgress,
} from "./download-progress";

describe("clampDownloadProgress", () => {
  it("clamps finite fractions to 0..1 and maps non-numbers to 0", () => {
    expect(clampDownloadProgress(0.42)).toBe(0.42);
    expect(clampDownloadProgress(2)).toBe(1);
    expect(clampDownloadProgress(-1)).toBe(0);
    expect(clampDownloadProgress(Number.NaN)).toBe(0);
    expect(clampDownloadProgress(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampDownloadProgress(null)).toBe(0);
    expect(clampDownloadProgress(undefined)).toBe(0);
  });
});

describe("mapDownloadProgress", () => {
  it("reports indeterminate until a real fraction arrives", () => {
    expect(mapDownloadProgress(null)).toEqual({
      value: 0,
      percent: 0,
      indeterminate: true,
    });
    expect(mapDownloadProgress(undefined).indeterminate).toBe(true);
    expect(mapDownloadProgress(0).indeterminate).toBe(true);
    expect(mapDownloadProgress(-0.2).indeterminate).toBe(true);
  });

  it("rounds determinate percentages and clamps overflow to 100%", () => {
    expect(mapDownloadProgress(0.426)).toEqual({
      value: 0.426,
      percent: 43,
      indeterminate: false,
    });
    expect(mapDownloadProgress(1)).toEqual({
      value: 1,
      percent: 100,
      indeterminate: false,
    });
    expect(mapDownloadProgress(3).value).toBe(1);
    expect(mapDownloadProgress(3).percent).toBe(100);
  });
});

describe("progress emission throttling", () => {
  it("changes the emission key only when the rounded percent/state changes", () => {
    expect(progressEmissionKey(null)).toBe("indeterminate");
    expect(progressEmissionKey(0)).toBe("indeterminate");
    expect(progressEmissionKey(0.1)).toBe("10");
    expect(progressEmissionKey(0.101)).toBe("10");
    expect(progressEmissionKey(0.104)).toBe("10");
    expect(progressEmissionKey(0.106)).toBe("11");
    expect(shouldEmitDownloadProgress("10", 0.104)).toBe(false);
    expect(shouldEmitDownloadProgress("10", 0.106)).toBe(true);
    expect(shouldEmitDownloadProgress(null, 0.1)).toBe(true);
  });
});
