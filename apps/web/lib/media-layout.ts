import type { MediaRef } from "@ppipac/contracts";

import { mediaFileCardCopy } from "@/lib/media";

/**
 * Pure layout geometry for media, placeholder and file cards, mirroring the
 * mobile bubble bounds in `apps/mobile/lib/bubble-meta.ts`. All sizes are CSS
 * pixels; nothing here touches the DOM or React Native.
 */

/** The message row insets media on each side. */
export const MESSAGE_ROW_INSET = 12;
/** Group incoming rows reserve this much for the avatar plus gap. */
export const GROUP_GUTTER = 36;
/** The bubble leaves this much around media. */
export const MEDIA_BUBBLE_PADDING = 4;
export const MEDIA_MAX_WIDTH = 340;
export const MEDIA_MIN_HEIGHT = 120;
export const MEDIA_MAX_HEIGHT = 340;
export const MEDIA_FALLBACK_RATIO = 1;
/** Tall screenshots and panoramas are clamped to a readable box. */
export const MEDIA_MIN_RATIO = 0.25;
export const MEDIA_MAX_RATIO = 4;

export const PLACEHOLDER_CARD_MAX_WIDTH = 260;
export const PLACEHOLDER_CARD_MIN_WIDTH = 64;
export const PLACEHOLDER_CARD_MIN_HEIGHT = 64;
export const PLACEHOLDER_CARD_MAX_HEIGHT = 260;
/** Fallback aspect (width / height) when dimensions are missing. */
export const PLACEHOLDER_CARD_FALLBACK_RATIO = 4 / 3;

export const FILE_CARD_MAX_WIDTH = 260;
export const FILE_CARD_MIN_HEIGHT = 56;
export const FILE_CARD_MAX_HEIGHT = 160;

export const STICKER_MAX_SIZE = 148;
export const STICKER_SCREEN_SHARE = 0.34;
export const STICKER_MIN_SIZE = 48;

export interface MediaBox {
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Clamp a width/height ratio, falling back when missing or nonsense. */
export function clampRatio(
  ratio: number | null | undefined,
  fallback: number = MEDIA_FALLBACK_RATIO,
  min: number = MEDIA_MIN_RATIO,
  max: number = MEDIA_MAX_RATIO,
): number {
  if (typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 0) {
    return fallback;
  }
  return clamp(ratio, min, max);
}

/** Width available to media inside a bubble column. */
export function mediaBoxWidth(
  screenWidth: number,
  maxWidthPct: number,
  groupGutter = 0,
): number {
  if (!Number.isFinite(screenWidth) || !Number.isFinite(maxWidthPct)) return 0;
  const rowWidth = Math.max(0, screenWidth - MESSAGE_ROW_INSET * 2);
  const column = Math.max(0, rowWidth - Math.max(0, groupGutter));
  const cap = (column * Math.max(0, maxWidthPct)) / 100;
  return Math.max(
    0,
    Math.min(MEDIA_MAX_WIDTH, Math.floor(cap) - MEDIA_BUBBLE_PADDING * 2),
  );
}

/**
 * Fit an image ratio inside the media column without cropping: clamp the ratio
 * to avoid absurd tall/narrow frames, cap height, then shrink width to keep the
 * ratio. A missing ratio is square; a zero/negative width is empty.
 */
export function fitMediaBox(
  width: number,
  ratio: number,
  fallbackRatio: number = MEDIA_FALLBACK_RATIO,
): MediaBox {
  if (!Number.isFinite(width) || width <= 0) {
    return { width: 0, height: MEDIA_MIN_HEIGHT };
  }
  const safeWidth = Math.floor(width);
  const safeRatio = clampRatio(ratio, fallbackRatio, MEDIA_MIN_RATIO, MEDIA_MAX_RATIO);
  const height = clamp(
    Math.round(safeWidth / safeRatio),
    MEDIA_MIN_HEIGHT,
    MEDIA_MAX_HEIGHT,
  );
  return {
    width: Math.max(0, Math.min(safeWidth, Math.round(height * safeRatio))),
    height,
  };
}

/**
 * Bounded box for a seeded/missing-media or placeholder card. Width is the
 * available column capped at 260 px; height follows the ratio (clamped both
 * ways) with a 4:3 fallback so Yoga/CSS cannot collapse the card.
 */
export function placeholderCardBox(
  availableWidth: number,
  ratio: number = Number.NaN,
): MediaBox {
  const safeRatio = clampRatio(
    ratio,
    PLACEHOLDER_CARD_FALLBACK_RATIO,
    MEDIA_MIN_RATIO,
    MEDIA_MAX_RATIO,
  );
  const available =
    Number.isFinite(availableWidth) && availableWidth > 0
      ? Math.floor(availableWidth)
      : PLACEHOLDER_CARD_MAX_WIDTH;
  const capped = Math.min(PLACEHOLDER_CARD_MAX_WIDTH, available);
  const width =
    available >= PLACEHOLDER_CARD_MIN_WIDTH
      ? Math.max(PLACEHOLDER_CARD_MIN_WIDTH, capped)
      : Math.max(0, capped);
  const height = clamp(
    Math.round(width / safeRatio),
    PLACEHOLDER_CARD_MIN_HEIGHT,
    PLACEHOLDER_CARD_MAX_HEIGHT,
  );
  return { width, height };
}

/** Sticker box: own ratio, long edge capped at min(148, 34% of screen). */
export function fitStickerBox(screenWidth: number, ratio: number): MediaBox {
  const screen =
    Number.isFinite(screenWidth) && screenWidth > 0 ? screenWidth : 360;
  const max = Math.max(
    STICKER_MIN_SIZE,
    Math.min(STICKER_MAX_SIZE, Math.round(screen * STICKER_SCREEN_SHARE)),
  );
  const safeRatio = clampRatio(ratio, 1, MEDIA_MIN_RATIO, MEDIA_MAX_RATIO);
  if (safeRatio >= 1) {
    return {
      width: max,
      height: Math.max(STICKER_MIN_SIZE, Math.round(max / safeRatio)),
    };
  }
  return {
    width: Math.max(STICKER_MIN_SIZE, Math.round(max * safeRatio)),
    height: max,
  };
}

export interface FileCardLayout extends MediaBox {
  title: string;
  subtitle: string;
  /** Title is one ellipsized line; subtitle wraps up to two lines. */
  titleLines: 1;
  subtitleLines: 0 | 2;
  compact: boolean;
}

/**
 * Compact file/placeholder card: bounded width/height, 4:3 fallback, and copy
 * from `mediaFileCardCopy` (kind label deduped, `0 B` hidden).
 */
export function fileCardLayout(input: {
  media: Pick<MediaRef, "kind" | "file_name" | "size_bytes" | "duration_ms">;
  label: string;
  availableWidth?: number;
  ratio?: number;
  maxWidth?: number;
  minHeight?: number;
  maxHeight?: number;
}): FileCardLayout {
  const maxWidth = Math.max(
    0,
    input.maxWidth !== undefined && Number.isFinite(input.maxWidth)
      ? input.maxWidth
      : FILE_CARD_MAX_WIDTH,
  );
  const minHeight = Math.max(
    0,
    input.minHeight !== undefined && Number.isFinite(input.minHeight)
      ? input.minHeight
      : FILE_CARD_MIN_HEIGHT,
  );
  const maxHeight = Math.max(
    minHeight,
    input.maxHeight !== undefined && Number.isFinite(input.maxHeight)
      ? input.maxHeight
      : FILE_CARD_MAX_HEIGHT,
  );
  const available =
    input.availableWidth !== undefined &&
    Number.isFinite(input.availableWidth) &&
    input.availableWidth > 0
      ? Math.floor(input.availableWidth)
      : maxWidth;
  const width = Math.max(0, Math.min(maxWidth, available));
  const safeRatio = clampRatio(
    input.ratio,
    PLACEHOLDER_CARD_FALLBACK_RATIO,
    MEDIA_MIN_RATIO,
    MEDIA_MAX_RATIO,
  );
  const height = clamp(Math.round(width / safeRatio), minHeight, maxHeight);
  const copy = mediaFileCardCopy(input.media, input.label);
  return {
    width,
    height,
    title: copy.title,
    subtitle: copy.subtitle,
    titleLines: 1,
    subtitleLines: copy.subtitle ? 2 : 0,
    compact: width <= FILE_CARD_MAX_WIDTH,
  };
}
