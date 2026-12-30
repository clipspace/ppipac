//Co-created by ai DeepSeek V4.1 Flash 1214
import { useCallback, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { ServerBackupActions } from "@/components/server-backup-actions";
import { DriveBackupSection } from "@/components/settings/drive-backup-section";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { api } from "@/lib/api";
import { formatBytes } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  exportErrorKeyFor,
  isServerBackupPendingError,
  serverBackupFileSummary,
} from "@/lib/server-backup";
import { useServerBackupStatus } from "@/lib/use-server-backup";
import { colors, radius } from "@/lib/theme";

export function BackupSection() {
  const dialog = useDialog();
  const { t } = useI18n();
  const { status, errorKey, refresh, markResolved } = useServerBackupStatus();
  const [exporting, setExporting] = useState(false);
  const [exportErrorKey, setExportErrorKey] =
    useState<TranslationKey | null>(null);

  useFocusEffect(
    useCallback(() => {
      refresh({ silent: true });
    }, [refresh]),
  );

  /**
   * Export the account data as a local JSON file. This is a plaintext export,
   * not a backup; backups live only in Google Drive.
   */
  async function exportBackup() {
    if (exporting || status?.pending) return;
    setExporting(true);
    setExportErrorKey(null);
    try {
      const json = await api.exportAccount({ includeDeleted: true });
      const directory = FileSystem.cacheDirectory;
      if (!directory) throw new Error(t("settings.backup.noCache"));
      const target = `${directory}ppipac-export-${Date.now()}.json`;
      await FileSystem.writeAsStringAsync(target, json, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(target, {
          mimeType: "application/json",
          dialogTitle: t("settings.backup.shareTitle"),
        });
      } else {
        dialog.show({
          title: t("settings.backup.readyTitle"),
          message: t("settings.backup.savedTo", { path: target }),
          actions: [],
        });
      }
    } catch (cause) {
      if (isServerBackupPendingError(cause)) {
        refresh({ silent: true });
      }
      setExportErrorKey(exportErrorKeyFor(cause));
    } finally {
      setExporting(false);
    }
  }

  const pending = status?.pending === true;
  const summary = status && pending ? serverBackupFileSummary(status) : null;

  return (
    <View style={styles.body}>
      {errorKey ? (
        <Notice
          tone="danger"
          action={
            <TextButton onPress={() => refresh()} color={colors.ink}>
              {t("common.tryAgain")}
            </TextButton>
          }
        >
          {t(errorKey)}
        </Notice>
      ) : null}

      {pending && status && summary ? (
        <View style={styles.pending}>
          <AppText variant="label" color={colors.ink}>
            {t("backup.server.title")}
          </AppText>
          <AppText variant="meta" color={colors.moss}>
            {t("backup.server.body")}
          </AppText>
          <Notice tone="plain">
            {t("backup.server.summary", {
              count: summary.count,
              size: formatBytes(summary.bytes),
            })}
          </Notice>
          <ServerBackupActions status={status} onResolved={markResolved} />
        </View>
      ) : null}

      <AppText variant="micro" color={colors.moss}>
        {t("settings.backup.note")}
      </AppText>
      {exportErrorKey ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {t(exportErrorKey)}
        </AppText>
      ) : null}
      {pending ? (
        <AppText variant="micro" color={colors.moss}>
          {t("backup.server.exportBlocked")}
        </AppText>
      ) : null}
      <Button
        variant="outline"
        onPress={() => void exportBackup()}
        loading={exporting}
        disabled={exporting || pending}
      >
        {exporting
          ? t("settings.backup.preparing")
          : t("settings.backup.download")}
      </Button>
      <Rule />
      <DriveBackupSection />
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  pending: {
    gap: 8,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: radius.control,
    backgroundColor: colors.surface,
  },
});
