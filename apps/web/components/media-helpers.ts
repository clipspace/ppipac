import type { MediaRef } from "@ppipac/contracts";

import type { TranslationKey } from "@/lib/i18n";
import {
  isPlaceholderMedia as sharedIsPlaceholderMedia,
  mediaFileCardCopy as sharedMediaFileCardCopy,
  resolveDownloadFileName,
} from "@/lib/media";
import {
  MEDIA_MAX_HEIGHT,
  MEDIA_MAX_RATIO,
  MEDIA_MAX_WIDTH as SHARED_MEDIA_MAX_WIDTH,
  MEDIA_MIN_HEIGHT,
  MEDIA_MIN_RATIO,
  PLACEHOLDER_CARD_FALLBACK_RATIO,
  PLACEHOLDER_CARD_MAX_HEIGHT,
  PLACEHOLDER_CARD_MIN_HEIGHT,
  PLACEHOLDER_CARD_MAX_WIDTH,
  clampRatio as clampSharedRatio,
  fitMediaBox as fitSharedMediaBox,
  placeholderCardBox as sharedPlaceholderCardBox,
} from "@/lib/media-layout";

/** The shared mobile-parity layout constants re-exported for media cards. */
export const MEDIA_MAX_WIDTH = SHARED_MEDIA_MAX_WIDTH;
export { MEDIA_MIN_HEIGHT, MEDIA_MAX_HEIGHT };
export const MEDIA_RATIO_MIN = MEDIA_MIN_RATIO;
export const MEDIA_RATIO_MAX = MEDIA_MAX_RATIO;
export {
  PLACEHOLDER_CARD_MAX_WIDTH,
  PLACEHOLDER_CARD_MIN_HEIGHT,
  PLACEHOLDER_CARD_MAX_HEIGHT,
  PLACEHOLDER_CARD_FALLBACK_RATIO,
};
export const PLACEHOLDER_RATIO_MIN = MEDIA_MIN_RATIO;
export const PLACEHOLDER_RATIO_MAX = MEDIA_MAX_RATIO;

export interface MediaBox {
  width: number;
  height: number;
  ratio: number;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/** Clamp a media aspect ratio, falling back when the payload has none. */
export function clampRatio(
  ratio: number,
  fallback: number = PLACEHOLDER_CARD_FALLBACK_RATIO,
  min: number = PLACEHOLDER_RATIO_MIN,
  max: number = PLACEHOLDER_RATIO_MAX,
): number {
  return clampSharedRatio(ratio, fallback, min, max);
}

/** A notification seed without a real server id is display-only. */
export const isPlaceholderMedia = sharedIsPlaceholderMedia;

export function mediaAspectRatio(
  media: Pick<MediaRef, "width" | "height"> | null | undefined,
  fallback: number = PLACEHOLDER_CARD_FALLBACK_RATIO,
  min: number = MEDIA_RATIO_MIN,
  max: number = MEDIA_RATIO_MAX,
): number {
  const width = media?.width ?? 0;
  const height = media?.height ?? 0;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return clampRatio(fallback, fallback, min, max);
  }
  return clampRatio(width / height, fallback, min, max);
}

/**
 * Fit a media ratio inside the bubble column without cropping: cap the height
 * first, then let the width shrink to keep the ratio (web `lib/media-layout`,
 * mirroring mobile `fitMediaBox`), plus the clamped ratio for CSS.
 */
export function fitMediaBox(
  availableWidth: number,
  ratio: number,
  fallbackRatio: number = 1,
): MediaBox {
  const safeRatio = clampSharedRatio(
    ratio,
    fallbackRatio,
    MEDIA_RATIO_MIN,
    MEDIA_RATIO_MAX,
  );
  const box = fitSharedMediaBox(availableWidth, safeRatio, fallbackRatio);
  return { width: box.width, height: box.height, ratio: safeRatio };
}

/**
 * Bounded card box for placeholder/missing/failed media: width capped at 260,
 * height follows a clamped ratio with a 4:3 fallback and a readable minimum.
 */
export function placeholderCardBox(
  availableWidth: number,
  ratio: number = Number.NaN,
): MediaBox {
  const box = sharedPlaceholderCardBox(availableWidth, ratio);
  const safeRatio =
    box.height > 0 ? box.width / box.height : PLACEHOLDER_CARD_FALLBACK_RATIO;
  return { width: box.width, height: box.height, ratio: safeRatio };
}

/** Title/subtitle for a file card (deduped label, hidden 0 B). */
export const mediaFileCardCopy = sharedMediaFileCardCopy;

export function mediaKindText(kind: MediaRef["kind"]): string {
  switch (kind) {
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "audio":
      return "Voice message";
    case "document":
      return "Document";
    case "sticker":
      return "Sticker";
  }
}

/** Localized failure key for a media kind, shared by bubble and viewer. */
export function mediaErrorCopyKey(kind?: string | null): TranslationKey {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "video":
      return "media.videoLoadFailed";
    case "audio":
    case "voice":
      return "media.voiceLoadFailed";
    case "sticker":
      return "media.stickerLoadFailed";
    case "document":
    case "file":
      return "media.fileOpenFailed";
    default:
      return "media.loadFailed";
  }
}

/**
 * Shared blob download helper: one temporary object URL, removed after the
 * browser has started the save.
 */
export function triggerDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

/** Friendly fallback copy for failed media — never raw API/technical errors. */
export function friendlyMediaErrorCopy(kind?: string | null): string {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "video":
      return "The video could not be loaded.";
    case "audio":
    case "voice":
      return "The voice note could not be loaded.";
    case "sticker":
      return "The sticker could not be loaded.";
    case "image":
    case "photo":
      return "The photo could not be loaded.";
    case "document":
    case "file":
      return "The file could not be opened.";
    default:
      return "The media could not be loaded.";
  }
}

/** Playback clock, e.g. `1:05`. Invalid durations read as 0:00. */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

/** A download name with an extension even when the bridge sent no file_name. */
export function downloadFileName(
  media: Pick<MediaRef, "id" | "kind" | "file_name" | "mime_type">,
): string {
  return resolveDownloadFileName(media);
}

/**
 * A stable pseudo-waveform from a media id (mobile `waveformBars`). It is a
 * visual rhythm, not a claim about the audio samples; real peaks win if given.
 */
export function waveformBars(seed: string, count = 24): number[] {
  let hash = 2_166_136_261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  const bars: number[] = [];
  let state = hash >>> 0;
  for (let index = 0; index < count; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const value = (state % 1_000) / 1_000;
    bars.push(0.18 + value * 0.82);
  }
  return bars;
}

export function mediaWaveform(
  media: Pick<MediaRef, "id" | "waveform"> | null | undefined,
  count = 24,
): number[] {
  const peaks = media?.waveform;
  if (Array.isArray(peaks) && peaks.length > 0) {
    const valid = peaks.filter((value) => Number.isFinite(value));
    if (valid.length > 0) {
      return valid.slice(0, count).map((value) => {
        const normalized = value > 1 ? value / 100 : value;
        return clampNumber(normalized, 0.08, 1);
      });
    }
  }
  return waveformBars(media?.id ?? "voice-message", count);
}
