import { Children, Fragment, type ReactNode } from "react";
import { Pressable, View } from "react-native";

import {
  createStyles,
  colors,
  m3Layout,
  m3State,
  rules,
  useThemeVersion,
  withAlpha,
} from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { AppText } from "./app-text";
import { Icon, type IconName } from "./icons";
import { Rule } from "./rule";
import { Switch } from "./switch";

/**
 * M3 list item destination: 56/72 high, 16 horizontal padding, leading 24 icon,
 * primary bodyLarge onSurface, secondary bodyMedium onSurfaceVariant, trailing
 * value + chevron, 1dp outlineVariant divider inset 16.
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
  useThemeVersion();
  const spoken = [label, subtitle, value].filter(Boolean).join(", ");
  const ink = danger ? String(colors.error) : String(colors.onSurface);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityState={{ disabled }}
      disabled={disabled}
      android_ripple={{
        color: withAlpha(ink, m3State.ripplePressed),
        borderless: false,
      }}
      onPress={() => {
        if (disabled) return;
        tapLight();
        onPress();
      }}
      style={[
        styles.row,
        subtitle ? { minHeight: m3Layout.listRowTwoLine } : null,
        disabled ? styles.disabled : null,
      ]}
    >
      <View style={styles.rowMain}>
        {icon ? (
          <Icon
            name={icon}
            size={24}
            color={danger ? colors.error : colors.onSurfaceVariant}
          />
        ) : null}
        <View style={styles.rowCopy}>
          <AppText variant="body" color={danger ? colors.error : colors.onSurface}>
            {label}
          </AppText>
          {subtitle ? (
            <AppText variant="meta" color={colors.onSurfaceVariant}>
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
            size={20}
            color={danger ? colors.error : colors.onSurfaceVariant}
          />
        </View>
      </View>
    </Pressable>
  );
}

/** M3 list item with a Switch (52×32 track, 48 touch). */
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
  useThemeVersion();
  return (
    <View
      style={[
        styles.row,
        hint ? { minHeight: m3Layout.listRowTwoLine } : null,
      ]}
    >
      <View style={styles.rowMain}>
        {icon ? (
          <Icon name={icon} size={24} color={colors.onSurfaceVariant} />
        ) : null}
        <View style={styles.rowCopy}>
          <AppText variant="body">{label}</AppText>
          {hint ? (
            <AppText variant="meta" color={colors.onSurfaceVariant}>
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
      />
    </View>
  );
}

/** Rows with a 1dp outlineVariant hairline inset 16 between them. */
export function RowList({ children }: { children: ReactNode }) {
  useThemeVersion();
  const rows = Children.toArray(children);
  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? (
            <Rule color={colors.outlineVariant} style={styles.hairline} />
          ) : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

const styles = createStyles(() => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    minHeight: m3Layout.listRowOneLine,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  rowMain: { flexDirection: "row", alignItems: "center", gap: 16, flexShrink: 1 },
  rowCopy: { flexShrink: 1, gap: 2 },
  rowAside: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    flexShrink: 1,
  },
  rowValue: { color: colors.onSurfaceVariant, textAlign: "right", flexShrink: 1 },
  hairline: { height: rules.visible, marginLeft: 16, marginRight: 16 },
  disabled: { opacity: m3State.disabledContent },
}));
