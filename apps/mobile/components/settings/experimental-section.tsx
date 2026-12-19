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
  INSTAGRAM_SESSION_EXPIRED,
  instagramFeatureGate,
} from "@/lib/experimental-instagram";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

export function ExperimentalSection() {
  const router = useRouter();
  const device = useDevicePrefs();
  const { accounts } = useAccounts();
  const enabled = device.experimentalInstagramFeed;
  const gate = instagramFeatureGate(enabled, accounts);

  const openCopy =
    gate.reason === "no-account"
      ? "Link an Instagram account in Accounts first."
      : gate.reason === "toggle-off"
        ? "Turn on Instagram feed & reels first."
        : gate.account?.status === "error"
          ? "Session needs reconnect in Accounts."
          : gate.account
            ? `Connected as ${gate.account.display_name}`
            : undefined;

  return (
    <View style={styles.body}>
      <AppText variant="meta">
        Early, read-only experiments. These can change or disappear without
        notice.
      </AppText>

      <View style={styles.group}>
        <AppText variant="label">Instagram</AppText>
        <SettingsSwitchRow
          label="Instagram feed & reels"
          hint="Browse Instagram posts and reels inside ppipac without the Instagram app. Uses the linked account session; read-only."
          value={enabled}
          onValueChange={(next) =>
            void setDevicePref("experimentalInstagramFeed", next)
          }
        />
      </View>

      <View style={styles.group}>
        <RowList>
          <SettingsRow
            label="Open feed"
            subtitle={openCopy}
            disabled={!gate.enabled}
            onPress={() => router.push("/(app)/experimental/instagram")}
          />
        </RowList>
        <AppText variant="micro" color={colors.moss}>
          Experimental features are stored on this device. Nothing is posted,
          liked or shared from ppipac.
        </AppText>
      </View>

      {gate.reason === "no-account" ? (
        <Notice
          tone="offline"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              Accounts
            </TextButton>
          }
        >
          No Instagram account is linked yet. Add one in Accounts, then come
          back to open the feed.
        </Notice>
      ) : null}

      {gate.enabled && gate.account?.status === "error" ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => router.push("/(app)/accounts")}>
              Reconnect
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
