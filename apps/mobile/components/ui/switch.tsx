import { useEffect } from "react";
import { Pressable, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { m3Shape, m3State, withAlpha } from "@/lib/m3";
import { m3Durations } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { colors, m3Layout, useThemeVersion } from "@/lib/theme";

/**
 * M3 Switch: 52×32 track (full radius), 24/28 thumb, 48 touch target.
 * Off: surfaceContainerHighest + 2dp outline, thumb outline.
 * On: primary track, onPrimary thumb. Thumb eases 200ms `emphasized`.
 */
export function Switch({
  value,
  onValueChange,
  disabled = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const progress = useSharedValue(value ? 1 : 0);

  useEffect(() => {
    if (reduced) {
      progress.value = value ? 1 : 0;
      return;
    }
    progress.value = withTiming(value ? 1 : 0, {
      duration: m3Durations.short4,
      easing: motion.easing.emphasized,
    });
  }, [progress, reduced, value]);

  const onTrack = String(colors.primary);
  const offTrack = String(colors.surfaceContainerHighest);
  const onBorder = String(colors.primary);
  const offBorder = String(colors.outline);
  const onThumb = String(colors.onPrimary);
  const offThumb = String(colors.outline);
  const trackWidth = m3Layout.switchTrackWidth;
  const trackHeight = m3Layout.switchTrackHeight;

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: progress.value > 0.5 ? onTrack : offTrack,
    borderColor: progress.value > 0.5 ? onBorder : offBorder,
  }));

  const thumbStyle = useAnimatedStyle(() => {
    const size = 24 + progress.value * 4;
    return {
      width: size,
      height: size,
      borderRadius: size / 2,
      left: 4 + progress.value * (trackWidth - 8 - 28),
      top: (trackHeight - size) / 2,
      backgroundColor: progress.value > 0.5 ? onThumb : offThumb,
    };
  });

  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ checked: value, disabled }}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      hitSlop={8}
      android_ripple={{
        color: withAlpha(String(value ? colors.primary : colors.onSurface), m3State.ripplePressed),
        borderless: true,
      }}
      style={[
        {
          minWidth: m3Layout.switchTrackWidth,
          minHeight: 48,
          justifyContent: "center",
          alignItems: "center",
          opacity: disabled ? m3State.disabledContent : 1,
        },
        style,
      ]}
    >
      <Animated.View
        style={[
          {
            width: m3Layout.switchTrackWidth,
            height: m3Layout.switchTrackHeight,
            borderRadius: m3Shape.full,
            borderWidth: 2,
          },
          trackStyle,
        ]}
      >
        <Animated.View
          style={[
            {
              position: "absolute",
            },
            thumbStyle,
          ]}
        />
      </Animated.View>
    </Pressable>
  );
}
