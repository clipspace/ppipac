import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_SCHEME_PREFERENCE,
  LEGACY_APPEARANCE_STORAGE_KEYS,
  M3_COLORS,
  M3_DARK_COLORS,
  M3_ELEVATION,
  M3_LIGHT_COLORS,
  M3_MOTION,
  M3_SHAPE,
  M3_STATE,
  M3_TYPE_SCALE,
  META_THEME_COLOR,
  SCHEME_STORAGE_KEY,
  cleanupLegacyAppearanceStorage,
  applySchemeToDocument,
  colorVar,
  detectSystemDark,
  kebabCase,
  motionDuration,
  motionEasing,
  parseSchemePreference,
  readSchemePreference,
  resolveScheme,
  schemeBootScript,
  writeSchemePreference,
  type M3ColorRole,
} from "./m3";

describe("M3 baseline color tokens", () => {
  const expectedLight: Record<string, string> = {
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
  };

  const expectedDark: Record<string, string> = {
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
  };

  it("matches the spec light values byte-for-byte", () => {
    for (const [role, value] of Object.entries(expectedLight)) {
      expect(M3_LIGHT_COLORS[role as M3ColorRole], role).toBe(value);
    }
  });

  it("matches the spec dark values byte-for-byte", () => {
    for (const [role, value] of Object.entries(expectedDark)) {
      expect(M3_DARK_COLORS[role as M3ColorRole], role).toBe(value);
    }
  });

  it("keeps background/onBackground aliases and surfaceTint equal to primary", () => {
    expect(M3_LIGHT_COLORS.background).toBe(M3_LIGHT_COLORS.surface);
    expect(M3_LIGHT_COLORS.onBackground).toBe(M3_LIGHT_COLORS.onSurface);
    expect(M3_LIGHT_COLORS.surfaceTint).toBe(M3_LIGHT_COLORS.primary);
    expect(M3_DARK_COLORS.background).toBe(M3_DARK_COLORS.surface);
    expect(M3_DARK_COLORS.onBackground).toBe(M3_DARK_COLORS.onSurface);
    expect(M3_DARK_COLORS.surfaceTint).toBe(M3_DARK_COLORS.primary);
  });

  it("sets the web theme-color to the surface token", () => {
    expect(META_THEME_COLOR).toEqual({ light: "#FEF7FF", dark: "#141218" });
  });

  it("exposes kebab-cased CSS variable names", () => {
    expect(kebabCase("onPrimaryContainer")).toBe("on-primary-container");
    expect(colorVar("surfaceContainerHighest")).toBe(
      "--md-sys-color-surface-container-highest",
    );
  });
});

describe("M3 elevation tokens", () => {
  it("matches every level from the spec", () => {
    expect(M3_ELEVATION).toEqual([
      { level: 0, dp: 0, overlayOpacity: 0, light: "#FEF7FF", dark: "#141218", shadow: "none" },
      { level: 1, dp: 1, overlayOpacity: 0.05, light: "#F6EFFA", dark: "#1D1B24", shadow: "0 1px 2px rgba(0,0,0,.30), 0 1px 3px 1px rgba(0,0,0,.15)" },
      { level: 2, dp: 3, overlayOpacity: 0.08, light: "#F2EAF8", dark: "#23202A", shadow: "0 1px 2px rgba(0,0,0,.30), 0 2px 6px 2px rgba(0,0,0,.15)" },
      { level: 3, dp: 6, overlayOpacity: 0.11, light: "#EDE5F5", dark: "#292531", shadow: "0 1px 3px rgba(0,0,0,.30), 0 4px 8px 3px rgba(0,0,0,.15)" },
      { level: 4, dp: 8, overlayOpacity: 0.12, light: "#ECE3F4", dark: "#2B2634", shadow: "0 2px 3px rgba(0,0,0,.30), 0 6px 10px 4px rgba(0,0,0,.15)" },
      { level: 5, dp: 12, overlayOpacity: 0.14, light: "#E9E0F2", dark: "#2E2A38", shadow: "0 4px 4px rgba(0,0,0,.30), 0 8px 12px 6px rgba(0,0,0,.15)" },
    ]);
  });

  it("composites surfaceTint over surface within the documented overlay values", () => {
    const hex = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
    const toHex = (rgb: number[]) =>
      "#" + rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, "0")).join("").toUpperCase();
    for (const scheme of ["light", "dark"] as const) {
      const colors = M3_COLORS[scheme];
      for (const row of M3_ELEVATION) {
        const base = hex(colors.surface);
        const tint = hex(colors.surfaceTint);
        const composited = base.map((c, index) => c + (tint[index]! - c) * row.overlayOpacity);
        const expected = parseHexRgb(hex(row[scheme]));
        const actual = parseHexRgb(composited);
        for (let self = 0; self < 3; self++) {
          expect(Math.abs(actual[self]! - expected[self]!), `${scheme} L${row.level}`).toBeLessThanOrEqual(1);
        }
      }
    }
  });
});

function parseHexRgb(rgb: number[]): number[] {
  return rgb;
}

function relativeLuminance(hexValue: string): number {
  const channels = [1, 3, 5].map((i) => parseInt(hexValue.slice(i, i + 2), 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}

function contrast(foreground: string, background: string): number {
  const a = relativeLuminance(foreground);
  const b = relativeLuminance(background);
  const [hi, lo] = a > b ? [a, b] : [b, a];
  return (hi + 0.05) / (lo + 0.05);
}

describe("WCAG contrast pairs", () => {
  const textPairs: Array<[M3ColorRole, M3ColorRole]> = [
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
    ["onSecondaryContainer", "secondaryContainer"],
  ];

  for (const scheme of ["light", "dark"] as const) {
    const colors = M3_COLORS[scheme];
    it(`keeps text pairs ≥ 4.5:1 in ${scheme}`, () => {
      for (const [ink, container] of textPairs) {
        expect(
          contrast(colors[ink], colors[container]),
          `${scheme} ${ink} on ${container}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`keeps outline and primary UI pairs ≥ 3:1 in ${scheme}`, () => {
      for (const [ink, container] of [
        ["outline", "surface"],
        ["primary", "surface"],
      ] as Array<[M3ColorRole, M3ColorRole]>) {
        expect(
          contrast(colors[ink], colors[container]),
          `${scheme} ${ink} on ${container}`,
        ).toBeGreaterThanOrEqual(3);
      }
    });
  }
});

describe("M3 typography, shape, state and motion tokens", () => {
  it("matches the 15-role type scale exactly", () => {
    expect(M3_TYPE_SCALE.displayLarge).toEqual({ size: 57, lineHeight: 64, weight: 400, tracking: -0.25 });
    expect(M3_TYPE_SCALE.displayMedium).toEqual({ size: 45, lineHeight: 52, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.displaySmall).toEqual({ size: 36, lineHeight: 44, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.headlineLarge).toEqual({ size: 32, lineHeight: 40, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.headlineMedium).toEqual({ size: 28, lineHeight: 36, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.headlineSmall).toEqual({ size: 24, lineHeight: 32, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.titleLarge).toEqual({ size: 22, lineHeight: 28, weight: 400, tracking: 0 });
    expect(M3_TYPE_SCALE.titleMedium).toEqual({ size: 16, lineHeight: 24, weight: 500, tracking: 0.15 });
    expect(M3_TYPE_SCALE.titleSmall).toEqual({ size: 14, lineHeight: 20, weight: 500, tracking: 0.1 });
    expect(M3_TYPE_SCALE.bodyLarge).toEqual({ size: 16, lineHeight: 24, weight: 400, tracking: 0.5 });
    expect(M3_TYPE_SCALE.bodyMedium).toEqual({ size: 14, lineHeight: 20, weight: 400, tracking: 0.25 });
    expect(M3_TYPE_SCALE.bodySmall).toEqual({ size: 12, lineHeight: 16, weight: 400, tracking: 0.4 });
    expect(M3_TYPE_SCALE.labelLarge).toEqual({ size: 14, lineHeight: 20, weight: 500, tracking: 0.1 });
    expect(M3_TYPE_SCALE.labelMedium).toEqual({ size: 12, lineHeight: 16, weight: 500, tracking: 0.5 });
    expect(M3_TYPE_SCALE.labelSmall).toEqual({ size: 11, lineHeight: 16, weight: 500, tracking: 0.5 });
  });

  it("matches the shape scale", () => {
    expect(M3_SHAPE).toEqual({
      none: "0px",
      extraSmall: "4px",
      extraSmallTop: "4px 4px 0 0",
      small: "8px",
      medium: "12px",
      large: "16px",
      extraLarge: "28px",
      extraLargeTop: "28px 28px 0 0",
      full: "9999px",
    });
  });

  it("matches state layer opacities", () => {
    expect(M3_STATE).toEqual({
      hover: 0.08,
      focus: 0.1,
      pressed: 0.1,
      dragged: 0.16,
      disabledContent: 0.38,
      disabledContainer: 0.12,
    });
  });

  it("matches easing curves and duration values", () => {
    expect(M3_MOTION.easing).toEqual({
      emphasized: "cubic-bezier(0.2, 0, 0, 1)",
      emphasizedDecelerate: "cubic-bezier(0.05, 0.7, 0.1, 1)",
      emphasizedAccelerate: "cubic-bezier(0.3, 0, 0.8, 0.15)",
      standard: "cubic-bezier(0.2, 0, 0, 1)",
      standardDecelerate: "cubic-bezier(0, 0, 0, 1)",
      standardAccelerate: "cubic-bezier(0.3, 0, 1, 1)",
      linear: "cubic-bezier(0, 0, 1, 1)",
    });
    expect(M3_MOTION.duration).toEqual({
      short1: 50,
      short2: 100,
      short3: 150,
      short4: 200,
      medium1: 250,
      medium2: 300,
      medium3: 350,
      medium4: 400,
      long1: 450,
      long2: 500,
      long3: 550,
      long4: 600,
      extraLong1: 700,
      extraLong2: 800,
      extraLong3: 900,
      extraLong4: 1000,
    });
  });

  it("resolves motion duration and easing for reduced motion", () => {
    expect(motionDuration("medium2")).toBe(300);
    expect(motionDuration("medium2", true)).toBe(50);
    expect(motionDuration("long4", true)).toBe(50);
    expect(motionEasing("emphasizedDecelerate")).toBe("cubic-bezier(0.05, 0.7, 0.1, 1)");
    expect(motionEasing("emphasizedDecelerate", true)).toBe("cubic-bezier(0, 0, 1, 1)");
  });
});

describe("m3-tokens.css mirrors the token module", () => {
  const css = fs.readFileSync(
    path.join(__dirname, "..", "app", "m3-tokens.css"),
    "utf8",
  );
  const lightSection = css.split(":root,\nhtml[data-m3-scheme=\"light\"] {")[1]?.split("}")[0] ?? "";
  const darkSection = css.split("html[data-m3-scheme=\"dark\"] {")[1]?.split("}")[0] ?? "";

  it("declares every color token for both schemes", () => {
    for (const [scheme, section, values] of [
      ["light", lightSection, M3_LIGHT_COLORS],
      ["dark", darkSection, M3_DARK_COLORS],
    ] as const) {
      for (const [role, value] of Object.entries(values)) {
        const name = `--md-sys-color-${kebabCase(role)}`;
        expect(section, `${scheme} ${name}`).toContain(`${name}: ${value.toLowerCase()};`);
      }
    }
  });

  it("declares type, shape, motion, state and elevation variables", () => {
    expect(css).toContain("--md-sys-typescale-display-large-size: 3.5625rem;");
    expect(css).toContain("--md-sys-typescale-body-medium-line-height: 1.25rem;");
    expect(css).toContain("--md-sys-shape-corner-extra-large: 28px;");
    expect(css).toContain("--md-sys-shape-corner-extra-small-top: 4px 4px 0 0;");
    expect(css).toContain("--md-sys-shape-corner-extra-large-top: 28px 28px 0 0;");
    expect(css).toContain("--md-sys-motion-easing-emphasized-decelerate: cubic-bezier(0.05, 0.7, 0.1, 1);");
    expect(css).toContain("--md-sys-motion-duration-medium2: 300ms;");
    expect(css).toContain("--md-sys-motion-duration-extra-long4: 1000ms;");
    expect(css).toContain("--md-sys-state-hover-opacity: 0.08;");
    expect(css).toContain("--md-sys-state-pressed-opacity: 0.1;");
    expect(css).toContain("--md-sys-state-disabled-content-opacity: 0.38;");
    expect(css).toContain("--md-sys-elevation-level3:");
    for (const weight of [400, 500, 700]) {
      expect(css).toContain(`font-weight: ${weight};`);
    }
    expect(css).toContain('font-family: "Roboto";');
    expect(css).toContain('src: url("/fonts/roboto/roboto-latin.woff2")');
  });

  it("maps Tailwind type utilities onto the token CSS variables", () => {
    const globals = fs.readFileSync(
      path.join(__dirname, "..", "app", "globals.css"),
      "utf8",
    );
    expect(globals).toContain(
      "--text-body-large: var(--md-sys-typescale-body-large-size);",
    );
    expect(globals).toContain(
      "--text-label-small--line-height: var(--md-sys-typescale-label-small-line-height);",
    );
    expect(globals).toContain("--md-sys-typescale-display-large-size");
  });
});

class MemoryStorage implements Storage {
  private data = new Map<string, string>();
  get length() { return this.data.size; }
  clear() { this.data.clear(); }
  getItem(key: string) { return this.data.get(key) ?? null; }
  key(index: number) { return [...this.data.keys()][index] ?? null; }
  removeItem(key: string) { this.data.delete(key); }
  setItem(key: string, value: string) { this.data.set(key, value); }
}

describe("scheme preference persistence and migration", () => {
  it("defaults to system and parses only system/light/dark", () => {
    expect(DEFAULT_SCHEME_PREFERENCE).toBe("system");
    expect(parseSchemePreference(undefined)).toBe("system");
    expect(parseSchemePreference("yord")).toBe("system");
    expect(parseSchemePreference("auto")).toBe("system");
    expect(parseSchemePreference(" Light ")).toBe("light");
    expect(parseSchemePreference("DARK")).toBe("dark");
    expect(parseSchemePreference("system")).toBe("system");
  });

  it("resolves system with a Light fallback when OS detection is unknown", () => {
    expect(resolveScheme("system", null)).toBe("light");
    expect(resolveScheme("system", undefined)).toBe("light");
    expect(resolveScheme("system", false)).toBe("light");
    expect(resolveScheme("system", true)).toBe("dark");
    expect(resolveScheme("light", true)).toBe("light");
    expect(resolveScheme("dark", false)).toBe("dark");
    expect(detectSystemDark({ matchMedia: () => ({ matches: true }) as MediaQueryList })).toBe(true);
    expect(detectSystemDark({ matchMedia: () => ({ matches: false }) as MediaQueryList })).toBe(false);
    expect(detectSystemDark(null)).toBeNull();
  });

  it("writes and reads only ppipac.m3.scheme", () => {
    const storage = new MemoryStorage();
    expect(readSchemePreference(storage)).toBe("system");
    expect(writeSchemePreference("dark", storage)).toBe(true);
    expect(storage.getItem(SCHEME_STORAGE_KEY)).toBe("dark");
    expect(readSchemePreference(storage)).toBe("dark");
    storage.setItem(SCHEME_STORAGE_KEY, "nonsense");
    expect(readSchemePreference(storage)).toBe("system");
    expect(storage.getItem(SCHEME_STORAGE_KEY)).toBeNull();
  });

  it("normalizes a padded stored value", () => {
    const storage = new MemoryStorage();
    storage.setItem(SCHEME_STORAGE_KEY, "  Light ");
    expect(readSchemePreference(storage)).toBe("light");
    expect(storage.getItem(SCHEME_STORAGE_KEY)).toBe("light");
  });

  it("drops every legacy appearance key instead of migrating old values", () => {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_APPEARANCE_STORAGE_KEYS[0], "yord");
    storage.setItem(LEGACY_APPEARANCE_STORAGE_KEYS[2], "dark");
    storage.setItem("ppipac.appearance.palette.v1", "violet");
    storage.setItem("unrelated", "keep");
    expect(readSchemePreference(storage)).toBe("system");
    for (const key of LEGACY_APPEARANCE_STORAGE_KEYS) {
      expect(storage.getItem(key), key).toBeNull();
    }
    expect(storage.getItem("unrelated")).toBe("keep");
    storage.setItem("ppipac.appearance.v2", "beeper");
    cleanupLegacyAppearanceStorage(storage);
    expect(storage.getItem("ppipac.appearance.v2")).toBeNull();
  });

  it("applies data-m3-scheme, color-scheme and theme-color to the document", () => {
    const attributes: Record<string, string> = {};
    const metaAttributes: Record<string, string> = {};
    const doc = {
      documentElement: {
        style: {} as CSSStyleDeclaration,
        setAttribute(key: string, value: string) { attributes[key] = value; },
      },
      querySelector: () => ({
        setAttribute(key: string, value: string) { metaAttributes[key] = value; },
      }),
    } as unknown as Document;
    applySchemeToDocument(doc, "dark");
    expect(attributes["data-m3-scheme"]).toBe("dark");
    expect((doc.documentElement.style as unknown as { colorScheme: string }).colorScheme).toBe("dark");
    expect(metaAttributes.content).toBe("#141218");
  });
});

describe("scheme boot script", () => {
  function runBoot(options: {
    stored?: Record<string, string>;
    systemDark?: boolean | null;
  }) {
    const store = new MemoryStorage();
    for (const [key, value] of Object.entries(options.stored ?? {})) store.setItem(key, value);
    const attributes: Record<string, string> = {};
    const meta = { content: "", setAttribute(_k: string, v: string) { this.content = v; } };
    const document = {
      documentElement: {
        style: {} as CSSStyleDeclaration,
        setAttribute(key: string, value: string) { attributes[key] = value; },
      },
      querySelector: (selector: string) => (selector === 'meta[name="theme-color"]' ? meta : null),
    };
    const window = {
      localStorage: store,
      matchMedia:
        options.systemDark === null || options.systemDark === undefined
          ? undefined
          : () => ({ matches: options.systemDark }),
    };
    // eslint-disable-next-line no-new-func
    new Function("window", "document", schemeBootScript())(window, document);
    return { store, attributes, meta };
  }

  it("sets light for a fresh system preference and cleans legacy keys", () => {
    const { store, attributes, meta } = runBoot({
      stored: { "ppipac.appearance.v2": "yord", "ppipac.appearance.scheme.v2": "dark" },
      systemDark: null,
    });
    expect(attributes["data-m3-scheme"]).toBe("light");
    expect(meta.content).toBe("#FEF7FF");
    expect(store.getItem("ppipac.appearance.v2")).toBeNull();
    expect(store.getItem("ppipac.appearance.scheme.v2")).toBeNull();
  });

  it("follows the OS dark preference when scheme is system", () => {
    const { attributes, meta } = runBoot({ stored: { [SCHEME_STORAGE_KEY]: "system" }, systemDark: true });
    expect(attributes["data-m3-scheme"]).toBe("dark");
    expect(meta.content).toBe("#141218");
  });

  it("honours an explicit stored light/dark choice over the OS", () => {
    const light = runBoot({ stored: { [SCHEME_STORAGE_KEY]: "light" }, systemDark: true });
    expect(light.attributes["data-m3-scheme"]).toBe("light");
    const dark = runBoot({ stored: { [SCHEME_STORAGE_KEY]: "dark" }, systemDark: false });
    expect(dark.attributes["data-m3-scheme"]).toBe("dark");
  });

  it("ignores unknown stored values and never reads legacy keys", () => {
    const { attributes, store } = runBoot({
      stored: { [SCHEME_STORAGE_KEY]: "yord", "ppipac.appearance.v2": "yord" },
      systemDark: true,
    });
    expect(attributes["data-m3-scheme"]).toBe("dark");
    expect(store.getItem(LEGACY_APPEARANCE_STORAGE_KEYS[0])).toBeNull();
  });
});
