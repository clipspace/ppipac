import type { ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { colors, fonts, layout, radius } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { AppText } from "./app-text";
import { Icon, type IconName } from "./icons";
import { PressableScale } from "./pressable-scale";

export type ButtonVariant = "solid" | "signal" | "outline" | "quiet" | "danger";

const fills: Record<ButtonVariant, { backgroundColor: string; borderColor: string }> = {
  solid: { backgroundColor: colors.ink, borderColor: colors.ink },
  signal: { backgroundColor: colors.signal, borderColor: colors.signal },
  outline: { backgroundColor: colors.transparent, borderColor: colors.edge },
  quiet: { backgroundColor: colors.transparent, borderColor: colors.transparent },
  danger: { backgroundColor: colors.transparent, borderColor: colors.danger },
};

const labels: Record<ButtonVariant, string> = {
  solid: colors.paper,
  signal: colors.paper,
  outline: colors.ink,
  quiet: colors.ink,
  danger: colors.danger,
};

interface ButtonProps extends PressableProps {
  variant?: ButtonVariant;
  size?: "sm" | "md";
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function Button({
  variant = "solid",
  size = "md",
  icon,
  iconRight,
  loading = false,
  disabled,
  children,
  style,
  ...rest
}: ButtonProps) {
  const height = size === "sm" ? layout.touch : 50;
  const textColor = labels[variant];
  const content =
    typeof children === "string" ? (
      <AppText variant="button" color={textColor}>
        {children}
      </AppText>
    ) : (
      children
    );

  return (
    <PressableScale
      containerStyle={style}
      pressedScale={0.97}
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled) || loading, busy: loading }}
      disabled={disabled || loading}
      hitSlop={4}
      {...rest}
      style={[
        styles.base,
        fills[variant],
        { minHeight: height, paddingHorizontal: size === "sm" ? 14 : 18 },
        disabled ? styles.disabled : null,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={textColor} />
      ) : (
        <View style={styles.content}>
          {icon ? <Icon name={icon} size={17} color={textColor} /> : null}
          {content}
          {iconRight ? <Icon name={iconRight} size={17} color={textColor} /> : null}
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
  style?: StyleProp<ViewStyle>;
}

export function IconButton({
  icon,
  label,
  size = 21,
  color = colors.ink,
  style,
  disabled,
  ...rest
}: IconButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      hitSlop={6}
      {...rest}
      onPress={(event) => {
        if (!disabled) tapLight();
        rest.onPress?.(event);
      }}
      style={({ pressed }) => [
        styles.iconButton,
        pressed ? { opacity: 0.6 } : null,
        disabled ? { opacity: 0.35 } : null,
        style,
      ]}
    >
      <Icon name={icon} size={size} color={color} />
    </Pressable>
  );
}

export function TextButton({
  children,
  onPress,
  disabled,
  color = colors.ink,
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
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? children}
      accessibilityState={{ disabled: Boolean(disabled) }}
      disabled={disabled}
      onPress={() => {
        if (!disabled) tapLight();
        onPress();
      }}
      hitSlop={8}
      style={({ pressed }) => [
        styles.textButton,
        pressed ? { opacity: 0.6 } : null,
        disabled ? { opacity: 0.4 } : null,
        style,
      ]}
    >
      <AppText
        style={{ fontFamily: fonts.uiMedium, color }}
        variant="body"
      >
        {children}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
  },
  disabled: { opacity: 0.45 },
  content: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
  },
  iconButton: {
    width: layout.touch,
    height: layout.touch,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
  },
  textButton: {
    minHeight: layout.touch,
    justifyContent: "center",
  },
});
