import { m3Durations } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useCallback, useEffect, useMemo, useRef, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import {
  runOnJS,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";;

import { afterGesture } from "@/lib/close-guard";
import { motion } from "@/lib/motion";
import {
  viewerSwipeDirection,
  viewerSwipeOffset,
  type ViewerDirection,
} from "@/lib/media-viewer-queue";
import { dismissProgressFor, shouldDismissPhoto } from "@/lib/swipe-dismiss";

export interface ViewerSwipeSurfaceProps {
  children: ReactNode;
  /** Viewer frame offset in px while a swipe-down dismiss runs (0 at rest). */
  dismissOffset?: SharedValue<number>;
  /** 0..1 backdrop fade progress during a swipe-down dismiss. */
  dismissProgress?: SharedValue<number>;
  /** Horizontal pager offset shared with the photo viewer. */
  swipeOffset?: SharedValue<number>;
  /** Whether horizontal swiping is possible at all (queue registered). */
  swipeEnabled?: boolean;
  swipeHasPrevious?: boolean;
  swipeHasNext?: boolean;
  /** Fires on JS after a horizontal swipe commits; the viewer changes item. */
  onSwipe?: (direction: ViewerDirection) => void;
  /**
   * Fires on JS as soon as a swipe commits, before the fly-out animation ends.
   * The slide can stop work that must not land after the user left it.
   */
  onSwipeCommit?: () => void;
  /** The fly-out was interrupted before it could finish (no item change). */
  onSwipeCancel?: () => void;
  /** Touch gesture started/ended, so the slide can defer swapping its root. */
  onGestureActive?: (active: boolean) => void;
  /**
   * UI-thread copy of the active flag. Written synchronously in the worklet
   * so JS callbacks can check it without waiting for a runOnJS hop.
   */
  gestureActiveValue?: SharedValue<boolean>;
  /** Close the viewer after a finished swipe-down drag. */
  onDismiss?: () => void;
  /** Runs as soon as a dismiss commits (used to pause a playing clip). */
  onDismissStart?: () => void;
  /** A tap toggles the viewer's chrome. */
  onTap?: () => void;
  /** The viewer is open on this slide; resets a previous close mid-swipe. */
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * The shared touch surface for a current viewer slide: horizontal paging
 * between the queue's neighbours, swipe-down dismiss and tap-to-toggle chrome.
 *
 * Photos add pinch/zoom inside `ZoomableImage`; videos use this directly so a
 * loading or failed clip can be swiped away immediately, before its player is
 * ready. All animation constants are literals so worklets capture nothing
 * module-scoped from the UI runtime.
 */
export function ViewerSwipeSurface({
  children,
  dismissOffset,
  dismissProgress,
  swipeOffset,
  swipeEnabled = false,
  swipeHasPrevious = false,
  swipeHasNext = false,
  onSwipe,
  onSwipeCommit,
  onSwipeCancel,
  onGestureActive,
  gestureActiveValue,
  onDismiss,
  onDismissStart,
  onTap,
  active = false,
  style,
}: ViewerSwipeSurfaceProps) {
  const reduced = useReducedMotion();
  const reducedSV = useSharedValue(reduced);
  useEffect(() => {
    reducedSV.value = reduced;
  }, [reduced, reducedSV]);

  const fallbackOffset = useSharedValue(0);
  const fallbackProgress = useSharedValue(0);
  const offsetSV = dismissOffset ?? fallbackOffset;
  const progressSV = dismissProgress ?? fallbackProgress;
  const fallbackSwipe = useSharedValue(0);
  const swipeXSV = swipeOffset ?? fallbackSwipe;
  const swipeEnabledSV = useSharedValue(swipeEnabled);
  const swipePrevSV = useSharedValue(swipeHasPrevious);
  const swipeNextSV = useSharedValue(swipeHasNext);
  const dismissEnabledSV = useSharedValue(Boolean(onDismiss));
  const fallbackGestureActive = useSharedValue(false);
  const gestureActiveSV = gestureActiveValue ?? fallbackGestureActive;
  const dragAxis = useSharedValue(0);
  const lastDismiss = useSharedValue(0);
  const dismissing = useSharedValue(false);
  const widthSV = useSharedValue(0);
  const heightSV = useSharedValue(0);

  useEffect(() => {
    swipeEnabledSV.value = swipeEnabled;
    swipePrevSV.value = swipeHasPrevious;
    swipeNextSV.value = swipeHasNext;
    dismissEnabledSV.value = Boolean(onDismiss);
  }, [
    swipeEnabled,
    swipeHasPrevious,
    swipeHasNext,
    onDismiss,
    dismissEnabledSV,
    swipeEnabledSV,
    swipePrevSV,
    swipeNextSV,
  ]);

  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      gestureActiveSV.value = false;
      // If the slide is torn down mid-swipe, never leave the shared strip
      // parked off-screen for the next item.
      if (swipeXSV.value !== 0) swipeXSV.value = 0;
    };
  }, [gestureActiveSV, swipeXSV]);

  const onSwipeRef = useRef(onSwipe);
  const onSwipeCommitRef = useRef(onSwipeCommit);
  const onSwipeCancelRef = useRef(onSwipeCancel);
  const onGestureActiveRef = useRef(onGestureActive);
  const onDismissRef = useRef(onDismiss);
  const onDismissStartRef = useRef(onDismissStart);
  const onTapRef = useRef(onTap);
  onSwipeRef.current = onSwipe;
  onSwipeCommitRef.current = onSwipeCommit;
  onSwipeCancelRef.current = onSwipeCancel;
  onGestureActiveRef.current = onGestureActive;
  onDismissRef.current = onDismiss;
  onDismissStartRef.current = onDismissStart;
  onTapRef.current = onTap;

  const notifyTap = useCallback(() => {
    afterGesture(() => {
      if (aliveRef.current) onTapRef.current?.();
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

  const notifySwipeCommit = useCallback(() => {
    onSwipeCommitRef.current?.();
  }, []);

  const notifySwipeCancel = useCallback(() => {
    onSwipeCancelRef.current?.();
  }, []);

  const notifyGestureActive = useCallback((isActive: boolean) => {
    onGestureActiveRef.current?.(isActive);
  }, []);

  const notifyDismissStart = useCallback(() => {
    onDismissStartRef.current?.();
  }, []);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const { width, height } = event.nativeEvent.layout;
      widthSV.value = width;
      heightSV.value = height;
    },
    [heightSV, widthSV],
  );

  useEffect(() => {
    if (!active) return;
    dismissing.value = false;
    lastDismiss.value = 0;
    offsetSV.value = 0;
    progressSV.value = 0;
  }, [active, dismissing, lastDismiss, offsetSV, progressSV]);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap().onEnd((_event, success) => {
      "worklet";
      if (!success) return;
      runOnJS(notifyTap)();
    });

    const drag = Gesture.Pan()
      .maxPointers(1)
      .minDistance(8)
      .onBegin(() => {
        "worklet";
        gestureActiveSV.value = true;
        runOnJS(notifyGestureActive)(true);
      })
      .onStart(() => {
        "worklet";
        if (dismissing.value) return;
        lastDismiss.value = 0;
        dragAxis.value = 0;
      })
      .onUpdate((event) => {
        "worklet";
        if (dismissing.value) return;
        const dx = event.translationX;
        const dy = event.translationY;
        if (dragAxis.value === 0) {
          const ax = Math.abs(dx);
          const ay = Math.abs(dy);
          if (ax >= 8 || ay >= 8) dragAxis.value = ax > ay ? 1 : 2;
        }
        if (dragAxis.value === 1) {
          const hasTarget =
            dx < 0 ? swipeNextSV.value : dx > 0 ? swipePrevSV.value : false;
          swipeXSV.value =
            swipeEnabledSV.value && !reducedSV.value
              ? viewerSwipeOffset(dx, hasTarget, widthSV.value)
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
      })
      .onEnd((event) => {
        "worklet";
        if (dismissing.value) return;
        if (dragAxis.value === 1) {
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
            // Let the slide cancel in-flight work before the fly-out ends.
            runOnJS(notifySwipeCommit)();
            if (reducedSV.value) {
              swipeXSV.value = 0;
              runOnJS(notifySwipe)(direction);
              return;
            }
            const width = widthSV.value;
            const exitX = direction === "next" ? -width : width;
            swipeXSV.value = withTiming(
              exitX,
              {
                duration: m3Durations.medium1,
                easing: motion.easing.emphasizedDecelerate,
              },
              (finished) => {
                "worklet";
                if (finished) runOnJS(notifySwipe)(direction);
                else runOnJS(notifySwipeCancel)();
              },
            );
            return;
          }
          if (swipeXSV.value !== 0) {
            swipeXSV.value = reducedSV.value
              ? 0
              : withTiming(0, { duration: m3Durations.short4, easing: motion.easing.out });
          }
          return;
        }
        if (!dismissEnabledSV.value) return;
        const offset = lastDismiss.value;
        const dismiss = shouldDismissPhoto(offset, event.velocityY);
        lastDismiss.value = 0;
        if (reducedSV.value) {
          // Reduced motion: no follow, no fly-out; dismiss in place.
          if (dismiss) {
            runOnJS(notifyDismissStart)();
            runOnJS(notifyDismiss)();
          }
          return;
        }
        if (dismiss) {
          dismissing.value = true;
          runOnJS(notifyDismissStart)();
          const height = heightSV.value;
          // Far enough that even the smaller frame is fully off screen.
          const exit = height > 0 ? height * 2.5 : 900;
          offsetSV.value = withTiming(exit, { duration: m3Durations.short4 }, (finished) => {
            "worklet";
            if (finished) runOnJS(notifyDismiss)();
          });
          progressSV.value = withTiming(1, { duration: m3Durations.short4 });
          return;
        }
        if (offset > 0) {
          offsetSV.value = withSpring(0, motion.spring.snap);
          progressSV.value = withTiming(0, { duration: m3Durations.short3 });
        }
      })
      .onFinalize((_event, success) => {
        "worklet";
        gestureActiveSV.value = false;
        runOnJS(notifyGestureActive)(false);
        // A cancelled pan never reached onEnd: put the viewer back at rest.
        lastDismiss.value = 0;
        dragAxis.value = 0;
        const swipeAtRest = swipeXSV.value === 0;
        if (!success && !swipeAtRest && !reducedSV.value) {
          swipeXSV.value = withTiming(0, {
            duration: m3Durations.short4,
            easing: motion.easing.out,
          });
        } else if (!success && !swipeAtRest) {
          swipeXSV.value = 0;
        }
        if (success || dismissing.value || reducedSV.value) return;
        if (offsetSV.value !== 0) {
          offsetSV.value = withSpring(0, motion.spring.snap);
          progressSV.value = withTiming(0, { duration: m3Durations.short3 });
        }
      });

    return Gesture.Simultaneous(drag, tap);
  }, [
    dismissing,
    lastDismiss,
    dragAxis,
    heightSV,
    widthSV,
    offsetSV,
    progressSV,
    reducedSV,
    swipeXSV,
    swipeEnabledSV,
    swipePrevSV,
    swipeNextSV,
    dismissEnabledSV,
    gestureActiveSV,
    notifyTap,
    notifyDismiss,
    notifySwipe,
    notifySwipeCommit,
    notifySwipeCancel,
    notifyGestureActive,
    notifyDismissStart,
  ]);

  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        style={[styles.surface, style]}
        onLayout={handleLayout}
      >
        {children}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  surface: { flex: 1, alignSelf: "stretch" },
});
