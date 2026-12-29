//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { translateCurrent } from "@/lib/i18n/locales";
import { colors } from "@/lib/theme";

/**
 * A progress rule that moves between values instead of jumping.
 *
 * The fill keeps a small stub once work has begun so a slow first chunk still
 * reads as "started", and a soft highlight drifts across the filled part while
 * `live` is set, so a stalled-but-working transfer does not look frozen. It
 * never overshoots: the width is clamped and only real values are painted.
 */
export function ProgressBar({
  value,
  label,
  height = 6,
  tone = colors.signal,
  live = false,
}: {
  /** 0..1. */
  value: number;
  label?: string;
  height?: number;
  tone?: string;
  /** Show the drifting highlight while an indeterminate amount of work runs. */
  live?: boolean;
}) {
  const reduced = useReducedMotion();
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const percent = Math.round(clamped * 100);
  const indeterminate = live && clamped === 0;
  const target = clamped > 0 ? Math.max(2, percent) : 0;
  // The sheen travels in pixels; measuring the track keeps the drift smooth on
  // both the native and the web renderer, where percentage transforms differ.
  const [trackWidth, setTrackWidth] = useState(0);
  const sheenWidth = Math.max(24, trackWidth * 0.45);
  const segmentWidth = Math.max(32, trackWidth * 0.34);

  const fill = useSharedValue(target);
  const drift = useSharedValue(0);
  const slide = useSharedValue(0);

  useEffect(() => {
    fill.value = reduced
      ? target
      : withTiming(target, {
          duration: motion.duration.base,
          easing: motion.easing.out,
        });
  }, [fill, reduced, target]);

  useEffect(() => {
    if (!indeterminate || reduced) {
      slide.value = 0;
      return;
    }
    slide.value = 0;
    slide.value = withRepeat(
      withTiming(1, { duration: 1200, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
  }, [indeterminate, reduced, slide]);

  useEffect(() => {
    if (!live || reduced || target === 0 || indeterminate) {
      drift.value = 0;
      return;
    }
    drift.value = 0;
    drift.value = withRepeat(
      withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.ease) }),
      -1,
      false,
    );
  }, [drift, indeterminate, live, reduced, target]);

  // `width` is a layout property and repaints the row on every frame, so the
  // fill is always full width and only its transform changes. A scaleX happens
  // around the centre, so shift left by half of what the scale takes away to
  // keep the bar anchored to its left edge on native and web alike.
  const fillStyle = useAnimatedStyle(() => {
    const scale = fill.value / 100;
    return {
      transform: [
        { translateX: -(trackWidth * (1 - scale)) / 2 },
        { scaleX: scale },
      ],
    };
  });
  const driftStyle = useAnimatedStyle(() => ({
    opacity: drift.value === 0 ? 0 : 0.35,
    transform: [
      { translateX: -sheenWidth + drift.value * (trackWidth + sheenWidth) },
    ],
  }));
  const indeterminateStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateX:
          slide.value * Math.max(0, trackWidth - segmentWidth),
      },
    ],
  }));

  return (
    <View
      style={[styles.track, { height, borderRadius: height / 2 }]}
      accessibilityRole="progressbar"
      accessibilityLabel={label ?? translateCurrent("a11y.progress")}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      onLayout={(event) => {
        const next = event.nativeEvent.layout.width;
        if (next > 0 && next !== trackWidth) setTrackWidth(next);
      }}
    >
      {indeterminate ? (
        <Animated.View
          style={[
            styles.fill,
            {
              height,
              width: segmentWidth,
              borderRadius: height / 2,
              backgroundColor: tone,
            },
            indeterminateStyle,
          ]}
        />
      ) : (
        <Animated.View
          style={[
            styles.fill,
            { height, borderRadius: height / 2, backgroundColor: tone },
            fillStyle,
          ]}
        >
          <Animated.View
            style={[styles.sheen, { width: sheenWidth }, driftStyle]}
          />
        </Animated.View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: colors.ruleStrong,
  },
  fill: {
    width: "100%",
    minWidth: 0,
    overflow: "hidden",
  },
  sheen: {
    height: "100%",
    backgroundColor: colors.sheen,
  },
});
