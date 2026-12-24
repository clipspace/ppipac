import { useReducedMotion } from "@/lib/reduced-motion";
import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import {
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";;
import {
  anchorFromRect,
  BURST_INSET,
  BURST_MS,
  BURST_SIZE,
  fireReactionBurst,
  placeBurst,
  subscribeBursts,
  TIMELINE,
  type BurstAnchor,
  type BurstRequest,
  type ReactionSide,
} from "@/lib/reaction-burst";
import { motion } from "@/lib/motion";
import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";

/**
 * The overlay that pops a reacted emoji out of a message.
 *
 * Mount `ReactionBurst` once at the chat screen root (it is
 * `pointerEvents="none"` and absolute, so it floats over the list) and fire the
 * burst from a row:
 *
 *   ref={bubbleRef}                                   // on the bubble View
 *   fireReactionBurstFromView(bubbleRef.current, "❤️");
 *
 * The row measures itself in window coordinates; the overlay subtracts its own
 * window origin and clamps the glyph inside its bounds, so the burst is never
 * clipped by a row, a swipe container or the first/last item of the list.
 *
 * Reduced motion is handled here: the event is dropped and nothing is drawn,
 * leaving the reaction chip as the only feedback (its current behaviour).
 */

/** Normalised progress at the end of each phase; `TIMELINE` is the source. */
const POP_FRACTION = TIMELINE.pop / BURST_MS;
const SETTLE_FRACTION = (TIMELINE.pop + TIMELINE.settle) / BURST_MS;
const HOLD_FRACTION = (TIMELINE.pop + TIMELINE.settle + TIMELINE.hold) / BURST_MS;

const BOX_INPUT = [0, POP_FRACTION, SETTLE_FRACTION, HOLD_FRACTION, 1] as const;
const SCALE_OUTPUT = [
  TIMELINE.scale.from,
  TIMELINE.scale.peak,
  TIMELINE.scale.rest,
  TIMELINE.scale.rest,
  TIMELINE.scale.gone,
] as const;
const OPACITY_OUTPUT = [
  TIMELINE.opacity.from,
  TIMELINE.opacity.peak,
  TIMELINE.opacity.rest,
  TIMELINE.opacity.rest,
  TIMELINE.opacity.gone,
] as const;
const LIFT_OUTPUT = [
  TIMELINE.lift.from,
  TIMELINE.lift.peak,
  TIMELINE.lift.rest,
  TIMELINE.lift.rest,
  TIMELINE.lift.gone,
] as const;
const DRIFT_OUTPUT = [
  TIMELINE.drift.from,
  TIMELINE.drift.peak,
  TIMELINE.drift.rest,
  TIMELINE.drift.rest,
  TIMELINE.drift.gone,
] as const;

interface LiveBurst {
  id: number;
  emoji: string;
  left: number;
  top: number;
}

/** The ref React Native hands back for a `View`; `measureInWindow` lives on it. */
export type ReactionBurstViewHandle = ComponentRef<typeof View>;

type ViewHandle = ReactionBurstViewHandle;

interface BurstBoxProps {
  emoji: string;
  left: number;
  top: number;
  size: number;
  sparks: boolean;
  onDone: () => void;
}

/** One glyph on its way through the timeline. Keyed by burst id, so each fire starts fresh. */
function BurstBox({ emoji, left, top, size, sparks, onDone }: BurstBoxProps) {
  useThemeVersion();
  const progress = useSharedValue(0);
  // The caller passes a fresh arrow on each render; keeping it in a ref stops
  // the effect (and therefore the burst) from restarting with it.
  const doneRef = useRef(onDone);
  doneRef.current = onDone;
  const notifyDone = useCallback(() => doneRef.current(), []);

  useEffect(() => {
    progress.value = 0;
    progress.value = withSequence(
      withTiming(POP_FRACTION, {
        duration: TIMELINE.pop,
        easing: motion.easing.emphasized,
      }),
      withTiming(SETTLE_FRACTION, {
        duration: TIMELINE.settle,
        easing: motion.easing.emphasized,
      }),
      withTiming(HOLD_FRACTION, {
        duration: TIMELINE.hold,
        easing: motion.easing.linear,
      }),
      withTiming(
        1,
        { duration: TIMELINE.fade, easing: motion.easing.emphasizedAccelerate },
        (finished) => {
          if (finished) runOnJS(notifyDone)();
        },
      ),
    );
  }, [notifyDone, progress]);

  const boxStyle = useAnimatedStyle(() => {
    const value = progress.value;
    return {
      opacity: interpolate(
        value,
        [...BOX_INPUT],
        [...OPACITY_OUTPUT],
        Extrapolation.CLAMP,
      ),
      transform: [
        {
          translateX: interpolate(
            value,
            [...BOX_INPUT],
            [...DRIFT_OUTPUT],
            Extrapolation.CLAMP,
          ),
        },
        {
          translateY: interpolate(
            value,
            [...BOX_INPUT],
            [...LIFT_OUTPUT],
            Extrapolation.CLAMP,
          ),
        },
        {
          scale: interpolate(
            value,
            [...BOX_INPUT],
            [...SCALE_OUTPUT],
            Extrapolation.CLAMP,
          ),
        },
      ],
    };
  });

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.box,
        { left, top, width: size, height: size },
        boxStyle,
      ]}
    >
      {sparks ? (
        <>
          <Spark progress={progress} angleDeg={-42} size={size} />
          <Spark progress={progress} angleDeg={42} size={size} />
        </>
      ) : null}
      <Text
        allowFontScaling={false}
        style={[styles.emoji, { fontSize: size, lineHeight: Math.round(size * 1.2) }]}
      >
        {emoji}
      </Text>
    </Animated.View>
  );
}

/**
 * Two thin lines leaving the glyph at the same time as the pop. Kept opt-in
 * (`sparks` prop): at a 20 dp glyph they are close to noise on a busy bubble.
 */
function Spark({
  progress,
  angleDeg,
  size,
}: {
  progress: SharedValue<number>;
  angleDeg: number;
  size: number;
}) {
  useThemeVersion();
  const style = useAnimatedStyle(() => {
    const value = progress.value;
    const grow = interpolate(
      value,
      [0, POP_FRACTION],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const opacity = interpolate(
      value,
      [0, POP_FRACTION * 0.6, POP_FRACTION, HOLD_FRACTION, 1],
      [0, 1, 1, 0, 0],
      Extrapolation.CLAMP,
    );
    return {
      opacity,
      transform: [
        { rotate: `${angleDeg}deg` },
        { translateY: -(size / 2 + 2 + grow * 4) },
      ],
    };
  });

  return (
    <Animated.View
      style={[
        styles.spark,
        { left: size / 2 - 0.75, top: size / 2 - 3 },
        style,
      ]}
    />
  );
}

export interface ReactionBurstProps {
  /** Glyph box and emoji font size in dp. Defaults to `BURST_SIZE` (26). */
  size?: number;
  /** Thin radiating lines. Off by default; verify on a device before enabling. */
  sparks?: boolean;
  /** Clamp distance from the overlay edge. */
  inset?: number;
}

export function ReactionBurst({
  size = BURST_SIZE,
  sparks = false,
  inset = BURST_INSET,
}: ReactionBurstProps) {
  useThemeVersion();
  const reducedMotion = useReducedMotion();
  const window = useWindowDimensions();
  const reducedRef = useRef(reducedMotion);
  const windowRef = useRef(window);
  reducedRef.current = reducedMotion;
  windowRef.current = window;

  const hostRef = useRef<ViewHandle>(null);
  const metricsRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const nextId = useRef(0);

  const [burst, setBurst] = useState<LiveBurst | null>(null);
  /** Only the burst that finished may clear it; a newer one may already be live. */
  const dismiss = useCallback((id: number) => {
    setBurst((current) => (current && current.id === id ? null : current));
  }, []);

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    metricsRef.current = { x: 0, y: 0, width, height };
    hostRef.current?.measureInWindow((x, y, measuredWidth, measuredHeight) => {
      metricsRef.current = {
        x,
        y,
        width: measuredWidth || width,
        height: measuredHeight || height,
      };
    });
  }, []);

  const handleBurst = useCallback(
    (request: BurstRequest) => {
      if (reducedRef.current) return;
      const metrics = metricsRef.current;
      const fallback = windowRef.current;
      const anchor: BurstAnchor = metrics
        ? { x: request.anchor.x - metrics.x, y: request.anchor.y - metrics.y }
        : request.anchor;
      const bounds = metrics
        ? { width: metrics.width, height: metrics.height }
        : { width: fallback.width, height: fallback.height };
      const placement = placeBurst(anchor, { size, inset, bounds });
      nextId.current += 1;
      setBurst({
        id: nextId.current,
        emoji: request.emoji,
        left: placement.left,
        top: placement.top,
      });
    },
    [inset, size],
  );

  useEffect(() => subscribeBursts(handleBurst), [handleBurst]);

  return (
    <View
      ref={hostRef}
      onLayout={onLayout}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={StyleSheet.absoluteFill}
    >
      {burst ? (
        <BurstBox
          key={burst.id}
          emoji={burst.emoji}
          left={burst.left}
          top={burst.top}
          size={size}
          sparks={sparks}
          onDone={() => dismiss(burst.id)}
        />
      ) : null}
    </View>
  );
}

/**
 * Measure a bubble and fire its burst in one call. This is the whole wiring
 * step for `message-row.tsx`; the measurement is asynchronous, so the heart
 * starts one frame after the tap.
 */
export function fireReactionBurstFromView(
  view: ViewHandle | null,
  emoji: string,
  side: ReactionSide = "out",
): void {
  if (!view) return;
  view.measureInWindow((x, y, width, height) => {
    // A row that unmounted mid-press reports an empty rect; skip that burst.
    if (width <= 0 || height <= 0) return;
    fireReactionBurst(anchorFromRect({ x, y, width, height }, side), emoji);
  });
}

const styles = createStyles(() => ({
  box: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
  },
  emoji: {
    textAlign: "center",
    textAlignVertical: "center",
    includeFontPadding: false,
  },
  spark: {
    position: "absolute",
    width: 1.5,
    height: 6,
    borderRadius: radius.extraSmall,
    backgroundColor: colors.accent,
  },
}));
