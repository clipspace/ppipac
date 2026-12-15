/**
 * Device-local appearance choices beyond the mode / palette / scheme trio:
 * the chat wallpaper (global and per chat), the avatar shape and whether an
 * emoji-only message keeps its bubble.
 *
 * Pure on purpose — the one import is the radius ladder, so a shape decision
 * is the same number the rest of the UI draws. Persistence lives in
 * `appearance-extras.ts` (kv) and `local-prefs.ts` (per-chat prefs), and
 * `appearance-choices.test.ts` pins every decision without a phone.
 */

import { radius } from "./theme";

/* -------------------------------------------------------------------------- */
/* Avatar shape                                                               */
/* -------------------------------------------------------------------------- */

/** Circle is the default, as in Beeper and every other chat app here. */
export type AvatarShape = "circle" | "rounded" | "square";

export const AVATAR_SHAPES: readonly AvatarShape[] = [
  "circle",
  "rounded",
  "square",
];

export const DEFAULT_AVATAR_SHAPE: AvatarShape = "circle";

/** Trimmed membership test; anything unknown is a circle. */
export function parseAvatarShape(value: unknown): AvatarShape {
  if (typeof value !== "string") return DEFAULT_AVATAR_SHAPE;
  const stored = value.trim();
  return (AVATAR_SHAPES as readonly string[]).includes(stored)
    ? (stored as AvatarShape)
    : DEFAULT_AVATAR_SHAPE;
}

/**
 * The corner radius for one avatar. The ladder decides: circle is the pill cap,
 * rounded is a card corner, square is a plane. Never more than half the box, so
 * a small sender avatar stays a circle-ish disc instead of a lens.
 */
export function avatarRadius(shape: AvatarShape, size: number): number {
  const cap = Math.max(0, size) / 2;
  if (shape === "square") return radius.none;
  return Math.min(shape === "rounded" ? radius.card : radius.pill, cap);
}

/* -------------------------------------------------------------------------- */
/* Emoji-only bubbles                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Code point ranges that count as emoji bases. Kept as ranges instead of a
 * `\p{Extended_Pictographic}` regex because the bundle runs on Hermes, where a
 * property escape is not guaranteed; this list is the emoji blocks plus the
 * handful of BMP symbols that are drawn as emoji.
 */
const EMOJI_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x00a9, 0x00a9], // ©
  [0x00ae, 0x00ae], // ®
  [0x203c, 0x203c], // ‼
  [0x2049, 0x2049], // ⁉
  [0x2122, 0x2122], // ™
  [0x2139, 0x2139], // ℹ
  [0x2194, 0x21aa], // arrows drawn as emoji
  [0x231a, 0x23ff], // watch, hourglass, media keys
  [0x24c2, 0x24c2], // Ⓜ
  [0x25aa, 0x25fe], // geometric shapes
  [0x2600, 0x27bf], // misc symbols, weather, dingbats
  [0x2934, 0x2935],
  [0x2b05, 0x2b55], // big arrows and ⭕
  [0x3030, 0x3030],
  [0x303d, 0x303d],
  [0x3297, 0x3297],
  [0x3299, 0x3299],
  [0x1f000, 0x1faff], // faces, flags, skin tones, symbols
];

/** Marks that glue or restyle a base: VS15/16, ZWJ, keycap, skin, tag chars. */
const EMOJI_MODIFIERS = new Set([0xfe0e, 0xfe0f, 0x200d, 0x20e3]);
const KEYCAP_BASES = new Set(["#", "*", ..."0123456789"]);

function isEmojiBase(codePoint: number): boolean {
  return EMOJI_RANGES.some(
    ([start, end]) => codePoint >= start && codePoint <= end,
  );
}

function isEmojiModifier(codePoint: number): boolean {
  if (EMOJI_MODIFIERS.has(codePoint)) return true;
  // Fitzpatrick skin tones and the tag characters a subdivision flag uses.
  return (
    (codePoint >= 0x1f3fb && codePoint <= 0x1f3ff) ||
    (codePoint >= 0xe0020 && codePoint <= 0xe007f)
  );
}

/**
 * Whether a message is nothing but emoji (and the marks around them). Text,
 * digits and punctuation make it false; a keycap such as `1️⃣` is an emoji
 * because of its enclosing mark, not because it starts with a digit.
 */
export function isEmojiOnly(text: string | null | undefined): boolean {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;
  const keycap = trimmed.includes("\u20e3");
  let base = false;
  for (const char of trimmed) {
    if (/\s/u.test(char)) continue;
    const codePoint = char.codePointAt(0) ?? 0;
    if (isEmojiBase(codePoint)) {
      base = true;
      continue;
    }
    if (isEmojiModifier(codePoint)) continue;
    if (keycap && KEYCAP_BASES.has(char)) continue;
    return false;
  }
  return base || keycap;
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
/* Wallpaper                                                                  */
/* -------------------------------------------------------------------------- */

/** The two scopes an image can be stored for: everywhere, or one chat. */
export type WallpaperScope = "global" | { chatId: string };

export interface WallpaperSources {
  /** The global image, if one was chosen. */
  global: string | null;
  /** Per-chat overrides, keyed by chat id (the `local-prefs` map). */
  chats: Record<string, { wallpaper?: string } | undefined>;
}

/** A chat's own image wins; otherwise the global one; otherwise none. */
export function wallpaperFor(
  chatId: string,
  sources: WallpaperSources,
): string | null {
  const own = chatId ? sources.chats[chatId]?.wallpaper : undefined;
  for (const candidate of [own, sources.global]) {
    if (typeof candidate === "string" && candidate.trim()) return candidate;
  }
  return null;
}

function extensionFor(mime?: string | null): string {
  const type = (mime ?? "").toLowerCase();
  if (type.includes("png")) return "png";
  if (type.includes("webp")) return "webp";
  if (type.includes("gif")) return "gif";
  if (type.includes("heic")) return "heic";
  if (type.includes("heif")) return "heif";
  return "jpg";
}

/** Same FNV-1a hash the sender colours use, so a chat id stays one file. */
function fnv1a(value: string): string {
  let hash = 2_166_136_261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  return (hash >>> 0).toString(36);
}

/**
 * One unique file name per save: the scope key, a timestamp and the picked
 * image's extension. The stamp matters because expo-image caches by uri -
 * replacing an image with another of the same type under the same name would
 * keep drawing the old bitmap. The extension follows the image so the decoder
 * is never lied to about the format.
 */
export function wallpaperFileName(
  scope: WallpaperScope,
  mime?: string | null,
  stamp: number = Date.now(),
): string {
  const key = scope === "global" ? "global" : `chat-${fnv1a(scope.chatId)}`;
  return `ppipac-wallpaper-${key}-${stamp}.${extensionFor(mime)}`;
}

/* -------------------------------------------------------------------------- */
/* Stored extras                                                              */
/* -------------------------------------------------------------------------- */

export interface AppearanceExtras {
  /** Global chat wallpaper, a file uri under the document directory. */
  wallpaper: string | null;
  avatarShape: AvatarShape;
  /** Default on: an emoji-only message draws no bubble, as in Beeper. */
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
    wallpaper:
      typeof record.wallpaper === "string" && record.wallpaper.trim()
        ? record.wallpaper
        : null,
    avatarShape: parseAvatarShape(record.avatarShape),
    emojiOnlyBackground:
      typeof record.emojiOnlyBackground === "boolean"
        ? record.emojiOnlyBackground
        : true,
  };
}
