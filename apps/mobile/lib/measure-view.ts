import type { FlyingLikeRect } from "./flying-like";

/** Something with React Native's `measureInWindow`, e.g. a View ref. */
export type Measurable = {
  measureInWindow?: (
    callback: (x: number, y: number, width: number, height: number) => void,
  ) => void;
} | null | undefined;

/**
 * Measure a view in window coordinates (the same space as `pageX` / `pageY`).
 *
 * Callers must pass `collapsable={false}` on the measured View, otherwise
 * Android / Fabric may flatten it away and the callback reports zeros. An
 * unmounted, flattened or not-yet-laid-out view resolves to `null`.
 */
export function measureViewInWindow(
  view: Measurable,
  onMeasured: (rect: FlyingLikeRect | null) => void,
): void {
  if (!view || typeof view.measureInWindow !== "function") {
    onMeasured(null);
    return;
  }
  try {
    view.measureInWindow((x, y, width, height) => {
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        !Number.isFinite(width) ||
        !Number.isFinite(height) ||
        width <= 0 ||
        height <= 0
      ) {
        onMeasured(null);
        return;
      }
      onMeasured({ x, y, width, height });
    });
  } catch {
    onMeasured(null);
  }
}
