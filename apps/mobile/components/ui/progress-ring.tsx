//Co-created by ai DeepSeek V4.1 Flash 1017
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { ringPaths } from "@/lib/progress-ring";
import { colors } from "@/lib/theme";

/**
 * The updater's progress ring: a quiet wavy track with the filled part drawn
 * over it in the same phase, so a full ring is one clean line rather than two.
 * Geometry lives in `lib/progress-ring.ts`; this file only picks colours,
 * sizes and — when the server does not report bytes — the spinning arc.
 */
export function ProgressRing({
  size,
  fraction,
  indeterminate = false,
  stroke = 10,
  color = colors.signal,
  track = colors.edge,
  amplitude,
  wavelength,
}: {
  size: number;
  /** 0..1; anything else is clamped. */
  fraction: number;
  /** Spin a fixed arc instead of filling. For downloads without byte counts. */
  indeterminate?: boolean;
  stroke?: number;
  color?: string;
  track?: string;
  amplitude?: number;
  wavelength?: number;
}) {
  const centre = size / 2;
  const wobble = amplitude ?? Math.max(2, stroke * 0.55);
  const radius = centre - stroke / 2 - wobble - 1;

  // `expo-updates` downloads the JavaScript bundle without reporting bytes, so
  // that path can only show motion, not a percentage. No fake progress here.
  const shown = indeterminate ? 0.22 : fraction;
  const { track: trackPath, progress: path } = ringPaths({
    cx: centre,
    cy: centre,
    radius,
    fraction: shown,
    amplitude: wobble,
    wavelength: wavelength ?? stroke * 4,
    steps: 360,
  });

  const spin = useSharedValue(0);
  useEffect(() => {
    if (!indeterminate) {
      spin.value = 0;
      return;
    }
    spin.value = 0;
    spin.value = withRepeat(
      withTiming(360, { duration: 1600, easing: Easing.linear }),
      -1,
      false,
    );
  }, [indeterminate, spin]);
  const spinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spin.value}deg` }],
  }));

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Path
          d={trackPath}
          stroke={track}
          strokeWidth={stroke}
          strokeLinecap="butt"
          fill="none"
        />
      </Svg>
      {shown > 0 ? (
        <Animated.View style={[StyleSheet.absoluteFill, spinStyle]}>
          <Svg width={size} height={size}>
            <Path
              d={path}
              stroke={color}
              strokeWidth={stroke}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
        </Animated.View>
      ) : null}
    </View>
  );
}
