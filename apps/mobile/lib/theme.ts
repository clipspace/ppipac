/**
 * The ppipac visual system for mobile: warm graphite ground, cream text, one
 * brass signal. No green cast, no decorative gradients.
 *
 * Dark is the only theme, matching the web and desktop clients. Numbers are
 * deliberately small: mobile text scales with the OS setting.
 *
 * The `paper`/`ink`/`moss` names are aliases kept while the remaining screens
 * migrate to the semantic tokens; new code should use the semantic names.
 */

import { StyleSheet } from "react-native";

export const colors = {
  /* Semantic roles from the graphite-minimal design (2026-12-09). */
  ground: "#141312",
  sunk: "#0E0D0C",
  surface: "#1A1917",
  raised: "#26231F",
  bubbleIn: "#1F1D1A",
  bubbleOut: "#37302A",
  text: "#F2EDE4",
  muted: "#A29C92",
  mutedStrong: "#BDB6AA",
  rule: "#FFFFFF14",
  ruleStrong: "#FFFFFF29",
  edge: "#4A4540",
  accent: "#D9A441",
  accentInk: "#171512",
  accentDim: "#8A6A2B",
  danger: "#E8897D",
  success: "#93C0A3",
  scrim: "rgba(11,10,9,0.72)",
  highlight: "#D9A44114",

  /* Migration aliases: screens not yet rewritten keep working unchanged. */
  paper: "#141312",
  paperRaised: "#26231F",
  paperSunk: "#0E0D0C",
  ink: "#F2EDE4",
  moss: "#A29C92",
  signal: "#D9A441",
  wash: "#26231F",
  spine: "#0E0D0C",
  spineInk: "#F2EDE4",
  spineSoft: "#A29C92",
  spineSignal: "#D9A441",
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
