/**
 * Pure colour maths shared by the web appearance palettes.
 *
 * Ported from `apps/mobile/lib/scheme.ts` so a user palette picked on the web
 * derives the same light/dark counterpart and readable ink as on the phone.
 */

export type PaletteScheme = "light" | "dark";

export interface PaletteColors {
  ground: string;
  sunk: string;
  surface: string;
  raised: string;
  bubbleIn: string;
  bubbleOut: string;
  text: string;
  muted: string;
  mutedStrong: string;
  rule: string;
  ruleStrong: string;
  edge: string;
  accent: string;
  accentInk: string;
  accentDim: string;
  danger: string;
  success: string;
  scrim: string;
  highlight: string;
  bubbleInText: string;
  bubbleOutText: string;
  wall: string;
  list: string;
  skeleton: string;
  link: string;
  meta: string;
  linkOut?: string;
  metaOut?: string;
  tintSoft: string;
  tintSolid: string;
  sheen: string;
  highlightStrong: string;
}

export interface Palette {
  id: string;
  name: string;
  note: string;
  scheme: PaletteScheme;
  modeOnly?: boolean;
  colors: PaletteColors;
}

type Rgb = readonly [number, number, number];

function channels(color: string): Rgb {
  const hex = color.trim().replace(/^#/, "").slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`palette: not a hex colour: ${color}`);
  }
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16),
  ];
}

/** sRGB mix; `amount` is how much of `to` ends up in the result. */
export function mixColors(from: string, to: string, amount: number): string {
  const a = channels(from);
  const b = channels(to);
  const t = Math.min(1, Math.max(0, amount));
  const out = a.map((channel, index) =>
    Math.round(channel + ((b[index] as number) - channel) * t),
  );
  return `#${out
    .map((channel) => channel.toString(16).padStart(2, "0").toUpperCase())
    .join("")}`;
}

export function relativeLuminance(color: string): number {
  const [red, green, blue] = channels(color).map((channel) => {
    const value = channel / 255;
    return value <= 0.03928
      ? value / 12.92
      : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2.1 contrast ratio. */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  ) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Push an ink toward black or white until it clears `target`. */
export function readableOn(ink: string, surface: string, target = 4.5): string {
  if (contrastRatio(ink, surface) >= target) return ink;
  const away = relativeLuminance(surface) > 0.179 ? "#000000" : "#FFFFFF";
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixColors(ink, away, step * 0.05);
    if (contrastRatio(candidate, surface) >= target) return candidate;
  }
  return mixColors(ink, away, 1);
}

/**
 * Push an ink until it clears `target` against every surface. An ink that is
 * already legible everywhere is returned untouched; otherwise it is nudged
 * with `readableOn` (or, if the surfaces sit on both sides of it, the closest
 * blend toward white or black that clears all of them).
 */
export function readableAcross(
  ink: string,
  surfaces: readonly string[],
  target = 4.5,
): string {
  if (surfaces.length === 0) return ink;
  const clears = (candidate: string) =>
    surfaces.every((surface) => contrastRatio(candidate, surface) >= target);
  if (clears(ink)) return ink;
  let candidate = ink;
  for (const surface of surfaces) {
    candidate = readableOn(candidate, surface, target);
    if (clears(candidate)) return candidate;
  }
  for (let step = 1; step <= 100; step += 1) {
    const amount = step / 100;
    for (const edge of ["#000000", "#FFFFFF"] as const) {
      const blend = mixColors(ink, edge, amount);
      if (clears(blend)) return blend;
    }
  }
  // Some surface pairs (e.g. pure black and white) are only cleared by a mid
  // grey rather than by blending the ink toward either endpoint. Contrast
  // depends only on luminance, so a neutral ramp covers every feasible level.
  for (let channel = 0; channel <= 255; channel += 1) {
    const gray = channel.toString(16).padStart(2, "0").toUpperCase();
    const candidate = `#${gray}${gray}${gray}`;
    if (clears(candidate)) return candidate;
  }
  const minimum = (color: string) =>
    Math.min(...surfaces.map((surface) => contrastRatio(color, surface)));
  return minimum("#FFFFFF") >= minimum("#000000") ? "#FFFFFF" : "#000000";
}

function stepAmounts(start: number, end: number, steps = 10): number[] {
  return Array.from(
    { length: steps + 1 },
    (_, index) => start + ((end - start) * index) / steps,
  );
}

/** Blend `from` toward `to` and keep the strongest tint that stays legible. */
function tintKeepingInk(
  from: string,
  to: string,
  amounts: readonly number[],
  inks: readonly string[],
  target = 4.5,
): string {
  for (const amount of amounts) {
    const candidate = mixColors(from, to, amount);
    if (inks.every((ink) => contrastRatio(ink, candidate) >= target)) {
      return candidate;
    }
  }
  return mixColors(from, to, amounts[amounts.length - 1] ?? 1);
}

/** Turn `rgba(r,g,b,a)` / `#rrggbb` into a hex colour accepted by tokens. */
export function cssColorToHex(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}([0-9a-fA-F]{2})?$/.test(trimmed)) {
    return trimmed.toUpperCase();
  }
  const match = trimmed.match(
    /^rgba?\(\s*([0-9.]+)\s*,\s*([0-9.]+)\s*,\s*([0-9.]+)(?:\s*,\s*([0-9.]+))?\s*\)$/,
  );
  if (!match) return "#000000";
  const hexPart = [1, 2, 3]
    .map((index) => {
      const value = Math.max(0, Math.min(255, Math.round(Number(match[index]))));
      return value.toString(16).padStart(2, "0");
    })
    .join("");
  const alpha = match[4] === undefined ? 1 : Math.max(0, Math.min(1, Number(match[4])));
  const alphaHex =
    alpha >= 1
      ? ""
      : Math.round(alpha * 255)
          .toString(16)
          .padStart(2, "0");
  return `#${hexPart}${alphaHex}`.toUpperCase();
}

function lightColors(dark: PaletteColors): PaletteColors {
  const ground = mixColors(dark.ground, "#FFFFFF", 0.94);
  const surface = mixColors(dark.surface, "#FFFFFF", 0.96);
  const raised = mixColors(dark.raised, "#FFFFFF", 0.9);
  const sunk = mixColors(dark.sunk, "#FFFFFF", 0.95);
  const bubbleIn = mixColors(dark.bubbleIn, "#FFFFFF", 0.92);
  const surfaces = [ground, sunk, surface, raised, bubbleIn];
  const text = readableAcross(dark.ground, surfaces);
  const muted = readableAcross(
    readableOn(mixColors(dark.ground, "#FFFFFF", 0.45), ground),
    surfaces,
  );
  const mutedStrong = readableAcross(
    mixColors(dark.ground, "#FFFFFF", 0.24),
    surfaces,
  );
  const accent = readableAcross(dark.accent, surfaces);
  const bubbleOut = tintKeepingInk(
    accent,
    "#FFFFFF",
    stepAmounts(0.78, 1, 11),
    [accent, text],
  );
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);
  const danger = readableAcross(dark.danger, surfaces);
  const success = readableAcross(dark.success, surfaces);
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
    rule: "#0000001F",
    ruleStrong: "#00000033",
    edge: mixColors(ground, "#000000", 0.28),
    accent,
    accentInk:
      contrastRatio("#FFFFFF", accent) >= 4.5 ? "#FFFFFF" : text,
    accentDim: mixColors(accent, ground, 0.45),
    danger,
    success,
    scrim: "rgba(12,11,10,0.45)",
    highlight: `${accent}14`,
    bubbleInText,
    bubbleOutText,
    wall: ground,
    list: surface,
    skeleton: "#00000012",
    link: readableOn(accent, bubbleIn),
    meta: readableOn(muted, raised),
    linkOut: readableOn(accent, bubbleOut),
    metaOut: readableOn(mutedStrong, bubbleOut),
    tintSoft: "#0000000F",
    tintSolid: "#FFFFFFEB",
    sheen: "#FFFFFF8C",
    highlightStrong: `${accent}66`,
  };
}

function darkColors(light: PaletteColors): PaletteColors {
  const ground = mixColors(light.text, "#000000", 0.55);
  const surface = mixColors(ground, "#FFFFFF", 0.06);
  const raised = mixColors(ground, "#FFFFFF", 0.12);
  const sunk = mixColors(ground, "#000000", 0.2);
  const bubbleIn = raised;
  const surfaces = [ground, sunk, surface, raised, bubbleIn];
  const text = readableAcross(mixColors("#FFFFFF", light.text, 0.08), surfaces);
  const muted = readableAcross(
    readableOn(mixColors(text, ground, 0.55), ground),
    surfaces,
  );
  const mutedStrong = readableAcross(mixColors(text, ground, 0.3), surfaces);
  const accent = readableAcross(light.accent, surfaces);
  const bubbleOut = tintKeepingInk(
    light.bubbleOut,
    ground,
    stepAmounts(0.7, 1, 11),
    [accent, text],
  );
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);
  const danger = readableAcross(light.danger, surfaces);
  const success = readableAcross(light.success, surfaces);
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
    rule: "#FFFFFF14",
    ruleStrong: "#FFFFFF29",
    edge: mixColors(ground, "#FFFFFF", 0.3),
    accent,
    accentInk:
      contrastRatio("#FFFFFF", accent) >= 4.5 ? "#FFFFFF" : ground,
    accentDim: mixColors(accent, ground, 0.45),
    danger,
    success,
    scrim: "rgba(6,6,6,0.72)",
    highlight: `${accent}1F`,
    bubbleInText,
    bubbleOutText,
    wall: ground,
    list: mixColors(ground, "#FFFFFF", 0.03),
    skeleton: "#FFFFFF12",
    link: readableOn(accent, bubbleIn),
    meta: readableOn(muted, raised),
    linkOut: readableOn(accent, bubbleOut),
    metaOut: readableOn(mutedStrong, bubbleOut),
    tintSoft: "#FFFFFF0F",
    tintSolid: "#FFFFFFEB",
    sheen: "#FFFFFF8C",
    highlightStrong: `${accent}66`,
  };
}

/**
 * The palette used to paint `palette` in `scheme`. A palette already in that
 * scheme is returned untouched; otherwise the roles are mirrored.
 */
export function schemePalette(
  palette: Palette,
  scheme: PaletteScheme,
): Palette {
  if (palette.scheme === scheme) return palette;
  return {
    id: palette.id,
    name: palette.name,
    note: palette.note,
    scheme,
    colors:
      scheme === "light"
        ? lightColors(palette.colors)
        : darkColors(palette.colors),
  };
}
