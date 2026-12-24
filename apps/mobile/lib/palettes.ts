//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Color palettes.
 *
 * React Native bakes `StyleSheet.create` values at module load, so a palette
 * cannot be swapped under a running JS bundle without stale styles. The chosen
 * id is stored synchronously and the app reloads once; that keeps every screen
 * consistent instead of half-recoloured.
 *
 * A palette carries two kinds of token:
 *
 * - the original semantic set (`ground`, `surface`, `accent`, …), unchanged;
 * - the surface/ink set the light schemes need (`wall`, `list`, `scheme`,
 *   `bubbleInText`, `bubbleOutText`, `tintSoft`, …). Those exist because the
 *   first five palettes were dark-only and white-alpha rules disappear on a
 *   light wall.
 *
 * Values are approximations of real clients, checked for contrast; the
 * appearance modes in `appearance.ts` pin the palette they need.
 *
 * There are two tiers of palette, and the split is the point:
 *
 * - `USER_PALETTES` — the five the palette row offers in ppipac mode (plus
 *   "custom", built in `palette-custom.ts`). These follow the user.
 * - mode-only blocks — WhatsApp, Beeper and Instagram pin these by id so their
 *   look owns its ground, bubbles and chrome. They are hidden from the row:
 *   an app-named palette was exactly how ppipac could be made to look like
 *   Instagram without switching mode.
 */

import { File, Paths } from "expo-file-system";

import {
  CUSTOM_LINE_PREFIX,
  CUSTOM_PALETTE_ID,
  defaultCustomChoice,
  deriveCustomPalette,
  encodeCustomPalette,
  parseCustomPalette,
  type CustomPaletteChoice,
  type UserPaletteId,
} from "./palette-custom";
import { YORD_DARK, YORD_LIGHT, yordPaletteColors } from "./yord";

export type { UserPaletteId };

/** Palettes the appearance modes pin (see `appearance.ts`). */
export type ModePaletteId =
  | "whatsapp-day"
  | "whatsapp-night"
  | "beeper"
  | "instagram-day"
  | "instagram-night"
  | "yord"
  | "yord-light";

export type PaletteId = UserPaletteId | ModePaletteId | typeof CUSTOM_PALETTE_ID;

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
  /** Bubble ink: body text is not always `text` (e.g. dark ink on #3797F0). */
  bubbleInText: string;
  bubbleOutText: string;
  /** Chat wall and inbox list are different surfaces; `ground` cannot be both. */
  wall: string;
  list: string;
  /** Skeleton bars; `rule` is a hairline, not a fill. */
  skeleton: string;
  /** Readable link ink inside a bubble. */
  link: string;
  /** Timestamp and meta ink inside a bubble. */
  meta: string;
  /**
   * Outgoing-bubble variants. Only palettes whose outgoing bubble is a
   * saturated fill (Instagram's #3797F0) need them; the rest reuse `link`.
   */
  linkOut?: string;
  metaOut?: string;
  /** 6 % pressed/placeholder fill; white on dark, black on light. */
  tintSoft: string;
  /** 92 % disc behind controls drawn on top of media. */
  tintSolid: string;
  /** Progress-bar sheen. */
  sheen: string;
  /** Accent wash, stronger step (the "mine" reaction chip). */
  highlightStrong: string;
  /*
   * yotim YORD tokens ppipac's original roles do not cover: the dock shell
   * material, accent hover/tint steps and the raw warning/error/shape steps.
   * Optional so every existing palette keeps its exact object shape.
   */
  accentHover?: string;
  accentTint6?: string;
  accentTint10?: string;
  accentTint15?: string;
  accentTint90?: string;
  shell?: string;
  shell2?: string;
  shell3?: string;
  shellLine?: string;
  shellText?: string;
  shellStrong?: string;
  onSolid?: string;
  backdrop?: string;
  fill?: string;
  lineSoft?: string;
  stroke?: string;
  ink2?: string;
  faint?: string;
  shimmer?: string;
  warn?: string;
  warnText?: string;
  warnBg?: string;
  warnBorder?: string;
  bad?: string;
  badBg?: string;
  badBorder?: string;
  okSolid?: string;
  badSolid?: string;
  pressOverlay?: string;
}

export interface Palette {
  id: PaletteId;
  name: string;
  note: string;
  scheme: PaletteScheme;
  /**
   * Painted by an appearance mode, not shoppable in ppipac mode. The mode
   * pins it by id; the palette row hides it so the same look cannot be
   * selected twice and read as "Instagram in ppipac mode".
   */
  modeOnly?: boolean;
  colors: PaletteColors;
}

/**
 * Stable sender colours, as in WhatsApp: the key is the remote id, so renaming
 * a contact does not change the colour. The dark set doubles as avatar fills;
 * the light set is a second, darker array because a pastel used as *text* on a
 * light wall is 1.6–2.0:1. Measured 4.3–6.2:1 on #EFEAE2.
 */
export const SENDER_NAME_COLORS: Record<PaletteScheme, readonly string[]> = {
  dark: [
    "#E4B363",
    "#8FBF9F",
    "#88AEDB",
    "#C29AD6",
    "#DF9A9A",
    "#76C7BE",
    "#CBB07A",
    "#A3A0DE",
  ],
  light: [
    "#0B6E51",
    "#9C3D8F",
    "#0E5E9B",
    "#7A4E2D",
    "#A03D3D",
    "#2F6B4F",
    "#5C4B8A",
    "#8A5A16",
  ],
};

/**
 * The same FNV-1a hash `colorForKey` uses in `format.ts`, but scheme-aware.
 * Kept here so a light wall gets dark sender ink without touching that file.
 */
export function senderNameColor(key: string, scheme: PaletteScheme): string {
  const palette = SENDER_NAME_COLORS[scheme];
  let hash = 2_166_136_261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return palette[(hash >>> 0) % palette.length] ?? (palette[0] as string);
}

export const PALETTES: Palette[] = [
  {
    id: "graphite",
    name: "Graphite",
    note: "Warm black and brass",
    scheme: "dark",
    colors: {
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
      bubbleInText: "#F2EDE4",
      bubbleOutText: "#F2EDE4",
      wall: "#141312",
      list: "#141312",
      skeleton: "#FFFFFF12",
      link: "#D9A441",
      /* The bubble has always drawn `muted`; the token now says so. */
      meta: "#A29C92",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#D9A44166",
    },
  },
  {
    id: "moss",
    name: "Moss",
    note: "Deep green and sage",
    scheme: "dark",
    colors: {
      ground: "#101512",
      sunk: "#0A0F0C",
      surface: "#161D18",
      raised: "#233028",
      bubbleIn: "#1B241E",
      bubbleOut: "#2E4234",
      text: "#ECF2E9",
      muted: "#9AA99E",
      mutedStrong: "#B8C5BB",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#46564B",
      accent: "#93C7A1",
      accentInk: "#0F1712",
      accentDim: "#4F7D5C",
      danger: "#E58E84",
      success: "#A7D6B4",
      scrim: "rgba(8,12,9,0.74)",
      highlight: "#93C7A114",
      bubbleInText: "#ECF2E9",
      bubbleOutText: "#ECF2E9",
      wall: "#101512",
      list: "#101512",
      skeleton: "#FFFFFF12",
      link: "#93C7A1",
      meta: "#9AA99E",
      /* One 5 % step lighter: the outgoing timestamp needs 4.5:1 on #2E4234
       * (4.62 here); the incoming one is fine at `muted`. */
      metaOut: "#9FADA3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#93C7A166",
    },
  },
  {
    id: "cobalt",
    name: "Cobalt",
    note: "Cool slate and blue",
    scheme: "dark",
    colors: {
      ground: "#0F1218",
      sunk: "#090C11",
      surface: "#161A22",
      raised: "#222836",
      bubbleIn: "#1A1F29",
      bubbleOut: "#293246",
      text: "#E9EDF5",
      muted: "#98A2B3",
      mutedStrong: "#B8C1CE",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#414B5E",
      accent: "#7FA9E8",
      accentInk: "#0B1018",
      accentDim: "#3C5E8F",
      danger: "#E8897D",
      success: "#8FC0A8",
      scrim: "rgba(8,10,14,0.74)",
      highlight: "#7FA9E814",
      bubbleInText: "#E9EDF5",
      bubbleOutText: "#E9EDF5",
      wall: "#0F1218",
      list: "#0F1218",
      skeleton: "#FFFFFF12",
      link: "#7FA9E8",
      meta: "#98A2B3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#7FA9E866",
    },
  },
  {
    id: "violet",
    name: "Violet",
    note: "Plum and lilac",
    scheme: "dark",
    colors: {
      ground: "#141019",
      sunk: "#0C0911",
      surface: "#1B1622",
      raised: "#282132",
      bubbleIn: "#1F1928",
      bubbleOut: "#332843",
      text: "#EFEAF5",
      muted: "#A69BB3",
      mutedStrong: "#C3B9CE",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#4E425C",
      accent: "#B79BE8",
      accentInk: "#120D18",
      accentDim: "#6A4F93",
      danger: "#E58E9A",
      success: "#9DC7AE",
      scrim: "rgba(10,8,13,0.74)",
      highlight: "#B79BE814",
      bubbleInText: "#EFEAF5",
      bubbleOutText: "#EFEAF5",
      wall: "#141019",
      list: "#141019",
      skeleton: "#FFFFFF12",
      link: "#B79BE8",
      meta: "#A69BB3",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#B79BE866",
    },
  },
  {
    id: "clay",
    name: "Clay",
    note: "Terracotta and ember",
    scheme: "dark",
    colors: {
      ground: "#17110F",
      sunk: "#0F0B09",
      surface: "#201815",
      raised: "#2E231E",
      bubbleIn: "#241A16",
      bubbleOut: "#3D2A22",
      text: "#F2EAE4",
      muted: "#AC9B92",
      mutedStrong: "#C8B7AD",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#56453C",
      accent: "#E08C6A",
      accentInk: "#170D09",
      accentDim: "#8A4E36",
      danger: "#E8897D",
      success: "#A6C4A6",
      scrim: "rgba(14,10,8,0.74)",
      highlight: "#E08C6A14",
      bubbleInText: "#F2EAE4",
      bubbleOutText: "#F2EAE4",
      wall: "#17110F",
      list: "#17110F",
      skeleton: "#FFFFFF12",
      link: "#E08C6A",
      meta: "#AC9B92",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#E08C6A66",
    },
  },
  /**
   * WhatsApp-like light ground. Wall #EFEAE2, white incoming, #D9FDD3 outgoing
   * and the #25D366 / #128C7E greens are the values WhatsApp Web ships. The
   * link is #00745C rather than the shipped #008069 so one token stays readable
   * on both the white and the green bubble (5.75:1 / 5.19:1).
   *
   * Mode-only: WhatsApp mode pins this. The name describes the colour, not the
   * other app, because it is not a choice in the ppipac palette row.
   */
  {
    id: "whatsapp-day",
    name: "Linen",
    note: "Warm paper, white bubbles, green accent",
    scheme: "light",
    modeOnly: true,
    colors: {
      ground: "#EFEAE2",
      sunk: "#E3DCD2",
      surface: "#FFFFFF",
      raised: "#F6F3EE",
      bubbleIn: "#FFFFFF",
      bubbleOut: "#D9FDD3",
      text: "#111B21",
      /* WhatsApp's #667781 is 3.88:1 on the wall; a snippet is body text. */
      muted: "#5A6A73",
      mutedStrong: "#3B4A54",
      rule: "#0000001F",
      ruleStrong: "#00000033",
      edge: "#C8C0B4",
      accent: "#25D366",
      accentInk: "#0B141A",
      accentDim: "#128C7E",
      danger: "#C0392B",
      success: "#128C7E",
      scrim: "rgba(11,20,26,0.45)",
      highlight: "#25D36614",
      bubbleInText: "#111B21",
      bubbleOutText: "#111B21",
      wall: "#EFEAE2",
      list: "#FFFFFF",
      skeleton: "#00000012",
      link: "#00745C",
      /* Light bubbles draw `muted` today; the measured grey is UNVERIFIED. */
      meta: "#5A6A73",
      linkOut: "#006E56",
      tintSoft: "#0000000F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#25D36666",
    },
  },
  {
    id: "whatsapp-night",
    name: "Pine",
    note: "Near-black pine ground, green accent",
    scheme: "dark",
    modeOnly: true,
    colors: {
      /* Incoming, outgoing and the accent are measured in 2.26.48.78:
       * #20272B / #144D37 / #21C063. The 2026 build samples its wall at
       * #0A1014; Jáchym's brief pins the classic #0B141A next to the measured
       * #111B21 list, and six steps of red cannot be seen, so the brief wins.
       * The 2021 set's #202C33 / #005C4B / #00A884 still does not occur. */
      ground: "#0B141A",
      sunk: "#060D12",
      surface: "#20272B",
      raised: "#20272B",
      bubbleIn: "#20272B",
      bubbleOut: "#144D37",
      text: "#E9EDEF",
      muted: "#8696A0",
      mutedStrong: "#AEBAC1",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#2F3B43",
      accent: "#21C063",
      /* Dark ink on the bright green: white would be 2.1:1. */
      accentInk: "#0B141A",
      accentDim: "#1DAA61",
      danger: "#F15C6D",
      success: "#06CF9C",
      scrim: "rgba(4,9,12,0.72)",
      highlight: "#21C0631F",
      bubbleInText: "#E9EDEF",
      bubbleOutText: "#E9EDEF",
      wall: "#0B141A",
      list: "#111B21",
      skeleton: "#FFFFFF12",
      /* The shipped read tick; 7.0:1 on the incoming fill, 4.7:1 on the
       * outgoing one. */
      link: "#53BDEB",
      meta: "#C6D2D6",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#21C06366",
    },
  },
  {
    id: "beeper",
    name: "Steel",
    note: "Near-black ground, neutral grey bubbles, blue accent",
    scheme: "dark",
    modeOnly: true,
    colors: {
      ground: "#1F1F1F",
      sunk: "#171717",
      surface: "#262626",
      raised: "#2E2E2E",
      bubbleIn: "#2E2E2E",
      bubbleOut: "#1B6FC0",
      text: "#E7E7E7",
      muted: "#9A9A9A",
      mutedStrong: "#BDBDBD",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#3D3D3D",
      accent: "#1E88E5",
      accentInk: "#08131F",
      accentDim: "#155F9E",
      danger: "#F0685E",
      success: "#4CC38A",
      scrim: "rgba(12,12,12,0.72)",
      highlight: "#1E88E514",
      bubbleInText: "#E7E7E7",
      bubbleOutText: "#FFFFFF",
      wall: "#1F1F1F",
      list: "#1F1F1F",
      skeleton: "#FFFFFF12",
      link: "#7FB6F2",
      meta: "#9A9A9A",
      linkOut: "#E8F1FF",
      metaOut: "#F0F6FF",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#1E88E566",
    },
  },
  {
    id: "instagram-day",
    name: "Paper",
    note: "White ground, grey bubbles, blue replies",
    scheme: "light",
    modeOnly: true,
    colors: {
      ground: "#FFFFFF",
      sunk: "#FAFAFA",
      surface: "#FFFFFF",
      raised: "#F5F5F5",
      bubbleIn: "#EFEFEF",
      bubbleOut: "#3797F0",
      text: "#262626",
      muted: "#6B6B6B",
      mutedStrong: "#6B6B6B",
      rule: "#0000001F",
      ruleStrong: "#00000033",
      edge: "#DBDBDB",
      accent: "#D81B60",
      accentInk: "#FFFFFF",
      accentDim: "#C13584",
      danger: "#ED4956",
      success: "#3FA37A",
      scrim: "rgba(0,0,0,0.45)",
      highlight: "#D81B6014",
      bubbleInText: "#262626",
      /* The real DM bubble is #3797F0; white on it is 3.07:1. */
      bubbleOutText: "#0B2540",
      wall: "#FFFFFF",
      list: "#FFFFFF",
      skeleton: "#00000012",
      link: "#0064B0",
      meta: "#6B6B6B",
      linkOut: "#062A4D",
      metaOut: "#0E2B4A",
      tintSoft: "#0000000F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#D81B6066",
    },
  },
  {
    id: "instagram-night",
    name: "Ink",
    note: "Black ground, grey bubbles, blue replies",
    scheme: "dark",
    modeOnly: true,
    colors: {
      ground: "#000000",
      sunk: "#000000",
      surface: "#121212",
      raised: "#1A1A1A",
      bubbleIn: "#262626",
      bubbleOut: "#3797F0",
      text: "#F5F5F5",
      muted: "#A8A8A8",
      mutedStrong: "#C7C7C7",
      rule: "#FFFFFF14",
      ruleStrong: "#FFFFFF29",
      edge: "#363636",
      accent: "#D81B60",
      accentInk: "#FFFFFF",
      accentDim: "#C13584",
      danger: "#ED4956",
      success: "#3FA37A",
      scrim: "rgba(0,0,0,0.72)",
      highlight: "#D81B601F",
      bubbleInText: "#F5F5F5",
      bubbleOutText: "#0B2540",
      wall: "#000000",
      list: "#000000",
      skeleton: "#FFFFFF12",
      link: "#7BB8F5",
      meta: "#A8A8A8",
      linkOut: "#062A4D",
      metaOut: "#0E2B4A",
      tintSoft: "#FFFFFF0F",
      tintSolid: "#FFFFFFEB",
      sheen: "#FFFFFF8C",
      highlightStrong: "#D81B6066",
    },
  },
  /**
   * YORD look (Settings → Appearance), ported from yotim's `yordDark` /
   * `yordLight`. Mode-only: YORD pins both schemes so its black canvas and hot
   * pink stay exact and the user's ppipac palette is untouched.
   */
  {
    id: "yord",
    name: "YORD",
    note: "Black canvas, dark cards, hot pink accent — the YORD studio theme",
    scheme: "dark",
    modeOnly: true,
    colors: yordPaletteColors(YORD_DARK),
  },
  {
    id: "yord-light",
    name: "YORD Light",
    note: "Derived light YORD palette, same pink accent and black dock",
    scheme: "light",
    modeOnly: true,
    colors: yordPaletteColors(YORD_LIGHT),
  },
];

/**
 * The palettes a user may pick in ppipac mode. The mode-only blocks stay in
 * `PALETTES` because the imitation modes pin them by id, but they are not a
 * choice: showing "Ink" in the row would recreate the overlap this split
 * removes. Custom is drawn separately (it is a tile, not a fixed palette).
 */
export const USER_PALETTES: Palette[] = PALETTES.filter(
  (palette) => !palette.modeOnly,
);

const DEFAULT_PALETTE: PaletteId = "graphite";
const PALETTE_FILE = "ppipac-palette.txt";

/** `null` on platforms without a document directory (web smoke build). */
function paletteFile(): File | null {
  try {
    return new File(Paths.document, PALETTE_FILE);
  } catch {
    return null;
  }
}

function storedLines(file: File): string[] {
  try {
    return file
      .textSync()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The stored file is line 1 = the selected id, plus an optional `custom|…`
 * line. Keeping the custom line next to the selection is what lets a user try
 * Moss and come back to their own palette without retyping four colours.
 */
function storedCustomLine(file: File): string | null {
  return (
    storedLines(file).find((line) => line.startsWith(CUSTOM_LINE_PREFIX)) ??
    null
  );
}

export function isPaletteId(value: string): value is PaletteId {
  return value === CUSTOM_PALETTE_ID || PALETTES.some((palette) => palette.id === value);
}

/**
 * Read at module load; a missing or unreadable file falls back to graphite.
 *
 * Migration: the five mode-only ids used to be selectable as ppipac palettes
 * (`whatsapp-night` and friends). A device that stored one now reads graphite,
 * the original warm-black and brass, because those ids are the *modes'* paint
 * blocks and keeping them would leave ppipac looking like Instagram. The file
 * is left alone until the next palette write; no id is deleted.
 */
export function readPaletteId(): PaletteId {
  try {
    const file = paletteFile();
    if (!file || !file.exists) return DEFAULT_PALETTE;
    const [stored = ""] = storedLines(file);
    if (stored === CUSTOM_PALETTE_ID || stored.startsWith(CUSTOM_LINE_PREFIX)) {
      return readCustomPalette() ? CUSTOM_PALETTE_ID : DEFAULT_PALETTE;
    }
    if (!isPaletteId(stored)) return DEFAULT_PALETTE;
    const palette = paletteById(stored);
    return palette.modeOnly ? DEFAULT_PALETTE : palette.id;
  } catch {
    return DEFAULT_PALETTE;
  }
}

/** The four colours behind a stored `custom` choice, or `null`. */
export function readCustomPalette(): CustomPaletteChoice | null {
  try {
    const file = paletteFile();
    if (!file || !file.exists) return null;
    const line = storedCustomLine(file);
    return line ? parseCustomPalette(line) : null;
  } catch {
    return null;
  }
}

/**
 * Write the selected stock id. `custom` is refused here: only
 * `writeCustomPalette` may write that line, because a bare `custom` has no
 * colours to paint.
 */
export function writePaletteId(id: PaletteId): void {
  if (id === CUSTOM_PALETTE_ID) return;
  try {
    const file = paletteFile();
    if (!file) return;
    const custom = storedCustomLine(file);
    file.writeSync(custom ? `${id}\n${custom}` : id);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

/**
 * Back to the default look and forget the stored custom colours. The plain id
 * writer keeps them on purpose so a user can return; a reset means gone.
 */
export function resetPalette(): void {
  try {
    const file = paletteFile();
    if (!file) return;
    file.writeSync(DEFAULT_PALETTE);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

/** Persist a custom choice and select it, keeping the four colours inline. */
export function writeCustomPalette(choice: CustomPaletteChoice): void {
  try {
    const file = paletteFile();
    if (!file) return;
    file.writeSync(
      `${CUSTOM_PALETTE_ID}\n${encodeCustomPalette(choice)}`,
    );
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

/**
 * A palette by id. Mode-only ids resolve to their measured block (the modes
 * pin them); `custom` reads the four stored colours and derives the rest.
 */
export function paletteById(id: PaletteId): Palette {
  if (id === CUSTOM_PALETTE_ID) {
    return deriveCustomPalette(
      readCustomPalette() ?? defaultCustomChoice(PALETTES[0] as Palette),
    );
  }
  return PALETTES.find((palette) => palette.id === id) ?? (PALETTES[0] as Palette);
}

/**
 * Restart the JS bundle so baked styles pick up a stored choice.
 * `expo-updates` works in a release build; the dev client reloads instead.
 */
export function reloadBundle(): void {
  void import("expo-updates")
    .then((Updates) => Updates.reloadAsync())
    .catch(() => {
      void import("react-native")
        .then(({ DevSettings }) => {
          if (typeof DevSettings.reload === "function") DevSettings.reload();
        })
        .catch(() => {});
    });
}

/**
 * Persist the choice and restart the JS bundle. Styles are created once per
 * module, so a reload is the only way to repaint every screen consistently.
 */
export function applyPalette(id: PaletteId): void {
  writePaletteId(id);
  reloadBundle();
}

/** Save four colours through the same writer and repaint the whole app once. */
export function applyCustomPalette(choice: CustomPaletteChoice): void {
  writeCustomPalette(choice);
  reloadBundle();
}
