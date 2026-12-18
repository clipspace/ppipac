/**
 * Zoom and pan math for the full-screen photo viewers.
 *
 * The same functions run in two places: the tests on node, and the gesture
 * worklets on the UI thread. Every function therefore carries the `"worklet"`
 * directive — the shipped behaviour is the tested behaviour, not a re-typed
 * copy of it.
 *
 * Coordinate conventions (this is the whole trick):
 *
 * - `container` is the box the photo is fitted into, in its own coordinates
 *   (top-left origin) — what `onLayout` reports.
 * - `content` is the photo's intrinsic size. The photo is drawn with
 *   `contentFit: contain`, so at 1× it occupies `containSize(container,
 *   content)` and is centred.
 * - `focal` is a touch point in container coordinates, which is exactly what
 *   gesture handlers report as `focalX`/`focalY`.
 * - `translate` is **relative to the container centre**, because a React Native
 *   transform scales around the view's centre. A content point `p` (relative to
 *   the centre) is on screen at `p * scale + translate`.
 */

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** At rest: the whole photo is visible. */
export const ZOOM_MIN = 1;
/** Beyond this a phone photo is just pixels; four is plenty. */
export const ZOOM_MAX = 4;
/** Double tap goes here from 1×, and back to 1× from anywhere above. */
export const ZOOM_DOUBLE_TAP = 2;
/**
 * Floating point drifts off 1 during a pinch (`1.0000000002`), and a photo that
 * is "basically not zoomed" must still pan the viewer, not the picture.
 */
export const ZOOM_REST_EPSILON = 0.01;

/**
 * Clamp a scale to the supported range; nonsense becomes the minimum.
 *
 * The worklet defaults are literals, not `ZOOM_MIN`/`ZOOM_MAX`: the worklets
 * plugin binds closure variables at the top of the function body, after JS has
 * already evaluated parameter defaults, so a module constant in a default
 * throws `Property 'ZOOM_MIN' doesn't exist` on the UI runtime.
 */
export function clampScale(
  scale: number,
  min: number = 1,
  max: number = 4,
): number {
  "worklet";
  const high = max > min ? max : min;
  // NaN has no direction, so it means "no pinch happened"; infinities do.
  if (Number.isNaN(scale)) return min;
  if (scale < min) return min;
  if (scale > high) return high;
  return scale;
}

/** True when the photo is off its resting scale, so pan and taps change job. */
export function isZoomed(scale: number): boolean {
  "worklet";
  // Literals on purpose: keep in sync with ZOOM_MIN / ZOOM_REST_EPSILON.
  return Number.isFinite(scale) && scale > 1 + 0.01;
}

/**
 * A pinch frame only means something with two fingers down. RNGH keeps the
 * pinch active for a moment after one finger lifts and reports a jumping focal
 * point; ignoring those frames keeps the last committed scale and translation
 * instead of snapping the photo to a stale gesture origin.
 */
export function pinchHasTwoPointers(pointerCount: number): boolean {
  "worklet";
  return pointerCount >= 2;
}

/**
 * The photo's drawn size at 1×: `contain` fit inside the container. A missing
 * or degenerate size yields 0, and callers treat that as "not laid out yet".
 */
export function containSize(container: Size, content: Size): Size {
  "worklet";
  const containerWidth = container.width;
  const containerHeight = container.height;
  const contentWidth = content.width;
  const contentHeight = content.height;
  if (
    !(containerWidth > 0) ||
    !(containerHeight > 0) ||
    !(contentWidth > 0) ||
    !(contentHeight > 0)
  ) {
    return { width: 0, height: 0 };
  }
  const ratio = Math.min(
    containerWidth / contentWidth,
    containerHeight / contentHeight,
  );
  return { width: contentWidth * ratio, height: contentHeight * ratio };
}

/**
 * Keep the photo's edges inside the container. A photo that is smaller than the
 * container on an axis cannot be dragged along that axis at all — it stays
 * centred, which is what stops a letterboxed portrait from sliding sideways
 * into a black void.
 */
export function clampTranslation(
  translate: Point,
  scale: number,
  container: Size,
  content: Size,
): Point {
  "worklet";
  const fit = containSize(container, content);
  const zoom = clampScale(scale);
  const maxX = Math.max(0, (fit.width * zoom - container.width) / 2);
  const maxY = Math.max(0, (fit.height * zoom - container.height) / 2);
  const x = Number.isFinite(translate.x) ? translate.x : 0;
  const y = Number.isFinite(translate.y) ? translate.y : 0;
  // `+ 0` turns a clamped `-0` into `0`; a transform style wants neither.
  return {
    x: (x > maxX ? maxX : x < -maxX ? -maxX : x) + 0,
    y: (y > maxY ? maxY : y < -maxY ? -maxY : y) + 0,
  };
}

/**
 * Change the scale while the content point under `focal` stays under `focal`.
 *
 * The content point currently under the finger is `c = (focal - translate) /
 * scale`; after the change it must still be there, so
 * `translate' = focal - scale' * c`, which reduces to the line below.
 *
 * The result is clamped, so a pinch at the edge of the photo will stop the
 * photo rather than keep the finger glued to its pixel — that is intentional:
 * the image never leaves a gap at the edge of the screen.
 */
export function zoomAround(
  scale: number,
  nextScale: number,
  translate: Point,
  focal: Point,
  container: Size,
  content: Size,
): { scale: number; translate: Point } {
  "worklet";
  const from = clampScale(scale);
  const to = clampScale(nextScale);
  const focalX = focal.x - container.width / 2;
  const focalY = focal.y - container.height / 2;
  if (!(from > 0)) {
    return {
      scale: to,
      translate: clampTranslation({ x: 0, y: 0 }, to, container, content),
    };
  }
  const keep = 1 - to / from;
  const moved = {
    x: translate.x + (focalX - translate.x) * keep,
    y: translate.y + (focalY - translate.y) * keep,
  };
  return {
    scale: to,
    translate: clampTranslation(moved, to, container, content),
  };
}

/**
 * A pinch frame: `gestureScale` is the cumulative scale from the fingers.
 *
 * Both fingers also translate the focal point. Keeping the content point that
 * was under `startFocal` at the start of the pinch under the *current* `focal`
 * gives
 *
 *   translate' = focal - (scale' / startScale) * (startFocal - startTranslate)
 *
 * so moving both fingers right moves the photo right by the same distance at
 * any zoom level and even while the pinch scale is still changing. (Using the
 * current focal as the old anchor multiplied that travel by `1 - scale'/scale`
 * — zero at constant zoom, and the opposite sign while zooming in.) `startFocal`
 * defaults to `focal` for callers that model a stationary pinch focal point.
 */
export function pinchTarget(
  startScale: number,
  gestureScale: number,
  startTranslate: Point,
  focal: Point,
  container: Size,
  content: Size,
  startFocal?: Point,
): { scale: number; translate: Point } {
  "worklet";
  const from = clampScale(startScale);
  const to = clampScale(startScale * gestureScale);
  if (!(from > 0)) {
    return {
      scale: to,
      translate: clampTranslation({ x: 0, y: 0 }, to, container, content),
    };
  }
  const origin = startFocal ?? focal;
  const ratio = to / from;
  const focalX = focal.x - container.width / 2;
  const focalY = focal.y - container.height / 2;
  const originX = origin.x - container.width / 2;
  const originY = origin.y - container.height / 2;
  const moved = {
    x: focalX - ratio * (originX - startTranslate.x),
    y: focalY - ratio * (originY - startTranslate.y),
  };
  return {
    scale: to,
    translate: clampTranslation(moved, to, container, content),
  };
}

/**
 * Double tap toggles: zoomed → rest (centred, so nothing hides in a corner),
 * at rest → 2× towards the tap, so the detail that was tapped grows under the
 * finger instead of the middle of the frame moving in.
 */
export function doubleTapTarget(
  scale: number,
  translate: Point,
  focal: Point,
  container: Size,
  content: Size,
): { scale: number; translate: Point } {
  "worklet";
  if (isZoomed(scale)) {
    return { scale: 1, translate: { x: 0, y: 0 } };
  }
  return zoomAround(
    clampScale(scale),
    2,
    translate,
    focal,
    container,
    content,
  );
}

/** A pan frame: move from where the drag started, then clamp to the edges. */
export function panTarget(
  startTranslate: Point,
  delta: Point,
  scale: number,
  container: Size,
  content: Size,
): Point {
  "worklet";
  return clampTranslation(
    { x: startTranslate.x + delta.x, y: startTranslate.y + delta.y },
    scale,
    container,
    content,
  );
}
