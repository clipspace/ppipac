/**
 * Pure geometry and display helpers for the full-screen feed reels pager.
 *
 * Kept renderer-free so paging math, active-index rounding and caption
 * overflow can be unit tested without React Native or a device.
 */

/** A reel becomes active when at least this much of it is on screen. */
export const REEL_VIEWABILITY_PERCENT = 60;

/** Reels prepared ahead of the active page (bounded decoder/cache work). */
export const REEL_PRELOAD_AHEAD = 5;
/** Reels kept prepared behind the active page. */
export const REEL_PRELOAD_BEHIND = 1;
/** Fetch the next page once this many reels or fewer remain ahead. */
export const REEL_LOAD_MORE_AHEAD = 5;

/** Collapsed caption line count before offering "See more". */
export const REEL_CAPTION_COLLAPSED_LINES = 3;

/** Right action rail geometry shared by the overlay styles and tests. */
export const REEL_RAIL_RIGHT = 10;
export const REEL_RAIL_WIDTH = 52;
/** Gap kept between the bottom-left copy block and the right rail. */
export const REEL_RAIL_GAP = 12;
export const REEL_BOTTOM_INFO_INSET = 14;
/** Distance from the screen's right edge to the bottom-left copy block. */
export const REEL_BOTTOM_INFO_RIGHT =
  REEL_RAIL_RIGHT + REEL_RAIL_WIDTH + REEL_RAIL_GAP;

/** Width available to the author/meta/caption block beside the rail. */
export function reelBottomInfoWidth(screenWidth: number): number {
  if (!Number.isFinite(screenWidth) || screenWidth <= 0) return 0;
  return Math.max(0, screenWidth - REEL_BOTTOM_INFO_INSET - REEL_BOTTOM_INFO_RIGHT);
}

/**
 * Stacked translucent black bands approximating a gradient scrim. Alpha rises
 * from the top (faint) to the bottom of the bottom scrim; the top scrim fades
 * downward away from the status bar.
 */
export const REEL_TOP_SCRIM_ALPHAS = [
  0.4, 0.32, 0.24, 0.16, 0.08, 0.03,
] as const;
export const REEL_BOTTOM_SCRIM_ALPHAS = [
  0.04, 0.06, 0.09, 0.12, 0.15, 0.19, 0.24, 0.31, 0.41, 0.55,
] as const;
/** Height of one bottom-scrim band; ten bands cover the lower ~280 dp. */
export const REEL_BOTTOM_SCRIM_BAND_HEIGHT = 28;

/** Long captions always offer expansion, even on one or two lines. */
export const REEL_CAPTION_TOGGLE_CHARS = 90;

/** Conservative estimate of characters per visual line on a phone rail. */
export const REEL_CAPTION_CHARS_PER_LINE = 28;

/**
 * Coarse wide-glyph check (CJK, Hangul, full-width forms) used for caption
 * wrapping; a wide glyph takes roughly two Latin columns.
 */
const REEL_CAPTION_WIDE_GLYPH =
  /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/;

/** Clamp a reel index into `0..count-1`; any non-finite input becomes 0. */
export function clampReelIndex(index: number, count: number): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  const max = Math.floor(count) - 1;
  if (max <= 0) return 0;
  return Math.max(0, Math.min(max, Math.floor(index)));
}

/** Scroll offset of one full-page reel, optionally clamped to a list count. */
export function reelPageOffset(
  index: number,
  pageHeight: number,
  count?: number,
): number {
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) return 0;
  const safeIndex =
    count === undefined
      ? Math.max(0, Math.floor(Number.isFinite(index) ? index : 0))
      : clampReelIndex(index, count);
  return safeIndex * pageHeight;
}

/**
 * Indexes to keep prepared around the active reel: one behind and up to five
 * ahead, clamped to the loaded list. Ascending and empty for an empty list.
 */
export function reelPreloadRange(activeIndex: number, count: number): number[] {
  if (!Number.isFinite(count) || count <= 0) return [];
  const total = Math.floor(count);
  if (total <= 0) return [];
  const active = clampReelIndex(activeIndex, total);
  const start = Math.max(0, active - REEL_PRELOAD_BEHIND);
  const end = Math.min(total - 1, active + REEL_PRELOAD_AHEAD);
  const indices: number[] = [];
  for (let index = start; index <= end; index += 1) indices.push(index);
  return indices;
}

/**
 * Whether the pager should request the next page now so the five-ahead
 * preparation window stays filled. Busy/error/no-more/empty states never
 * trigger a fetch.
 */
export function shouldLoadMoreReels(
  activeIndex: number,
  count: number,
  hasMore: boolean,
  busy: boolean,
): boolean {
  if (!hasMore || busy) return false;
  if (!Number.isFinite(count) || count <= 0) return false;
  const total = Math.floor(count);
  if (total <= 0) return false;
  const active = clampReelIndex(activeIndex, total);
  const remaining = total - 1 - active;
  return remaining <= REEL_LOAD_MORE_AHEAD;
}

/** Round a long scroll offset to the nearest reel index, clamped to the list. */
export function reelIndexAtOffset(
  offsetY: number,
  pageHeight: number,
  count: number,
): number {
  if (!Number.isFinite(count) || count <= 0) return 0;
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) return 0;
  const raw = Number.isFinite(offsetY) ? offsetY / pageHeight : 0;
  return clampReelIndex(Math.round(raw), count);
}

/**
 * Whether the caption needs an expand affordance. Long text or more than
 * `maxLines` hard line breaks get one; short captions stay clean. Wide glyphs
 * (CJK, Hangul and full-width forms) count double so they wrap realistically.
 */
export function shouldShowReelCaptionToggle(
  caption: string,
  maxLines: number = REEL_CAPTION_COLLAPSED_LINES,
): boolean {
  const clean = caption.trim();
  if (!clean) return false;
  if (clean.length > REEL_CAPTION_TOGGLE_CHARS) return true;
  const limit = Math.max(1, maxLines);
  const rawLines = clean.split(/\r?\n/).filter((line) => line.trim() !== "");
  let visualLines = 0;
  for (const line of rawLines) {
    const trimmed = line.trim();
    let units = 0;
    for (const glyph of trimmed) {
      units += REEL_CAPTION_WIDE_GLYPH.test(glyph) ? 2 : 1;
    }
    visualLines += Math.max(
      1,
      Math.ceil(units / REEL_CAPTION_CHARS_PER_LINE),
    );
  }
  return visualLines > limit;
}
