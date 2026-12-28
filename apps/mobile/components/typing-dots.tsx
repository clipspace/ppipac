import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { colors } from "@/lib/theme";
import {
  TYPING_DOTS,
  typingDotDelay,
  typingDotsWidth,
} from "@/lib/typing-dots";

/**
 * Three pulsing dots for an active typing indicator, inline in a subtitle.
 *
 * The width is fixed (`typingDotsWidth`) and only opacity and translateY
 * animate, so the text around it never reflows. Screen readers get the
 * localized `label` instead of the decorative dots, and reduced motion pins
 * them at a calm static opacity.
 */
export function TypingDots({
  label = "typing",
  color = colors.moss,
}: {
  label?: string;
  color?: string;
}) {
  const reduced = useReducedMotion() ?? false;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={label}
      accessibilityLiveRegion="polite"
      style={styles.row}
    >
      {Array.from({ length: TYPING_DOTS.count }, (_, index) => (
        <Dot key={index} index={index} color={color} reduced={reduced} />
      ))}
    </View>
  );
}

function Dot({
  index,
  color,
  reduced,
}: {
  index: number;
  color: string;
  reduced: boolean;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      cancelAnimation(progress);
      progress.value = 0;
      return;
    }
    progress.value = withDelay(
      typingDotDelay(index),
      withRepeat(
        withSequence(
          withTiming(1, {
            duration: TYPING_DOTS.liftMs,
            easing: Easing.out(Easing.quad),
          }),
          withTiming(0, {
            duration: TYPING_DOTS.dropMs,
            easing: Easing.in(Easing.quad),
          }),
          withDelay(TYPING_DOTS.pauseMs, withTiming(0, { duration: 0 })),
        ),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [index, progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: reduced
      ? TYPING_DOTS.reducedOpacity
      : TYPING_DOTS.restOpacity +
        (TYPING_DOTS.peakOpacity - TYPING_DOTS.restOpacity) * progress.value,
    transform: [{ translateY: -TYPING_DOTS.travel * progress.value }],
  }));

  return (
    <Animated.View
      accessible={false}
      importantForAccessibility="no"
      style={[styles.dot, { backgroundColor: color }, animated]}
    />
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: TYPING_DOTS.gap,
    width: typingDotsWidth(),
    height: TYPING_DOTS.size,
  },
  dot: {
    width: TYPING_DOTS.size,
    height: TYPING_DOTS.size,
    borderRadius: TYPING_DOTS.size / 2,
  },
});
