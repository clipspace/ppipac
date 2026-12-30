//Co-created by ai DeepSeek V4.1 Flash 1017
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * `palettes.ts` and `appearance.ts` touch the native file system, so both
 * modules are imported with a fake document directory. The store is shared
 * through `vi.hoisted` because the factory is hoisted above the imports.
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
    delete() {
      store.files.delete(this.name);
    }
  },
}));

vi.mock("expo-updates", () => ({ reloadAsync }));

import {
  APPEARANCES,
  APPEARANCE_MODES,
  DEFAULT_APPEARANCE,
  appearanceById,
  appearanceOverridesPalette,
  applyAppearanceMode,
  bubbleTokensFor,
  chromeTokensFor,
  hasStoredAppearanceMode,
  isAppearanceMode,
  paletteForAppearance,
  parseAppearanceMode,
  readAppearanceMode,
  writeAppearanceMode,
  type AppearanceMode,
  type BubbleTokens,
} from "./appearance";
import {
  isPaletteId,
  PALETTES,
  paletteById,
  readPaletteId,
  senderNameColor,
  SENDER_NAME_COLORS,
  USER_PALETTES,
  writePaletteId,
  type PaletteId,
} from "./palettes";

const APPEARANCE_FILE = "ppipac-appearance-v2.txt";
const LEGACY_APPEARANCE_FILE = "ppipac-appearance.txt";
const PALETTE_FILE = "ppipac-palette.txt";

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

/** WCAG 2.1 contrast; every shipped text/fill pair must clear 4.5:1. */
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((high as number) + 0.05) / ((low as number) + 0.05);
}

function expectReadable(label: string, ink: string, fill: string): void {
  expect(contrast(ink, fill), `${label}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
}

beforeEach(() => {
  store.files.clear();
  store.unreadable = false;
  reloadAsync.mockClear();
});

describe("appearance mode registry", () => {
  it("offers the documented modes in order, YORD first as the default", () => {
    expect(DEFAULT_APPEARANCE).toBe("yord");
    expect(APPEARANCE_MODES).toEqual([
      "yord",
      "ppipac",
      "beeper",
      "whatsapp",
      "instagram",
    ]);
    expect(APPEARANCES.map((mode) => mode.name)).toEqual([
      "YORD",
      "ppipac",
      "Beeper",
      "WhatsApp",
      "Instagram",
    ]);
  });

  it("carries an honest note for every mode", () => {
    for (const mode of APPEARANCES) {
      expect(mode.note.length, mode.id).toBeGreaterThan(12);
      expect(mode.note, mode.id).not.toMatch(/clone|exact copy/i);
    }
    // The notes name the app they approximate; nothing is copied from it.
    expect(appearanceById("whatsapp").note).toContain("WhatsApp");
    expect(appearanceById("instagram").note).toContain("DM");
  });

  it("falls back to yord for an unknown id", () => {
    expect(appearanceById("myspace").id).toBe("yord");
    expect(appearanceById("").id).toBe("yord");
    expect(isAppearanceMode("myspace")).toBe(false);
    expect(isAppearanceMode("whatsapp")).toBe(true);
    expect(parseAppearanceMode(null)).toBe("yord");
    expect(parseAppearanceMode(42)).toBe("yord");
  });

  it("trims stored values and rejects anything unknown", () => {
    expect(parseAppearanceMode(" whatsapp\n")).toBe("whatsapp");
    expect(parseAppearanceMode("WHATSAPP")).toBe("yord");
    expect(parseAppearanceMode("telegram")).toBe("yord");
  });

  it("pins a palette that exists and matches the mode scheme", () => {
    for (const mode of APPEARANCES) {
      expect(isPaletteId(mode.paletteId), mode.id).toBe(true);
      expect(paletteById(mode.paletteId).scheme, mode.id).toBe(mode.scheme);
    }
    expect(appearanceById("whatsapp").paletteId).toBe("whatsapp-night");
    expect(appearanceById("instagram").paletteId).toBe("instagram-night");
  });

  it("only lets ppipac keep the user's palette", () => {
    expect(appearanceOverridesPalette("ppipac")).toBe(false);
    for (const mode of APPEARANCES.filter((entry) => entry.id !== "ppipac")) {
      expect(appearanceOverridesPalette(mode.id), mode.id).toBe(true);
    }
  });
});

describe("appearance persistence", () => {
  it("defaults to yord when the file is missing", () => {
    expect(readAppearanceMode()).toBe("yord");
  });

  it("tells a stored mode from the default", () => {
    // "yord" is also what a missing file reads as, so the onboarding gate
    // cannot use readAppearanceMode() to decide whether a look was chosen.
    expect(hasStoredAppearanceMode()).toBe(false);
    writeAppearanceMode("ppipac");
    expect(hasStoredAppearanceMode()).toBe(true);
    store.files.delete(APPEARANCE_FILE);
    expect(hasStoredAppearanceMode()).toBe(false);
    store.unreadable = true;
    store.files.set(APPEARANCE_FILE, "beeper");
    expect(hasStoredAppearanceMode()).toBe(true);
    store.unreadable = false;
  });

  it("counts a legacy appearance file as stored for the onboarding gate", () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "ppipac");
    expect(hasStoredAppearanceMode()).toBe(true);
    store.files.delete(LEGACY_APPEARANCE_FILE);
    expect(hasStoredAppearanceMode()).toBe(false);
  });

  it("keeps a known id and rejects an unknown one", () => {
    store.files.set(APPEARANCE_FILE, "beeper");
    expect(readAppearanceMode()).toBe("beeper");

    store.files.set(APPEARANCE_FILE, "myspace");
    expect(readAppearanceMode()).toBe("yord");

    store.files.set(APPEARANCE_FILE, "  instagram  \n");
    expect(readAppearanceMode()).toBe("instagram");
  });

  it("defaults when the file cannot be read", () => {
    store.files.set(APPEARANCE_FILE, "beeper");
    store.unreadable = true;
    expect(readAppearanceMode()).toBe("yord");
    store.unreadable = false;
  });

  it("migrates the legacy default ppipac to yord, writes v2 and removes legacy", () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "ppipac");
    expect(readAppearanceMode()).toBe("yord");
    expect(store.files.get(APPEARANCE_FILE)).toBe("yord");
    // One-time migration: the old file is gone, so the v2 store decides.
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
    expect(hasStoredAppearanceMode()).toBe(true);
  });

  it("keeps an explicit non-default legacy choice and migrates it once", () => {
    for (const id of ["whatsapp", "beeper", "instagram", "yord"] as const) {
      store.files.clear();
      store.files.set(LEGACY_APPEARANCE_FILE, ` ${id} \n`);
      expect(readAppearanceMode(), id).toBe(id);
      expect(store.files.get(APPEARANCE_FILE), id).toBe(id);
      expect(store.files.has(LEGACY_APPEARANCE_FILE), id).toBe(false);
      expect(hasStoredAppearanceMode(), id).toBe(true);
    }
  });

  it("migrates an unknown or unreadable legacy value to yord and cleans it up", () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "myspace");
    expect(readAppearanceMode()).toBe("yord");
    expect(store.files.get(APPEARANCE_FILE)).toBe("yord");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
    expect(hasStoredAppearanceMode()).toBe(true);

    // Corrupt / unreadable legacy content: keep the default YORD but still
    // finish the one-time migration so the legacy key is not left behind.
    store.files.clear();
    store.files.set(LEGACY_APPEARANCE_FILE, "beeper");
    store.unreadable = true;
    expect(readAppearanceMode()).toBe("yord");
    expect(store.files.get(APPEARANCE_FILE)).toBe("yord");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
    store.unreadable = false;
    expect(hasStoredAppearanceMode()).toBe(true);
  });

  it("retries the migration when writing v2 fails, keeping the legacy file", () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "instagram");
    const write = vi.spyOn(store.files, "set").mockImplementation(() => {
      throw new Error("read-only");
    });
    expect(readAppearanceMode()).toBe("instagram");
    expect(store.files.has(APPEARANCE_FILE)).toBe(false);
    expect(store.files.get(LEGACY_APPEARANCE_FILE)).toBe("instagram");
    write.mockRestore();

    expect(readAppearanceMode()).toBe("instagram");
    expect(store.files.get(APPEARANCE_FILE)).toBe("instagram");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
  });

  it("is idempotent and never lets a legacy file override an explicit v2 choice", () => {
    store.files.set(LEGACY_APPEARANCE_FILE, "whatsapp");
    expect(readAppearanceMode()).toBe("whatsapp");
    expect(store.files.get(APPEARANCE_FILE)).toBe("whatsapp");
    // Re-running the read keeps the migrated value and writes nothing new.
    expect(readAppearanceMode()).toBe("whatsapp");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);

    // An explicit v2 choice (ppipac is no longer the legacy default) stays.
    writeAppearanceMode("ppipac");
    expect(readAppearanceMode()).toBe("ppipac");
    expect(store.files.get(APPEARANCE_FILE)).toBe("ppipac");

    // Even a legacy file that reappears cannot override v2; v2 stays and the
    // stale legacy file is cleaned up.
    store.files.set(LEGACY_APPEARANCE_FILE, "beeper");
    expect(readAppearanceMode()).toBe("ppipac");
    expect(store.files.get(APPEARANCE_FILE)).toBe("ppipac");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);

    store.files.set(LEGACY_APPEARANCE_FILE, "ppipac");
    store.files.set(APPEARANCE_FILE, "instagram");
    expect(readAppearanceMode()).toBe("instagram");
    expect(store.files.get(APPEARANCE_FILE)).toBe("instagram");
    expect(store.files.has(LEGACY_APPEARANCE_FILE)).toBe(false);
  });

  it("never writes the palette file, and vice versa", () => {
    writeAppearanceMode("whatsapp");
    expect(store.files.get(APPEARANCE_FILE)).toBe("whatsapp");
    expect(store.files.has(PALETTE_FILE)).toBe(false);

    writePaletteId("moss");
    writeAppearanceMode("instagram");
    expect(store.files.get(APPEARANCE_FILE)).toBe("instagram");
    expect(store.files.get(PALETTE_FILE)).toBe("moss");
    expect(readPaletteId()).toBe("moss");
  });

  it("leaves the user's palette alone when an imitation mode is chosen", async () => {
    writePaletteId("moss");
    applyAppearanceMode("whatsapp");
    expect(store.files.get(APPEARANCE_FILE)).toBe("whatsapp");
    // The mode pins its palette at read time; writing it here would destroy
    // the palette ppipac keeps (pick WhatsApp, come back, colours are gone).
    expect(store.files.get(PALETTE_FILE)).toBe("moss");
    expect(readPaletteId()).toBe("moss");
    await vi.waitFor(() => expect(reloadAsync).toHaveBeenCalledTimes(1));
  });

  it("leaves the user's palette alone when switching back to ppipac", async () => {
    store.files.set(PALETTE_FILE, "clay");
    applyAppearanceMode("ppipac");
    expect(store.files.get(APPEARANCE_FILE)).toBe("ppipac");
    expect(store.files.get(PALETTE_FILE)).toBe("clay");
    await vi.waitFor(() => expect(reloadAsync).toHaveBeenCalledTimes(1));
  });

  it("does not reload when the write did not take", () => {
    const write = vi.spyOn(store.files, "set").mockImplementation(() => {
      throw new Error("read-only");
    });
    applyAppearanceMode("beeper");
    expect(reloadAsync).not.toHaveBeenCalled();
    write.mockRestore();
  });
});

describe("bubble geometry", () => {
  it("matches the measured radii and insets", () => {
    // WhatsApp 2.26.48.78: ~10 dp corners, no tail, 10 dp sides, 6/6 vertical.
    expect(appearanceById("whatsapp").bubble).toMatchObject({
      bubbleRadius: 10,
      tailRadius: 0,
      padX: 10,
      padY: 6,
      padBottom: 6,
    });
    // The default YORD look is compact (9/6/8); ppipac keeps its box and the
    // imitations declare the box this app already drew for them (11/8/10).
    expect(appearanceById("yord").bubble).toMatchObject({
      bubbleRadius: 16,
      tailRadius: 0,
      padX: 9,
      padY: 6,
      padBottom: 8,
    });
    for (const id of ["beeper", "instagram"] as const) {
      expect(appearanceById(id).bubble, id).toMatchObject({
        bubbleRadius: 18,
        tailRadius: 0,
        padX: 11,
        padY: 8,
        padBottom: 10,
      });
    }
    expect(appearanceById("ppipac").bubble).toMatchObject({
      bubbleRadius: 16,
      tailRadius: 4,
      padX: 11,
      padY: 8,
      padBottom: 10,
    });
  });

  it("keeps the radii distinct and the tail honest", () => {
    // Radius separates the modes: YORD and ppipac 16, WhatsApp 10, the two
    // rounded imitations 18. Beeper and Instagram share a box and differ in paint.
    expect(APPEARANCES.map((mode) => mode.bubble.bubbleRadius)).toEqual([
      16, 16, 18, 10, 18,
    ]);
    // Only ppipac draws a tail corner; the imitation modes square it off.
    expect(APPEARANCES.filter((mode) => mode.bubble.tailRadius > 0)).toHaveLength(1);
    expect(appearanceById("ppipac").bubble.tailRadius).toBe(4);
  });

  it("puts the timestamp on the last text line in every mode", () => {
    for (const mode of APPEARANCES) {
      expect(mode.bubble.timestamp, mode.id).toBe("inline");
    }
  });
});

describe("bubble ink", () => {
  function expectQuoteReadable(label: string, tokens: BubbleTokens): void {
    // The quoted original gets its own subtle shade, distinct on both sides.
    expect(tokens.incomingQuoteColor, `${label} quote in distinct`).not.toBe(
      tokens.incomingColor,
    );
    expect(tokens.outgoingQuoteColor, `${label} quote out distinct`).not.toBe(
      tokens.outgoingColor,
    );
    expectReadable(
      `${label} quote in body`,
      tokens.incomingText,
      tokens.incomingQuoteColor,
    );
    expectReadable(
      `${label} quote out body`,
      tokens.outgoingText,
      tokens.outgoingQuoteColor,
    );
    // The row draws the author in the bubble's own body ink.
    expectReadable(
      `${label} quote in author`,
      tokens.incomingText,
      tokens.incomingQuoteColor,
    );
    expectReadable(
      `${label} quote out author`,
      tokens.outgoingText,
      tokens.outgoingQuoteColor,
    );
  }

  function expectBubbleReadable(label: string, tokens: BubbleTokens): void {
    expect(tokens.incomingText, label).not.toBe(tokens.incomingColor);
    expect(tokens.outgoingText, label).not.toBe(tokens.outgoingColor);
    expect(tokens.incomingColor, label).not.toBe(tokens.outgoingColor);
    expectReadable(`${label} body in`, tokens.incomingText, tokens.incomingColor);
    expectReadable(`${label} body out`, tokens.outgoingText, tokens.outgoingColor);
    expectReadable(`${label} link in`, tokens.incomingLink, tokens.incomingColor);
    expectReadable(`${label} link out`, tokens.outgoingLink, tokens.outgoingColor);
    expectReadable(`${label} meta in`, tokens.incomingMeta, tokens.incomingColor);
    expectReadable(`${label} meta out`, tokens.outgoingMeta, tokens.outgoingColor);
    expectReadable(`${label} chip`, tokens.chipText, tokens.chipColor);
    expectQuoteReadable(label, tokens);
  }

  it("is readable in every mode over its pinned palette", () => {
    for (const mode of APPEARANCES) {
      const palette = paletteById(mode.paletteId);
      expectBubbleReadable(mode.id, bubbleTokensFor(mode.id, palette));
    }
  });

  it("survives every palette in ppipac mode", () => {
    for (const palette of PALETTES) {
      const tokens = bubbleTokensFor("ppipac", palette);
      expectBubbleReadable(`ppipac/${palette.id}`, tokens);
      expect(tokens.wallColor, palette.id).toBe(palette.colors.wall);
    }
  });

  it("keeps the reply-quote shade distinct and readable in every mode and scheme", () => {
    for (const mode of APPEARANCES) {
      for (const scheme of ["dark", "light"] as const) {
        const palette = paletteForAppearance(
          mode.id,
          scheme,
          paletteById("graphite"),
        );
        const tokens = bubbleTokensFor(mode.id, palette, scheme);
        expectQuoteReadable(`${mode.id}/${scheme}`, tokens);
      }
    }
    for (const palette of PALETTES) {
      for (const scheme of ["dark", "light"] as const) {
        const tokens = bubbleTokensFor("ppipac", palette, scheme);
        expectQuoteReadable(`ppipac/${palette.id}/${scheme}`, tokens);
      }
    }
  });

  it("keeps sender names legible on the wall", () => {
    for (const mode of APPEARANCES.filter((entry) => !entry.inkFromPalette)) {
      expectReadable(`${mode.id} sender`, mode.bubble.senderNameColor, mode.bubble.wallColor);
    }
    for (const scheme of ["dark", "light"] as const) {
      for (const colour of SENDER_NAME_COLORS[scheme]) {
        expectReadable(`${scheme} sender`, colour, scheme === "dark" ? "#141312" : "#EFEAE2");
      }
    }
    // Stable per-key pick, identical to `colorForKey`'s hash.
    expect(senderNameColor("abc", "dark")).toBe(senderNameColor("abc", "dark"));
    expect(senderNameColor("abc", "light")).not.toBe(senderNameColor("abc", "dark"));
  });

  it("gives ppipac the palette ink and the imitations their own", () => {
    const moss = paletteById("moss").colors;
    const derived = bubbleTokensFor("ppipac", paletteById("moss"));
    // The incoming fill is the raised surface, which is what the bubble has
    // always painted; `bubbleIn` stays the composer/tint role.
    expect(derived.incomingColor).toBe(moss.raised);
    expect(derived.outgoingColor).toBe(moss.bubbleOut);
    expect(derived.incomingText).toBe(moss.bubbleInText);
    expect(derived.chipColor).toBe(moss.raised);

    expect(bubbleTokensFor("whatsapp", paletteById("whatsapp-night")).outgoingColor).toBe("#144D37");
    expect(bubbleTokensFor("whatsapp", paletteById("moss")).outgoingColor).toBe("#144D37");

    // Nothing is hardcoded to the old brass palette any more.
    expect(bubbleTokensFor("ppipac", paletteById("moss")).chipColor).not.toBe("#D9A44114");
  });

  it("does not reuse the accent as bubble ink", () => {
    const whatsapp = appearanceById("whatsapp");
    expect(whatsapp.bubble.incomingText).not.toBe(whatsapp.bubble.senderNameColor);
    expect(whatsapp.bubble.incomingLink).not.toBe(whatsapp.bubble.senderNameColor);
    expect(whatsapp.bubble.chipColor).not.toBe(paletteById("whatsapp-night").colors.ground);
  });
});

describe("chrome tokens", () => {
  it("keeps badges readable in every mode", () => {
    for (const mode of APPEARANCES) {
      const chrome = chromeTokensFor(mode.id, paletteById(mode.paletteId));
      expectReadable(`${mode.id} badge`, chrome.unreadBadgeText, chrome.unreadBadge);
      expect(chrome.listColor, mode.id).toBeTruthy();
    }
  });

  it("keeps the light inbox badge dark enough", () => {
    const light = PALETTES.filter((palette) => palette.scheme === "light");
    expect(light.length).toBeGreaterThan(0);
    for (const palette of light) {
      const chrome = chromeTokensFor("ppipac", palette);
      expectReadable(`${palette.id} badge`, chrome.unreadBadgeText, chrome.unreadBadge);
      expect(chrome.scheme).toBe("light");
    }
  });

  it("uses the mode's composer radius", () => {
    expect(chromeTokensFor("whatsapp", paletteById("whatsapp-night")).composerRadius).toBe(24);
    expect(chromeTokensFor("beeper", paletteById("beeper")).composerRadius).toBe(22);
  });
});

describe("palettes the modes need", () => {
  const ids = PALETTES.map((palette) => palette.id);

  it("keeps the five original ids and adds the mode palettes", () => {
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of [
      "graphite",
      "moss",
      "cobalt",
      "violet",
      "clay",
      "whatsapp-day",
      "whatsapp-night",
      "beeper",
      "instagram-day",
      "instagram-night",
    ]) {
      expect(ids, id).toContain(id as PaletteId);
    }
    expect(paletteById("graphite").colors.accent).toBe("#D9A441");
  });

  it("ships the measured WhatsApp and Beeper values", () => {
    const day = paletteById("whatsapp-day").colors;
    const night = paletteById("whatsapp-night").colors;
    expect(day.wall).toBe("#EFEAE2");
    expect(day.bubbleIn).toBe("#FFFFFF");
    expect(day.bubbleOut).toBe("#D9FDD3");
    expect(day.accent).toBe("#25D366");
    expect(night.wall).toBe("#0B141A");
    expect(night.ground).toBe("#0B141A");
    expect(night.bubbleIn).toBe("#20272B");
    expect(night.bubbleOut).toBe("#144D37");
    expect(night.accent).toBe("#21C063");

    const beeper = paletteById("beeper").colors;
    expect(beeper.ground).toBe("#1F1F1F");
    expect(beeper.bubbleIn).toBe("#2E2E2E");
    expect(beeper.accent).toBe("#1E88E5");

    expect(paletteById("instagram-day").colors.bubbleIn).toBe("#EFEFEF");
    expect(paletteById("instagram-night").colors.bubbleIn).toBe("#262626");
    expect(paletteById("instagram-night").colors.bubbleOut).toBe("#3797F0");
  });

  it("gives light schemes a visible rule and a skeleton fill", () => {
    for (const palette of PALETTES.filter(
      (entry) => entry.scheme === "light" && !entry.id.startsWith("yord"),
    )) {
      expect(palette.colors.rule, palette.id).toMatch(/^#000000/);
      expect(palette.colors.ruleStrong, palette.id).toMatch(/^#000000/);
      expect(palette.colors.skeleton, palette.id).toMatch(/^#000000/);
      expect(contrast(palette.colors.rule.slice(0, 7), palette.colors.wall)).toBeGreaterThan(1.15);
    }
    for (const palette of PALETTES.filter(
      (entry) => entry.scheme === "dark" && !entry.id.startsWith("yord"),
    )) {
      expect(palette.colors.rule, palette.id).toMatch(/^#FFFFFF/);
      expect(palette.colors.skeleton, palette.id).toMatch(/^#FFFFFF/);
    }
    /* YORD carries yotim's own hairline tokens rather than white/black alpha:
     * still visible over its canvas in both schemes. */
    for (const id of ["yord", "yord-light"] as const) {
      const colors = paletteById(id).colors;
      expect(contrast(colors.rule, colors.wall), id).toBeGreaterThan(1.15);
      expect(colors.skeleton, id).toBeTruthy();
    }
  });

  it("separates the chat wall from the inbox list", () => {
    for (const palette of PALETTES) {
      expect(palette.colors.wall, palette.id).toBeTruthy();
      expect(palette.colors.list, palette.id).toBeTruthy();
    }
    expect(paletteById("whatsapp-day").colors.list).not.toBe(
      paletteById("whatsapp-day").colors.wall,
    );
    expect(paletteById("whatsapp-night").colors.list).not.toBe(
      paletteById("whatsapp-night").colors.wall,
    );
  });

  it("keeps every palette's bubble ink readable", () => {
    for (const palette of PALETTES) {
      const colors = palette.colors;
      expectReadable(`${palette.id} in`, colors.bubbleInText, colors.bubbleIn);
      expectReadable(`${palette.id} out`, colors.bubbleOutText, colors.bubbleOut);
      expectReadable(`${palette.id} link in`, colors.link, colors.bubbleIn);
      expectReadable(`${palette.id} link out`, colors.linkOut ?? colors.link, colors.bubbleOut);
      expectReadable(`${palette.id} meta in`, colors.meta, colors.bubbleIn);
      expectReadable(`${palette.id} meta out`, colors.metaOut ?? colors.meta, colors.bubbleOut);
      expectReadable(`${palette.id} badge`, colors.accentInk, colors.accent);
    }
  });

  it("keeps the original palettes' bubble ink equal to their text", () => {
    for (const id of ["graphite", "moss", "cobalt", "violet", "clay"] as const) {
      const colors = paletteById(id).colors;
      expect(colors.bubbleInText).toBe(colors.text);
      expect(colors.bubbleOutText).toBe(colors.text);
    }
  });
});

describe("mode backgrounds", () => {
  it("paints each imitation mode's own ground over any user palette", () => {
    for (const mode of APPEARANCES.filter((entry) => !entry.inkFromPalette)) {
      const own = paletteById(mode.paletteId).colors;
      for (const user of USER_PALETTES) {
        const resolved = paletteForAppearance(mode.id, mode.scheme, user);
        expect(resolved.colors.ground, `${mode.id}/${user.id}`).toBe(own.ground);
        expect(resolved.colors.wall, `${mode.id}/${user.id}`).toBe(own.wall);
        expect(resolved.colors.raised, `${mode.id}/${user.id}`).toBe(own.raised);
        expect(resolved.colors.bubbleOut, `${mode.id}/${user.id}`).toBe(
          own.bubbleOut,
        );
      }
    }
  });

  it("separates the imitation grounds from one another", () => {
    const grounds = ["whatsapp", "beeper", "instagram"] as const;
    const values = grounds.map(
      (id) => paletteById(appearanceById(id).paletteId).colors.ground,
    );
    expect(new Set(values).size).toBe(values.length);
  });

  it("lets ppipac follow the user palette", () => {
    for (const palette of USER_PALETTES) {
      const resolved = paletteForAppearance("ppipac", "dark", palette);
      expect(resolved.colors.ground, palette.id).toBe(palette.colors.ground);
    }
  });
});

describe("mode ink matches its palette", () => {  it("mirrors the pinned palette so the look cannot drift", () => {
    for (const mode of APPEARANCES.filter((entry) => !entry.inkFromPalette)) {
      const colors = paletteById(mode.paletteId).colors;
      expect(mode.bubble.incomingColor, mode.id).toBe(colors.bubbleIn);
      expect(mode.bubble.outgoingColor, mode.id).toBe(colors.bubbleOut);
      expect(mode.bubble.incomingText, mode.id).toBe(colors.bubbleInText);
      expect(mode.bubble.outgoingText, mode.id).toBe(colors.bubbleOutText);
      expect(mode.bubble.wallColor, mode.id).toBe(colors.wall);
    }
  });

  it("mirrors graphite for ppipac's fallback tokens", () => {
    const graphite = paletteById("graphite").colors;
    const tokens = bubbleTokensFor("ppipac", paletteById("graphite"));
    expect(tokens.incomingColor).toBe(appearanceById("ppipac").bubble.incomingColor);
    expect(tokens.outgoingColor).toBe(appearanceById("ppipac").bubble.outgoingColor);
    expect(tokens.wallColor).toBe(graphite.wall);
  });
});

/** Guard against a mode id that loses its palette on rename. */
it("resolves the palette id for every mode without throwing", () => {
  for (const id of APPEARANCE_MODES as AppearanceMode[]) {
    const palette = paletteById(appearanceById(id).paletteId);
    expect(palette.id).toBe(appearanceById(id).paletteId);
  }
});
