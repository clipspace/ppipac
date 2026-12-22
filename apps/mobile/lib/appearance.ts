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
 * `paletteForAppearance` reads that pinned palette at bundle load; the mode id
 * is what `applyAppearanceMode` stores. `ppipac` keeps the palette the user
 * picked, so no mode switch writes `ppipac-palette.txt`. `theme.ts` reads the
 * mode and the palette once at module load, before `colors` is built, so a
 * reload repaints everything.
 *
 * Persistence mirrors `palettes.ts` exactly, but in its own files: a mode write
 * must never clobber `ppipac-palette.txt`, and the device scheme preference
 * sits in a third file for the same reason. Neither is a server preference —
 * both are display choices stored on this device only. The mode lives in
 * `ppipac-appearance-v2.txt` (default YORD); an older
 * `ppipac-appearance.txt` is migrated once on read.
 */

import { File, Paths } from "expo-file-system";

import {
  paletteById,
  readPaletteId,
  reloadBundle,
  type Palette,
  type PaletteId,
  type PaletteScheme,
} from "./palettes";
import {
  parseSchemePreference,
  schemePalette,
  type SchemePreference,
} from "./scheme";
import { quoteWash } from "./variant-style";

export type AppearanceMode = "ppipac" | "beeper" | "whatsapp" | "instagram" | "yord";

export interface BubbleTokens {
  bubbleRadius: number;
  /** Radius of the one tail corner; 0 where the real app has no tail. */
  tailRadius: number;
  padX: number;
  padY: number;
  /**
   * Bottom inset. WhatsApp and ppipac draw different ones (`10/6/6` in the
   * measured app, `11/8/10` here), so one `padY` was never enough.
   */
  padBottom: number;
  incomingColor: string;
  outgoingColor: string;
  /** Subtle quote-block shade inside an incoming/outgoing bubble. */
  incomingQuoteColor: string;
  outgoingQuoteColor: string;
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
  /**
   * Where the timestamp prefers to sit. `inline` means "on the last text line
   * when it fits"; the measurement itself always decides (see `bubble-meta.ts`).
   */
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
  /** Inbox filter chip: resting fill and ink, then the selected pair. */
  chipColor: string;
  chipInk: string;
  chipActive: string;
  chipActiveInk: string;
}

export interface AppearanceModeDefinition {
  id: AppearanceMode;
  name: string;
  note: string;
  scheme: PaletteScheme;
  /** Palette painted when the mode is chosen, in the mode's own scheme. */
  paletteId: PaletteId;
  /**
   * The measured light palette, when one exists (WhatsApp Day, Instagram Day).
   * Modes without it get their light block derived from `paletteId` by
   * `schemePalette`; no mode ignores a Light choice.
   */
  lightPaletteId?: PaletteId;
  /**
   * `ppipac` derives all ink from the active palette; the imitation modes pin
   * their measured values because the palette cannot express per-bubble ink.
   */
  inkFromPalette: boolean;
  bubble: BubbleTokens;
  chrome: ChromeTokens;
}

/**
 * Geometry and radii: WhatsApp 10 / 10 / 6 / 6 is measured from 2.26.48.78
 * (`docs/WHATSAPP-REFERENCE.md` §5–7: ~10 dp corners, no tail, padX ≈10, 6/6
 * vertical, 79 % max width). Incoming, outgoing and the accent are the 2026
 * measured `#20272B` / `#144D37` / `#21C063`; the wall is pinned to the classic
 * `#0B141A` deliberately — the 2026 build samples #0A1014, six steps of red
 * apart, and the brief calls for the classic pair next to the measured
 * `#111B21` inbox list.
 *
 * Beeper and Instagram declare the geometry this repo actually drew for them
 * (11 / 8 / 10, the same as ppipac) because this pass wires padding through:
 * their sampled 14/9 and 14/8 live in `docs/` and raising them is a deliberate
 * next-pass decision, not a side effect of the token path.
 *
 * ppipac keeps the one 4 pt tail corner the theme always had.
 */
type BubbleTokensBase = Omit<
  BubbleTokens,
  "incomingQuoteColor" | "outgoingQuoteColor"
>;

interface AppearanceModeSpec extends Omit<AppearanceModeDefinition, "bubble"> {
  bubble: BubbleTokensBase;
}

/** Fill the quote shades from each bubble's own fill/ink pair. */
function withQuoteWashes(tokens: BubbleTokensBase): BubbleTokens {
  return {
    ...tokens,
    incomingQuoteColor: quoteWash(tokens.incomingColor, tokens.incomingText),
    outgoingQuoteColor: quoteWash(tokens.outgoingColor, tokens.outgoingText),
  };
}

const APPEARANCE_SPECS: AppearanceModeSpec[] = [
  {
    id: "yord",
    name: "YORD",
    note: "Black studio canvas, dark cards, hot pink accent — the YORD look",
    scheme: "dark",
    paletteId: "yord",
    lightPaletteId: "yord-light",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 16,
      tailRadius: 0,
      padX: 11,
      padY: 8,
      padBottom: 10,
      incomingColor: "#100f11",
      outgoingColor: "#ec2555",
      incomingText: "#ffffff",
      /* White on #ec2555 is 4.2:1; the palette's on-accent ink is black. */
      outgoingText: "#000000",
      incomingLink: "#ec2555",
      outgoingLink: "#000000",
      incomingMeta: "#a4a3a6",
      outgoingMeta: "#000000",
      senderNameColor: "#ec2555",
      chipColor: "#100f11",
      chipText: "#c0b9bb",
      wallColor: "#000000",
      timestamp: "inline",
    },
    chrome: {
      scheme: "dark",
      listColor: "#000000",
      listPressed: "#100f11",
      unreadBadge: "#ec2555",
      unreadBadgeText: "#000000",
      composerColor: "#100f11",
      composerRadius: 22,
      sendColor: "#ec2555",
      sendInk: "#000000",
      chipColor: "#0b0b0b",
      chipInk: "#a4a3a6",
      chipActive: "#ec2555",
      chipActiveInk: "#000000",
    },
  },
  {
    id: "ppipac",
    name: "ppipac",
    note: "Your palette: warm ground, one signal colour, inline timestamps",
    scheme: "dark",
    paletteId: "graphite",
    inkFromPalette: true,
    bubble: {
      bubbleRadius: 16,
      tailRadius: 4,
      padX: 11,
      padY: 8,
      padBottom: 10,
      incomingColor: "#26231F",
      outgoingColor: "#37302A",
      incomingText: "#F2EDE4",
      outgoingText: "#F2EDE4",
      incomingLink: "#D9A441",
      outgoingLink: "#D9A441",
      incomingMeta: "#A29C92",
      outgoingMeta: "#A29C92",
      senderNameColor: "#D9A441",
      chipColor: "#26231F",
      chipText: "#BDB6AA",
      wallColor: "#141312",
      /* ppipac has always drawn the time on the last line when it fits; the old
       * `stacked` value was never honoured and wiring it would repaint every
       * bubble, so the token now records what the screen does. */
      timestamp: "inline",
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
      chipColor: "#0E0D0C",
      chipInk: "#A29C92",
      chipActive: "#D9A441",
      chipActiveInk: "#141312",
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
      padX: 11,
      padY: 8,
      padBottom: 10,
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
      listPressed: "#2E2E2E",
      unreadBadge: "#1E88E5",
      unreadBadgeText: "#08131F",
      composerColor: "#2E2E2E",
      composerRadius: 22,
      sendColor: "#1E88E5",
      sendInk: "#08131F",
      chipColor: "#171717",
      chipInk: "#9A9A9A",
      chipActive: "#1E88E5",
      chipActiveInk: "#1F1F1F",
    },
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    note: "2026 dark wall, green replies, 10 pt bubbles — the WhatsApp look",
    scheme: "dark",
    paletteId: "whatsapp-night",
    lightPaletteId: "whatsapp-day",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 10,
      tailRadius: 0,
      padX: 10,
      padY: 6,
      padBottom: 6,
      incomingColor: "#20272B",
      outgoingColor: "#144D37",
      incomingText: "#E9EDEF",
      outgoingText: "#E9EDEF",
      /* The shipped #53BDEB for both sides: 7.0:1 on the incoming fill and
       * 4.7:1 on the outgoing one. */
      incomingLink: "#53BDEB",
      outgoingLink: "#53BDEB",
      /* The shipped bubble-meta grey (#8696A0) is 3.3:1 on #144D37, so the
       * readout keeps the readable step used before this pass. */
      incomingMeta: "#C6D2D6",
      outgoingMeta: "#C6D2D6",
      senderNameColor: "#25D366",
      chipColor: "#233138",
      chipText: "#AEBAC1",
      /* The chat wall, not just the bubble fill: a mode owns the whole
       * surface, so this is the value `Screen` paints behind the list. */
      wallColor: "#0B141A",
      timestamp: "inline",
    },
    chrome: {
      scheme: "dark",
      listColor: "#111B21",
      listPressed: "#20272B",
      unreadBadge: "#21C063",
      unreadBadgeText: "#0B141A",
      /* Sampled composer pill #1C2B33; the capsule radius is height/2. */
      composerColor: "#1C2B33",
      composerRadius: 24,
      sendColor: "#21C063",
      sendInk: "#0B141A",
      chipColor: "#20272B",
      chipInk: "#8696A0",
      /* Light chips are measured (#D9FDD3 fill, #F5F5F5 resting); the dark
       * pair is UNVERIFIED and reuses the bubble fills. */
      chipActive: "#144D37",
      chipActiveInk: "#E9EDEF",
    },
  },
  {
    id: "instagram",
    name: "Instagram",
    note: "Black wall, grey bubbles, blue replies, pill shapes — the DM look",
    scheme: "dark",
    paletteId: "instagram-night",
    lightPaletteId: "instagram-day",
    inkFromPalette: false,
    bubble: {
      bubbleRadius: 18,
      tailRadius: 0,
      padX: 11,
      padY: 8,
      padBottom: 10,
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
      listPressed: "#1A1A1A",
      unreadBadge: "#D81B60",
      unreadBadgeText: "#FFFFFF",
      composerColor: "#262626",
      composerRadius: 22,
      sendColor: "#3797F0",
      sendInk: "#0B2540",
      chipColor: "#000000",
      chipInk: "#A8A8A8",
      chipActive: "#D81B60",
      chipActiveInk: "#000000",
    },
  },
];

export const APPEARANCES: AppearanceModeDefinition[] = APPEARANCE_SPECS.map(
  (mode) => ({ ...mode, bubble: withQuoteWashes(mode.bubble) }),
);

export const APPEARANCE_MODES: AppearanceMode[] = APPEARANCES.map((mode) => mode.id);

export const DEFAULT_APPEARANCE: AppearanceMode = "yord";
/** Never `ppipac-palette.txt`: a mode write must not clobber the palette. */
const APPEARANCE_FILE = "ppipac-appearance-v2.txt";
/**
 * Pre-v2 storage file. Its `"ppipac"` value was the old default (written or
 * read implicitly), so it is migrated once to YORD; explicit choices in other
 * modes are kept. New writes only ever touch v2.
 */
const LEGACY_APPEARANCE_FILE = "ppipac-appearance.txt";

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
function fileByName(name: string): File | null {
  try {
    return new File(Paths.document, name);
  } catch {
    return null;
  }
}

/**
 * Read a pre-v2 file once: `"ppipac"` was the legacy default, so it becomes
 * YORD like an unknown/unreadable/corrupt value; any other valid mode is kept.
 * The result is written to v2 so the migration happens exactly once and an
 * explicit `"ppipac"` chosen later in v2 is never re-migrated. The legacy file
 * is only deleted after v2 was written, so `hasStoredAppearanceMode` reflects
 * the v2 store and a failed write can retry on the next read.
 */
function migrateLegacyAppearance(): AppearanceMode {
  let legacy: File | null = null;
  try {
    legacy = fileByName(LEGACY_APPEARANCE_FILE);
  } catch {
    return DEFAULT_APPEARANCE;
  }
  if (!legacy || !legacy.exists) return DEFAULT_APPEARANCE;

  let migrated: AppearanceMode = DEFAULT_APPEARANCE;
  try {
    const stored = legacy.textSync().trim();
    if (isAppearanceMode(stored) && stored !== "ppipac") migrated = stored;
  } catch {
    // Unreadable or corrupt legacy file: keep the default instead of guessing
    // (never overwriting an explicit v2 value, which is checked before this).
    migrated = DEFAULT_APPEARANCE;
  }
  try {
    const file = fileByName(APPEARANCE_FILE);
    if (!file) return migrated;
    file.writeSync(migrated);
  } catch {
    // The migration still applies for this run; keeping the legacy file lets
    // the next read retry writing v2.
    return migrated;
  }
  removeLegacyAppearanceFile(legacy);
  return migrated;
}

/** Drop the pre-v2 file once v2 is authoritative. */
function removeLegacyAppearanceFile(known?: File): void {
  try {
    const legacy = known ?? fileByName(LEGACY_APPEARANCE_FILE);
    if (legacy?.exists) legacy.delete();
  } catch {
    // A stray legacy file cannot override v2; leaving it is harmless.
  }
}

/**
 * Read at module load; a missing or unreadable file falls back to YORD.
 *
 * A pre-v2 file is migrated once (see `migrateLegacyAppearance`). An existing
 * v2 file is authoritative: an explicit `"ppipac"` in v2 stays ppipac, and any
 * leftover legacy file is cleaned up.
 */
export function readAppearanceMode(): AppearanceMode {
  try {
    const file = fileByName(APPEARANCE_FILE);
    if (!file) return DEFAULT_APPEARANCE;
    if (file.exists) {
      const mode = parseAppearanceMode(file.textSync());
      removeLegacyAppearanceFile();
      return mode;
    }
  } catch {
    return DEFAULT_APPEARANCE;
  }
  try {
    return migrateLegacyAppearance();
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

/**
 * Whether a mode was ever written on this device — a file, not the default.
 *
 * The onboarding gate needs the distinction: YORD is also what a missing file
 * reads as, so asking `readAppearanceMode()` would call every fresh install
 * "already chosen". A legacy pre-v2 file counts as stored: those users already
 * have the app and must not be sent back through first-run onboarding.
 */
export function hasStoredAppearanceMode(): boolean {
  try {
    if (fileByName(APPEARANCE_FILE)?.exists) return true;
    return Boolean(fileByName(LEGACY_APPEARANCE_FILE)?.exists);
  } catch {
    return false;
  }
}

export function writeAppearanceMode(id: AppearanceMode): void {
  try {
    const file = fileByName(APPEARANCE_FILE);
    if (!file) return;
    file.writeSync(id);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

/** Never `ppipac-appearance-v2.txt`: a scheme write must not clobber the mode. */
const SCHEME_FILE = "ppipac-scheme.txt";

function schemeFile(): File | null {
  try {
    return new File(Paths.document, SCHEME_FILE);
  } catch {
    return null;
  }
}

/** Read at module load next to the mode; a missing file means "system". */
export function readSchemePreference(): SchemePreference {
  try {
    const file = schemeFile();
    if (!file || !file.exists) return "system";
    return parseSchemePreference(file.textSync());
  } catch {
    return "system";
  }
}

export function writeSchemePreference(preference: SchemePreference): void {
  try {
    const file = schemeFile();
    if (!file) return;
    file.writeSync(preference);
  } catch {
    // A missing document directory only affects the web smoke build.
  }
}

export function appearanceById(id: string): AppearanceModeDefinition {
  return (
    APPEARANCES.find((mode) => mode.id === id) ??
    APPEARANCES.find((mode) => mode.id === DEFAULT_APPEARANCE) ??
    (APPEARANCES[0] as AppearanceModeDefinition)
  );
}

/** An imitation mode pins its palette, so the palette picker is out of play. */
export function appearanceOverridesPalette(id: AppearanceMode): boolean {
  return !appearanceById(id).inkFromPalette;
}

/**
 * Whether the look owns its whole background, including ignoring a user
 * wallpaper image: YORD's black (or derived light) canvas is the scene, as on
 * yordstudio.com. Other looks keep the user's wallpaper choice.
 */
export function appearanceOwnsBackground(id: AppearanceMode): boolean {
  return id === "yord";
}

/** The palette the mode paints: pinned for imitations, the user's for ppipac. */
export function appearancePaletteId(id: AppearanceMode): PaletteId {
  const mode = appearanceById(id);
  return mode.inkFromPalette ? readPaletteId() : mode.paletteId;
}

/** Bubble contract for a mode over a specific palette and scheme (pure). */
export function bubbleTokensFor(
  id: AppearanceMode,
  palette: Palette,
  scheme: PaletteScheme = palette.scheme,
): BubbleTokens {
  const mode = appearanceById(id);
  /*
   * A measured block is only valid in the scheme it was measured in. The
   * opposite scheme is mirrored from the palette's roles, geometry unchanged:
   * colours change, radii and padding do not.
   */
  if (!mode.inkFromPalette && scheme === mode.scheme) return mode.bubble;
  const paletteColors = palette.colors;
  return withQuoteWashes({
    ...mode.bubble,
    /* `raised`, not `bubbleIn`: the bubble has always been drawn on the raised
     * surface, and the derived composer pill keeps `bubbleIn`. Switching the
     * bubble to `bubbleIn` would repaint every ppipac bubble. */
    incomingColor: paletteColors.raised,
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
  });
}

/** Chrome contract for a mode over a specific palette and scheme (pure). */
export function chromeTokensFor(
  id: AppearanceMode,
  palette: Palette,
  scheme: PaletteScheme = palette.scheme,
): ChromeTokens {
  const mode = appearanceById(id);
  if (!mode.inkFromPalette && scheme === mode.scheme) return mode.chrome;
  const paletteColors = palette.colors;
  return {
    ...mode.chrome,
    scheme,
    listColor: paletteColors.list,
    listPressed: paletteColors.raised,
    unreadBadge: paletteColors.accent,
    unreadBadgeText: paletteColors.accentInk,
    composerColor: paletteColors.bubbleIn,
    sendColor: paletteColors.accent,
    sendInk: paletteColors.accentInk,
    chipColor: paletteColors.sunk,
    chipInk: paletteColors.muted,
    chipActive: paletteColors.accent,
    chipActiveInk: paletteColors.ground,
  };
}

/**
 * The palette a mode paints in a given scheme. Imitations use their measured
 * light palette when one exists; otherwise the light block is mirrored from
 * the measured dark one. `ppipac` always keeps the user's palette, mirrored to
 * the chosen scheme.
 */
export function paletteForAppearance(
  id: AppearanceMode,
  scheme: PaletteScheme,
  userPalette: Palette,
): Palette {
  const mode = appearanceById(id);
  if (mode.inkFromPalette) return schemePalette(userPalette, scheme);
  if (scheme === "light" && mode.lightPaletteId) {
    return paletteById(mode.lightPaletteId);
  }
  return schemePalette(paletteById(mode.paletteId), scheme);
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
 * Persist the choice and restart the bundle once.
 *
 * The written id is read back before reloading: a failed write must not look
 * like a successful switch. There is exactly one re-read, no retry loop.
 *
 * An imitation mode does *not* write its pinned palette into
 * `ppipac-palette.txt`. It never reads that file (`paletteForAppearance` pins
 * the mode's own palette), so the only effect of writing it would be to
 * destroy the palette ppipac keeps — pick WhatsApp in the picker, come back to
 * ppipac, and the original colours would be the WhatsApp ones.
 */
export function applyAppearanceMode(id: AppearanceMode): void {
  const mode = appearanceById(id);
  writeAppearanceMode(mode.id);
  if (readAppearanceMode() !== mode.id) return;
  reloadBundle();
}

/** The reviewer's short name for the same call. */
export const applyAppearance = applyAppearanceMode;

/**
 * Persist the scheme choice and restart the bundle once, for the same reason a
 * mode switch does: `colors`, the bubble tokens and every `StyleSheet.create`
 * table were built from the resolved scheme at module load.
 *
 * `system` is resolved from the device at that moment. A device theme flip
 * while the bundle runs is therefore picked up at the next reload, not live.
 */
export function applySchemePreference(preference: SchemePreference): void {
  writeSchemePreference(preference);
  // A failed write must not look like a successful switch.
  if (readSchemePreference() !== preference) return;
  reloadBundle();
}
