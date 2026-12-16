/**
 * Snap-point math for the bottom sheet.
 *
 * The sheet is a stack of heights (a ratio of the available screen each). A
 * drag moves the height directly; on release the nearest snap wins, unless the
 * drag left the lowest snap far enough behind to count as a dismissal. Keeping
 * this as plain numbers means the decision is testable without a device.
 */

/** Ratios become ascending pixel heights; duplicates and junk are dropped. */
export function snapPixelHeights(
  availableHeight: number,
  ratios: readonly number[],
): number[] {
  const seen = new Set<number>();
  const heights: number[] = [];
  for (const ratio of ratios) {
    if (!Number.isFinite(ratio)) continue;
    // A snap below 5% of the screen is a sliver, not a sheet state.
    const clamped = Math.min(1, Math.max(0.05, ratio));
    const height = Math.round(availableHeight * clamped);
    if (seen.has(height)) continue;
    seen.add(height);
    heights.push(height);
  }
  return heights.sort((a, b) => a - b);
}

/**
 * The snap the sheet opens on: the requested index clamped to real points.
 *
 * The result is a fixed point of `resolveSnapRelease` (releasing at that exact
 * height settles back on the same index), so opening never starts an
 * oscillation between two neighbouring snaps.
 */
export function resolveOpenIndex(
  heights: readonly number[],
  requested: number,
): number {
  if (heights.length === 0) return 0;
  const index = Number.isFinite(requested) ? Math.trunc(requested) : 0;
  return Math.min(Math.max(index, 0), heights.length - 1);
}

/**
 * Where a released drag lands: an index into `heights`, or -1 to dismiss.
 *
 * `velocityY` is positive when the finger moves down. It is projected into a
 * height so a quick flick can skip a snap, the way a finger expects. The sheet
 * only dismisses when the projected height is more than `dismissDistance`
 * below the lowest snap (or it is flung down from that lowest snap), so a drag
 * from a higher snap collapses first and closes on a second pass.
 */
export function resolveSnapRelease({
  heights,
  height,
  velocityY,
  dismissDistance = 96,
  dismissVelocity = 900,
  projection = 0.12,
}: {
  heights: readonly number[];
  height: number;
  velocityY: number;
  dismissDistance?: number;
  dismissVelocity?: number;
  projection?: number;
}): number {
  "worklet";
  if (heights.length === 0) return -1;
  const lowest = heights[0] ?? 0;
  // A downward fling shortens the sheet, an upward fling lengthens it.
  const projected = height - velocityY * projection;
  const leaving = projected < lowest - dismissDistance;
  const flungClosed = velocityY > dismissVelocity && height <= lowest + 1;
  if (leaving || flungClosed) return -1;

  let best = 0;
  let bestDistance = Math.abs((heights[0] ?? 0) - projected);
  for (let index = 1; index < heights.length; index += 1) {
    const candidate = heights[index] ?? 0;
    const distance = Math.abs(candidate - projected);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  }
  return best;
}
