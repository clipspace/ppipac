import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";

export function AutomationSection() {
  const router = useRouter();

  return (
    <View style={styles.body}>
      <RowList>
        <SettingsRow label="Rules" onPress={() => router.push("/(app)/rules")} />
        <SettingsRow
          label="Saved messages"
          onPress={() => router.push("/(app)/saved")}
        />
        <SettingsRow
          label="Scheduled messages"
          onPress={() => router.push("/(app)/scheduled")}
        />
        <SettingsRow
          label="Reminders"
          onPress={() => router.push("/(app)/reminders")}
        />
      </RowList>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
});
