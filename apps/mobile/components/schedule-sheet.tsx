import { Pressable, StyleSheet, View } from "react-native";

import { useI18n, type TranslationKey } from "@/lib/i18n";
import { SCHEDULE_PRESETS, formatDueTime } from "@/lib/scheduling";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

const PRESET_LABEL_KEYS: Record<string, TranslationKey> = {
  "later-today": "schedule.preset.laterToday",
  tomorrow: "schedule.preset.tomorrow",
  weekend: "schedule.preset.weekend",
  "next-week": "schedule.preset.nextWeek",
};

interface ScheduleSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Called with the chosen local time. The sheet closes afterwards. */
  onPick: (at: Date) => void;
  title: string;
  subtitle?: string;
  /** Optional row appended after the presets, such as "Clear reminder". */
  extra?: { label: string; onPress: () => void };
}

/**
 * Preset time picker shared by send later, snooze, and reminders. Mobile has
 * no native date picker dependency, so the options are fixed and always in
 * the future relative to the device clock.
 */
export function ScheduleSheet({
  visible,
  onClose,
  onPick,
  title,
  subtitle,
  extra,
}: ScheduleSheetProps) {
  useThemeVersion();
  const { t } = useI18n();
  const now = new Date();

  function choose(resolve: (now: Date) => Date) {
    onPick(resolve(now));
    onClose();
  }

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.72}>
      <View style={styles.header}>
        <AppText variant="section">{title}</AppText>
        {subtitle ? <AppText variant="meta">{subtitle}</AppText> : null}
      </View>
      <Rule />
      <View>
        {SCHEDULE_PRESETS.map((preset) => {
          const at = preset.resolve(now);
          const labelKey = PRESET_LABEL_KEYS[preset.id];
          const label = labelKey ? t(labelKey) : preset.label;
          return (
            <View key={preset.id}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${label}, ${formatDueTime(at)}`}
                onPress={() => choose(preset.resolve)}
                style={({ pressed }) => [
                  styles.row,
                  pressed ? { backgroundColor: colors.wash } : null,
                ]}
              >
                <Icon name="clock" size={17} color={colors.moss} />
                <AppText variant="body" style={styles.label}>
                  {label}
                </AppText>
                <AppText variant="micro" color={colors.moss}>
                  {formatDueTime(at)}
                </AppText>
              </Pressable>
              <Rule />
            </View>
          );
        })}
        {extra ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              extra.onPress();
              onClose();
            }}
            style={({ pressed }) => [
              styles.row,
              pressed ? { backgroundColor: colors.wash } : null,
            ]}
          >
            <AppText variant="body" color={colors.danger}>
              {extra.label}
            </AppText>
          </Pressable>
        ) : null}
      </View>
      <AppText variant="micro" color={colors.moss}>
        {t("schedule.note")}
      </AppText>
    </Sheet>
  );
}

const styles = createStyles(() => ({
  header: { gap: 3 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 50,
    paddingHorizontal: 8,
  },
  label: { flex: 1 },
}));
