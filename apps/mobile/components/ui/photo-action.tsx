//Co-created by ai DeepSeek V4.1 Flash 1017
import { ActivityIndicator, Pressable, StyleSheet } from "react-native";

import { radius, createStyles, useThemeVersion, colors } from "@/lib/theme";

import { AppText } from "./app-text";
import { Icon, type IconName } from "./icons";

/**
 * One action in a photo viewer's bar: an icon over a one-word label, 44 dp
 * tall, with the label as the accessible name. Both viewers (a message photo
 * and a profile photo) offer the same two, so they share the control.
 */
export function PhotoAction({
  icon,
  label,
  text,
  hint,
  busy,
  disabled,
  onPress,
}: {
  icon: IconName;
  label: string;
  text: string;
  hint?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  useThemeVersion();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...(hint ? { accessibilityHint: hint } : {})}
      accessibilityState={{ disabled: Boolean(disabled), busy: Boolean(busy) }}
      style={({ pressed }) => [
        styles.button,
        pressed ? { opacity: 0.6 } : null,
        disabled ? { opacity: 0.45 } : null,
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color={colors.text} />
      ) : (
        <Icon name={icon} size={20} color={colors.text} />
      )}
      <AppText variant="micro" color={colors.text}>
        {text}
      </AppText>
    </Pressable>
  );
}

const styles = createStyles(() => ({
  button: {
    minWidth: 64,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radius.medium,
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    backgroundColor: colors.tintSoft,
  },
}));
