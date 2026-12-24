import { useEffect, useState } from "react";
import { View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { m3MotionPatterns } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { translateCurrent } from "@/lib/i18n/locales";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

/**
 * M3 linear progress indicator: 4dp height, full radius, active primary on
 * surfaceContainerHighest track. Determinate updates animate 300ms standard;
 * indeterminate work runs a continuous linear sheen (reduced motion: gentle
 * 2s opacity pulse).
 */
export function ProgressBar({
  value,
  label,
  height = 4,
  tone = colors.primary,
  live = false,
}: {
  /** 0..1. */
  value: number;
  label?: string;
  height?: number;
  tone?: string;
  /** Show movement while an indeterminate amount of work runs. */
  live?: boolean;
}) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const clamped = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  const percent = Math.round(clamped * 100);
  const target = clamped > 0 ? Math.max(2, percent) : 0;
  const [trackWidth, setTrackWidth] = useState(0);
  const sheenWidth = Math.max(24, trackWidth * 0.45);

  const fill = useSharedValue(target);
  const drift = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    fill.value = reduced
      ? target
      : withTiming(target, {
          duration: m3MotionPatterns.progress.determinateUpdate,
          easing: motion.easing.standard,
        });
  }, [fill, reduced, target]);

  useEffect(() => {
    if (!live || target === 0) {
      drift.value = 0;
      pulse.value = 1;
      return;
    }
    if (reduced) {
      pulse.value = withRepeat(
        withTiming(0.55, {
          duration: m3MotionPatterns.progress.reducedPulse / 2,
          easing: Easing.linear,
        }),
        -1,
        true,
      );
      return;
    }
    drift.value = 0;
    drift.value = withRepeat(
      withTiming(1, {
        duration: m3MotionPatterns.progress.circularRotation,
        easing: motion.easing.linear,
      }),
      -1,
      false,
    );
  }, [drift, live, pulse, reduced, target]);

  const fillStyle = useAnimatedStyle(() => {
    const scale = fill.value / 100;
    return {
      opacity: pulse.value,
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
      <Animated.View
        style={[
          styles.fill,
          { height, borderRadius: height / 2, backgroundColor: tone },
          fillStyle,
        ]}
      >
        {!reduced ? (
          <Animated.View
            style={[styles.sheen, { width: sheenWidth }, driftStyle]}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

const styles = createStyles(() => ({
  track: {
    width: "100%",
    overflow: "hidden",
    backgroundColor: colors.surfaceContainerHighest,
  },
  fill: {
    width: "100%",
    minWidth: 0,
    overflow: "hidden",
  },
  sheen: {
    height: "100%",
    backgroundColor: colors.primaryContainer,
  },
}));
