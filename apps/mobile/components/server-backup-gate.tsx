//Co-created by ai DeepSeek V4.1 Flash 1214
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";

import { ServerBackupActions } from "@/components/server-backup-actions";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Sheet } from "@/components/ui/sheet";
import { useAuth } from "@/lib/auth";
import { formatBytes } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { serverBackupFileSummary } from "@/lib/server-backup";
import { useServerBackupStatus } from "@/lib/use-server-backup";
import { colors } from "@/lib/theme";

/**
 * Non-dismissible workspace gate while a legacy server backup exists. Backups
 * are Google-Drive-only now; the archive must be moved or deleted. It hides
 * itself whenever the vault locks or the user logs out (the settings delete
 * path and the logout action below keep the forced flow recoverable).
 */
export function ServerBackupGate() {
  const auth = useAuth();
  const dialog = useDialog();
  const { t } = useI18n();
  const { status, errorKey, refresh, markResolved } = useServerBackupStatus();
  const [loggingOut, setLoggingOut] = useState(false);
  const noop = useCallback(() => undefined, []);

  if (auth.status !== "unlocked" || !auth.user) return null;
  if (!status?.pending) return null;

  const summary = serverBackupFileSummary(status);
  const size = formatBytes(summary.bytes);

  function confirmLogout() {
    if (loggingOut) return;
    dialog.show({
      title: t("settings.logoutTitle"),
      message: t("settings.logoutDetail"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("settings.logOut"),
          destructive: true,
          onPress: () => {
            setLoggingOut(true);
            void auth.logout().finally(() => setLoggingOut(false));
          },
        },
      ],
    });
  }

  return (
    <Sheet
      visible
      onClose={noop}
      dismissible={false}
      maxHeightRatio={0.92}
      header={<AppText variant="section">{t("backup.server.title")}</AppText>}
    >
      <AppText variant="body" color={colors.moss}>
        {t("backup.server.body")}
      </AppText>
      <Notice tone="plain">
        {t("backup.server.summary", { count: summary.count, size })}
      </Notice>
      {errorKey ? (
        <Notice
          tone="danger"
          action={
            <TextButton
              onPress={() => refresh()}
              color={colors.ink}
            >
              {t("common.tryAgain")}
            </TextButton>
          }
        >
          {t(errorKey)}
        </Notice>
      ) : null}
      <ServerBackupActions status={status} onResolved={markResolved} />
      <View style={styles.footer}>
        <Rule />
        <Button
          variant="quiet"
          icon="logout"
          onPress={confirmLogout}
          loading={loggingOut}
          disabled={loggingOut}
        >
          {t("settings.logOut")}
        </Button>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  footer: { gap: 10 },
});
