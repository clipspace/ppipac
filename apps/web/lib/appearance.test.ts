//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  APPEARANCE_CSS_VARS,
  APPEARANCE_MODES,
  APPEARANCE_PRESETS,
  APPEARANCE_PREVIEW_GEOMETRY,
  APPEARANCE_SCHEMES,
  APPEARANCE_SCHEME_STORAGE_KEY,
  APPEARANCE_STORAGE_KEY,
  LEGACY_APPEARANCE_SCHEME_STORAGE_KEY,
  LEGACY_APPEARANCE_STORAGE_KEY,
  MOBILE_MODE_PALETTE_IDS,
  SCHEME_PREFERENCES,
  YORD_APP_FONTS,
  YORD_DARK,
  YORD_LIGHT,
  appearanceAttributes,
  appearanceBootScript,
  appearanceCssVariables,
  appearanceExtraAttributes,
  appearanceMobilePaletteId,
  appearanceOwnsBackground,
  appearanceOverridesPalette,
  appearancePreview,
  appearancePreviewGeometry,
  appearanceThemeColor,
  appearanceTokens,
  contrastInkOn,
  DEFAULT_APPEARANCE,
  DEFAULT_SCHEME,
  DEFAULT_SCHEME_PREFERENCE,
  effectiveAppearanceTokens,
  isAppearanceMode,
  isAppearanceScheme,
  isSchemePreference,
  migrateStoredAppearance,
  migrateStoredSchemePreference,
  parseSchemePreference,
  resolveAppearance,
  resolveAppearanceScheme,
  resolveSchemePreference,
  tokensToCssVariables,
  type AppearanceTokenName,
  type AppearanceTokens,
} from "./appearance";
import {
  AVATAR_SHAPES,
  DEFAULT_APPEARANCE_EXTRAS,
  DEFAULT_AVATAR_SHAPE,
  APPEARANCE_EXTRAS_STORAGE_KEY,
  MAX_WALLPAPER_DATA_URL_LENGTH,
  emojiOnlyBackground,
  isAllowedWallpaper,
  isEmojiOnly,
  isPlainEmojiOnlyMessage,
  parseAppearanceExtras,
  parseAppearanceExtrasJson,
  parseAvatarShape,
  parseWallpaper,
  serializeAppearanceExtras,
} from "./appearance-choices";
import {
  CUSTOM_ROLES,
  customChoiceFrom,
  customColors,
  customScheme,
  deriveCustomPalette,
  encodeCustomPalette,
  parseCustomPalette,
  rotateHue,
  toneStep,
  type CustomPaletteChoice,
} from "./palette-custom";
import {
  CUSTOM_PALETTE_STORAGE_KEY,
  PALETTE_STORAGE_KEY,
  USER_PALETTES,
  paletteById,
  paletteForPpipac,
  parsePaletteSelection,
  type PaletteSelection,
} from "./palettes";
import { schemePalette } from "./palette-color";
import {
  customDraftAfterCancel,
  customDraftFor,
  customTilePalette,
} from "./appearance-picker-state";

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

const PALETTE_PAIRS = [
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
  ["signal", "wash", 4.5],
  ["paper", "signal", 4.5],
  ["signal", "bubbleIn", 4.5],
  ["signal", "bubbleOut", 4.5],
  ["danger", "paper", 4.5],
  ["danger", "paperSunk", 4.5],
  ["danger", "paperRaised", 4.5],
  ["danger", "wash", 4.5],
  ["paper", "danger", 4.5],
] as const;

function expectReadableTokens(
  tokens: AppearanceTokens,
  label: string,
  relaxInkOnPaper = false,
): void {
  for (const [foreground, background, minimum] of PALETTE_PAIRS) {
    const required =
      relaxInkOnPaper && foreground === "ink" && background === "paper"
        ? 4.5
        : minimum;
    expect(
      contrast(tokens[foreground], tokens[background]),
      `${label} ${foreground}/${background}`,
    ).toBeGreaterThanOrEqual(required);
  }
  expect(contrast(tokens.spineInk, tokens.spine), label).toBeGreaterThanOrEqual(
    relaxInkOnPaper ? 4.5 : 7,
  );
  expect(
    contrast(tokens.spineSoft, tokens.spine),
    label,
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(tokens.spineSignal, tokens.spine),
    label,
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(tokens.bubbleInInk, tokens.bubbleIn),
    label,
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(tokens.bubbleOutInk, tokens.bubbleOut),
    label,
  ).toBeGreaterThanOrEqual(4.5);
  expect(
    contrast(tokens.bubbleInSoft, tokens.bubbleIn),
    label,
  ).toBeGreaterThanOrEqual(3);
  expect(
    contrast(tokens.bubbleOutSoft, tokens.bubbleOut),
    label,
  ).toBeGreaterThanOrEqual(3);
}

function runBootScript(
  initial: Record<string, string>,
  systemLight = false,
  options: {
    meta?: { content: string } | null;
    storageThrows?: boolean;
    initialStyle?: Record<string, string>;
  } = {},
): {
  attrs: Record<string, string>;
  storage: Record<string, string>;
  meta: { content: string } | null;
  style: Record<string, string>;
} {
  const storage: Record<string, string> = { ...initial };
  const attrs: Record<string, string> = {};
  const style: Record<string, string> = { ...(options.initialStyle ?? {}) };
  const meta = options.meta === undefined ? null : options.meta;
  const document = {
    documentElement: {
      setAttribute(name: string, value: string) {
        attrs[name] = value;
      },
      removeAttribute(name: string) {
        delete attrs[name];
      },
      style: {
        setProperty(name: string, value: string) {
          style[name] = value;
        },
        removeProperty(name: string) {
          delete style[name];
        },
        getPropertyValue(name: string) {
          return style[name] ?? "";
        },
      },
    },
    querySelector(selector: string) {
      return selector === 'meta[name="theme-color"]' ? meta : null;
    },
  };
  const window = {
    localStorage: {
      getItem(key: string) {
        if (options.storageThrows) throw new Error("blocked");
        return Object.prototype.hasOwnProperty.call(storage, key)
          ? storage[key]!
          : null;
      },
      setItem(key: string, value: string) {
        if (options.storageThrows) throw new Error("full");
        storage[key] = value;
      },
      removeItem(key: string) {
        if (options.storageThrows) throw new Error("blocked");
        delete storage[key];
      },
    },
    matchMedia(query: string) {
      return { matches: query.includes("light") ? systemLight : !systemLight };
    },
  };
  // eslint-disable-next-line no-new-func
  new Function("window", "document", appearanceBootScript())(window, document);
  return { attrs, storage, meta, style };
}

describe("appearance fallback", () => {
  it("keeps the five stable ids with YORD first", () => {
    expect([...APPEARANCE_MODES]).toEqual([
      "yord",
      "ppipac",
      "whatsapp",
      "beeper",
      "instagram",
    ]);
    expect(DEFAULT_APPEARANCE).toBe("yord");
  });

  it("falls back to YORD for anything unknown", () => {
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
    expect(resolveAppearance("YORD")).toBe("yord");
    expect(resolveAppearance("default")).toBe("yord");
  });

  it("defaults the scheme preference to system and resolves it", () => {
    expect([...SCHEME_PREFERENCES]).toEqual(["system", "light", "dark"]);
    expect(DEFAULT_SCHEME_PREFERENCE).toBe("system");
    expect(DEFAULT_SCHEME).toBe("dark");
    expect(parseSchemePreference(null)).toBe("system");
    expect(parseSchemePreference("SYSTEM")).toBe("system");
    expect(parseSchemePreference("night")).toBe("dark");
    expect(parseSchemePreference("day")).toBe("light");
    expect(isSchemePreference("system")).toBe(true);
    expect(isSchemePreference("auto")).toBe(false);
    expect(resolveSchemePreference("system", "light")).toBe("light");
    expect(resolveSchemePreference("system", "dark")).toBe("dark");
    expect(resolveSchemePreference("system", null)).toBe("dark");
    expect(resolveSchemePreference("light", "dark")).toBe("light");
    expect(resolveSchemePreference("dark", "light")).toBe("dark");
  });

  it("falls back to dark for an unknown scheme", () => {
    for (const input of [null, undefined, 7, "sepia", "auto"]) {
      expect(resolveAppearanceScheme(input)).toBe(DEFAULT_SCHEME);
    }
    expect(resolveAppearanceScheme("LIGHT")).toBe("light");
    expect(resolveAppearanceScheme("night")).toBe("dark");
    expect(resolveAppearanceScheme("day")).toBe("light");
    expect(resolveAppearanceScheme("system", "light")).toBe("light");
    expect(resolveAppearanceScheme("system", "dark")).toBe("dark");
  });

  it("narrows strings through the guards", () => {
    expect(isAppearanceMode("beeper")).toBe(true);
    expect(isAppearanceMode("yord")).toBe(true);
    expect(isAppearanceMode("Beeper")).toBe(false);
    expect(isAppearanceMode(null)).toBe(false);
    expect(isAppearanceScheme("light")).toBe(true);
    expect(isAppearanceScheme("lighter")).toBe(false);
  });
});

describe("stored appearance migration", () => {
  it("migrates the old default ppipac and unknown v1 values to YORD once", () => {
    const fromPpipac = migrateStoredAppearance(null, "ppipac");
    expect(fromPpipac).toEqual({ mode: "yord", writeV2: true });
    expect(migrateStoredAppearance(null, "PPIPAC ")).toEqual({
      mode: "yord",
      writeV2: true,
    });
    expect(migrateStoredAppearance(null, "discord")).toEqual({
      mode: "yord",
      writeV2: true,
    });
  });

  it("preserves other valid v1 modes", () => {
    expect(migrateStoredAppearance(null, "whatsapp")).toEqual({
      mode: "whatsapp",
      writeV2: true,
    });
    expect(migrateStoredAppearance(null, "beeper")).toEqual({
      mode: "beeper",
      writeV2: true,
    });
    expect(migrateStoredAppearance(null, "instagram")).toEqual({
      mode: "instagram",
      writeV2: true,
    });
    expect(migrateStoredAppearance(null, "YORD")).toEqual({
      mode: "yord",
      writeV2: true,
    });
    expect(migrateStoredAppearance(null, "default")).toEqual({
      mode: "yord",
      writeV2: true,
    });
  });

  it("never migrates an explicit v2 ppipac or overrides v2", () => {
    expect(migrateStoredAppearance("ppipac", "whatsapp")).toEqual({
      mode: "ppipac",
      writeV2: false,
    });
    expect(migrateStoredAppearance("yord", "ppipac")).toEqual({
      mode: "yord",
      writeV2: false,
    });
    expect(migrateStoredAppearance(null, null)).toEqual({
      mode: "yord",
      writeV2: false,
    });
  });

  it("keeps legacy dark/light scheme values as explicit preferences", () => {
    expect(migrateStoredSchemePreference(null, "dark")).toEqual({
      preference: "dark",
      writeV2: true,
    });
    expect(migrateStoredSchemePreference(null, "light")).toEqual({
      preference: "light",
      writeV2: true,
    });
    expect(migrateStoredSchemePreference(null, null)).toEqual({
      preference: "system",
      writeV2: false,
    });
    expect(migrateStoredSchemePreference("system", "dark")).toEqual({
      preference: "system",
      writeV2: false,
    });
    expect(migrateStoredSchemePreference(null, "weird")).toEqual({
      preference: "system",
      writeV2: true,
    });
  });

  it("runs the same migration and system resolution in the boot script", () => {
    const migrated = runBootScript({
      [LEGACY_APPEARANCE_STORAGE_KEY]: "ppipac",
      [LEGACY_APPEARANCE_SCHEME_STORAGE_KEY]: "light",
    });
    expect(migrated.attrs["data-appearance"]).toBe("yord");
    expect(migrated.attrs["data-appearance-scheme"]).toBe("light");
    expect(migrated.storage[APPEARANCE_STORAGE_KEY]).toBe("yord");
    expect(migrated.storage[APPEARANCE_SCHEME_STORAGE_KEY]).toBe("light");

    const explicit = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      [APPEARANCE_SCHEME_STORAGE_KEY]: "system",
      [LEGACY_APPEARANCE_STORAGE_KEY]: "whatsapp",
    }, true);
    expect(explicit.attrs["data-appearance"]).toBe("ppipac");
    expect(explicit.attrs["data-appearance-scheme"]).toBe("light");
    expect(explicit.storage[LEGACY_APPEARANCE_STORAGE_KEY]).toBe("whatsapp");

    const fresh = runBootScript({}, false);
    expect(fresh.attrs["data-appearance"]).toBe("yord");
    expect(fresh.attrs["data-appearance-scheme"]).toBe("dark");

    const legacyOther = runBootScript({
      [LEGACY_APPEARANCE_STORAGE_KEY]: "beeper",
    });
    expect(legacyOther.attrs["data-appearance"]).toBe("beeper");
    expect(legacyOther.storage[APPEARANCE_STORAGE_KEY]).toBe("beeper");
  });

  it("normalizes stored v2 modes exactly like resolveAppearance", () => {
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: "  PPIPAC  " }).attrs[
        "data-appearance"
      ],
    ).toBe("ppipac");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: " wa " }).attrs[
        "data-appearance"
      ],
    ).toBe("whatsapp");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: "IG" }).attrs[
        "data-appearance"
      ],
    ).toBe("instagram");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: " Instagram-DM " }).attrs[
        "data-appearance"
      ],
    ).toBe("instagram");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: " YORD " }).attrs[
        "data-appearance"
      ],
    ).toBe("yord");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: " default " }).attrs[
        "data-appearance"
      ],
    ).toBe("yord");
    expect(
      runBootScript({ [APPEARANCE_STORAGE_KEY]: " discord " }).attrs[
        "data-appearance"
      ],
    ).toBe("yord");
  });

  it("normalizes stored scheme preferences and resolves system", () => {
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "  DAY " }, false).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("light");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "NIGHT" }, true).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("dark");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "DARK" }, true).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("dark");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: " LIGHT " }, false)
        .attrs["data-appearance-scheme"],
    ).toBe("light");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: " SYSTEM " }, true)
        .attrs["data-appearance-scheme"],
    ).toBe("light");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "system" }, false).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("dark");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "auto" }, true).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("light");
    expect(
      runBootScript({ [APPEARANCE_SCHEME_STORAGE_KEY]: "sepia" }, true).attrs[
        "data-appearance-scheme"
      ],
    ).toBe("light");
  });

  it("trims extras and rejects unsafe or oversized wallpapers in the boot script", () => {
    const valid = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      [APPEARANCE_EXTRAS_STORAGE_KEY]: JSON.stringify({
        avatarShape: "rounded ",
        emojiOnlyBackground: false,
        wallpaper: "  data:image/png;base64,AAAA  ",
      }),
    });
    expect(valid.attrs["data-avatar-shape"]).toBe("rounded");
    expect(valid.attrs["data-emoji-background"]).toBe("off");
    expect(valid.attrs["data-wallpaper"]).toBe("on");

    for (const wallpaper of [
      "javascript:alert(1)",
      "https://example.com/a.png",
      "data:text/html;base64,AAAA",
      "data:image/png;base64," + "A".repeat(MAX_WALLPAPER_DATA_URL_LENGTH),
    ]) {
      const rejected = runBootScript({
        [APPEARANCE_STORAGE_KEY]: "ppipac",
        [APPEARANCE_EXTRAS_STORAGE_KEY]: JSON.stringify({ wallpaper }),
      });
      expect(rejected.attrs["data-wallpaper"]).toBe("off");
    }

    const yord = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "yord",
      [APPEARANCE_EXTRAS_STORAGE_KEY]: JSON.stringify({
        wallpaper: "data:image/png;base64,AAAA",
      }),
    });
    expect(yord.attrs["data-wallpaper"]).toBe("off");
  });

  it("updates the theme-color meta when present and never throws without it", () => {
    const meta = { content: "" };
    const themed = runBootScript(
      {
        [APPEARANCE_STORAGE_KEY]: " WA ",
        [APPEARANCE_SCHEME_STORAGE_KEY]: "day",
      },
      false,
      { meta },
    );
    expect(themed.meta?.content).toBe(
      appearanceTokens("whatsapp", "light").paperSunk,
    );

    const blocked = runBootScript(
      { [APPEARANCE_STORAGE_KEY]: "ppipac" },
      false,
      { storageThrows: true },
    );
    expect(blocked.attrs["data-appearance"]).toBe("yord");
  });
});

describe("YORD tokens", () => {
  it("keeps the mobile yord raw tokens exact", () => {
    expect(YORD_DARK).toMatchObject({
      canvas: "#000000",
      fill: "#0b0b0b",
      surface: "#100f11",
      ink: "#ffffff",
      muted: "#a4a3a6",
      accent: "#ec2555",
      accentHover: "#f04a72",
      line: "#212121",
      stroke: "#3a383b",
      shell: "#070707",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      ok: "#38ba51",
      bad: "#ff6b81",
      warnBg: "#161417",
      warn: "#ec2555",
    });
    expect(YORD_LIGHT).toMatchObject({
      canvas: "#f5f4f5",
      fill: "#ededed",
      surface: "#ffffff",
      ink: "#161519",
      muted: "#6b6669",
      accent: "#d4174a",
      line: "#e3e1e2",
      stroke: "#d6d3d5",
      shell: "#070707",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      ok: "#1f7a33",
      bad: "#b8193f",
      warnBg: "#f5f4f5",
      warn: "#d4174a",
    });
    expect(YORD_APP_FONTS).toMatchObject({
      display: "Unbounded_700Bold",
      ui: "Jost_400Regular",
      reading: "Jost_400Regular",
    });
  });

  it("maps the YORD semantic tokens with its identity colours intact", () => {
    const dark = appearanceTokens("yord", "dark");
    expect(dark).toMatchObject({
      paper: "#000000",
      paperSunk: "#0b0b0b",
      paperRaised: "#100f11",
      ink: "#ffffff",
      moss: "#a4a3a6",
      rule: "#212121",
      edge: "#3a383b",
      signal: "#ec2555",
      wash: "#161417",
      danger: "#ff6b81",
      spine: "#070707",
      spineInk: "#ffffff",
      spineSoft: "#c0b9bb",
      spineSignal: "#ec2555",
      bubbleIn: "#100f11",
      bubbleInInk: "#ffffff",
      bubbleInSoft: "#a4a3a6",
      bubbleOut: "#ec2555",
      bubbleOutInk: "#000000",
      bubbleOutSoft: "#000000",
      backdrop: "#000000",
    });
    expect(
      contrast(dark.bubbleOutSoft, dark.bubbleOut),
    ).toBeGreaterThanOrEqual(4.5);
    const light = appearanceTokens("yord", "light");
    expect(light).toMatchObject({
      paper: "#f5f4f5",
      paperRaised: "#ffffff",
      ink: "#161519",
      moss: "#6b6669",
      rule: "#e3e1e2",
      edge: "#d6d3d5",
      signal: "#d4174a",
      wash: "#f5f4f5",
      danger: "#b8193f",
      spine: "#070707",
      spineInk: "#ffffff",
      spineSoft: "#c0b9bb",
      spineSignal: "#f04a72",
      bubbleIn: "#ffffff",
      bubbleInInk: "#161519",
      bubbleInSoft: "#6b6669",
      bubbleOut: "#d4174a",
      bubbleOutInk: "#ffffff",
      bubbleOutSoft: "#ffffff",
      backdrop: "#000000",
    });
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
    expect(APPEARANCE_PRESETS[0]?.label).toBe("YORD");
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

describe("palettes and extras", () => {
  it("ports the five user palettes from mobile verbatim", () => {
    expect(USER_PALETTES.map((palette) => palette.id)).toEqual([
      "graphite",
      "moss",
      "cobalt",
      "violet",
      "clay",
    ]);
    expect(USER_PALETTES.map((palette) => palette.colors.ground)).toEqual([
      "#141312",
      "#101512",
      "#0F1218",
      "#141019",
      "#17110F",
    ]);
    expect(USER_PALETTES.map((palette) => palette.colors.accent)).toEqual([
      "#D9A441",
      "#93C7A1",
      "#7FA9E8",
      "#B79BE8",
      "#E08C6A",
    ]);
    expect(paletteById("graphite").colors.bubbleOut).toBe("#37302A");
    expect(parsePaletteSelection(" Moss ")).toBe("moss");
    expect(parsePaletteSelection("house")).toBeNull();
    expect(parsePaletteSelection("custom")).toBe("custom");
    expect(parsePaletteSelection(null)).toBeNull();
    expect(parsePaletteSelection("whatsapp-night")).toBeNull();
    expect(parsePaletteSelection("yord-light")).toBeNull();
    expect(PALETTE_STORAGE_KEY).toContain(".v1");
    expect(CUSTOM_PALETTE_STORAGE_KEY).toContain(".v1");
  });

  it("maps each look to its mobile YORD palette id and keeps the ppipac choice", () => {
    expect(MOBILE_MODE_PALETTE_IDS).toEqual({
      yord: { dark: "yord", light: "yord-light" },
      ppipac: { dark: "graphite", light: "graphite" },
      whatsapp: { dark: "whatsapp-night", light: "whatsapp-day" },
      beeper: { dark: "beeper", light: "beeper" },
      instagram: { dark: "instagram-night", light: "instagram-day" },
    });
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        expect(appearanceMobilePaletteId(mode, scheme)).toBe(
          MOBILE_MODE_PALETTE_IDS[mode][scheme],
        );
      }
    }
    expect(appearanceMobilePaletteId("ppipac", "dark")).toBe("graphite");
    expect(appearanceMobilePaletteId("ppipac", "light", "moss")).toBe("moss");
    expect(appearanceMobilePaletteId("ppipac", "dark", "custom")).toBe(
      "custom",
    );
    expect(appearanceMobilePaletteId("yord", "light", "moss")).toBe(
      "yord-light",
    );

    expect(APPEARANCE_PREVIEW_GEOMETRY).toEqual({
      yord: {
        bubbleRadius: 16,
        tailRadius: 0,
        bubbleMaxWidthPct: 79,
        composerRadius: 22,
      },
      ppipac: {
        bubbleRadius: 16,
        tailRadius: 4,
        bubbleMaxWidthPct: 79,
        composerRadius: 22,
      },
      whatsapp: {
        bubbleRadius: 10,
        tailRadius: 0,
        bubbleMaxWidthPct: 79,
        composerRadius: 24,
      },
      beeper: {
        bubbleRadius: 18,
        tailRadius: 0,
        bubbleMaxWidthPct: 79,
        composerRadius: 22,
      },
      instagram: {
        bubbleRadius: 18,
        tailRadius: 0,
        bubbleMaxWidthPct: 79,
        composerRadius: 22,
      },
    });
    expect(appearancePreviewGeometry("yord").bubbleRadius).toBe(16);
    expect(appearancePreviewGeometry("whatsapp").composerRadius).toBe(24);
    expect(contrastInkOn("#ec2555")).toBe("#000000");
    expect(contrastInkOn("#d4174a")).toBe("#FFFFFF");
    expect(contrastInkOn("#000000")).toBe("#FFFFFF");
  });

  it("derives light and dark palette variants and paints ppipac only", () => {
    const graphite = paletteById("graphite");
    const light = schemePalette(graphite, "light");
    expect(light.colors.ground).not.toBe(graphite.colors.ground);
    expect(paletteForPpipac("graphite", "dark")).toBe(graphite);
    expect(paletteForPpipac(null, "dark")).toBeNull();

    const withPalette = effectiveAppearanceTokens("ppipac", "dark", "moss");
    const house = appearanceTokens("ppipac", "dark");
    expect(withPalette.paper).not.toBe(house.paper);
    expect(withPalette.signal).toBe(paletteById("moss").colors.accent);
    for (const mode of ["yord", "whatsapp", "beeper", "instagram"] as const) {
      expect(effectiveAppearanceTokens(mode, "dark", "moss")).toEqual(
        appearanceTokens(mode, "dark"),
      );
    }
    for (const name of TOKEN_NAMES) {
      expect(withPalette[name]).toMatch(/^#[0-9a-fA-F]{6,8}$/);
      expect(effectiveAppearanceTokens("ppipac", "light", "clay")[name]).toMatch(
        /^#[0-9a-fA-F]{6,8}$/,
      );
    }
    expect(appearanceOverridesPalette("ppipac")).toBe(false);
    expect(appearanceOverridesPalette("yord")).toBe(true);
    expect(appearanceOverridesPalette("whatsapp")).toBe(true);
    expect(appearanceOwnsBackground("yord")).toBe(true);
    expect(appearanceOwnsBackground("beeper")).toBe(false);
  });

  it("supports a custom palette built from four colours", () => {
    const choice: CustomPaletteChoice = {
      base: "graphite",
      colors: {
        ground: "#101820",
        surface: "#1B2630",
        ink: "#F1F5F9",
        accent: "#4FC3F7",
      },
    };
    const encoded = encodeCustomPalette(choice);
    expect(parseCustomPalette(encoded)).toEqual(choice);
    expect(parseCustomPalette("custom|bad|#000000|#000000|#000000|#000000")).toBeNull();
    expect(parseCustomPalette("custom")).toBeNull();
    expect(customScheme(choice.colors.ground)).toBe("dark");
    expect(customScheme("#F5F5F5")).toBe("light");
    expect(CUSTOM_ROLES).toEqual(["ground", "surface", "ink", "accent"]);
    expect(toneStep("#808080", 1)).not.toBe("#808080");
    expect(rotateHue("#4FC3F7", 12)).not.toBe("#4FC3F7");
    const colors = customColors(choice);
    expect(colors.ground).toBe("#101820");
    expect(colors.accent).toBe("#4FC3F7");
    expect(contrast(colors.text, colors.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(colors.bubbleOutText, colors.bubbleOut)).toBeGreaterThanOrEqual(4.5);
    const derived = deriveCustomPalette(choice);
    expect(derived.id).toBe("custom");
    expect(derived.scheme).toBe("dark");
    expect(effectiveAppearanceTokens("ppipac", "dark", "custom", choice).paper).toBe(
      colors.ground,
    );
    expect(effectiveAppearanceTokens("ppipac", "dark", "custom", null)).toEqual(
      appearanceTokens("ppipac", "dark"),
    );
  });

  it("keeps every stock palette readable in both schemes", () => {
    for (const palette of USER_PALETTES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = effectiveAppearanceTokens(
          "ppipac",
          scheme,
          palette.id as PaletteSelection,
        );
        expectReadableTokens(tokens, `${palette.id}/${scheme}`);
      }
    }
  });

  it("contrast-pushes pathological custom palettes in both schemes", () => {
    const choices: Array<{ name: string; choice: CustomPaletteChoice }> = [
      {
        name: "black on black",
        choice: {
          base: "graphite",
          colors: {
            ground: "#000000",
            surface: "#000000",
            ink: "#000000",
            accent: "#111111",
          },
        },
      },
      {
        name: "white on white",
        choice: {
          base: "graphite",
          colors: {
            ground: "#FFFFFF",
            surface: "#FFFFFF",
            ink: "#FFFFFF",
            accent: "#FFFFFE",
          },
        },
      },
      {
        name: "dark accent on dark ground",
        choice: {
          base: "graphite",
          colors: {
            ground: "#101820",
            surface: "#1B2630",
            ink: "#F1F5F9",
            accent: "#111111",
          },
        },
      },
      {
        name: "light accent on light ground",
        choice: {
          base: "graphite",
          colors: {
            ground: "#F5F5F5",
            surface: "#FFFFFF",
            ink: "#111111",
            accent: "#FFFFFE",
          },
        },
      },
      {
        name: "light accent on dark ground",
        choice: {
          base: "graphite",
          colors: {
            ground: "#101820",
            surface: "#1B2630",
            ink: "#F1F5F9",
            accent: "#FFFFFF",
          },
        },
      },
      {
        name: "dark accent on light ground",
        choice: {
          base: "graphite",
          colors: {
            ground: "#F5F5F5",
            surface: "#FFFFFF",
            ink: "#111111",
            accent: "#000000",
          },
        },
      },
      {
        name: "opposite surfaces",
        choice: {
          base: "graphite",
          colors: {
            ground: "#000000",
            surface: "#FFFFFF",
            ink: "#808080",
            accent: "#333333",
          },
        },
      },
    ];

    for (const { name, choice } of choices) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = effectiveAppearanceTokens("ppipac", scheme, "custom", choice);
        expectReadableTokens(tokens, `${name}/${scheme}`, true);
      }
    }

    const black = customColors(choices[0]!.choice);
    expect(contrast(black.accent, black.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(black.accent, black.raised)).toBeGreaterThanOrEqual(4.5);
    const white = customColors(choices[1]!.choice);
    expect(contrast(white.accent, white.ground)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(white.accent, white.raised)).toBeGreaterThanOrEqual(4.5);

    const safe = {
      base: "graphite" as const,
      colors: {
        ground: "#101820",
        surface: "#1B2630",
        ink: "#F1F5F9",
        accent: "#4FC3F7",
      },
    };
    expect(customColors(safe).accent).toBe("#4FC3F7");
  });

  it("parses avatar shape, wallpaper and emoji preferences leniently", () => {
    expect([...AVATAR_SHAPES]).toEqual(["circle", "rounded", "square"]);
    expect(DEFAULT_AVATAR_SHAPE).toBe("circle");
    expect(parseAvatarShape("rounded")).toBe("rounded");
    expect(parseAvatarShape("square ")).toBe("square");
    expect(parseAvatarShape("oval")).toBe("circle");
    expect(parseAvatarShape(null)).toBe("circle");

    expect(DEFAULT_APPEARANCE_EXTRAS).toEqual({
      wallpaper: null,
      avatarShape: "circle",
      emojiOnlyBackground: true,
    });
    const parsed = parseAppearanceExtras({
      wallpaper: "data:image/png;base64,AAAA",
      avatarShape: "square",
      emojiOnlyBackground: false,
    });
    expect(parsed).toEqual({
      wallpaper: "data:image/png;base64,AAAA",
      avatarShape: "square",
      emojiOnlyBackground: false,
    });
    expect(parseAppearanceExtras(null)).toEqual(DEFAULT_APPEARANCE_EXTRAS);
    expect(
      parseAppearanceExtras({ wallpaper: "javascript:alert(1)", avatarShape: "oval" }),
    ).toEqual(DEFAULT_APPEARANCE_EXTRAS);
    expect(parseAppearanceExtrasJson(serializeAppearanceExtras(parsed))).toEqual(parsed);
    expect(parseAppearanceExtrasJson("{not json")).toEqual(DEFAULT_APPEARANCE_EXTRAS);

    expect(isAllowedWallpaper("data:image/jpeg;base64,AAAA")).toBe(true);
    expect(isAllowedWallpaper("data:text/html;base64,AAAA")).toBe(false);
    expect(isAllowedWallpaper("https://example.com/a.png")).toBe(false);
    expect(isAllowedWallpaper("data:image/png;base64," + "A".repeat(MAX_WALLPAPER_DATA_URL_LENGTH))).toBe(false);
    expect(parseWallpaper("  data:image/webp;base64,AAAA  ")).toBe("data:image/webp;base64,AAAA");

    expect(isEmojiOnly("😀")).toBe(true);
    expect(isEmojiOnly("👍🏽")).toBe(true);
    expect(isEmojiOnly("👨‍👩‍👧‍👦")).toBe(true);
    expect(isEmojiOnly("🇨🇿")).toBe(true);
    expect(isEmojiOnly("❤️")).toBe(true);
    expect(isEmojiOnly("1️⃣")).toBe(true);
    expect(isEmojiOnly("hello 😀")).toBe(false);
    expect(isEmojiOnly("123")).toBe(false);
    expect(isEmojiOnly("☕")).toBe(true);
    expect(emojiOnlyBackground("😀", true)).toBe(false);
    expect(emojiOnlyBackground("😀", false)).toBe(true);
    expect(emojiOnlyBackground("hi", true)).toBe(true);
    expect(isPlainEmojiOnlyMessage({ kind: "text", text: "😀" })).toBe(true);
    for (const message of [
      { kind: "text", text: "😀", media: { id: "m" } },
      { kind: "poll", text: "😀", poll: { id: "p" } },
      { kind: "text", text: "😀", deleted: true },
      { kind: "text", text: "😀", reply_to: "parent" },
      { kind: "system", text: "😀" },
      { kind: "image", text: "😀" },
      { kind: "text", text: "hello 😀" },
      { kind: "text", text: null },
    ]) {
      expect(isPlainEmojiOnlyMessage(message)).toBe(false);
    }

    expect(
      appearanceExtraAttributes(
        { wallpaper: "data:image/png;base64,AAAA", avatarShape: "rounded", emojiOnlyBackground: false },
        "yord",
      ),
    ).toEqual({
      "data-avatar-shape": "rounded",
      "data-emoji-background": "off",
      "data-wallpaper": "off",
    });
    expect(
      appearanceExtraAttributes(
        { wallpaper: "data:image/png;base64,AAAA", avatarShape: "rounded", emojiOnlyBackground: true },
        "beeper",
      ),
    ).toEqual({
      "data-avatar-shape": "rounded",
      "data-emoji-background": "on",
      "data-wallpaper": "on",
    });
    expect(APPEARANCE_EXTRAS_STORAGE_KEY).toContain("appearance.extras");
  });
});

describe("appearance wiring", () => {
  it("maps every token to exactly one CSS custom property", () => {
    const variables = Object.values(APPEARANCE_CSS_VARS);
    expect(new Set(variables).size).toBe(TOKEN_NAMES.length);
    const css = appearanceCssVariables("whatsapp", "light");
    expect(Object.keys(css).sort()).toEqual([...variables].sort());
    expect(css["--color-paper"]).toBe(appearanceTokens("whatsapp", "light").paper);
    expect(tokensToCssVariables(appearanceTokens("yord", "dark"))).toEqual(
      appearanceCssVariables("yord", "dark"),
    );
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
    expect(appearancePreview("yord", "dark")).toEqual({
      incoming: { background: "#100f11", foreground: "#ffffff" },
      outgoing: { background: "#ec2555", foreground: "#000000" },
    });
  });

  it("suppresses hydration warnings on the root html painted by the boot script", () => {
    const layout = readFileSync(
      fileURLToPath(new URL("../app/layout.tsx", import.meta.url)),
      "utf8",
    );
    expect(layout).toMatch(/<html[\s\S]*?suppressHydrationWarning/);
    expect(layout).toContain("appearanceBootScript()");
  });

  it("boots from localStorage before paint with the new keys and migration", () => {
    const script = appearanceBootScript();
    expect(script).toContain(APPEARANCE_STORAGE_KEY);
    expect(script).toContain(LEGACY_APPEARANCE_STORAGE_KEY);
    expect(script).toContain(APPEARANCE_SCHEME_STORAGE_KEY);
    expect(script).toContain(LEGACY_APPEARANCE_SCHEME_STORAGE_KEY);
    expect(script).toContain(JSON.stringify(APPEARANCE_MODES));
    expect(script).toContain(APPEARANCE_EXTRAS_STORAGE_KEY);
    expect(script).toContain("prefers-color-scheme: light");
    expect(script).toContain("setAttribute");
    expect(script.startsWith("(function(){")).toBe(true);
    // It must never throw and block the page.
    expect(script).toContain("catch");
  });
});

describe("appearance boot paint parity", () => {
  it("paints stock palette CSS variables, data-palette and theme-color before hydration", () => {
    for (const palette of USER_PALETTES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const meta = { content: "" };
        const booted = runBootScript(
          {
            [APPEARANCE_STORAGE_KEY]: "ppipac",
            [APPEARANCE_SCHEME_STORAGE_KEY]: scheme,
            [PALETTE_STORAGE_KEY]: palette.id,
          },
          false,
          { meta },
        );
        const tokens = effectiveAppearanceTokens(
          "ppipac",
          scheme,
          palette.id as PaletteSelection,
        );
        expect(booted.attrs["data-palette"], `${palette.id}/${scheme}`).toBe(
          palette.id,
        );
        expect(booted.style, `${palette.id}/${scheme}`).toEqual(
          tokensToCssVariables(tokens),
        );
        expect(booted.meta?.content).toBe(tokens.paperSunk);
      }
    }
  });

  it("paints custom palette variables identically in both schemes", () => {
    const choices: CustomPaletteChoice[] = [
      {
        base: "graphite",
        colors: {
          ground: "#101820",
          surface: "#1B2630",
          ink: "#F1F5F9",
          accent: "#4FC3F7",
        },
      },
      {
        base: "graphite",
        colors: {
          ground: "#808080",
          surface: "#202020",
          ink: "#202020",
          accent: "#4FC3F7",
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
      {
        base: "moss",
        colors: {
          ground: "#F5F5F5",
          surface: "#FFFFFF",
          ink: "#111111",
          accent: "#FFFFFE",
        },
      },
    ];
    for (const choice of choices) {
      const encoded = encodeCustomPalette(choice);
      for (const scheme of APPEARANCE_SCHEMES) {
        const meta = { content: "" };
        const booted = runBootScript(
          {
            [APPEARANCE_STORAGE_KEY]: "ppipac",
            [APPEARANCE_SCHEME_STORAGE_KEY]: scheme,
            [PALETTE_STORAGE_KEY]: "custom",
            [CUSTOM_PALETTE_STORAGE_KEY]: encoded,
          },
          false,
          { meta },
        );
        const tokens = effectiveAppearanceTokens(
          "ppipac",
          scheme,
          "custom",
          choice,
        );
        const label = `${encoded}/${scheme}`;
        expect(booted.attrs["data-palette"], label).toBe("custom");
        expect(booted.style, label).toEqual(tokensToCssVariables(tokens));
        expect(booted.meta?.content).toBe(tokens.paperSunk);
      }
    }
  });

  it("drops unknown or broken stored palettes and stale inline variables safely", () => {
    const broken = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      [PALETTE_STORAGE_KEY]: "custom",
      [CUSTOM_PALETTE_STORAGE_KEY]: "custom|graphite|#zzzzzz|#000000|#ffffff|#ff0000",
    });
    expect(broken.attrs["data-palette"]).toBeUndefined();
    expect(Object.keys(broken.style)).toEqual([]);

    const stale = runBootScript(
      { [APPEARANCE_STORAGE_KEY]: "yord" },
      false,
      {
        initialStyle: {
          "--color-paper": "#ffffff",
          "--appearance-wallpaper": 'url("old")',
        },
      },
    );
    expect(stale.style).toEqual({});

    const unknown = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      [PALETTE_STORAGE_KEY]: "house",
    });
    expect(unknown.attrs["data-palette"]).toBeUndefined();
    expect(Object.keys(unknown.style)).toEqual([]);
  });

  it("paints the escaped wallpaper variable before hydration and keeps YORD clean", () => {
    const wallpaper = 'data:image/png;base64,AA"BB\\CC';
    const escaped = wallpaper.replace(/["\\]/g, "\\$&");
    const booted = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      [APPEARANCE_EXTRAS_STORAGE_KEY]: JSON.stringify({ wallpaper }),
    });
    expect(booted.attrs["data-wallpaper"]).toBe("on");
    expect(booted.style["--appearance-wallpaper"]).toBe(`url("${escaped}")`);

    const yord = runBootScript({
      [APPEARANCE_STORAGE_KEY]: "yord",
      [APPEARANCE_EXTRAS_STORAGE_KEY]: JSON.stringify({ wallpaper }),
    });
    expect(yord.attrs["data-wallpaper"]).toBe("off");
    expect(yord.style["--appearance-wallpaper"]).toBeUndefined();
  });
});

describe("appearance picker custom state", () => {
  it("previews the hydrated saved palette and cancels back to saved state", () => {
    const saved: CustomPaletteChoice = {
      base: "moss",
      colors: {
        ground: "#101820",
        surface: "#1B2630",
        ink: "#F1F5F9",
        accent: "#4FC3F7",
      },
    };
    const unsaved: CustomPaletteChoice = {
      ...saved,
      colors: { ...saved.colors, ground: "#FF0000" },
    };
    expect(customDraftFor(null, "moss")).toEqual(
      customChoiceFrom(paletteById("moss")),
    );
    expect(customDraftFor(null, null)).toEqual(
      customChoiceFrom(paletteById("graphite")),
    );
    expect(customDraftFor(saved, "moss")).toEqual(saved);
    expect(customDraftAfterCancel(saved, "moss")).toEqual(saved);
    expect(customDraftAfterCancel(saved, "moss")).not.toEqual(unsaved);

    expect(customTilePalette(null)).toBeNull();
    expect(customTilePalette(saved)).toEqual(deriveCustomPalette(saved));
    expect(customTilePalette(saved)).not.toEqual(
      deriveCustomPalette(unsaved),
    );
  });
});

describe("custom palette property contrast", () => {
  it("keeps all derived custom token pairs readable across greyscale and saturated inputs", () => {
    const grounds = [
      "#000000",
      "#202020",
      "#606060",
      "#757575",
      "#808080",
      "#9A9A9A",
      "#C0C0C0",
      "#FFFFFF",
      "#101820",
      "#0F3D2E",
      "#5B2C06",
      "#7C3AED",
      "#F59E0B",
    ];
    const surfaces = ["#000000", "#202020", "#808080", "#FFFFFF"];
    const inks = ["#000000", "#FFFFFF", "#808080"];
    const accents = ["#4FC3F7", "#FF0000", "#808080"];
    for (const ground of grounds) {
      for (const surface of surfaces) {
        for (const ink of inks) {
          for (const accent of accents) {
            const choice: CustomPaletteChoice = {
              base: "graphite",
              colors: { ground, surface, ink, accent },
            };
            for (const scheme of APPEARANCE_SCHEMES) {
              const tokens = effectiveAppearanceTokens(
                "ppipac",
                scheme,
                "custom",
                choice,
              );
              expectReadableTokens(
                tokens,
                `${ground}/${surface}/${ink}/${accent}/${scheme}`,
                true,
              );
            }
          }
        }
      }
    }
  }, 15000);
});

describe("emoji-only readable ink", () => {
  it("keeps sender, meta and status tokens readable on the emoji-only ground", () => {
    for (const mode of APPEARANCE_MODES) {
      for (const scheme of APPEARANCE_SCHEMES) {
        const tokens = appearanceTokens(mode, scheme);
        const label = `${mode}/${scheme}`;
        expect(contrast(tokens.ink, tokens.paper), label).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(contrast(tokens.moss, tokens.paper), label).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(
          contrast(tokens.danger, tokens.paper),
          label,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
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

  it("declares all five modes in both schemes", () => {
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

  it("maps the YORD fonts and extras selectors in CSS", () => {
    expect(css).toContain('html[data-appearance="yord"]');
    expect(css).toContain("--font-jost");
    expect(css).toContain("--font-unbounded");
    expect(css).toContain('html[data-avatar-shape="rounded"] .avatar');
    expect(css).toContain('html[data-avatar-shape="square"] .avatar');
    expect(css).toContain('html[data-emoji-background="on"] .msg-group.msg-emoji-only');
    expect(css).toContain('html[data-emoji-background="on"] .msg-group.msg-emoji-only .msg-sender');
    expect(css).toContain('html[data-emoji-background="on"] .msg-group.msg-emoji-only .msg-meta');
    expect(css).toContain('html[data-emoji-background="on"] .msg-group.msg-emoji-only .msg-foot');
    expect(css).toContain('html[data-wallpaper="on"] .chat-wallpaper-surface');
    expect(css).toContain('html[data-appearance="yord"] .font-display');
    expect(css).toMatch(/html\[data-appearance="yord"\] \.font-display \{\s*font-weight: 700;/);
  });
});
