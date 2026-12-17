/**
 * The YORD look (Settings → Appearance): yordstudio.com's theme, ported from
 * yotim's `src/theme/tokens.ts` (`yordLight` / `yordDark` / `yordFonts`).
 *
 * The site is dark-only; the light palette is yotim's derived `yordLight`.
 * Canvas `#000000`, cards `#100f11` on a `#212121` hairline, body `#c0b9bb`,
 * one hot accent `#ec2555` (hover `#f04a72`), green only as `#38ba51`.
 *
 * Two deliberate deviations keep ppipac's 4.5:1 text invariant:
 * - yotim's `onSolid`/white on `#ec2555` is ~4.2:1, so `accentInk` and the
 *   outgoing bubble ink use black on the dark accent (4.96:1) and white only
 *   on the darkened light accent `#d4174a` (5.22:1);
 * - the outgoing bubble is the accent itself, with that readable ink.
 *
 * The raw `YORD_DARK` / `YORD_LIGHT` objects keep yotim's field names and
 * exact values so the port can be checked token for token; the palette
 * builder maps them onto ppipac's semantic `PaletteColors`.
 */

import type { PaletteColors, PaletteScheme } from "./palettes";
import { contrastRatio, relativeLuminance } from "./scheme";

/** yotim's `Palette` shape, field for field. */
export interface YordTokens {
  canvas: string;
  fill: string;
  surface: string;
  line: string;
  lineSoft: string;
  stroke: string;
  ink: string;
  ink2: string;
  muted: string;
  faint: string;
  accent: string;
  accentHover: string;
  accentTint6: string;
  accentTint10: string;
  accentTint15: string;
  accentTint90: string;
  shell: string;
  shell2: string;
  shell3: string;
  shellLine: string;
  shellText: string;
  shellStrong: string;
  ok: string;
  okSolid: string;
  badSolid: string;
  warn: string;
  warnText: string;
  warnBg: string;
  warnBorder: string;
  bad: string;
  badBg: string;
  badBorder: string;
  skeleton: string;
  shimmer: string;
  onSolid: string;
  backdrop: string;
  pressOverlay: string;
}

/** yotim `yordLight` (the derived light YORD palette). */
export const YORD_LIGHT: YordTokens = {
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
  accentTint6: "#d4174a0f",
  accentTint10: "#d4174a1a",
  accentTint15: "#d4174a26",
  accentTint90: "#d4174ae6",
  shell: "#070707",
  shell2: "#1f1f1f",
  shell3: "#0b0b0b",
  shellLine: "#212121",
  shellText: "#c0b9bb",
  shellStrong: "#ffffff",
  ok: "#1f7a33",
  okSolid: "#1f7a33",
  badSolid: "#b8193f",
  warn: "#d4174a",
  warnText: "#3a3639",
  warnBg: "#f5f4f5",
  warnBorder: "#e3e1e2",
  bad: "#b8193f",
  badBg: "#fde6ec",
  badBorder: "#f6bccb",
  skeleton: "#ededed",
  shimmer: "rgba(255,255,255,0.85)",
  onSolid: "#ffffff",
  backdrop: "rgba(0,0,0,0.5)",
  pressOverlay: "rgba(255,255,255,0.1)",
};

/** yotim `yordDark` (the canonical YORD palette). */
export const YORD_DARK: YordTokens = {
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
};

export const YORD_PALETTE_TOKENS: Record<PaletteScheme, YordTokens> = {
  dark: YORD_DARK,
  light: YORD_LIGHT,
};

/**
 * Map one YORD token set onto ppipac's semantic palette roles.
 *
 * canvas → ground/wall/list, fill → sunk, surface → surface/raised/bubbleIn,
 * line/stroke → rule/ruleStrong/edge, ink/ink2/muted → text/mutedStrong/muted,
 * accent → accent/bubbleOut, backdrop → scrim, shimmer → sheen.
 */
export function yordPaletteColors(tokens: YordTokens): PaletteColors {
  const light = relativeLuminance(tokens.canvas) > 0.35;
  // White on the dark accent is 4.2:1; keep the ink readable in both schemes.
  const onAccent =
    contrastRatio("#FFFFFF", tokens.accent) >= 4.5 ? "#FFFFFF" : "#000000";
  return {
    ground: tokens.canvas,
    sunk: tokens.fill,
    surface: tokens.surface,
    raised: tokens.surface,
    bubbleIn: tokens.surface,
    bubbleOut: tokens.accent,
    text: tokens.ink,
    muted: tokens.muted,
    mutedStrong: tokens.ink2,
    rule: tokens.line,
    ruleStrong: tokens.stroke,
    edge: tokens.stroke,
    accent: tokens.accent,
    accentInk: onAccent,
    accentDim: tokens.accentHover,
    danger: tokens.bad,
    success: tokens.ok,
    scrim: tokens.backdrop,
    highlight: tokens.accentTint6,
    bubbleInText: tokens.ink,
    bubbleOutText: onAccent,
    wall: tokens.canvas,
    list: tokens.canvas,
    skeleton: tokens.skeleton,
    link: tokens.accent,
    meta: tokens.muted,
    linkOut: onAccent,
    metaOut: onAccent,
    tintSoft: light ? "#0000000F" : "#FFFFFF0F",
    tintSolid: "#FFFFFFEB",
    sheen: tokens.shimmer,
    highlightStrong: `${tokens.accent}66`,
    /* The rest of yotim's tokens, kept verbatim so the port stays complete. */
    accentHover: tokens.accentHover,
    accentTint6: tokens.accentTint6,
    accentTint10: tokens.accentTint10,
    accentTint15: tokens.accentTint15,
    accentTint90: tokens.accentTint90,
    shell: tokens.shell,
    shell2: tokens.shell2,
    shell3: tokens.shell3,
    shellLine: tokens.shellLine,
    shellText: tokens.shellText,
    shellStrong: tokens.shellStrong,
    onSolid: tokens.onSolid,
    backdrop: tokens.backdrop,
    fill: tokens.fill,
    lineSoft: tokens.lineSoft,
    stroke: tokens.stroke,
    ink2: tokens.ink2,
    faint: tokens.faint,
    shimmer: tokens.shimmer,
    warn: tokens.warn,
    warnText: tokens.warnText,
    warnBg: tokens.warnBg,
    warnBorder: tokens.warnBorder,
    bad: tokens.bad,
    badBg: tokens.badBg,
    badBorder: tokens.badBorder,
    okSolid: tokens.okSolid,
    badSolid: tokens.badSolid,
    pressOverlay: tokens.pressOverlay,
  };
}

/** ppipac's font roles, re-cast to yotim YORD's Jost body + Unbounded display. */
export const YORD_APP_FONTS = {
  display: "Unbounded_700Bold",
  displayBold: "Unbounded_700Bold",
  displayRegular: "Unbounded_700Bold",
  ui: "Jost_400Regular",
  uiMedium: "Jost_500Medium",
  uiSemibold: "Jost_600SemiBold",
  uiBold: "Jost_600SemiBold",
  reading: "Jost_400Regular",
  readingItalic: "Jost_400Regular",
  readingMedium: "Jost_500Medium",
} as const;

/** The font roles ppipac's theme exports (all keys in `YORD_APP_FONTS`). */
export type AppFonts = { [K in keyof typeof YORD_APP_FONTS]: string };

/** Pick the YORD font table only for the YORD look; every other look is unchanged. */
export function fontsForMode(modeId: string, base: AppFonts): AppFonts {
  return modeId === "yord" ? YORD_APP_FONTS : base;
}
