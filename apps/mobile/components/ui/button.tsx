import { useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { createStyles, colors, layout, m3Layout, m3Shape, m3State, useThemeVersion, withAlpha } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { AppText } from "./app-text";
import { Icon, type IconName } from "./icons";
import { PressableScale } from "./pressable-scale";

export type ButtonVariant =
  | "solid"
  | "signal"
  | "outline"
  | "quiet"
  | "danger"
  | "filled"
  | "tonal"
  | "outlined"
  | "text"
  | "elevated";

type CanonicalButton = "filled" | "tonal" | "outlined" | "text" | "elevated" | "filledError";

function canonicalVariant(variant: ButtonVariant): CanonicalButton {
  switch (variant) {
    case "tonal":
      return "tonal";
    case "outline":
    case "outlined":
      return "outlined";
    case "quiet":
    case "text":
      return "text";
    case "elevated":
      return "elevated";
    case "danger":
      return "filledError";
    case "solid":
    case "signal":
    case "filled":
    default:
      return "filled";
  }
}

interface ButtonProps extends PressableProps {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * M3 button (filled / tonal / outlined / text / elevated), 40 dp high with a
 * full pill radius, labelLarge label, state layer + Android ripple. Legacy
 * variant names (`solid`, `signal`, `outline`, `quiet`, `danger`) map onto
 * the canonical M3 variants.
 */
export function Button({
  variant = "filled",
  size = "md",
  icon,
  iconRight,
  loading = false,
  disabled,
  children,
  style,
  ...rest
}: ButtonProps) {
  useThemeVersion();
  const [pressed, setPressed] = useState(false);
  const kind = canonicalVariant(variant);
  const palette = {
    filled: {
      backgroundColor: colors.primary,
      borderColor: colors.primary,
      color: colors.onPrimary,
    },
    tonal: {
      backgroundColor: colors.secondaryContainer,
      borderColor: colors.secondaryContainer,
      color: colors.onSecondaryContainer,
    },
    outlined: {
      backgroundColor: "transparent",
      borderColor: colors.outline,
      color: colors.primary,
    },
    text: {
      backgroundColor: "transparent",
      borderColor: "transparent",
      color: colors.primary,
    },
    elevated: {
      backgroundColor: colors.surfaceContainerLow,
      borderColor: colors.surfaceContainerLow,
      color: colors.primary,
    },
    filledError: {
      backgroundColor: colors.error,
      borderColor: colors.error,
      color: colors.onError,
    },
  }[kind];
  const inactive = Boolean(disabled) || loading;
  const content =
    typeof children === "string" ? (
      <AppText variant="button" color={palette.color}>
        {children}
      </AppText>
    ) : (
      children
    );

  return (
    <PressableScale
      containerStyle={style}
      pressedScale={1}
      accessibilityRole="button"
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      hitSlop={4}
      android_ripple={{
        color: withAlpha(String(palette.color), m3State.ripplePressed),
        borderless: false,
      }}
      {...rest}
      onPressIn={(event) => {
        setPressed(true);
        rest.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        rest.onPressOut?.(event);
      }}
      style={[
        styles.base,
        {
          backgroundColor: inactive && kind !== "outlined" && kind !== "text"
            ? withAlpha(String(colors.onSurface), m3State.disabledContainer)
            : palette.backgroundColor,
          borderColor: inactive
            ? kind === "outlined"
              ? withAlpha(String(colors.onSurface), m3State.disabledContainer)
              : palette.borderColor
            : palette.borderColor,
          minHeight: m3Layout.buttonHeight,
          paddingHorizontal: size === "sm" ? 16 : 24,
        },
        kind === "elevated" ? styles.elevated : null,
      ]}
    >
      {pressed && !inactive ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.stateLayer,
            { backgroundColor: withAlpha(String(palette.color), m3State.pressed) },
          ]}
        />
      ) : null}
      {loading ? (
        <ActivityIndicator size="small" color={inactive ? colors.onSurfaceVariant : palette.color} />
      ) : (
        <View style={styles.content}>
          {icon ? (
            <Icon name={icon} size={18} color={inactive ? colors.onSurfaceVariant : palette.color} />
          ) : null}
          {typeof children === "string" ? (
            <AppText
              variant="button"
              color={inactive ? colors.onSurfaceVariant : palette.color}
            >
              {children}
            </AppText>
          ) : (
            content
          )}
          {iconRight ? (
            <Icon name={iconRight} size={18} color={inactive ? colors.onSurfaceVariant : palette.color} />
          ) : null}
        </View>
      )}
    </PressableScale>
  );
}

interface IconButtonProps extends PressableProps {
  icon: IconName;
  label: string;
  size?: number;
  color?: string;
  variant?: "standard" | "filled" | "tonal" | "outlined";
  style?: StyleProp<ViewStyle>;
}

/** M3 icon button: 40 visual / 48 touch, full-radius state layer. */
export function IconButton({
  icon,
  label,
  size = 24,
  color,
  variant = "standard",
  style,
  disabled,
  ...rest
}: IconButtonProps) {
  useThemeVersion();
  const [pressed, setPressed] = useState(false);
  const inactive = Boolean(disabled);
  const iconColor =
    color ??
    (variant === "filled"
      ? colors.onPrimary
      : variant === "tonal"
        ? colors.onSecondaryContainer
        : colors.onSurfaceVariant);
  const background =
    variant === "filled"
      ? colors.primary
      : variant === "tonal"
        ? colors.secondaryContainer
        : "transparent";
  const borderColor = variant === "outlined" ? colors.outline : "transparent";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive }}
      disabled={inactive}
      android_ripple={{
        color: withAlpha(
          String(variant === "filled" ? colors.onPrimary : variant === "tonal" ? colors.onSecondaryContainer : colors.onSurfaceVariant),
          m3State.ripplePressed,
        ),
        borderless: true,
      }}
      {...rest}
      onPress={(event) => {
        if (inactive) return;
        tapLight();
        rest.onPress?.(event);
      }}
      onPressIn={(event) => {
        setPressed(true);
        rest.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        rest.onPressOut?.(event);
      }}
      style={[styles.iconButton, style]}
    >
      <View
        style={[
          styles.iconSurface,
          {
            backgroundColor:
              inactive && variant !== "standard" && variant !== "outlined"
                ? withAlpha(String(colors.onSurface), m3State.disabledContainer)
                : background,
            borderColor:
              inactive && variant === "outlined"
                ? withAlpha(String(colors.onSurface), m3State.disabledContainer)
                : borderColor,
          },
        ]}
      >
        {pressed && !inactive ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.stateLayer,
              { backgroundColor: withAlpha(String(iconColor), m3State.pressed) },
            ]}
          />
        ) : null}
        <Icon
          name={icon}
          size={size}
          color={inactive ? colors.onSurfaceVariant : iconColor}
        />
      </View>
    </Pressable>
  );
}

/** M3 text button: labelLarge primary, 40 high, 12 horizontal padding. */
export function TextButton({
  children,
  onPress,
  disabled,
  color,
  style,
  accessibilityLabel,
}: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  color?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  useThemeVersion();
  const [pressed, setPressed] = useState(false);
  const tint = color ?? colors.primary;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? children}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      android_ripple={{
        color: withAlpha(String(tint), m3State.ripplePressed),
        borderless: false,
      }}
      onPress={() => {
        if (!disabled) tapLight();
        onPress();
      }}
      hitSlop={4}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      style={[styles.textButton, style]}
    >
      {pressed && !disabled ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.textStateLayer,
            { backgroundColor: withAlpha(String(tint), m3State.pressed) },
          ]}
        />
      ) : null}
      <AppText variant="button" color={disabled ? colors.onSurfaceVariant : tint}>
        {children}
      </AppText>
    </Pressable>
  );
}

const styles = createStyles(() => ({
  base: {
    borderRadius: m3Shape.full,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    overflow: "hidden",
  },
  elevated: {
    elevation: 1,
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 2,
    shadowOffset: { width: 0, height: 1 },
  },
  stateLayer: { borderRadius: m3Shape.full },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 8,
  },
  iconButton: {
    width: layout.touch,
    height: layout.touch,
    alignItems: "center",
    justifyContent: "center",
  },
  iconSurface: {
    width: 40,
    height: 40,
    borderRadius: m3Shape.full,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  textButton: {
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: m3Shape.full,
    justifyContent: "center",
    alignItems: "center",
    overflow: "hidden",
  },
  textStateLayer: { borderRadius: m3Shape.full },
}));
