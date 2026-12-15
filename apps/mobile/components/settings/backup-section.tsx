import { useState } from "react";
import { StyleSheet, View } from "react-native";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { colors } from "@/lib/theme";

export function BackupSection() {
  const dialog = useDialog();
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
      if (!directory) throw new Error("This device has no cache directory.");
      const target = `${directory}ppipac-backup-${Date.now()}.json`;
      await FileSystem.writeAsStringAsync(target, json, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(target, {
          mimeType: "application/json",
          dialogTitle: "ppipac backup",
        });
      } else {
        dialog.show({
          title: "Backup ready",
          message: `Saved to ${target}`,
          actions: [],
        });
      }
    } catch (cause) {
      setExportError(
        cause instanceof Error
          ? cause.message
          : "The backup could not be downloaded.",
      );
    } finally {
      setExporting(false);
    }
  }

  return (
    <View style={styles.body}>
      <AppText variant="micro" color={colors.moss}>
        Plaintext JSON, including deleted messages. Attachment bytes are left out
        and there is no import yet.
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
        {exporting ? "Preparing the backup…" : "Download backup"}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
});
