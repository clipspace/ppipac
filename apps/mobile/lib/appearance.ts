//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * Appearance modes.
 *
 * A mode is an honest approximation of another chat app's look: its wall, its
 * bubble fills and ink, its corner geometry and a few chrome details (inbox
 * row, unread badge, composer pill). It is not a clone — no logo, wordmark,
 * icon or font is copied, only measured colours and radii were re-derived, and
 * the name appears as a plain text choice.
 *
 * Source of truth: an imitation mode pins its palette (`paletteId`), and
 * `applyAppearanceMode` writes that palette next to the mode id. `theme.ts`
 * reads both once at module load, before `colors` is built, so a reload
 * repaints everything. `ppipac` keeps the palette the user picked.
 *
 * Persistence mirrors `palettes.ts` exactly, but in its own file: a mode write
 * must never clobber `ppipac-palette.txt`.
 */

import { File, Paths } from "expo-file-system";

import {
  paletteById,
  readPaletteId,
  reloadBundle,
  writePaletteId,
  type Palette,
  type PaletteId,
  type PaletteScheme,
} from "./palettes";

export type AppearanceMode = "ppipac" | "beeper" | "whatsapp" | "instagram";

export interface BubbleTokens {
  bubbleRadius: number;
  /** Radius of the one tail corner; 0 where the real app has no tail. */
  tailRadius: number;
  padX: number;
  padY: number;
  incomingColor: string;
  outgoingColor: string;
  incomingText: string;
  outgoingText: string;
  /** Readable link ink; never `colors.accent` (green ink fails on green). */
  incomingLink: string;
  outgoingLink: string;
  /** Timestamp ink; the shipped grey fails on both WhatsApp bubbles. */
  incomingMeta: string;
  outgoingMeta: string;
  senderNameColor: string;
  /** Reaction-chip surface and its ink. Never `colors.ground`. */
  chipColor: string;
  chipText: string;
  wallColor: string;
  /** Imitation modes float the time in the last line; ppipac stacks it. */
  timestamp: "inline" | "stacked";
}

export interface ChromeTokens {
  scheme: PaletteScheme;
  /** Inbox list surface and its pressed tint. */
  listColor: string;
  listPressed: string;
  unreadBadge: string;
  unreadBadgeText: string;
  composerColor: string;
  composerRadius: number;
  sendColor: string;
  sendInk: string;
}

export interface AppearanceModeDefinition {
  id: AppearanceMode;
  name: string;
  note: string;
  scheme: PaletteScheme;
  /** Palette painted when the mode is chosen. */
  paletteId: PaletteId;
  /**
   * `ppipac` derives all ink from the active palette; the imitation modes pin
   * their measured values because the palette cannot express per-bubble ink.
   */
  inkFromPalette: boolean;
  bubble: BubbleTokens;
  chrome: ChromeTokens;
}

/**
 * Geometry and radii: WhatsApp 7.5 / 9 / 6 was read from the shipped WhatsApp
 * Web stylesheet and the desktop client; Instagram DM 18 / 14 / 8 and Beeper
 * 18 / 14 / 9 are approximations — Instagram is closed source and Beeper's
 * client is not published (`github.com/beeper/desktop` and `beeper/web` 404),
 * so only the wall, bubble grey and accent blue named in the brief are used,
 * not any asset. ppipac keeps the one 4 pt tail corner the theme always had.
 */
export const APPEARANCES: AppearanceModeDefinition[] = [
  {
    id: "ppipac",
    name: "ppipac",
    note: "Your palette: warm ground, one signal colour, stacked timestamps",
    scheme: "dark",
    paletteId: "graphite",
    inkFromPalette: true,
    bubble: {
      bubbleRadius: 16,
      tailRadius: 4,
      padX: 12,
      padY: 7,
      incomingColor: "#1F1D1A",
      outgoingColor: "#37302A",
      incomingText: "#F2EDE4",
      outgoingText: "#F2EDE4",
      incomingLink: "#D9A441",
      outgoingLink: "#D9A441",
      incomingMeta: "#BDB6AA",
      outgoingMeta: "#BDB6AA",
      senderNameColor: "#D9A441",
      chipColor: "#26231F",
      chipText: "#BDB6AA",
      wallColor: "#141312",
      timestamp: "stacked",
    },
    chrome: {
      scheme: "dark",
      listColor: "#141312",
      listPressed: "#26231F",
      unreadBadge: "#D9A441",
      unreadBadgeText: "#171512",
      composerColor: "#1F1D1A",
      composerRadius: 22,
      sendColor: "#D9A441",
      sendInk: "#171512",
    },
  },
  {
    id: "beeper",
    name: "Beeper",
    note: "Near-black ground, grey bubbles, blue replies — the Beeper look",
    scheme: "dark",
    paletteId: "beeper",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 18,
      tailRadius: 0,
      padX: 14,
      padY: 9,
      incomingColor: "#2E2E2E",
      outgoingColor: "#1B6FC0",
      incomingText: "#E7E7E7",
      outgoingText: "#FFFFFF",
      incomingLink: "#7FB6F2",
      outgoingLink: "#E8F1FF",
      incomingMeta: "#A9A9A9",
      outgoingMeta: "#F0F6FF",
      senderNameColor: "#7FB6F2",
      chipColor: "#2E2E2E",
      chipText: "#B8B8B8",
      wallColor: "#1F1F1F",
      timestamp: "inline",
    },
    chrome: {
      scheme: "dark",
      listColor: "#1F1F1F",
      listPressed: "#2A2A2A",
      unreadBadge: "#1E88E5",
      unreadBadgeText: "#08131F",
      composerColor: "#2E2E2E",
      composerRadius: 22,
      sendColor: "#1E88E5",
      sendInk: "#08131F",
    },
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    note: "Dark wall, green replies, tight 7.5 pt bubbles — the WhatsApp look",
    scheme: "dark",
    paletteId: "whatsapp-night",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 7.5,
      tailRadius: 0,
      padX: 9,
      padY: 6,
      incomingColor: "#202C33",
      outgoingColor: "#005C4B",
      incomingText: "#E9EDEF",
      outgoingText: "#E9EDEF",
      /* The shipped #53BDEB / #8FD3F4; the shipped timestamp grey is 3.9:1. */
      incomingLink: "#53BDEB",
      outgoingLink: "#8FD3F4",
      incomingMeta: "#C6D2D6",
      outgoingMeta: "#C6D2D6",
      senderNameColor: "#25D366",
      chipColor: "#182229",
      chipText: "#8696A0",
      wallColor: "#0B141A",
      timestamp: "inline",
    },
    chrome: {
      scheme: "dark",
      listColor: "#111B21",
      listPressed: "#202C33",
      unreadBadge: "#00A884",
      unreadBadgeText: "#0B141A",
      composerColor: "#202C33",
      composerRadius: 24,
      sendColor: "#00A884",
      sendInk: "#0B141A",
    },
  },
  {
    id: "instagram",
    name: "Instagram",
    note: "Black wall, grey bubbles, blue replies, pill shapes — the DM look",
    scheme: "dark",
    paletteId: "instagram-night",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 18,
      tailRadius: 0,
      padX: 14,
      padY: 8,
      incomingColor: "#262626",
      outgoingColor: "#3797F0",
      incomingText: "#F5F5F5",
      /* White on #3797F0 is 3.07:1; dark ink keeps the real fill readable. */
      outgoingText: "#0B2540",
      incomingLink: "#7BB8F5",
      outgoingLink: "#062A4D",
      incomingMeta: "#A8A8A8",
      outgoingMeta: "#0E2B4A",
      senderNameColor: "#A8A8A8",
      chipColor: "#262626",
      chipText: "#A8A8A8",
      wallColor: "#000000",
      timestamp: "inline",
    },
    chrome: {
      scheme: "dark",
      listColor: "#000000",
      listPressed: "#121212",
      unreadBadge: "#3797F0",
      unreadBadgeText: "#0B2540",
      composerColor: "#262626",
      composerRadius: 22,
      sendColor: "#3797F0",
      sendInk: "#0B2540",
    },
  },
];

export const APPEARANCE_MODES: AppearanceMode[] = APPEARANCES.map((mode) => mode.id);

const DEFAULT_APPEARANCE: AppearanceMode = "ppipac";
/** Never `ppipac-palette.txt`: a mode write must not clobber the palette. */
const APPEARANCE_FILE = "ppipac-appearance.txt";

export function isAppearanceMode(value: string): value is AppearanceMode {
  return APPEARANCES.some((mode) => mode.id === value);
}

/** Trimmed membership test with the default for anything unknown. */
export function parseAppearanceMode(value: unknown): AppearanceMode {
  if (typeof value !== "string") return DEFAULT_APPEARANCE;
  const stored = value.trim();
  return isAppearanceMode(stored) ? stored : DEFAULT_APPEARANCE;
}

/** `null` on platforms without a document directory (web smoke build). */
function appearanceFile(): File | null {
  try {
    return new File(Paths.document, APPEARANCE_FILE);
  } catch {
    return null;
  }
}

/** Read at module load; a missing or unreadable file falls back to ppipac. */
export function readAppearanceMode(): AppearanceMode {
  try {
    const file = appearanceFile();
    if (!file || !file.exists) return DEFAULT_APPEARANCE;
    return parseAppearanceMode(file.textSync());
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

export function writeAppearanceMode(id: AppearanceMode): void {
  try {
    const file = appearanceFile();
    if (!file) return;
    file.writeSync(id);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

export function appearanceById(id: string): AppearanceModeDefinition {
  return (
    APPEARANCES.find((mode) => mode.id === id) ?? (APPEARANCES[0] as AppearanceModeDefinition)
  );
}

/** An imitation mode pins its palette, so the palette picker is out of play. */
export function appearanceOverridesPalette(id: AppearanceMode): boolean {
  return !appearanceById(id).inkFromPalette;
}

/** The palette the mode paints: pinned for imitations, the user's for ppipac. */
export function appearancePaletteId(id: AppearanceMode): PaletteId {
  const mode = appearanceById(id);
  return mode.inkFromPalette ? readPaletteId() : mode.paletteId;
}

/** Bubble contract for a mode over a specific palette (pure; used by tests). */
export function bubbleTokensFor(
  id: AppearanceMode,
  palette: Palette,
): BubbleTokens {
  const mode = appearanceById(id);
  if (!mode.inkFromPalette) return mode.bubble;
  const paletteColors = palette.colors;
  return {
    ...mode.bubble,
    incomingColor: paletteColors.bubbleIn,
    outgoingColor: paletteColors.bubbleOut,
    incomingText: paletteColors.bubbleInText,
    outgoingText: paletteColors.bubbleOutText,
    incomingLink: paletteColors.link,
    outgoingLink: paletteColors.linkOut ?? paletteColors.link,
    incomingMeta: paletteColors.meta,
    outgoingMeta: paletteColors.metaOut ?? paletteColors.meta,
    senderNameColor: paletteColors.accent,
    chipColor: paletteColors.raised,
    chipText: paletteColors.mutedStrong,
    wallColor: paletteColors.wall,
  };
}

/** Chrome contract for a mode over a specific palette (pure; used by tests). */
export function chromeTokensFor(
  id: AppearanceMode,
  palette: Palette,
): ChromeTokens {
  const mode = appearanceById(id);
  if (!mode.inkFromPalette) return mode.chrome;
  const paletteColors = palette.colors;
  return {
    ...mode.chrome,
    scheme: palette.scheme,
    listColor: paletteColors.list,
    listPressed: paletteColors.raised,
    unreadBadge: paletteColors.accent,
    unreadBadgeText: paletteColors.accentInk,
    composerColor: paletteColors.bubbleIn,
    sendColor: paletteColors.accent,
    sendInk: paletteColors.accentInk,
  };
}

/** Resolved bubble tokens for a mode; reads the palette file once. */
export function bubbleFor(id: AppearanceMode): BubbleTokens {
  return bubbleTokensFor(id, paletteById(appearancePaletteId(id)));
}

/** Resolved chrome tokens for a mode; reads the palette file once. */
export function chromeFor(id: AppearanceMode): ChromeTokens {
  return chromeTokensFor(id, paletteById(appearancePaletteId(id)));
}

/**
 * Persist the choice and restart the bundle once. Imitation modes also write
 * their palette, because the mode's ink was measured against it.
 *
 * The written id is read back before reloading: a failed write must not look
 * like a successful switch. There is exactly one re-read, no retry loop.
 */
export function applyAppearanceMode(id: AppearanceMode): void {
  const mode = appearanceById(id);
  writeAppearanceMode(mode.id);
  if (!mode.inkFromPalette) writePaletteId(mode.paletteId);
  if (readAppearanceMode() !== mode.id) return;
  reloadBundle();
}

/** The reviewer's short name for the same call. */
export const applyAppearance = applyAppearanceMode;
