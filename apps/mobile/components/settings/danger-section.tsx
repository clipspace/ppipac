import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";

export function DangerSection() {
  const auth = useAuth();
  const { t } = useI18n();
  const dialog = useDialog();
  const [busy, setBusy] = useState(false);

  function confirmSignOut() {
    dialog.show({
      title: t("settings.logoutTitle"),
      message: t("settings.logoutDetail"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("settings.logOut"),
          destructive: true,
          onPress: () => {
            setBusy(true);
            void auth.logout().finally(() => setBusy(false));
          },
        },
      ],
    });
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
