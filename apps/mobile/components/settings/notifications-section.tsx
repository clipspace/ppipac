import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { PreferenceGroupRows } from "@/components/settings/preference-rows";
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";

export function NotificationsSection() {
  const { t } = useI18n();
  const { preferences, unavailable, failed, savingKeys, save } =
    useSettingsPreferences();

  if (unavailable) {
    return (
      <View style={styles.body}>
        <AppText variant="meta">
          Preferences are not available on this server.
        </AppText>
      </View>
    );
  }

  return (
    <View style={styles.body}>
      {preferences ? (
        <PreferenceGroupRows
          id="notifications"
          labelled={false}
          preferences={preferences}
          savingKeys={savingKeys}
          onSave={(key, value) => void save(key, value)}
        />
      ) : (
        <AppText variant="meta">…</AppText>
      )}
      {failed ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {t("settings.preferences.saveFailed")}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
});
