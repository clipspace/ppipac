import { afterEach, describe, expect, it, vi } from "vitest";

import {
  applyAppearanceToDocument,
  readStoredAppearance,
  type StoredAppearanceState,
} from "../components/appearance-provider";
import {
  APPEARANCE_CSS_VARS,
  APPEARANCE_STORAGE_KEY,
  effectiveAppearanceTokens,
  tokensToCssVariables,
} from "./appearance";
import { DEFAULT_APPEARANCE_EXTRAS } from "./appearance-choices";
import type { CustomPaletteChoice } from "./palette-custom";

const CUSTOM: CustomPaletteChoice = {
  base: "graphite",
  colors: {
    ground: "#101820",
    surface: "#1B2630",
    ink: "#F1F5F9",
    accent: "#4FC3F7",
  },
};

interface FakeDoc {
  doc: Pick<Document, "documentElement" | "querySelector">;
  attrs: Record<string, string>;
  style: Record<string, string>;
  meta: { content: string };
}

function fakeDoc(initialStyle: Record<string, string> = {}): FakeDoc {
  const attrs: Record<string, string> = {};
  const style: Record<string, string> = { ...initialStyle };
  const meta = { content: "" };
  const root = {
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
    },
  };
  const doc = {
    documentElement: root,
    querySelector(selector: string) {
      return selector === 'meta[name="theme-color"]' ? meta : null;
    },
  };
  return {
    doc: doc as unknown as Pick<
      Document,
      "documentElement" | "querySelector"
    >,
    attrs,
    style,
    meta,
  };
}

function state(
  patch: Partial<StoredAppearanceState> = {},
): StoredAppearanceState {
  return {
    mode: "yord",
    schemePreference: "system",
    paletteSelection: null,
    customPalette: null,
    extras: { ...DEFAULT_APPEARANCE_EXTRAS },
    ...patch,
  };
}

describe("appearance provider document paint", () => {
  it("paints YORD attributes and pauses a stored wallpaper", () => {
    const fake = fakeDoc();
    applyAppearanceToDocument(
      state({
        mode: "yord",
        extras: {
          wallpaper: "data:image/png;base64,AAAA",
          avatarShape: "rounded",
          emojiOnlyBackground: false,
        },
      }),
      "dark",
      fake.doc,
    );
    expect(fake.attrs).toEqual({
      "data-appearance": "yord",
      "data-appearance-scheme": "dark",
      "data-avatar-shape": "rounded",
      "data-emoji-background": "off",
      "data-wallpaper": "off",
    });
    expect(fake.style).toEqual({});
    expect(fake.meta.content).toBe(
      effectiveAppearanceTokens("yord", "dark").paperSunk,
    );
  });

  it("applies a ppipac stock palette with escaped wallpaper and theme color", () => {
    const fake = fakeDoc();
    const wallpaper = 'data:image/png;base64,AA"BB\\CC';
    const input = state({
      mode: "ppipac",
      paletteSelection: "moss",
      extras: {
        wallpaper,
        avatarShape: "square",
        emojiOnlyBackground: true,
      },
    });
    applyAppearanceToDocument(input, "light", fake.doc);
    const tokens = effectiveAppearanceTokens("ppipac", "light", "moss");
    expect(fake.attrs["data-appearance"]).toBe("ppipac");
    expect(fake.attrs["data-appearance-scheme"]).toBe("light");
    expect(fake.attrs["data-avatar-shape"]).toBe("square");
    expect(fake.attrs["data-emoji-background"]).toBe("on");
    expect(fake.attrs["data-wallpaper"]).toBe("on");
    expect(fake.attrs["data-palette"]).toBe("moss");
    expect(fake.style).toEqual({
      ...tokensToCssVariables(tokens),
      "--appearance-wallpaper": `url("${wallpaper.replace(/["\\]/g, "\\$&")}")`,
    });
    expect(fake.meta.content).toBe(tokens.paperSunk);
  });

  it("paints a saved custom palette and clears stale state when leaving it", () => {
    const fake = fakeDoc({ "--color-paper": "#123456" });
    const custom = state({
      mode: "ppipac",
      paletteSelection: "custom",
      customPalette: CUSTOM,
    });
    applyAppearanceToDocument(custom, "dark", fake.doc);
    const tokens = effectiveAppearanceTokens("ppipac", "dark", "custom", CUSTOM);
    expect(fake.attrs["data-palette"]).toBe("custom");
    expect(fake.style).toEqual(tokensToCssVariables(tokens));
    expect(fake.meta.content).toBe(tokens.paperSunk);

    applyAppearanceToDocument(state({ mode: "yord" }), "dark", fake.doc);
    expect(fake.attrs["data-palette"]).toBeUndefined();
    expect(fake.attrs["data-wallpaper"]).toBe("off");
    for (const variable of Object.values(APPEARANCE_CSS_VARS)) {
      expect(fake.style[variable]).toBeUndefined();
    }
    expect(fake.meta.content).toBe(
      effectiveAppearanceTokens("yord", "dark").paperSunk,
    );
  });

  it("ignores a custom selection without stored colours and tolerates no document", () => {
    const fake = fakeDoc({ "--color-paper": "#abcdef" });
    applyAppearanceToDocument(
      state({ mode: "ppipac", paletteSelection: "custom", customPalette: null }),
      "dark",
      fake.doc,
    );
    expect(fake.attrs["data-palette"]).toBeUndefined();
    expect(fake.style).toEqual({});
    expect(() => applyAppearanceToDocument(state(), "dark", null)).not.toThrow();
  });
});

describe("appearance provider storage read", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back to the boot-painted mode when storage is blocked", () => {
    const attributes: Record<string, string> = {
      "data-appearance": "whatsapp",
    };
    const fakeDoc = {
      documentElement: {
        getAttribute(name: string) {
          return attributes[name] ?? null;
        },
      },
    };
    const fakeWindow = {
      get localStorage(): Storage {
        throw new Error("blocked");
      },
      matchMedia() {
        return { matches: false };
      },
    };
    vi.stubGlobal("document", fakeDoc);
    vi.stubGlobal("window", fakeWindow);
    const stored = readStoredAppearance();
    expect(stored.mode).toBe("whatsapp");
    expect(stored.scheme).toBe("dark");
    expect(stored.paletteSelection).toBeNull();
    expect(stored.customPalette).toBeNull();
    expect(stored.extras).toEqual(DEFAULT_APPEARANCE_EXTRAS);
  });

  it("reads stored mode, palette, custom palette and extras", () => {
    const store: Record<string, string> = {
      [APPEARANCE_STORAGE_KEY]: "ppipac",
      "ppipac.appearance.scheme.v2": "light",
      "ppipac.appearance.palette.v1": "custom",
      "ppipac.appearance.custom-palette.v1":
        "custom|graphite|#101820|#1B2630|#F1F5F9|#4FC3F7",
      "ppipac.appearance.extras.v1": JSON.stringify({
        wallpaper: null,
        avatarShape: "rounded",
        emojiOnlyBackground: false,
      }),
    };
    const attributes: Record<string, string> = {};
    const fakeWindow = {
      localStorage: {
        getItem(key: string) {
          return Object.prototype.hasOwnProperty.call(store, key)
            ? store[key]!
            : null;
        },
        setItem(key: string, value: string) {
          store[key] = value;
        },
        removeItem(key: string) {
          delete store[key];
        },
      },
      matchMedia() {
        return { matches: false };
      },
    };
    vi.stubGlobal("document", {
      documentElement: {
        getAttribute(name: string) {
          return attributes[name] ?? null;
        },
        setAttribute(name: string, value: string) {
          attributes[name] = value;
        },
      },
    });
    vi.stubGlobal("window", fakeWindow);
    const stored = readStoredAppearance();
    expect(stored.mode).toBe("ppipac");
    expect(stored.scheme).toBe("light");
    expect(stored.paletteSelection).toBe("custom");
    expect(stored.customPalette).toEqual(CUSTOM);
    expect(stored.extras.avatarShape).toBe("rounded");
    expect(stored.extras.emojiOnlyBackground).toBe(false);
  });
});
