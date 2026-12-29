//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { Image } from "expo-image";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { afterGesture } from "@/lib/close-guard";
import { translateCurrent } from "@/lib/i18n/locales";
import { motion } from "@/lib/motion";
import {
  viewerSwipeDirection,
  viewerSwipeOffset,
  type ViewerDirection,
} from "@/lib/media-viewer-queue";
import {
  dismissProgressFor,
  panOrDismiss,
  shouldDismissPhoto,
} from "@/lib/swipe-dismiss";
import {
  clampScale,
  clampTranslation,
  doubleTapTarget,
  isZoomed,
  panTarget,
  pinchHasTwoPointers,
  pinchTarget,
  zoomAround,
  type Point,
  type Size,
} from "@/lib/zoom";

/** A double tap settles in one beat, the same speed as the viewer's fade. */
const ZOOM_MS = motion.duration.base;
/** Thumbnail to full photo, short enough to read as sharpening. */
const FULL_FADE_MS = 180;

export interface ZoomableImageHandle {
  /** Back to 1× and centred, with no animation. */
  reset: () => void;
}

export interface ZoomableImageProps {
  /** Anything `expo-image` accepts: a URI with headers, or a local file. */
  source: ComponentProps<typeof Image>["source"];
  /**
   * A sharper version of the same photo. It fades in over `source` once it has
   * loaded; if it never does, `source` simply stays.
   */
  fullSource?: ComponentProps<typeof Image>["source"];
  /** The photo's intrinsic size; clamps panning to the drawn edges. */
  imageSize?: Size | null;
  accessibilityLabel: string;
  accessibilityHint?: string;
  /** A tap at 1× (close the viewer, toggle the chrome). */
  onTap?: () => void;
  /** A tap while zoomed. Defaults to `onTap` when omitted. */
  onZoomedTap?: () => void;
  /** Fires when the photo crosses the 1× boundary, never per frame. */
  onZoomChange?: (zoomed: boolean) => void;
  /**
   * The number of fingers currently on the photo, written on the UI thread.
   * The owner reads it synchronously to keep a viewer from unmounting a live
   * gesture handler.
   */
  pointers?: SharedValue<number>;
  /** Fires on the JS thread after a pinch finishes, once its fingers settle. */
  onPinchEnd?: () => void;
  /** Fires on the JS thread after a downward swipe passes the dismiss threshold. */
  onDismiss?: () => void;
  /**
   * The viewer frame's downward offset in px while a swipe-down dismiss runs,
   * written on the UI thread (0 at rest).
   */
  dismissOffset?: SharedValue<number>;
  /** 0..1 progress for the backdrop fade during a swipe-down dismiss. */
  dismissProgress?: SharedValue<number>;
  /**
   * Horizontal pager offset, written on the UI thread while a swipe (at 1×)
   * drags the viewer strip. Owned by the viewer, shared across its slides.
   */
  swipeOffset?: SharedValue<number>;
  /** Whether horizontal swiping is possible at all (queue registered). */
  swipeEnabled?: boolean;
  swipeHasPrevious?: boolean;
  swipeHasNext?: boolean;
  /** Fires on JS after a horizontal swipe commits; the viewer changes item. */
  onSwipe?: (direction: ViewerDirection) => void;
  /** Changing this returns the photo to 1× — pass the media id. */
  resetKey?: string | number;
  /**
   * Whether the pinch gesture is mounted at all. Off leaves double-tap and
   * drag, which is the fallback when a native pinch crash is suspected.
   */
  pinchEnabled?: boolean;
  /**
   * Let expo-image decode at the drawn size instead of the photo's intrinsic
   * pixels. On by default: a full-size photo plus zoom is a phone OOM.
   */
  allowDownscaling?: boolean;
  cachePolicy?: "none" | "memory" | "memory-disk";
  onLoad?: () => void;
  onError?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * A photo that can be pinched, dragged while zoomed, and double-tapped.
 *
 * All of it runs on the UI thread: scale and both translations are shared
 * values written from gesture worklets, and the only React renders are the ones
 * that change behaviour (crossing 1×, which re-routes taps). The math lives in
 * `lib/zoom.ts`, so the limits are tested without a device and the worklets
 * cannot drift from the tests.
 *
 * The gesture objects are created once and never replaced while the detector
 * stays mounted: RNGH 3.4 crashes when a live handler's gesture is swapped out
 * from its own end/finalize callback. Latest layout and callbacks therefore
 * travel through shared values and refs, and every JS hand-off is deferred one
 * turn with `afterGesture`.
 *
 * The box this fills is the photo's frame: pass the photo's aspect through
 * `imageSize` and the pan clamp can tell a letterboxed edge from a real one.
 */
export const ZoomableImage = forwardRef<ZoomableImageHandle, ZoomableImageProps>(
  function ZoomableImage(
    {
      source,
      fullSource = null,
      imageSize,
      accessibilityLabel,
      accessibilityHint,
      onTap,
      onZoomedTap,
      onZoomChange,
      pointers,
      onPinchEnd,
      onDismiss,
      dismissOffset,
      dismissProgress,
      swipeOffset,
      swipeEnabled = false,
      swipeHasPrevious = false,
      swipeHasNext = false,
      onSwipe,
      resetKey,
      pinchEnabled = true,
      allowDownscaling = true,
      cachePolicy,
      onLoad,
      onError,
      style,
    },
    ref,
  ) {
    const reduced = useReducedMotion();
    const [container, setContainer] = useState<Size>({
      width: 0,
      height: 0,
    });

    const scale = useSharedValue(1);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);
    // Where each continuous gesture started, so every frame is computed from
    // the start instead of accumulating rounding drift.
    const startScale = useSharedValue(1);
    const startX = useSharedValue(0);
    const startY = useSharedValue(0);
    // Where the pinch focal point was when the pinch began, and the last one
    // seen. Two fingers moving together translate the focal point: comparing it
    // with the start keeps the content under the fingers and moves with them.
    const startFocalX = useSharedValue(0);
    const startFocalY = useSharedValue(0);
    const lastFocalX = useSharedValue(0);
    const lastFocalY = useSharedValue(0);
    // Layout and motion settings mirrored for the UI-thread worklets, so the
    // gesture objects never have to be rebuilt when React state changes.
    const containerSV = useSharedValue<Size>({ width: 0, height: 0 });
    const contentSV = useSharedValue<Size>({ width: 0, height: 0 });
    const reducedSV = useSharedValue(reduced);
    // Swipe-down-to-dismiss state. The offset/progress shared values are owned
    // by the viewer so its frame and backdrop follow the image on the UI
    // thread; the fallbacks keep the component self-contained when omitted.
    const fallbackOffset = useSharedValue(0);
    const fallbackProgress = useSharedValue(0);
    const offsetSV = dismissOffset ?? fallbackOffset;
    const progressSV = dismissProgress ?? fallbackProgress;
    const fallbackSwipe = useSharedValue(0);
    const swipeXSV = swipeOffset ?? fallbackSwipe;
    const swipeEnabledSV = useSharedValue(swipeEnabled);
    const swipePrevSV = useSharedValue(swipeHasPrevious);
    const swipeNextSV = useSharedValue(swipeHasNext);
    /** Locked drag axis at 1×: 0 undecided, 1 horizontal (page), 2 vertical. */
    const dragAxis = useSharedValue(0);
    const lastDismiss = useSharedValue(0);
    const dismissing = useSharedValue(false);
    const dismissEnabledSV = useSharedValue(Boolean(onDismiss));

    const imageWidth = imageSize?.width ?? 0;
    const imageHeight = imageSize?.height ?? 0;
    const content: Size =
      imageWidth > 0 && imageHeight > 0
        ? { width: imageWidth, height: imageHeight }
        : container;

    // Latest callbacks, read on the JS thread after the gesture has finalized.
    const onTapRef = useRef(onTap);
    const onZoomedTapRef = useRef(onZoomedTap);
    const onZoomChangeRef = useRef(onZoomChange);
    const onPinchEndRef = useRef(onPinchEnd);
    const onDismissRef = useRef(onDismiss);
    const onSwipeRef = useRef(onSwipe);
    onTapRef.current = onTap;
    onZoomedTapRef.current = onZoomedTap;
    onZoomChangeRef.current = onZoomChange;
    onPinchEndRef.current = onPinchEnd;
    onDismissRef.current = onDismiss;
    onSwipeRef.current = onSwipe;

    const aliveRef = useRef(true);
    useEffect(() => {
      aliveRef.current = true;
      return () => {
        aliveRef.current = false;
      };
    }, []);

    useEffect(() => {
      containerSV.value = { width: container.width, height: container.height };
      contentSV.value = { width: content.width, height: content.height };
      reducedSV.value = reduced;
      dismissEnabledSV.value = Boolean(onDismiss);
      swipeEnabledSV.value = swipeEnabled;
      swipePrevSV.value = swipeHasPrevious;
      swipeNextSV.value = swipeHasNext;
    }, [
      container.width,
      container.height,
      content.width,
      content.height,
      reduced,
      onDismiss,
      swipeEnabled,
      swipeHasPrevious,
      swipeHasNext,
      containerSV,
      contentSV,
      reducedSV,
      dismissEnabledSV,
      swipeEnabledSV,
      swipePrevSV,
      swipeNextSV,
    ]);

    const handleLayout = useCallback((event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setContainer((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    }, []);

    /** Tell the caller that the photo crossed the 1× boundary. */
    const reportZoom = useCallback((next: boolean) => {
      afterGesture(() => {
        if (aliveRef.current) onZoomChangeRef.current?.(next);
      });
    }, []);

    /** A tap: one callback, so the worklet captures a single host function. */
    const handleTap = useCallback((atZoom: boolean) => {
      afterGesture(() => {
        if (!aliveRef.current) return;
        if (atZoom) (onZoomedTapRef.current ?? onTapRef.current)?.();
        else onTapRef.current?.();
      });
    }, []);

    const notifyPinchEnd = useCallback(() => {
      afterGesture(() => {
        if (aliveRef.current) onPinchEndRef.current?.();
      });
    }, []);

    const notifyDismiss = useCallback(() => {
      afterGesture(() => {
        if (aliveRef.current) onDismissRef.current?.();
      });
    }, []);

    const notifySwipe = useCallback((direction: ViewerDirection) => {
      afterGesture(() => {
        if (aliveRef.current) onSwipeRef.current?.(direction);
      });
    }, []);

    /**
     * Move to a target scale/translation. A worklet, because double tap and the
     * accessibility actions both need it; reduced motion jumps instead.
     */
    const settle = useCallback(
      (targetScale: number, target: Point) => {
        "worklet";
        if (reducedSV.value) {
          scale.value = targetScale;
          translateX.value = target.x;
          translateY.value = target.y;
        } else {
          const timing = { duration: ZOOM_MS, easing: motion.easing.out };
          scale.value = withTiming(targetScale, timing);
          translateX.value = withTiming(target.x, timing);
          translateY.value = withTiming(target.y, timing);
        }
        runOnJS(reportZoom)(isZoomed(targetScale));
      },
      [reducedSV, reportZoom, scale, translateX, translateY],
    );

    const reset = useCallback(
      (animated: boolean) => {
        if (scale.value === 1 && translateX.value === 0 && translateY.value === 0) {
          // Already whole: do not wake the parent on a fresh mount.
          return;
        }
        if (animated && !reducedSV.value) {
          const timing = {
            duration: motion.duration.quick,
            easing: motion.easing.out,
          };
          scale.value = withTiming(1, timing);
          translateX.value = withTiming(0, timing);
          translateY.value = withTiming(0, timing);
        } else {
          scale.value = 1;
          translateX.value = 0;
          translateY.value = 0;
        }
        reportZoom(false);
      },
      [reducedSV, reportZoom, scale, translateX, translateY],
    );

    useImperativeHandle(ref, () => ({ reset: () => reset(false) }), [reset]);

    // A new photo (or the same one reopened) starts whole and at rest. The ref
    // keeps the effect from re-running every time a callback identity changes.
    const resetRef = useRef(reset);
    resetRef.current = reset;
    useEffect(() => {
      resetRef.current(false);
      lastDismiss.value = 0;
      dismissing.value = false;
      offsetSV.value = 0;
      progressSV.value = 0;
      dragAxis.value = 0;
      swipeXSV.value = 0;
    }, [
      dismissing,
      dragAxis,
      lastDismiss,
      offsetSV,
      progressSV,
      resetKey,
      swipeXSV,
    ]);

    // A rotation or a split-screen resize changes the frame: keep whatever is
    // on screen inside it rather than leaving a gap at one edge. Primitive
    // deps only — an object dep would re-run this on every render and cancel a
    // zoom animation half-way.
    useEffect(() => {
      if (container.width <= 0 || container.height <= 0) return;
      const frame = { width: container.width, height: container.height };
      const natural =
        imageWidth > 0 && imageHeight > 0
          ? { width: imageWidth, height: imageHeight }
          : frame;
      const clamped = clampTranslation(
        { x: translateX.value, y: translateY.value },
        scale.value,
        frame,
        natural,
      );
      translateX.value = clamped.x;
      translateY.value = clamped.y;
    }, [
      container.width,
      container.height,
      imageWidth,
      imageHeight,
      scale,
      translateX,
      translateY,
    ]);

    const zoomStyle = useAnimatedStyle(() => ({
      transform: [
        { translateX: translateX.value },
        { translateY: translateY.value },
        { scale: scale.value },
      ],
    }));

    /** Zoom to a scale around the middle: the accessible, button-free path. */
    const zoomInFrom = useCallback(
      (next: number) => {
        const focal: Point = {
          x: container.width / 2,
          y: container.height / 2,
        };
        const target = zoomAround(
          scale.value,
          clampScale(next),
          { x: translateX.value, y: translateY.value },
          focal,
          container,
          content,
        );
        settle(target.scale, target.translate);
      },
      [container, content, scale, settle, translateX, translateY],
    );

    const handleAccessibilityAction = useCallback(
      (event: AccessibilityActionEvent) => {
        if (event.nativeEvent.actionName === "increment") zoomInFrom(scale.value * 2);
        else if (event.nativeEvent.actionName === "decrement")
          zoomInFrom(scale.value / 2);
      },
      [scale, zoomInFrom],
    );

    /*
     * One stable gesture set for the lifetime of the detector (rebuilt only if
     * the pinch fallback toggles). React state, layout and prop callbacks all
     * live in shared values/refs, so a render can never replace a handler that
     * is still finalizing its gesture.
     */
    const gesture = useMemo(() => {
      const doubleTap = Gesture.Tap()
        .numberOfTaps(2)
        .maxDelay(260)
        .onEnd((event, success) => {
          "worklet";
          if (!success) return;
          const target = doubleTapTarget(
            scale.value,
            { x: translateX.value, y: translateY.value },
            { x: event.x, y: event.y },
            containerSV.value,
            contentSV.value,
          );
          settle(target.scale, target.translate);
        });

      const singleTap = Gesture.Tap()
        .onEnd((_event, success) => {
          "worklet";
          if (!success) return;
          runOnJS(handleTap)(isZoomed(scale.value));
        });

      // At 1× a vertical downward drag dismisses the viewer; while zoomed the
      // same drag pans the photo, and only the travel past the top edge starts
      // dismissing. Both live on one Pan so the hand-off is continuous.
      const drag = Gesture.Pan()
        .maxPointers(1)
        .onStart(() => {
          "worklet";
          if (dismissing.value) return;
          startX.value = translateX.value;
          startY.value = translateY.value;
          lastDismiss.value = 0;
          dragAxis.value = 0;
        })
        .onUpdate((event) => {
          "worklet";
          if (dismissing.value) return;
          if (!isZoomed(scale.value)) {
            const dx = event.translationX;
            const dy = event.translationY;
            if (dragAxis.value === 0) {
              const ax = Math.abs(dx);
              const ay = Math.abs(dy);
              if (ax >= 6 || ay >= 6) dragAxis.value = ax > ay ? 1 : 2;
            }
            if (dragAxis.value === 1) {
              // A horizontal drag at 1× pages between photos; at the ends it
              // rubber-bands. Zoomed in, the same drag stays with the pan.
              const hasTarget =
                dx < 0 ? swipeNextSV.value : dx > 0 ? swipePrevSV.value : false;
              swipeXSV.value =
                swipeEnabledSV.value && !reducedSV.value
                  ? viewerSwipeOffset(dx, hasTarget, containerSV.value.width)
                  : 0;
              lastDismiss.value = 0;
              return;
            }
            if (!dismissEnabledSV.value) return;
            let offset = dy > 0 ? dy : 0;
            // A mostly horizontal drag is not a dismiss.
            if (Math.abs(dx) > Math.abs(dy)) offset = 0;
            lastDismiss.value = offset;
            if (reducedSV.value) return;
            offsetSV.value = offset;
            progressSV.value = dismissProgressFor(offset);
            return;
          }
          if (dismissEnabledSV.value) {
            const next = panOrDismiss(
              { x: startX.value, y: startY.value },
              { x: event.translationX, y: event.translationY },
              scale.value,
              containerSV.value,
              contentSV.value,
            );
            translateX.value = next.pan.x;
            translateY.value = next.pan.y;
            lastDismiss.value = next.dismiss;
            if (reducedSV.value) return;
            offsetSV.value = next.dismiss;
            progressSV.value = dismissProgressFor(next.dismiss);
            return;
          }
          const next = panTarget(
            { x: startX.value, y: startY.value },
            { x: event.translationX, y: event.translationY },
            scale.value,
            containerSV.value,
            contentSV.value,
          );
          translateX.value = next.x;
          translateY.value = next.y;
        })
        .onEnd((event) => {
          "worklet";
          if (dismissing.value) return;
          if (!isZoomed(scale.value) && dragAxis.value === 1) {
            lastDismiss.value = 0;
            const direction = viewerSwipeDirection(
              event.translationX,
              event.velocityX,
            );
            const hasTarget =
              direction === "next"
                ? swipeNextSV.value
                : direction === "previous"
                  ? swipePrevSV.value
                  : false;
            if (direction && hasTarget && swipeEnabledSV.value) {
              if (reducedSV.value) {
                // Reduced motion: no follow, no fly-out; swap in place.
                swipeXSV.value = 0;
                runOnJS(notifySwipe)(direction);
                return;
              }
              const width = containerSV.value.width;
              const exitX = direction === "next" ? -width : width;
              swipeXSV.value = withTiming(
                exitX,
                { duration: 250, easing: motion.easing.out },
                (finished) => {
                  "worklet";
                  if (finished) runOnJS(notifySwipe)(direction);
                },
              );
              return;
            }
            if (swipeXSV.value !== 0) {
              swipeXSV.value = reducedSV.value
                ? 0
                : withTiming(0, {
                    duration: 180,
                    easing: motion.easing.out,
                  });
            }
            return;
          }
          if (!dismissEnabledSV.value) return;
          const offset = lastDismiss.value;
          const dismiss = shouldDismissPhoto(offset, event.velocityY);
          lastDismiss.value = 0;
          if (reducedSV.value) {
            // Reduced motion: no follow, no fly-out; dismiss in place.
            if (dismiss) runOnJS(notifyDismiss)();
            return;
          }
          if (dismiss) {
            dismissing.value = true;
            const height = containerSV.value.height;
            // Far enough that even the smaller avatar frame is fully off screen.
            const exit = height > 0 ? height * 2.5 : 900;
            offsetSV.value = withTiming(exit, { duration: 200 }, (finished) => {
              "worklet";
              if (finished) runOnJS(notifyDismiss)();
            });
            progressSV.value = withTiming(1, { duration: 200 });
            return;
          }
          if (offset > 0) {
            offsetSV.value = withSpring(0, {
              damping: 22,
              stiffness: 300,
              mass: 0.8,
            });
            progressSV.value = withTiming(0, { duration: 160 });
          }
        })
        .onFinalize((_event, success) => {
          "worklet";
          // A cancelled pan never reached onEnd: put the viewer back at rest.
          lastDismiss.value = 0;
          dragAxis.value = 0;
          const swipeAtRest = swipeXSV.value === 0;
          if (!success && !swipeAtRest && !reducedSV.value) {
            swipeXSV.value = withTiming(0, {
              duration: 180,
              easing: motion.easing.out,
            });
          } else if (!success && !swipeAtRest) {
            swipeXSV.value = 0;
          }
          if (success || dismissing.value || reducedSV.value) return;
          if (offsetSV.value !== 0) {
            offsetSV.value = withSpring(0, {
              damping: 22,
              stiffness: 300,
              mass: 0.8,
            });
            progressSV.value = withTiming(0, { duration: 160 });
          }
        });

      const pinch = Gesture.Pinch()
        .onStart((event) => {
          "worklet";
          // A fresh pinch always starts from where the photo is on screen.
          startScale.value = scale.value;
          startX.value = translateX.value;
          startY.value = translateY.value;
          startFocalX.value = event.focalX;
          startFocalY.value = event.focalY;
          lastFocalX.value = event.focalX;
          lastFocalY.value = event.focalY;
          if (pointers) pointers.value = Math.max(event.numberOfPointers, 2);
        })
        .onUpdate((event) => {
          "worklet";
          // Pinch is active: keep the close guards deferring until finalize,
          // even if one finger has already lifted.
          if (pointers) pointers.value = Math.max(event.numberOfPointers, 2);
          // One finger left: RNGH can still deliver frames with a stale origin
          // and a jumping focal point. Keep the last committed transform.
          if (!pinchHasTwoPointers(event.numberOfPointers)) return;
          lastFocalX.value = event.focalX;
          lastFocalY.value = event.focalY;
          const target = pinchTarget(
            startScale.value,
            event.scale,
            { x: startX.value, y: startY.value },
            { x: event.focalX, y: event.focalY },
            containerSV.value,
            contentSV.value,
            { x: startFocalX.value, y: startFocalY.value },
          );
          scale.value = target.scale;
          translateX.value = target.translate.x;
          translateY.value = target.translate.y;
        })
        .onEnd(() => {
          "worklet";
          // Crossing back under 2× means the next drag belongs to the viewer.
          runOnJS(reportZoom)(isZoomed(scale.value));
        })
        .onFinalize(() => {
          "worklet";
          // A forced end can skip `onStart`: start the next pinch from where the
          // photo actually is, never from a stale origin.
          startScale.value = scale.value;
          startX.value = translateX.value;
          startY.value = translateY.value;
          startFocalX.value = lastFocalX.value;
          startFocalY.value = lastFocalY.value;
          if (pointers) pointers.value = 0;
          // Always deliver the end on JS, but one turn later: the native handler
          // must finish finalizing before a viewer navigates or unmounts it.
          runOnJS(notifyPinchEnd)();
        });

      const taps = Gesture.Exclusive(doubleTap, singleTap);
      // Pinch off is a real fallback, not a dead toggle: the gesture is not
      // mounted, so a native pinch crash cannot happen, and double-tap still zooms.
      return pinchEnabled
        ? Gesture.Simultaneous(pinch, drag, taps)
        : Gesture.Simultaneous(drag, taps);
    }, [
      pinchEnabled,
      scale,
      translateX,
      translateY,
      startScale,
      startX,
      startY,
      containerSV,
      contentSV,
      offsetSV,
      progressSV,
      lastDismiss,
      dismissing,
      dismissEnabledSV,
      swipeXSV,
      swipeEnabledSV,
      swipePrevSV,
      swipeNextSV,
      dragAxis,
      pointers,
      settle,
      reportZoom,
      handleTap,
      notifyPinchEnd,
      notifyDismiss,
      notifySwipe,
    ]);

    return (
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.root, style]}
          onLayout={handleLayout}
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={accessibilityHint ?? translateCurrent("a11y.zoomHint")}
          accessibilityActions={[
            { name: "increment", label: translateCurrent("a11y.zoomIn") },
            { name: "decrement", label: translateCurrent("a11y.zoomOut") },
          ]}
          onAccessibilityAction={handleAccessibilityAction}
        >
          <Animated.View style={[styles.fill, zoomStyle]}>
            <Image
              source={source}
              style={styles.image}
              contentFit="contain"
              allowDownscaling={allowDownscaling}
              // The viewer owns the arrival; the zoom must not fight it.
              transition={0}
              {...(cachePolicy ? { cachePolicy } : {})}
              onLoad={onLoad}
              onError={onError}
              accessibilityIgnoresInvertColors
              // The wrapper above carries the accessible label.
              accessible={false}
            />
            {fullSource ? (
              <Image
                key={String(resetKey ?? "")}
                source={fullSource}
                style={[StyleSheet.absoluteFill, styles.image]}
                contentFit="contain"
                // Zooming in is the point: keep the photo's own pixels.
                allowDownscaling={false}
                transition={reduced ? 0 : FULL_FADE_MS}
                // The server may answer with the small photo while it cannot get
                // the full one; opening it again has to ask again.
                cachePolicy="none"
                accessibilityIgnoresInvertColors
                accessible={false}
              />
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
    );
  },
);

const styles = StyleSheet.create({
  // `alignSelf` matters: the media viewer's frame centres its children, and a
  // `flex: 1` child without a width would otherwise collapse to its content.
  root: { flex: 1, alignSelf: "stretch", overflow: "hidden" },
  fill: { flex: 1 },
  image: { width: "100%", height: "100%" },
});
