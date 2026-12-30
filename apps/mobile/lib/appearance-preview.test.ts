//Co-created by ai DeepSeek V4.1 Flash 1017
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `appearance.ts` and `palettes.ts` touch the native file system, so both are
 * imported behind the same fake document directory `appearance.test.ts` uses.
 * The preview itself is pure: it never reads the file system.
 */
const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  unreadable: false,
}));

vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    readonly name: string;
    constructor(_directory: string, name: string) {
      this.name = name;
    }
    get exists() {
      return store.files.has(this.name);
    }
    textSync() {
      if (store.unreadable) throw new Error(`unreadable ${this.name}`);
      const value = store.files.get(this.name);
      if (value === undefined) throw new Error(`missing ${this.name}`);
      return value;
    }
    writeSync(text: string) {
      store.files.set(this.name, text);
    }
  },
}));

vi.mock("expo-updates", () => ({
  reloadAsync: vi.fn(() => Promise.resolve()),
}));

import {
  APPEARANCES,
  APPEARANCE_MODES,
  bubbleTokensFor,
  paletteForAppearance,
  type AppearanceMode,
} from "./appearance";
import {
  appearancePreviewTokens,
  type AppearancePreviewTokens,
} from "./appearance-preview";
import { PALETTES, paletteById, type PaletteScheme } from "./palettes";
import {
  compositeOver,
  contrastRatio,
  parseSchemePreference,
  resolveScheme,
  schemePalette,
} from "./scheme";
import { variantFor } from "./variant";
import { bubbleFrame } from "./variant-style";

const SCHEMES: PaletteScheme[] = ["light", "dark"];
const SCHEME_PREFERENCES = ["system", "light", "dark"] as const;

beforeEach(() => {
  store.files.clear();
  store.unreadable = false;
});

describe("scheme resolver", () => {
  it("lets an explicit choice win over the device", () => {
    for (const preference of ["light", "dark"] as const) {
      expect(resolveScheme(preference, "light")).toBe(preference);
      expect(resolveScheme(preference, "dark")).toBe(preference);
      expect(resolveScheme(preference, null)).toBe(preference);
    }
  });

  it("follows the device for system", () => {
    expect(resolveScheme("system", "light")).toBe("light");
    expect(resolveScheme("system", "dark")).toBe("dark");
  });

  it("falls back to dark when the device reports nothing", () => {
    // The web smoke build has no device scheme; ppipac's first ground is dark.
    expect(resolveScheme("system", null)).toBe("dark");
    expect(resolveScheme("system", undefined)).toBe("dark");
  });

  it("parses a stored value and defaults unknown input to system", () => {
    expect(parseSchemePreference(" light ")).toBe("light");
    expect(parseSchemePreference("dark")).toBe("dark");
    expect(parseSchemePreference("system")).toBe("system");
    expect(parseSchemePreference("sepia")).toBe("system");
    expect(parseSchemePreference("DARK")).toBe("system");
    expect(parseSchemePreference(42)).toBe("system");
    expect(parseSchemePreference(null)).toBe("system");
  });
});

describe("scheme palette derivation", () => {
  it("leaves a palette already in the requested scheme untouched", () => {
    const graphite = paletteById("graphite");
    expect(schemePalette(graphite, "dark")).toBe(graphite);
    const day = paletteById("whatsapp-day");
    expect(schemePalette(day, "light")).toBe(day);
  });

  it("mirrors every palette into the opposite scheme with a complete block", () => {
    const required = Object.keys(paletteById("graphite").colors).filter(
      (key) => key !== "linkOut" && key !== "metaOut",
    );
    for (const palette of PALETTES) {
      for (const scheme of SCHEMES) {
        const mirrored = schemePalette(palette, scheme);
        expect(mirrored.id, palette.id).toBe(palette.id);
        expect(mirrored.scheme, palette.id).toBe(scheme);
        for (const key of required) {
          const value = (mirrored.colors as unknown as Record<string, unknown>)[key];
          expect(typeof value, `${palette.id}.${scheme}.${key}`).toBe("string");
          expect((value as string).length, `${palette.id}.${scheme}.${key}`).toBeGreaterThan(0);
        }
        for (const [key, value] of Object.entries(mirrored.colors)) {
          if (value === undefined) continue; // optional linkOut/metaOut
          expect(typeof value, `${palette.id}.${scheme}.${key}`).toBe("string");
          expect(value.length, `${palette.id}.${scheme}.${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it("derives a readable light block from every dark palette", () => {
    for (const palette of PALETTES.filter((entry) => entry.scheme === "dark")) {
      const light = schemePalette(palette, "light").colors;
      expect(light.wall, palette.id).not.toBe(light.text);
      expect(contrastRatio(light.text, light.wall), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.muted, light.wall), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.bubbleInText, light.bubbleIn), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.bubbleOutText, light.bubbleOut), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.meta, light.bubbleIn), palette.id).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light.accentInk, light.accent), palette.id).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("appearance preview tokens", () => {
  const everyCombination = (): Array<{
    id: AppearanceMode;
    scheme: PaletteScheme;
    paletteId: string;
    tokens: AppearancePreviewTokens;
  }> =>
    APPEARANCE_MODES.flatMap((id) =>
      SCHEMES.flatMap((scheme) =>
        PALETTES.map((palette) => ({
          id,
          scheme,
          paletteId: palette.id,
          tokens: appearancePreviewTokens(id, scheme, palette),
        })),
      ),
    );

  it("returns a complete set for every mode, scheme and palette", () => {
    const reference = Object.keys(
      appearancePreviewTokens("ppipac", "dark", paletteById("graphite")),
    ).sort();
    for (const { id, scheme, paletteId, tokens } of everyCombination()) {
      expect(Object.keys(tokens).sort(), `${id}/${scheme}/${paletteId}`).toEqual(reference);
      for (const [key, value] of Object.entries(tokens)) {
        const label = `${id}/${scheme}/${paletteId}/${key}`;
        if (typeof value === "number") {
          expect(Number.isFinite(value), label).toBe(true);
          expect(value, label).toBeGreaterThanOrEqual(0);
        } else {
          expect(value, label).not.toBeUndefined();
          expect(value.length, label).toBeGreaterThan(0);
        }
      }
    }
  });

  it("makes ppipac follow the active palette", () => {
    for (const scheme of SCHEMES) {
      const graphite = appearancePreviewTokens("ppipac", scheme, paletteById("graphite"));
      const clay = appearancePreviewTokens("ppipac", scheme, paletteById("clay"));
      expect(graphite.wallColor).toBe(
        schemePalette(paletteById("graphite"), scheme).colors.wall,
      );
      expect(clay.wallColor).toBe(
        schemePalette(paletteById("clay"), scheme).colors.wall,
      );
      // The accent survives the scheme mirror, so the palettes stay distinct.
      expect(graphite.sendColor).not.toBe(clay.sendColor);
      expect(clay.outgoingColor).toBe(
        schemePalette(paletteById("clay"), scheme).colors.bubbleOut,
      );
    }
  });

  it("ignores the user palette for a mode that pins its own", () => {
    const moss = appearancePreviewTokens("whatsapp", "dark", paletteById("moss"));
    const clay = appearancePreviewTokens("whatsapp", "dark", paletteById("clay"));
    expect(moss).toEqual(clay);
    expect(moss.wallColor).toBe(paletteById("whatsapp-night").colors.wall);
  });

  it("keeps the sets different where the modes really differ", () => {
    const dark = APPEARANCE_MODES.map((id) =>
      appearancePreviewTokens(id, "dark", paletteById("graphite")),
    );
    // Five looks: YORD's wall is Instagram's black canvas, its fill is the
    // fifth distinct outgoing colour; radii collapse to three steps.
    expect(new Set(dark.map((tokens) => tokens.wallColor)).size).toBe(4);
    expect(new Set(dark.map((tokens) => tokens.outgoingColor)).size).toBe(5);
    expect(new Set(dark.map((tokens) => tokens.bubbleRadius)).size).toBeGreaterThanOrEqual(3);
    // Only ppipac draws a tail corner.
    expect(
      APPEARANCE_MODES.filter(
        (id) =>
          appearancePreviewTokens(id, "dark", paletteById("graphite")).tailRadius > 0,
      ),
    ).toEqual(["ppipac"]);
  });

  it("derives the bubble box from the mode's variant, not a literal", () => {
    // The preview and `message-row.tsx` resolve the same tokens through the
    // same `variantFor` + `bubbleFrame`, so a mode's measured box cannot drift
    // between the card and the chat.
    for (const id of APPEARANCE_MODES) {
      for (const scheme of SCHEMES) {
        const palette = paletteById("graphite");
        const resolved = paletteForAppearance(id, scheme, palette);
        const bubble = bubbleTokensFor(id, resolved, scheme);
        const frame = bubbleFrame(bubble, variantFor(id, bubble));
        const tokens = appearancePreviewTokens(id, scheme, palette);
        const label = `${id}/${scheme}`;
        expect(tokens.bubbleRadius, label).toBe(frame.borderRadius);
        expect(tokens.bubblePadX, label).toBe(frame.paddingHorizontal);
        expect(tokens.bubblePadTop, label).toBe(frame.paddingTop);
        expect(tokens.bubblePadBottom, label).toBe(frame.paddingBottom);
        expect(tokens.bubbleMaxWidthPct, label).toBe(frame.maxWidthPercent);
        // The line box is the real one, scaled to the miniature's 10.5 pt body.
        expect(tokens.bubbleLineHeight, label).toBeCloseTo(
          (frame.lineHeight * 10.5) / 16,
          5,
        );
      }
    }
  });

  it("draws WhatsApp's measured box instead of ppipac's", () => {
    // The bug this replaces: the card hardcoded 11/8/10 and 80 %, so WhatsApp
    // was previewed with ppipac's bubble while the real bubble drew 10/6/6.
    const whatsapp = appearancePreviewTokens(
      "whatsapp",
      "dark",
      paletteById("graphite"),
    );
    expect({
      x: whatsapp.bubblePadX,
      top: whatsapp.bubblePadTop,
      bottom: whatsapp.bubblePadBottom,
      radius: whatsapp.bubbleRadius,
      maxWidth: whatsapp.bubbleMaxWidthPct,
    }).toEqual({ x: 10, top: 6, bottom: 6, radius: 10, maxWidth: 79 });

    const ppipac = appearancePreviewTokens(
      "ppipac",
      "dark",
      paletteById("graphite"),
    );
    expect({
      x: ppipac.bubblePadX,
      top: ppipac.bubblePadTop,
      bottom: ppipac.bubblePadBottom,
      radius: ppipac.bubbleRadius,
      maxWidth: ppipac.bubbleMaxWidthPct,
    }).toEqual({ x: 11, top: 8, bottom: 10, radius: 16, maxWidth: 79 });

    // The compact default bubble uses WhatsApp's 20 pt line box; YORD's
    // default padding is tighter too while ppipac keeps its own 11/8/10.
    expect(whatsapp.bubbleLineHeight).toBe(ppipac.bubbleLineHeight);
    const yord = appearancePreviewTokens(
      "yord",
      "dark",
      paletteById("graphite"),
    );
    expect({
      x: yord.bubblePadX,
      top: yord.bubblePadTop,
      bottom: yord.bubblePadBottom,
      radius: yord.bubbleRadius,
      maxWidth: yord.bubbleMaxWidthPct,
    }).toEqual({ x: 9, top: 6, bottom: 8, radius: 16, maxWidth: 79 });
  });

  it("keeps the composer and mode differences it really has", () => {
    // The composer radius is a live chrome token: WhatsApp really is 24.
    expect(
      appearancePreviewTokens("whatsapp", "dark", paletteById("graphite"))
        .composerRadius,
    ).toBe(24);
    expect(
      appearancePreviewTokens("ppipac", "dark", paletteById("graphite"))
        .composerRadius,
    ).toBe(22);
  });

  it("renders different sets in light and dark for every mode", () => {
    for (const id of APPEARANCE_MODES) {
      const dark = appearancePreviewTokens(id, "dark", paletteById("graphite"));
      const light = appearancePreviewTokens(id, "light", paletteById("graphite"));
      // Ground and text must differ; a mode's identifying fill may not
      // (Instagram's #3797F0 reply is the same blue in both schemes).
      expect(dark.wallColor, id).not.toBe(light.wallColor);
      expect(dark.rowTitle, id).not.toBe(light.rowTitle);
    }
  });

  it("holds the readable pairs it renders, in both schemes", () => {
    for (const { id, scheme, paletteId, tokens } of everyCombination()) {
      const label = `${id}/${scheme}/${paletteId}`;
      const body = (ink: string, fill: string) =>
        expect(contrastRatio(ink, fill), `${label}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      body(tokens.rowTitle, tokens.rowColor);
      body(tokens.rowSnippet, tokens.rowColor);
      body(tokens.rowTime, tokens.rowColor);
      body(tokens.incomingText, tokens.incomingColor);
      body(tokens.outgoingText, tokens.outgoingColor);
      body(tokens.incomingMeta, tokens.incomingColor);
      body(tokens.outgoingMeta, tokens.outgoingColor);
      body(tokens.unreadBadgeText, tokens.unreadBadge);
      body(tokens.sendInk, tokens.sendColor);
      body(tokens.composerInk, tokens.composerColor);
      // A hairline is decoration, not text: it only has to be visible.
      expect(
        contrastRatio(
          compositeOver(tokens.dividerColor, tokens.wallColor),
          tokens.wallColor,
        ),
        `${label}: divider`,
      ).toBeGreaterThan(1.1);
    }
  });

  it("exposes every stored scheme preference", () => {
    for (const preference of SCHEME_PREFERENCES) {
      expect(resolveScheme(preference, "light")).toBeTruthy();
    }
    expect(APPEARANCES).toHaveLength(APPEARANCE_MODES.length);
  });
});
