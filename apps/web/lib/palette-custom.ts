/**
 * A custom web palette built from four colours, ported from
 * `apps/mobile/lib/palette-custom.ts`.
 *
 * Ground, surface, ink and accent seed every other token; the derivation is
 * pure and pushes ink/meta pairs until they clear WCAG contrast.
 */

import {
  contrastRatio,
  mixColors,
  readableAcross,
  readableOn,
  relativeLuminance,
  type Palette,
  type PaletteColors,
  type PaletteScheme,
} from "./palette-color";

export const CUSTOM_PALETTE_ID = "custom" as const;

/** The five stock palettes a custom palette may start from. */
export const USER_PALETTE_IDS = [
  "graphite",
  "moss",
  "cobalt",
  "violet",
  "clay",
] as const;

export type UserPaletteId = (typeof USER_PALETTE_IDS)[number];

export const CUSTOM_LINE_PREFIX = "custom|";
export const DEFAULT_CUSTOM_BASE: UserPaletteId = "graphite";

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
  return (USER_PALETTE_IDS as readonly string[]).includes(value);
}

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

export function defaultCustomChoice(base: Palette): CustomPaletteChoice {
  const choice = customChoiceFrom(base);
  return { ...choice, base: DEFAULT_CUSTOM_BASE };
}

/** `custom|<base>|#ground|#surface|#ink|#accent`; strict parser. */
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
  if (!isUserPaletteId(base)) return null;
  if (![ground, surface, ink, accent].every(isHexColor)) return null;
  return {
    base,
    colors: {
      ground: ground.toUpperCase(),
      surface: surface.toUpperCase(),
      ink: ink.toUpperCase(),
      accent: accent.toUpperCase(),
    },
  };
}

export function customScheme(ground: string): PaletteScheme {
  if (!isHexColor(ground)) return "dark";
  return relativeLuminance(ground) < 0.35 ? "dark" : "light";
}

export const TONE_STEPS = 4;
const TONE_AMOUNT = 0.07;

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

export function adjustCustomColor(
  role: CustomRole,
  color: string,
  steps: number,
): string {
  return role === "accent" ? rotateHue(color, steps * 12) : toneStep(color, steps);
}

function tintedBubbleOut(
  surface: string,
  accent: string,
  text: string,
  dark: boolean,
): string {
  const base = dark ? 0.42 : 0.3;
  for (let step = 0; step <= 10; step += 1) {
    const amount = (base * (10 - step)) / 10;
    const candidate = mixColors(surface, accent, amount);
    if (
      contrastRatio(accent, candidate) >= 4.5 &&
      contrastRatio(text, candidate) >= 4.5
    ) {
      return candidate;
    }
  }
  return surface;
}

/**
 * Move a surface away from an overly close ink until the pair clears
 * `target`. Used only when the user's ground/surface pair cannot share any
 * single ink at `target` (for example mid-grey ground + near-black surface).
 */
function pushSurfaceForInk(
  surface: string,
  ink: string,
  target = 4.5,
): string {
  if (contrastRatio(ink, surface) >= target) return surface;
  const away = relativeLuminance(ink) > 0.5 ? "#000000" : "#FFFFFF";
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixColors(surface, away, step * 0.05);
    if (contrastRatio(ink, candidate) >= target) return candidate;
  }
  return mixColors(surface, away, 1);
}

function clearsAll(ink: string, surfaces: readonly string[]): boolean {
  return surfaces.every((surface) => contrastRatio(ink, surface) >= 4.5);
}

export function customColors(choice: CustomPaletteChoice): PaletteColors {
  const ground = normaliseHex(choice.colors.ground, "#141312");
  const scheme = customScheme(ground);
  const dark = scheme === "dark";
  const rawSurface = normaliseHex(choice.colors.surface, ground);
  const seedInk = normaliseHex(choice.colors.ink, dark ? "#F2EDE4" : "#111111");
  const seedAccent = normaliseHex(
    choice.colors.accent,
    dark ? "#D9A441" : "#8A6A2B",
  );
  const up = dark ? "#FFFFFF" : "#000000";
  const down = dark ? "#000000" : "#FFFFFF";

  const rawRaised = mixColors(rawSurface, up, 0.09);
  const rawSunk = mixColors(ground, down, 0.25);
  const rawSurfaces = [ground, rawSunk, rawSurface, rawRaised, rawRaised];
  let text = readableAcross(seedInk, rawSurfaces);

  let sunk = rawSunk;
  let surface = rawSurface;
  let raised = rawRaised;
  let bubbleIn = rawRaised;
  if (!clearsAll(text, rawSurfaces)) {
    // No single ink can clear the requested ground and surface together.
    // Keep the ground (the main background), pick whichever pure ink is most
    // legible on it (at least sqrt(21) ≈ 4.58:1), then push the derived
    // surfaces into the accessible band for that ink.
    text =
      contrastRatio("#000000", ground) >= contrastRatio("#FFFFFF", ground)
        ? "#000000"
        : "#FFFFFF";
    surface = pushSurfaceForInk(rawSurface, text);
    raised = pushSurfaceForInk(mixColors(surface, up, 0.09), text);
    bubbleIn = raised;
    sunk = pushSurfaceForInk(rawSunk, text);
  }
  const surfaces = [ground, sunk, surface, raised, bubbleIn];
  const accent = readableAcross(seedAccent, surfaces);
  const bubbleOut = tintedBubbleOut(surface, accent, text, dark);
  const muted = readableAcross(mixColors(text, ground, 0.42), surfaces);
  const mutedStrong = readableAcross(mixColors(text, ground, 0.24), surfaces);
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);
  const accentInk =
    contrastRatio("#FFFFFF", accent) >= contrastRatio("#000000", accent)
      ? "#FFFFFF"
      : "#000000";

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
    accentInk,
    accentDim: mixColors(accent, ground, 0.45),
    danger: readableAcross(dark ? "#E8897D" : "#B3261E", surfaces),
    success: readableAcross(dark ? "#93C0A3" : "#0F6B3F", surfaces),
    scrim: dark ? "rgba(8,7,6,0.72)" : "rgba(20,19,18,0.45)",
    highlight: `${accent}14`,
    bubbleInText,
    bubbleOutText,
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

export function deriveCustomPalette(choice: CustomPaletteChoice): Palette {
  const colors = customColors(choice);
  return {
    id: CUSTOM_PALETTE_ID,
    name: "Custom",
    note: "Your four colours: ground, surface, ink, accent",
    scheme: customScheme(colors.ground),
    colors,
  };
}
