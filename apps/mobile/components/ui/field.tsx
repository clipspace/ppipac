import { forwardRef, useEffect, useState, type ComponentRef, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
  type TextInputProps,
} from "react-native";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { motion } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reduced-motion";
import { m3Layout, m3Shape } from "@/lib/m3";
import { m3Durations } from "@/lib/m3-motion";
import {
  colors,
  createStyles,
  fonts,
  layout,
  m3State,
  m3TypeScale,
  useThemeVersion,
  withAlpha,
} from "@/lib/theme";
import { selection } from "@/lib/haptics";
import { AppText } from "./app-text";

interface FieldProps extends TextInputProps {
  label: string;
  hint?: string;
  error?: string | null;
  /** M3 text field style: `filled` (filled container) or `outlined`. */
  appearance?: "underline" | "outline" | "filled";
  /** Rendered before the input, e.g. a country dial-code picker. */
  leading?: ReactNode;
  /** Rendered after the input, e.g. a unit or a count. */
  accessory?: ReactNode;
}

/**
 * M3 Text field (docs/M3-DESIGN.md §6): 56 high, 4 radius, bodyLarge input,
 * bodySmall floating label/supporting text. `filled` uses the
 * surfaceContainerHighest container with 4/4/0/0 corners and a 1dp bottom
 * indicator (2dp primary on focus, error when invalid); default is outlined
 * with 1dp outline (2dp primary/error).
 */
export const Field = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(
  function Field(
    {
      label,
      hint,
      error,
      appearance = "outline",
      leading,
      accessory,
      style,
      onFocus,
      onBlur,
      ...rest
    },
    ref,
  ) {
    useThemeVersion();
    const [focused, setFocused] = useState(false);
    const filled = appearance === "filled";
    const borderColor = error
      ? colors.error
      : focused
        ? colors.primary
        : colors.outline;
    return (
      <View style={styles.wrap}>
        <View
          style={[
            styles.container,
            filled
              ? {
                  backgroundColor: colors.surfaceContainerHighest,
                  borderTopLeftRadius: m3Shape.extraSmall,
                  borderTopRightRadius: m3Shape.extraSmall,
                  borderBottomLeftRadius: m3Shape.none,
                  borderBottomRightRadius: m3Shape.none,
                  borderBottomWidth: focused || error ? 2 : 1,
                  borderBottomColor:
                    error
                      ? colors.error
                      : focused
                        ? colors.primary
                        : colors.onSurfaceVariant,
                }
              : {
                  backgroundColor: "transparent",
                  borderRadius: m3Shape.extraSmall,
                  borderWidth: focused || error ? 2 : 1,
                  borderColor,
                },
          ]}
        >
          <View
            pointerEvents="none"
            style={[
              styles.floatingLabel,
              {
                backgroundColor: filled
                  ? colors.surfaceContainerHighest
                  : colors.surface,
              },
            ]}
          >
            <AppText
              variant="micro"
              color={
                error
                  ? colors.error
                  : focused
                    ? colors.primary
                    : colors.onSurfaceVariant
              }
            >
              {label}
            </AppText>
          </View>
          {leading ? <View style={styles.leading}>{leading}</View> : null}
          <TextInput
            ref={ref}
            accessibilityLabel={label}
            placeholderTextColor={colors.onSurfaceVariant}
            selectionColor={colors.primary}
            {...rest}
            onFocus={(event) => {
              setFocused(true);
              onFocus?.(event);
            }}
            onBlur={(event) => {
              setFocused(false);
              onBlur?.(event);
            }}
            style={[styles.input, style]}
          />
          {accessory ? <View style={styles.accessory}>{accessory}</View> : null}
        </View>
        {error ? (
          <AppText
            variant="micro"
            color={colors.error}
            style={styles.helper}
            accessibilityLiveRegion="polite"
          >
            {error}
          </AppText>
        ) : hint ? (
          <AppText variant="micro" color={colors.onSurfaceVariant} style={styles.helper}>
            {hint}
          </AppText>
        ) : null}
      </View>
    );
  },
);

interface SegmentedProps<T extends string> {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  /** Both variants render M3 segmented buttons; `pill` keeps the full radius. */
  variant?: "default" | "pill";
}

/**
 * M3 segmented button group: 40 high, full pill shape, 1dp outline border,
 * selected segment secondaryContainer/onSecondaryContainer with an animated
 * sliding thumb (300ms emphasized; snaps under reduced motion).
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
  variant: _variant = "default",
}: SegmentedProps<T>) {
  useThemeVersion();
  const reduced = useReducedMotion();
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  const [trackWidth, setTrackWidth] = useState(0);
  const thumbX = useSharedValue(0);

  useEffect(() => {
    if (trackWidth <= 0 || options.length === 0) return;
    const target = (trackWidth / options.length) * activeIndex;
    thumbX.value = reduced
      ? target
      : withTiming(target, {
          duration: m3Durations.medium2,
          easing: motion.easing.emphasized,
        });
  }, [activeIndex, options.length, reduced, thumbX, trackWidth]);

  const thumbStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: thumbX.value }],
  }));

  const onLayout = (event: LayoutChangeEvent) => {
    setTrackWidth(event.nativeEvent.layout.width);
    const target = (event.nativeEvent.layout.width / options.length) * activeIndex;
    thumbX.value = target;
  };

  return (
    <View
      style={styles.segmented}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      <View
        style={styles.segmentedTrack}
        onLayout={onLayout}
        pointerEvents="box-none"
      >
        {trackWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.segmentThumb,
              { width: trackWidth / options.length },
              thumbStyle,
            ]}
          />
        ) : null}
        {options.map((option) => {
          const active = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: active, disabled }}
              accessibilityLabel={option.label}
              disabled={disabled}
              android_ripple={{
                color: withAlpha(
                  String(colors.onSurface),
                  m3State.ripplePressed,
                ),
                borderless: false,
              }}
              onPress={() => {
                if (disabled) return;
                selection();
                onChange(option.value);
              }}
              style={styles.segment}
            >
              <AppText
                variant="label"
                color={
                  disabled
                    ? colors.onSurfaceVariant
                    : active
                      ? colors.onSecondaryContainer
                      : colors.onSurfaceVariant
                }
                numberOfLines={1}
                style={[
                  styles.segmentLabel,
                  active ? { fontWeight: "500" } : null,
                ]}
              >
                {option.label}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  wrap: { gap: 6 },
  container: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: m3Layout.fieldHeight,
    paddingHorizontal: 16,
    position: "relative",
  },
  floatingLabel: {
    position: "absolute",
    top: -8,
    left: 12,
    paddingHorizontal: 4,
    zIndex: 1,
  },
  input: {
    flex: 1,
    minHeight: m3Layout.fieldHeight - 8,
    paddingVertical: 12,
    paddingHorizontal: 0,
    color: colors.onSurface,
    fontFamily: fonts.family,
    fontSize: m3TypeScale.bodyLarge.size,
    lineHeight: m3TypeScale.bodyLarge.lineHeight,
    letterSpacing: m3TypeScale.bodyLarge.letterSpacing,
  },
  leading: { paddingRight: 12 },
  accessory: { paddingLeft: 8 },
  helper: { marginTop: 4, paddingHorizontal: 16 },
  segmented: {
    borderRadius: m3Shape.full,
    borderWidth: 1,
    borderColor: colors.outline,
    overflow: "hidden",
  },
  segmentedTrack: {
    flexDirection: "row",
    minHeight: m3Layout.buttonHeight,
    position: "relative",
  },
  segmentThumb: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: colors.secondaryContainer,
  },
  segment: {
    flex: 1,
    minHeight: m3Layout.buttonHeight,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    zIndex: 1,
  },
  segmentLabel: { textAlign: "center" },
}));
