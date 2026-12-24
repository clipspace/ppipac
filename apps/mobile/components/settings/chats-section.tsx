import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { readLastSyncedAt } from "@/lib/settings";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

/** Short words only: the row value is one line on the right. */
function syncWord(phase: string, t: ReturnType<typeof useI18n>["t"]): string {
  switch (phase) {
    case "live":
      return t("settings.chats.syncLive");
    case "syncing":
      return t("settings.chats.syncCatchingUp");
    case "offline":
      return t("settings.chats.syncOffline");
    default:
      return t("settings.chats.syncIdle");
  }
}

export function ChatsSection() {
  useThemeVersion();
  const { t } = useI18n();
  const router = useRouter();
  const realtime = useRealtime();
  const { accounts } = useAccounts();
  const [lastSynced, setLastSynced] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void readLastSyncedAt().then((value) => {
      if (active) setLastSynced(value);
    });
    return () => {
      active = false;
    };
  }, [realtime.phase]);

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow
          label={t("accounts.whatsapp")}
          value={
            realtime.whatsapp?.phone_number
              ? formatPhone(realtime.whatsapp.phone_number)
              : t("accounts.notLinked")
          }
          onPress={() => router.push("/(app)/connect")}
        />
        <SettingsRow
          label={t("chat.allAccounts")}
          value={
            accounts.length === 0
              ? t("prefs.option.none")
              : t("settings.chats.linkedCount", { count: accounts.length })
          }
          onPress={() => router.push("/(app)/accounts")}
        />
        <SettingsRow
          label={t("settings.chats.sync")}
          value={syncWord(realtime.phase, t)}
          onPress={() => void realtime.syncNow()}
        />
      </RowList>
      <AppText variant="meta">
        {lastSynced
          ? t("settings.chats.lastSync", {
              time: formatFullTimestamp(lastSynced),
            })
          : t("settings.chats.noSyncRecorded")}
      </AppText>
      {accounts
        .filter((account) => account.last_error)
        .map((account) => (
          <AppText key={account.id} variant="micro" color={colors.danger}>
            {account.display_name}: {account.last_error}
          </AppText>
        ))}
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 7 },
}));
