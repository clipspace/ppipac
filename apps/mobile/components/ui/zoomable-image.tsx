//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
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
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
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

export interface ZoomableImageHandle {
  /** Back to 1× and centred, with no animation. */
  reset: () => void;
}

export interface ZoomableImageProps {
  /** Anything `expo-image` accepts: a URI with headers, or a local file. */
  source: ComponentProps<typeof Image>["source"];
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
 * that change behaviour (crossing 1×, which enables dragging and re-routes
 * taps). The math lives in `lib/zoom.ts`, so the limits are tested without a
 * device and the worklets cannot drift from the tests.
 *
 * The box this fills is the photo's frame: pass the photo's aspect through
 * `imageSize` and the pan clamp can tell a letterboxed edge from a real one.
 */
export const ZoomableImage = forwardRef<ZoomableImageHandle, ZoomableImageProps>(
  function ZoomableImage(
    {
      source,
      imageSize,
      accessibilityLabel,
      accessibilityHint = "Pinch or double-tap to zoom, drag to move while zoomed",
      onTap,
      onZoomedTap,
      onZoomChange,
      pointers,
      onPinchEnd,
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
    const [zoomed, setZoomed] = useState(false);

    const scale = useSharedValue(1);
    const translateX = useSharedValue(0);
    const translateY = useSharedValue(0);
    // Where each continuous gesture started, so every frame is computed from
    // the start instead of accumulating rounding drift.
    const startScale = useSharedValue(1);
    const startX = useSharedValue(0);
    const startY = useSharedValue(0);
    // Fingers currently on the photo, written from the pinch touch callbacks.
    // A pinch frame is only applied at two or more; see `pinchHasTwoPointers`.
    const touchCount = useSharedValue(0);

    const imageWidth = imageSize?.width ?? 0;
    const imageHeight = imageSize?.height ?? 0;
    const content: Size =
      imageWidth > 0 && imageHeight > 0
        ? { width: imageWidth, height: imageHeight }
        : container;

    const handleLayout = useCallback((event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      setContainer((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    }, []);

    /** Tell React (and the caller) that the photo crossed the 1× boundary. */
    const reportZoom = useCallback(
      (next: boolean) => {
        setZoomed((current) => (current === next ? current : next));
        onZoomChange?.(next);
      },
      [onZoomChange],
    );

    /** A tap: one callback, so the worklet captures a single host function. */
    const handleTap = useCallback(
      (atZoom: boolean) => {
        if (atZoom) (onZoomedTap ?? onTap)?.();
        else onTap?.();
      },
      [onTap, onZoomedTap],
    );

    /**
     * Move to a target scale/translation. A worklet, because double tap and the
     * accessibility actions both need it; reduced motion jumps instead.
     */
    const settle = useCallback(
      (targetScale: number, target: Point) => {
        "worklet";
        if (reduced) {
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
      [reduced, reportZoom, scale, translateX, translateY],
    );

    const reset = useCallback(
      (animated: boolean) => {
        if (scale.value === 1 && translateX.value === 0 && translateY.value === 0) {
          // Already whole: do not wake the parent on a fresh mount.
          return;
        }
        if (animated && !reduced) {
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
      [reduced, reportZoom, scale, translateX, translateY],
    );

    useImperativeHandle(ref, () => ({ reset: () => reset(false) }), [reset]);

    // A new photo (or the same one reopened) starts whole. The ref keeps the
    // effect from re-running every time a callback identity changes.
    const resetRef = useRef(reset);
    resetRef.current = reset;
    useEffect(() => {
      resetRef.current(false);
    }, [resetKey]);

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
     * Gestures are rebuilt on render, like `ui/sheet.tsx` does. That happens
     * only when behaviour changes (layout, crossing 1×), never per frame — the
     * frames themselves never touch React.
     */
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
          container,
          content,
        );
        settle(target.scale, target.translate);
      });

    const singleTap = Gesture.Tap()
      .onEnd((_event, success) => {
        "worklet";
        if (!success) return;
        runOnJS(handleTap)(isZoomed(scale.value));
      });

    // Dragging only exists while zoomed. At 1× the gesture is disabled outright,
    // so a swipe on the photo reaches the viewer and a tap still closes it.
    const drag = Gesture.Pan()
      .enabled(zoomed)
      .maxPointers(1)
      .onStart(() => {
        "worklet";
        startX.value = translateX.value;
        startY.value = translateY.value;
      })
      .onUpdate((event) => {
        "worklet";
        const next = panTarget(
          { x: startX.value, y: startY.value },
          { x: event.translationX, y: event.translationY },
          scale.value,
          container,
          content,
        );
        translateX.value = next.x;
        translateY.value = next.y;
      });

    const pinch = Gesture.Pinch()
      .onStart(() => {
        "worklet";
        // A fresh pinch always starts from where the photo is on screen.
        startScale.value = scale.value;
        startX.value = translateX.value;
        startY.value = translateY.value;
      })
      .onUpdate((event) => {
        "worklet";
        // One finger left: RNGH can still deliver frames with a stale origin
        // and a jumping focal point. Keep the last committed transform.
        if (!pinchHasTwoPointers(touchCount.value)) return;
        const target = pinchTarget(
          startScale.value,
          event.scale,
          { x: startX.value, y: startY.value },
          { x: event.focalX, y: event.focalY },
          container,
          content,
        );
        scale.value = target.scale;
        translateX.value = target.translate.x;
        translateY.value = target.translate.y;
      })
      .onTouchesDown((event) => {
        "worklet";
        touchCount.value = event.numberOfTouches;
        if (pointers) pointers.value = event.numberOfTouches;
      })
      .onTouchesUp((event) => {
        "worklet";
        touchCount.value = event.numberOfTouches;
        if (pointers) pointers.value = event.numberOfTouches;
        // No `state.end()` here: ending on every finger-up (a one-finger tap
        // included) tears the handler down while RNGH may still own it, which
        // is the crash this viewer kept hitting. The count guard above is the
        // bound instead, and `onFinalize` still re-bases the origin.
      })
      .onTouchesCancelled(() => {
        "worklet";
        touchCount.value = 0;
        if (pointers) pointers.value = 0;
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
        touchCount.value = 0;
        if (pointers) pointers.value = 0;
        if (onPinchEnd) runOnJS(onPinchEnd)();
      });

    const taps = Gesture.Exclusive(doubleTap, singleTap);
    // Pinch off is a real fallback, not a dead toggle: the gesture is not
    // mounted, so a native pinch crash cannot happen, and double-tap still zooms.
    const gesture = pinchEnabled
      ? Gesture.Simultaneous(pinch, drag, taps)
      : Gesture.Simultaneous(drag, taps);

    return (
      <GestureDetector gesture={gesture}>
        <View
          style={[styles.root, style]}
          onLayout={handleLayout}
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={accessibilityHint}
          accessibilityActions={[
            { name: "increment", label: "Zoom in" },
            { name: "decrement", label: "Zoom out" },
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
