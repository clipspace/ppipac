import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { useI18n } from "@/lib/i18n";

export function AutomationSection() {
  const router = useRouter();
  const { t } = useI18n();

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow
          label={t("settings.automation.rules")}
          onPress={() => router.push("/(app)/rules")}
        />
        <SettingsRow
          label={t("settings.automation.savedMessages")}
          onPress={() => router.push("/(app)/saved")}
        />
        <SettingsRow
          label={t("settings.automation.scheduledMessages")}
          onPress={() => router.push("/(app)/scheduled")}
        />
        <SettingsRow
          label={t("settings.automation.reminders")}
          onPress={() => router.push("/(app)/reminders")}
        />
      </RowList>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
});
