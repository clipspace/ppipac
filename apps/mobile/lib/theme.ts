/**
 * The ppipac visual system for mobile: a warm dark ground, cream text, one
 * signal colour. The palette is chosen in Settings and stored on the device;
 * the app reloads once so every baked StyleSheet picks it up.
 *
 * The `paper`/`ink`/`moss` names are aliases kept while the remaining screens
 * migrate to the semantic tokens; new code should use the semantic names.
 */

import { StyleSheet } from "react-native";

import { paletteById, readPaletteId } from "./palettes";

const palette = paletteById(readPaletteId()).colors;

export const colors = {
  ...palette,

  /* Migration aliases: screens not yet rewritten keep working unchanged. */
  paper: palette.ground,
  paperRaised: palette.raised,
  paperSunk: palette.sunk,
  ink: palette.text,
  moss: palette.muted,
  signal: palette.accent,
  wash: palette.raised,
  spine: palette.sunk,
  spineInk: palette.text,
  spineSoft: palette.muted,
  spineSignal: palette.accent,
  transparent: "transparent",
} as const;

/** Bubbles are 18 pt with one 4 pt tail corner on the last message. */
export const bubble = {
  radius: 18,
  tail: 4,
} as const;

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
