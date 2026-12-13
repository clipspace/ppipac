import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { readLastSyncedAt } from "@/lib/settings";
import { colors } from "@/lib/theme";
import { useAccounts } from "@/lib/use-beta";

/** Short words only: the row value is one line on the right. */
function syncWord(phase: string): string {
  switch (phase) {
    case "live":
      return "Live";
    case "syncing":
      return "Catching up";
    case "offline":
      return "Offline";
    default:
      return "Idle";
  }
}

export function ChatsSection() {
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
          label="WhatsApp"
          value={
            realtime.whatsapp?.phone_number
              ? formatPhone(realtime.whatsapp.phone_number)
              : "Not linked"
          }
          onPress={() => router.push("/(app)/connect")}
        />
        <SettingsRow
          label={t("chat.allAccounts")}
          value={accounts.length === 0 ? "None" : `${accounts.length} linked`}
          onPress={() => router.push("/(app)/accounts")}
        />
        <SettingsRow
          label="Sync"
          value={syncWord(realtime.phase)}
          onPress={() => void realtime.syncNow()}
        />
      </RowList>
      <AppText variant="meta">
        {lastSynced
          ? `Last sync ${formatFullTimestamp(lastSynced)}`
          : "No sync recorded on this device yet."}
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

const styles = StyleSheet.create({
  body: { gap: 7 },
});
