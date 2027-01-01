import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useFocusEffect } from "expo-router";

import { useDriveRestore } from "@/components/drive-restore-provider";
import { DriveRestoreSheet } from "@/components/settings/drive-restore-sheet";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { PpipacMark } from "@/components/ui/ppipac-mark";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Rule } from "@/components/ui/rule";
import { api } from "@/lib/api";
import { loadingMarkColor } from "@/lib/boot-mark";
import { useAuth } from "@/lib/auth";
import { driveIntlLocale, formatDriveCount } from "@/lib/drive-media";
import {
  canStopRestore,
  formatBackupDate,
  restoreChangedNothing,
  restoreErrorKey,
  restoreMessage,
  restorePercent,
  restoreProgressText,
  restoreRetryTime,
  shouldOfferRestore,
  shouldShowRestore,
  type RestoreStatus,
} from "@/lib/drive-restore";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { colors } from "@/lib/theme";

/** What brought the person here: a wish to restore, or just a new connection. */
export type RestoreOffer = "wanted" | "connected" | null;

/** Restoring in the Drive settings: the way in, and how it is going. */
export function DriveRestoreSection({
  connected,
  locked,
  connectBusy,
  offer,
  onOfferDone,
  onReconnect,
}: {
  connected: boolean;
  locked: boolean;
  connectBusy: boolean;
  offer: RestoreOffer;
  onOfferDone: () => void;
  onReconnect: () => void;
}) {
  const { t } = useI18n();
  const { quickUnlockReset, quickUnlock } = useAuth();
  const { supported, restore, act, refresh, watch } = useDriveRestore();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<TranslationKey | null>(null);

  // Screens below others stay mounted; only the one on top asks for progress.
  useFocusEffect(useCallback(() => watch(), [watch]));

  const active = restore?.active === true;
  // A running restore ends the choice, also when another device started it.
  useEffect(() => {
    if (active) setOpen(false);
  }, [active]);
  const ready = supported === true && connected && !locked && !active;
  useEffect(() => {
    if (!ready || !offer) return;
    if (offer === "wanted") {
      setOpen(true);
      onOfferDone();
      return;
    }
    // A new connection on an empty account: most likely a new installation.
    const controller = new AbortController();
    api
      .driveRestoreBackups(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted && shouldOfferRestore(list)) setOpen(true);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) onOfferDone();
      });
    return () => controller.abort();
  }, [offer, onOfferDone, ready]);

  if (!supported) return null;
  const shown = shouldShowRestore(restore, new Date()) ? restore : null;
  if (!connected && !shown) return null;

  async function run(action: "cancel" | "retry") {
    setBusy(true);
    setError(null);
    try {
      await act(action);
    } catch (cause) {
      const code = (cause as { code?: unknown } | null)?.code;
      // It ended meanwhile; the fresh status explains that by itself.
      if (code !== "restore_not_active") {
        setError(restoreErrorKey(typeof code === "string" ? code : null));
      }
      void refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.copy}>
        <AppText variant="label">
          {t("settings.backupDrive.restore.title")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {t(
            locked && !active
              ? "settings.backupDrive.restore.unlockFirst"
              : "settings.backupDrive.restore.hint",
          )}
        </AppText>
      </View>
      {active || !connected ? null : (
        <Button
          variant="outline"
          onPress={() => {
            setError(null);
            setOpen(true);
          }}
          disabled={locked}
        >
          {t("settings.backupDrive.restore.choose")}
        </Button>
      )}
      {shown ? (
        <>
          <Rule />
          <DriveRestoreProgress
            restore={shown}
            busy={busy}
            connectBusy={connectBusy}
            onStop={() => void run("cancel")}
            onRetry={() => void run("retry")}
            onReconnect={onReconnect}
          />
        </>
      ) : null}
      {error ? <Notice tone="danger">{t(error)}</Notice> : null}
      {quickUnlockReset && !quickUnlock?.pin && !quickUnlock?.bio ? (
        <Notice tone="warn">
          {t("settings.backupDrive.restore.quickUnlock")}
        </Notice>
      ) : null}
      <DriveRestoreSheet open={open && ready} onClose={() => setOpen(false)} />
    </View>
  );
}

function DriveRestoreProgress({
  restore,
  busy,
  connectBusy,
  onStop,
  onRetry,
  onReconnect,
}: {
  restore: RestoreStatus;
  busy: boolean;
  connectBusy: boolean;
  onStop: () => void;
  onRetry: () => void;
  onReconnect: () => void;
}) {
  const { t, locale } = useI18n();
  const message = restoreMessage(restore);
  const percent = restorePercent(restore);
  const progress = restoreProgressText(restore, locale, t);
  const nextTry = restoreRetryTime(restore, new Date(), locale);
  const messagesDone = restore.messages_restored_at !== null;
  const { files } = restore;
  const details = [
    files.missing > 0
      ? t("settings.backupDrive.restore.filesMissing", {
          count: formatDriveCount(files.missing, locale),
        })
      : null,
    files.damaged > 0
      ? t("settings.backupDrive.restore.filesDamaged", {
          count: formatDriveCount(files.damaged, locale),
        })
      : null,
    messagesDone && files.never_backed_up > 0
      ? t("settings.backupDrive.restore.neverBackedUp", {
          count: formatDriveCount(files.never_backed_up, locale),
        })
      : null,
    restore.previous_copy_until
      ? t("settings.backupDrive.restore.previousCopy", {
          date: new Date(restore.previous_copy_until).toLocaleDateString(
            driveIntlLocale(locale),
          ),
        })
      : null,
    messagesDone ? t("settings.backupDrive.restore.notRestored") : null,
  ].filter((line): line is string => line !== null);
  const text = [
    t(message.key),
    restoreChangedNothing(restore)
      ? t("settings.backupDrive.restore.failed.unchanged")
      : null,
    nextTry
      ? t("settings.backupDrive.media.nextTry", { time: nextTry })
      : null,
    restore.active && restore.state === "running"
      ? t(
          messagesDone
            ? "settings.backupDrive.restore.useApp"
            : "settings.backupDrive.restore.keepOpen",
        )
      : null,
  ]
    .filter(Boolean)
    .join(" ");
  const canStop = canStopRestore(restore);

  if (restore.state === "running") {
    // A running restore is a wait, not a report: mark + bar, and Stop while it
    // still can be stopped. The step and bytes remain on the bar's a11y label.
    const stepLabel = t(
      messagesDone
        ? "settings.backupDrive.restore.step.files"
        : "settings.backupDrive.restore.step.messages",
    );
    return (
      <View style={styles.progress}>
        <View style={styles.runningRow}>
          <PpipacMark
            width={34}
            color={loadingMarkColor(colors.surface, colors.text, colors.accent)}
          />
          <View style={styles.runningBar}>
            <ProgressBar
              value={(percent ?? 0) / 100}
              label={progress ? `${stepLabel}: ${progress}` : stepLabel}
              height={4}
              live
            />
          </View>
        </View>
        {canStop ? (
          <View style={styles.row}>
            <Button variant="quiet" size="sm" onPress={onStop} disabled={busy}>
              {t("settings.backupDrive.restore.stop")}
            </Button>
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.progress}>
      {restore.backup_created_at ? (
        <AppText variant="meta" color={colors.moss}>
          {formatBackupDate(restore.backup_created_at, locale)}
        </AppText>
      ) : null}
      {restore.active || messagesDone ? (
        <View style={styles.row}>
          <StepLabel
            label={t("settings.backupDrive.restore.step.messages")}
            state={messagesDone ? "done" : "now"}
          />
          <StepLabel
            label={t("settings.backupDrive.restore.step.files")}
            state={
              restore.state === "done" && files.failed === 0
                ? "done"
                : messagesDone
                  ? "now"
                  : "next"
            }
          />
        </View>
      ) : null}
      {messagesDone ? (
        <AppText variant="meta" color={colors.moss}>
          {t("settings.backupDrive.restore.messagesDone", {
            count: formatDriveCount(restore.messages, locale),
          })}
        </AppText>
      ) : null}
      {progress && (restore.active || messagesDone) ? (
        <View style={styles.copy}>
          <AppText variant="body">{progress}</AppText>
          <ProgressBar
            value={(percent ?? 0) / 100}
            label={`${t(
              messagesDone
                ? "settings.backupDrive.restore.step.files"
                : "settings.backupDrive.restore.step.messages",
            )}: ${progress}`}
          />
        </View>
      ) : null}
      <View accessibilityLiveRegion="polite">
        <Notice tone={message.tone === "warn" ? "warn" : "plain"}>{text}</Notice>
      </View>
      {message.action || canStop ? (
        <View style={styles.row}>
          {message.action === "reconnect" ? (
            <Button size="sm" onPress={onReconnect} loading={connectBusy}>
              {t("settings.backupDrive.reconnect")}
            </Button>
          ) : message.action === "retry" ? (
            <Button
              variant="outline"
              size="sm"
              icon="retry"
              onPress={onRetry}
              disabled={busy}
            >
              {t(
                restore.state === "cancelled"
                  ? "settings.backupDrive.restore.continue"
                  : "common.tryAgain",
              )}
            </Button>
          ) : null}
          {canStop ? (
            <Button variant="quiet" size="sm" onPress={onStop} disabled={busy}>
              {t("settings.backupDrive.restore.stop")}
            </Button>
          ) : null}
        </View>
      ) : null}
      {details.map((line) => (
        <AppText key={line} variant="meta" color={colors.moss}>
          {line}
        </AppText>
      ))}
    </View>
  );
}

function StepLabel({
  label,
  state,
}: {
  label: string;
  state: "done" | "now" | "next";
}) {
  return (
    <View
      style={styles.step}
      accessible
      accessibilityLabel={label}
      accessibilityState={{ checked: state === "done", busy: state === "now" }}
    >
      {state === "done" ? (
        <Icon name="check" size={16} color={colors.signal} />
      ) : (
        <View
          style={[styles.dot, state === "now" ? styles.dotNow : null]}
        />
      )}
      <AppText
        variant="label"
        color={state === "next" ? colors.moss : colors.ink}
      >
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 16,
    gap: 14,
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 10,
    backgroundColor: colors.surface,
  },
  copy: { gap: 6 },
  progress: { gap: 12 },
  runningRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  runningBar: { flex: 1 },
  row: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: 16,
    rowGap: 8,
  },
  step: { flexDirection: "row", alignItems: "center", gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.rule },
  dotNow: { backgroundColor: colors.signal },
});
