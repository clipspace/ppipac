import { describe, expect, it } from "vitest";

import {
  contrastRatio,
  cssColorToHex,
  mixColors,
  readableAcross,
  readableOn,
  relativeLuminance,
  schemePalette,
  type Palette,
} from "./palette-color";
import { paletteById } from "./palettes";

describe("palette colour maths", () => {
  it("mixes in sRGB and clamps the amount", () => {
    expect(mixColors("#000000", "#FFFFFF", 0.5)).toBe("#808080");
    expect(mixColors("#000000", "#FFFFFF", 0)).toBe("#000000");
    expect(mixColors("#000000", "#FFFFFF", 1)).toBe("#FFFFFF");
    expect(mixColors("#000000", "#FFFFFF", -4)).toBe("#000000");
    expect(mixColors("#FFFFFF", "#000000", 9)).toBe("#000000");
    expect(mixColors("#123456", "#ABCDEF", 0.25)).toBe("#385A7C");
  });

  it("validates hex colours and ignores alpha for luminance", () => {
    expect(relativeLuminance("#000000")).toBe(0);
    expect(relativeLuminance("#FFFFFF")).toBeCloseTo(1, 6);
    expect(relativeLuminance("#FFFFFF80")).toBeCloseTo(1, 6);
    expect(() => relativeLuminance("#fff")).toThrow();
    expect(() => relativeLuminance("#1234567")).toThrow();
    expect(() => relativeLuminance("#12345G")).toThrow();
    expect(() => mixColors("#123456", "red", 0.5)).toThrow();
  });

  it("computes WCAG contrast and readable inks", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#FFFFFF", "#000000")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#777777")).toBeCloseTo(1, 5);

    expect(readableOn("#FFFFFF", "#000000")).toBe("#FFFFFF");
    expect(readableOn("#111111", "#000000")).not.toBe("#111111");
    expect(contrastRatio(readableOn("#111111", "#000000"), "#000000")).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(readableOn("#EEEEEE", "#FFFFFF"), "#FFFFFF")).toBeGreaterThanOrEqual(
      4.5,
    );
    expect(contrastRatio(readableOn("#808080", "#808080", 3), "#808080")).toBeGreaterThanOrEqual(
      3,
    );
    expect(readableOn("#808080", "#808080", 1)).toBe("#808080");
  });

  it("pushes one ink across several surfaces, including opposite pairs", () => {
    expect(readableAcross("#FFFFFF", [])).toBe("#FFFFFF");
    expect(readableAcross("#FFFFFF", ["#000000"])).toBe("#FFFFFF");
    const across = readableAcross("#CCCCCC", ["#000000", "#FFFFFF"]);
    expect(contrastRatio(across, "#000000")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(across, "#FFFFFF")).toBeGreaterThanOrEqual(4.5);
    const warm = readableAcross("#FF8800", ["#101820", "#1B2630"]);
    for (const surface of ["#101820", "#1B2630"]) {
      expect(contrastRatio(warm, surface)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("converts css colours for token storage", () => {
    expect(cssColorToHex("#abcdef")).toBe("#ABCDEF");
    expect(cssColorToHex("#abcdef80")).toBe("#ABCDEF80");
    expect(cssColorToHex("rgb(8, 7, 6)")).toBe("#080706");
    expect(cssColorToHex("rgba(8,7,6,0.72)")).toBe("#080706B8");
    expect(cssColorToHex("rgba(20,19,18,0.45)")).toBe("#14131273");
    expect(cssColorToHex("rgba(255, 0, 0, 0)")).toBe("#FF000000");
    expect(cssColorToHex("not a colour")).toBe("#000000");
  });
});

describe("scheme palette mirroring", () => {
  it("returns an in-scheme palette untouched", () => {
    const graphite = paletteById("graphite");
    expect(schemePalette(graphite, "dark")).toBe(graphite);
  });

  it("mirrors stock palettes for the opposite scheme without mutating them", () => {
    const graphite = paletteById("graphite");
    const before = structuredClone(graphite);
    for (const palette of [graphite, paletteById("moss")]) {
      const scheme = palette.scheme === "dark" ? "light" : "dark";
      const mirrored = schemePalette(palette, scheme);
      expect(mirrored.id).toBe(palette.id);
      expect(mirrored.name).toBe(palette.name);
      expect(mirrored.note).toBe(palette.note);
      expect(mirrored.scheme).toBe(scheme);
      expect(mirrored.colors.text).not.toBe(palette.colors.text);
      expect(mirrored.colors.bubbleInText.toLowerCase()).not.toBe(
        mirrored.colors.bubbleIn.toLowerCase(),
      );
      expect(mirrored.colors.bubbleOutText.toLowerCase()).not.toBe(
        mirrored.colors.bubbleOut.toLowerCase(),
      );
      expect(
        contrastRatio(mirrored.colors.text, mirrored.colors.ground),
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(graphite).toEqual(before);
  });

  it("keeps extra palette metadata such as modeOnly", () => {
    const custom: Palette = {
      ...paletteById("moss"),
      id: "mode-only",
      scheme: "dark",
      modeOnly: true,
    };
    const mirrored = schemePalette(custom, "light");
    expect(mirrored.modeOnly).toBe(true);
    expect(mirrored.id).toBe("mode-only");
  });
});
