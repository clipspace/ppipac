//Co-created by ai DeepSeek V4.1 Flash 1017

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  APPEARANCE_CSS_VARS,
  APPEARANCE_MODES,
  APPEARANCE_PRESETS,
  APPEARANCE_SCHEMES,
  APPEARANCE_STORAGE_KEY,
  APPEARANCE_SCHEME_STORAGE_KEY,
  appearanceAttributes,
  appearanceBootScript,
  appearanceCssVariables,
  appearancePreview,
  appearanceThemeColor,
  appearanceTokens,
  DEFAULT_APPEARANCE,
  DEFAULT_SCHEME,
  isAppearanceMode,
  isAppearanceScheme,
  resolveAppearance,
  resolveAppearanceScheme,
  type AppearanceTokenName,
} from "./appearance";

const TOKEN_NAMES = Object.keys(APPEARANCE_CSS_VARS) as AppearanceTokenName[];

function luminance(hex: string): number {
  let value = hex.replace("#", "");
  // 8-digit values carry alpha; contrast is about the colour itself.
  if (value.length === 8) value = value.slice(0, 6);
  const channels = [0, 2, 4].map((index) => {
    const channel = Number.parseInt(value.slice(index, index + 2), 16) / 255;
    return channel <= 0.03928
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(foreground: string, background: string): number {
  const [lighter, darker] = [
    luminance(foreground),
    luminance(background),
  ].sort((a, b) => b - a) as [number, number];
  return (lighter + 0.05) / (darker + 0.05);
}

describe("appearance fallback", () => {
  it("keeps the four stable ids", () => {
    expect([...APPEARANCE_MODES]).toEqual([
      "ppipac",
      "whatsapp",
      "beeper",
      "instagram",
    ]);
  });

  it("falls back to the house look for anything unknown", () => {
    for (const input of [
      null,
      undefined,
      42,
      {},
      [],
      "",
      "   ",
      "signal",
      "discord",
      "__proto__",
    ]) {
      expect(resolveAppearance(input)).toBe(DEFAULT_APPEARANCE);
    }
  });

  it("normalizes case, whitespace and the older aliases", () => {
    expect(resolveAppearance(" WhatsApp ")).toBe("whatsapp");
    expect(resolveAppearance("BEEPER")).toBe("beeper");
    expect(resolveAppearance("wa")).toBe("whatsapp");
    expect(resolveAppearance("ig")).toBe("instagram");
    expect(resolveAppearance("instagram-dm")).toBe("instagram");
  });

  it("falls back to dark for an unknown scheme", () => {
    for (const input of [null, undefined, 7, "sepia", "auto"]) {
      expect(resolveAppearanceScheme(input)).toBe(DEFAULT_SCHEME);
    }
    expect(resolveAppearanceScheme("LIGHT")).toBe("light");
    expect(resolveAppearanceScheme("night")).toBe("dark");
    expect(resolveAppearanceScheme("day")).toBe("light");
  });

  it("narrows strings through the guards", () => {
    expect(isAppearanceMode("beeper")).toBe(true);
    expect(isAppearanceMode("Beeper")).toBe(false);
    expect(isAppearanceMode(null)).toBe(false);
    expect(isAppearanceScheme("light")).toBe(true);
    expect(isAppearanceScheme("lighter")).toBe(false);
  });
});

describe("appearance registry", () => {
  it("lists each mode exactly once with a label and a note key", () => {
    expect(APPEARANCE_PRESETS.map((preset) => preset.id)).toEqual([
      ...APPEARANCE_MODES,
    ]);
    for (const preset of APPEARANCE_PRESETS) {
      expect(preset.label.trim()).not.toBe("");
      expect(preset.noteKey.startsWith("appearance.note.")).toBe(true);
      expect(preset.palettes.dark).toBeTruthy();
      expect(preset.palettes.light).toBeTruthy();
    }
  });

  it("defines every token in every mode and scheme as a colour", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = appearanceTokens(mode, scheme);
        for (const name of TOKEN_NAMES) {
          const value = tokens[name];
          expect(value, `${mode}/${scheme} ${name}`).toMatch(
            /^#[0-9a-fA-F]{6,8}$/,
          );
        }
      }
    }
  });

  it("keeps the interface readable in both schemes of every mode", () => {
    // Any pair listed here is a real foreground/background pairing in the
    // shell: body text, secondary text in rows and menus, accent text, a
    // filled accent control's label, and error text on paper and dialogs.
    const pairs = [
      ["ink", "paper", 7],
      ["ink", "paperSunk", 4.5],
      ["ink", "paperRaised", 4.5],
      ["ink", "wash", 4.5],
      ["moss", "paper", 4.5],
      ["moss", "paperSunk", 4.5],
      ["moss", "paperRaised", 4.5],
      ["moss", "wash", 4.5],
      ["signal", "paper", 4.5],
      ["signal", "paperSunk", 4.5],
      ["signal", "paperRaised", 4.5],
      ["paper", "signal", 4.5],
      ["danger", "paper", 4.5],
      ["danger", "paperSunk", 4.5],
      ["danger", "paperRaised", 4.5],
      ["paper", "danger", 4.5],
    ] as const;

    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = appearanceTokens(mode, scheme);
        const label = `${mode}/${scheme}`;
        for (const [foreground, background, minimum] of pairs) {
          expect(
            contrast(tokens[foreground], tokens[background]),
            `${label} ${foreground}/${background}`,
          ).toBeGreaterThanOrEqual(minimum);
        }
        expect(contrast(tokens.spineInk, tokens.spine), label).toBeGreaterThanOrEqual(7);
        expect(contrast(tokens.spineSoft, tokens.spine), label).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens.spineSignal, tokens.spine), label).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens.bubbleInInk, tokens.bubbleIn), label).toBeGreaterThanOrEqual(4.5);
        expect(contrast(tokens.bubbleOutInk, tokens.bubbleOut), label).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("keeps timestamps and meta text legible on each bubble", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = appearanceTokens(mode, scheme);
        const label = `${mode}/${scheme}`;
        expect(contrast(tokens.bubbleInSoft, tokens.bubbleIn), label).toBeGreaterThanOrEqual(3);
        expect(contrast(tokens.bubbleOutSoft, tokens.bubbleOut), label).toBeGreaterThanOrEqual(3);
      }
    }
  });

  it("never leaves white text on a white bubble", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = appearanceTokens(mode, scheme);
        for (const [ink, surface] of [
          [tokens.bubbleInInk, tokens.bubbleIn],
          [tokens.bubbleOutInk, tokens.bubbleOut],
        ] as const) {
          expect(ink.toLowerCase()).not.toBe(surface.toLowerCase());
        }
      }
    }
  });
});

describe("appearance wiring", () => {
  it("maps every token to exactly one CSS custom property", () => {
    const variables = Object.values(APPEARANCE_CSS_VARS);
    expect(new Set(variables).size).toBe(TOKEN_NAMES.length);
    const css = appearanceCssVariables("whatsapp", "light");
    expect(Object.keys(css).sort()).toEqual([...variables].sort());
    expect(css["--color-paper"]).toBe(appearanceTokens("whatsapp", "light").paper);
  });

  it("sets both data attributes for the boot script and the provider", () => {
    expect(appearanceAttributes("instagram", "light")).toEqual({
      "data-appearance": "instagram",
      "data-appearance-scheme": "light",
    });
  });

  it("uses the sidebar colour for the browser chrome", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        expect(appearanceThemeColor(mode, scheme)).toBe(
          appearanceTokens(mode, scheme).paperSunk,
        );
      }
    }
  });

  it("previews the real bubble colours", () => {
    const preview = appearancePreview("whatsapp", "light");
    expect(preview.incoming.background).toBe("#ffffff");
    expect(preview.outgoing.background).toBe("#d9fdd3");
  });

  it("boots from localStorage before paint with the same keys", () => {
    const script = appearanceBootScript();
    expect(script).toContain(APPEARANCE_STORAGE_KEY);
    expect(script).toContain(APPEARANCE_SCHEME_STORAGE_KEY);
    expect(script).toContain(JSON.stringify(APPEARANCE_MODES));
    expect(script).toContain("setAttribute");
    expect(script.startsWith("(function(){")).toBe(true);
    // It must never throw and block the page.
    expect(script).toContain("catch");
  });
});

describe("globals.css follows the registry", () => {
  const css = readFileSync(
    fileURLToPath(new URL("../app/globals.css", import.meta.url)),
    "utf8",
  );
  const blocks = new Map<string, Record<string, string>>();
  const blockPattern =
    /html\[data-appearance="([a-z]+)"\]\[data-appearance-scheme="([a-z]+)"\]\s*\{([^}]*)\}/g;
  for (const match of css.matchAll(blockPattern)) {
    const [, mode = "", scheme = "", body = ""] = match;
    const values: Record<string, string> = {};
    for (const declaration of body.matchAll(/(--[a-z-]+):\s*([^;]+);/g)) {
      const [, name = "", value = ""] = declaration;
      values[name] = value.trim();
    }
    blocks.set(`${mode}/${scheme}`, values);
  }

  it("declares all four modes in both schemes", () => {
    expect(blocks.size).toBe(APPEARANCE_MODES.length * APPEARANCE_SCHEMES.length);
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        expect(blocks.has(`${mode}/${scheme}`), `${mode}/${scheme}`).toBe(true);
      }
    }
  });

  it("uses exactly the registry values for every token", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const declared = blocks.get(`${mode}/${scheme}`);
        expect(declared, `${mode}/${scheme}`).toBeTruthy();
        const tokens = appearanceTokens(mode, scheme);
        for (const name of TOKEN_NAMES) {
          const cssVariable = APPEARANCE_CSS_VARS[name];
          expect(
            declared?.[cssVariable]?.toLowerCase(),
            `${mode}/${scheme} ${cssVariable}`,
          ).toBe(tokens[name].toLowerCase());
        }
      }
    }
  });
});
