//Co-created by ai DeepSeek V4.1 Flash 1214
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { isApiError } from "@ppipac/client-core";
import type { DriveBackupFile } from "@ppipac/contracts";

import {
  DriveMediaPanel,
  type DriveMediaAction,
} from "@/components/settings/drive-media-panel";
import {
  DriveOffloadSection,
  DriveUnlinkedFiles,
} from "@/components/settings/drive-offload-section";
import {
  DriveRestoreSection,
  type RestoreOffer,
} from "@/components/settings/drive-restore-section";
import { takeRestoreWanted } from "@/components/drive-restore-provider";
import { AppText } from "@/components/ui/app-text";
import { Button } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import {
  RowList,
  SettingsSwitchRow,
} from "@/components/ui/settings-row";
import { SkeletonBlock } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import {
  DRIVE_RETENTION_DEFAULT,
  backupFinished,
  driveCallbackToast,
  driveErrorKey,
  driveErrorKeyFor,
  formatDriveBackupSize,
  formatDriveBackupTime,
  isAbortError,
  isDriveLockedError,
  isDriveNotConnectedError,
  isPlainModeError,
  isReconnectCode,
  isSafeDriveAuthUrl,
  parseDriveCallbackParams,
  parseRetentionKeep,
  stepRetentionKeep,
} from "@/lib/drive-backup";
import {
  DRIVE_SETTLE_MS,
  DriveRequestGate,
  driveNeedsReconnect,
  drivePollInterval,
  type DriveSettingsUpdate,
  type DriveStatus,
} from "@/lib/drive-media";
import {
  filesAndSize,
  offloadErrorText,
  onlyOnDrive,
  type OnlyOnDrive,
} from "@/lib/drive-offload";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { requestServerBackupRefresh } from "@/lib/server-backup-refresh";
import { colors } from "@/lib/theme";

const DRIVE_DETAIL_RETURN = "ppipac://settings";
const RUN_POLL_INTERVAL_MS = 3_000;
const RUN_POLL_DEADLINE_MS = 60_000;

type LoadState = "loading" | "ready" | "error";
type SettingsBusy =
  | "auto_enabled"
  | "media_enabled"
  | "offload"
  | "retention"
  | null;
type ListState = "idle" | "loading" | "ready" | "error";

interface Snack {
  message: string;
  tone: "success" | "error" | "info";
  id: number;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function InfoRow({
  label,
  value,
  dot,
}: {
  label: string;
  value: string;
  dot?: "primary" | "tertiary";
}) {
  return (
    <View style={styles.infoRow}>
      <AppText variant="meta" color={colors.moss}>
        {label}
      </AppText>
      <View style={styles.infoValueRow}>
        {dot ? (
          <View
            accessibilityElementsHidden
            importantForAccessibility="no"
            style={[
              styles.dot,
              {
                backgroundColor:
                  dot === "primary" ? colors.signal : colors.muted,
              },
            ]}
          />
        ) : null}
        <AppText variant="body" style={styles.infoValue}>
          {value}
        </AppText>
      </View>
    </View>
  );
}

/** Remounts per account, so nothing of one user's status reaches another. */
export function DriveBackupSection() {
  const { user } = useAuth();
  return <AccountDriveBackupSection key={user?.id ?? "signed-out"} />;
}

function AccountDriveBackupSection() {
  const auth = useAuth();
  const { t, locale } = useI18n();
  const dialog = useDialog();
  const router = useRouter();
  const params = useLocalSearchParams<{
    drive?: string | string[];
    reason?: string | string[];
  }>();
  const isFocused = useIsFocused();

  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadErrorKey, setLoadErrorKey] = useState<TranslationKey | null>(
    null,
  );
  const [plainBlocked, setPlainBlocked] = useState(false);

  const [connectBusy, setConnectBusy] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [offloadBusy, setOffloadBusy] = useState(false);
  /** Google was asked with another account than the one holding the files. */
  const [otherAccount, setOtherAccount] = useState(false);
  const [settling, setSettling] = useState(false);
  const [appActive, setAppActive] = useState(
    () => AppState.currentState !== "background",
  );
  const [runBusy, setRunBusy] = useState(false);
  const [settingsBusy, setSettingsBusy] = useState<SettingsBusy>(null);
  const [retentionDraft, setRetentionDraft] = useState(
    String(DRIVE_RETENTION_DEFAULT),
  );
  const [retentionDirty, setRetentionDirty] = useState(false);
  const [retentionError, setRetentionError] = useState<TranslationKey | null>(
    null,
  );

  const [listOpen, setListOpen] = useState(false);
  const [listState, setListState] = useState<ListState>("idle");
  const [backups, setBackups] = useState<DriveBackupFile[]>([]);
  const [listErrorKey, setListErrorKey] = useState<TranslationKey | null>(null);

  const [offer, setOffer] = useState<RestoreOffer>(null);
  const clearOffer = useCallback(() => setOffer(null), []);
  const userId = auth.user?.id;
  useEffect(() => {
    if (takeRestoreWanted(userId)) setOffer("wanted");
  }, [userId]);

  const [snack, setSnack] = useState<Snack | null>(null);

  const tRef = useRef(t);
  tRef.current = t;
  const aliveRef = useRef(true);
  const gateRef = useRef(new DriveRequestGate());
  const runAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);
  const snackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const snackSeqRef = useRef(0);
  const authPendingRef = useRef(false);
  const connectedAnnouncedRef = useRef(false);
  const firstFocusRef = useRef(true);
  const consumedCallbackRef = useRef<string | null>(null);

  const setPending = useCallback((next: boolean) => {
    authPendingRef.current = next;
    setAuthPending(next);
  }, []);

  const showSnack = useCallback(
    (message: string, tone: Snack["tone"] = "info") => {
      if (snackTimerRef.current) clearTimeout(snackTimerRef.current);
      snackSeqRef.current += 1;
      setSnack({ message, tone, id: snackSeqRef.current });
      snackTimerRef.current = setTimeout(() => {
        snackTimerRef.current = null;
        setSnack(null);
      }, tone === "error" ? 7000 : 5000);
    },
    [],
  );

  const announceConnected = useCallback(() => {
    if (connectedAnnouncedRef.current) return;
    connectedAnnouncedRef.current = true;
    showSnack(tRef.current("settings.backupDrive.callback.connected"), "success");
  }, [showSnack]);

  const loadStatus = useCallback(
    async (options: { signal?: AbortSignal; silent?: boolean } = {}) => {
      if (auth.storageMode === "plain") {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
        return;
      }
      const gate = gateRef.current;
      const ticket = gate.startPoll();
      if (!ticket) return;
      if (!options.silent) setLoadState("loading");
      try {
        const next = await api.driveBackupStatus(options.signal);
        if (!gate.finishPoll(ticket) || options.signal?.aborted) return;
        setStatus(next);
        setPlainBlocked(false);
        setLoadErrorKey(null);
        setLoadState("ready");
        if (next.connected && authPendingRef.current) {
          setPending(false);
          setOtherAccount(false);
          setSettling(true);
          setOffer((previous) => previous ?? "connected");
          announceConnected();
          requestServerBackupRefresh();
        }
      } catch (cause) {
        if (
          !gate.finishPoll(ticket) ||
          options.signal?.aborted ||
          isAbortError(cause)
        ) {
          return;
        }
        if (isPlainModeError(cause)) {
          setPlainBlocked(true);
          setStatus(null);
          setLoadErrorKey(null);
          setLoadState("ready");
          return;
        }
        if (!options.silent) {
          setLoadErrorKey(driveErrorKeyFor(cause));
          setLoadState("error");
        }
      }
    },
    [announceConnected, auth.storageMode, setPending],
  );

  const refreshStatus = useCallback(() => {
    void loadStatus({ silent: true });
  }, [loadStatus]);

  const clearList = useCallback(() => {
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    setListOpen(false);
    setListState("idle");
    setBackups([]);
    setListErrorKey(null);
  }, []);

  const loadBackups = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setListState("loading");
    setListErrorKey(null);
    try {
      const response = await api.driveBackupList(controller.signal);
      if (controller.signal.aborted || !aliveRef.current) return;
      setBackups(response.backups);
      setListState("ready");
    } catch (cause) {
      if (
        controller.signal.aborted ||
        isAbortError(cause) ||
        !aliveRef.current
      ) {
        return;
      }
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadState("ready");
        setListState("idle");
        setListOpen(false);
        return;
      }
      setListErrorKey(driveErrorKeyFor(cause));
      setListState("error");
    } finally {
      if (listAbortRef.current === controller) listAbortRef.current = null;
    }
  }, []);

  // Unmount cleanup: timers, poll loops and in-flight list/status requests.
  useEffect(() => {
    const gate = gateRef.current;
    aliveRef.current = true;
    gate.open();
    return () => {
      aliveRef.current = false;
      gate.close();
      runAbortRef.current?.abort();
      listAbortRef.current?.abort();
      if (snackTimerRef.current) {
        clearTimeout(snackTimerRef.current);
        snackTimerRef.current = null;
      }
    };
  }, []);

  // Initial load (and reload if the storage mode becomes known).
  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Keep the retention draft in sync with the server unless the user is editing.
  useEffect(() => {
    if (!status || retentionDirty) return;
    setRetentionDraft(String(status.retention_keep));
  }, [status, retentionDirty]);

  // Refresh quietly when the screen regains focus after a detour.
  useFocusEffect(
    useCallback(() => {
      if (firstFocusRef.current) {
        firstFocusRef.current = false;
        return;
      }
      refreshStatus();
    }, [refreshStatus]),
  );

  // Returning from the system browser (or any app switch) refreshes status.
  useEffect(() => {
    if (!isFocused) return;
    setAppActive(AppState.currentState !== "background");
    const subscription = AppState.addEventListener("change", (next) => {
      setAppActive(next !== "background");
      if (next === "active") refreshStatus();
    });
    return () => subscription.remove();
  }, [isFocused, refreshStatus]);

  useEffect(() => {
    if (!settling) return;
    const timer = setTimeout(() => setSettling(false), DRIVE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settling]);

  // "Back up now" runs its own loop, so the regular one steps aside.
  const pollInterval = runBusy
    ? null
    : drivePollInterval(status, { visible: isFocused && appActive, settling });
  useEffect(() => {
    if (pollInterval === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        void loadStatus({ silent: true }).finally(() => {
          if (!stopped) schedule();
        });
      }, pollInterval);
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [loadStatus, pollInterval]);

  // OAuth deep link callback: `ppipac://settings?drive=connected|error`.
  const callback = parseDriveCallbackParams(params);
  const callbackKey = callback
    ? `${callback.result}|${callback.reason ?? ""}`
    : null;
  useEffect(() => {
    if (!callback || !callbackKey) {
      consumedCallbackRef.current = null;
      return;
    }
    if (consumedCallbackRef.current === callbackKey) return;
    consumedCallbackRef.current = callbackKey;
    const toast = driveCallbackToast(callback);
    setOtherAccount(callback.reason === "other_google_account");
    if (callback.result === "connected") {
      connectedAnnouncedRef.current = true;
      // The first files are queued moments after connecting.
      setSettling(true);
      setOffer((previous) => previous ?? "connected");
      requestServerBackupRefresh();
    }
    showSnack(tRef.current(toast.key), toast.tone);
    setPending(false);
    refreshStatus();
    // Clear the one-shot callback params so a remount cannot replay the snack.
    router.setParams({ drive: undefined, reason: undefined });
  }, [callbackKey, refreshStatus, router, setPending, showSnack]);

  async function handleConnect(allowOther = false) {
    if (connectBusy) return;
    setConnectBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect(
        DRIVE_DETAIL_RETURN,
        allowOther,
      );
      if (!isSafeDriveAuthUrl(auth_url)) {
        showSnack(tRef.current("settings.backupDrive.connectFailed"), "error");
        return;
      }
      try {
        await Linking.openURL(auth_url);
      } catch {
        showSnack(tRef.current("settings.backupDrive.connectFailed"), "error");
        return;
      }
      if (!aliveRef.current) return;
      connectedAnnouncedRef.current = false;
      setPending(true);
    } catch (cause) {
      if (!aliveRef.current) return;
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
      } else if (isApiError(cause) && cause.code === "drive_not_configured") {
        refreshStatus();
      }
      showSnack(tRef.current(driveErrorKeyFor(cause)), "error");
    } finally {
      if (aliveRef.current) setConnectBusy(false);
    }
  }

  async function handleBackupNow() {
    if (!status || runBusy) return;
    if (auth.status === "locked") {
      showSnack(tRef.current("settings.backupDrive.error.locked"), "error");
      return;
    }
    const previous = status;
    setRunBusy(true);
    const controller = new AbortController();
    runAbortRef.current = controller;
    const stopped = () => controller.signal.aborted || !aliveRef.current;
    const gate = gateRef.current;
    const action = gate.startAction();
    try {
      const started = await api.driveBackupRun();
      if (stopped()) return;
      if (gate.finishAction(action)) setStatus(started);
      if (backupFinished(previous, started)) {
        showSnack(tRef.current("settings.backupDrive.backupComplete"), "success");
        requestServerBackupRefresh();
        if (listOpen) void loadBackups();
        return;
      }
      if (started.last_error_code) {
        showSnack(
          tRef.current(driveErrorKey(started.last_error_code)),
          "error",
        );
        return;
      }
      const deadline = Date.now() + RUN_POLL_DEADLINE_MS;
      while (Date.now() < deadline && !stopped()) {
        await sleep(RUN_POLL_INTERVAL_MS, controller.signal);
        if (stopped()) return;
        const ticket = gate.startPoll();
        if (!ticket) continue;
        try {
          const next = await api.driveBackupStatus(controller.signal);
          const current = gate.finishPoll(ticket);
          if (stopped()) return;
          if (!current) continue;
          setStatus(next);
          if (backupFinished(previous, next)) {
            showSnack(
              tRef.current("settings.backupDrive.backupComplete"),
              "success",
            );
            requestServerBackupRefresh();
            if (listOpen) void loadBackups();
            return;
          }
          if (
            next.last_error_code &&
            next.last_attempt_at !== previous.last_attempt_at
          ) {
            showSnack(
              tRef.current(driveErrorKey(next.last_error_code)),
              "error",
            );
            return;
          }
        } catch (pollCause) {
          gate.finishPoll(ticket);
          if (stopped() || isAbortError(pollCause)) return;
          // Transient poll failure: keep waiting until the deadline.
        }
      }
      if (!stopped()) {
        showSnack(tRef.current("settings.backupDrive.backupTimeout"), "info");
        refreshStatus();
      }
    } catch (cause) {
      if (stopped() || isAbortError(cause)) return;
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
      }
      const key = isDriveLockedError(cause)
        ? "settings.backupDrive.error.locked"
        : isDriveNotConnectedError(cause)
          ? "settings.backupDrive.error.notConnected"
          : driveErrorKeyFor(cause);
      showSnack(tRef.current(key), "error");
      if (!isPlainModeError(cause)) refreshStatus();
    } finally {
      if (runAbortRef.current === controller) runAbortRef.current = null;
      if (aliveRef.current) setRunBusy(false);
    }
  }

  async function patchSettings(
    patch: DriveSettingsUpdate,
    kind: Exclude<SettingsBusy, null>,
  ) {
    if (!status || !status.connected || settingsBusy) return;
    const previous = status;
    const gate = gateRef.current;
    const action = gate.startAction();
    setStatus({ ...status, ...patch });
    setSettingsBusy(kind);
    try {
      const next = await api.driveBackupUpdateSettings(patch);
      if (!aliveRef.current) return;
      if (gate.finishAction(action)) setStatus(next);
      if (patch.media_enabled || patch.keep_old_only_on_drive) setSettling(true);
      if (kind === "retention") {
        setRetentionDirty(false);
        showSnack(tRef.current("settings.backupDrive.saved"), "success");
      }
    } catch (cause) {
      if (!aliveRef.current) return;
      if (gate.finishAction(action)) setStatus(previous);
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
      }
      showSnack(
        offloadErrorText(cause, locale, tRef.current) ??
          tRef.current(driveErrorKeyFor(cause)),
        "error",
      );
    } finally {
      if (aliveRef.current) setSettingsBusy(null);
    }
  }

  async function handleMediaAction(kind: DriveMediaAction) {
    if (mediaBusy) return;
    const gate = gateRef.current;
    const action = gate.startAction();
    setMediaBusy(true);
    try {
      const next = await api.driveMediaAction(kind);
      if (!aliveRef.current) return;
      if (gate.finishAction(action)) setStatus(next);
      if (kind !== "pause") setSettling(true);
    } catch (cause) {
      gate.finishAction(action);
      if (!aliveRef.current) return;
      showSnack(tRef.current(driveErrorKeyFor(cause)), "error");
    } finally {
      if (aliveRef.current) setMediaBusy(false);
    }
  }

  /** Bringing files back, stopping that, or going on after a failed test. */
  async function runOffload(send: () => Promise<DriveStatus>) {
    if (offloadBusy) return;
    const gate = gateRef.current;
    const action = gate.startAction();
    setOffloadBusy(true);
    try {
      const next = await send();
      if (!aliveRef.current) return;
      if (gate.finishAction(action)) setStatus(next);
      setSettling(true);
    } catch (cause) {
      gate.finishAction(action);
      if (!aliveRef.current) return;
      // Another device was faster; the fresh status says so by itself.
      if (!isApiError(cause) || cause.code !== "nothing_to_fetch") {
        showSnack(
          offloadErrorText(cause, locale, tRef.current) ??
            tRef.current(driveErrorKeyFor(cause)),
          "error",
        );
      }
      refreshStatus();
    } finally {
      if (aliveRef.current) setOffloadBusy(false);
    }
  }

  /** The last step before files are gone for good; closing it changes nothing. */
  function confirmGiveUp(only: OnlyOnDrive, removeFiles: boolean) {
    dialog.show({
      title: t("settings.backupDrive.offload.disconnect.confirmTitle"),
      message: t(
        only.lost
          ? "settings.backupDrive.offload.lost"
          : removeFiles
            ? "settings.backupDrive.offload.disconnect.removeText"
            : "settings.backupDrive.offload.disconnect.keepText",
        filesAndSize(only.files, only.bytes, locale),
      ),
      actions: [
        {
          label: t(
            removeFiles
              ? "settings.backupDrive.offload.disconnect.confirmRemove"
              : "settings.backupDrive.offload.disconnect.confirmKeep",
          ),
          destructive: true,
          onPress: () => void handleDisconnect(removeFiles, true),
        },
        { label: t("common.cancel"), cancel: true },
      ],
    });
  }

  /**
   * The server refused to disconnect, because files are only on Drive.
   * Bringing them back is the main way; giving them up takes a second step.
   */
  function askAboutOnlyOnDrive(only: OnlyOnDrive, removeFiles: boolean) {
    if (only.lost) {
      confirmGiveUp(only, removeFiles);
      return;
    }
    dialog.show({
      title: t("settings.backupDrive.offload.disconnect.title"),
      message: [
        t(
          "settings.backupDrive.offload.disconnect.body",
          filesAndSize(only.files, only.bytes, locale),
        ),
        t("settings.backupDrive.offload.disconnect.backHint"),
      ].join("\n\n"),
      actions: [
        {
          label: t("settings.backupDrive.offload.disconnect.back"),
          onPress: () =>
            void runOffload(() =>
              api.driveFetchBack({ disconnect: true, removeFiles }),
            ),
        },
        {
          label: t("settings.backupDrive.offload.disconnect.without"),
          destructive: true,
          onPress: () => confirmGiveUp(only, removeFiles),
        },
        { label: t("common.cancel"), cancel: true },
      ],
    });
  }

  function submitRetention() {
    const parsed = parseRetentionKeep(retentionDraft);
    if (parsed === null) {
      setRetentionError("settings.backupDrive.retentionInvalid");
      return;
    }
    setRetentionError(null);
    if (!status || parsed === status.retention_keep) {
      setRetentionDirty(false);
      return;
    }
    void patchSettings({ retention_keep: parsed }, "retention");
  }

  function stepRetention(delta: number) {
    const base =
      parseRetentionKeep(retentionDraft) ??
      status?.retention_keep ??
      DRIVE_RETENTION_DEFAULT;
    const next = stepRetentionKeep(base, delta);
    setRetentionDraft(String(next));
    setRetentionDirty(Boolean(status && next !== status.retention_keep));
    setRetentionError(null);
  }

  function confirmDisconnect() {
    dialog.show({
      title: t("settings.backupDrive.disconnectTitle"),
      message: [
        t("settings.backupDrive.disconnectBody"),
        `${t("settings.backupDrive.disconnectKeep")}: ${t("settings.backupDrive.disconnectKeepHint")}`,
        `${t("settings.backupDrive.disconnectRemove")}: ${t("settings.backupDrive.disconnectRemoveHint")}`,
      ].join("\n\n"),
      actions: [
        {
          label: t("settings.backupDrive.disconnectKeep"),
          onPress: () => void handleDisconnect(false),
        },
        {
          label: t("settings.backupDrive.disconnectRemove"),
          destructive: true,
          onPress: () => void handleDisconnect(true),
        },
        { label: t("common.cancel"), cancel: true },
      ],
    });
  }

  async function handleDisconnect(removeFiles: boolean, discard = false) {
    if (disconnectBusy) return;
    const gate = gateRef.current;
    const action = gate.startAction();
    setDisconnectBusy(true);
    try {
      const next = await api.driveBackupDisconnect(removeFiles, discard);
      if (!aliveRef.current) return;
      if (gate.finishAction(action)) setStatus(next);
      setPlainBlocked(false);
      setLoadErrorKey(null);
      setLoadState("ready");
      clearList();
      connectedAnnouncedRef.current = false;
      setPending(false);
      // While copies are being deleted, the card itself explains it.
      if (!next.disconnecting) {
        showSnack(tRef.current("settings.backupDrive.disconnected"), "success");
      }
    } catch (cause) {
      gate.finishAction(action);
      if (!aliveRef.current) return;
      const only = onlyOnDrive(cause, status?.offload);
      if (only) {
        askAboutOnlyOnDrive(only, removeFiles);
        return;
      }
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
      }
      showSnack(tRef.current(driveErrorKeyFor(cause)), "error");
    } finally {
      if (aliveRef.current) setDisconnectBusy(false);
    }
  }

  function toggleBackups() {
    if (listOpen) {
      setListOpen(false);
      return;
    }
    setListOpen(true);
    if (listState === "idle" || listState === "error") void loadBackups();
  }

  const isPlain = auth.storageMode === "plain" || plainBlocked;
  const locked = auth.status === "locked";
  const now = new Date();
  const lastBackupText = status?.last_backup_at
    ? (formatDriveBackupTime(status.last_backup_at, now, locale) ??
      formatFullTimestamp(status.last_backup_at))
    : t("settings.backupDrive.never");
  const lastAttemptText = status?.last_attempt_at
    ? (formatDriveBackupTime(status.last_attempt_at, now, locale) ??
      formatFullTimestamp(status.last_attempt_at))
    : null;
  const lastSizeText = formatDriveBackupSize(status?.last_backup_size, locale);
  const retentionCount = status?.retention_keep ?? DRIVE_RETENTION_DEFAULT;
  const needsReconnect = status ? driveNeedsReconnect(status) : false;
  // The file progress already explains lost access, with its own button.
  const lastErrorKey =
    status?.last_error_code &&
    !(
      isReconnectCode(status.last_error_code) &&
      status.media_enabled &&
      status.media?.reason === "access_revoked"
    )
      ? driveErrorKey(status.last_error_code)
      : null;
  const offline = settingsBusy !== null;

  return (
    <View style={styles.body}>
      <AppText variant="body" color={colors.moss}>
        {t("settings.backupDrive.lede")}
      </AppText>

      {snack ? (
        <View
          key={snack.id}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.snackbar}
        >
          <AppText variant="body" color={colors.ink}>
            {snack.message}
          </AppText>
        </View>
      ) : null}

      {otherAccount && status?.configured ? (
        <Notice tone="warn">
          <View style={styles.pendingBody}>
            <AppText variant="meta" color={colors.ink}>
              {t("settings.backupDrive.offload.otherAccount")}
            </AppText>
            <View style={styles.rowStart}>
              <Button
                variant="solid"
                size="sm"
                onPress={() => void handleConnect()}
                disabled={connectBusy}
              >
                {t("settings.backupDrive.connect")}
              </Button>
              <Button
                variant="quiet"
                size="sm"
                onPress={() => void handleConnect(true)}
                disabled={connectBusy}
              >
                {t("settings.backupDrive.offload.otherAccountAction")}
              </Button>
            </View>
          </View>
        </Notice>
      ) : null}

      {isPlain ? (
        <Notice tone="warn">
          <View style={styles.noticeCopy}>
            <AppText variant="label" color={colors.ink}>
              {t("settings.backupDrive.plainTitle")}
            </AppText>
            <AppText variant="meta" color={colors.ink}>
              {t("settings.backupDrive.plainBody")}
            </AppText>
          </View>
        </Notice>
      ) : loadState === "loading" ? (
        <View
          style={styles.card}
          accessibilityLabel={t("settings.backupDrive.loading")}
          accessibilityLiveRegion="polite"
        >
          <SkeletonBlock style={styles.skeletonTitle} delay={0} />
          <SkeletonBlock style={styles.skeletonLineLong} delay={40} />
          <SkeletonBlock style={styles.skeletonLineShort} delay={80} />
          <SkeletonBlock style={styles.skeletonButton} radiusValue={20} delay={120} />
        </View>
      ) : loadState === "error" ? (
        <View style={styles.errorBlock}>
          <Notice tone="danger">
            {t(loadErrorKey ?? "settings.backupDrive.loadError")}
          </Notice>
          <View style={styles.rowStart}>
            <Button
              variant="outline"
              size="sm"
              icon="retry"
              onPress={() => void loadStatus()}
            >
              {t("common.tryAgain")}
            </Button>
          </View>
        </View>
      ) : status && !status.configured ? (
        <Notice tone="warn">
          <View style={styles.noticeCopy}>
            <AppText variant="label" color={colors.ink}>
              {t("settings.backupDrive.notConfiguredTitle")}
            </AppText>
            <AppText variant="meta" color={colors.ink}>
              {t("settings.backupDrive.notConfiguredBody")}
            </AppText>
          </View>
        </Notice>
      ) : status?.disconnecting ? (
        <View style={styles.card} accessibilityLiveRegion="polite">
          <View style={styles.disconnecting}>
            <ActivityIndicator color={colors.moss} />
            <View style={[styles.stackCopy, styles.flex]}>
              <AppText variant="label">
                {t("settings.backupDrive.disconnecting")}
              </AppText>
              <AppText variant="meta" color={colors.moss}>
                {t("settings.backupDrive.disconnectingHint")}
              </AppText>
            </View>
          </View>
        </View>
      ) : status && !status.connected ? (
        <View style={styles.card}>
          <View style={styles.stack}>
            <View style={styles.stackCopy}>
              <AppText variant="label">
                {t("settings.backupDrive.notConnected")}
              </AppText>
              <AppText
                variant="meta"
                color={colors.moss}
              >
                {t("settings.backupDrive.settingsHintConnect")}
              </AppText>
            </View>
            <Button
              variant="solid"
              onPress={() => void handleConnect()}
              loading={connectBusy}
              disabled={connectBusy}
            >
              {connectBusy
                ? t("settings.backupDrive.connecting")
                : needsReconnect
                  ? t("settings.backupDrive.reconnect")
                  : t("settings.backupDrive.connect")}
            </Button>
          </View>

          {authPending ? (
            <Notice tone="signal">
              <View style={styles.pendingBody}>
                <AppText variant="meta" color={colors.ink}>
                  {t("settings.backupDrive.browserHint")}
                </AppText>
                <View style={styles.rowStart}>
                  <Button
                    variant="quiet"
                    size="sm"
                    onPress={() => setPending(false)}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="quiet"
                    size="sm"
                    onPress={refreshStatus}
                  >
                    {t("settings.backupDrive.refresh")}
                  </Button>
                </View>
              </View>
            </Notice>
          ) : null}

          {status.last_error_code || needsReconnect ? (
            <Notice tone="danger">
              {t(
                needsReconnect
                  ? "settings.backupDrive.media.accessRevoked"
                  : driveErrorKey(status.last_error_code),
              )}
            </Notice>
          ) : null}

          {status.offload ? (
            <DriveUnlinkedFiles offload={status.offload} />
          ) : null}
        </View>
      ) : status ? (
        <View style={styles.connectedStack}>
          <View style={styles.card}>
            <View style={styles.connectedHeader}>
              <View style={styles.connectedTitle}>
                <View style={styles.connectedBadge}>
                  <Icon name="check" size={20} color={colors.ink} />
                </View>
                <View style={styles.stackCopy}>
                  <AppText variant="label">
                    {t("settings.backupDrive.connected")}
                  </AppText>
                  <AppText
                    variant="meta"
                    color={colors.moss}
                  >
                    {status.google_email ?? "—"}
                  </AppText>
                </View>
              </View>
              <View style={styles.rowStart}>
                <Button
                  variant="solid"
                  onPress={() => void handleBackupNow()}
                  loading={runBusy}
                  disabled={runBusy || locked || offline}
                >
                  {runBusy
                    ? t("settings.backupDrive.backingUp")
                    : t("settings.backupDrive.backUpNow")}
                </Button>
                <Button
                  variant="outline"
                  onPress={confirmDisconnect}
                  loading={disconnectBusy}
                  disabled={runBusy || disconnectBusy || offline}
                >
                  {t("settings.backupDrive.disconnect")}
                </Button>
              </View>
            </View>

            {locked ? (
              <AppText variant="meta" color={colors.moss}>
                {t("settings.backupDrive.lockedNote")}
              </AppText>
            ) : null}

            {lastErrorKey ? (
              <Notice
                tone="danger"
                action={
                  isReconnectCode(status.last_error_code) ? (
                    <Button
                      variant="quiet"
                      size="sm"
                      onPress={() => void handleConnect()}
                      disabled={connectBusy}
                    >
                      {connectBusy
                        ? t("settings.backupDrive.connecting")
                        : t("settings.backupDrive.reconnect")}
                    </Button>
                  ) : undefined
                }
              >
                <View style={styles.inlineError}>
                  <Icon
                    name="alert"
                    size={18}
                    color={colors.danger}
                  />
                  <AppText
                    variant="meta"
                    color={colors.danger}
                    style={styles.flex}
                  >
                    {`${t("settings.backupDrive.lastError")}: ${t(lastErrorKey)}`}
                  </AppText>
                </View>
              </Notice>
            ) : null}

            {authPending ? (
              <Notice tone="signal">
                <View style={styles.pendingBody}>
                  <AppText variant="meta" color={colors.ink}>
                    {t("settings.backupDrive.browserHint")}
                  </AppText>
                  <View style={styles.rowStart}>
                    <Button
                      variant="quiet"
                      size="sm"
                      onPress={() => setPending(false)}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button variant="quiet" size="sm" onPress={refreshStatus}>
                      {t("settings.backupDrive.refresh")}
                    </Button>
                  </View>
                </View>
              </Notice>
            ) : null}

            <Rule />

            <View style={styles.infoList}>
              <InfoRow
                label={t("settings.backupDrive.account")}
                value={status.google_email ?? "—"}
              />
              <InfoRow
                label={t("settings.backupDrive.lastBackup")}
                value={lastBackupText}
              />
              <InfoRow
                label={t("settings.backupDrive.lastAttempt")}
                value={lastAttemptText ?? "—"}
              />
              <InfoRow
                label={t("settings.backupDrive.backupCount")}
                value={String(status.backup_count)}
              />
              <InfoRow
                label={t("settings.backupDrive.lastSize")}
                value={lastSizeText ?? "—"}
              />
              <InfoRow
                label={t("settings.backupDrive.dirty")}
                value={
                  status.dirty
                    ? t("settings.backupDrive.dirtyPending")
                    : t("settings.backupDrive.dirtyClean")
                }
                dot={status.dirty ? "tertiary" : "primary"}
              />
            </View>
          </View>

          <View style={styles.cardFlush}>
            <RowList>
              <SettingsSwitchRow
                label={t("settings.backupDrive.autoTitle")}
                hint={t("settings.backupDrive.autoHint")}
                value={status.auto_enabled}
                onValueChange={(next) =>
                  void patchSettings({ auto_enabled: next }, "auto_enabled")
                }
                disabled={offline}
              />
              {status.media_enabled !== undefined ? (
                <SettingsSwitchRow
                  label={t("settings.backupDrive.mediaTitle")}
                  hint={t("settings.backupDrive.mediaHint")}
                  value={status.media_enabled}
                  onValueChange={(next) =>
                    void patchSettings({ media_enabled: next }, "media_enabled")
                  }
                  disabled={offline}
                />
              ) : null}
            </RowList>
            {status.media_enabled && status.media ? (
              <DriveMediaPanel
                media={status.media}
                disabled={mediaBusy || offline}
                connectBusy={connectBusy}
                onAction={(action) => void handleMediaAction(action)}
                onReconnect={() => void handleConnect()}
              />
            ) : null}
            {status.offload ? (
              <>
                <Rule />
                <DriveOffloadSection
                  offload={status.offload}
                  disabled={offline || offloadBusy}
                  connectBusy={connectBusy}
                  onToggle={(on) =>
                    void patchSettings(
                      { keep_old_only_on_drive: on },
                      "offload",
                    )
                  }
                  onFetchBack={() =>
                    void runOffload(() => api.driveFetchBack())
                  }
                  onStop={() =>
                    void runOffload(() =>
                      api.driveOffloadAction("fetch-back/cancel"),
                    )
                  }
                  onResume={() =>
                    void runOffload(() => api.driveOffloadAction("resume"))
                  }
                  onReconnect={() => void handleConnect()}
                  onGiveUp={() =>
                    confirmGiveUp(
                      {
                        files: status.offload?.lost_files ?? 0,
                        bytes: status.offload?.lost_bytes ?? 0,
                        lost: true,
                      },
                      status.offload?.fetch_back?.remove_files === true,
                    )
                  }
                />
              </>
            ) : null}
            <Rule />
            <View style={styles.retention}>
              <View style={styles.retentionControls}>
                <Button
                  variant="outline"
                  size="sm"
                  accessibilityLabel={t(
                    "settings.backupDrive.retentionDecrease",
                  )}
                  onPress={() => stepRetention(-1)}
                  disabled={offline}
                >
                  −
                </Button>
                <View style={styles.retentionField}>
                  <Field
                    label={t("settings.backupDrive.retentionTitle")}
                    hint={t("settings.backupDrive.retentionHint")}
                    error={
                      retentionError ? t(retentionError) : null
                    }
                    value={retentionDraft}
                    onChangeText={(next) => {
                      setRetentionDraft(next);
                      setRetentionDirty(true);
                      setRetentionError(null);
                    }}
                    keyboardType="number-pad"
                    maxLength={3}
                    editable={!offline}
                  />
                </View>
                <Button
                  variant="outline"
                  size="sm"
                  accessibilityLabel={t(
                    "settings.backupDrive.retentionIncrease",
                  )}
                  onPress={() => stepRetention(1)}
                  disabled={offline}
                >
                  +
                </Button>
              </View>
              <View style={styles.rowStart}>
                <Button
                  variant="solid"
                  size="sm"
                  onPress={submitRetention}
                  loading={settingsBusy === "retention"}
                  disabled={offline || !retentionDirty}
                >
                  {settingsBusy === "retention"
                    ? t("settings.backupDrive.saving")
                    : t("settings.backupDrive.save")}
                </Button>
              </View>
            </View>
          </View>

          <View style={styles.cardFlush}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("settings.backupDrive.backups")}
              accessibilityState={{ expanded: listOpen }}
              onPress={toggleBackups}
              style={styles.listHeader}
            >
              <AppText variant="label">
                {t("settings.backupDrive.backups")}
              </AppText>
              <Icon
                name={listOpen ? "chevronDown" : "chevronRight"}
                size={22}
                color={colors.moss}
              />
            </Pressable>
            {listOpen ? (
              <>
                <Rule />
                <View style={styles.listBody}>
                  <View style={styles.listTools}>
                    <AppText
                      variant="meta"
                      color={colors.moss}
                      style={styles.flex}
                    >
                      {t("settings.backupDrive.backups")}
                    </AppText>
                    <Button
                      variant="outline"
                      size="sm"
                      icon="retry"
                      loading={listState === "loading"}
                      disabled={listState === "loading"}
                      onPress={() => void loadBackups()}
                    >
                      {t("settings.backupDrive.refresh")}
                    </Button>
                  </View>
                  {listState === "idle" || listState === "loading" ? (
                    <View
                      accessibilityLabel={t(
                        "settings.backupDrive.loadingBackups",
                      )}
                      accessibilityLiveRegion="polite"
                      style={styles.listSkeleton}
                    >
                      <SkeletonBlock style={styles.skeletonLineLong} />
                      <SkeletonBlock style={styles.skeletonLineShort} delay={50} />
                    </View>
                  ) : listState === "error" ? (
                    <View style={styles.errorBlock}>
                      <AppText variant="meta" color={colors.danger}>
                        {t(
                          listErrorKey ??
                            "settings.backupDrive.loadBackupsError",
                        )}
                      </AppText>
                      <View style={styles.rowStart}>
                        <Button
                          variant="outline"
                          size="sm"
                          onPress={() => void loadBackups()}
                        >
                          {t("common.tryAgain")}
                        </Button>
                      </View>
                    </View>
                  ) : backups.length === 0 ? (
                    <AppText
                      variant="meta"
                      color={colors.moss}
                    >
                      {t("settings.backupDrive.noBackups")}
                    </AppText>
                  ) : (
                    <View>
                      {backups.map((entry, index) => {
                        const when =
                          formatDriveBackupTime(
                            entry.created_at,
                            now,
                            locale,
                          ) ?? formatFullTimestamp(entry.created_at);
                        const size = formatDriveBackupSize(entry.size, locale);
                        const meta = [size, when].filter(Boolean).join(" · ");
                        return (
                          <View key={entry.id}>
                            {index > 0 ? <Rule /> : null}
                            <View style={styles.backupRow}>
                              <AppText variant="body">
                                {entry.name}
                              </AppText>
                              {meta ? (
                                <AppText
                                  variant="meta"
                                  color={colors.moss}
                                >
                                  {meta}
                                </AppText>
                              ) : null}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              </>
            ) : null}
          </View>
        </View>
      ) : null}

      {!isPlain && loadState === "ready" && status?.configured &&
      !status.disconnecting ? (
        <DriveRestoreSection
          connected={status.connected}
          locked={locked}
          connectBusy={connectBusy}
          offer={offer}
          onOfferDone={clearOffer}
          onReconnect={() => void handleConnect()}
        />
      ) : null}

      <View style={styles.privacyCard}>
        <AppText variant="label">
          {t("settings.backupDrive.privacyTitle")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {t("settings.backupDrive.privacy")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {t("settings.backupDrive.privacyNever")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {t("settings.backupDrive.retentionNote", { count: retentionCount })}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 12 },
  flex: { flex: 1 },
  noticeCopy: { gap: 4 },
  stack: { gap: 12 },
  stackCopy: { gap: 2, flexShrink: 1 },
  card: {
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 10,
    backgroundColor: colors.surface,
    padding: 16,
    gap: 12,
  },
  cardFlush: {
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 10,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  connectedStack: { gap: 12 },
  connectedHeader: { gap: 12 },
  connectedTitle: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  connectedBadge: {
    width: 36,
    height: 36,
    borderRadius: 9999,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  rowStart: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  disconnecting: { flexDirection: "row", alignItems: "center", gap: 12 },
  inlineError: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  infoList: { gap: 10 },
  infoRow: { gap: 2 },
  infoValueRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  infoValue: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 9999 },
  retention: { padding: 16, gap: 12 },
  retentionControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retentionField: { flex: 1 },
  listHeader: {
    minHeight: 48,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  listBody: { padding: 16, gap: 12 },
  listTools: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  listSkeleton: { gap: 8 },
  backupRow: { paddingVertical: 10, gap: 2 },
  errorBlock: { gap: 8 },
  pendingBody: { gap: 4 },
  privacyCard: {
    borderRadius: 10,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  snackbar: {
    minHeight: 52,
    borderRadius: 4,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
  },
  skeletonTitle: { height: 20, width: "40%" },
  skeletonLineLong: { height: 14, width: "70%" },
  skeletonLineShort: { height: 14, width: "52%" },
  skeletonButton: { height: 40, width: 156 },
});
