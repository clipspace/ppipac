import { m3Durations, m3MotionPatterns } from "@/lib/m3-motion";
import { useReducedMotion } from "@/lib/reduced-motion";
//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * The updater's progress ring, a React Native port of Material 3's
 * `CircularWavyProgressIndicator`.
 *
 * Borrowed from androidx/androidx @ androidx-main (fetched 2026-12-13).
 * Licence: Apache-2.0, Copyright 2024 The Android Open Source Project.
 * https://www.apache.org/licenses/LICENSE-2.0
 * Ported from androidx.compose.material3:
 *   WavyProgressIndicator.kt
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/WavyProgressIndicator.kt
 *   internal/CircularWavyProgressModifiers.kt
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/internal/CircularWavyProgressModifiers.kt
 *   ProgressIndicator.kt
 *   https://raw.githubusercontent.com/androidx/androidx/androidx-main/compose/material3/material3/src/commonMain/kotlin/androidx/compose/material3/ProgressIndicator.kt
 *
 * Taken from AndroidX: the timing of the determinate sweep (300 ms), the
 * one-wavelength-per-second wave speed, the indeterminate cycle (6 s, sweep
 * 10 %→87 %, four eased 90° steps on top of three turns), the still ring when
 * accessibility asks for less motion, and the plain track cut back around the
 * active arc. The geometry itself, with its Apache header and the list of
 * deviations, lives in `lib/progress-ring.ts`.
 *
 * Rest is ours: this file — the UI-thread plumbing. The path string is rebuilt
 * inside `useAnimatedProps` from shared clock values, so no React render,
 * JS-thread work or layout pass happens per frame, and the wave phase is
 * snapped to 30 fps.
 */
import { useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedProps,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";;
import Svg, { Path } from "react-native-svg";

import { motion } from "@/lib/motion";
import {
  clamp01,
  indeterminateArc,
  M3_WAVE,
  progressPath,
  ringRadius,
  trackPath,
} from "@/lib/progress-ring";
import { useThemeVersion, colors } from "@/lib/theme";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/**
 * Material's indicator advances its wave every frame it is drawn on. We cap the
 * phase at 30 steps per second: more than that is invisible on a phone ring and
 * only costs path strings.
 */
const WAVE_FPS = 30;

/** A still quarter arc when motion is reduced: no spin, no travelling wave. */
const STILL_SWEEP = 0.25;

const DEG_TO_RAD = Math.PI / 180;

export function ProgressRing({
  size,
  fraction,
  indeterminate = false,
  stroke = 10,
  color = colors.primary,
  track = colors.secondaryContainer,
  amplitude = 1,
  wavelength,
}: {
  size: number;
  /** 0..1; anything else is clamped. */
  fraction: number;
  /** Grow/shrink a rotating arc instead of filling. For downloads without bytes. */
  indeterminate?: boolean;
  stroke?: number;
  color?: string;
  track?: string;
  /** Material's `amplitude`: 0 draws a plain arc, 1 the full wave. */
  amplitude?: number;
  /** Preferred wavelength in points; snapped so whole waves fit the ring. */
  wavelength?: number;
}) {
  useThemeVersion();
  const centre = size / 2;
  /** See `ringRadius`: room for the stroke and for the wave's crests. */
  const radius = ringRadius(size, stroke);
  const preferredWavelength = wavelength ?? size * M3_WAVE.wavelengthRatio;
  const wave = clamp01(amplitude);
  const gap = stroke * M3_WAVE.gapRatio;

  const reduced = useReducedMotion();

  // The server updates bytes in bursts; the arc catches up over 300 ms.
  const drawn = useSharedValue(clamp01(fraction));
  // 0..1 per second, i.e. one wavelength of travel per second.
  const phase = useSharedValue(0);
  // 0..1 over the six second indeterminate cycle.
  const cycle = useSharedValue(0);

  useEffect(() => {
    drawn.value = withTiming(clamp01(fraction), {
      duration: reduced ? m3Durations.short1 : m3MotionPatterns.progress.determinateUpdate,
      easing: motion.easing.standard,
    });
  }, [drawn, fraction, reduced]);

  useEffect(() => {
    if (reduced || wave <= 0) {
      phase.value = 0;
      return;
    }
    phase.value = 0;
    phase.value = withRepeat(
      withTiming(1, {
        duration: 1000 / M3_WAVE.waveSpeed,
        easing: motion.easing.linear,
      }),
      -1,
      false,
    );
  }, [phase, reduced, wave]);

  useEffect(() => {
    if (!indeterminate || reduced) {
      cycle.value = 0;
      return;
    }
    cycle.value = 0;
    cycle.value = withRepeat(
      withTiming(1, { duration: M3_WAVE.cycleMs, easing: motion.easing.linear }),
      -1,
      false,
    );
  }, [cycle, indeterminate, reduced]);

  const progressProps = useAnimatedProps(() => {
    let sweep = clamp01(drawn.value);
    let rotation = 0;
    if (indeterminate) {
      if (reduced) {
        sweep = STILL_SWEEP;
      } else {
        const arc = indeterminateArc(cycle.value);
        sweep = arc.sweep;
        rotation = arc.rotationDegrees * DEG_TO_RAD;
      }
    }
    const travelling =
      reduced || wave <= 0 ? 0 : Math.round(phase.value * WAVE_FPS) / WAVE_FPS;
    return {
      d: progressPath({
        cx: centre,
        cy: centre,
        radius,
        sweep,
        rotation,
        phase: travelling,
        amplitude: reduced ? 0 : wave,
        wavelength: preferredWavelength,
        stroke,
        gap,
      }),
    };
  });

  const trackProps = useAnimatedProps(() => {
    if (indeterminate) {
      if (reduced) {
        return {
          d: trackPath({
            cx: centre,
            cy: centre,
            radius,
            sweep: STILL_SWEEP,
            stroke,
            gap,
          }),
        };
      }
      const arc = indeterminateArc(cycle.value);
      return {
        d: trackPath({
          cx: centre,
          cy: centre,
          radius,
          sweep: arc.sweep,
          rotation: arc.rotationDegrees * DEG_TO_RAD,
          stroke,
          gap,
        }),
      };
    }
    return {
      d: trackPath({
        cx: centre,
        cy: centre,
        radius,
        sweep: clamp01(drawn.value),
        stroke,
        gap,
      }),
    };
  });

  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <AnimatedPath
          animatedProps={trackProps}
          stroke={track}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
        <AnimatedPath
          animatedProps={progressProps}
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </Svg>
    </View>
  );
}
