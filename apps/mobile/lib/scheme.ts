/**
 * Device scheme: the System / Light / Dark preference, the pure resolver, and
 * the palette that has to exist for the opposite scheme.
 *
 * `theme.ts` builds `colors` and the bubble/chrome tokens once at module load,
 * before any screen renders. The scheme is resolved at exactly that moment, so
 * the whole app repaints together instead of half-recolouring. `"system"` is
 * read from the OS at that moment too: RN's `Appearance` reports a flip while
 * the bundle runs, but baked `StyleSheet.create` values cannot be swapped
 * under it, so a device theme change is picked up at the next reload, not live.
 *
 * Pure on purpose: no file system, no React Native. `appearance.ts` owns the
 * stored preference next to the mode, like `pinned palette` next to the mode.
 */

import type { Palette, PaletteColors, PaletteScheme } from "./palettes";

export type SchemePreference = "system" | "light" | "dark";

/** The order the segmented control draws. */
export const SCHEME_PREFERENCES: readonly SchemePreference[] = [
  "system",
  "light",
  "dark",
];

export function isSchemePreference(value: string): value is SchemePreference {
  return SCHEME_PREFERENCES.some((preference) => preference === value);
}

/** Trimmed membership test; anything unknown means "follow the device". */
export function parseSchemePreference(value: unknown): SchemePreference {
  if (typeof value !== "string") return "system";
  const stored = value.trim();
  return isSchemePreference(stored) ? stored : "system";
}

/**
 * `system` follows the device; an explicit choice wins. A platform that cannot
 * report a scheme (the web smoke build) resolves to dark, which is the app's
 * original ground.
 */
export function resolveScheme(
  preference: SchemePreference,
  systemScheme: PaletteScheme | null | undefined,
): PaletteScheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemScheme === "light" ? "light" : "dark";
}

type Rgb = readonly [number, number, number];

function channels(color: string): Rgb {
  const hex = color.trim().replace(/^#/, "").slice(0, 6);
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
    throw new Error(`scheme: not a hex colour: ${color}`);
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

/** Alpha-composite an #RRGGBBAA colour over an opaque one (hairlines). */
export function compositeOver(over: string, under: string): string {
  const hex = over.replace("#", "");
  const alpha = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return mixColors(under, `#${hex.slice(0, 6)}`, alpha);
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

/** WCAG 2.1 contrast, same formula the appearance tests already use. */
export function contrastRatio(a: string, b: string): number {
  const [high, low] = [relativeLuminance(a), relativeLuminance(b)].sort(
    (x, y) => y - x,
  ) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/**
 * Push `ink` toward black (on a light surface) or white (on a dark one) until
 * it clears `target`. Deriving a scheme must not ship a pair the design would
 * reject; this is the smallest step that keeps the palette's hue.
 *
 * Exported because `palette-custom.ts` derives a user's four colours with the
 * same rule; a second implementation would drift from this one.
 */
export function readableOn(ink: string, surface: string, target = 4.5): string {
  if (contrastRatio(ink, surface) >= target) return ink;
  const away = relativeLuminance(surface) > 0.35 ? "#000000" : "#FFFFFF";
  for (let step = 1; step <= 20; step += 1) {
    const candidate = mixColors(ink, away, step * 0.05);
    if (contrastRatio(candidate, surface) >= target) return candidate;
  }
  return mixColors(ink, away, 1);
}

/**
 * The light block, mirrored role for role from the dark one: the dark ground
 * becomes the ink, the dark ink becomes the ground, and the accent keeps its
 * hue but is darkened until it is readable on paper. Same palette, opposite
 * scheme — not a second visual language.
 */
function lightColors(dark: PaletteColors): PaletteColors {
  const ground = mixColors(dark.ground, "#FFFFFF", 0.94);
  const surface = mixColors(dark.surface, "#FFFFFF", 0.96);
  const raised = mixColors(dark.raised, "#FFFFFF", 0.9);
  const text = dark.ground;
  const bubbleIn = mixColors(dark.bubbleIn, "#FFFFFF", 0.92);
  /*
   * The composer placeholder is `colors.muted` on `colors.bubbleIn`, not on the
   * ground; the muted step has to clear both, so it is pushed twice.
   */
  const muted = readableOn(
    readableOn(mixColors(dark.ground, "#FFFFFF", 0.45), ground),
    bubbleIn,
  );
  const mutedStrong = readableOn(mixColors(dark.ground, "#FFFFFF", 0.24), ground);
  const accent = readableOn(dark.accent, ground);
  const bubbleOut = mixColors(accent, "#FFFFFF", 0.78);
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);
  return {
    ground,
    sunk: mixColors(dark.sunk, "#FFFFFF", 0.95),
    surface,
    raised,
    bubbleIn,
    bubbleOut,
    text,
    muted,
    mutedStrong,
    /* White-alpha hairlines vanish on paper; the light palettes ship black. */
    rule: "#0000001F",
    ruleStrong: "#00000033",
    edge: mixColors(ground, "#000000", 0.28),
    accent,
    accentInk:
      contrastRatio("#FFFFFF", accent) >= 4.5 ? "#FFFFFF" : text,
    accentDim: mixColors(accent, ground, 0.45),
    danger: readableOn(dark.danger, ground),
    success: readableOn(dark.success, ground),
    scrim: "rgba(12,11,10,0.45)",
    highlight: `${accent}14`,
    bubbleInText,
    bubbleOutText,
    wall: ground,
    list: surface,
    skeleton: "#00000012",
    link: readableOn(accent, bubbleIn),
    /* Derived bubbles draw `raised` (`bubbleTokensFor`), so the timestamp is
     * pushed against that surface, not against the lighter `bubbleIn`. */
    meta: readableOn(muted, raised),
    linkOut: readableOn(accent, bubbleOut),
    metaOut: readableOn(mutedStrong, bubbleOut),
    tintSoft: "#0000000F",
    tintSolid: "#FFFFFFEB",
    sheen: "#FFFFFF8C",
    highlightStrong: `${accent}66`,
  };
}

/** The dark mirror of `lightColors`, for a light palette chosen as ppipac. */
function darkColors(light: PaletteColors): PaletteColors {
  const ground = mixColors(light.text, "#000000", 0.55);
  const surface = mixColors(ground, "#FFFFFF", 0.06);
  const raised = mixColors(ground, "#FFFFFF", 0.12);
  const text = mixColors("#FFFFFF", light.text, 0.08);
  const bubbleIn = raised;
  const muted = readableOn(
    readableOn(mixColors(text, ground, 0.55), ground),
    bubbleIn,
  );
  const mutedStrong = readableOn(mixColors(text, ground, 0.3), ground);
  const accent = readableOn(light.accent, ground);
  const bubbleOut = mixColors(light.bubbleOut, ground, 0.7);
  const bubbleInText = readableOn(text, bubbleIn);
  const bubbleOutText = readableOn(text, bubbleOut);
  return {
    ground,
    sunk: mixColors(ground, "#000000", 0.2),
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
    danger: readableOn(light.danger, ground),
    success: readableOn(light.success, ground),
    scrim: "rgba(6,6,6,0.72)",
    highlight: `${accent}1F`,
    bubbleInText,
    bubbleOutText,
    wall: ground,
    list: mixColors(ground, "#FFFFFF", 0.03),
    skeleton: "#FFFFFF12",
    link: readableOn(accent, bubbleIn),
    /* `bubbleIn` is `raised` in this block, so the surface is the same. */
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
 * scheme is returned untouched; otherwise the roles are mirrored. Both branches
 * are pure, so `theme.ts` and the preview agree by construction.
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
