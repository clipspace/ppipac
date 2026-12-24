//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { colors } from "@/lib/theme";

/**
 * A quiet breathing block for loading placeholders. The pulse is deliberately
 * slower than a transition (it is ambient, not feedback); reduce motion pins it
 * at a single readable opacity instead.
 */
export function SkeletonBlock({
  style,
  radiusValue = 4,
  delay = 0,
  tone = colors.rule,
}: {
  style?: StyleProp<ViewStyle>;
  /** Corner radius in points. */
  radiusValue?: number;
  /** Stagger the breath across a row. */
  delay?: number;
  tone?: string;
}) {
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
        withTiming(0.55, { duration: 900, easing: Easing.inOut(Easing.quad) }),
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
