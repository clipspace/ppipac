/**
 * Web equivalents of the mobile appearance choices beyond mode/scheme/palette:
 * avatar shape, emoji-only message bubbles, and the global chat wallpaper.
 *
 * Pure helpers (no DOM/storage) so appearance parsing stays testable and the
 * provider is the only place that touches localStorage.
 */

export type AvatarShape = "circle" | "rounded" | "square";

export const AVATAR_SHAPES: readonly AvatarShape[] = [
  "circle",
  "rounded",
  "square",
];

export const DEFAULT_AVATAR_SHAPE: AvatarShape = "circle";

export function parseAvatarShape(value: unknown): AvatarShape {
  if (typeof value !== "string") return DEFAULT_AVATAR_SHAPE;
  const stored = value.trim();
  return (AVATAR_SHAPES as readonly string[]).includes(stored)
    ? (stored as AvatarShape)
    : DEFAULT_AVATAR_SHAPE;
}

/* -------------------------------------------------------------------------- */
/* Emoji-only classification                                                  */
/* -------------------------------------------------------------------------- */

/** Ranges copied from `apps/mobile/lib/emoji-size.ts`. */
const EMOJI_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00a9, 0x00a9],
  [0x00ae, 0x00ae],
  [0x203c, 0x203c],
  [0x2049, 0x2049],
  [0x2122, 0x2122],
  [0x2139, 0x2139],
  [0x2194, 0x21aa],
  [0x231a, 0x23ff],
  [0x24c2, 0x24c2],
  [0x25aa, 0x25fe],
  [0x2600, 0x27bf],
  [0x2934, 0x2935],
  [0x2b05, 0x2b55],
  [0x3030, 0x3030],
  [0x303d, 0x303d],
  [0x3297, 0x3297],
  [0x3299, 0x3299],
  [0x1f000, 0x1faff],
];

const ZWJ = 0x200d;
const KEYCAP = 0x20e3;
const VS15 = 0xfe0e;
const VS16 = 0xfe0f;
const VARIATION_SELECTORS = new Set([VS15, VS16]);
const KEYCAP_BASES = new Set(["#", "*", ..."0123456789"]);
const DEFAULT_EMOJI_BMP = new Set<number>([
  0x231a, 0x231b, 0x23e9, 0x23ea, 0x23eb, 0x23ec, 0x23f0, 0x23f3,
  0x25fd, 0x25fe, 0x2614, 0x2615, 0x2648, 0x2649, 0x264a, 0x264b,
  0x264c, 0x264d, 0x264e, 0x264f, 0x2650, 0x2651, 0x2652, 0x2653,
  0x267f, 0x2693, 0x26a1, 0x26aa, 0x26ab, 0x26bd, 0x26be, 0x26c4,
  0x26c5, 0x26ce, 0x26d4, 0x26ea, 0x26f2, 0x26f3, 0x26f5, 0x26fa,
  0x26fd, 0x2705, 0x270a, 0x270b, 0x2728, 0x274c, 0x274e, 0x2753,
  0x2754, 0x2755, 0x2757, 0x2795, 0x2796, 0x2797, 0x27b0, 0x27bf,
  0x2b1b, 0x2b1c, 0x2b50, 0x2b55,
]);

function isRegionalIndicator(codePoint: number): boolean {
  return codePoint >= 0x1f1e6 && codePoint <= 0x1f1ff;
}

function isSkinTone(codePoint: number): boolean {
  return codePoint >= 0x1f3fb && codePoint <= 0x1f3ff;
}

function isTag(codePoint: number): boolean {
  return codePoint >= 0xe0020 && codePoint <= 0xe007f;
}

function isClusterModifier(codePoint: number): boolean {
  return (
    VARIATION_SELECTORS.has(codePoint) ||
    codePoint === KEYCAP ||
    isSkinTone(codePoint) ||
    isTag(codePoint)
  );
}

function isEmojiBase(codePoint: number): boolean {
  if (isSkinTone(codePoint)) return false;
  return EMOJI_RANGES.some(
    ([start, end]) => codePoint >= start && codePoint <= end,
  );
}

function codePointOfChar(char: string): number {
  return char.codePointAt(0) ?? 0;
}

function parseEmoji(text: string | null | undefined): {
  emojiOnly: boolean;
  count: number;
} {
  if (!text) return { emojiOnly: false, count: 0 };
  const trimmed = text.trim();
  if (!trimmed) return { emojiOnly: false, count: 0 };
  const chars = Array.from(trimmed);
  let count = 0;
  let emojiOnly = true;
  let sawEmoji = false;
  let i = 0;

  while (i < chars.length) {
    const char = chars[i]!;
    const cp = codePointOfChar(char);
    if (/\s/u.test(char)) {
      i++;
      continue;
    }
    if (KEYCAP_BASES.has(char)) {
      const next = chars[i + 1] ? codePointOfChar(chars[i + 1]!) : 0;
      const next2 = chars[i + 2] ? codePointOfChar(chars[i + 2]!) : 0;
      const keycap =
        next === KEYCAP ||
        (VARIATION_SELECTORS.has(next) && next2 === KEYCAP);
      if (!keycap) {
        emojiOnly = false;
        i++;
        continue;
      }
      count++;
      sawEmoji = true;
      i++;
      while (i < chars.length && isClusterModifier(codePointOfChar(chars[i]!))) {
        i++;
      }
      continue;
    }
    if (isRegionalIndicator(cp)) {
      const nextCp = i + 1 < chars.length ? codePointOfChar(chars[i + 1]!) : 0;
      if (!isRegionalIndicator(nextCp)) {
        emojiOnly = false;
        i++;
        continue;
      }
      count++;
      sawEmoji = true;
      i += 2;
      while (i < chars.length && isClusterModifier(codePointOfChar(chars[i]!))) {
        i++;
      }
      continue;
    }
    if (isEmojiBase(cp)) {
      const following = i + 1 < chars.length ? codePointOfChar(chars[i + 1]!) : 0;
      if (cp <= 0xffff) {
        if (following === VS15) {
          emojiOnly = false;
          i += 2;
          continue;
        }
        if (!DEFAULT_EMOJI_BMP.has(cp) && following !== VS16) {
          emojiOnly = false;
          i++;
          continue;
        }
      }
      count++;
      sawEmoji = true;
      i++;
      while (i < chars.length) {
        const nextCp = codePointOfChar(chars[i]!);
        if (nextCp === ZWJ) {
          const after = i + 1 < chars.length ? codePointOfChar(chars[i + 1]!) : 0;
          const joins =
            after !== 0 && (isEmojiBase(after) || isRegionalIndicator(after));
          if (!joins) {
            emojiOnly = false;
            break;
          }
          i += 2;
          continue;
        }
        if (isClusterModifier(nextCp)) {
          i++;
          continue;
        }
        break;
      }
      continue;
    }
    emojiOnly = false;
    i++;
  }
  return { emojiOnly: emojiOnly && sawEmoji && count > 0, count };
}

export function isEmojiOnly(text: string | null | undefined): boolean {
  return parseEmoji(text).emojiOnly;
}

/** The fields needed to decide whether a message is plain emoji-only text. */
export interface EmojiCandidateMessage {
  kind?: string | null;
  text?: string | null;
  media?: unknown;
  poll?: unknown;
  deleted?: boolean;
  reply_to?: string | null;
}

/**
 * True only for a plain text message whose whole body is emoji. Media, polls,
 * deleted/revealed rows, replies and system/notice rows always keep a bubble.
 */
export function isPlainEmojiOnlyMessage(
  message: EmojiCandidateMessage,
): boolean {
  if (message.kind !== "text") return false;
  if (message.deleted) return false;
  if (message.media) return false;
  if (message.poll) return false;
  if (message.reply_to) return false;
  return isEmojiOnly(message.text);
}

export function countEmoji(text: string | null | undefined): number {
  return parseEmoji(text).count;
}

/**
 * Whether the bubble behind one message should be painted. `enabled` is the
 * user's preference (default on): on, an emoji-only message sits directly on
 * the wallpaper; off, every message keeps its bubble.
 */
export function emojiOnlyBackground(
  text: string | null | undefined,
  enabled: boolean,
): boolean {
  return enabled ? !isEmojiOnly(text) : true;
}

/* -------------------------------------------------------------------------- */
/* Wallpaper + stored extras                                                  */
/* -------------------------------------------------------------------------- */

export const APPEARANCE_EXTRAS_STORAGE_KEY = "ppipac.appearance.extras.v1";
export const MAX_WALLPAPER_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_WALLPAPER_DATA_URL_LENGTH = 2_800_000;

/** A stored wallpaper must be an image data URL within localStorage limits. */
export function isAllowedWallpaper(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MAX_WALLPAPER_DATA_URL_LENGTH &&
    /^data:image\/[a-z0-9.+-]+;base64,/i.test(value.trim())
  );
}

export function parseWallpaper(value: unknown): string | null {
  if (!isAllowedWallpaper(value)) return null;
  return value.trim();
}

export interface WallpaperSources {
  global: string | null;
  chats?: Record<string, { wallpaper?: string } | undefined>;
}

export function wallpaperFor(
  chatId: string,
  sources: WallpaperSources,
): string | null {
  const own = chatId ? sources.chats?.[chatId]?.wallpaper : undefined;
  for (const candidate of [own, sources.global]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return null;
}

export interface AppearanceExtras {
  /** Global chat wallpaper, stored as a data URL. */
  wallpaper: string | null;
  avatarShape: AvatarShape;
  /** Default on: an emoji-only message draws no bubble. */
  emojiOnlyBackground: boolean;
}

export const DEFAULT_APPEARANCE_EXTRAS: AppearanceExtras = Object.freeze({
  wallpaper: null,
  avatarShape: DEFAULT_AVATAR_SHAPE,
  emojiOnlyBackground: true,
});

/** Lenient: a bad key falls back on its own, the others are kept. */
export function parseAppearanceExtras(value: unknown): AppearanceExtras {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ...DEFAULT_APPEARANCE_EXTRAS };
  }
  const record = value as Record<string, unknown>;
  return {
    wallpaper: parseWallpaper(record.wallpaper),
    avatarShape: parseAvatarShape(record.avatarShape),
    emojiOnlyBackground:
      typeof record.emojiOnlyBackground === "boolean"
        ? record.emojiOnlyBackground
        : true,
  };
}

export function parseAppearanceExtrasJson(raw: string | null): AppearanceExtras {
  if (typeof raw !== "string" || !raw.trim()) {
    return { ...DEFAULT_APPEARANCE_EXTRAS };
  }
  try {
    return parseAppearanceExtras(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_APPEARANCE_EXTRAS };
  }
}

export function serializeAppearanceExtras(extras: AppearanceExtras): string {
  return JSON.stringify({
    wallpaper: extras.wallpaper,
    avatarShape: extras.avatarShape,
    emojiOnlyBackground: extras.emojiOnlyBackground,
  });
}
