import { useState } from "react";
import { StyleSheet, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Rule } from "@/components/ui/rule";
import { DriveBackupSection } from "@/components/settings/drive-backup-section";
import { api } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

export function BackupSection() {
  useThemeVersion();
  const dialog = useDialog();
  const { t } = useI18n();
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  /**
   * Write the account backup to the cache and hand it to the share sheet.
   * Deleted rows are included because the archive belongs to the account;
   * media bytes are left out so a photo-heavy account does not turn into a
   * hundreds-of-megabytes JSON file on a phone.
   */
  async function exportBackup() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const json = await api.exportAccount({ includeDeleted: true });
      const directory = FileSystem.cacheDirectory;
      if (!directory) throw new Error(t("settings.backup.noCache"));
      const target = `${directory}ppipac-backup-${Date.now()}.json`;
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
      setExportError(
        cause instanceof Error
          ? cause.message
          : t("settings.backup.failed"),
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={styles.body}>
      <AppText variant="micro" color={colors.moss}>
        {t("settings.backup.note")}
      </AppText>
      {exportError ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {exportError}
        </AppText>
      ) : null}
      <Button
        variant="outline"
        onPress={() => void exportBackup()}
        loading={exporting}
      >
        {exporting ? t("settings.backup.preparing") : t("settings.backup.download")}
      </Button>
      <Rule />
      <DriveBackupSection />
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 7 },
}));
