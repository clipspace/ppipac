//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  ALL_BOOT_FONT_KEYS,
  PPIPAC_BOOT_FONTS,
  YORD_BOOT_FONTS,
  bootFontKeysForMode,
} from "./font-plan";
import { fontsForMode, YORD_APP_FONTS } from "./yord";

const PPIPAC_APP_FONTS = {
  display: "BricolageGrotesque_600SemiBold",
  displayBold: "BricolageGrotesque_700Bold",
  displayRegular: "BricolageGrotesque_400Regular",
  ui: "InstrumentSans_400Regular",
  uiMedium: "InstrumentSans_500Medium",
  uiSemibold: "InstrumentSans_600SemiBold",
  uiBold: "InstrumentSans_700Bold",
  reading: "InstrumentSans_400Regular",
  readingItalic: "InstrumentSans_400Regular_Italic",
  readingMedium: "InstrumentSans_500Medium",
} as const;

describe("boot font plan", () => {
  it("loads only the four YORD faces for the default look", () => {
    expect(bootFontKeysForMode("yord")).toEqual(YORD_BOOT_FONTS);
    expect(bootFontKeysForMode("yord")).toHaveLength(4);
  });

  it("loads the eight ppipac faces for every other mode", () => {
    for (const mode of ["ppipac", "beeper", "whatsapp", "instagram"]) {
      expect(bootFontKeysForMode(mode), mode).toEqual(PPIPAC_BOOT_FONTS);
      expect(bootFontKeysForMode(mode), mode).toHaveLength(8);
    }
  });

  it("covers every font family the theme can ask for", () => {
    const yordUsed = new Set(Object.values(YORD_APP_FONTS));
    for (const family of yordUsed) {
      expect(YORD_BOOT_FONTS, family).toContain(family);
    }
    const ppipacUsed = new Set(Object.values(PPIPAC_APP_FONTS));
    for (const family of ppipacUsed) {
      expect(PPIPAC_BOOT_FONTS, family).toContain(family);
    }
    expect(new Set(ALL_BOOT_FONT_KEYS).size).toBe(ALL_BOOT_FONT_KEYS.length);
    expect(fontsForMode("ppipac", PPIPAC_APP_FONTS).ui).toBe(
      "InstrumentSans_400Regular",
    );
    expect(fontsForMode("yord", PPIPAC_APP_FONTS).ui).toBe("Jost_400Regular");
  });
});
