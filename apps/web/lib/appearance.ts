//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

/**
 * Appearance modes for the web client.
 *
 * YORD is the default look, ported token-for-token from
 * `apps/mobile/lib/yord.ts` (`YORD_DARK` / `YORD_LIGHT`). The four older
 * modes are colour studies of the desktop clients and keep their exact values.
 *
 * This module is pure: no DOM, no storage. The provider writes the values into
 * CSS custom properties on `<html>` before the first paint (see
 * `components/appearance-provider.tsx` and the boot script in `app/layout.tsx`).
 */

import {
  AVATAR_SHAPES,
  DEFAULT_AVATAR_SHAPE,
  DEFAULT_APPEARANCE_EXTRAS,
  APPEARANCE_EXTRAS_STORAGE_KEY,
  MAX_WALLPAPER_DATA_URL_LENGTH,
  type AppearanceExtras,
} from "./appearance-choices";
import {
  cssColorToHex,
  readableAcross,
  readableOn,
  type PaletteColors,
} from "./palette-color";
import {
  paletteForPpipac,
  type CustomPaletteChoice,
  type PaletteSelection,
} from "./palettes";

export const APPEARANCE_MODES = [
  "yord",
  "ppipac",
  "whatsapp",
  "beeper",
  "instagram",
] as const;

export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

export const APPEARANCE_SCHEMES = ["dark", "light"] as const;

export type AppearanceScheme = (typeof APPEARANCE_SCHEMES)[number];

/** The System / Light / Dark preference (default follows the OS). */
export const SCHEME_PREFERENCES = ["system", "light", "dark"] as const;

export type SchemePreference = (typeof SCHEME_PREFERENCES)[number];

export const DEFAULT_APPEARANCE: AppearanceMode = "yord";
export const DEFAULT_SCHEME: AppearanceScheme = "dark";
export const DEFAULT_SCHEME_PREFERENCE: SchemePreference = "system";

/** localStorage keys; read by the pre-paint script in `app/layout.tsx`. */
export const APPEARANCE_STORAGE_KEY = "ppipac.appearance.v2";
/** Old mode key; migrated once (the old default `ppipac` becomes `yord`). */
export const LEGACY_APPEARANCE_STORAGE_KEY = "ppipac.appearance.v1";
/** Stores the System / Light / Dark preference. */
export const APPEARANCE_SCHEME_STORAGE_KEY = "ppipac.appearance.scheme.v2";
/** Old concrete scheme key (`dark` / `light`). */
export const LEGACY_APPEARANCE_SCHEME_STORAGE_KEY =
  "ppipac.appearance.scheme.v1";

export interface AppearanceTokens {
  /** Main canvas behind the reading column. */
  paper: string;
  /** Sidebar / chat list column. */
  paperSunk: string;
  /** Menus, dialogs, header strips, composer field. */
  paperRaised: string;
  ink: string;
  moss: string;
  rule: string;
  edge: string;
  /** Accent: mentions, unread dot, typing line, focus ring. */
  signal: string;
  wash: string;
  danger: string;
  spine: string;
  spineInk: string;
  spineSoft: string;
  spineSignal: string;
  bubbleIn: string;
  bubbleInInk: string;
  bubbleInSoft: string;
  bubbleOut: string;
  bubbleOutInk: string;
  bubbleOutSoft: string;
  backdrop: string;
}

export type AppearanceTokenName = keyof AppearanceTokens;

/** CSS custom property for each token. Keys must match `app/globals.css`. */
export const APPEARANCE_CSS_VARS: Record<AppearanceTokenName, string> = {
  paper: "--color-paper",
  paperSunk: "--color-paper-sunk",
  paperRaised: "--color-paper-raised",
  ink: "--color-ink",
  moss: "--color-moss",
  rule: "--color-rule",
  edge: "--color-edge",
  signal: "--color-signal",
  wash: "--color-wash",
  danger: "--color-danger",
  spine: "--color-spine",
  spineInk: "--color-spine-ink",
  spineSoft: "--color-spine-soft",
  spineSignal: "--color-spine-signal",
  bubbleIn: "--color-bubble-in",
  bubbleInInk: "--color-bubble-in-ink",
  bubbleInSoft: "--color-bubble-in-soft",
  bubbleOut: "--color-bubble-out",
  bubbleOutInk: "--color-bubble-out-ink",
  bubbleOutSoft: "--color-bubble-out-soft",
  backdrop: "--color-backdrop",
};

export interface AppearancePreset {
  id: AppearanceMode;
  /** Shown in the picker. Product names are not translated. */
  label: string;
  /** Translation key for the honest one-line note under the name. */
  noteKey: string;
  palettes: Record<AppearanceScheme, AppearanceTokens>;
}

/* ------------------------------------------------------------------------- *
 * YORD — the default look, yotim's yordDark / yordLight.
 *
 * The raw token objects keep yotim's field names and exact values so the port
 * can be checked against `apps/mobile/lib/yord.ts` token for token. The web
 * semantic mapping below uses canvas/surface/ink/accent verbatim and picks
 * readable derived steps only where the web tokens need one:
 * - light `paperSunk` uses `canvas` (#f5f4f5) instead of `fill` (#ededed)
 *   because the identity accent #d4174a on #ededed is 4.46:1, just under the
 *   4.5:1 text invariant; mobile YORD's list is `canvas` as well;
 * - light `spineSignal` uses YORD's accentHover #f04a72 from the dark set
 *   because #d4174a is 3.86:1 on the #070707 shell (dark keeps #ec2555, 4.76:1);
 * - `backdrop` is reduced from rgba to opaque hex because web tokens are hex;
 *   `dialog::backdrop` applies its own alpha via color-mix.
 * ------------------------------------------------------------------------- */
export interface YordTokens {
  canvas: string;
  fill: string;
  surface: string;
  line: string;
  lineSoft: string;
  stroke: string;
  ink: string;
  ink2: string;
  muted: string;
  faint: string;
  accent: string;
  accentHover: string;
  accentTint6: string;
  accentTint10: string;
  accentTint15: string;
  accentTint90: string;
  shell: string;
  shell2: string;
  shell3: string;
  shellLine: string;
  shellText: string;
  shellStrong: string;
  ok: string;
  okSolid: string;
  badSolid: string;
  warn: string;
  warnText: string;
  warnBg: string;
  warnBorder: string;
  bad: string;
  badBg: string;
  badBorder: string;
  skeleton: string;
  shimmer: string;
  onSolid: string;
  backdrop: string;
  pressOverlay: string;
}

/** yotim `yordLight` — exact copy of `apps/mobile/lib/yord.ts`. */
export const YORD_LIGHT: YordTokens = {
  canvas: "#f5f4f5",
  fill: "#ededed",
  surface: "#ffffff",
  line: "#e3e1e2",
  lineSoft: "#eeeced",
  stroke: "#d6d3d5",
  ink: "#161519",
  ink2: "#3a3639",
  muted: "#6b6669",
  faint: "#8a8588",
  accent: "#d4174a",
  accentHover: "#971738",
  accentTint6: "#d4174a0f",
  accentTint10: "#d4174a1a",
  accentTint15: "#d4174a26",
  accentTint90: "#d4174ae6",
  shell: "#070707",
  shell2: "#1f1f1f",
  shell3: "#0b0b0b",
  shellLine: "#212121",
  shellText: "#c0b9bb",
  shellStrong: "#ffffff",
  ok: "#1f7a33",
  okSolid: "#1f7a33",
  badSolid: "#b8193f",
  warn: "#d4174a",
  warnText: "#3a3639",
  warnBg: "#f5f4f5",
  warnBorder: "#e3e1e2",
  bad: "#b8193f",
  badBg: "#fde6ec",
  badBorder: "#f6bccb",
  skeleton: "#ededed",
  shimmer: "rgba(255,255,255,0.85)",
  onSolid: "#ffffff",
  backdrop: "rgba(0,0,0,0.5)",
  pressOverlay: "rgba(255,255,255,0.1)",
};

/** yotim `yordDark` — exact copy of `apps/mobile/lib/yord.ts`. */
export const YORD_DARK: YordTokens = {
  canvas: "#000000",
  fill: "#0b0b0b",
  surface: "#100f11",
  line: "#212121",
  lineSoft: "#18171a",
  stroke: "#3a383b",
  ink: "#ffffff",
  ink2: "#c0b9bb",
  muted: "#a4a3a6",
  faint: "#939393",
  accent: "#ec2555",
  accentHover: "#f04a72",
  accentTint6: "#ec25550f",
  accentTint10: "#ec25551a",
  accentTint15: "#ec255526",
  accentTint90: "#ec2555e6",
  shell: "#070707",
  shell2: "#1f1f1f",
  shell3: "#0b0b0b",
  shellLine: "#212121",
  shellText: "#c0b9bb",
  shellStrong: "#ffffff",
  ok: "#38ba51",
  okSolid: "#1f7a33",
  badSolid: "#b8193f",
  warn: "#ec2555",
  warnText: "#e6dfe1",
  warnBg: "#161417",
  warnBorder: "#2e2a2f",
  bad: "#ff6b81",
  badBg: "#2a0a12",
  badBorder: "#5a1426",
  skeleton: "#161519",
  shimmer: "rgba(255,255,255,0.08)",
  onSolid: "#ffffff",
  backdrop: "rgba(0,0,0,0.68)",
  pressOverlay: "rgba(255,255,255,0.1)",
};

export const YORD_PALETTE_TOKENS: Record<AppearanceScheme, YordTokens> = {
  dark: YORD_DARK,
  light: YORD_LIGHT,
};

/** ppipac font roles re-cast to YORD's Jost body + Unbounded display. */
export const YORD_APP_FONTS = {
  display: "Unbounded_700Bold",
  displayBold: "Unbounded_700Bold",
  displayRegular: "Unbounded_700Bold",
  ui: "Jost_400Regular",
  uiMedium: "Jost_500Medium",
  uiSemibold: "Jost_600SemiBold",
  uiBold: "Jost_600SemiBold",
  reading: "Jost_400Regular",
  readingItalic: "Jost_400Regular",
  readingMedium: "Jost_500Medium",
} as const;

const YORD_DARK_TOKENS: AppearanceTokens = {
  paper: YORD_DARK.canvas,
  paperSunk: YORD_DARK.fill,
  paperRaised: YORD_DARK.surface,
  ink: YORD_DARK.ink,
  moss: YORD_DARK.muted,
  rule: YORD_DARK.line,
  edge: YORD_DARK.stroke,
  signal: YORD_DARK.accent,
  wash: YORD_DARK.warnBg,
  danger: YORD_DARK.bad,
  spine: YORD_DARK.shell,
  spineInk: YORD_DARK.shellStrong,
  spineSoft: YORD_DARK.shellText,
  spineSignal: YORD_DARK.accent,
  bubbleIn: YORD_DARK.surface,
  bubbleInInk: YORD_DARK.ink,
  bubbleInSoft: YORD_DARK.muted,
  bubbleOut: YORD_DARK.accent,
  bubbleOutInk: "#000000",
  bubbleOutSoft: YORD_DARK.onSolid,
  backdrop: "#000000",
};

const YORD_LIGHT_TOKENS: AppearanceTokens = {
  paper: YORD_LIGHT.canvas,
  paperSunk: YORD_LIGHT.canvas,
  paperRaised: YORD_LIGHT.surface,
  ink: YORD_LIGHT.ink,
  moss: YORD_LIGHT.muted,
  rule: YORD_LIGHT.line,
  edge: YORD_LIGHT.stroke,
  signal: YORD_LIGHT.accent,
  wash: YORD_LIGHT.warnBg,
  danger: YORD_LIGHT.bad,
  spine: YORD_LIGHT.shell,
  spineInk: YORD_LIGHT.shellStrong,
  spineSoft: YORD_LIGHT.shellText,
  spineSignal: YORD_DARK.accentHover,
  bubbleIn: YORD_LIGHT.surface,
  bubbleInInk: YORD_LIGHT.ink,
  bubbleInSoft: YORD_LIGHT.muted,
  bubbleOut: YORD_LIGHT.accent,
  bubbleOutInk: YORD_LIGHT.onSolid,
  bubbleOutSoft: YORD_LIGHT.onSolid,
  backdrop: "#000000",
};

/* ------------------------------------------------------------------------- *
 * ppipac — the house look. Racing green, cream and brass, same desk as the
 * ClipSpace showcase. Dark is the original; light is the same paper stock in
 * daylight and is only reachable through the scheme switch.
 * ------------------------------------------------------------------------- */
const PPIPAC_DARK: AppearanceTokens = {
  paper: "#131f1a",
  paperSunk: "#0f1813",
  paperRaised: "#1b2a23",
  ink: "#f2ede0",
  moss: "#9daa9f",
  rule: "#f2ede01a",
  edge: "#7d8f82",
  signal: "#d9a441",
  wash: "#22332b",
  danger: "#e8897d",
  spine: "#0b1511",
  spineInk: "#f2ede0",
  spineSoft: "#9daa9f",
  spineSignal: "#e5b455",
  bubbleIn: "#1b2a23",
  bubbleInInk: "#f2ede0",
  bubbleInSoft: "#9daa9f",
  bubbleOut: "#22332b",
  bubbleOutInk: "#f2ede0",
  bubbleOutSoft: "#c9c2b1",
  backdrop: "#06100b",
};

const PPIPAC_LIGHT: AppearanceTokens = {
  paper: "#f4f0e4",
  paperSunk: "#eae5d6",
  paperRaised: "#fbf8ef",
  ink: "#17251e",
  moss: "#55655c",
  rule: "#17251e1f",
  edge: "#8a9a90",
  signal: "#8a5d0e",
  wash: "#e3decb",
  danger: "#b23a2e",
  spine: "#0f1a14",
  spineInk: "#f2ede0",
  spineSoft: "#9daa9f",
  spineSignal: "#d9a441",
  bubbleIn: "#fbf8ef",
  bubbleInInk: "#17251e",
  bubbleInSoft: "#55655c",
  bubbleOut: "#e3decb",
  bubbleOutInk: "#17251e",
  bubbleOutSoft: "#55655c",
  backdrop: "#0f1a14",
};

/* ------------------------------------------------------------------------- *
 * WhatsApp Desktop.
 *
 * Closed source; no published token file. The values are the ones WhatsApp
 * Web ships and the desktop wrapper uses, taken from its public web build:
 * dark canvas #0B141A, panels #111B21 / #202C33, ink #E9EDEF, secondary
 * #8696AA, accent #00A884, outgoing bubble #005C4B. Light: canvas #EFEAE2,
 * panels #F0F2F5 / #FFFFFF, ink #111B21, secondary #667781 (darkened to
 * #5A6A74 for 4.68:1 on the cream canvas), accent #008069, outgoing #D9FDD3.
 * #008069 is 4.09:1 as 10 px accent text on the cream canvas, so the accent
 * used for text and fills is #00745C (4.80:1 on cream, 5.75:1 on white), the
 * same value mobile uses for links. Danger is #C62828. #F15C6D is 4.42:1 on
 * the #202C33 dialogs in dark, so dark uses #F4677A.
 * ------------------------------------------------------------------------- */
const WHATSAPP_DARK: AppearanceTokens = {
  paper: "#0b141a",
  paperSunk: "#111b21",
  paperRaised: "#202c33",
  ink: "#e9edef",
  moss: "#8696aa",
  rule: "#222d34",
  edge: "#4a5560",
  signal: "#00a884",
  wash: "#202c33",
  danger: "#f4677a",
  spine: "#111b21",
  spineInk: "#e9edef",
  spineSoft: "#8696aa",
  spineSignal: "#00a884",
  bubbleIn: "#202c33",
  bubbleInInk: "#e9edef",
  bubbleInSoft: "#8696aa",
  bubbleOut: "#005c4b",
  bubbleOutInk: "#e9edef",
  bubbleOutSoft: "#a7c7bd",
  backdrop: "#0b141a",
};

const WHATSAPP_LIGHT: AppearanceTokens = {
  paper: "#efeae2",
  paperSunk: "#f0f2f5",
  paperRaised: "#ffffff",
  ink: "#111b21",
  moss: "#5a6a74",
  rule: "#d9d3c8",
  edge: "#b8c1c6",
  signal: "#00745c",
  wash: "#e9edef",
  danger: "#c62828",
  spine: "#f0f2f5",
  spineInk: "#111b21",
  spineSoft: "#5a6a74",
  spineSignal: "#00745c",
  bubbleIn: "#ffffff",
  bubbleInInk: "#111b21",
  bubbleInSoft: "#5a6a74",
  bubbleOut: "#d9fdd3",
  bubbleOutInk: "#111b21",
  bubbleOutSoft: "#4c6b52",
  backdrop: "#111b21",
};

/* ------------------------------------------------------------------------- *
 * Beeper Desktop.
 *
 * Closed source; no published token file. The neutrals and blue below are
 * what Beeper Desktop's public build shows: neutral #1F1F1F
 * canvas, #171717 sidebar, #2B2B2B menus, grey incoming bubbles #2C2C2C,
 * compact rows, blue accent. Light is white with #F0F0F0 bubbles. Outgoing
 * bubbles use #2B6BE0 / #2563EB so white text stays above 4.5:1. The dark
 * accent is #5594FF rather than the shipped #4C8DFF, which is only 4.42:1 on
 * the #2B2B2B menus; the light accent is #2563EB. Light danger is #CF2A20.
 * ------------------------------------------------------------------------- */
const BEEPER_DARK: AppearanceTokens = {
  paper: "#1f1f1f",
  paperSunk: "#171717",
  paperRaised: "#2b2b2b",
  ink: "#ededed",
  moss: "#9e9e9e",
  rule: "#ffffff1a",
  edge: "#4d4d4d",
  signal: "#5594ff",
  wash: "#262626",
  danger: "#ff6b6b",
  spine: "#141414",
  spineInk: "#ededed",
  spineSoft: "#9e9e9e",
  spineSignal: "#5594ff",
  bubbleIn: "#2c2c2c",
  bubbleInInk: "#ededed",
  bubbleInSoft: "#a8a8a8",
  bubbleOut: "#2b6be0",
  bubbleOutInk: "#ffffff",
  bubbleOutSoft: "#d3ddf5",
  backdrop: "#0a0a0a",
};

const BEEPER_LIGHT: AppearanceTokens = {
  paper: "#ffffff",
  paperSunk: "#f7f7f7",
  paperRaised: "#ffffff",
  ink: "#1a1a1a",
  moss: "#6e6e6e",
  rule: "#00000014",
  edge: "#c4c4c4",
  signal: "#2563eb",
  wash: "#f2f2f2",
  danger: "#cf2a20",
  spine: "#f7f7f7",
  spineInk: "#1a1a1a",
  spineSoft: "#6e6e6e",
  spineSignal: "#2563eb",
  bubbleIn: "#f0f0f0",
  bubbleInInk: "#1a1a1a",
  bubbleInSoft: "#5f5f5f",
  bubbleOut: "#2563eb",
  bubbleOutInk: "#ffffff",
  bubbleOutSoft: "#dbe6fb",
  backdrop: "#1a1a1a",
};

/* ------------------------------------------------------------------------- *
 * Instagram desktop DMs.
 *
 * Closed source; no published token file. The values are what
 * instagram.com/direct shows in a desktop browser: white
 * canvas or #000 in dark mode, incoming bubbles #EFEFEF / #262626, blue accent
 * #3797F0. The outgoing bubble uses #1273D4 instead of #3797F0 so white text
 * at the message size keeps 4.7:1 (white on #3797F0 is 3.1:1). The light
 * accent is the same #1273D4, because #3797F0 is 3.07:1 as 10 px accent text
 * on white; white on #1273D4 is 4.74:1, so filled controls stay readable.
 * Light text is #6B6B6B (4.63:1 on #EFEFEF), light danger #C62828 and dark
 * danger #FF5566 (4.86:1 on the #262626 dialogs).
 * ------------------------------------------------------------------------- */
const INSTAGRAM_DARK: AppearanceTokens = {
  paper: "#000000",
  paperSunk: "#000000",
  paperRaised: "#262626",
  ink: "#f5f5f5",
  moss: "#a8a8a8",
  rule: "#262626",
  edge: "#363636",
  signal: "#3797f0",
  wash: "#121212",
  danger: "#ff5566",
  spine: "#000000",
  spineInk: "#f5f5f5",
  spineSoft: "#a8a8a8",
  spineSignal: "#3797f0",
  bubbleIn: "#262626",
  bubbleInInk: "#f5f5f5",
  bubbleInSoft: "#a8a8a8",
  bubbleOut: "#1273d4",
  bubbleOutInk: "#ffffff",
  bubbleOutSoft: "#d6e6f9",
  backdrop: "#000000",
};

const INSTAGRAM_LIGHT: AppearanceTokens = {
  paper: "#ffffff",
  paperSunk: "#fafafa",
  paperRaised: "#ffffff",
  ink: "#262626",
  moss: "#6b6b6b",
  rule: "#dbdbdb",
  edge: "#c7c7c7",
  signal: "#1273d4",
  wash: "#efefef",
  danger: "#c62828",
  spine: "#ffffff",
  spineInk: "#262626",
  spineSoft: "#6b6b6b",
  spineSignal: "#1273d4",
  bubbleIn: "#efefef",
  bubbleInInk: "#262626",
  bubbleInSoft: "#737373",
  bubbleOut: "#1273d4",
  bubbleOutInk: "#ffffff",
  bubbleOutSoft: "#d6e6f9",
  backdrop: "#262626",
};

export const APPEARANCE_PRESETS: readonly AppearancePreset[] = [
  {
    id: "yord",
    label: "YORD",
    noteKey: "appearance.note.yord",
    palettes: { dark: YORD_DARK_TOKENS, light: YORD_LIGHT_TOKENS },
  },
  {
    id: "ppipac",
    label: "ppipac",
    noteKey: "appearance.note.ppipac",
    palettes: { dark: PPIPAC_DARK, light: PPIPAC_LIGHT },
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    noteKey: "appearance.note.whatsapp",
    palettes: { dark: WHATSAPP_DARK, light: WHATSAPP_LIGHT },
  },
  {
    id: "beeper",
    label: "Beeper",
    noteKey: "appearance.note.beeper",
    palettes: { dark: BEEPER_DARK, light: BEEPER_LIGHT },
  },
  {
    id: "instagram",
    label: "Instagram",
    noteKey: "appearance.note.instagram",
    palettes: { dark: INSTAGRAM_DARK, light: INSTAGRAM_LIGHT },
  },
];

const MODE_SET = new Set<string>(APPEARANCE_MODES);
const SCHEME_SET = new Set<string>(APPEARANCE_SCHEMES);
const SCHEME_PREFERENCE_SET = new Set<string>(SCHEME_PREFERENCES);

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return typeof value === "string" && MODE_SET.has(value);
}

export function isAppearanceScheme(value: unknown): value is AppearanceScheme {
  return typeof value === "string" && SCHEME_SET.has(value);
}

export function isSchemePreference(value: unknown): value is SchemePreference {
  return typeof value === "string" && SCHEME_PREFERENCE_SET.has(value);
}

/**
 * Accepts anything from localStorage or a URL, including values written by an
 * older build, and falls back to the YORD default. Never throws.
 */
export function resolveAppearance(value: unknown): AppearanceMode {
  if (isAppearanceMode(value)) return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (isAppearanceMode(normalized)) return normalized;
    // Older spellings that should keep working after a rename.
    if (normalized === "wa") return "whatsapp";
    if (normalized === "ig" || normalized === "instagram-dm") return "instagram";
  }
  return DEFAULT_APPEARANCE;
}

export interface StoredAppearanceMigration {
  mode: AppearanceMode;
  /** True when the caller (provider/boot script) should write v2. */
  writeV2: boolean;
}

function legacyAppearanceMode(value: unknown): AppearanceMode {
  if (typeof value !== "string") return DEFAULT_APPEARANCE;
  const normalized = value.trim().toLowerCase();
  const aliased =
    normalized === "wa"
      ? "whatsapp"
      : normalized === "ig" || normalized === "instagram-dm"
        ? "instagram"
        : normalized;
  if (isAppearanceMode(aliased)) {
    // In v1 `ppipac` was the implicit/default look, not an explicit choice:
    // the new default is YORD, so an old stored `ppipac` migrates once.
    if (aliased === "ppipac") return "yord";
    return aliased;
  }
  return DEFAULT_APPEARANCE;
}

/**
 * One-time mode migration: v2 wins whenever it exists (an explicit `ppipac`
 * stays `ppipac`); only a missing v2 with a legacy v1 key is migrated, and the
 * old default `ppipac` / anything unknown maps to YORD.
 */
export function migrateStoredAppearance(
  v2: unknown,
  v1: unknown,
): StoredAppearanceMigration {
  if (v2 === null || v2 === undefined) {
    if (v1 !== null && v1 !== undefined) {
      return { mode: legacyAppearanceMode(v1), writeV2: true };
    }
    return { mode: DEFAULT_APPEARANCE, writeV2: false };
  }
  return { mode: resolveAppearance(v2), writeV2: false };
}

/** Parse a stored System / Light / Dark preference (legacy aliases kept). */
export function parseSchemePreference(value: unknown): SchemePreference {
  if (typeof value !== "string") return DEFAULT_SCHEME_PREFERENCE;
  const normalized = value.trim().toLowerCase();
  if (isSchemePreference(normalized)) return normalized;
  if (normalized === "night") return "dark";
  if (normalized === "day") return "light";
  if (normalized === "auto") return "system";
  return DEFAULT_SCHEME_PREFERENCE;
}

/** `system` follows the OS scheme; explicit Light / Dark always wins. */
export function resolveSchemePreference(
  preference: SchemePreference,
  systemScheme: AppearanceScheme | null | undefined,
): AppearanceScheme {
  if (preference === "light" || preference === "dark") return preference;
  return systemScheme === "light" ? "light" : "dark";
}

/**
 * Resolves a stored scheme/preference value. The second argument is the
 * injected OS scheme used when the preference is `system`; when unavailable
 * it resolves to dark, the old web default.
 */
export function resolveAppearanceScheme(
  value: unknown,
  systemScheme: AppearanceScheme | null = null,
): AppearanceScheme {
  return resolveSchemePreference(
    parseSchemePreference(value),
    systemScheme,
  );
}

export interface StoredSchemeMigration {
  preference: SchemePreference;
  writeV2: boolean;
}

/**
 * Migrates the old concrete `dark` / `light` key into the new preference key;
 * both legacy values are preserved as explicit preferences, while a missing
 * key means `system`. v2 always wins when present.
 */
export function migrateStoredSchemePreference(
  v2: unknown,
  v1: unknown,
): StoredSchemeMigration {
  if (v2 === null || v2 === undefined) {
    if (v1 !== null && v1 !== undefined) {
      return { preference: parseSchemePreference(v1), writeV2: true };
    }
    return { preference: DEFAULT_SCHEME_PREFERENCE, writeV2: false };
  }
  return { preference: parseSchemePreference(v2), writeV2: false };
}

export function appearancePreset(mode: AppearanceMode): AppearancePreset {
  return (
    APPEARANCE_PRESETS.find((preset) => preset.id === mode) ??
    APPEARANCE_PRESETS[0]!
  );
}

export function appearanceTokens(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): AppearanceTokens {
  return appearancePreset(mode).palettes[scheme];
}

/** Non-ppipac modes pin their own colours; the palette row is disabled. */
export function appearanceOverridesPalette(mode: AppearanceMode): boolean {
  return mode !== "ppipac";
}

/** YORD paints its own background, so a stored wallpaper is paused. */
export function appearanceOwnsBackground(mode: AppearanceMode): boolean {
  return mode === "yord";
}

/** Map a user palette's semantic colours onto the web token set. */
export function paletteColorsToAppearanceTokens(
  colors: PaletteColors,
): AppearanceTokens {
  const spine = colors.ground;
  const signal = readableAcross(
    colors.accent,
    [colors.wall, colors.sunk, colors.raised, colors.bubbleIn, colors.bubbleOut],
    4.5,
  );
  return {
    paper: colors.wall,
    paperSunk: colors.sunk,
    paperRaised: colors.raised,
    ink: colors.text,
    moss: colors.muted,
    rule: colors.rule,
    edge: colors.edge,
    signal,
    wash: colors.raised,
    danger: colors.danger,
    spine,
    spineInk: readableOn(colors.text, spine, 7),
    spineSoft: readableOn(colors.muted, spine, 4.5),
    spineSignal: readableOn(signal, spine, 4.5),
    bubbleIn: colors.bubbleIn,
    bubbleInInk: colors.bubbleInText,
    bubbleInSoft: readableOn(colors.meta, colors.bubbleIn, 3),
    bubbleOut: colors.bubbleOut,
    bubbleOutInk: colors.bubbleOutText,
    bubbleOutSoft: readableOn(
      colors.metaOut ?? colors.meta,
      colors.bubbleOut,
      3,
    ),
    backdrop: cssColorToHex(colors.scrim),
  };
}

/**
 * Tokens actually painted for a mode/scheme, taking a selected ppipac palette
 * into account. Other modes keep their measured look.
 */
export function effectiveAppearanceTokens(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
  paletteSelection: PaletteSelection = null,
  customPalette: CustomPaletteChoice | null = null,
): AppearanceTokens {
  if (mode === "ppipac" && paletteSelection) {
    const palette = paletteForPpipac(paletteSelection, scheme, customPalette);
    if (palette) return paletteColorsToAppearanceTokens(palette.colors);
  }
  return appearanceTokens(mode, scheme);
}

/** Attributes the boot script and the provider put on `<html>`. */
export function appearanceAttributes(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): Record<string, string> {
  return {
    "data-appearance": mode,
    "data-appearance-scheme": scheme,
  };
}

/** Attributes for the extras (avatar shape, emoji bubbles, wallpaper). */
export function appearanceExtraAttributes(
  extras: AppearanceExtras,
  mode: AppearanceMode,
): Record<string, string> {
  return {
    "data-avatar-shape": extras.avatarShape,
    "data-emoji-background": extras.emojiOnlyBackground ? "on" : "off",
    "data-wallpaper":
      extras.wallpaper && !appearanceOwnsBackground(mode) ? "on" : "off",
  };
}

/** CSS custom properties for a token set, ready for `style.setProperty`. */
export function tokensToCssVariables(
  tokens: AppearanceTokens,
): Record<string, string> {
  const variables: Record<string, string> = {};
  for (const [name, variable] of Object.entries(APPEARANCE_CSS_VARS) as [
    AppearanceTokenName,
    string,
  ][]) {
    variables[variable] = tokens[name];
  }
  return variables;
}

/** CSS custom properties for one mode, ready for `style.setProperty`. */
export function appearanceCssVariables(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): Record<string, string> {
  return tokensToCssVariables(appearanceTokens(mode, scheme));
}

/** Browser chrome colour for `<meta name="theme-color">`. */
export function appearanceThemeColor(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): string {
  return appearanceTokens(mode, scheme).paperSunk;
}

/** Browser chrome colour for the effective look (palette aware). */
export function effectiveAppearanceThemeColor(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
  paletteSelection: PaletteSelection = null,
  customPalette: CustomPaletteChoice | null = null,
): string {
  return effectiveAppearanceTokens(mode, scheme, paletteSelection, customPalette)
    .paperSunk;
}

/** Rounded preview swatch pair for the picker (no logos, just colour). */
export interface AppearanceSwatch {
  background: string;
  foreground: string;
}

export function appearancePreviewFromTokens(tokens: AppearanceTokens): {
  incoming: AppearanceSwatch;
  outgoing: AppearanceSwatch;
} {
  return {
    incoming: {
      background: tokens.bubbleIn,
      foreground: tokens.bubbleInInk,
    },
    outgoing: {
      background: tokens.bubbleOut,
      foreground: tokens.bubbleOutInk,
    },
  };
}

export function appearancePreview(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): { incoming: AppearanceSwatch; outgoing: AppearanceSwatch } {
  return appearancePreviewFromTokens(appearanceTokens(mode, scheme));
}

/** Preview for the effective look (a ppipac palette included). */
export function effectiveAppearancePreview(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
  paletteSelection: PaletteSelection = null,
  customPalette: CustomPaletteChoice | null = null,
): { incoming: AppearanceSwatch; outgoing: AppearanceSwatch } {
  return appearancePreviewFromTokens(
    effectiveAppearanceTokens(mode, scheme, paletteSelection, customPalette),
  );
}

/**
 * The inline script that runs before the first paint. Kept as a string so the
 * browser and the tests can read exactly the same code path.
 */
export function appearanceBootScript(): string {
  const modeKey = JSON.stringify(APPEARANCE_STORAGE_KEY);
  const legacyModeKey = JSON.stringify(LEGACY_APPEARANCE_STORAGE_KEY);
  const schemeKey = JSON.stringify(APPEARANCE_SCHEME_STORAGE_KEY);
  const legacySchemeKey = JSON.stringify(LEGACY_APPEARANCE_SCHEME_STORAGE_KEY);
  const extrasKey = JSON.stringify(APPEARANCE_EXTRAS_STORAGE_KEY);
  const yord = JSON.stringify("yord");
  const defaultMode = JSON.stringify(DEFAULT_APPEARANCE);
  const defaultShape = JSON.stringify(DEFAULT_AVATAR_SHAPE);
  const defaultEmoji = JSON.stringify(DEFAULT_APPEARANCE_EXTRAS.emojiOnlyBackground);
  const maxWallpaper = JSON.stringify(MAX_WALLPAPER_DATA_URL_LENGTH);
  const themeColors: Record<string, string> = {};
  for (const mode of APPEARANCE_MODES) {
    for (const scheme of APPEARANCE_SCHEMES) {
      themeColors[`${mode}:${scheme}`] = appearanceTokens(mode, scheme).paperSunk;
    }
  }
  return `(function(){try{var d=document.documentElement;var ls=null;try{ls=window.localStorage}catch(e){}function g(k){try{return ls?ls.getItem(k):null}catch(e){return null}}function p(k,v){try{if(ls)ls.setItem(k,v)}catch(e){}}var modes=${JSON.stringify(
    APPEARANCE_MODES,
  )};function nm(v){if(typeof v!=="string")return null;var n=v.trim().toLowerCase();if(n==="wa")n="whatsapp";else if(n==="ig"||n==="instagram-dm")n="instagram";return modes.indexOf(n)>=0?n:null}function np(v){if(typeof v!=="string")return null;var n=v.trim().toLowerCase();if(n==="night")n="dark";else if(n==="day")n="light";else if(n==="auto")n="system";return n==="system"||n==="light"||n==="dark"?n:null}var m=g(${modeKey});if(m===null||m===undefined){var old=g(${legacyModeKey});if(old!==null&&old!==undefined){var n=nm(""+old);if(n===null||n==="ppipac")n=${defaultMode};m=n;p(${modeKey},m)}}if(m===null||m===undefined)m=${defaultMode};var m2=nm(m);if(m2===null)m2=${defaultMode};m=m2;var sp=g(${schemeKey});if(sp===null||sp===undefined){var olds=g(${legacySchemeKey});if(olds!==null&&olds!==undefined){var ps=np(""+olds);if(ps===null)ps="system";sp=ps;p(${schemeKey},sp)}}if(sp===null||sp===undefined)sp="system";var sp2=np(sp);if(sp2===null)sp2="system";sp=sp2;var sys="dark";try{if(window.matchMedia&&window.matchMedia("(prefers-color-scheme: light)").matches)sys="light"}catch(e){}var s=sp==="light"||sp==="dark"?sp:sys;d.setAttribute("data-appearance",m);d.setAttribute("data-appearance-scheme",s);var ex=null;try{ex=JSON.parse(g(${extrasKey})||"null")}catch(e){}var shapes=${JSON.stringify(
    AVATAR_SHAPES,
  )};var shape=${defaultShape};if(ex&&typeof ex.avatarShape==="string"){var sh=ex.avatarShape.trim();if(shapes.indexOf(sh)>=0)shape=sh}var emoji=ex&&typeof ex.emojiOnlyBackground==="boolean"?ex.emojiOnlyBackground:${defaultEmoji};var wp=false;if(ex&&typeof ex.wallpaper==="string"){var w=ex.wallpaper.trim();if(ex.wallpaper.length>0&&ex.wallpaper.length<=${maxWallpaper}&&/^data:image\\/[a-z0-9.+-]+;base64,/i.test(w))wp=true}d.setAttribute("data-avatar-shape",shape);d.setAttribute("data-emoji-background",emoji?"on":"off");d.setAttribute("data-wallpaper",wp&&m!==${yord}?"on":"off");try{var tc=${JSON.stringify(themeColors)};var meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=tc[m+":"+s]||tc["yord:"+s]||""}catch(e){}}catch(e){}})();`;
}
