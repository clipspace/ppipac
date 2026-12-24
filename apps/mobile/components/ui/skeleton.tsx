//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { useReducedMotion } from "@/lib/reduced-motion";
import { motion } from "@/lib/motion";
import { m3MotionPatterns } from "@/lib/m3-motion";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

/**
 * M3 loading placeholder: shimmer/opacity pulse on surfaceContainerHighest,
 * clipped to the M3 shape radius; reduced motion pins a static readable tone.
 */
export function SkeletonBlock({
  style,
  radiusValue = 8,
  delay = 0,
  tone = colors.surfaceContainerHighest,
}: {
  style?: StyleProp<ViewStyle>;
  /** Corner radius in points. */
  radiusValue?: number;
  /** Stagger the breath across a row. */
  delay?: number;
  tone?: string;
}) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const pulse = useSharedValue(reduced ? 0.46 : 0.3);

  useEffect(() => {
    if (reduced) {
      pulse.value = 0.46;
      return;
    }
    pulse.value = withDelay(
      delay,
      withRepeat(
        withTiming(0.55, {
          duration: m3MotionPatterns.progress.reducedPulse / 2,
          easing: motion.easing.linear,
        }),
        -1,
        true,
      ),
    );
  }, [delay, pulse, reduced]);

  const animated = useAnimatedStyle(() => ({ opacity: pulse.value }));

  return (
    <Animated.View
      style={[
        { backgroundColor: tone, borderRadius: radiusValue },
        style,
        animated,
      ]}
    />
  );
}
