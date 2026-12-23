import type { ReactNode } from "react";
import { StyleSheet, TextInput, View, type StyleProp, type ViewStyle } from "react-native";

import { IconButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { PressableScale } from "@/components/ui/pressable-scale";
import { colors, fonts } from "@/lib/theme";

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
 * The inbox's search pill: the same field sits above the share screen's chat
 * picker so conversation search looks and behaves the same everywhere.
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
  const glyph = <Icon name="search" size={18} color={colors.moss} />;
  return (
    <View style={[styles.pill, style]}>
      {onLeadingPress ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={leadingPressLabel ?? accessibilityLabel}
          accessibilityHint={leadingPressHint}
          onPress={onLeadingPress}
          style={styles.glyph}
        >
          {glyph}
        </PressableScale>
      ) : (
        <View style={styles.glyph} accessibilityElementsHidden importantForAccessibility="no">
          {glyph}
        </View>
      )}
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.moss}
        accessibilityLabel={accessibilityLabel}
        autoCapitalize="none"
        autoCorrect={false}
        autoFocus={autoFocus}
        maxLength={maxLength}
        returnKeyType="search"
        selectionColor={colors.signal}
        style={styles.input}
      />
      {value.length > 0 ? (
        <IconButton
          icon="close"
          label={clearLabel}
          size={16}
          color={colors.moss}
          onPress={() => onChangeText("")}
          style={styles.button}
        />
      ) : null}
      {trailing}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 14,
    paddingRight: 6,
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: colors.paperSunk,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
  },
  glyph: {
    width: 26,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    paddingVertical: 10,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  button: { width: 36, height: 36 },
});
