import type { ReactNode } from "react";
import { Pressable, StyleSheet, TextInput, View, type StyleProp, type ViewStyle } from "react-native";

import { IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { m3Layout, m3Shape, m3State } from "@/lib/m3";
import {
  colors,
  createStyles,
  fonts,
  m3TypeScale,
  useThemeVersion,
  withAlpha,
} from "@/lib/theme";
import { selection } from "@/lib/haptics";

interface SearchFieldProps {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  accessibilityLabel: string;
  clearLabel: string;
  /** When set, the leading magnifier is a button (e.g. opens full search). */
  onLeadingPress?: () => void;
  leadingPressLabel?: string;
  leadingPressHint?: string;
  /** Extra control on the right, after the clear button. */
  trailing?: ReactNode;
  /** Focus the field when the screen opens (e.g. New chat). */
  autoFocus?: boolean;
  /** Maximum accepted input length, forwarded to TextInput. */
  maxLength?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * M3 Search bar: 56 high, full 28 radius, surfaceContainerHigh container,
 * leading 24 icon, placeholder/input bodyLarge. Floating elevation level 2.
 */
export function SearchField({
  value,
  onChangeText,
  placeholder,
  accessibilityLabel,
  clearLabel,
  onLeadingPress,
  leadingPressLabel,
  leadingPressHint,
  trailing,
  autoFocus = false,
  maxLength,
  style,
}: SearchFieldProps) {
  useThemeVersion();
  const glyph = <Icon name="search" size={24} color={colors.onSurfaceVariant} />;
  return (
    <View style={[styles.pill, style]}>
      {onLeadingPress ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={leadingPressLabel ?? accessibilityLabel}
          accessibilityHint={leadingPressHint}
          onPress={() => {
            selection();
            onLeadingPress();
          }}
          android_ripple={{
            color: withAlpha(String(colors.onSurfaceVariant), m3State.ripplePressed),
            borderless: true,
          }}
          style={styles.glyph}
        >
          {glyph}
        </Pressable>
      ) : (
        <View style={styles.glyph} accessibilityElementsHidden importantForAccessibility="no">
          {glyph}
        </View>
      )}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.onSurfaceVariant}
        accessibilityLabel={accessibilityLabel}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        maxLength={maxLength}
        returnKeyType="search"
        selectionColor={colors.primary}
        style={styles.input}
      />
      {value.length > 0 ? (
        <IconButton
          icon="close"
          label={clearLabel}
          size={18}
          color={colors.onSurfaceVariant}
          onPress={() => onChangeText("")}
          style={styles.button}
        />
      ) : null}
      {trailing}
    </View>
  );
}

const styles = createStyles(() => ({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 16,
    paddingRight: 8,
    minHeight: m3Layout.fieldHeight,
    borderRadius: m3Shape.full,
    backgroundColor: colors.surfaceContainerHigh,
    elevation: 2,
    shadowColor: colors.shadow,
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  glyph: {
    width: 40,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: m3Shape.full,
    overflow: "hidden",
  },
  input: {
    flex: 1,
    paddingVertical: 12,
    color: colors.onSurface,
    fontFamily: fonts.family,
    fontSize: m3TypeScale.bodyLarge.size,
    lineHeight: m3TypeScale.bodyLarge.lineHeight,
    letterSpacing: m3TypeScale.bodyLarge.letterSpacing,
  },
  button: { width: 44, height: 44 },
}));
