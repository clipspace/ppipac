import { useState, type ReactNode } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { checkboxNext } from "@/lib/checkbox";
import { selection } from "@/lib/haptics";
import { m3Shape, m3State } from "@/lib/m3";
import { createStyles, useThemeVersion, colors, withAlpha } from "@/lib/theme";
import { AppText } from "./app-text";
import { Icon } from "./icons";

/**
 * M3 Checkbox: 18×18 box, 2 radius, 2dp border, touch target 48, checked
 * primary/onPrimary, 40dp state layer. Disabled content 38%.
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
  useThemeVersion();
  const [pressed, setPressed] = useState(false);
  const tint = checked ? colors.primary : colors.onSurfaceVariant;
  return (
    <Pressable
      onPress={() => {
        const next = checkboxNext(checked, disabled);
        if (next === null) return;
        selection();
        onChange(next);
      }}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={label}
      hitSlop={4}
      style={[styles.row, disabled ? styles.disabled : null, style]}
    >
      <View style={styles.touch}>
        {pressed && !disabled ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              styles.stateLayer,
              { backgroundColor: withAlpha(String(tint), m3State.pressed) },
            ]}
          />
        ) : null}
        <View
          style={[
            styles.box,
            checked
              ? { backgroundColor: colors.primary, borderColor: colors.primary }
              : { borderColor: colors.onSurfaceVariant },
          ]}
        >
          {checked ? (
            <Icon name="check" size={14} color={colors.onPrimary} />
          ) : null}
        </View>
      </View>
      {children ? (
        <View style={styles.copy}>
          {typeof children === "string" ? (
            <AppText variant="bodySmall">{children}</AppText>
          ) : (
            children
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = createStyles(() => ({
  row: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 48 },
  touch: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  stateLayer: { borderRadius: m3Shape.full, width: 40, height: 40, alignSelf: "center", marginTop: 4 },
  box: {
    width: 18,
    height: 18,
    borderRadius: m3Shape.checkbox,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  copy: { flex: 1 },
  disabled: { opacity: m3State.disabledContent },
}));
