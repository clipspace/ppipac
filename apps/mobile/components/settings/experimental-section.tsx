import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import {
  RowList,
  SettingsRow,
  SettingsSwitchRow,
} from "@/components/ui/settings-row";
import {
  INSTAGRAM_PERSONAL_SESSION_REQUIRED,
  INSTAGRAM_SESSION_EXPIRED,
  instagramFeatureGate,
} from "@/lib/experimental-instagram";
import { useI18n } from "@/lib/i18n";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

export function ExperimentalSection() {
  const router = useRouter();
  const { t } = useI18n();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const enabled = device.experimentalInstagramFeed;
  const gate = instagramFeatureGate(enabled, accounts);

  const openCopy =
    gate.reason === "no-account"
      ? t("settings.experimental.noAccountCopy")
      : gate.reason === "personal-session-required"
        ? INSTAGRAM_PERSONAL_SESSION_REQUIRED
        : gate.reason === "toggle-off"
          ? t("settings.experimental.toggleOffCopy")
          : gate.account?.status === "error"
            ? t("settings.experimental.reconnectCopy")
            : gate.account
              ? t("settings.experimental.connectedAs", {
                  name: gate.account.display_name,
                })
              : undefined;

  return (
    <View style={styles.body}>
      <AppText variant="meta">{t("settings.experimental.lede")}</AppText>

      <View style={styles.group}>
        <AppText variant="label">
          {t("settings.experimental.instagram")}
        </AppText>
        <SettingsSwitchRow
          label={t("settings.experimental.toggle")}
          hint={t("settings.experimental.toggleHint")}
          value={enabled}
          onValueChange={(next) =>
            void setDevicePref("experimentalInstagramFeed", next)
          }
        />
      </View>

      <View style={styles.group}>
        <RowList>
          <SettingsRow
            label={t("settings.experimental.openFeed")}
            subtitle={openCopy}
            disabled={!gate.enabled}
            onPress={() => router.push("/(app)/experimental/instagram")}
          />
        </RowList>
        <AppText variant="micro" color={colors.moss}>
          {t("settings.experimental.localNote")}
        </AppText>
      </View>

      {gate.reason === "no-account" || gate.reason === "personal-session-required" ? (
        <Notice
          tone="offline"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              {t("settings.experimental.accounts")}
            </TextButton>
          }
        >
          {gate.reason === "no-account"
            ? t("settings.experimental.noAccountNotice")
            : INSTAGRAM_PERSONAL_SESSION_REQUIRED}
        </Notice>
      ) : null}

      {gate.enabled && gate.account?.status === "error" ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              {t("settings.experimental.reconnect")}
            </TextButton>
          }
        >
          {INSTAGRAM_SESSION_EXPIRED}
        </Notice>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 18 },
  group: { gap: 10 },
});
