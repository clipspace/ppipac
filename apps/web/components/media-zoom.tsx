"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
} from "react";

interface Size {
  width: number;
  height: number;
}

interface Point {
  x: number;
  y: number;
}

const ZOOM_MIN = 1;
const ZOOM_MAX = 4;
const ZOOM_DOUBLE = 2;
const ZOOM_EPSILON = 0.01;
const SWIPE_COMMIT_DISTANCE = 48;
const DISMISS_DISTANCE = 96;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_DISTANCE = 32;
/** Wait slightly longer than the double-tap window before firing a single tap. */
const TAP_DELAY_MS = DOUBLE_TAP_MS + 20;

function clampScale(scale: number): number {
  if (Number.isNaN(scale)) return ZOOM_MIN;
  if (scale < ZOOM_MIN) return ZOOM_MIN;
  if (scale > ZOOM_MAX) return ZOOM_MAX;
  return scale;
}

function isZoomedScale(scale: number): boolean {
  return Number.isFinite(scale) && scale > ZOOM_MIN + ZOOM_EPSILON;
}

/** The photo's drawn size at 1x: contain fit inside the container. */
function containSize(container: Size, content: Size): Size {
  if (
    !(container.width > 0) ||
    !(container.height > 0) ||
    !(content.width > 0) ||
    !(content.height > 0)
  ) {
    return { width: 0, height: 0 };
  }
  const ratio = Math.min(
    container.width / content.width,
    container.height / content.height,
  );
  return { width: content.width * ratio, height: content.height * ratio };
}

/** Keep the drawn photo's edges inside the container while zoomed. */
function clampTranslation(
  translate: Point,
  scale: number,
  container: Size,
  content: Size,
): Point {
  const fit = containSize(container, content);
  const zoom = clampScale(scale);
  const maxX = Math.max(0, (fit.width * zoom - container.width) / 2);
  const maxY = Math.max(0, (fit.height * zoom - container.height) / 2);
  const x = Number.isFinite(translate.x) ? translate.x : 0;
  const y = Number.isFinite(translate.y) ? translate.y : 0;
  return {
    x: Math.min(maxX, Math.max(-maxX, x)) + 0,
    y: Math.min(maxY, Math.max(-maxY, y)) + 0,
  };
}

/** Change scale while keeping the content point under `focal` fixed. */
function zoomAround(
  scale: number,
  nextScale: number,
  translate: Point,
  focal: Point,
  container: Size,
  content: Size,
): { scale: number; translate: Point } {
  const from = clampScale(scale);
  const to = clampScale(nextScale);
  if (!(from > 0)) {
    return {
      scale: to,
      translate: clampTranslation({ x: 0, y: 0 }, to, container, content),
    };
  }
  const keep = 1 - to / from;
  const moved = {
    x: translate.x + (focal.x - translate.x) * keep,
    y: translate.y + (focal.y - translate.y) * keep,
  };
  return {
    scale: to,
    translate: clampTranslation(moved, to, container, content),
  };
}

function doubleTapTarget(
  scale: number,
  translate: Point,
  focal: Point,
  container: Size,
  content: Size,
): { scale: number; translate: Point } {
  if (isZoomedScale(scale)) {
    return { scale: 1, translate: { x: 0, y: 0 } };
  }
  return zoomAround(clampScale(scale), ZOOM_DOUBLE, translate, focal, container, content);
}

export interface MediaZoomHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  reset: () => void;
}

interface MediaZoomableImageProps {
  src: string;
  alt: string;
  intrinsicWidth?: number | null;
  intrinsicHeight?: number | null;
  /** Changing this returns the photo to 1x (pass the media id). */
  resetKey?: string | number;
  onZoomChange?: (zoomed: boolean) => void;
  /** Fires after a single tap, once a possible double tap has been ruled out. */
  onTap?: () => void;
  onSwipe?: (direction: "previous" | "next") => void;
  onDismiss?: () => void;
  swipeEnabled?: boolean;
  hasPrevious?: boolean;
  hasNext?: boolean;
}

interface Transform {
  scale: number;
  x: number;
  y: number;
}

interface SingleGesture {
  pointerId: number;
  startX: number;
  startY: number;
  startTranslate: Point;
  moved: boolean;
  mode: "pan" | "swipe";
}

interface PinchGesture {
  startDistance: number;
  startScale: number;
  startTranslate: Point;
  startFocal: Point;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Web photo zoom/pan: double-tap/double-click zoom, pinch, drag while zoomed,
 * wheel zoom and swipe navigation. Transforms are GPU-composited only
 * (translate3d + scale) and never animate layout.
 */
export const MediaZoomableImage = forwardRef<MediaZoomHandle, MediaZoomableImageProps>(
  function MediaZoomableImage(
    {
      src,
      alt,
      intrinsicWidth = null,
      intrinsicHeight = null,
      resetKey,
      onZoomChange,
      onTap,
      onSwipe,
      onDismiss,
      swipeEnabled = false,
      hasPrevious = false,
      hasNext = false,
    },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
    const [natural, setNatural] = useState<Size | null>(null);
    const [transform, setTransform] = useState<Transform>({ scale: 1, x: 0, y: 0 });
    const [interacting, setInteracting] = useState(false);
    const [reducedMotion, setReducedMotion] = useState(false);

    useEffect(() => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return;
      }
      const query = window.matchMedia("(prefers-reduced-motion: reduce)");
      const update = () => setReducedMotion(query.matches);
      update();
      query.addEventListener?.("change", update);
      return () => query.removeEventListener?.("change", update);
    }, []);

    const containerSizeRef = useRef<Size>({ width: 0, height: 0 });
    const naturalRef = useRef<Size | null>(null);
    const intrinsicRef = useRef<Size>({
      width: intrinsicWidth ?? 0,
      height: intrinsicHeight ?? 0,
    });
    intrinsicRef.current = {
      width: intrinsicWidth ?? 0,
      height: intrinsicHeight ?? 0,
    };
    const transformRef = useRef<Transform>({ scale: 1, x: 0, y: 0 });
    const zoomedRef = useRef(false);
    const pointersRef = useRef<Map<number, Point>>(new Map());
    const rectRef = useRef<DOMRect | null>(null);
    const singleGestureRef = useRef<SingleGesture | null>(null);
    const pinchGestureRef = useRef<PinchGesture | null>(null);
    const pinchedRef = useRef(false);
    const tapTimerRef = useRef<number | null>(null);
    const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);

    const onZoomChangeRef = useRef(onZoomChange);
    onZoomChangeRef.current = onZoomChange;
    const onTapRef = useRef(onTap);
    onTapRef.current = onTap;
    const onSwipeRef = useRef(onSwipe);
    onSwipeRef.current = onSwipe;
    const onDismissRef = useRef(onDismiss);
    onDismissRef.current = onDismiss;
    const swipeEnabledRef = useRef(swipeEnabled);
    swipeEnabledRef.current = swipeEnabled;
    const hasPreviousRef = useRef(hasPrevious);
    hasPreviousRef.current = hasPrevious;
    const hasNextRef = useRef(hasNext);
    hasNextRef.current = hasNext;

    const currentContent = useCallback((): Size => {
      const loaded = naturalRef.current;
      if (loaded && loaded.width > 0 && loaded.height > 0) return loaded;
      const intrinsic = intrinsicRef.current;
      if (intrinsic.width > 0 && intrinsic.height > 0) return intrinsic;
      return containerSizeRef.current;
    }, []);

    const cancelTapTimer = useCallback(() => {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
    }, []);

    const commit = useCallback(
      (next: Transform, active?: boolean) => {
        transformRef.current = next;
        setTransform(next);
        if (active !== undefined) setInteracting(active);
        const zoomed = isZoomedScale(next.scale);
        if (zoomed !== zoomedRef.current) {
          zoomedRef.current = zoomed;
          onZoomChangeRef.current?.(zoomed);
        }
      },
      [],
    );

    useEffect(() => {
      const node = containerRef.current;
      if (!node) return;
      const measure = () => {
        const rect = node.getBoundingClientRect();
        const size = { width: rect.width, height: rect.height };
        containerSizeRef.current = size;
        setContainer(size);
      };
      measure();
      if (typeof ResizeObserver === "undefined") {
        window.addEventListener("resize", measure);
        return () => window.removeEventListener("resize", measure);
      }
      const observer = new ResizeObserver(measure);
      observer.observe(node);
      return () => observer.disconnect();
    }, []);

    // Reset when a different photo opens.
    useEffect(() => {
      cancelTapTimer();
      lastTapRef.current = null;
      singleGestureRef.current = null;
      pinchGestureRef.current = null;
      pointersRef.current.clear();
      pinchedRef.current = false;
      const node = containerRef.current;
      if (node) node.scrollTop = 0;
      commit({ scale: 1, x: 0, y: 0 }, false);
    }, [cancelTapTimer, commit, resetKey, src]);

    // Keep a zoomed photo inside the frame when the viewport resizes.
    useEffect(() => {
      const current = transformRef.current;
      if (!isZoomedScale(current.scale)) return;
      const clamped = clampTranslation(
        { x: current.x, y: current.y },
        current.scale,
        container,
        currentContent(),
      );
      if (clamped.x !== current.x || clamped.y !== current.y) {
        commit({ scale: current.scale, x: clamped.x, y: clamped.y });
      }
    }, [commit, container, natural, currentContent]);

    useEffect(() => cancelTapTimer, [cancelTapTimer]);

    // Wheel zoom is attached natively so the page does not scroll behind it.
    useEffect(() => {
      const node = containerRef.current;
      if (!node) return;
      const onWheel = (event: WheelEvent) => {
        if (Math.abs(event.deltaY) < 1 && Math.abs(event.deltaX) < 1) return;
        event.preventDefault();
        const rect = node.getBoundingClientRect();
        const focal = {
          x: event.clientX - rect.left - rect.width / 2,
          y: event.clientY - rect.top - rect.height / 2,
        };
        const current = transformRef.current;
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
        const nextScale = clampScale(current.scale * factor);
        if (Math.abs(nextScale - current.scale) < 0.001) return;
        const result = zoomAround(
          current.scale,
          nextScale,
          { x: current.x, y: current.y },
          focal,
          containerSizeRef.current,
          currentContent(),
        );
        commit(
          { scale: result.scale, x: result.translate.x, y: result.translate.y },
          false,
        );
      };
      node.addEventListener("wheel", onWheel, { passive: false });
      return () => node.removeEventListener("wheel", onWheel);
    }, [commit, currentContent]);

    useImperativeHandle(
      ref,
      () => ({
        zoomIn() {
          const current = transformRef.current;
          const nextScale = clampScale(current.scale * 1.5);
          const result = zoomAround(
            current.scale,
            nextScale,
            { x: current.x, y: current.y },
            { x: 0, y: 0 },
            containerSizeRef.current,
            currentContent(),
          );
          commit(
            { scale: result.scale, x: result.translate.x, y: result.translate.y },
            false,
          );
        },
        zoomOut() {
          const current = transformRef.current;
          const nextScale = Math.max(ZOOM_MIN, current.scale / 1.5);
          if (nextScale <= ZOOM_MIN + ZOOM_EPSILON) {
            commit({ scale: 1, x: 0, y: 0 }, false);
            return;
          }
          const result = zoomAround(
            current.scale,
            nextScale,
            { x: current.x, y: current.y },
            { x: 0, y: 0 },
            containerSizeRef.current,
            currentContent(),
          );
          commit(
            { scale: result.scale, x: result.translate.x, y: result.translate.y },
            false,
          );
        },
        reset() {
          commit({ scale: 1, x: 0, y: 0 }, false);
        },
      }),
      [commit, currentContent],
    );

    function centeredLocal(clientX: number, clientY: number): Point {
      const rect = rectRef.current ?? containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: clientX - rect.left - rect.width / 2,
        y: clientY - rect.top - rect.height / 2,
      };
    }

    function handleTapRelease(clientX: number, clientY: number) {
      const now = Date.now();
      const previous = lastTapRef.current;
      if (
        previous &&
        now - previous.time < DOUBLE_TAP_MS &&
        Math.hypot(clientX - previous.x, clientY - previous.y) < DOUBLE_TAP_DISTANCE
      ) {
        cancelTapTimer();
        lastTapRef.current = null;
        const focal = centeredLocal(clientX, clientY);
        const current = transformRef.current;
        const target = doubleTapTarget(
          current.scale,
          { x: current.x, y: current.y },
          focal,
          containerSizeRef.current,
          currentContent(),
        );
        commit(
          { scale: target.scale, x: target.translate.x, y: target.translate.y },
          false,
        );
        return;
      }
      lastTapRef.current = { time: now, x: clientX, y: clientY };
      cancelTapTimer();
      tapTimerRef.current = window.setTimeout(() => {
        tapTimerRef.current = null;
        lastTapRef.current = null;
        onTapRef.current?.();
      }, TAP_DELAY_MS);
    }

    function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const node = containerRef.current;
      if (!node) return;
      rectRef.current = node.getBoundingClientRect();
      try {
        node.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best effort.
      }
      const rect = rectRef.current;
      pointersRef.current.set(event.pointerId, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
      cancelTapTimer();

      if (pointersRef.current.size === 1) {
        const current = transformRef.current;
        singleGestureRef.current = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          startTranslate: { x: current.x, y: current.y },
          moved: false,
          mode: isZoomedScale(current.scale) ? "pan" : "swipe",
        };
        pinchedRef.current = false;
      } else if (pointersRef.current.size === 2) {
        const points = Array.from(pointersRef.current.values());
        const first = points[0];
        const second = points[1];
        if (!first || !second) return;
        const current = transformRef.current;
        const focus = midpoint(first, second);
        pinchGestureRef.current = {
          startDistance: Math.max(1, distance(first, second)),
          startScale: current.scale,
          startTranslate: { x: current.x, y: current.y },
          startFocal: {
            x: focus.x - rect.width / 2,
            y: focus.y - rect.height / 2,
          },
        };
        pinchedRef.current = true;
        singleGestureRef.current = null;
        lastTapRef.current = null;
        cancelTapTimer();
        setInteracting(true);
      }
    }

    function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
      const node = containerRef.current;
      if (!node || !pointersRef.current.has(event.pointerId)) return;
      const rect = rectRef.current ?? node.getBoundingClientRect();
      pointersRef.current.set(event.pointerId, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });

      if (pointersRef.current.size >= 2 && pinchGestureRef.current) {
        const points = Array.from(pointersRef.current.values());
        const first = points[0];
        const second = points[1];
        if (!first || !second) return;
        const pinch = pinchGestureRef.current;
        const nextDistance = Math.max(1, distance(first, second));
        const nextScale = clampScale(
          pinch.startScale * (nextDistance / pinch.startDistance),
        );
        const ratio = nextScale / pinch.startScale;
        const focus = midpoint(first, second);
        const focal = {
          x: focus.x - rect.width / 2,
          y: focus.y - rect.height / 2,
        };
        const moved = {
          x: focal.x - ratio * (pinch.startFocal.x - pinch.startTranslate.x),
          y: focal.y - ratio * (pinch.startFocal.y - pinch.startTranslate.y),
        };
        const clamped = clampTranslation(
          moved,
          nextScale,
          containerSizeRef.current,
          currentContent(),
        );
        commit({ scale: nextScale, x: clamped.x, y: clamped.y }, true);
        return;
      }

      const gesture = singleGestureRef.current;
      if (!gesture || gesture.pointerId !== event.pointerId) return;
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (Math.hypot(dx, dy) > 6) {
        if (!gesture.moved) {
          // A drag or swipe is not a tap: drop any half-finished double tap.
          lastTapRef.current = null;
          cancelTapTimer();
        }
        gesture.moved = true;
      }
      if (gesture.mode === "pan" && isZoomedScale(transformRef.current.scale)) {
        const clamped = clampTranslation(
          { x: gesture.startTranslate.x + dx, y: gesture.startTranslate.y + dy },
          transformRef.current.scale,
          containerSizeRef.current,
          currentContent(),
        );
        commit(
          { scale: transformRef.current.scale, x: clamped.x, y: clamped.y },
          true,
        );
      }
    }

    function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
      const node = containerRef.current;
      if (!pointersRef.current.has(event.pointerId)) return;
      pointersRef.current.delete(event.pointerId);
      try {
        node?.releasePointerCapture(event.pointerId);
      } catch {
        // Already released.
      }

      if (pointersRef.current.size === 1 && pinchedRef.current) {
        // One finger lifted after a pinch: the remaining finger must not tap.
        singleGestureRef.current = null;
        return;
      }

      if (pointersRef.current.size > 0) return;

      const wasPinched = pinchedRef.current;
      pinchedRef.current = false;
      pinchGestureRef.current = null;
      const gesture = singleGestureRef.current;
      singleGestureRef.current = null;
      setInteracting(false);

      if (wasPinched || !gesture) return;
      if (event.type === "pointercancel") {
        lastTapRef.current = null;
        return;
      }

      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;

      if (gesture.mode === "pan" && isZoomedScale(transformRef.current.scale)) {
        if (!gesture.moved) handleTapRelease(event.clientX, event.clientY);
        return;
      }

      if (gesture.moved) {
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (
          swipeEnabledRef.current &&
          absX > SWIPE_COMMIT_DISTANCE &&
          absX > absY
        ) {
          if (dx < 0 && hasNextRef.current) {
            onSwipeRef.current?.("next");
          } else if (dx > 0 && hasPreviousRef.current) {
            onSwipeRef.current?.("previous");
          }
          return;
        }
        if (absY > DISMISS_DISTANCE && absY > absX) {
          onDismissRef.current?.();
        }
        return;
      }

      handleTapRelease(event.clientX, event.clientY);
    }

    function onImageLoad(event: SyntheticEvent<HTMLImageElement>) {
      const image = event.currentTarget;
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        const size = { width: image.naturalWidth, height: image.naturalHeight };
        naturalRef.current = size;
        setNatural(size);
      }
    }

    const zoomed = isZoomedScale(transform.scale);
    return (
      <div
        ref={containerRef}
        className="relative flex h-full w-full touch-none select-none items-center justify-center overflow-hidden"
        style={{
          cursor: zoomed ? (interacting ? "grabbing" : "grab") : "default",
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onContextMenu={(event) => event.preventDefault()}
      >
        <div
          className="flex h-full w-full items-center justify-center motion-reduce:transition-none"
          style={{
            transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
            transition:
              interacting || reducedMotion
                ? "none"
                : "transform var(--motion-base) var(--ease-out)",
            willChange: zoomed || interacting ? "transform" : "auto",
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={alt}
            draggable={false}
            decoding="async"
            onLoad={onImageLoad}
            className="pointer-events-none block h-full w-full max-h-full max-w-full select-none object-contain"
          />
        </div>
      </div>
    );
  },
);
