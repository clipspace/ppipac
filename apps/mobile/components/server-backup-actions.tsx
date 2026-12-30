//Co-created by ai DeepSeek V4.1 Flash 1214
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, StyleSheet, View } from "react-native";
import { isApiError } from "@ppipac/client-core";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  driveErrorKeyFor,
  isSafeDriveAuthUrl,
} from "@/lib/drive-backup";
import { formatBytes } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  serverBackupActionMode,
  serverBackupBlockReasonKey,
  serverBackupErrorKeyFor,
  serverBackupFileSummary,
  type ServerBackupStatus,
} from "@/lib/server-backup";
import { requestServerBackupRefresh } from "@/lib/server-backup-refresh";
import { colors } from "@/lib/theme";

type Busy = "move" | "connect" | "delete" | null;

/**
 * The move/delete controls shared by the forced modal and the Backup settings
 * page. Keeps the OAuth retry, the second destructive confirmation and the
 * stable error-code mapping in one place.
 */
export function ServerBackupActions({
  status,
  onResolved,
}: {
  status: ServerBackupStatus;
  /** Hide immediately after a successful move/delete even if refetch is slow. */
  onResolved: () => void;
}) {
  const auth = useAuth();
  const dialog = useDialog();
  const { t } = useI18n();
  const [busy, setBusy] = useState<Busy>(null);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const [waitingForDrive, setWaitingForDrive] = useState(false);
  const busyRef = useRef<Busy>(null);
  const waitingRef = useRef(false);

  const begin = useCallback((next: Exclude<Busy, null>) => {
    busyRef.current = next;
    setBusy(next);
  }, []);

  const end = useCallback(() => {
    busyRef.current = null;
    setBusy(null);
  }, []);

  const stopWaiting = useCallback(() => {
    waitingRef.current = false;
    setWaitingForDrive(false);
  }, []);

  const runMove = useCallback(async () => {
    if (busyRef.current) return;
    begin("move");
    setErrorKey(null);
    try {
      await api.moveServerBackups();
      stopWaiting();
      onResolved();
      requestServerBackupRefresh();
    } catch (cause) {
      const key = serverBackupErrorKeyFor(cause);
      if (key === "backup.server.error.noPending") {
        stopWaiting();
        onResolved();
        requestServerBackupRefresh();
      } else {
        setErrorKey(key);
        if (
          key === "backup.server.error.vaultLocked" ||
          key === "backup.server.error.plainMode" ||
          key === "backup.server.error.driveNotConfigured" ||
          key === "backup.server.error.driveNotConnected"
        ) {
          requestServerBackupRefresh();
        }
      }
    } finally {
      end();
    }
  }, [begin, end, onResolved, stopWaiting]);

  const runDelete = useCallback(async () => {
    if (busyRef.current) return;
    begin("delete");
    setErrorKey(null);
    try {
      await api.deleteServerBackups();
      stopWaiting();
      onResolved();
      requestServerBackupRefresh();
    } catch (cause) {
      setErrorKey(serverBackupErrorKeyFor(cause));
    } finally {
      end();
    }
  }, [begin, end, onResolved, stopWaiting]);

  const confirmDelete = useCallback(() => {
    if (busyRef.current) return;
    const summary = serverBackupFileSummary(status);
    const size = formatBytes(summary.bytes);
    dialog.show({
      title: t("backup.server.deleteConfirm.title"),
      message: t("backup.server.deleteConfirm.body", {
        count: summary.count,
        size,
      }),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("backup.server.deleteConfirm.action"),
          destructive: true,
          onPress: () => void runDelete(),
        },
      ],
    });
  }, [dialog, runDelete, status, t]);

  const startConnect = useCallback(async () => {
    if (busyRef.current) return;
    begin("connect");
    setErrorKey(null);
    try {
      const { auth_url } = await api.driveBackupConnect("ppipac://settings");
      if (!isSafeDriveAuthUrl(auth_url)) {
        setErrorKey("settings.backupDrive.connectFailed");
        return;
      }
      try {
        await Linking.openURL(auth_url);
      } catch {
        setErrorKey("settings.backupDrive.connectFailed");
        return;
      }
      waitingRef.current = true;
      setWaitingForDrive(true);
    } catch (cause) {
      if (
        cause instanceof Error &&
        cause.name !== "ApiError"
      ) {
        setErrorKey("settings.backupDrive.connectFailed");
      } else {
        setErrorKey(driveErrorKeyFor(cause));
        if (
          isApiError(cause) &&
          (cause.code === "drive_not_configured" ||
            cause.code === "plain_mode_unsupported")
        ) {
          requestServerBackupRefresh();
        }
      }
    } finally {
      end();
    }
  }, [begin, end]);

  // Returning from the browser checks the server again; once Drive is
  // connected, a Move that started the OAuth flow retries itself once.
  useEffect(() => {
    if (!waitingForDrive) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active" && waitingRef.current) {
        requestServerBackupRefresh();
      }
    });
    return () => subscription.remove();
  }, [waitingForDrive]);

  useEffect(() => {
    if (!waitingForDrive) return;
    if (!status.pending) {
      stopWaiting();
      return;
    }
    if (
      serverBackupActionMode(status) === "move" &&
      busyRef.current === null
    ) {
      stopWaiting();
      void runMove();
    }
  }, [runMove, status, stopWaiting, waitingForDrive]);

  if (!status.pending) return null;

  const mode = serverBackupActionMode(status);
  const blockReason = serverBackupBlockReasonKey(status);
  const summary = serverBackupFileSummary(status);
  const disabled = busy !== null;

  return (
    <View style={styles.body}>
      {mode === "blocked" && blockReason ? (
        <Notice tone="warn">{t(blockReason)}</Notice>
      ) : null}
      {mode === "unlock" ? (
        <Notice tone="warn">{t("backup.server.error.vaultLocked")}</Notice>
      ) : null}
      {waitingForDrive ? (
        <Notice tone="signal">
          <View style={styles.waiting}>
            <AppText variant="meta" color={colors.ink}>
              {t("settings.backupDrive.browserHint")}
            </AppText>
            <View style={styles.row}>
              <TextButton
                onPress={stopWaiting}
                color={colors.ink}
                disabled={disabled}
              >
                {t("common.cancel")}
              </TextButton>
              <TextButton
                onPress={() => requestServerBackupRefresh()}
                color={colors.ink}
                disabled={disabled}
              >
                {t("settings.backupDrive.refresh")}
              </TextButton>
            </View>
          </View>
        </Notice>
      ) : null}
      {errorKey ? (
        <Notice
          tone="danger"
          action={
            <TextButton
              onPress={() => {
                setErrorKey(null);
                requestServerBackupRefresh();
              }}
              color={colors.ink}
            >
              {t("common.tryAgain")}
            </TextButton>
          }
        >
          {t(errorKey)}
        </Notice>
      ) : null}

      {mode === "unlock" ? (
        <Button
          variant="solid"
          onPress={() => void auth.lock()}
          disabled={disabled}
        >
          {t("backup.server.unlock")}
        </Button>
      ) : mode === "connect" ? (
        <Button
          variant="solid"
          onPress={() => void startConnect()}
          loading={busy === "connect"}
          disabled={disabled || waitingForDrive}
        >
          {busy === "connect"
            ? t("settings.backupDrive.connecting")
            : t("settings.backupDrive.connect")}
        </Button>
      ) : (
        <Button
          variant="solid"
          onPress={() => void runMove()}
          loading={busy === "move"}
          disabled={disabled || mode !== "move"}
        >
          {busy === "move"
            ? t("backup.server.moving")
            : t("backup.server.moveToDrive")}
        </Button>
      )}

      <Button
        variant="danger"
        onPress={confirmDelete}
        loading={busy === "delete"}
        disabled={disabled}
        icon="trash"
      >
        {busy === "delete"
          ? t("backup.server.deleting")
          : t("backup.server.deleteFromServer")}
      </Button>

      {summary.count > 0 ? (
        <AppText variant="micro" color={colors.moss}>
          {t("backup.server.filesKeptNote", {
            count: summary.count,
            size: formatBytes(summary.bytes),
          })}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 10 },
  waiting: { gap: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
  },
});
