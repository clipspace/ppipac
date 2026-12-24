//Co-created by ai DeepSeek V4.1 Flash 1214
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  Linking,
  Pressable,
  View,
} from "react-native";
import {
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { isApiError } from "@ppipac/client-core";
import type {
  DriveBackupFile,
  DriveBackupStatus,
  DriveSettingsPatch,
} from "@ppipac/contracts";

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
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  colors,
  createStyles,
  m3Layout,
  m3Shape,
  useThemeVersion,
} from "@/lib/theme";

const DRIVE_DETAIL_RETURN = "ppipac://settings";
const RUN_POLL_INTERVAL_MS = 3_000;
const RUN_POLL_DEADLINE_MS = 60_000;

type LoadState = "loading" | "ready" | "error";
type SettingsBusy = "auto_enabled" | "include_media" | "retention" | null;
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
      <AppText variant="bodySmall" color={colors.onSurfaceVariant}>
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
                  dot === "primary" ? colors.primary : colors.tertiary,
              },
            ]}
          />
        ) : null}
        <AppText variant="bodyMedium" style={styles.infoValue}>
          {value}
        </AppText>
      </View>
    </View>
  );
}

export function DriveBackupSection() {
  useThemeVersion();
  const auth = useAuth();
  const { t, locale } = useI18n();
  const dialog = useDialog();
  const router = useRouter();
  const params = useLocalSearchParams<{
    drive?: string | string[];
    reason?: string | string[];
  }>();
  const isFocused = useIsFocused();

  const [status, setStatus] = useState<DriveBackupStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadErrorKey, setLoadErrorKey] = useState<TranslationKey | null>(
    null,
  );
  const [plainBlocked, setPlainBlocked] = useState(false);

  const [connectBusy, setConnectBusy] = useState(false);
  const [authPending, setAuthPending] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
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

  const [snack, setSnack] = useState<Snack | null>(null);

  const tRef = useRef(t);
  tRef.current = t;
  const aliveRef = useRef(true);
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
      if (!options.silent) setLoadState("loading");
      try {
        const next = await api.driveBackupStatus(options.signal);
        if (options.signal?.aborted || !aliveRef.current) return;
        setStatus(next);
        setPlainBlocked(false);
        setLoadErrorKey(null);
        setLoadState("ready");
        if (next.connected && authPendingRef.current) {
          setPending(false);
          announceConnected();
        }
      } catch (cause) {
        if (
          options.signal?.aborted ||
          isAbortError(cause) ||
          !aliveRef.current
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
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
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
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") refreshStatus();
    });
    return () => subscription.remove();
  }, [isFocused, refreshStatus]);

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
    if (callback.result === "connected") {
      connectedAnnouncedRef.current = true;
    }
    showSnack(tRef.current(toast.key), toast.tone);
    setPending(false);
    refreshStatus();
    // Clear the one-shot callback params so a remount cannot replay the snack.
    router.setParams({ drive: undefined, reason: undefined });
  }, [callbackKey, refreshStatus, router, setPending, showSnack]);

  async function handleConnect() {
    if (connectBusy) return;
    setConnectBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect(DRIVE_DETAIL_RETURN);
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
    try {
      const started = await api.driveBackupRun();
      if (stopped()) return;
      setStatus(started);
      if (backupFinished(previous, started)) {
        showSnack(tRef.current("settings.backupDrive.backupComplete"), "success");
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
        try {
          const next = await api.driveBackupStatus(controller.signal);
          if (stopped()) return;
          setStatus(next);
          if (backupFinished(previous, next)) {
            showSnack(
              tRef.current("settings.backupDrive.backupComplete"),
              "success",
            );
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
    patch: DriveSettingsPatch,
    kind: Exclude<SettingsBusy, null>,
  ) {
    if (!status || !status.connected || settingsBusy) return;
    const previous = status;
    setStatus({ ...status, ...patch });
    setSettingsBusy(kind);
    try {
      const next = await api.driveBackupUpdateSettings(patch);
      if (!aliveRef.current) return;
      setStatus(next);
      if (kind === "retention") {
        setRetentionDirty(false);
        showSnack(tRef.current("settings.backupDrive.saved"), "success");
      }
    } catch (cause) {
      if (!aliveRef.current) return;
      setStatus(previous);
      if (isPlainModeError(cause)) {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
      }
      showSnack(tRef.current(driveErrorKeyFor(cause)), "error");
    } finally {
      if (aliveRef.current) setSettingsBusy(null);
    }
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
      message: t("settings.backupDrive.disconnectBody"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("settings.backupDrive.disconnect"),
          destructive: true,
          onPress: () => void handleDisconnect(),
        },
      ],
    });
  }

  async function handleDisconnect() {
    if (disconnectBusy) return;
    setDisconnectBusy(true);
    try {
      const next = await api.driveBackupDisconnect();
      if (!aliveRef.current) return;
      setStatus(next);
      setPlainBlocked(false);
      setLoadErrorKey(null);
      setLoadState("ready");
      clearList();
      connectedAnnouncedRef.current = false;
      setPending(false);
      showSnack(tRef.current("settings.backupDrive.disconnected"), "success");
    } catch (cause) {
      if (!aliveRef.current) return;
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
  const lastSizeText = formatDriveBackupSize(status?.last_backup_size);
  const retentionCount = status?.retention_keep ?? DRIVE_RETENTION_DEFAULT;
  const lastErrorKey = status?.last_error_code
    ? driveErrorKey(status.last_error_code)
    : null;
  const offline = settingsBusy !== null;

  return (
    <View style={styles.body}>
      <AppText variant="body" color={colors.onSurfaceVariant}>
        {t("settings.backupDrive.lede")}
      </AppText>

      {snack ? (
        <View
          key={snack.id}
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.snackbar}
        >
          <AppText variant="bodyMedium" color={colors.inverseOnSurface}>
            {snack.message}
          </AppText>
        </View>
      ) : null}

      {isPlain ? (
        <Notice tone="warn">
          <View style={styles.noticeCopy}>
            <AppText variant="titleSmall" color={colors.onTertiaryContainer}>
              {t("settings.backupDrive.plainTitle")}
            </AppText>
            <AppText variant="bodySmall" color={colors.onTertiaryContainer}>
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
              variant="outlined"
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
            <AppText variant="titleSmall" color={colors.onTertiaryContainer}>
              {t("settings.backupDrive.notConfiguredTitle")}
            </AppText>
            <AppText variant="bodySmall" color={colors.onTertiaryContainer}>
              {t("settings.backupDrive.notConfiguredBody")}
            </AppText>
          </View>
        </Notice>
      ) : status && !status.connected ? (
        <View style={styles.card}>
          <View style={styles.stack}>
            <View style={styles.stackCopy}>
              <AppText variant="titleSmall">
                {t("settings.backupDrive.notConnected")}
              </AppText>
              <AppText variant="bodySmall" color={colors.onSurfaceVariant}>
                {t("settings.backupDrive.settingsHintConnect")}
              </AppText>
            </View>
            <Button
              variant="filled"
              onPress={() => void handleConnect()}
              loading={connectBusy}
              disabled={connectBusy}
            >
              {connectBusy
                ? t("settings.backupDrive.connecting")
                : isReconnectCode(status.last_error_code)
                  ? t("settings.backupDrive.reconnect")
                  : t("settings.backupDrive.connect")}
            </Button>
          </View>

          {authPending ? (
            <Notice tone="signal">
              <View style={styles.pendingBody}>
                <AppText variant="bodySmall" color={colors.onPrimaryContainer}>
                  {t("settings.backupDrive.browserHint")}
                </AppText>
                <View style={styles.rowStart}>
                  <Button
                    variant="text"
                    size="sm"
                    onPress={() => setPending(false)}
                  >
                    {t("common.cancel")}
                  </Button>
                  <Button
                    variant="text"
                    size="sm"
                    onPress={refreshStatus}
                  >
                    {t("settings.backupDrive.refresh")}
                  </Button>
                </View>
              </View>
            </Notice>
          ) : null}

          {status.last_error_code ? (
            <Notice tone="danger">
              {t(driveErrorKey(status.last_error_code))}
            </Notice>
          ) : null}
        </View>
      ) : status ? (
        <View style={styles.connectedStack}>
          <View style={styles.card}>
            <View style={styles.connectedHeader}>
              <View style={styles.connectedTitle}>
                <View style={styles.connectedBadge}>
                  <Icon name="check" size={20} color={colors.onPrimaryContainer} />
                </View>
                <View style={styles.stackCopy}>
                  <AppText variant="titleSmall">
                    {t("settings.backupDrive.connected")}
                  </AppText>
                  <AppText
                    variant="bodySmall"
                    color={colors.onSurfaceVariant}
                  >
                    {status.google_email ?? "—"}
                  </AppText>
                </View>
              </View>
              <View style={styles.rowStart}>
                <Button
                  variant="filled"
                  onPress={() => void handleBackupNow()}
                  loading={runBusy}
                  disabled={runBusy || locked || offline}
                >
                  {runBusy
                    ? t("settings.backupDrive.backingUp")
                    : t("settings.backupDrive.backUpNow")}
                </Button>
                <Button
                  variant="outlined"
                  onPress={confirmDisconnect}
                  loading={disconnectBusy}
                  disabled={runBusy || disconnectBusy || offline}
                >
                  {t("settings.backupDrive.disconnect")}
                </Button>
              </View>
            </View>

            {locked ? (
              <AppText variant="bodySmall" color={colors.onSurfaceVariant}>
                {t("settings.backupDrive.lockedNote")}
              </AppText>
            ) : null}

            {lastErrorKey ? (
              <Notice
                tone="danger"
                action={
                  isReconnectCode(status.last_error_code) ? (
                    <Button
                      variant="text"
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
                    color={colors.onErrorContainer}
                  />
                  <AppText
                    variant="bodySmall"
                    color={colors.onErrorContainer}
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
                  <AppText variant="bodySmall" color={colors.onPrimaryContainer}>
                    {t("settings.backupDrive.browserHint")}
                  </AppText>
                  <View style={styles.rowStart}>
                    <Button
                      variant="text"
                      size="sm"
                      onPress={() => setPending(false)}
                    >
                      {t("common.cancel")}
                    </Button>
                    <Button variant="text" size="sm" onPress={refreshStatus}>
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
              <SettingsSwitchRow
                label={t("settings.backupDrive.mediaTitle")}
                hint={t("settings.backupDrive.mediaHint")}
                value={status.include_media}
                onValueChange={(next) =>
                  void patchSettings({ include_media: next }, "include_media")
                }
                disabled={offline}
              />
            </RowList>
            <Rule />
            <View style={styles.retention}>
              <View style={styles.retentionControls}>
                <Button
                  variant="outlined"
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
                  variant="outlined"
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
                  variant="filled"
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
              <AppText variant="titleSmall">
                {t("settings.backupDrive.backups")}
              </AppText>
              <Icon
                name={listOpen ? "chevronDown" : "chevronRight"}
                size={22}
                color={colors.onSurfaceVariant}
              />
            </Pressable>
            {listOpen ? (
              <>
                <Rule />
                <View style={styles.listBody}>
                  <View style={styles.listTools}>
                    <AppText
                      variant="bodySmall"
                      color={colors.onSurfaceVariant}
                      style={styles.flex}
                    >
                      {t("settings.backupDrive.backups")}
                    </AppText>
                    <Button
                      variant="outlined"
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
                      <AppText variant="bodySmall" color={colors.error}>
                        {t(
                          listErrorKey ??
                            "settings.backupDrive.loadBackupsError",
                        )}
                      </AppText>
                      <View style={styles.rowStart}>
                        <Button
                          variant="outlined"
                          size="sm"
                          onPress={() => void loadBackups()}
                        >
                          {t("common.tryAgain")}
                        </Button>
                      </View>
                    </View>
                  ) : backups.length === 0 ? (
                    <AppText
                      variant="bodySmall"
                      color={colors.onSurfaceVariant}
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
                        const size = formatDriveBackupSize(entry.size);
                        const meta = [size, when].filter(Boolean).join(" · ");
                        return (
                          <View key={entry.id}>
                            {index > 0 ? <Rule /> : null}
                            <View style={styles.backupRow}>
                              <AppText variant="bodyMedium">
                                {entry.name}
                              </AppText>
                              {meta ? (
                                <AppText
                                  variant="bodySmall"
                                  color={colors.onSurfaceVariant}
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

      <View style={styles.privacyCard}>
        <AppText variant="bodySmall" color={colors.onSurfaceVariant}>
          {t("settings.backupDrive.privacy")}
        </AppText>
        <AppText variant="bodySmall" color={colors.onSurfaceVariant}>
          {t("settings.backupDrive.retentionNote", { count: retentionCount })}
        </AppText>
      </View>
    </View>
  );
}

const styles = createStyles(() => ({
  body: { gap: 12 },
  flex: { flex: 1 },
  noticeCopy: { gap: 4 },
  stack: { gap: 12 },
  stackCopy: { gap: 2, flexShrink: 1 },
  card: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: m3Shape.medium,
    backgroundColor: colors.surfaceContainerLow,
    padding: 16,
    gap: 12,
  },
  cardFlush: {
    borderWidth: 1,
    borderColor: colors.outlineVariant,
    borderRadius: m3Shape.medium,
    backgroundColor: colors.surfaceContainerLow,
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
    borderRadius: m3Shape.full,
    backgroundColor: colors.primaryContainer,
    alignItems: "center",
    justifyContent: "center",
  },
  rowStart: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 8,
  },
  inlineError: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  infoList: { gap: 10 },
  infoRow: { gap: 2 },
  infoValueRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  infoValue: { flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: m3Shape.full },
  retention: { padding: 16, gap: 12 },
  retentionControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  retentionField: { flex: 1 },
  listHeader: {
    minHeight: m3Layout.listRowOneLine,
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
    borderRadius: m3Shape.medium,
    backgroundColor: colors.surfaceContainerLow,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 8,
  },
  snackbar: {
    minHeight: m3Layout.snackbarMinHeight,
    borderRadius: m3Shape.extraSmall,
    backgroundColor: colors.inverseSurface,
    paddingHorizontal: 16,
    paddingVertical: 12,
    justifyContent: "center",
  },
  skeletonTitle: { height: 20, width: "40%" },
  skeletonLineLong: { height: 14, width: "70%" },
  skeletonLineShort: { height: 14, width: "52%" },
  skeletonButton: { height: 40, width: 156 },
}));
