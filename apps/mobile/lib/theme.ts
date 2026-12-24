/**
 * The ppipac visual system for mobile: a warm dark ground, cream text, one
 * signal colour. The palette is chosen in Settings and stored on the device;
 * the app reloads once so every baked StyleSheet picks it up.
 *
 * The `paper`/`ink`/`moss` names are aliases kept while the remaining screens
 * migrate to the semantic tokens; new code should use the semantic names.
 *
 * Appearance modes sit on top of the palette: a mode can pin a palette and add
 * bubble/chrome tokens measured from the real client. A device-local scheme
 * choice (System / Light / Dark) selects which side of the palette is painted;
 * a mode with only one measured side gets the other mirrored from its roles.
 * All three files are read exactly once here, before `colors` is built, so the
 * bundle stays consistent.
 */

import { Appearance, StyleSheet } from "react-native";

import {
  appearanceById,
  bubbleTokensFor,
  chromeTokensFor,
  paletteForAppearance,
  readAppearanceMode,
  readSchemePreference,
  type BubbleTokens,
} from "./appearance";
import {
  paletteById,
  readPaletteId,
  senderNameColor as senderNameFor,
  type PaletteScheme,
} from "./palettes";
import { dockTokensFor } from "./dock-tokens";
import { resolveScheme } from "./scheme";
import { MODE_VARIANTS, variantFor, type Variant } from "./variant";
import { fontsForMode, type AppFonts } from "./yord";

const mode = appearanceById(readAppearanceMode());
/**
 * The scheme is a device-local display choice, resolved here once because the
 * palette is baked into every `StyleSheet.create` at module load. An explicit
 * Light/Dark wins; `system` reads the OS now and a later OS flip only repaints
 * at the next reload — the caller is told so in the Appearance screen.
 */
const schemePreference = readSchemePreference();
const resolvedScheme = resolveScheme(schemePreference, Appearance.getColorScheme());
/**
 * A mode pins its palette (imitations), `ppipac` keeps whatever the user
 * picked; either way the palette is mirrored to the resolved scheme, so Light
 * and Dark both produce a usable palette for every mode. Modes with a pinned
 * palette ignore the user's file, so do not pay its synchronous read at boot.
 */
const userPalette = mode.inkFromPalette
  ? paletteById(readPaletteId())
  : paletteById(mode.paletteId);
const palette = paletteForAppearance(mode.id, resolvedScheme, userPalette);
const paletteColors = palette.colors;

export const colors = {
  ...paletteColors,

  /* Migration aliases: screens not yet rewritten keep working unchanged. */
  paper: paletteColors.ground,
  paperRaised: paletteColors.raised,
  paperSunk: paletteColors.sunk,
  ink: paletteColors.text,
  moss: paletteColors.muted,
  signal: paletteColors.accent,
  wash: paletteColors.raised,
  spine: paletteColors.sunk,
  spineInk: paletteColors.text,
  spineSoft: paletteColors.muted,
  spineSignal: paletteColors.accent,
  transparent: "transparent",
} as const;

/** The active appearance mode, resolved at bundle load. */
export const appearanceMode = {
  id: mode.id,
  name: mode.name,
  note: mode.note,
  scheme: resolvedScheme,
} as const;

export const scheme: PaletteScheme = resolvedScheme;

/** The stored choice (`system` | `light` | `dark`); `scheme` is what it resolved to. */
export const activeSchemePreference = schemePreference;

/**
 * Ink on a light brand fill. The #25D366 network tag in `chat-row.tsx` used
 * `colors.text` (cream on green = 1.70:1); this is 9.38:1.
 */
export const brandInk = "#0B141A";

/** Bubbles: geometry and ink for the active mode and scheme. */
const resolvedBubbleTokens = bubbleTokensFor(mode.id, palette, resolvedScheme);

/**
 * A wallpapered mode (WhatsApp) draws a doodle behind the thread, but
 * `message-row.tsx` paints `wallColor` behind every row. Transparent keeps the
 * exact same paint — the wall is already behind the list — and lets the layer
 * through instead of hiding it behind each row. Every other mode keeps the
 * opaque token.
 */
export const bubbleTokens: BubbleTokens =
  MODE_VARIANTS[mode.id]?.["chat.wallpaper"] === true
    ? { ...resolvedBubbleTokens, wallColor: "transparent" }
    : resolvedBubbleTokens;

/** Inbox row, unread badge and composer pill for the active mode and scheme. */
export const chromeTokens = chromeTokensFor(mode.id, palette, resolvedScheme);

/**
 * What the mode changes besides paint: row pitch, bubble shape, where the time
 * sits, the composer height. Resolved once, like `colors` — a mode switch
 * reloads the bundle, so every `StyleSheet.create` table below stays at module
 * scope. `useVariant()` is the hook components should import, so a future live
 * switch only touches this file.
 */
export const variant: Variant = variantFor(mode.id, bubbleTokens);

export function useVariant(): Variant {
  return variant;
}

/** Bubbles are 16 pt in ppipac and 10–18 pt in the imitation modes. */
export const bubble = {
  radius: bubbleTokens.bubbleRadius,
  tail: bubbleTokens.tailRadius,
} as const;

/** Outgoing bubble fill; `message-row.tsx` imports it as `bubbleTint`. */
export const bubbleTint = bubbleTokens.outgoingColor;

/**
 * Sender-name ink: imitations pin one colour, ppipac keeps the stable
 * per-contact colour of the active scheme (light walls need the dark array).
 */
export function senderNameInk(key: string): string {
  return mode.inkFromPalette
    ? senderNameFor(key, palette.scheme)
    : bubbleTokens.senderNameColor;
}

/**
 * Bricolage Grotesque for display, Instrument Sans for UI and reading; the
 * YORD look swaps in yotim's Jost body + Unbounded display.
 */
const PPIPAC_FONTS: AppFonts = {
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
};

export const fonts: AppFonts = fontsForMode(mode.id, PPIPAC_FONTS);

/** Dock material for the active look and scheme (YORD: black shell, pink pill). */
export const dockTokens = dockTokensFor(palette);

export const type = {
  micro: 11,
  meta: 13,
  ui: 14,
  body: 15,
  message: 16,
  section: 20,
  title: 26,
  display: 34,
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

/**
 * One corner ladder: planes stay square, compact marks take 6, controls and
 * cards 12, a sheet keeps its 16 top corners, and anything chip-shaped closes
 * as a pill. A checkbox is the only control small enough for the 6 step.
 */
export const radius = {
  none: 0,
  compact: 6,
  control: 12,
  card: 12,
  sheet: 16,
  pill: 999,
} as const;

/** Fine structural rules. `hairline` is for dense rows only. */
export const rules = {
  line: StyleSheet.hairlineWidth,
  visible: 1,
} as const;

export const layout = {
  screenPadding: 20,
  touch: 44,
  composerMinHeight: 44,
} as const;

export const sheetBackground = {
  backgroundColor: colors.paper,
} as const;
