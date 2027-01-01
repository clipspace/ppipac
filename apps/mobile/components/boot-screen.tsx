import { useEffect } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

import { loadingMarkColor } from "@/lib/boot-mark";
import { translateCurrent } from "@/lib/i18n/locales";
import { colors } from "@/lib/theme";
import { PpipacMark } from "./ui/ppipac-mark";
import { Screen } from "./ui/screen";

/**
 * A quiet loading screen: just the brand mark breathing in the centre. The
 * localized "Loading…" is exposed to screen readers only; the wait itself
 * needs no status report. Reduce motion pins the mark still.
 */
export function BootScreen({ message }: { message?: string }) {
  const reduced = useReducedMotion();
  const { width, height } = useWindowDimensions();
  const markWidth = Math.min(144, Math.max(96, Math.min(width, height) * 0.3));
  const markColor = loadingMarkColor(colors.wall, colors.text, colors.accent);
  const pulse = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      pulse.value = 0;
      return;
    }
    pulse.value = withRepeat(
      withTiming(1, {
        duration: 1_400,
        easing: Easing.inOut(Easing.quad),
      }),
      -1,
      true,
    );
  }, [pulse, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: 0.62 + pulse.value * 0.38,
    transform: [{ scale: 0.96 + pulse.value * 0.04 }],
  }));

  return (
    <Screen edges={["top", "bottom"]}>
      <View
        style={styles.wrap}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={message ?? translateCurrent("media.loading")}
        accessibilityState={{ busy: true }}
        accessibilityLiveRegion="polite"
      >
        <Animated.View style={animated}>
          <PpipacMark width={markWidth} color={markColor} />
        </Animated.View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
    paddingVertical: 22,
  },
});
