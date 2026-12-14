//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it, vi } from "vitest";

/**
 * `palette-custom.ts` is pure (no file system, no React Native), so this file
 * needs no device: it tests the four-colour contract the editor writes and the
 * derivation every other token comes from. `palettes.ts` is imported only for
 * the stock seeds, so its native module is kept inert.
 */

vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    constructor(_directory: string, _name: string) {}
    get exists() {
      return false;
    }
    textSync() {
      throw new Error("missing");
    }
    writeSync() {}
  },
}));

import {
  adjustCustomColor,
  customChoiceFrom,
  customColors,
  customScheme,
  CUSTOM_LINE_PREFIX,
  deriveCustomPalette,
  encodeCustomPalette,
  isHexColor,
  parseCustomPalette,
  rotateHue,
  toneStep,
  TONE_STEPS,
  type CustomPaletteChoice,
} from "./palette-custom";
import { PALETTES, paletteById } from "./palettes";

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

function expectReadable(label: string, ink: string, fill: string): void {
  expect(contrast(ink, fill), `${label}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(
    4.5,
  );
}

const CUSTOM: CustomPaletteChoice = {
  base: "graphite",
  colors: {
    ground: "#141312",
    surface: "#1A1917",
    ink: "#F2EDE4",
    accent: "#D9A441",
  },
};

describe("custom palette line", () => {
  it("round-trips through the one stored line", () => {
    const encoded = encodeCustomPalette(CUSTOM);
    expect(encoded.startsWith(CUSTOM_LINE_PREFIX)).toBe(true);
    expect(parseCustomPalette(encoded)).toEqual(CUSTOM);

    // The file is hand-editable; lowercase is normalised, not rejected.
    expect(
      parseCustomPalette("custom|moss|#101512|#161d18|#ecf2e9|#93c7a1")
        ?.colors.ground,
    ).toBe("#101512");
  });

  it("refuses a half-written line instead of painting half a palette", () => {
    expect(parseCustomPalette("custom")).toBeNull();
    expect(parseCustomPalette("custom|graphite|#141312")).toBeNull();
    expect(parseCustomPalette("custom|myspace|#141312|#1A1917|#F2EDE4|#D9A441")).toBeNull();
    expect(parseCustomPalette("custom|graphite|nope|#1A1917|#F2EDE4|#D9A441")).toBeNull();
    expect(parseCustomPalette("moss")).toBeNull();
    expect(isHexColor("#12345")).toBe(false);
  });

  it("seeds from a stock palette's four key roles", () => {
    const moss = paletteById("moss");
    const choice = customChoiceFrom(moss);
    expect(choice.base).toBe("moss");
    expect(choice.colors).toEqual({
      ground: moss.colors.ground,
      surface: moss.colors.surface,
      ink: moss.colors.text,
      accent: moss.colors.accent,
    });
  });
});

describe("derivation", () => {
  it("keeps every ink readable whatever four colours were chosen", () => {
    const palettes: CustomPaletteChoice[] = [
      CUSTOM,
      customChoiceFrom(paletteById("moss")),
      customChoiceFrom(paletteById("clay")),
      {
        base: "graphite",
        colors: {
          ground: "#EFEAE2",
          surface: "#FFFFFF",
          ink: "#111B21",
          accent: "#25D366",
        },
      },
      {
        /* A deliberately bad seed: dark grey ink on a near-black ground. The
         * derivation has to push it, not honour it. */
        base: "cobalt",
        colors: {
          ground: "#0A0A0A",
          surface: "#0E0E0E",
          ink: "#1A1A1A",
          accent: "#262626",
        },
      },
    ];
    for (const choice of palettes) {
      const colors = customColors(choice);
      expectReadable(`${choice.colors.ground} body`, colors.text, colors.ground);
      expectReadable("bubble in", colors.bubbleInText, colors.bubbleIn);
      expectReadable("bubble out", colors.bubbleOutText, colors.bubbleOut);
      expectReadable("link in", colors.link, colors.bubbleIn);
      expectReadable("link out", colors.linkOut ?? colors.link, colors.bubbleOut);
      expectReadable("meta in", colors.meta, colors.bubbleIn);
      expectReadable("meta out", colors.metaOut ?? colors.meta, colors.bubbleOut);
      expectReadable("badge", colors.accentInk, colors.accent);
    }
  });

  it("puts the wall on the ground and the inbox list on the surface", () => {
    const colors = customColors(CUSTOM);
    expect(colors.ground).toBe(CUSTOM.colors.ground);
    expect(colors.surface).toBe(CUSTOM.colors.surface);
    expect(colors.wall).toBe(colors.ground);
    expect(colors.list).toBe(colors.surface);
  });

  it("reads its scheme from the ground it was given", () => {
    expect(customScheme("#141312")).toBe("dark");
    expect(customScheme("#EFEAE2")).toBe("light");
    expect(deriveCustomPalette(CUSTOM).scheme).toBe("dark");
    expect(
      deriveCustomPalette({
        base: "graphite",
        colors: { ...CUSTOM.colors, ground: "#FFFFFF" },
      }).scheme,
    ).toBe("light");
  });
});

describe("the editor's steppers", () => {
  it("walks a tone ladder and clamps", () => {
    expect(toneStep("#808080", 0)).toBe("#808080");
    expect(toneStep("#808080", 1)).not.toBe("#808080");
    expect(toneStep("#808080", 99)).toBe(toneStep("#808080", TONE_STEPS));
    expect(toneStep("#808080", -99)).toBe(toneStep("#808080", -TONE_STEPS));
    // + goes toward white, − toward black.
    expect(luminance(toneStep("#808080", 1))).toBeGreaterThan(
      luminance("#808080"),
    );
    expect(luminance(toneStep("#808080", -1))).toBeLessThan(
      luminance("#808080"),
    );
  });

  it("rotates only the accent's hue", () => {
    const accent = "#D9A441";
    expect(rotateHue(accent, 12)).not.toBe(accent);
    expect(rotateHue(accent, 360)).toBe(accent.toUpperCase());
    expect(isHexColor(rotateHue(accent, -12))).toBe(true);
    expect(adjustCustomColor("accent", accent, 1)).toBe(rotateHue(accent, 12));
    expect(adjustCustomColor("ground", "#808080", 1)).toBe(
      toneStep("#808080", 1),
    );
  });

  it("returns the input unchanged for an invalid colour", () => {
    expect(toneStep("not-a-colour", 1)).toBe("not-a-colour");
    expect(rotateHue("not-a-colour", 12)).toBe("not-a-colour");
  });
});

it("does not reuse a stock palette's id", () => {
  const ids = PALETTES.map((palette) => palette.id);
  expect(ids).not.toContain("custom");
  expect(deriveCustomPalette(CUSTOM).id).toBe("custom");
});
