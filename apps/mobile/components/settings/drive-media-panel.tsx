import { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, View } from "react-native";

import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Rule } from "@/components/ui/rule";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { formatDriveBackupTime } from "@/lib/drive-backup";
import {
  driveFileErrorKey,
  driveIntlLocale,
  driveMediaControl,
  driveMediaMessage,
  driveMediaPercent,
  driveProgressText,
  formatDriveCount,
  formatDriveRetryTime,
  formatDriveSize,
  type DriveFileError,
  type DriveMediaProgress,
} from "@/lib/drive-media";
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";

export type DriveMediaAction = "pause" | "resume" | "retry";

/** File backup progress, the reason it stopped, and what to do about it. */
export function DriveMediaPanel({
  media,
  disabled,
  connectBusy,
  onAction,
  onReconnect,
}: {
  media: DriveMediaProgress;
  disabled: boolean;
  connectBusy: boolean;
  onAction: (action: DriveMediaAction) => void;
  onReconnect: () => void;
}) {
  const { t, locale } = useI18n();
  const message = driveMediaMessage(media);
  if (!message) return null;

  const control = driveMediaControl(media);
  const progressText = driveProgressText(media, locale, t);
  const nextTry = formatDriveRetryTime(media, new Date(), locale);
  const messageText = nextTry
    ? `${t(message.key)} ${t("settings.backupDrive.media.nextTry", { time: nextTry })}`
    : t(message.key);

  return (
    <View style={styles.panel}>
      {media.total_files > 0 ? (
        <View style={styles.progress}>
          <AppText variant="body">{progressText}</AppText>
          <ProgressBar
            value={driveMediaPercent(media) / 100}
            label={`${t("settings.backupDrive.media.progressLabel")}: ${progressText}`}
            live={media.state === "running"}
          />
        </View>
      ) : null}

      <View accessibilityLiveRegion="polite">
        <Notice tone={message.tone === "warn" ? "warn" : "plain"}>
          {messageText}
        </Notice>
      </View>

      {message.action === "reconnect" ? (
        <View style={styles.row}>
          <Button
            variant="solid"
            size="sm"
            onPress={onReconnect}
            loading={connectBusy}
          >
            {t("settings.backupDrive.reconnect")}
          </Button>
        </View>
      ) : message.action === "retry" ? (
        <View style={styles.row}>
          <Button
            variant="outline"
            size="sm"
            icon="retry"
            onPress={() => onAction("retry")}
            disabled={disabled}
          >
            {t("common.tryAgain")}
          </Button>
        </View>
      ) : control ? (
        <View style={styles.row}>
          <Button
            variant="outline"
            size="sm"
            onPress={() => onAction(control)}
            disabled={disabled}
          >
            {t(
              control === "pause"
                ? "settings.backupDrive.media.pause"
                : "settings.backupDrive.media.resume",
            )}
          </Button>
        </View>
      ) : null}

      {media.failed_files > 0 ? (
        <DriveFailedFiles
          failed={media.failed_files}
          disabled={disabled}
          onRetry={
            message.action === null ? () => onAction("retry") : undefined
          }
        />
      ) : null}
    </View>
  );
}

function DriveFailedFiles({
  failed,
  disabled,
  onRetry,
}: {
  failed: number;
  disabled: boolean;
  /** Absent while the state message already offers the useful action. */
  onRetry?: () => void;
}) {
  const { t, locale } = useI18n();
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<DriveFileError[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const requestRef = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    setLoadFailed(false);
    try {
      const next = await api.driveMediaErrors(controller.signal);
      if (!controller.signal.aborted) setErrors(next);
    } catch {
      if (!controller.signal.aborted) setLoadFailed(true);
    }
  }, []);

  // Reload an open list when the number of failed files changes.
  useEffect(() => {
    if (open) void load();
    return () => requestRef.current?.abort();
  }, [failed, load, open]);

  const now = new Date();
  return (
    <View style={styles.failed}>
      <Rule />
      <AppText variant="meta" color={colors.danger}>
        {t("settings.backupDrive.media.failed", {
          count: formatDriveCount(failed, locale),
        })}
      </AppText>
      <View style={styles.row}>
        <Button
          variant="quiet"
          size="sm"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
        >
          {t(
            open
              ? "settings.backupDrive.media.failedHide"
              : "settings.backupDrive.media.failedShow",
          )}
        </Button>
        {onRetry ? (
          <Button
            variant="outline"
            size="sm"
            icon="retry"
            onPress={onRetry}
            disabled={disabled}
          >
            {t("common.tryAgain")}
          </Button>
        ) : null}
      </View>
      {!open ? null : loadFailed ? (
        <Notice
          tone="danger"
          action={
            <Button variant="quiet" size="sm" onPress={() => void load()}>
              {t("common.tryAgain")}
            </Button>
          }
        >
          {t("settings.backupDrive.media.failedLoadError")}
        </Notice>
      ) : errors === null ? (
        <SkeletonBlock style={styles.skeleton} />
      ) : (
        errors.map((entry) => (
          <View key={entry.media_id} style={styles.error}>
            <AppText variant="body">{t(driveFileErrorKey(entry.code))}</AppText>
            <AppText variant="meta" color={colors.moss}>
              {[
                formatDriveSize(entry.size, locale),
                formatDriveBackupTime(entry.at, now, driveIntlLocale(locale)),
              ]
                .filter(Boolean)
                .join(" · ")}
            </AppText>
          </View>
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  progress: { gap: 8 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  failed: { gap: 8 },
  error: { paddingVertical: 6, gap: 2 },
  skeleton: { height: 14, width: "70%" },
});
