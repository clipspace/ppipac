import type { ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { checkboxNext } from "@/lib/checkbox";
import { selection } from "@/lib/haptics";
import { colors, radius } from "@/lib/theme";
import { AppText } from "./app-text";
import { Icon } from "./icons";

/**
 * The one checkbox: an 18 dp square, 6 dp corner, accent fill and a check when
 * on. It was three different shapes before (composer 15 dp, accounts 18 dp,
 * both glyphless) while the rest of the composer drew a check.
 */
export function Checkbox({
  checked,
  onChange,
  label,
  disabled = false,
  children,
  style,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Screen-reader name; the visible copy may live in `children`. */
  label: string;
  disabled?: boolean;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={() => {
        const next = checkboxNext(checked, disabled);
        if (next === null) return;
        selection();
        onChange(next);
      }}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.row,
        pressed ? { opacity: 0.7 } : null,
        disabled ? { opacity: 0.45 } : null,
        style,
      ]}
    >
      <View style={[styles.box, checked ? styles.boxOn : null]}>
        {checked ? (
          <Icon name="check" size={12} color={colors.accentInk} />
        ) : null}
      </View>
      {children ? (
        <View style={styles.copy}>
          {typeof children === "string" ? (
            <AppText variant="micro">{children}</AppText>
          ) : (
            children
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  box: {
    width: 18,
    height: 18,
    borderRadius: radius.compact,
    borderWidth: 1,
    borderColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
  },
  boxOn: { backgroundColor: colors.signal, borderColor: colors.signal },
  copy: { flex: 1 },
});
