/**
 * Snap-point math for the bottom sheet.
 *
 * The sheet is a stack of heights (a ratio of the available screen each). A
 * drag moves the height directly; on release the nearest snap wins, unless the
 * drag left the lowest snap far enough behind to count as a dismissal. Keeping
 * this as plain numbers means the decision is testable without a device.
 */

/** Handle-only dragging needs a header to widen the 26px grip into a target. */
export function effectiveHandleOnlyDrag(
  requested: boolean,
  hasHeader: boolean,
): boolean {
  return requested && hasHeader;
}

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
 * height so a quick flick can skip a snap, the way a finger expects. A
 * decisive downward fling closes the sheet from any snap; a slower drag only
 * dismisses when the projected height is more than `dismissDistance` below the
 * lowest snap. That keeps snapping through intermediate points while still
 * letting a normal swipe down dismiss the tall sheet.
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
  // A decisive downward swipe closes the sheet from any snap, not only the
  // lowest one: users expect a swipe down to dismiss, not just collapse.
  const flungClosed = velocityY > dismissVelocity;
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

/**
 * Resists movement past a sheet edge, the way a native scroll view rubs
 * against the end of its content. The result is always smaller than the input
 * and stays within `dimension`, so an over-drag can never teleport the sheet.
 */
export function rubberBand(distance: number, dimension: number): number {
  "worklet";
  const sign = distance < 0 ? -1 : 1;
  const magnitude = Math.abs(distance);
  const limit = Math.max(1, dimension);
  const resisted =
    (1 - 1 / (magnitude * 0.55 / limit + 1)) * limit;
  return sign * resisted;
}
