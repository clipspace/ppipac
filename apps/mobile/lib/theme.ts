/**
 * The ppipac visual system, carried over from the web client.
 *
 * Paper ground, ink text, one signal colour, fine rules instead of cards.
 * Numbers are deliberately small: mobile text scales with the OS setting.
 */

import { StyleSheet } from "react-native";

export const colors = {
  paper: "#E8ECE4",
  paperRaised: "#F2F4EE",
  paperSunk: "#E1E7DD",
  ink: "#17211A",
  moss: "#55645A",
  rule: "#C2CCBD",
  edge: "#6F7F70",
  signal: "#A8500F",
  wash: "#DFE7DC",
  danger: "#9B2C1F",
  spine: "#16241B",
  spineInk: "#E6EBDD",
  spineSoft: "#A9B8A9",
  spineSignal: "#F0A35F",
  transparent: "transparent",
} as const;

export const fonts = {
  ui: "FamiljenGrotesk_400Regular",
  uiMedium: "FamiljenGrotesk_500Medium",
  uiSemibold: "FamiljenGrotesk_600SemiBold",
  uiBold: "FamiljenGrotesk_700Bold",
  reading: "Literata_400Regular",
  readingItalic: "Literata_400Regular_Italic",
  readingMedium: "Literata_500Medium",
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
  control: 2,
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
