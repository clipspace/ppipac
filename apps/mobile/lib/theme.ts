/**
 * The ppipac visual system for mobile: a warm dark ground, cream text, one
 * signal colour. The palette is chosen in Settings and stored on the device;
 * the app reloads once so every baked StyleSheet picks it up.
 *
 * The `paper`/`ink`/`moss` names are aliases kept while the remaining screens
 * migrate to the semantic tokens; new code should use the semantic names.
 *
 * Appearance modes sit on top of the palette: a mode can pin a palette and add
 * bubble/chrome tokens measured from the real client. Both files are read
 * exactly once here, before `colors` is built, so the bundle stays consistent.
 */

import { StyleSheet } from "react-native";

import {
  appearanceById,
  bubbleTokensFor,
  chromeTokensFor,
  readAppearanceMode,
} from "./appearance";
import {
  paletteById,
  readPaletteId,
  senderNameColor as senderNameFor,
  type PaletteScheme,
} from "./palettes";

const mode = appearanceById(readAppearanceMode());
/**
 * An imitation mode pins its palette; `ppipac` keeps whatever the user picked.
 * This is the single place that resolves the two, so no screen has to.
 */
const palette = paletteById(
  mode.inkFromPalette ? readPaletteId() : mode.paletteId,
);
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
  scheme: mode.scheme,
} as const;

export const scheme: PaletteScheme = palette.scheme;

/**
 * Ink on a light brand fill. The #25D366 network tag in `chat-row.tsx` used
 * `colors.text` (cream on green = 1.70:1); this is 9.38:1.
 */
export const brandInk = "#0B141A";

/** Bubbles: geometry and ink for the active mode. */
export const bubbleTokens = bubbleTokensFor(mode.id, palette);

/** Inbox row, unread badge and composer pill for the active mode. */
export const chromeTokens = chromeTokensFor(mode.id, palette);

/** Bubbles are 16 pt in ppipac and 7.5–18 pt in the imitation modes. */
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

/** Bricolage Grotesque for display, Instrument Sans for UI and reading. */
export const fonts = {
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

export const radius = {
  control: 6,
  card: 12,
  sheet: 16,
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
