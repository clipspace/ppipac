//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * Appearance modes for the web client.
 *
 * The ids and the honest notes mirror `apps/mobile/lib/appearance.ts`; the
 * palette values here are taken from the **desktop** clients, not the phones:
 * WhatsApp Desktop, Beeper Desktop and Instagram's desktop DMs. All three are
 * closed source and none publishes a design-token file, so the numbers below
 * are their publicly shipped brand and interface colours as they appear in the
 * desktop web builds, not extracted tokens; each one is cross-checked for
 * contrast in `lib/appearance.test.ts`. Each mode carries a note that says what
 * it is: a colour study, with no logo, icon or wordmark from the other app.
 *
 * This module is pure: no DOM, no storage. The provider writes the values into
 * CSS custom properties on `<html>` before the first paint (see
 * `components/appearance-provider.tsx` and the boot script in `app/layout.tsx`).
 */

export const APPEARANCE_MODES = [
  "ppipac",
  "whatsapp",
  "beeper",
  "instagram",
] as const;

export type AppearanceMode = (typeof APPEARANCE_MODES)[number];

export const APPEARANCE_SCHEMES = ["dark", "light"] as const;

export type AppearanceScheme = (typeof APPEARANCE_SCHEMES)[number];

export const DEFAULT_APPEARANCE: AppearanceMode = "ppipac";
export const DEFAULT_SCHEME: AppearanceScheme = "dark";

/** localStorage keys; read by the pre-paint script in `app/layout.tsx`. */
export const APPEARANCE_STORAGE_KEY = "ppipac.appearance.v1";
export const APPEARANCE_SCHEME_STORAGE_KEY = "ppipac.appearance.scheme.v1";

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

export function isAppearanceMode(value: unknown): value is AppearanceMode {
  return typeof value === "string" && MODE_SET.has(value);
}

export function isAppearanceScheme(value: unknown): value is AppearanceScheme {
  return typeof value === "string" && SCHEME_SET.has(value);
}

/**
 * Accepts anything from localStorage or a URL, including values written by an
 * older build, and falls back to the house look. Never throws.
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

export function resolveAppearanceScheme(value: unknown): AppearanceScheme {
  if (isAppearanceScheme(value)) return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (isAppearanceScheme(normalized)) return normalized;
    if (normalized === "night") return "dark";
    if (normalized === "day") return "light";
  }
  return DEFAULT_SCHEME;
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

/** CSS custom properties for one mode, ready for `style.setProperty`. */
export function appearanceCssVariables(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): Record<string, string> {
  const tokens = appearanceTokens(mode, scheme);
  const variables: Record<string, string> = {};
  for (const [name, variable] of Object.entries(APPEARANCE_CSS_VARS) as [
    AppearanceTokenName,
    string,
  ][]) {
    variables[variable] = tokens[name];
  }
  return variables;
}

/** Browser chrome colour for `<meta name="theme-color">`. */
export function appearanceThemeColor(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): string {
  return appearanceTokens(mode, scheme).paperSunk;
}

/** Rounded preview swatch pair for the picker (no logos, just colour). */
export interface AppearanceSwatch {
  background: string;
  foreground: string;
}

export function appearancePreview(
  mode: AppearanceMode,
  scheme: AppearanceScheme,
): { incoming: AppearanceSwatch; outgoing: AppearanceSwatch } {
  const tokens = appearanceTokens(mode, scheme);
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

/**
 * The inline script that runs before the first paint. Kept as a string so the
 * browser and the tests can read exactly the same code path.
 */
export function appearanceBootScript(): string {
  return `(function(){try{var d=document.documentElement;var m=localStorage.getItem(${JSON.stringify(
    APPEARANCE_STORAGE_KEY,
  )});var s=localStorage.getItem(${JSON.stringify(
    APPEARANCE_SCHEME_STORAGE_KEY,
  )});var modes=${JSON.stringify(APPEARANCE_MODES)};var schemes=${JSON.stringify(
    APPEARANCE_SCHEMES,
  )};if(modes.indexOf(m)<0){m=${JSON.stringify(
    DEFAULT_APPEARANCE,
  )}}if(schemes.indexOf(s)<0){s=${JSON.stringify(
    DEFAULT_SCHEME,
  )}}d.setAttribute("data-appearance",m);d.setAttribute("data-appearance-scheme",s);}catch(e){}})();`;
}
