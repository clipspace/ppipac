//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * A palette the user builds from four colours.
 *
 * The picker offers five stock palettes; "custom" is the sixth tile and the
 * editor behind it. A custom palette is deliberately small: the user chooses
 * the ground, the surface, the ink and the accent, and every other token is
 * derived from those four in one pure function, so the rest of the app already
 * reacts (it reads `ppipac-palette.txt` exactly like a stock id).
 *
 * Pure on purpose: no file system, no React Native. `palettes.ts` owns the
 * stored choice (`custom|base|#ground|#surface|#ink|#accent`) and appends the
 * derived `Palette` to `paletteById`; this module never reads a device.
 *
 * Derivation rules, so a custom palette cannot ship an unreadable pair:
 * body ink is pushed until it clears 4.5:1 on the ground, and the bubble,
 * link, meta and badge pairs are pushed against the fills they actually sit
 * on. The chosen values seed the roles; contrast decides the readable step.
 */

import type {
  Palette,
  PaletteColors,
  PaletteScheme,
} from "./palettes";
import {
  contrastRatio,
  mixColors,
  readableOn,
  relativeLuminance,
} from "./scheme";

/** The id the stored file and `paletteById` use for a custom palette. */
export const CUSTOM_PALETTE_ID = "custom" as const;

/** The five palettes a custom palette may start from (and the row offers). */
export const USER_PALETTE_IDS = [
  "graphite",
  "moss",
  "cobalt",
  "violet",
  "clay",
] as const;

export type UserPaletteId = (typeof USER_PALETTE_IDS)[number];

/** One line in `ppipac-palette.txt`; never a bare `custom` id. */
export const CUSTOM_LINE_PREFIX = "custom|";

/** What the editor starts from when nothing was ever saved. */
export const DEFAULT_CUSTOM_BASE: UserPaletteId = "graphite";

/** The four roles the editor exposes, in the order it draws them. */
export type CustomRole = "ground" | "surface" | "ink" | "accent";

export const CUSTOM_ROLES: readonly CustomRole[] = [
  "ground",
  "surface",
  "ink",
  "accent",
];

export interface CustomPaletteColors {
  ground: string;
  surface: string;
  ink: string;
  accent: string;
}

export interface CustomPaletteChoice {
  /** Only a seed and a name for the editor; the four colours are the palette. */
  base: UserPaletteId;
  colors: CustomPaletteColors;
}

const HEX = /^#[0-9A-Fa-f]{6}$/;

export function isHexColor(value: string): boolean {
  return HEX.test(value);
}

function normaliseHex(value: string, fallback: string): string {
  return isHexColor(value) ? value.toUpperCase() : fallback;
}

export function isUserPaletteId(value: string): value is UserPaletteId {
  return USER_PALETTE_IDS.includes(value as UserPaletteId);
}

/**
 * Seed a choice from a stock palette: its four key roles, in the stock
 * palette's own scheme. The editor is a starting point, not a second design.
 */
export function customChoiceFrom(palette: Palette): CustomPaletteChoice {
  const colors = palette.colors;
  const stock =
    isUserPaletteId(palette.id) && !palette.modeOnly
      ? palette.id
      : DEFAULT_CUSTOM_BASE;
  return {
    base: stock,
    colors: {
      ground: colors.ground,
      surface: colors.surface,
      ink: colors.text,
      accent: colors.accent,
    },
  };
}

/** The default custom palette: graphite's four roles, untouched. */
export function defaultCustomChoice(base: Palette): CustomPaletteChoice {
  const choice = customChoiceFrom(base);
  return { ...choice, base: DEFAULT_CUSTOM_BASE };
}

/**
 * `custom|<base>|#ground|#surface|#ink|#accent`. Strict: a half-written line
 * falls back to the stock palette instead of painting a half palette.
 */
export function encodeCustomPalette(choice: CustomPaletteChoice): string {
  return [
    CUSTOM_LINE_PREFIX.slice(0, -1),
    choice.base,
    choice.colors.ground.toUpperCase(),
    choice.colors.surface.toUpperCase(),
    choice.colors.ink.toUpperCase(),
    choice.colors.accent.toUpperCase(),
  ].join("|");
}

export function parseCustomPalette(value: string): CustomPaletteChoice | null {
  const text = value.trim();
  if (!text.startsWith(CUSTOM_LINE_PREFIX)) return null;
  const parts = text.split("|");
  if (parts.length !== 6) return null;
  const [, base, ground, surface, ink, accent] = parts as [
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const bases: readonly string[] = USER_PALETTE_IDS;
  if (!bases.includes(base)) return null;
  if (![ground, surface, ink, accent].every(isHexColor)) return null;
  return {
    base: base as UserPaletteId,
    colors: {
      ground: ground.toUpperCase(),
      surface: surface.toUpperCase(),
      ink: ink.toUpperCase(),
      accent: accent.toUpperCase(),
    },
  };
}

/** A custom palette is "dark" or "light" from its own ground, not a switch. */
export function customScheme(ground: string): PaletteScheme {
  return relativeLuminance(ground) < 0.35 ? "dark" : "light";
}

/* ------------------------------------------------------------------ steps */

/** The ladder the ± steppers walk: 7 % toward white (+) or black (−). */
export const TONE_STEPS = 4;
const TONE_AMOUNT = 0.07;

/**
 * One step up or down a colour's own tone. `steps` is clamped so a long press
 * cannot run past the ladder; 0 returns the colour unchanged.
 */
export function toneStep(color: string, steps: number): string {
  if (!isHexColor(color)) return color;
  const step = Math.max(-TONE_STEPS, Math.min(TONE_STEPS, Math.round(steps)));
  if (step === 0) return color;
  return mixColors(
    color,
    step > 0 ? "#FFFFFF" : "#000000",
    Math.abs(step) * TONE_AMOUNT,
  );
}

type Rgb = [number, number, number];

function rgbOf(color: string): Rgb {
  const hex = color.replace("#", "").slice(0, 6);
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

function hexOf([red, green, blue]: Rgb): string {
  return `#${[red, green, blue]
    .map((channel) =>
      Math.max(0, Math.min(255, Math.round(channel)))
        .toString(16)
        .padStart(2, "0")
        .toUpperCase(),
    )
    .join("")}`;
}

/**
 * Rotate a colour's hue. Used on the accent only: the ground, surface and ink
 * are adjusted by tone, the accent is the one role where hue is the point.
 */
export function rotateHue(color: string, degrees: number): string {
  if (!isHexColor(color)) return color;
  const [red, green, blue] = rgbOf(color).map((channel) => channel / 255) as Rgb;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return color;
  const saturation =
    lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === red) hue = ((green - blue) / delta) % 6;
  else if (max === green) hue = (blue - red) / delta + 2;
  else hue = (red - green) / delta + 4;
  hue = (hue * 60 + degrees) % 360;
  if (hue < 0) hue += 360;

  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = lightness - chroma / 2;
  let channels: Rgb;
  if (hue < 60) channels = [chroma, x, 0];
  else if (hue < 120) channels = [x, chroma, 0];
  else if (hue < 180) channels = [0, chroma, x];
  else if (hue < 240) channels = [0, x, chroma];
  else if (hue < 300) channels = [x, 0, chroma];
  else channels = [chroma, 0, x];
  return hexOf(channels.map((channel) => (channel + m) * 255) as Rgb);
}

/**
 * One role after a ± tap: tone for the three surfaces, hue for the accent.
 * The editor and any future wallpaper pass share this one mapping.
 */
export function adjustCustomColor(
  role: CustomRole,
  color: string,
  steps: number,
): string {
  return role === "accent" ? rotateHue(color, steps * 12) : toneStep(color, steps);
}

/**
 * Four colours → the full `PaletteColors` set. Pure and total: any valid four
 * colours produce a readable palette, because every ink is pushed against the
 * fill it sits on. Never throws.
 */
export function customColors(choice: CustomPaletteChoice): PaletteColors {
  const scheme = customScheme(choice.colors.ground);
  const dark = scheme === "dark";
  const ground = normaliseHex(choice.colors.ground, "#141312");
  const surface = normaliseHex(choice.colors.surface, ground);
  const seedInk = normaliseHex(choice.colors.ink, dark ? "#F2EDE4" : "#111111");
  const accent = normaliseHex(choice.colors.accent, dark ? "#D9A441" : "#8A6A2B");
  const text = readableOn(seedInk, ground);
  const up = dark ? "#FFFFFF" : "#000000";
  const down = dark ? "#000000" : "#FFFFFF";

  const raised = mixColors(surface, up, 0.09);
  const sunk = mixColors(ground, down, 0.25);
  const bubbleIn = raised;
  const bubbleOut = mixColors(surface, accent, dark ? 0.42 : 0.3);
  const muted = readableOn(mixColors(text, ground, 0.42), ground);
  const mutedStrong = readableOn(mixColors(text, ground, 0.24), ground);
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);

  return {
    ground,
    sunk,
    surface,
    raised,
    bubbleIn,
    bubbleOut,
    text,
    muted,
    mutedStrong,
    rule: dark ? "#FFFFFF14" : "#0000001F",
    ruleStrong: dark ? "#FFFFFF29" : "#00000033",
    edge: mixColors(ground, up, 0.28),
    accent,
    accentInk: contrastRatio("#FFFFFF", accent) >= 4.5
      ? "#FFFFFF"
      : dark
        ? "#0B0B0B"
        : "#111111",
    accentDim: mixColors(accent, ground, 0.45),
    danger: readableOn(dark ? "#E8897D" : "#B3261E", ground),
    success: readableOn(dark ? "#93C0A3" : "#0F6B3F", ground),
    scrim: dark ? "rgba(8,7,6,0.72)" : "rgba(20,19,18,0.45)",
    highlight: `${accent}14`,
    bubbleInText,
    bubbleOutText,
    /* The wall follows the ground; the inbox list follows the surface. */
    wall: ground,
    list: surface,
    skeleton: dark ? "#FFFFFF12" : "#00000012",
    link: readableOn(accent, bubbleIn),
    meta: readableOn(muted, raised),
    linkOut: readableOn(accent, bubbleOut),
    metaOut: readableOn(mutedStrong, bubbleOut),
    tintSoft: dark ? "#FFFFFF0F" : "#0000000F",
    tintSolid: "#FFFFFFEB",
    sheen: "#FFFFFF8C",
    highlightStrong: `${accent}66`,
  };
}

/** The palette object the rest of the app sees for a custom choice. */
export function deriveCustomPalette(choice: CustomPaletteChoice): Palette {
  return {
    id: CUSTOM_PALETTE_ID,
    name: "Custom",
    note: "Your four colours: ground, surface, ink, accent",
    scheme: customScheme(choice.colors.ground),
    colors: customColors(choice),
  };
}
