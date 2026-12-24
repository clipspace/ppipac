//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import { useReducedMotion } from "@/lib/reduced-motion";

import { motion } from "@/lib/motion";
import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";

/**
 * A block that arrives once, on mount: a short fade with a few points of lift.
 *
 * Use it for static sections and non-virtualized lists. Never mount it inside a
 * recycled list row — FlashList would replay it while scrolling. Rows that need
 * an entrance ask the screen for a shared driver instead.
 */
export function Reveal({
  children,
  delay = 0,
  distance = m3MotionPatterns.listItemAppear.travelY,
  duration = m3MotionPatterns.listItemAppear.duration,
  style,
}: {
  children: ReactNode;
  /** Stagger in milliseconds. Keep the total under ~120 ms. */
  delay?: number;
  /** Vertical lift in points. Small on purpose. */
  distance?: number;
  duration?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withDelay(
      delay,
      withTiming(1, {
        duration,
        easing: motion.easing.standardDecelerate,
      }),
    );
  }, [delay, duration, progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: reduced
      ? []
      : [{ translateY: (1 - progress.value) * distance }],
  }));

  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}
