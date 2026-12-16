//Co-created by ai DeepSeek V4.1 Flash 1017
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The palette file: one selection line, plus an optional `custom|…` line. Same
 * fake document directory the appearance tests use, because `palettes.ts` reads
 * the device at module load.
 */
const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  unreadable: false,
}));
const reloadAsync = vi.hoisted(() => vi.fn(() => Promise.resolve()));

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

vi.mock("expo-updates", () => ({ reloadAsync }));

import {
  applyCustomPalette,
  applyPalette,
  isPaletteId,
  PALETTES,
  paletteById,
  readCustomPalette,
  readPaletteId,
  resetPalette,
  USER_PALETTES,
  writeCustomPalette,
  writePaletteId,
  type PaletteId,
} from "./palettes";

const PALETTE_FILE = "ppipac-palette.txt";

const CUSTOM = {
  base: "graphite" as const,
  colors: {
    ground: "#141312",
    surface: "#1A1917",
    ink: "#F2EDE4",
    accent: "#D9A441",
  },
};

beforeEach(() => {
  store.files.clear();
  store.unreadable = false;
  reloadAsync.mockClear();
});

describe("the ppipac palette row", () => {
  it("offers the five originals and no mode-only block", () => {
    expect(USER_PALETTES.map((palette) => palette.id)).toEqual([
      "graphite",
      "moss",
      "cobalt",
      "violet",
      "clay",
    ]);
    for (const palette of USER_PALETTES) {
      expect(palette.modeOnly, palette.id).not.toBe(true);
    }
    // The mode blocks still exist and still resolve; they are just not a choice.
    for (const id of [
      "whatsapp-day",
      "whatsapp-night",
      "beeper",
      "instagram-day",
      "instagram-night",
    ] as const) {
      expect(isPaletteId(id)).toBe(true);
      expect(paletteById(id).modeOnly).toBe(true);
    }
  });

  it("names colour, not another app", () => {
    for (const palette of PALETTES) {
      expect(palette.name, palette.id).not.toMatch(
        /whatsapp|instagram|beeper/i,
      );
    }
    // The ids are unchanged on purpose: stored selections must still resolve.
    expect(paletteById("whatsapp-day").name).toBe("Linen");
    expect(paletteById("whatsapp-night").name).toBe("Pine");
    expect(paletteById("beeper").name).toBe("Steel");
    expect(paletteById("instagram-day").name).toBe("Paper");
    expect(paletteById("instagram-night").name).toBe("Ink");
  });
});

describe("palette selection", () => {
  it("defaults to graphite when the file is missing or broken", () => {
    expect(readPaletteId()).toBe("graphite");
    store.files.set(PALETTE_FILE, "myspace");
    expect(readPaletteId()).toBe("graphite");
    store.files.set(PALETTE_FILE, "beeper");
    store.unreadable = true;
    expect(readPaletteId()).toBe("graphite");
  });

  it("migrates a legacy app-named palette to graphite", () => {
    for (const id of [
      "whatsapp-day",
      "whatsapp-night",
      "beeper",
      "instagram-day",
      "instagram-night",
    ] as const) {
      store.files.set(PALETTE_FILE, id);
      expect(readPaletteId(), id).toBe("graphite");
      // Reading does not destroy the old id; the next write replaces it.
      expect(store.files.get(PALETTE_FILE)).toBe(id);
    }
  });

  it("round-trips a stock id", () => {
    writePaletteId("moss");
    expect(store.files.get(PALETTE_FILE)).toBe("moss");
    expect(readPaletteId()).toBe("moss");
  });
});

describe("custom palette storage", () => {
  it("writes the four colours and selects custom", () => {
    writeCustomPalette(CUSTOM);
    expect(readPaletteId()).toBe("custom");
    expect(readCustomPalette()).toEqual(CUSTOM);
    const derived = paletteById("custom");
    expect(derived.colors.ground).toBe(CUSTOM.colors.ground);
    expect(derived.colors.surface).toBe(CUSTOM.colors.surface);
    expect(derived.colors.wall).toBe(CUSTOM.colors.ground);
  });

  it("survives choosing a stock palette in between", () => {
    writeCustomPalette(CUSTOM);
    writePaletteId("clay");
    expect(readPaletteId()).toBe("clay");
    // The custom line is kept next to the selection, so coming back is a tap.
    expect(readCustomPalette()).toEqual(CUSTOM);
    writePaletteId("custom");
    // The stock writer refuses a bare `custom` id: it would select a palette
    // with no four colours to paint.
    expect(readPaletteId()).toBe("clay");
  });

  it("falls back to graphite when the custom line is broken", () => {
    store.files.set(PALETTE_FILE, "custom\ncustom|graphite|#141312");
    expect(readPaletteId()).toBe("graphite");
    expect(readCustomPalette()).toBeNull();
    // With no stored choice, `custom` still paints graphite's four roles.
    expect(paletteById("custom").colors.ground).toBe(
      paletteById("graphite").colors.ground,
    );
  });

  it("forgets the custom colours on a full reset", () => {
    writeCustomPalette(CUSTOM);
    resetPalette();
    expect(readPaletteId()).toBe("graphite");
    // Gone, not merely deselected: picking "custom" later cannot revive them.
    expect(readCustomPalette()).toBeNull();
  });

  it("repaints once through the same writer", async () => {
    applyCustomPalette(CUSTOM);
    expect(readPaletteId()).toBe("custom");
    await vi.waitFor(() => expect(reloadAsync).toHaveBeenCalledTimes(1));
  });
});

it("refuses a bare custom id from the stock writer", async () => {
  writePaletteId("custom" as PaletteId);
  expect(store.files.has(PALETTE_FILE)).toBe(false);
  applyPalette("custom");
  await vi.waitFor(() => expect(reloadAsync).toHaveBeenCalledTimes(1));
  expect(store.files.has(PALETTE_FILE)).toBe(false);
});
