import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";

import { colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";

function Dot({ delay, animate }: { delay: number; animate: boolean }) {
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
          withTiming(1, { duration: 320 }),
          withTiming(0.25, { duration: 320 }),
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
  const reduced = useReducedMotion();
  return (
    <View style={styles.row} accessibilityLabel={label} accessibilityLiveRegion="polite">
      <AppText variant="micro">{label}</AppText>
      <Dot delay={0} animate={!reduced} />
      <Dot delay={130} animate={!reduced} />
      <Dot delay={260} animate={!reduced} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 3 },
  dot: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: colors.ink,
    marginTop: 2,
  },
});
