import { describe, expect, it, vi } from "vitest";

/**
 * `appearance.ts`/`palettes.ts` read the device at module load; this test only
 * needs their pure colour tables. Same fake document directory the palette
 * tests use, empty so every id resolves to its declared block.
 */
vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    readonly name: string;
    constructor(_directory: string, name: string) {
      this.name = name;
    }
    get exists() {
      return false;
    }
    textSync() {
      throw new Error(`missing ${this.name}`);
    }
    writeSync() {}
  },
}));

import { APPEARANCES, bubbleTokensFor, paletteForAppearance } from "./appearance";
import { PALETTES, type PaletteScheme } from "./palettes";
import { contrastRatio } from "./scheme";
import {
  SENDER_COLOR_SLOTS,
  SENDER_NAME_PALETTE,
  senderColor,
  senderColorIndex,
} from "./sender-color";

const SCHEMES: readonly PaletteScheme[] = ["dark", "light"];
const FALLBACK = "#D9A441";

describe("sender colour palette", () => {
  it("keeps both schemes index-aligned and every entry distinct", () => {
    expect(SENDER_NAME_PALETTE.light.length).toBe(SENDER_COLOR_SLOTS);
    expect(SENDER_NAME_PALETTE.dark.length).toBe(SENDER_COLOR_SLOTS);
    expect(SENDER_COLOR_SLOTS).toBeGreaterThanOrEqual(6);
    for (const scheme of SCHEMES) {
      const palette = SENDER_NAME_PALETTE[scheme];
      expect(new Set(palette).size, scheme).toBe(palette.length);
    }
  });

  it("clears 4.5:1 on every mode, scheme and palette bubble and wall", () => {
    for (const mode of APPEARANCES) {
      for (const scheme of SCHEMES) {
        for (const userPalette of PALETTES) {
          const palette = paletteForAppearance(mode.id, scheme, userPalette);
          const bubble = bubbleTokensFor(mode.id, palette, scheme);
          // The name is drawn just above the bubble today, on the wall; the
          // brief asks for the bubble fill too. Both must stay readable.
          for (const background of [bubble.incomingColor, bubble.wallColor]) {
            for (const colour of SENDER_NAME_PALETTE[scheme]) {
              expect(
                contrastRatio(colour, background),
                `${mode.id}/${scheme}/${userPalette.id}: ${colour} on ${background}`,
              ).toBeGreaterThanOrEqual(4.5);
            }
          }
        }
      }
    }
  });
});

describe("sender colour mapping", () => {
  const ids = [
    "15550001@s.whatsapp.net",
    "15550002@s.whatsapp.net",
    "15550003@s.whatsapp.net",
    "15550004@s.whatsapp.net",
    "15550005@s.whatsapp.net",
    "15550006@s.whatsapp.net",
    "15550007@s.whatsapp.net",
    "15550008@s.whatsapp.net",
  ];

  it("is stable for one id in both schemes", () => {
    for (const id of ids) {
      expect(senderColorIndex(id)).toBe(senderColorIndex(id));
      expect(senderColor(id, "dark", FALLBACK)).toBe(
        senderColor(id, "dark", FALLBACK),
      );
      expect(senderColor(id, "light", FALLBACK)).toBe(
        senderColor(id, "light", FALLBACK),
      );
    }
  });

  it("gives different ids different slots", () => {
    const slots = new Set(ids.map((id) => senderColorIndex(id)));
    // Eight participants must not collapse into one or two colours.
    expect(slots.size).toBeGreaterThanOrEqual(6);
    expect(new Set(ids.map((id) => senderColor(id, "dark", FALLBACK))).size).toBe(
      slots.size,
    );
  });

  it("spreads many ids over the whole palette", () => {
    const slots = new Set<number>();
    for (let index = 0; index < 200; index += 1) {
      slots.add(senderColorIndex(`1555${String(index).padStart(4, "0")}@s.whatsapp.net`));
    }
    expect(slots.size).toBe(SENDER_COLOR_SLOTS);
  });

  it("keeps the token for an empty id", () => {
    // 1:1 rows and unattributed senders: exactly the old single colour.
    for (const id of ["", "   ", null, undefined]) {
      expect(senderColor(id, "dark", FALLBACK)).toBe(FALLBACK);
      expect(senderColor(id, "light", FALLBACK)).toBe(FALLBACK);
    }
  });
});
