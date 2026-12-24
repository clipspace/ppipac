import { radius, m3Media, m3Colors, withAlpha, useThemeVersion } from "@/lib/theme";
/**
 * Shared video scrubber used by the full-screen viewer controls and the
 * full-screen Reels pager.
 *
 * Gestures come from `react-native-gesture-handler`, not RN's PanResponder:
 * Android recomputes `locationX` relative to whichever view sits under the
 * finger, so leaving a short scrub bar made the old thumb jump or stick. Here
 * the touch-down `x` is captured once and every move maps `startX + translationX`
 * onto the measured track, so dragging past either edge clamps cleanly.
 *
 * A pan only wins on a horizontal drag and fails on a vertical one, so a
 * vertical scroll (the Reels FlatList) still starts when the finger moves up or
 * down. A tap seeks straight to that point. The bar keeps its own drag preview
 * so incoming `timeUpdate` ticks cannot pull the thumb back while scrubbing.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { runOnJS, useSharedValue } from "react-native-reanimated";

import { afterGesture } from "@/lib/close-guard";
import {
  clampPlaybackTime,
  formatPlaybackClock,
  isScrubbableDuration,
  playbackProgress,
  scrubTimeAt,
  scrubTimeForDrag,
} from "@/lib/video-playback";
import { AppText } from "./app-text";

/** Keyboard/accessibility seek step on the scrub bar. */
const ACCESSIBILITY_SEEK_SECONDS = 5;
const TOOLTIP_WIDTH = 86;
/** Horizontal travel needed before a drag takes over from a tap/scroll. */
const DRAG_ACTIVATE_X = 6;
/** Vertical travel that gives the touch back to a parent scroll view. */
const DRAG_FAIL_Y = 12;
const REELS_TRACK_BOTTOM = 6;

export type VideoScrubberVariant = "viewer" | "reels";

export interface VideoScrubberProps {
  /** Playback position in seconds when not dragging. */
  position: number;
  /** Clip length in seconds; unknown or non-positive disables scrubbing. */
  duration: number;
  /** Screen-reader label for the adjustable control. */
  label: string;
  /** First drag movement: pause, enter scrubbing mode, remember playback. */
  onScrubStart?: () => void;
  /** Drag preview in seconds during a drag, then `null` on release/cancel. */
  onScrubChange?: (seconds: number | null) => void;
  /** Final seek from a drag, a tap, or an accessibility nudge. */
  onSeek: (seconds: number) => void;
  /** `viewer`: inset bar with an always-visible thumb. `reels`: full-bleed line with a drag tooltip. */
  variant?: VideoScrubberVariant;
  /** Disables gestures/actions while keeping the bar visible (live, loading). */
  disabled?: boolean;
  /** Touch height in dp; 44 keeps a comfortable target around a 2–3px line. */
  hitHeight?: number;
  trackColor?: string;
  fillColor?: string;
  thumbColor?: string;
  style?: StyleProp<ViewStyle>;
}

export function VideoScrubber({

  position,
  duration,
  label,
  onScrubStart,
  onScrubChange,
  onSeek,
  variant = "viewer",
  disabled = false,
  hitHeight = 44,
  trackColor = withAlpha(m3Media.ink, 0.28),
  fillColor = m3Media.ink,
  thumbColor = m3Media.ink,
  style,
}: VideoScrubberProps) {
  const [dragSeconds, setDragSeconds] = useState<number | null>(null);
  const [barWidth, setBarWidth] = useState(0);
  const widthRef = useRef(0);
  const aliveRef = useRef(true);
  const draggingRef = useRef(false);
  const dragRef = useRef<number | null>(null);
  const gestureSeqRef = useRef(0);

  const enabled = !disabled && isScrubbableDuration(duration);
  const latest = useRef({
    duration,
    enabled,
    onScrubStart,
    onScrubChange,
    onSeek,
  });
  latest.current = { duration, enabled, onScrubStart, onScrubChange, onSeek };

  const enabledSV = useSharedValue(enabled);
  const startXSV = useSharedValue(0);
  useEffect(() => {
    enabledSV.value = enabled;
  }, [enabled, enabledSV]);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      const wasDragging = draggingRef.current;
      aliveRef.current = false;
      gestureSeqRef.current += 1;
      draggingRef.current = false;
      dragRef.current = null;
      if (wasDragging) latest.current.onScrubChange?.(null);
    };
  }, []);

  const handlePanStart = useCallback((startX: number, translationX: number) => {
    if (!aliveRef.current || !latest.current.enabled) return;
    const next = scrubTimeForDrag(
      startX,
      translationX,
      widthRef.current,
      latest.current.duration,
    );
    gestureSeqRef.current += 1;
    draggingRef.current = true;
    dragRef.current = next;
    setDragSeconds(next);
    latest.current.onScrubStart?.();
    latest.current.onScrubChange?.(next);
  }, []);

  const handlePanMove = useCallback((startX: number, translationX: number) => {
    if (!aliveRef.current || !draggingRef.current || !latest.current.enabled) {
      return;
    }
    const next = scrubTimeForDrag(
      startX,
      translationX,
      widthRef.current,
      latest.current.duration,
    );
    dragRef.current = next;
    setDragSeconds(next);
    latest.current.onScrubChange?.(next);
  }, []);

  const finishDrag = useCallback(() => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    const next = dragRef.current;
    dragRef.current = null;
    if (!aliveRef.current) return;
    setDragSeconds(null);
    latest.current.onScrubChange?.(null);
    if (next !== null) latest.current.onSeek(next);
  }, []);

  const handlePanEnd = useCallback(
    (startX: number, translationX: number) => {
      if (!aliveRef.current || !draggingRef.current) return;
      const next = scrubTimeForDrag(
        startX,
        translationX,
        widthRef.current,
        latest.current.duration,
      );
      dragRef.current = next;
      setDragSeconds(next);
      latest.current.onScrubChange?.(next);
      const seq = gestureSeqRef.current;
      // RNGH 3.4 can dislike detaching work inside the native end callback.
      afterGesture(() => {
        if (!aliveRef.current || gestureSeqRef.current !== seq) return;
        finishDrag();
      });
    },
    [finishDrag],
  );

  const handlePanFinalize = useCallback(() => {
    if (!aliveRef.current || !draggingRef.current) return;
    const seq = gestureSeqRef.current;
    afterGesture(() => {
      if (!aliveRef.current || gestureSeqRef.current !== seq) return;
      finishDrag();
    });
  }, [finishDrag]);

  const handleTap = useCallback((x: number) => {
    if (!aliveRef.current || !latest.current.enabled || draggingRef.current) {
      return;
    }
    const seq = ++gestureSeqRef.current;
    const next = scrubTimeAt(x, widthRef.current, latest.current.duration);
    afterGesture(() => {
      if (
        !aliveRef.current ||
        gestureSeqRef.current !== seq ||
        draggingRef.current
      ) {
        return;
      }
      latest.current.onSeek(next);
    });
  }, []);

  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .maxPointers(1)
      .shouldCancelWhenOutside(false)
      .activeOffsetX([-DRAG_ACTIVATE_X, DRAG_ACTIVATE_X])
      .failOffsetY([-DRAG_FAIL_Y, DRAG_FAIL_Y])
      .onBegin((event) => {
        "worklet";
        startXSV.value = event.x;
      })
      .onStart((event) => {
        "worklet";
        if (!enabledSV.value) return;
        runOnJS(handlePanStart)(startXSV.value, event.translationX);
      })
      .onUpdate((event) => {
        "worklet";
        if (!enabledSV.value) return;
        runOnJS(handlePanMove)(startXSV.value, event.translationX);
      })
      .onEnd((event) => {
        "worklet";
        if (!enabledSV.value) return;
        runOnJS(handlePanEnd)(startXSV.value, event.translationX);
      })
      .onFinalize(() => {
        "worklet";
        runOnJS(handlePanFinalize)();
      });

    const tap = Gesture.Tap()
      .maxDistance(10)
      .maxDuration(400)
      .onEnd((event, success) => {
        "worklet";
        if (!success || !enabledSV.value) return;
        runOnJS(handleTap)(event.x);
      });

    return Gesture.Race(pan, tap);
  }, [
    enabledSV,
    handlePanEnd,
    handlePanFinalize,
    handlePanMove,
    handlePanStart,
    handleTap,
    startXSV,
  ]);

  const shown = dragSeconds ?? position;
  const progress = enabled ? playbackProgress(shown, duration) : 0;
  const dragging = dragSeconds !== null && enabled;
  const isReels = variant === "reels";

  function nudge(delta: number) {
    if (!latest.current.enabled) return;
    latest.current.onSeek(
      clampPlaybackTime(position + delta, latest.current.duration),
    );
  }

  const maxSeconds =
    Number.isFinite(duration) && duration > 0 ? Math.round(duration) : 0;
  const nowSeconds = Math.round(clampPlaybackTime(shown, duration));
  const tooltipLeft =
    barWidth > 0
      ? Math.max(
          0,
          Math.min(
            barWidth - TOOLTIP_WIDTH,
            progress * barWidth - TOOLTIP_WIDTH / 2,
          ),
        )
      : 0;

  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        onLayout={(event: LayoutChangeEvent) => {
          const { width } = event.nativeEvent.layout;
          widthRef.current = width;
          if (width !== barWidth) setBarWidth(width);
        }}
        style={[
          styles.root,
          { height: hitHeight },
          isReels ? styles.reelsRoot : styles.viewerRoot,
          style,
        ]}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityState={{ disabled: !enabled }}
        accessibilityValue={{
          min: 0,
          max: maxSeconds,
          now: nowSeconds,
          text: `${formatPlaybackClock(shown)} / ${formatPlaybackClock(duration)}`,
        }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(event) => {
          const action = event.nativeEvent.actionName;
          if (action === "increment") {
            nudge(ACCESSIBILITY_SEEK_SECONDS);
          } else if (action === "decrement") {
            nudge(-ACCESSIBILITY_SEEK_SECONDS);
          }
        }}
      >
        <View
          style={[styles.track, { backgroundColor: trackColor }]}
          pointerEvents="none"
        >
          <View
            style={[
              styles.fill,
              { width: `${progress * 100}%`, backgroundColor: fillColor },
            ]}
          />
          <View
            style={[
              styles.thumb,
              isReels ? styles.thumbReels : null,
              {
                left: `${progress * 100}%`,
                backgroundColor: thumbColor,
                opacity: isReels && !dragging ? 0 : 1,
              },
              dragging ? styles.thumbDragging : null,
            ]}
          />
        </View>
        {isReels && dragging ? (
          <View
            pointerEvents="none"
            style={[styles.tooltip, { left: tooltipLeft }]}
          >
            <AppText variant="micro" color={m3Media.ink} style={styles.tooltipText}>
              {formatPlaybackClock(shown)} / {formatPlaybackClock(duration)}
            </AppText>
          </View>
        ) : null}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  root: {
    justifyContent: "center",
  },
  viewerRoot: {
    flex: 1,
    minWidth: 48,
  },
  reelsRoot: {
    justifyContent: "flex-end",
    paddingBottom: REELS_TRACK_BOTTOM,
  },
  track: {
    width: "100%",
    height: 3,
    borderRadius: radius.extraSmall,
  },
  fill: {
    height: 3,
    borderRadius: radius.extraSmall,
  },
  thumb: {
    position: "absolute",
    top: -4.5,
    width: 12,
    height: 12,
    marginLeft: -6,
    borderRadius: radius.small,
  },
  thumbReels: {
    top: -5.5,
    width: 14,
    height: 14,
    marginLeft: -7,
    borderRadius: radius.small,
  },
  thumbDragging: {
    transform: [{ scale: 1.12 }],
  },
  tooltip: {
    position: "absolute",
    bottom: 14,
    width: TOOLTIP_WIDTH,
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radius.small,
    backgroundColor: withAlpha(m3Media.scrim, 0.66),
  },
  tooltipText: {
    fontVariant: ["tabular-nums"],
  },
});
