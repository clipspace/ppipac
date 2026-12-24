import { describe, expect, it } from "vitest";

import {
  compositeOverlay,
  m3,
  m3Colors,
  m3Elevation,
  m3Overlays,
  m3Shape,
  m3State,
  m3TypeScale,
  withAlpha,
  type M3Scheme,
} from "./m3";

const SCHEMES: readonly M3Scheme[] = ["light", "dark"];

function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((index) => {
    const channel = Number.parseInt(value.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return (
    0.2126 * (channels[0] as number) +
    0.7152 * (channels[1] as number) +
    0.0722 * (channels[2] as number)
  );
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high as number) + 0.05) / ((low as number) + 0.05);
}

describe("M3 baseline color tokens", () => {
  it("matches the light table exactly (Material Web v0.192 baseline)", () => {
    expect(m3Colors.light).toEqual({
      primary: "#6750A4",
      onPrimary: "#FFFFFF",
      primaryContainer: "#EADDFF",
      onPrimaryContainer: "#21005D",
      secondary: "#625B71",
      onSecondary: "#FFFFFF",
      secondaryContainer: "#E8DEF8",
      onSecondaryContainer: "#1D192B",
      tertiary: "#7D5260",
      onTertiary: "#FFFFFF",
      tertiaryContainer: "#FFD8E4",
      onTertiaryContainer: "#31111D",
      error: "#B3261E",
      onError: "#FFFFFF",
      errorContainer: "#F9DEDC",
      onErrorContainer: "#410E0B",
      surface: "#FEF7FF",
      onSurface: "#1D1B20",
      surfaceVariant: "#E7E0EC",
      onSurfaceVariant: "#49454F",
      outline: "#79747E",
      outlineVariant: "#CAC4D0",
      scrim: "#000000",
      inverseSurface: "#322F35",
      inverseOnSurface: "#F5EFF7",
      inversePrimary: "#D0BCFF",
      surfaceDim: "#DED8E1",
      surfaceBright: "#FEF7FF",
      surfaceContainerLowest: "#FFFFFF",
      surfaceContainerLow: "#F7F2FA",
      surfaceContainer: "#F3EDF7",
      surfaceContainerHigh: "#ECE6F0",
      surfaceContainerHighest: "#E6E0E9",
      shadow: "#000000",
      surfaceTint: "#6750A4",
      background: "#FEF7FF",
      onBackground: "#1D1B20",
    });
  });

  it("matches the dark table exactly", () => {
    expect(m3Colors.dark).toEqual({
      primary: "#D0BCFF",
      onPrimary: "#381E72",
      primaryContainer: "#4F378B",
      onPrimaryContainer: "#EADDFF",
      secondary: "#CCC2DC",
      onSecondary: "#332D41",
      secondaryContainer: "#4A4458",
      onSecondaryContainer: "#E8DEF8",
      tertiary: "#EFB8C8",
      onTertiary: "#492532",
      tertiaryContainer: "#633B48",
      onTertiaryContainer: "#FFD8E4",
      error: "#F2B8B5",
      onError: "#601410",
      errorContainer: "#8C1D18",
      onErrorContainer: "#F9DEDC",
      surface: "#141218",
      onSurface: "#E6E0E9",
      surfaceVariant: "#49454F",
      onSurfaceVariant: "#CAC4D0",
      outline: "#938F99",
      outlineVariant: "#49454F",
      scrim: "#000000",
      inverseSurface: "#E6E0E9",
      inverseOnSurface: "#322F35",
      inversePrimary: "#6750A4",
      surfaceDim: "#141218",
      surfaceBright: "#3B383E",
      surfaceContainerLowest: "#0F0D13",
      surfaceContainerLow: "#1D1B20",
      surfaceContainer: "#211F26",
      surfaceContainerHigh: "#2B2930",
      surfaceContainerHighest: "#36343B",
      shadow: "#000000",
      surfaceTint: "#D0BCFF",
      background: "#141218",
      onBackground: "#E6E0E9",
    });
  });

  it("aliases background/onBackground to surface/onSurface", () => {
    for (const scheme of SCHEMES) {
      const c = m3(scheme);
      expect(c.background).toBe(c.surface);
      expect(c.onBackground).toBe(c.onSurface);
      expect(c.surfaceTint).toBe(c.primary);
    }
  });

  it("matches the elevation overlay composited hexes", () => {
    expect(
      m3Overlays.map(({ level, dp, opacity }) => ({ level, dp, opacity })),
    ).toEqual([
      { level: 0, dp: 0, opacity: 0 },
      { level: 1, dp: 1, opacity: 0.05 },
      { level: 2, dp: 3, opacity: 0.08 },
      { level: 3, dp: 6, opacity: 0.11 },
      { level: 4, dp: 8, opacity: 0.12 },
      { level: 5, dp: 12, opacity: 0.14 },
    ]);
    for (const overlay of m3Overlays) {
      for (const scheme of SCHEMES) {
        const c = m3(scheme);
        expect(
          compositeOverlay(c.surface, c.surfaceTint, overlay.opacity),
          `${scheme} level ${overlay.level}`,
        ).toBe(scheme === "light" ? overlay.light : overlay.dark);
      }
    }
  });
});

describe("M3 contrast (WCAG AA)", () => {
  const textPairs: ReadonlyArray<readonly [string, string]> = [
    ["onPrimary", "primary"],
    ["onPrimaryContainer", "primaryContainer"],
    ["onSecondaryContainer", "secondaryContainer"],
    ["onTertiaryContainer", "tertiaryContainer"],
    ["onError", "error"],
    ["onErrorContainer", "errorContainer"],
    ["onSurface", "surface"],
    ["onSurface", "surfaceContainerLow"],
    ["onSurface", "surfaceContainer"],
    ["onSurface", "surfaceContainerHigh"],
    ["onSurface", "surfaceContainerHighest"],
    ["onSurfaceVariant", "surface"],
    ["onSurfaceVariant", "surfaceContainerHigh"],
    ["onSurfaceVariant", "surfaceContainerHighest"],
    ["inverseOnSurface", "inverseSurface"],
  ];

  it("clears 4.5:1 for every required text pair in both schemes", () => {
    for (const scheme of SCHEMES) {
      const c = m3(scheme) as unknown as Record<string, string>;
      for (const [ink, fill] of textPairs) {
        expect(
          contrast(c[ink]!, c[fill]!),
          `${scheme}: ${ink} on ${fill}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("clears 3:1 for outlines/icons and 4.5:1 for primary links", () => {
    for (const scheme of SCHEMES) {
      const c = m3(scheme);
      expect(contrast(c.outline, c.surface)).toBeGreaterThanOrEqual(3);
      expect(contrast(c.primary, c.surface)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("M3 typography, shape, state and elevation tokens", () => {
  it("matches the type scale table", () => {
    expect(m3TypeScale).toEqual({
      displayLarge: { size: 57, lineHeight: 64, weight: 400, letterSpacing: -0.25 },
      displayMedium: { size: 45, lineHeight: 52, weight: 400, letterSpacing: 0 },
      displaySmall: { size: 36, lineHeight: 44, weight: 400, letterSpacing: 0 },
      headlineLarge: { size: 32, lineHeight: 40, weight: 400, letterSpacing: 0 },
      headlineMedium: { size: 28, lineHeight: 36, weight: 400, letterSpacing: 0 },
      headlineSmall: { size: 24, lineHeight: 32, weight: 400, letterSpacing: 0 },
      titleLarge: { size: 22, lineHeight: 28, weight: 400, letterSpacing: 0 },
      titleMedium: { size: 16, lineHeight: 24, weight: 500, letterSpacing: 0.15 },
      titleSmall: { size: 14, lineHeight: 20, weight: 500, letterSpacing: 0.1 },
      bodyLarge: { size: 16, lineHeight: 24, weight: 400, letterSpacing: 0.5 },
      bodyMedium: { size: 14, lineHeight: 20, weight: 400, letterSpacing: 0.25 },
      bodySmall: { size: 12, lineHeight: 16, weight: 400, letterSpacing: 0.4 },
      labelLarge: { size: 14, lineHeight: 20, weight: 500, letterSpacing: 0.1 },
      labelMedium: { size: 12, lineHeight: 16, weight: 500, letterSpacing: 0.5 },
      labelSmall: { size: 11, lineHeight: 16, weight: 500, letterSpacing: 0.5 },
    });
  });

  it("uses the M3 shape ladder", () => {
    expect(m3Shape).toMatchObject({
      none: 0,
      extraSmall: 4,
      small: 8,
      medium: 12,
      large: 16,
      extraLarge: 28,
      full: 9999,
      checkbox: 2,
    });
  });

  it("uses the locked state layer opacities", () => {
    expect(m3State.hover).toBe(0.08);
    expect(m3State.focus).toBe(0.1);
    expect(m3State.pressed).toBe(0.1);
    expect(m3State.dragged).toBe(0.16);
    expect(m3State.disabledContent).toBe(0.38);
    expect(m3State.disabledContainer).toBe(0.12);
    expect(m3State.ripplePressed).toBe(0.1);
    expect(m3State.scrim).toBe(0.32);
    expect(m3State.focusRingWidth).toBe(2);
  });

  it("has elevation levels 0–5 with the spec shadow presets", () => {
    expect(m3Elevation.map((entry) => [entry.level, entry.dp, entry.overlayOpacity])).toEqual([
      [0, 0, 0],
      [1, 1, 0.05],
      [2, 3, 0.08],
      [3, 6, 0.11],
      [4, 8, 0.12],
      [5, 12, 0.14],
    ]);
    expect(m3Elevation[0]?.shadow).toBe("none");
    expect(m3Elevation[3]?.shadow).toBe(
      "0 1px 3px rgba(0,0,0,.30), 0 4px 8px 3px rgba(0,0,0,.15)",
    );
  });

  it("formats alpha variants from token hexes", () => {
    expect(withAlpha("#000000", 0.32)).toBe("#00000052");
    expect(withAlpha("transparent", 0.5)).toBe("transparent");
  });
});
