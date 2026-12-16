import { Children, Fragment, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";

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
  onPress,
  danger = false,
  icon,
}: {
  label: string;
  value?: string;
  onPress: () => void;
  danger?: boolean;
  icon?: IconName;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      onPress={() => {
        tapLight();
        onPress();
      }}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.rowMain}>
        {icon ? (
          <Icon
            name={icon}
            size={24}
            color={danger ? colors.danger : colors.moss}
          />
        ) : null}
        <AppText variant="body" color={danger ? colors.danger : undefined}>
          {label}
        </AppText>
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
});
