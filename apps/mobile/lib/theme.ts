/**
 * The ppipac visual system, shared with the ClipSpace showcase
 * (clipspace-web). Racing-green ground, cream ink, one brass signal.
 *
 * Dark is the only theme, matching the web and desktop clients. Numbers are
 * deliberately small: mobile text scales with the OS setting.
 */

import { StyleSheet } from "react-native";

export const colors = {
  paper: "#131F1A",
  paperRaised: "#1B2A23",
  paperSunk: "#0F1813",
  ink: "#F2EDE0",
  moss: "#9DAA9F",
  rule: "#F2EDE01A",
  ruleStrong: "#F2EDE033",
  edge: "#7D8F82",
  signal: "#D9A441",
  wash: "#22332B",
  danger: "#E8897D",
  spine: "#0B1511",
  spineInk: "#F2EDE0",
  spineSoft: "#9DAA9F",
  spineSignal: "#E5B455",
  transparent: "transparent",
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
  meta: 12,
  ui: 14,
  body: 15,
  message: 17,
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
