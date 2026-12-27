import { describe, expect, it } from "vitest";

import {
  normalizeCacheMtimeMs,
  selectMediaCacheDeletions,
} from "./media-cache";

const HOUR = 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

describe("normalizeCacheMtimeMs", () => {
  it("converts seconds to milliseconds and keeps milliseconds", () => {
    expect(normalizeCacheMtimeMs(1_700_000_000)).toBe(1_700_000_000_000);
    expect(normalizeCacheMtimeMs(1_700_000_000_000)).toBe(1_700_000_000_000);
    expect(normalizeCacheMtimeMs(null)).toBe(0);
    expect(normalizeCacheMtimeMs(-1)).toBe(0);
  });
});

describe("selectMediaCacheDeletions", () => {
  it("deletes files older than the age window", () => {
    const now = NOW;
    const deleted = selectMediaCacheDeletions(
      [
        { uri: "old", modificationTime: now - 2 * HOUR, sizeBytes: 10 },
        { uri: "fresh", modificationTime: now - 1 * HOUR, sizeBytes: 10 },
      ],
      { now, maxAgeMs: HOUR, maxBytes: 1_000, maxFiles: 10 },
    );
    expect(deleted).toEqual(["old"]);
  });

  it("drops the oldest files when the byte cap is exceeded", () => {
    const now = NOW;
    const deleted = selectMediaCacheDeletions(
      [
        { uri: "a", modificationTime: now - 3 * HOUR, sizeBytes: 60 },
        { uri: "b", modificationTime: now - 2 * HOUR, sizeBytes: 60 },
        { uri: "c", modificationTime: now - 1 * HOUR, sizeBytes: 60 },
      ],
      { now, maxAgeMs: 24 * HOUR, maxBytes: 100, maxFiles: 10 },
    );
    expect(deleted).toEqual(["a", "b"]);
  });

  it("drops the oldest files when the file count cap is exceeded", () => {
    const now = NOW;
    const deleted = selectMediaCacheDeletions(
      [
        { uri: "a", modificationTime: now - 3 * HOUR, sizeBytes: 1 },
        { uri: "b", modificationTime: now - 2 * HOUR, sizeBytes: 1 },
        { uri: "c", modificationTime: now - 1 * HOUR, sizeBytes: 1 },
      ],
      { now, maxAgeMs: 24 * HOUR, maxBytes: 1_000, maxFiles: 2 },
    );
    expect(deleted).toEqual(["a"]);
  });

  it("keeps everything within the limits", () => {
    const now = NOW;
    expect(
      selectMediaCacheDeletions(
        [
          { uri: "a", modificationTime: now - HOUR, sizeBytes: 10 },
          { uri: "b", modificationTime: now - HOUR, sizeBytes: 10 },
        ],
        { now, maxAgeMs: 24 * HOUR, maxBytes: 100, maxFiles: 10 },
      ),
    ).toEqual([]);
  });
});
