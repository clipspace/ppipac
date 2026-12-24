import type { ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { withAlpha } from "@/lib/m3";
import { m3Durations } from "@/lib/m3-motion";
import { colors, m3State, useThemeVersion } from "@/lib/theme";
import { useReducedMotion } from "@/lib/reduced-motion";
import { tapLight } from "@/lib/haptics";

/**
 * M3 press surface for rows, cards and buttons.
 *
 * State layer: 10% content color sustained while pressed (Android native
 * ripple where available); press animations come from M3 timing tokens and
 * respect reduced motion. Default `pressedScale` is 1 (no bounce); only FAB-like
 * callers opt into scale.
 */
export function PressableScale({
  children,
  containerStyle,
  pressedScale = 1,
  disabled,
  onPress,
  onPressIn,
  onPressOut,
  android_ripple,
  ...rest
}: PressableProps & {
  children: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  /** 1 disables the effect; FABs pass 0.96 per M3. */
  pressedScale?: number;
}) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const held = useSharedValue(0);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - held.value * (1 - pressedScale) }],
  }));

  return (
    <Animated.View style={[containerStyle, animated]}>
      <Pressable
        {...rest}
        disabled={disabled}
        android_ripple={
          android_ripple === undefined && !disabled
            ? {
                color: withAlpha(String(colors.onSurface), m3State.ripplePressed),
                borderless: false,
              }
            : android_ripple
        }
        onPress={(event) => {
          if (!disabled) tapLight();
          onPress?.(event);
        }}
        onPressIn={(event) => {
          if (!disabled && pressedScale !== 1) {
            held.value = reduced
              ? 1
              : withTiming(1, {
                  duration: m3Durations.short4,
                  easing: motion.easing.emphasized,
                });
          }
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          if (!reduced && pressedScale !== 1) {
            held.value = withTiming(0, {
              duration: m3Durations.short4,
              easing: motion.easing.emphasized,
            });
          } else if (reduced) {
            held.value = 0;
          }
          onPressOut?.(event);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
