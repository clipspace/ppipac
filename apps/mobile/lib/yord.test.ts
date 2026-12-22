import { describe, expect, it, vi } from "vitest";

/** appearance/palettes read the device at import; only the pure tables are tested. */
vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    constructor(_directory: string, _name: string) {}
    get exists() {
      return false;
    }
    textSync() {
      throw new Error("missing");
    }
    writeSync() {}
  },
}));

import {
  APPEARANCES,
  appearanceById,
  appearanceOverridesPalette,
  appearanceOwnsBackground,
  bubbleTokensFor,
  chromeTokensFor,
  paletteForAppearance,
} from "./appearance";
import { dockTokensFor } from "./dock-tokens";
import { PALETTES, paletteById } from "./palettes";
import { contrastRatio } from "./scheme";
import {
  YORD_APP_FONTS,
  YORD_DARK,
  YORD_LIGHT,
  fontsForMode,
  yordPaletteColors,
} from "./yord";

describe("YORD raw tokens match yotim", () => {
  it("keeps yotim yordDark exact", () => {
    expect(YORD_DARK).toMatchObject({
      canvas: "#000000",
      fill: "#0b0b0b",
      surface: "#100f11",
      line: "#212121",
      lineSoft: "#18171a",
      stroke: "#3a383b",
      ink: "#ffffff",
      ink2: "#c0b9bb",
      muted: "#a4a3a6",
      faint: "#939393",
      accent: "#ec2555",
      accentHover: "#f04a72",
      accentTint6: "#ec25550f",
      accentTint10: "#ec25551a",
      accentTint15: "#ec255526",
      accentTint90: "#ec2555e6",
      shell: "#070707",
      shell2: "#1f1f1f",
      shell3: "#0b0b0b",
      shellLine: "#212121",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      ok: "#38ba51",
      okSolid: "#1f7a33",
      badSolid: "#b8193f",
      warn: "#ec2555",
      warnText: "#e6dfe1",
      warnBg: "#161417",
      warnBorder: "#2e2a2f",
      bad: "#ff6b81",
      badBg: "#2a0a12",
      badBorder: "#5a1426",
      skeleton: "#161519",
      shimmer: "rgba(255,255,255,0.08)",
      onSolid: "#ffffff",
      backdrop: "rgba(0,0,0,0.68)",
      pressOverlay: "rgba(255,255,255,0.1)",
    });
  });

  it("keeps yotim yordLight exact", () => {
    expect(YORD_LIGHT).toMatchObject({
      canvas: "#f5f4f5",
      fill: "#ededed",
      surface: "#ffffff",
      line: "#e3e1e2",
      lineSoft: "#eeeced",
      stroke: "#d6d3d5",
      ink: "#161519",
      ink2: "#3a3639",
      muted: "#6b6669",
      faint: "#8a8588",
      accent: "#d4174a",
      accentHover: "#971738",
      accentTint15: "#d4174a26",
      shell: "#070707",
      shellLine: "#212121",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      ok: "#1f7a33",
      badSolid: "#b8193f",
      warn: "#d4174a",
      bad: "#b8193f",
      badBg: "#fde6ec",
      badBorder: "#f6bccb",
      skeleton: "#ededed",
      backdrop: "rgba(0,0,0,0.5)",
    });
  });
});

describe("YORD palettes", () => {
  it("ports the dark YORD palette through ppipac's semantic tokens", () => {
    const colors = paletteById("yord").colors;
    expect(colors).toMatchObject({
      ground: "#000000",
      wall: "#000000",
      list: "#000000",
      sunk: "#0b0b0b",
      surface: "#100f11",
      raised: "#100f11",
      bubbleIn: "#100f11",
      bubbleOut: "#ec2555",
      text: "#ffffff",
      muted: "#a4a3a6",
      mutedStrong: "#c0b9bb",
      rule: "#212121",
      ruleStrong: "#3a383b",
      edge: "#3a383b",
      accent: "#ec2555",
      accentHover: "#f04a72",
      accentTint6: "#ec25550f",
      accentTint10: "#ec25551a",
      accentTint15: "#ec255526",
      accentTint90: "#ec2555e6",
      shell: "#070707",
      shell2: "#1f1f1f",
      shellLine: "#212121",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      success: "#38ba51",
      danger: "#ff6b81",
      badBg: "#2a0a12",
      badBorder: "#5a1426",
      warn: "#ec2555",
      scrim: "rgba(0,0,0,0.68)",
      skeleton: "#161519",
    });
    expect(colors.accentTint15).toBe(YORD_DARK.accentTint15);
  });

  it("ports the derived light YORD palette and stays readable", () => {
    const colors = paletteById("yord-light").colors;
    expect(paletteById("yord-light").scheme).toBe("light");
    expect(colors).toMatchObject({
      ground: "#f5f4f5",
      wall: "#f5f4f5",
      list: "#f5f4f5",
      surface: "#ffffff",
      raised: "#ffffff",
      bubbleOut: "#d4174a",
      text: "#161519",
      muted: "#6b6669",
      mutedStrong: "#3a3639",
      rule: "#e3e1e2",
      accent: "#d4174a",
      accentHover: "#971738",
      shell: "#070707",
      shellLine: "#212121",
      shellText: "#c0b9bb",
      shellStrong: "#ffffff",
      success: "#1f7a33",
      danger: "#b8193f",
      badBg: "#fde6ec",
      badBorder: "#f6bccb",
      scrim: "rgba(0,0,0,0.5)",
    });
    expect(colors.accentTint15).toBe(YORD_LIGHT.accentTint15);
  });

  it("keeps its own inks readable in both schemes", () => {
    for (const id of ["yord", "yord-light"] as const) {
      const c = paletteById(id).colors;
      for (const [ink, fill] of [
        [c.text, c.ground],
        [c.muted, c.ground],
        [c.bubbleInText, c.bubbleIn],
        [c.bubbleOutText, c.bubbleOut],
        [c.link, c.bubbleIn],
        [c.linkOut ?? c.link, c.bubbleOut],
        [c.meta, c.bubbleIn],
        [c.metaOut ?? c.meta, c.bubbleOut],
        [c.accentInk, c.accent],
      ] as const) {
        expect(contrastRatio(ink, fill), `${id}: ${ink} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("maps every raw token onto a palette role without dropping any", () => {
    expect(yordPaletteColors(YORD_DARK)).toEqual(paletteById("yord").colors);
    expect(yordPaletteColors(YORD_LIGHT)).toEqual(paletteById("yord-light").colors);
  });

  it("keeps both YORD palettes mode-only so the ppipac palette row stays clean", () => {
    expect(PALETTES.filter((p) => p.id.startsWith("yord")).every((p) => p.modeOnly)).toBe(true);
  });
});

describe("YORD look selection", () => {
  it("exposes YORD as the first and default look, with ppipac still selectable", () => {
    expect(APPEARANCES[0]?.id).toBe("yord");
    const yord = APPEARANCES.find((mode) => mode.id === "yord");
    expect(yord?.name).toBe("YORD");
    expect(yord?.paletteId).toBe("yord");
    expect(yord?.lightPaletteId).toBe("yord-light");
    expect(appearanceById("ppipac").name).toBe("ppipac");
    expect(appearanceOwnsBackground("yord")).toBe(true);
    expect(appearanceOwnsBackground("ppipac")).toBe(false);
    expect(appearanceOverridesPalette("yord")).toBe(true);
    expect(appearanceOverridesPalette("ppipac")).toBe(false);
  });

  it("pins YORD in both schemes and leaves ppipac on the user's palette", () => {
    const graphite = paletteById("graphite");
    expect(paletteForAppearance("yord", "dark", graphite)).toEqual(paletteById("yord"));
    expect(paletteForAppearance("yord", "light", graphite)).toEqual(
      paletteById("yord-light"),
    );
    expect(paletteForAppearance("ppipac", "dark", graphite)).toEqual(graphite);
  });

  it("paints YORD's own dark bubble and chrome, and derives the light block", () => {
    const dark = paletteById("yord");
    const bubble = bubbleTokensFor("yord", dark, "dark");
    expect(bubble).toMatchObject({
      incomingColor: "#100f11",
      outgoingColor: "#ec2555",
      incomingText: "#ffffff",
      outgoingText: "#000000",
      wallColor: "#000000",
    });
    expect(bubbleTokensFor("yord", dark, "dark")).toEqual(
      appearanceById("yord").bubble,
    );
    expect(chromeTokensFor("yord", dark, "dark")).toEqual(
      appearanceById("yord").chrome,
    );
    const light = bubbleTokensFor("yord", paletteById("yord-light"), "light");
    expect(light.wallColor).toBe("#f5f4f5");
    expect(light.outgoingColor).toBe("#d4174a");
  });

  it("uses Jost body and Unbounded display fonts only for YORD", () => {
    const base = { ...YORD_APP_FONTS };
    const ppipac = {
      ...base,
      display: "BricolageGrotesque_600SemiBold",
      displayBold: "BricolageGrotesque_700Bold",
      ui: "InstrumentSans_400Regular",
      uiMedium: "InstrumentSans_500Medium",
      uiSemibold: "InstrumentSans_600SemiBold",
    };
    expect(fontsForMode("ppipac", ppipac)).toEqual(ppipac);
    expect(fontsForMode("yord", ppipac)).toEqual(YORD_APP_FONTS);
    expect(fontsForMode("yord", ppipac)).toMatchObject({
      display: "Unbounded_700Bold",
      displayBold: "Unbounded_700Bold",
      ui: "Jost_400Regular",
      uiMedium: "Jost_500Medium",
      uiSemibold: "Jost_600SemiBold",
    });
  });
});

describe("YORD dock material", () => {
  it("selects yotim's black shell, hairline, accent-tint pill and inks", () => {
    expect(dockTokensFor(paletteById("yord"))).toEqual({
      surface: "#070707",
      border: "#212121",
      pill: "#ec255526",
      activeIcon: "#ec2555",
      inactiveIcon: "#c0b9bb",
      activeLabel: "#ffffff",
    });
  });

  it("keeps the black YORD dock in the light scheme too", () => {
    expect(dockTokensFor(paletteById("yord-light"))).toEqual({
      surface: "#070707",
      border: "#212121",
      pill: "#d4174a26",
      activeIcon: "#d4174a",
      inactiveIcon: "#c0b9bb",
      activeLabel: "#ffffff",
    });
  });

  it("leaves every existing look's dock material unchanged", () => {
    const graphite = paletteById("graphite");
    const dock = dockTokensFor(graphite);
    expect(dock.border).toBe(graphite.colors.rule);
    expect(dock.activeIcon).toBe(graphite.colors.accent);
    expect(dock.inactiveIcon).toBe(graphite.colors.muted);
    expect(dock.activeLabel).toBe(graphite.colors.text);
  });
});
