//Co-created by ai DeepSeek V4.1 Flash 1017
import type { ReactNode } from "react";
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { tapLight } from "@/lib/haptics";

/**
 * Press feedback for rows and cards: the surface gives a fraction of a
 * millimetre under the finger, then springs back when it lifts. Both directions
 * use the stiff `press` spring; any overshoot is too small to see under the
 * finger.
 *
 * `containerStyle` is where width/flex belongs (the animated wrapper is the
 * flex item); `style` still goes to the Pressable, including its pressed state.
 */
export function PressableScale({
  children,
  containerStyle,
  pressedScale = 0.985,
  disabled,
  onPress,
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
        onPress={(event) => {
          if (!disabled) tapLight();
          onPress?.(event);
        }}
        onPressIn={(event) => {
          if (!reduced && !disabled) {
            held.value = withSpring(1, motion.spring.press);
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
