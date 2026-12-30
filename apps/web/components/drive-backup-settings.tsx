"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { DriveBackupFile } from "@ppipac/contracts";

import { DriveDisconnectDialog } from "@/components/drive-disconnect-dialog";
import {
  DriveMediaPanel,
  type DriveMediaAction,
} from "@/components/drive-media-panel";
import {
  DriveOffloadDisconnectDialog,
  DriveOffloadSection,
  DriveUnlinkedFiles,
  type OffloadDisconnect,
} from "@/components/drive-offload-section";
import { DrivePrivacy } from "@/components/drive-privacy";
import {
  DriveRestoreSection,
  type RestoreOffer,
} from "@/components/drive-restore-section";
import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  AlertIcon,
  CheckIcon,
  ChevronDownIcon,
  RetryIcon,
  SyncIcon,
} from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import {
  DRIVE_RETENTION_DEFAULT,
  DRIVE_RETENTION_MAX,
  DRIVE_RETENTION_MIN,
  cleanDriveCallbackUrl,
  driveCallbackToast,
  driveErrorKey,
  driveErrorKeyFor,
  formatDriveBackupSize,
  formatDriveBackupTime,
  isReconnectCode,
  isSafeDriveAuthUrl,
  parseDriveCallbackQuery,
  parseRetentionKeep,
} from "@/lib/drive-backup";
import {
  DRIVE_SETTLE_MS,
  DriveRequestGate,
  driveIntlLocale,
  driveNeedsReconnect,
  drivePollInterval,
  type DriveSettingsUpdate,
  type DriveStatus,
} from "@/lib/drive-media";
import { offloadErrorText, onlyOnDrive } from "@/lib/drive-offload";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { notifyServerBackupRefresh } from "@/lib/server-backup";
import { takeRestoreWanted } from "@/lib/restore-store";

type LoadState = "loading" | "ready" | "error";
type SettingsBusy =
  | "auto_enabled"
  | "media_enabled"
  | "offload"
  | "retention"
  | null;
type ListState = "idle" | "loading" | "ready" | "error";

function backupFinished(
  previous: DriveStatus | null,
  next: DriveStatus,
): boolean {
  return Boolean(
    next.last_backup_at && next.last_backup_at !== previous?.last_backup_at,
  );
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Remounts per account, so nothing of one user's status reaches another. */
export function DriveBackupSettings() {
  const { user } = useAuth();
  return <DriveBackupAccountSettings key={user?.id ?? "signed-out"} />;
}

function DriveBackupAccountSettings() {
  const { storageMode, locked } = useAuth();
  const { t, locale: appLocale } = useI18n();
  const locale = driveIntlLocale(appLocale);
  const { pushToast } = useToast();

  const [status, setStatus] = useState<DriveStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadErrorKey, setLoadErrorKey] = useState<TranslationKey | null>(null);
  const [plainBlocked, setPlainBlocked] = useState(false);

  const [connectBusy, setConnectBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const [offloadPending, setOffloadPending] =
    useState<OffloadDisconnect | null>(null);
  const [offloadBusy, setOffloadBusy] = useState(false);
  const [otherAccount, setOtherAccount] = useState(false);
  const [disconnectBusy, setDisconnectBusy] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  const [settling, setSettling] = useState(false);
  const [restoreOffer, setRestoreOffer] = useState<RestoreOffer>(null);
  const finishRestoreOffer = useCallback(() => setRestoreOffer(null), []);
  const [visible, setVisible] = useState(true);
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

  const tRef = useRef(t);
  tRef.current = t;
  const gateRef = useRef(new DriveRequestGate());
  const runAbortRef = useRef<AbortController | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);

  const loadStatus = useCallback(
    async (signal?: AbortSignal, options?: { silent?: boolean }) => {
      if (storageMode === "plain") {
        setPlainBlocked(true);
        setStatus(null);
        setLoadErrorKey(null);
        setLoadState("ready");
        return;
      }
      const gate = gateRef.current;
      const ticket = gate.startPoll();
      if (!ticket) return;
      if (!options?.silent) setLoadState("loading");
      try {
        const next = await api.driveBackupStatus(signal);
        if (!gate.finishPoll(ticket) || signal?.aborted) return;
        setStatus(next);
        setPlainBlocked(false);
        setLoadErrorKey(null);
        setLoadState("ready");
      } catch (cause) {
        if (!gate.finishPoll(ticket) || signal?.aborted) return;
        if (isApiError(cause) && cause.code === "plain_mode_unsupported") {
          setPlainBlocked(true);
          setStatus(null);
          setLoadErrorKey(null);
          setLoadState("ready");
          return;
        }
        if (!options?.silent) {
          setLoadErrorKey(driveErrorKeyFor(cause));
          setLoadState("error");
        }
      }
    },
    [storageMode],
  );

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
      if (controller.signal.aborted) return;
      setBackups(Array.isArray(response.backups) ? response.backups : []);
      setListState("ready");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      if (isApiError(cause) && cause.code === "plain_mode_unsupported") {
        setPlainBlocked(true);
        setStatus(null);
        setListState("idle");
        return;
      }
      setListErrorKey(driveErrorKeyFor(cause));
      setListState("error");
    } finally {
      if (listAbortRef.current === controller) listAbortRef.current = null;
    }
  }, []);

  // Initial load + one-shot OAuth callback notice. The query is cleaned
  // before toasting so a StrictMode re-run cannot show the toast twice.
  useEffect(() => {
    const controller = new AbortController();
    const gate = gateRef.current;
    gate.open();
    if (storageMode !== "plain") {
      if (takeRestoreWanted()) setRestoreOffer("wanted");
      const outcome = parseDriveCallbackQuery(window.location.search);
      if (outcome) {
        window.history.replaceState(
          null,
          "",
          cleanDriveCallbackUrl(
            window.location.pathname,
            window.location.search,
            window.location.hash,
          ),
        );
        const toast = driveCallbackToast(outcome);
        pushToast({
          message: tRef.current(toast.key),
          tone: toast.tone,
          duration: toast.tone === "error" ? 7000 : 5000,
        });
        // The first files are queued moments after connecting.
        if (outcome.reason === "other_google_account") setOtherAccount(true);
        if (outcome.result === "connected") {
          setSettling(true);
          setRestoreOffer((offer) => offer ?? "connected");
          notifyServerBackupRefresh();
        }
      }
    }
    void loadStatus(controller.signal);
    runAbortRef.current?.abort();
    return () => {
      controller.abort();
      gate.close();
      runAbortRef.current?.abort();
      listAbortRef.current?.abort();
    };
  }, [loadStatus, pushToast, storageMode]);

  // Keep the retention draft in sync with the server unless the user is editing.
  useEffect(() => {
    if (!status || retentionDirty) return;
    setRetentionDraft(String(status.retention_keep));
  }, [status, retentionDirty]);

  useEffect(() => {
    if (!settling) return;
    const timer = window.setTimeout(() => setSettling(false), DRIVE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [settling]);

  // Coming back to the tab always refreshes once; polling is separate.
  const refreshOnReturn = Boolean(status?.connected || status?.disconnecting);
  useEffect(() => {
    const onReturn = () => {
      const nowVisible = document.visibilityState === "visible";
      setVisible(nowVisible);
      if (nowVisible && refreshOnReturn) {
        void loadStatus(undefined, { silent: true });
      }
    };
    setVisible(document.visibilityState === "visible");
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [loadStatus, refreshOnReturn]);

  // "Back up now" runs its own loop, so the regular one steps aside.
  const pollInterval = runBusy
    ? null
    : drivePollInterval(status, { visible, settling });
  useEffect(() => {
    if (pollInterval === null) return;
    let stopped = false;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        void loadStatus(undefined, { silent: true }).finally(() => {
          if (!stopped) schedule();
        });
      }, pollInterval);
    };
    schedule();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [loadStatus, pollInterval]);

  async function handleConnect(allowOther = false) {
    if (connectBusy) return;
    setConnectBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect(undefined, allowOther);
      if (!isSafeDriveAuthUrl(auth_url)) {
        pushToast({
          message: t("settings.backupDrive.connectFailed"),
          tone: "error",
        });
        setConnectBusy(false);
        return;
      }
      window.location.href = auth_url;
    } catch (cause) {
      if (isApiError(cause) && cause.code === "plain_mode_unsupported") {
        setPlainBlocked(true);
        setStatus(null);
        setLoadState("ready");
      }
      pushToast({
        message: t(driveErrorKeyFor(cause)),
        tone: "error",
        duration: 7000,
      });
      setConnectBusy(false);
    }
  }

  async function handleBackupNow() {
    if (!status || runBusy) return;
    if (locked) {
      pushToast({
        message: t("settings.backupDrive.error.locked"),
        tone: "error",
      });
      return;
    }
    const previous = status;
    setRunBusy(true);
    const controller = new AbortController();
    runAbortRef.current = controller;
    const gate = gateRef.current;
    const action = gate.startAction();
    try {
      const started = await api.driveBackupRun();
      if (controller.signal.aborted) return;
      if (gate.finishAction(action)) setStatus(started);
      if (backupFinished(previous, started)) {
        pushToast({
          message: t("settings.backupDrive.backupComplete"),
          tone: "success",
        });
        if (listOpen) void loadBackups();
        return;
      }
      if (started?.last_error_code) {
        pushToast({
          message: t(driveErrorKey(started.last_error_code)),
          tone: "error",
          duration: 7000,
        });
        return;
      }
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline && !controller.signal.aborted) {
        await sleep(3000, controller.signal);
        if (controller.signal.aborted) return;
        const ticket = gate.startPoll();
        if (!ticket) continue;
        try {
          const next = await api.driveBackupStatus(controller.signal);
          const current = gate.finishPoll(ticket);
          if (controller.signal.aborted) return;
          if (!current) continue;
          setStatus(next);
          if (backupFinished(previous, next)) {
            pushToast({
              message: t("settings.backupDrive.backupComplete"),
              tone: "success",
            });
            if (listOpen) void loadBackups();
            return;
          }
          if (
            next.last_error_code &&
            next.last_attempt_at !== previous.last_attempt_at
          ) {
            pushToast({
              message: t(driveErrorKey(next.last_error_code)),
              tone: "error",
              duration: 7000,
            });
            return;
          }
        } catch {
          gate.finishPoll(ticket);
          if (controller.signal.aborted) return;
          // A transient poll failure: keep waiting until the deadline.
        }
      }
      if (!controller.signal.aborted) {
        pushToast({
          message: t("settings.backupDrive.backupTimeout"),
          tone: "info",
          duration: 8000,
        });
        void loadStatus(undefined, { silent: true });
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      pushToast({
        message: t(driveErrorKeyFor(cause)),
        tone: "error",
        duration: 7000,
      });
      if (!controller.signal.aborted) {
        void loadStatus(undefined, { silent: true });
      }
    } finally {
      if (runAbortRef.current === controller) runAbortRef.current = null;
      if (!controller.signal.aborted) setRunBusy(false);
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
      if (gate.finishAction(action)) setStatus(next);
      if (patch.media_enabled || patch.keep_old_only_on_drive) setSettling(true);
      if (kind === "retention") {
        setRetentionDirty(false);
        pushToast({
          message: t("settings.backupDrive.saved"),
          tone: "success",
        });
      }
    } catch (cause) {
      if (gate.finishAction(action)) setStatus(previous);
      if (isApiError(cause) && cause.code === "plain_mode_unsupported") {
        setPlainBlocked(true);
        setStatus(null);
        setLoadState("ready");
      }
      pushToast({
        message:
          offloadErrorText(cause, appLocale, t) ?? t(driveErrorKeyFor(cause)),
        tone: "error",
        duration: 7000,
      });
    } finally {
      setSettingsBusy(null);
    }
  }

  async function handleMediaAction(kind: DriveMediaAction) {
    if (mediaBusy) return;
    const gate = gateRef.current;
    const action = gate.startAction();
    setMediaBusy(true);
    try {
      const next = await api.driveMediaAction(kind);
      if (gate.finishAction(action)) setStatus(next);
      if (kind !== "pause") setSettling(true);
    } catch (cause) {
      gate.finishAction(action);
      pushToast({
        message: t(driveErrorKeyFor(cause)),
        tone: "error",
        duration: 7000,
      });
    } finally {
      setMediaBusy(false);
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
      if (gate.finishAction(action)) setStatus(next);
      setSettling(true);
    } catch (cause) {
      gate.finishAction(action);
      // Another device was faster; the fresh status says so by itself.
      if (!isApiError(cause) || cause.code !== "nothing_to_fetch") {
        pushToast({
          message:
            offloadErrorText(cause, appLocale, t) ??
            t(driveErrorKeyFor(cause)),
          tone: "error",
          duration: 9000,
        });
      }
      void loadStatus(undefined, { silent: true });
    } finally {
      setOffloadBusy(false);
      setOffloadPending(null);
    }
  }

  async function handleDisconnect(removeFiles: boolean, discard = false) {
    if (disconnectBusy) return;
    const gate = gateRef.current;
    const action = gate.startAction();
    setDisconnectBusy(true);
    try {
      const next = await api.driveBackupDisconnect(removeFiles, discard);
      if (gate.finishAction(action)) {
        setStatus(next);
        setPlainBlocked(false);
        setLoadState("ready");
        clearList();
        setOffloadPending(null);
        notifyServerBackupRefresh();
      }
      pushToast({
        message: t(
          next.disconnecting
            ? "settings.backupDrive.disconnecting"
            : "settings.backupDrive.disconnected",
        ),
        tone: next.disconnecting ? "info" : "success",
      });
    } catch (cause) {
      gate.finishAction(action);
      const pending = onlyOnDrive(cause, status?.offload);
      if (pending) {
        setOffloadPending({ ...pending, removeFiles });
        return;
      }
      if (isApiError(cause) && cause.code === "plain_mode_unsupported") {
        setPlainBlocked(true);
        setStatus(null);
        setLoadState("ready");
      }
      pushToast({
        message: t(driveErrorKeyFor(cause)),
        tone: "error",
        duration: 7000,
      });
    } finally {
      setDisconnectBusy(false);
      setDisconnectOpen(false);
    }
  }

  async function handleRetentionSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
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
    await patchSettings({ retention_keep: parsed }, "retention");
  }

  function toggleBackups() {
    if (listOpen) {
      setListOpen(false);
      return;
    }
    setListOpen(true);
    if (listState === "idle" || listState === "error") void loadBackups();
  }

  const autoTitleId = useId();
  const autoHintId = useId();
  const mediaTitleId = useId();
  const mediaHintId = useId();
  const retentionId = useId();
  const retentionHintId = useId();
  const retentionErrorId = useId();
  const listId = useId();

  const isPlain = storageMode === "plain" || plainBlocked;
  const now = new Date();
  const lastBackupText = status?.last_backup_at
    ? (formatDriveBackupTime(status.last_backup_at, now, locale) ??
      formatFullTimestamp(status.last_backup_at, locale))
    : t("settings.backupDrive.never");
  const lastAttemptText = status?.last_attempt_at
    ? (formatDriveBackupTime(status.last_attempt_at, now, locale) ??
      formatFullTimestamp(status.last_attempt_at, locale))
    : null;
  const lastSizeText = formatDriveBackupSize(status?.last_backup_size, appLocale);
  const needsReconnect = status ? driveNeedsReconnect(status) : false;
  const retentionCount = status?.retention_keep ?? DRIVE_RETENTION_DEFAULT;

  return (
    <div className="mt-2 space-y-3">
      <p className="text-sm leading-6 text-moss">
        {t("settings.backupDrive.lede")}
      </p>

      {otherAccount && status?.configured ? (
        <div
          role="alert"
          className="space-y-2 rounded-card border border-rule bg-paper-sunk px-4 py-3"
        >
          <p className="flex items-start gap-2 text-sm leading-6 text-ink">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
            <span>{t("settings.backupDrive.offload.otherAccount")}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              size="sm"
              onClick={() => void handleConnect()}
              disabled={connectBusy}
            >
              {t("settings.backupDrive.connect")}
            </Button>
            <Button
              variant="quiet"
              size="sm"
              onClick={() => void handleConnect(true)}
              disabled={connectBusy}
            >
              {t("settings.backupDrive.offload.otherAccountAction")}
            </Button>
          </div>
        </div>
      ) : null}

      {isPlain ? (
        <div className="rounded-card border border-rule bg-paper-sunk px-4 py-3 text-ink">
          <div className="flex items-start gap-2">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">
                {t("settings.backupDrive.plainTitle")}
              </p>
              <p className="mt-1 text-xs leading-5 text-moss">
                {t("settings.backupDrive.plainBody")}
              </p>
            </div>
          </div>
        </div>
      ) : loadState === "loading" ? (
        <div
          className="space-y-3 rounded-card border border-rule bg-paper-sunk p-4"
          aria-busy="true"
          aria-live="polite"
        >
          <span className="sr-only">{t("settings.backupDrive.loading")}</span>
          <div className="skeleton h-4 w-1/3" />
          <div className="skeleton h-3 w-2/3" />
          <div className="skeleton h-3 w-1/2" />
          <div className="skeleton h-10 w-36 rounded-full" />
        </div>
      ) : loadState === "error" ? (
        <div className="space-y-3">
          <p
            role="alert"
            className="flex items-start gap-2 border-l-2 border-danger pl-3 text-sm leading-6 text-danger"
          >
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
            <span>{t(loadErrorKey ?? "settings.backupDrive.loadError")}</span>
          </p>
          <Button variant="secondary" onClick={() => void loadStatus()}>
            <RetryIcon className="h-4 w-4" />
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : status && !status.configured ? (
        <div className="rounded-card border border-rule bg-paper-sunk px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">
                {t("settings.backupDrive.notConfiguredTitle")}
              </p>
              <p className="mt-1 text-xs leading-5 text-moss">
                {t("settings.backupDrive.notConfiguredBody")}
              </p>
            </div>
          </div>
        </div>
      ) : status?.disconnecting ? (
        <div
          role="status"
          className="flex items-start gap-3 rounded-card border border-rule bg-paper-sunk p-4"
        >
          <SyncIcon className="mt-0.5 h-5 w-5 shrink-0 text-signal motion-safe:animate-spin" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">
              {t("settings.backupDrive.disconnecting")}
            </p>
            <p className="mt-0.5 text-xs leading-5 text-moss">
              {t("settings.backupDrive.disconnectingHint")}
            </p>
          </div>
        </div>
      ) : status && !status.connected ? (
        <div className="rounded-card border border-rule bg-paper-sunk p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-ink">
                {t("settings.backupDrive.notConnected")}
              </p>
              <p className="mt-0.5 max-w-[52ch] text-xs leading-5 text-moss">
                {t("settings.backupDrive.settingsHintConnect")}
              </p>
            </div>
            <Button
              variant="primary"
              onClick={() => void handleConnect()}
              disabled={connectBusy}
            >
              {connectBusy
                ? t("settings.backupDrive.connecting")
                : needsReconnect
                  ? t("settings.backupDrive.reconnect")
                  : t("settings.backupDrive.connect")}
            </Button>
          </div>
          {status.last_error_code || needsReconnect ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 border-l-2 border-danger pl-3 text-xs leading-5 text-danger"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>
                {t(
                  needsReconnect
                    ? "settings.backupDrive.media.accessRevoked"
                    : driveErrorKey(status.last_error_code),
                )}
              </p>
            </div>
          ) : null}
          {status.offload ? (
            <DriveUnlinkedFiles offload={status.offload} />
          ) : null}
        </div>
      ) : status ? (
        <div className="space-y-3">
          <div className="rounded-card border border-rule bg-paper-sunk p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden="true"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-wash text-signal"
                >
                  <CheckIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-ink">
                    {t("settings.backupDrive.connected")}
                  </p>
                  <p className="mt-0.5 break-all text-xs leading-5 text-moss">
                    {status.google_email ?? "—"}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="primary"
                  onClick={() => void handleBackupNow()}
                  disabled={runBusy || locked || settingsBusy !== null}
                >
                  <SyncIcon
                    className={`h-4 w-4 ${
                      runBusy ? "motion-safe:animate-spin" : ""
                    }`}
                  />
                  {runBusy
                    ? t("settings.backupDrive.backingUp")
                    : t("settings.backupDrive.backUpNow")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setDisconnectOpen(true)}
                  disabled={runBusy || settingsBusy !== null}
                >
                  {t("settings.backupDrive.disconnect")}
                </Button>
              </div>
            </div>

            {locked ? (
              <p className="mt-3 text-xs leading-5 text-moss">
                {t("settings.backupDrive.lockedNote")}
              </p>
            ) : null}

            {status.last_error_code &&
            !(
              isReconnectCode(status.last_error_code) &&
              status.media_enabled &&
              status.media?.reason === "access_revoked"
            ) ? (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 border-l-2 border-danger pl-3 text-xs leading-5 text-danger"
              >
                <span className="inline-flex items-start gap-2">
                  <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <span className="font-medium">
                      {t("settings.backupDrive.lastError")}:
                    </span>{" "}
                    {t(driveErrorKey(status.last_error_code))}
                  </span>
                </span>
                {isReconnectCode(status.last_error_code) ? (
                  <button
                    type="button"
                    onClick={() => void handleConnect()}
                    disabled={connectBusy}
                    className="inline-flex min-h-8 shrink-0 items-center rounded-control px-2 text-xs font-medium text-signal underline underline-offset-2 disabled:opacity-50"
                  >
                    {connectBusy
                      ? t("settings.backupDrive.connecting")
                      : t("settings.backupDrive.reconnect")}
                  </button>
                ) : null}
              </div>
            ) : null}

            <dl className="mt-4 grid gap-x-5 gap-y-3 border-t border-rule pt-3 text-sm leading-6 sm:grid-cols-2">
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.account")}
                </dt>
                <dd className="break-all text-ink">
                  {status.google_email ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.lastBackup")}
                </dt>
                <dd
                  className="text-ink"
                  title={
                    status.last_backup_at
                      ? formatFullTimestamp(status.last_backup_at, locale)
                      : undefined
                  }
                >
                  {lastBackupText}
                </dd>
              </div>
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.lastAttempt")}
                </dt>
                <dd
                  className="text-ink"
                  title={
                    status.last_attempt_at
                      ? formatFullTimestamp(status.last_attempt_at, locale)
                      : undefined
                  }
                >
                  {lastAttemptText ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.backupCount")}
                </dt>
                <dd className="text-ink">{status.backup_count}</dd>
              </div>
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.lastSize")}
                </dt>
                <dd className="text-ink">{lastSizeText ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs leading-5 text-moss">
                  {t("settings.backupDrive.dirty")}
                </dt>
                <dd className="inline-flex items-center gap-1.5 text-ink">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      status.dirty ? "bg-moss" : "bg-signal"
                    }`}
                  />
                  {status.dirty
                    ? t("settings.backupDrive.dirtyPending")
                    : t("settings.backupDrive.dirtyClean")}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 rounded-card border border-rule bg-paper-raised p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p id={autoTitleId} className="text-sm font-medium text-ink">
                  {t("settings.backupDrive.autoTitle")}
                </p>
                <p
                  id={autoHintId}
                  className="mt-0.5 text-xs leading-5 text-moss"
                >
                  {t("settings.backupDrive.autoHint")}
                </p>
              </div>
              <Switch
                checked={status.auto_enabled}
                onCheckedChange={(next) =>
                  void patchSettings({ auto_enabled: next }, "auto_enabled")
                }
                disabled={settingsBusy !== null}
                labelledBy={autoTitleId}
                describedBy={autoHintId}
              />
            </div>

            {status.media_enabled !== undefined ? (
              <div className="border-t border-rule pt-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p
                      id={mediaTitleId}
                      className="text-sm font-medium text-ink"
                    >
                      {t("settings.backupDrive.mediaTitle")}
                    </p>
                    <p
                      id={mediaHintId}
                      className="mt-0.5 text-xs leading-5 text-moss"
                    >
                      {t("settings.backupDrive.mediaHint")}
                    </p>
                  </div>
                  <Switch
                    checked={status.media_enabled}
                    onCheckedChange={(next) =>
                      void patchSettings(
                        { media_enabled: next },
                        "media_enabled",
                      )
                    }
                    disabled={settingsBusy !== null}
                    labelledBy={mediaTitleId}
                    describedBy={mediaHintId}
                  />
                </div>
                {status.media_enabled && status.media ? (
                  <DriveMediaPanel
                    media={status.media}
                    disabled={mediaBusy || settingsBusy !== null}
                    connectBusy={connectBusy}
                    onAction={(action) => void handleMediaAction(action)}
                    onReconnect={() => void handleConnect()}
                  />
                ) : null}
              </div>
            ) : null}

            {status.offload ? (
              <DriveOffloadSection
                offload={status.offload}
                disabled={settingsBusy !== null || offloadBusy}
                connectBusy={connectBusy}
                onToggle={(on) =>
                  void patchSettings({ keep_old_only_on_drive: on }, "offload")
                }
                onFetchBack={() => void runOffload(() => api.driveFetchBack())}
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
                  setOffloadPending({
                    files: status.offload?.lost_files ?? 0,
                    bytes: status.offload?.lost_bytes ?? 0,
                    lost: true,
                    removeFiles:
                      status.offload?.fetch_back?.remove_files === true,
                  })
                }
              />
            ) : null}

            <form
              onSubmit={(event) => void handleRetentionSubmit(event)}
              className="border-t border-rule pt-4"
            >
              <label
                htmlFor={retentionId}
                className="text-sm font-medium text-ink"
              >
                {t("settings.backupDrive.retentionTitle")}
              </label>
              <p
                id={retentionHintId}
                className="mt-0.5 text-xs leading-5 text-moss"
              >
                {t("settings.backupDrive.retentionHint")}
              </p>
              <div className="mt-2 flex flex-wrap items-start gap-2">
                <input
                  id={retentionId}
                  type="number"
                  inputMode="numeric"
                  min={DRIVE_RETENTION_MIN}
                  max={DRIVE_RETENTION_MAX}
                  step={1}
                  value={retentionDraft}
                  onChange={(event) => {
                    setRetentionDraft(event.target.value);
                    setRetentionDirty(true);
                    setRetentionError(null);
                  }}
                  aria-invalid={retentionError ? true : undefined}
                  aria-describedby={
                    retentionError
                      ? `${retentionHintId} ${retentionErrorId}`
                      : retentionHintId
                  }
                  disabled={settingsBusy !== null}
                  className="block w-24 rounded-control border border-edge bg-paper-raised px-3 py-2 text-right text-sm text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-1 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-50"
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="sm"
                  disabled={settingsBusy !== null || !retentionDirty}
                >
                  {settingsBusy === "retention"
                    ? t("settings.backupDrive.saving")
                    : t("settings.backupDrive.save")}
                </Button>
              </div>
              {retentionError ? (
                <p
                  id={retentionErrorId}
                  role="alert"
                  className="mt-1.5 text-xs leading-5 text-danger"
                >
                  {t(retentionError)}
                </p>
              ) : null}
            </form>
          </div>

          <div className="overflow-hidden rounded-card border border-rule bg-paper-raised">
            <button
              type="button"
              onClick={toggleBackups}
              aria-expanded={listOpen}
              aria-controls={listId}
              className="flex min-h-12 w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm font-medium text-ink hover:bg-paper-sunk"
            >
              <span>{t("settings.backupDrive.backups")}</span>
              <ChevronDownIcon
                className={`h-5 w-5 shrink-0 transition-transform ${
                  listOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {listOpen ? (
              <div
                id={listId}
                className="border-t border-rule p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs leading-5 text-moss">
                    {t("settings.backupDrive.backups")}
                  </p>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void loadBackups()}
                    disabled={listState === "loading"}
                  >
                    <RetryIcon className="h-4 w-4" />
                    {t("settings.backupDrive.refresh")}
                  </Button>
                </div>
                {listState === "idle" || listState === "loading" ? (
                  <div className="mt-3 space-y-2" aria-busy="true">
                    <span className="sr-only">
                      {t("settings.backupDrive.loadingBackups")}
                    </span>
                    <div className="skeleton h-4 w-2/3" />
                    <div className="skeleton h-3 w-1/2" />
                  </div>
                ) : listState === "error" ? (
                  <div role="alert" className="mt-3 space-y-2">
                    <p className="text-xs leading-5 text-danger">
                      {t(
                        listErrorKey ??
                          "settings.backupDrive.loadBackupsError",
                      )}
                    </p>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void loadBackups()}
                    >
                      {t("common.tryAgain")}
                    </Button>
                  </div>
                ) : backups.length === 0 ? (
                  <p className="mt-3 text-xs leading-5 text-moss">
                    {t("settings.backupDrive.noBackups")}
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-rule">
                    {backups.map((entry) => {
                      const when =
                        formatDriveBackupTime(entry.created_at, now, locale) ??
                        formatFullTimestamp(entry.created_at, locale);
                      const size = formatDriveBackupSize(entry.size, appLocale);
                      const meta = [size, when].filter(Boolean).join(" · ");
                      return (
                        <li key={entry.id} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="break-all text-sm text-ink">
                            {entry.name}
                          </p>
                          {meta ? (
                            <p
                              className="mt-0.5 text-xs leading-5 text-moss"
                              title={formatFullTimestamp(entry.created_at, locale)}
                            >
                              {meta}
                            </p>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {!isPlain && status?.configured && !status.disconnecting ? (
        <DriveRestoreSection
          connected={status.connected}
          locked={locked}
          connectBusy={connectBusy}
          offer={restoreOffer}
          onOfferDone={finishRestoreOffer}
          onReconnect={() => void handleConnect()}
        />
      ) : null}

      <div className="rounded-control border border-rule bg-paper-sunk px-4 py-3 text-xs leading-5 text-moss">
        <p className="mb-1 font-medium text-ink">
          {t("settings.backupDrive.privacyTitle")}
        </p>
        <DrivePrivacy />
        <p className="mt-2">
          {t("settings.backupDrive.retentionNote", { count: retentionCount })}
        </p>
      </div>

      <DriveOffloadDisconnectDialog
        pending={offloadPending}
        busy={offloadBusy || disconnectBusy}
        onClose={() => setOffloadPending(null)}
        onFetchBack={() =>
          void runOffload(() =>
            api.driveFetchBack({
              disconnect: true,
              removeFiles: offloadPending?.removeFiles === true,
            }),
          )
        }
        onDiscard={() =>
          void handleDisconnect(offloadPending?.removeFiles === true, true)
        }
      />
      <DriveDisconnectDialog
        open={disconnectOpen}
        busy={disconnectBusy}
        onClose={() => setDisconnectOpen(false)}
        onConfirm={(removeFiles) => void handleDisconnect(removeFiles)}
      />
    </div>
  );
}
