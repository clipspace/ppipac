import { useState } from "react";
import { Alert, StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export function DangerSection() {
  const auth = useAuth();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);

  function confirmSignOut() {
    Alert.alert(t("settings.logoutTitle"), t("settings.logoutDetail"), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("settings.logOut"),
        style: "destructive",
        onPress: () => {
          setBusy(true);
          void auth.logout().finally(() => setBusy(false));
        },
      },
    ]);
  }

  return (
    <View style={styles.body}>
      <AppText variant="meta">{t("settings.dangerBody")}</AppText>
      <Button variant="danger" onPress={confirmSignOut} loading={busy}>
        {t("settings.logOut")}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
});
