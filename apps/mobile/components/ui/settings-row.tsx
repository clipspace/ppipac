import { Children, Fragment, type ReactNode } from "react";
import { Pressable, StyleSheet, Switch, View } from "react-native";

import { colors, rules } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { AppText } from "./app-text";
import { Icon, type IconName } from "./icons";
import { Rule } from "./rule";

/**
 * One destination inside a cluster: the label on the left, the current value
 * (or just a chevron when there is nothing worth summarising) on the right.
 *
 * `icon` is only used by the settings index; a section row stays text-only so
 * the two shapes share one accessibility contract.
 */
export function SettingsRow({
  label,
  value,
  subtitle,
  onPress,
  danger = false,
  disabled = false,
  icon,
}: {
  label: string;
  value?: string;
  /** A second, muted line under the label (used by Feedback). */
  subtitle?: string;
  onPress: () => void;
  danger?: boolean;
  disabled?: boolean;
  icon?: IconName;
}) {
  const spoken = [label, subtitle, value].filter(Boolean).join(", ");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={() => {
        if (disabled) return;
        tapLight();
        onPress();
      }}
      style={({ pressed }) => [
        styles.row,
        pressed ? styles.pressed : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <View style={styles.rowMain}>
        {icon ? (
          <Icon
            name={icon}
            size={24}
            color={danger ? colors.danger : colors.moss}
          />
        ) : null}
        <View style={styles.rowCopy}>
          <AppText variant="body" color={danger ? colors.danger : undefined}>
            {label}
          </AppText>
          {subtitle ? (
            <AppText variant="meta" color={colors.moss}>
              {subtitle}
            </AppText>
          ) : null}
        </View>
      </View>
      <View style={styles.rowAside}>
        {value ? (
          <AppText variant="meta" numberOfLines={1} style={styles.rowValue}>
            {value}
          </AppText>
        ) : null}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Icon
            name="chevronRight"
            size={16}
            color={danger ? colors.danger : colors.moss}
          />
        </View>
      </View>
    </Pressable>
  );
}

/**
 * A row whose right-hand control is an on/off switch. Same height, spacing and
 * hairline as {@link SettingsRow}, so a settings cluster can mix destinations
 * and toggles without two different rhythms.
 */
export function SettingsSwitchRow({
  label,
  hint,
  value,
  onValueChange,
  disabled = false,
  icon,
}: {
  label: string;
  hint?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  icon?: IconName;
}) {
  return (
    <View style={styles.row}>
      <View style={styles.rowMain}>
        {icon ? (
          <Icon name={icon} size={24} color={colors.moss} />
        ) : null}
        <View style={styles.rowCopy}>
          <AppText variant="body">{label}</AppText>
          {hint ? (
            <AppText variant="meta" color={colors.moss}>
              {hint}
            </AppText>
          ) : null}
        </View>
      </View>
      <Switch
        accessibilityLabel={hint ? `${label}. ${hint}` : label}
        value={value}
        onValueChange={onValueChange}
        disabled={disabled}
        trackColor={{ false: colors.wash, true: colors.signal }}
        thumbColor={colors.ink}
        ios_backgroundColor={colors.wash}
      />
    </View>
  );
}

/** Rows with a hairline between them and none after the last one. */
export function RowList({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? <Rule color={colors.rule} style={styles.hairline} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: 56,
    paddingVertical: 6,
  },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 12, flexShrink: 1 },
  rowCopy: { flexShrink: 1, gap: 2 },
  rowAside: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    flexShrink: 1,
  },
  rowValue: { color: colors.moss, textAlign: "right", flexShrink: 1 },
  hairline: { height: rules.line, marginLeft: 47 },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.45 },
});
