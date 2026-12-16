import { forwardRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";

import { colors, fonts, layout, radius, type as scale } from "@/lib/theme";
import { selection } from "@/lib/haptics";
import { AppText } from "./app-text";

interface FieldProps extends TextInputProps {
  label: string;
  hint?: string;
  error?: string | null;
  /** `underline` is the original; `filled` is the 48 dp raised control. */
  appearance?: "underline" | "filled";
  /** Rendered before the input, e.g. a country dial-code picker. */
  leading?: ReactNode;
  /** Rendered after the input, e.g. a unit or a count. */
  accessory?: ReactNode;
}

export const Field = forwardRef<ComponentRef<typeof TextInput>, FieldProps>(function Field(
  {
    label,
    hint,
    error,
    appearance = "underline",
    leading,
    accessory,
    style,
    onFocus,
    onBlur,
    ...rest
  },
  ref,
) {
  const [focused, setFocused] = useState(false);
  const filled = appearance === "filled";
  return (
    <View style={styles.wrap}>
      <AppText variant="label" style={styles.label}>
        {label}
      </AppText>
      <View
        style={[
          styles.row,
          filled ? styles.rowFilled : null,
          filled && focused ? styles.rowFilledFocused : null,
          filled && error ? styles.rowFilledError : null,
        ]}
      >
        {leading ? <View style={styles.leading}>{leading}</View> : null}
        <TextInput
          ref={ref}
          accessibilityLabel={label}
          placeholderTextColor={colors.moss}
          selectionColor={colors.signal}
          {...rest}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[
            styles.input,
            filled
              ? styles.inputFilled
              : {
                  borderBottomColor: error
                    ? colors.danger
                    : focused
                      ? colors.signal
                      : colors.edge,
                },
            style,
          ]}
        />
        {accessory ? <View style={styles.accessory}>{accessory}</View> : null}
      </View>
      {error ? (
        <AppText variant="micro" color={colors.danger} style={styles.helper} accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="micro" style={styles.helper}>
          {hint}
        </AppText>
      ) : null}
    </View>
  );
});

interface SegmentedProps<T extends string> {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (value: T) => void;
  label: string;
  disabled?: boolean;
  /** `pill` is the modern shape: capsule track, accent thumb, 44 dp. */
  variant?: "default" | "pill";
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  disabled = false,
  variant = "default",
}: SegmentedProps<T>) {
  const pill = variant === "pill";
  return (
    <View
      style={[styles.segmented, pill ? styles.segmentedPill : null]}
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityState={{ checked: active, disabled }}
            accessibilityLabel={option.label}
            disabled={disabled}
            onPress={() => {
              if (disabled) return;
              selection();
              onChange(option.value);
            }}
            style={({ pressed }) => [
              styles.segment,
              pill ? styles.segmentPill : null,
              active
                ? pill
                  ? styles.segmentPillActive
                  : styles.segmentActive
                : null,
              pressed ? { opacity: 0.7 } : null,
              disabled ? { opacity: 0.45 } : null,
            ]}
          >
            <AppText
              variant="body"
              color={
                active
                  ? pill
                    ? colors.accentInk
                    : colors.paper
                  : colors.ink
              }
              style={{ fontFamily: active ? fonts.uiMedium : fonts.ui }}
            >
              {option.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6 },
  label: { marginTop: 2 },
  row: { flexDirection: "row", alignItems: "flex-end" },
  rowFilled: {
    alignItems: "center",
    minHeight: 48,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: "transparent",
    backgroundColor: colors.raised,
    paddingHorizontal: 12,
  },
  rowFilledFocused: { borderColor: colors.signal },
  rowFilledError: { borderColor: colors.danger },
  input: {
    flex: 1,
    minHeight: layout.touch,
    borderBottomWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 0,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 16,
    lineHeight: 22,
  },
  inputFilled: {
    minHeight: 46,
    borderBottomWidth: 0,
    paddingVertical: 0,
  },
  leading: { paddingBottom: 2, paddingRight: 10 },
  accessory: { paddingBottom: 4, paddingLeft: 8 },
  helper: { marginTop: 2 },
  segmented: {
    flexDirection: "row",
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: radius.control,
    overflow: "hidden",
  },
  segmentedPill: {
    borderWidth: 0,
    backgroundColor: colors.raised,
    padding: 2,
    borderRadius: radius.pill,
  },
  segment: {
    flex: 1,
    minHeight: layout.touch,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
    // One step tighter than the track so the thumb sits concentrically.
    borderRadius: radius.control - 2,
  },
  segmentPill: { borderRadius: radius.pill },
  segmentActive: {
    backgroundColor: colors.ink,
  },
  segmentPillActive: {
    backgroundColor: colors.signal,
  },
});
