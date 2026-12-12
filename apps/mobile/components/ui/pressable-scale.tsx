//Co-created by ai DeepSeek V4.1 Flash 1017
import type { ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";

/**
 * Press feedback for rows and cards: the surface gives a fraction of a
 * millimetre under the finger, then springs back when it lifts. The press-in
 * is a short timing curve; only the release is sprung, so the motion cannot
 * wobble while the finger is down.
 *
 * `containerStyle` is where width/flex belongs (the animated wrapper is the
 * flex item); `style` still goes to the Pressable, including its pressed state.
 */
export function PressableScale({
  children,
  containerStyle,
  pressedScale = 0.985,
  disabled,
  onPressIn,
  onPressOut,
  ...rest
}: PressableProps & {
  children: ReactNode;
  containerStyle?: StyleProp<ViewStyle>;
  /** 1 disables the effect; 0.985 is a quiet default. */
  pressedScale?: number;
}) {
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
        onPressIn={(event) => {
          if (!reduced && !disabled) {
            held.value = withTiming(1, {
              duration: motion.duration.press,
              easing: motion.easing.out,
            });
          }
          onPressIn?.(event);
        }}
        onPressOut={(event) => {
          if (!reduced) held.value = withSpring(0, motion.spring.press);
          onPressOut?.(event);
        }}
      >
        {children}
      </Pressable>
    </Animated.View>
  );
}
