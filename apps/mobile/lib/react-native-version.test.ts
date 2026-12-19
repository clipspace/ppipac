import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

/**
 * Android 15/16 line breaking: React Native 0.88.1 measured <Text> on glyph
 * advances but the native ReactTextView drew with bounds-based breaking. For
 * fonts whose ink overhangs its advance (Instrument Sans included), a line
 * that fit at measure time wrapped at draw time and the wrapped line landed
 * outside the measured height, so the last word was never painted. That is
 * how "já ho znám ze školy" rendered as "já ho znám ze" even though the
 * database held the whole sentence.
 *
 * React Native 0.88.2 (dcdb52bc80) disables bounds-based breaking on
 * ReactTextView so drawing matches measurement. Keep the dependency on or
 * above that patch; it is a native fix, so a JS OTA alone cannot carry it.
 */
const mobileRoot = decodeURIComponent(new URL("../", import.meta.url).pathname);

function numeric(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

function atLeast(version: string, floor: string): boolean {
  const left = numeric(version);
  const right = numeric(floor);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta > 0;
  }
  return true;
}

describe("React Native Android text line-breaking fix", () => {
  const manifest = JSON.parse(
    readFileSync(`${mobileRoot}package.json`, "utf8"),
  ) as {
    dependencies: Record<string, string>;
    expo?: { install?: { exclude?: string[] } };
  };

  it("stays on react-native 0.88.2 or newer", () => {
    const version = manifest.dependencies["react-native"] ?? "";
    expect(version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(atLeast(version, "0.88.2")).toBe(true);
  });

  it("is pinned deliberately so expo install does not downgrade it", () => {
    expect(manifest.expo?.install?.exclude).toContain("react-native");
  });
});
