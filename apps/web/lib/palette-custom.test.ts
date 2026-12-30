import { describe, expect, it } from "vitest";

import {
  adjustCustomColor,
  customChoiceFrom,
  customColors,
  customScheme,
  CUSTOM_LINE_PREFIX,
  CUSTOM_PALETTE_ID,
  CUSTOM_ROLES,
  DEFAULT_CUSTOM_BASE,
  defaultCustomChoice,
  deriveCustomPalette,
  encodeCustomPalette,
  isHexColor,
  isUserPaletteId,
  parseCustomPalette,
  rotateHue,
  TONE_STEPS,
  toneStep,
  type CustomPaletteChoice,
} from "./palette-custom";
import { contrastRatio } from "./palette-color";
import { USER_PALETTES, paletteById } from "./palettes";

const CUSTOM: CustomPaletteChoice = {
  base: "graphite",
  colors: {
    ground: "#141312",
    surface: "#1A1917",
    ink: "#F2EDE4",
    accent: "#D9A441",
  },
};

function expectReadable(label: string, ink: string, fill: string): void {
  expect(contrastRatio(ink, fill), `${label}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(
    4.5,
  );
}

describe("custom palette line", () => {
  it("round-trips and normalizes case", () => {
    const encoded = encodeCustomPalette(CUSTOM);
    expect(encoded.startsWith(CUSTOM_LINE_PREFIX)).toBe(true);
    expect(parseCustomPalette(encoded)).toEqual(CUSTOM);
    expect(
      parseCustomPalette("custom|moss|#101512|#161d18|#ecf2e9|#93c7a1"),
    ).toEqual({
      base: "moss",
      colors: {
        ground: "#101512",
        surface: "#161D18",
        ink: "#ECF2E9",
        accent: "#93C7A1",
      },
    });
  });

  it("rejects half-written or malformed lines", () => {
    for (const value of [
      "custom",
      "custom|graphite",
      "custom|graphite|#141312",
      "custom|graphite|#141312|#1A1917|#F2EDE4|#D9A441|extra",
      "custom|myspace|#141312|#1A1917|#F2EDE4|#D9A441",
      "custom|graphite|nope|#1A1917|#F2EDE4|#D9A441",
      "moss",
      " mossx|graphite|#141312|#1A1917|#F2EDE4|#D9A441",
    ]) {
      expect(parseCustomPalette(value)).toBeNull();
    }
    expect(isHexColor("#12345")).toBe(false);
    expect(isHexColor("#12345678")).toBe(false);
    expect(isHexColor("#ABCDEF")).toBe(true);
    expect(isUserPaletteId("moss")).toBe(true);
    expect(isUserPaletteId("custom")).toBe(false);
  });

  it("seeds from stock palettes and defaults to graphite base", () => {
    const moss = paletteById("moss");
    expect(customChoiceFrom(moss)).toEqual({
      base: "moss",
      colors: {
        ground: moss.colors.ground,
        surface: moss.colors.surface,
        ink: moss.colors.text,
        accent: moss.colors.accent,
      },
    });
    expect(defaultCustomChoice(moss).base).toBe(DEFAULT_CUSTOM_BASE);
    expect(defaultCustomChoice(moss).colors).toEqual(
      customChoiceFrom(moss).colors,
    );
    expect(USER_PALETTES.map((palette) => palette.id)).not.toContain(
      CUSTOM_PALETTE_ID,
    );
    expect(CUSTOM_ROLES).toEqual(["ground", "surface", "ink", "accent"]);
  });
});

describe("custom palette derivation", () => {
  it("reads the scheme from ground and survives invalid input", () => {
    expect(customScheme("#141312")).toBe("dark");
    expect(customScheme("#EFEAE2")).toBe("light");
    expect(customScheme("not-a-colour")).toBe("dark");
    expect(() => customColors(CUSTOM)).not.toThrow();

    const invalid: CustomPaletteChoice = {
      base: "graphite",
      colors: {
        ground: "bogus",
        surface: "#12345",
        ink: "nope",
        accent: "transparent",
      },
    };
    const colors = customColors(invalid);
    expect(colors.ground).toBe("#141312");
    expect(colors.surface).toBe("#141312");
    expect(colors.accent).toMatch(/^#[0-9A-F]{6}$/);
    expect(deriveCustomPalette(invalid)).toMatchObject({
      id: "custom",
      scheme: "dark",
    });
  });

  it("keeps every derived ink and bubble pair readable", () => {
    const choices: CustomPaletteChoice[] = [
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
        base: "cobalt",
        colors: {
          ground: "#0A0A0A",
          surface: "#0E0E0E",
          ink: "#1A1A1A",
          accent: "#262626",
        },
      },
      {
        base: "graphite",
        colors: {
          ground: "#000000",
          surface: "#FFFFFF",
          ink: "#808080",
          accent: "#333333",
        },
      },
    ];
    for (const choice of choices) {
      const colors = customColors(choice);
      expectReadable(`${choice.colors.ground} body`, colors.text, colors.ground);
      expectReadable("muted", colors.muted, colors.ground);
      expectReadable("accent", colors.accent, colors.ground);
      expectReadable("accent on surface", colors.accent, colors.surface);
      expectReadable("accent ink", colors.accentInk, colors.accent);
      expectReadable("link in", colors.link, colors.bubbleIn);
      expectReadable("link out", colors.linkOut ?? colors.link, colors.bubbleOut);
      expectReadable("meta in", colors.meta, colors.bubbleIn);
      expectReadable("meta out", colors.metaOut ?? colors.meta, colors.bubbleOut);
      expectReadable("bubble in", colors.bubbleInText, colors.bubbleIn);
      expectReadable("bubble out", colors.bubbleOutText, colors.bubbleOut);
      expect(colors.wall).toBe(colors.ground);
      expect(colors.list).toBe(colors.surface);
    }
  });

  it("derives a light palette from a light ground", () => {
    const lightChoice: CustomPaletteChoice = {
      base: "graphite",
      colors: {
        ground: "#F5F5F5",
        surface: "#FFFFFF",
        ink: "#111111",
        accent: "#8A5D0E",
      },
    };
    const derived = deriveCustomPalette(lightChoice);
    expect(derived.scheme).toBe("light");
    expect(derived.colors.rule).toBe("#0000001F");
    expect(derived.colors.sunk).not.toBe(customColors(CUSTOM).sunk);
    expectReadable("light body", derived.colors.text, derived.colors.ground);
  });
});

describe("custom palette steppers", () => {
  it("walks a clamped tone ladder for surfaces", () => {
    expect(toneStep("#808080", 0)).toBe("#808080");
    expect(toneStep("#808080", 1)).not.toBe("#808080");
    expect(toneStep("#808080", 99)).toBe(toneStep("#808080", TONE_STEPS));
    expect(toneStep("#808080", -99)).toBe(toneStep("#808080", -TONE_STEPS));
    expect(rotateHue("#808080", 12)).toBe("#808080");
    expect(toneStep("not-a-colour", 1)).toBe("not-a-colour");
  });

  it("rotates accent hue only and keeps a full turn identical", () => {
    const accent = "#D9A441";
    expect(rotateHue(accent, 360)).toBe(accent);
    expect(rotateHue(accent.toLowerCase(), 360)).toBe(accent);
    expect(rotateHue(accent, 12)).not.toBe(accent);
    expect(isHexColor(rotateHue(accent, -12))).toBe(true);
    expect(adjustCustomColor("accent", accent, 1)).toBe(rotateHue(accent, 12));
    expect(adjustCustomColor("ground", "#808080", 1)).toBe(
      toneStep("#808080", 1),
    );
    expect(adjustCustomColor("ink", "#808080", -1)).toBe(
      toneStep("#808080", -1),
    );
    expect(adjustCustomColor("accent", "not-a-colour", 1)).toBe(
      "not-a-colour",
    );
  });
});
