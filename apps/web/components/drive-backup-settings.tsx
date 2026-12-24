"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type {
  DriveBackupFile,
  DriveBackupStatus,
  DriveSettingsPatch,
} from "@ppipac/contracts";

import { useAuth } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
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
  isSafeDriveAuthUrl,
  parseDriveCallbackQuery,
  parseRetentionKeep,
} from "@/lib/drive-backup";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";

type LoadState = "loading" | "ready" | "error";
type SettingsBusy = "auto_enabled" | "include_media" | "retention" | null;
type ListState = "idle" | "loading" | "ready" | "error";

const RECONNECT_CODES = new Set([
  "reconnect_required",
  "google_reconnect_required",
  "drive_auth_failed",
]);

function isReconnectCode(code: string | null | undefined): boolean {
  return Boolean(code && RECONNECT_CODES.has(code));
}

function backupFinished(
  previous: DriveBackupStatus | null,
  next: DriveBackupStatus,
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

export function DriveBackupSettings() {
  const { storageMode, locked } = useAuth();
  const { t, locale } = useI18n();
  const { pushToast } = useToast();

  const [status, setStatus] = useState<DriveBackupStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadErrorKey, setLoadErrorKey] = useState<TranslationKey | null>(null);
  const [plainBlocked, setPlainBlocked] = useState(false);

  const [connectBusy, setConnectBusy] = useState(false);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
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
      if (!options?.silent) setLoadState("loading");
      try {
        const next = await api.driveBackupStatus(signal);
        if (signal?.aborted) return;
        setStatus(next);
        setPlainBlocked(false);
        setLoadErrorKey(null);
        setLoadState("ready");
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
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
    if (storageMode !== "plain") {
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
      }
    }
    void loadStatus(controller.signal);
    runAbortRef.current?.abort();
    return () => {
      controller.abort();
      runAbortRef.current?.abort();
      listAbortRef.current?.abort();
    };
  }, [loadStatus, pushToast, storageMode]);

  // Keep the retention draft in sync with the server unless the user is editing.
  useEffect(() => {
    if (!status || retentionDirty) return;
    setRetentionDraft(String(status.retention_keep));
  }, [status, retentionDirty]);

  // Modest background refresh while connected and the tab is visible.
  useEffect(() => {
    if (loadState !== "ready" || !status?.connected) return;
    let stopped = false;
    let timer: number | null = null;
    const refresh = () => {
      if (stopped || document.visibilityState !== "visible") return;
      void loadStatus(undefined, { silent: true });
    };
    const schedule = () => {
      if (stopped) return;
      timer = window.setTimeout(() => {
        refresh();
        schedule();
      }, 30_000);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh();
        if (timer !== null) window.clearTimeout(timer);
        schedule();
      } else if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    schedule();
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadStatus, loadState, status?.connected]);

  async function handleConnect() {
    if (connectBusy) return;
    setConnectBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect();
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
    try {
      const started = await api.driveBackupRun();
      if (controller.signal.aborted) return;
      if (started) setStatus(started);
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
        try {
          const next = await api.driveBackupStatus(controller.signal);
          if (controller.signal.aborted) return;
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
        } catch (cause) {
          if (cause instanceof DOMException && cause.name === "AbortError") return;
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
    patch: DriveSettingsPatch,
    kind: Exclude<SettingsBusy, null>,
  ) {
    if (!status || !status.connected || settingsBusy) return;
    const previous = status;
    setStatus({ ...status, ...patch });
    setSettingsBusy(kind);
    try {
      const next = await api.driveBackupUpdateSettings(patch);
      setStatus(next);
      if (kind === "retention") {
        setRetentionDirty(false);
        pushToast({
          message: t("settings.backupDrive.saved"),
          tone: "success",
        });
      }
    } catch (cause) {
      setStatus(previous);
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
      setSettingsBusy(null);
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
  const lastSizeText = formatDriveBackupSize(status?.last_backup_size);
  const retentionCount = status?.retention_keep ?? DRIVE_RETENTION_DEFAULT;

  return (
    <div className="mt-2 space-y-3">
      <p className="text-body-medium text-on-surface-variant">
        {t("settings.backupDrive.lede")}
      </p>

      {isPlain ? (
        <div className="rounded-md bg-tertiary-container px-4 py-3 text-on-tertiary-container">
          <div className="flex items-start gap-2">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
            <div className="min-w-0">
              <p className="text-title-small">
                {t("settings.backupDrive.plainTitle")}
              </p>
              <p className="mt-1 text-body-small">
                {t("settings.backupDrive.plainBody")}
              </p>
            </div>
          </div>
        </div>
      ) : loadState === "loading" ? (
        <div
          className="space-y-3 rounded-md border border-outline-variant bg-surface-container-low p-4"
          aria-busy="true"
          aria-live="polite"
        >
          <span className="sr-only">{t("settings.backupDrive.loading")}</span>
          <div className="m3-skeleton h-4 w-1/3" />
          <div className="m3-skeleton h-3 w-2/3" />
          <div className="m3-skeleton h-3 w-1/2" />
          <div className="m3-skeleton h-10 w-36 rounded-full" />
        </div>
      ) : loadState === "error" ? (
        <div className="space-y-3">
          <div
            role="alert"
            className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container"
          >
            <div className="flex items-start gap-2">
              <AlertIcon className="mt-0.5 h-5 w-5 shrink-0" />
              <p>
                {t(
                  loadErrorKey ?? "settings.backupDrive.loadError",
                )}
              </p>
            </div>
          </div>
          <Button variant="secondary" onClick={() => void loadStatus()}>
            <RetryIcon className="h-4 w-4" />
            {t("common.tryAgain")}
          </Button>
        </div>
      ) : status && !status.configured ? (
        <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-3">
          <div className="flex items-start gap-2">
            <AlertIcon className="mt-0.5 h-5 w-5 shrink-0 text-tertiary" />
            <div className="min-w-0">
              <p className="text-title-small text-on-surface">
                {t("settings.backupDrive.notConfiguredTitle")}
              </p>
              <p className="mt-1 text-body-small text-on-surface-variant">
                {t("settings.backupDrive.notConfiguredBody")}
              </p>
            </div>
          </div>
        </div>
      ) : status && !status.connected ? (
        <div className="rounded-md border border-outline-variant bg-surface-container-low p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-title-small text-on-surface">
                {t("settings.backupDrive.notConnected")}
              </p>
              <p className="mt-0.5 max-w-[52ch] text-body-small text-on-surface-variant">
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
                : isReconnectCode(status.last_error_code)
                  ? t("settings.backupDrive.reconnect")
                  : t("settings.backupDrive.connect")}
            </Button>
          </div>
          {status.last_error_code ? (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-sm bg-error-container px-3 py-2 text-body-small text-on-error-container"
            >
              <AlertIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{t(driveErrorKey(status.last_error_code))}</p>
            </div>
          ) : null}
        </div>
      ) : status ? (
        <div className="space-y-3">
          <div className="rounded-md border border-outline-variant bg-surface-container-low p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-3">
                <span
                  aria-hidden="true"
                  className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-container text-on-primary-container"
                >
                  <CheckIcon className="h-5 w-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-title-small text-on-surface">
                    {t("settings.backupDrive.connected")}
                  </p>
                  <p className="mt-0.5 break-all text-body-small text-on-surface-variant">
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
              <p className="mt-3 text-body-small text-on-surface-variant">
                {t("settings.backupDrive.lockedNote")}
              </p>
            ) : null}

            {status.last_error_code ? (
              <div
                role="alert"
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-sm bg-error-container px-3 py-2 text-body-small text-on-error-container"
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
                    className="m3-state inline-flex min-h-8 shrink-0 items-center rounded-full px-3 text-label-large underline underline-offset-2 disabled:opacity-38"
                  >
                    {connectBusy
                      ? t("settings.backupDrive.connecting")
                      : t("settings.backupDrive.reconnect")}
                  </button>
                ) : null}
              </div>
            ) : null}

            <dl className="mt-4 grid gap-x-5 gap-y-3 border-t border-outline-variant pt-3 text-body-medium sm:grid-cols-2">
              <div>
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.account")}
                </dt>
                <dd className="break-all text-on-surface">
                  {status.google_email ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.lastBackup")}
                </dt>
                <dd
                  className="text-on-surface"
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
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.lastAttempt")}
                </dt>
                <dd
                  className="text-on-surface"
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
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.backupCount")}
                </dt>
                <dd className="text-on-surface">{status.backup_count}</dd>
              </div>
              <div>
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.lastSize")}
                </dt>
                <dd className="text-on-surface">{lastSizeText ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-body-small text-on-surface-variant">
                  {t("settings.backupDrive.dirty")}
                </dt>
                <dd className="inline-flex items-center gap-1.5 text-on-surface">
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      status.dirty ? "bg-tertiary" : "bg-primary"
                    }`}
                  />
                  {status.dirty
                    ? t("settings.backupDrive.dirtyPending")
                    : t("settings.backupDrive.dirtyClean")}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 rounded-md border border-outline-variant bg-surface p-4">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <p id={autoTitleId} className="text-title-small text-on-surface">
                  {t("settings.backupDrive.autoTitle")}
                </p>
                <p
                  id={autoHintId}
                  className="mt-0.5 text-body-small text-on-surface-variant"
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

            <div className="flex items-start justify-between gap-4 border-t border-outline-variant pt-4">
              <div className="min-w-0">
                <p id={mediaTitleId} className="text-title-small text-on-surface">
                  {t("settings.backupDrive.mediaTitle")}
                </p>
                <p
                  id={mediaHintId}
                  className="mt-0.5 text-body-small text-on-surface-variant"
                >
                  {t("settings.backupDrive.mediaHint")}
                </p>
              </div>
              <Switch
                checked={status.include_media}
                onCheckedChange={(next) =>
                  void patchSettings({ include_media: next }, "include_media")
                }
                disabled={settingsBusy !== null}
                labelledBy={mediaTitleId}
                describedBy={mediaHintId}
              />
            </div>

            <form
              onSubmit={(event) => void handleRetentionSubmit(event)}
              className="border-t border-outline-variant pt-4"
            >
              <label
                htmlFor={retentionId}
                className="text-title-small text-on-surface"
              >
                {t("settings.backupDrive.retentionTitle")}
              </label>
              <p
                id={retentionHintId}
                className="mt-0.5 text-body-small text-on-surface-variant"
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
                  className="h-10 w-24 rounded-xs border border-outline bg-surface px-3 text-body-large text-on-surface transition-colors focus-visible:border-primary focus-visible:shadow-[inset_0_0_0_2px_var(--md-sys-color-primary)] focus-visible:outline-none disabled:cursor-not-allowed disabled:border-on-surface/12 disabled:bg-on-surface/12 disabled:text-on-surface/38"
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
                  className="mt-1.5 text-body-small text-error"
                >
                  {t(retentionError)}
                </p>
              ) : null}
            </form>
          </div>

          <div className="rounded-md border border-outline-variant">
            <button
              type="button"
              onClick={toggleBackups}
              aria-expanded={listOpen}
              aria-controls={listId}
              className="m3-state flex min-h-12 w-full items-center justify-between gap-2 rounded-md px-4 py-2 text-left text-title-small text-on-surface"
            >
              <span>{t("settings.backupDrive.backups")}</span>
              <ChevronDownIcon
                className={`h-5 w-5 shrink-0 transition-transform duration-[var(--md-sys-motion-duration-short4)] ease-[var(--md-sys-motion-easing-emphasized)] ${
                  listOpen ? "rotate-180" : ""
                }`}
              />
            </button>
            {listOpen ? (
              <div
                id={listId}
                className="border-t border-outline-variant p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-body-small text-on-surface-variant">
                    {t("settings.backupDrive.backups")}
                  </p>
                  <Button
                    variant="outlined"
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
                    <div className="m3-skeleton h-4 w-2/3" />
                    <div className="m3-skeleton h-3 w-1/2" />
                  </div>
                ) : listState === "error" ? (
                  <div role="alert" className="mt-3 space-y-2">
                    <p className="text-body-small text-error">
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
                  <p className="mt-3 text-body-small text-on-surface-variant">
                    {t("settings.backupDrive.noBackups")}
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-outline-variant">
                    {backups.map((entry) => {
                      const when =
                        formatDriveBackupTime(entry.created_at, now, locale) ??
                        formatFullTimestamp(entry.created_at, locale);
                      const size = formatDriveBackupSize(entry.size);
                      const meta = [size, when].filter(Boolean).join(" · ");
                      return (
                        <li key={entry.id} className="py-2.5 first:pt-0 last:pb-0">
                          <p className="break-all text-body-medium text-on-surface">
                            {entry.name}
                          </p>
                          {meta ? (
                            <p
                              className="mt-0.5 text-body-small text-on-surface-variant"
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

      <div className="rounded-md bg-surface-container-low px-4 py-3 text-body-small text-on-surface-variant">
        <p>{t("settings.backupDrive.privacy")}</p>
        <p className="mt-2">
          {t("settings.backupDrive.retentionNote", { count: retentionCount })}
        </p>
      </div>

      <ConfirmDialog
        open={disconnectOpen}
        onClose={() => setDisconnectOpen(false)}
        title={t("settings.backupDrive.disconnectTitle")}
        description={t("settings.backupDrive.disconnectBody")}
        confirmLabel={t("settings.backupDrive.disconnect")}
        tone="danger"
        onConfirm={async () => {
          try {
            const next = await api.driveBackupDisconnect();
            setStatus(next);
            setPlainBlocked(false);
            setLoadState("ready");
            clearList();
            pushToast({
              message: t("settings.backupDrive.disconnected"),
              tone: "success",
            });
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
          }
        }}
      />
    </div>
  );
}
