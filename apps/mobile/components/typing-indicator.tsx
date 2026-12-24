import { motion } from "@/lib/motion";
import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";

function Dot({ delay, animate }: { delay: number; animate: boolean }) {
  useThemeVersion();
  const value = useSharedValue(0.25);

  useEffect(() => {
    if (!animate) {
      value.value = 0.6;
      return;
    }
    value.value = withDelay(
      delay,
      withRepeat(
        withSequence(
          withTiming(1, {
            duration: m3Durations.medium2,
            easing: motion.easing.standard,
          }),
          withTiming(0.25, {
            duration: m3Durations.medium2,
            easing: motion.easing.standard,
          }),
        ),
        -1,
        false,
      ),
    );
  }, [animate, delay, value]);

  const style = useAnimatedStyle(() => ({ opacity: value.value }));

  return <Animated.View style={[styles.dot, style]} />;
}

export function TypingDots({ label = "typing" }: { label?: string }) {
  useThemeVersion();
  const reduced = useReducedMotion();
  return (
    <View style={styles.row} accessibilityLabel={label} accessibilityLiveRegion="polite">
      <AppText variant="micro">{label}</AppText>
      <Dot delay={0} animate={!reduced} />
      <Dot delay={m3Durations.short3} animate={!reduced} />
      <Dot delay={m3Durations.medium2} animate={!reduced} />
    </View>
  );
}

const styles = createStyles(() => ({
  row: { flexDirection: "row", alignItems: "center", gap: 3 },
  dot: {
    width: 3,
    height: 3,
    borderRadius: radius.full,
    backgroundColor: colors.ink,
    marginTop: 2,
  },
}));
