import { useState } from "react";
import { Alert, Linking, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";

import { LanguagePicker } from "@/components/language-picker";
import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { PreferenceGroupRows } from "@/components/settings/preference-rows";
import { api } from "@/lib/api";
import { currentBuildNumber } from "@/lib/app-update";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { offlineCopy, isOfflineNotice } from "@/lib/offline";
import { applyJsUpdate, downloadJsUpdate, otaFacts } from "@/lib/ota";
import { otaStateLine } from "@/lib/ota-state";
import { colors } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";

export function DeviceSection() {
  const auth = useAuth();
  const router = useRouter();
  const { t } = useI18n();
  const { offline } = useOffline();
  const { preferences, unavailable, savingKeys, save } =
    useSettingsPreferences();
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const version = Constants.expoConfig?.version ?? "0.1.0";
  const build = currentBuildNumber();

  async function openDownloads() {
    const base = auth.serverUrl?.replace(/\/+$/, "");
    if (!base) {
      setUpdateError("Set the server address first.");
      return;
    }
    try {
      setUpdateError(null);
      await Linking.openURL(`${base}/dl`);
    } catch {
      setUpdateError("Could not open a browser for the download link.");
    }
  }

  async function checkUpdates() {
    setCheckingUpdate(true);
    setUpdateError(null);
    if (offline) {
      // Inline under the row, not an Alert: the check never started, and this
      // is a statement about the connection rather than a failure.
      setUpdateError(offlineCopy("update-check"));
      setCheckingUpdate(false);
      return;
    }
    try {
      const result = await downloadJsUpdate();
      if (result === "downloaded") {
        Alert.alert(
          "Update downloaded",
          "Restart ppipac now to use it. If you wait, it starts on the next launch by itself.",
          [
            { text: "Later", style: "cancel" },
            {
              text: "Restart now",
              onPress: () => {
                void applyJsUpdate();
              },
            },
          ],
        );
      } else if (result === "unavailable") {
        Alert.alert(
          "No JavaScript update",
          "This build only changes with a new APK from the download page.",
        );
      } else {
        Alert.alert(
          "Up to date",
          "No newer JavaScript for this build. A new app build still installs itself at launch.",
        );
      }
    } catch (cause) {
      // Keep the honest reason: "Unable to resolve host…" is more useful than
      // a generic retry message when the phone is offline or DNS is broken.
      const message =
        cause instanceof Error && cause.message
          ? `Could not check: ${cause.message}`
          : "Could not check for an update. Try again.";
      setUpdateError(message);
      Alert.alert("Update check failed", message);
    } finally {
      setCheckingUpdate(false);
    }
  }

  return (
    <View style={styles.body}>
      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.language")}</AppText>
        <LanguagePicker />
      </View>

      <View style={styles.preferenceGroup}>
        <RowList>
          <SettingsRow label="Server" onPress={() => router.push("/setup")} />
        </RowList>
        <AppText variant="meta" selectable>
          {auth.serverUrl ?? "No server configured"}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">Updates</AppText>
        <RowList>
          <SettingsRow
            label="Check for updates"
            value={checkingUpdate ? "Checking…" : undefined}
            onPress={() => void checkUpdates()}
          />
          <SettingsRow
            label="Download page"
            onPress={() => void openDownloads()}
          />
        </RowList>
        <AppText variant="meta">
          {build > 0 ? `ppipac ${version} (build ${build})` : `ppipac ${version}`}
        </AppText>
        <AppText variant="meta">{otaStateLine(otaFacts())}</AppText>
        {updateError ? (
          <AppText
            variant="micro"
            color={isOfflineNotice(updateError) ? colors.moss : colors.danger}
          >
            {updateError}
          </AppText>
        ) : null}
      </View>

      {unavailable || !preferences ? null : (
        <PreferenceGroupRows
          id="system"
          preferences={preferences}
          savingKeys={savingKeys}
          onSave={(key, value) => void save(key, value)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  preferenceGroup: { gap: 10, paddingTop: 4 },
});
