import { Pressable, StyleSheet, View } from "react-native";

import { useI18n } from "@/lib/i18n";
import {
  PIN_DURATION_OPTIONS,
  type PinDurationSeconds,
} from "@/lib/pinned-message";
import { colors } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

interface PinDurationSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Called with the chosen duration; the sheet closes afterwards. */
  onPick: (seconds: PinDurationSeconds) => void;
  /** Message snippet shown under the title. */
  subtitle?: string;
}

/**
 * Timed-pin duration picker: WhatsApp accepts 24 hours, 7 days or 30 days.
 * Mirrors ScheduleSheet's row layout so both pickers look like one system.
 */
export function PinDurationSheet({
  visible,
  onClose,
  onPick,
  subtitle,
}: PinDurationSheetProps) {
  const { t } = useI18n();

  function choose(seconds: PinDurationSeconds) {
    onPick(seconds);
    onClose();
  }

  return (
    <Sheet visible={visible} onClose={onClose} maxHeightRatio={0.72}>
      <View style={styles.header}>
        <AppText variant="section">{t("chat.pinDurationTitle")}</AppText>
        {subtitle ? <AppText variant="meta">{subtitle}</AppText> : null}
      </View>
      <Rule />
      <View>
        {PIN_DURATION_OPTIONS.map((option) => (
          <View key={option.id}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t(option.labelKey)}
              onPress={() => choose(option.seconds)}
              style={({ pressed }) => [
                styles.row,
                pressed ? { backgroundColor: colors.wash } : null,
              ]}
            >
              <Icon name="pin" size={17} color={colors.moss} />
              <AppText variant="body" style={styles.label}>
                {t(option.labelKey)}
              </AppText>
            </Pressable>
            <Rule />
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.cancel")}
          onPress={onClose}
          style={({ pressed }) => [
            styles.row,
            pressed ? { backgroundColor: colors.wash } : null,
          ]}
        >
          <AppText variant="body" color={colors.moss} style={styles.label}>
            {t("common.cancel")}
          </AppText>
        </Pressable>
      </View>
      <AppText variant="micro" color={colors.moss}>
        {t("chat.pinDurationNote")}
      </AppText>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  header: { gap: 3 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 50,
    paddingHorizontal: 8,
  },
  label: { flex: 1 },
});
