"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useAuth } from "@/components/providers";
import { useToast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import {
  driveErrorKeyFor,
  isSafeDriveAuthUrl,
} from "@/lib/drive-backup";
import {
  SERVER_BACKUP_REFRESH_EVENT,
  attemptServerBackupAction,
  emptyServerBackupStatus,
  isServerBackupUnsupportedError,
  markServerBackupConnectIntent,
  serverBackupErrorKeyFor,
  serverBackupMoveBlockReason,
  serverBackupMoveMode,
  serverBackupPollInterval,
  serverBackupSignature,
  shouldAutoMoveServerBackup,
  takeServerBackupConnectIntent,
  type ServerBackupStatus,
} from "@/lib/server-backup";
import { useI18n, type TranslationKey } from "@/lib/i18n";

type LoadState = "loading" | "ready" | "error";

interface ServerBackupContextValue {
  status: ServerBackupStatus | null;
  loadState: LoadState;
  loadErrorKey: TranslationKey | null;
  actionErrorKey: TranslationKey | null;
  connectBusy: boolean;
  moveBusy: boolean;
  deleteBusy: boolean;
  busy: boolean;
  refresh: () => Promise<void>;
  connectDrive: () => Promise<void>;
  moveBackup: () => Promise<boolean>;
  deleteBackup: () => Promise<boolean>;
  clearActionError: () => void;
}

const ServerBackupContext = createContext<ServerBackupContextValue | null>(
  null,
);

export function useServerBackup(): ServerBackupContextValue {
  const value = useContext(ServerBackupContext);
  if (!value) {
    throw new Error(
      "useServerBackup must be used inside ServerBackupProvider",
    );
  }
  return value;
}

/** Remounts per account so one user's backup status never reaches another. */
export function ServerBackupProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { user } = useAuth();
  return (
    <ServerBackupAccountProvider key={user?.id ?? "signed-out"}>
      {children}
    </ServerBackupAccountProvider>
  );
}

function ServerBackupAccountProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { status: authStatus, storageMode, user } = useAuth();
  const { pushToast } = useToast();
  const { t } = useI18n();

  const [status, setStatus] = useState<ServerBackupStatus | null>(null);
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadErrorKey, setLoadErrorKey] = useState<TranslationKey | null>(null);
  const [actionErrorKey, setActionErrorKey] =
    useState<TranslationKey | null>(null);
  const [connectBusy, setConnectBusy] = useState(false);
  const [moveBusy, setMoveBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [visible, setVisible] = useState(true);

  const statusRef = useRef(status);
  statusRef.current = status;
  const busyRef = useRef(false);
  const requestSeqRef = useRef(0);
  const autoSignatureRef = useRef<string | null>(null);
  const forceAutoMoveRef = useRef(false);

  const loadStatus = useCallback(
    async (options?: { silent?: boolean; signal?: AbortSignal }) => {
      if (authStatus !== "unlocked" || !user) return;
      const seq = ++requestSeqRef.current;
      if (!options?.silent) setLoadState("loading");
      try {
        const next = await api.getServerBackupStatus(options?.signal);
        if (seq !== requestSeqRef.current || options?.signal?.aborted) return;
        setStatus(next);
        setLoadState("ready");
        setLoadErrorKey(null);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") {
          return;
        }
        if (seq !== requestSeqRef.current) return;
        // An older server without the endpoint cannot have pending server
        // backups this client knows how to resolve; do not block the app.
        if (isServerBackupUnsupportedError(cause)) {
          setStatus((previous) => previous ?? emptyServerBackupStatus());
          setLoadState("ready");
          setLoadErrorKey(null);
          return;
        }
        // Keep a previously known pending status on screen so a transient
        // network error never unlocks the forced gate; the notice offers retry.
        setLoadErrorKey(serverBackupErrorKeyFor(cause));
        if (!options?.silent) setLoadState("error");
      }
    },
    [authStatus, user],
  );

  const refresh = useCallback(async () => {
    await loadStatus({ silent: true });
  }, [loadStatus]);

  /** A successful move/delete just made the archive disappear locally. */
  const markResolved = useCallback(() => {
    setStatus((previous) =>
      previous
        ? { ...previous, pending: false, files: [], total_bytes: 0 }
        : previous,
    );
    setLoadErrorKey(null);
    setActionErrorKey(null);
  }, []);

  const connectDrive = useCallback(async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setActionErrorKey(null);
    setConnectBusy(true);
    try {
      const { auth_url } = await api.driveBackupConnect();
      if (!isSafeDriveAuthUrl(auth_url)) {
        setActionErrorKey("settings.backupDrive.connectFailed");
        return;
      }
      markServerBackupConnectIntent();
      window.location.href = auth_url;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setActionErrorKey(driveErrorKeyFor(cause));
      if (
        isApiError(cause) &&
        (cause.code === "plain_mode_unsupported" ||
          cause.code === "drive_not_configured")
      ) {
        void loadStatus({ silent: true });
      }
    } finally {
      busyRef.current = false;
      setConnectBusy(false);
    }
  }, [loadStatus]);

  const moveBackup = useCallback(async (): Promise<boolean> => {
    if (busyRef.current) return false;
    const current = statusRef.current;
    const plainMode = storageMode === "plain";
    const mode = serverBackupMoveMode(current, { plainMode });
    if (mode === "connect") {
      await connectDrive();
      return false;
    }
    if (mode === "blocked") {
      setActionErrorKey(
        serverBackupMoveBlockReason(current, { plainMode }),
      );
      return false;
    }
    busyRef.current = true;
    setActionErrorKey(null);
    setMoveBusy(true);
    // Mark this file set as attempted so a stale status refresh cannot start
    // a tight auto-move loop after a successful move.
    if (current?.pending) {
      autoSignatureRef.current = serverBackupSignature(current);
    }
    try {
      const outcome = await attemptServerBackupAction(() =>
        api.moveServerBackups(),
      );
      if (outcome.ok) {
        pushToast({
          message: t("settings.serverBackup.moved"),
          tone: "success",
        });
        markResolved();
        await loadStatus({ silent: true });
        return true;
      }
      if (outcome.code === "no_pending_backup") {
        // Another tab or the server's unlock auto-move already resolved it.
        markResolved();
        void loadStatus({ silent: true });
        return true;
      }
      setActionErrorKey(outcome.key);
      if (outcome.code === "vault_locked") {
        setStatus((previous) =>
          previous
            ? { ...previous, vault_locked: true, can_move: false }
            : previous,
        );
      }
      if (
        outcome.code === "drive_not_connected" ||
        outcome.code === "drive_not_configured" ||
        outcome.code === "plain_mode_unsupported" ||
        outcome.code === "vault_locked"
      ) {
        void loadStatus({ silent: true });
      }
      return false;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") {
        return false;
      }
      setActionErrorKey(serverBackupErrorKeyFor(cause));
      return false;
    } finally {
      busyRef.current = false;
      setMoveBusy(false);
    }
  }, [connectDrive, loadStatus, markResolved, pushToast, storageMode, t]);

  const deleteBackup = useCallback(async (): Promise<boolean> => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setActionErrorKey(null);
    setDeleteBusy(true);
    try {
      const outcome = await attemptServerBackupAction(() =>
        api.deleteServerBackups(),
      );
      if (outcome.ok) {
        pushToast({
          message: t("settings.serverBackup.deleted"),
          tone: "success",
        });
        markResolved();
        await loadStatus({ silent: true });
        return true;
      }
      setActionErrorKey(outcome.key);
      if (outcome.code === "no_pending_backup") {
        void loadStatus({ silent: true });
      }
      return false;
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") {
        return false;
      }
      setActionErrorKey(serverBackupErrorKeyFor(cause));
      return false;
    } finally {
      busyRef.current = false;
      setDeleteBusy(false);
    }
  }, [loadStatus, markResolved, pushToast, t]);

  const clearActionError = useCallback(() => setActionErrorKey(null), []);

  // Locking or signing out clears the last status; unlocking starts a clean
  // fetch and the auto-move effect below runs once Drive is ready again.
  useEffect(() => {
    if (authStatus === "unlocked" && user) return;
    requestSeqRef.current += 1;
    autoSignatureRef.current = null;
    forceAutoMoveRef.current = false;
    setStatus(null);
    setLoadErrorKey(null);
    setActionErrorKey(null);
    setLoadState("loading");
  }, [authStatus, user]);

  // Initial fetch after auth restore/unlock, plus foreground refresh and
  // notifications from Drive settings.
  useEffect(() => {
    if (authStatus !== "unlocked" || !user) return;
    const controller = new AbortController();
    forceAutoMoveRef.current = takeServerBackupConnectIntent();
    void loadStatus({ signal: controller.signal });

    let wasVisible = document.visibilityState === "visible";
    setVisible(wasVisible);
    const onForeground = () => {
      const nowVisible = document.visibilityState === "visible";
      setVisible(nowVisible);
      if (nowVisible || !wasVisible) {
        if (nowVisible) void loadStatus({ silent: true });
      }
      wasVisible = nowVisible;
    };
    const onRefresh = () => {
      void loadStatus({ silent: true });
    };
    window.addEventListener("focus", onForeground);
    document.addEventListener("visibilitychange", onForeground);
    window.addEventListener(SERVER_BACKUP_REFRESH_EVENT, onRefresh);
    return () => {
      controller.abort();
      window.removeEventListener("focus", onForeground);
      document.removeEventListener("visibilitychange", onForeground);
      window.removeEventListener(SERVER_BACKUP_REFRESH_EVENT, onRefresh);
    };
  }, [authStatus, loadStatus, user]);

  // Keep polling while a pending backup is waiting for the user or the server.
  const pollInterval = serverBackupPollInterval(status, { visible });
  useEffect(() => {
    if (pollInterval === null) return;
    let stopped = false;
    let timer: number | undefined;
    const schedule = () => {
      timer = window.setTimeout(() => {
        void loadStatus({ silent: true }).finally(() => {
          if (!stopped) schedule();
        });
      }, pollInterval);
    };
    schedule();
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [loadStatus, pollInterval]);

  // Move automatically once Drive is connected and the vault is unlocked,
  // including right after the OAuth redirect back from Google.
  useEffect(() => {
    if (authStatus !== "unlocked" || !status) return;
    if (!status.pending) {
      autoSignatureRef.current = null;
      return;
    }
    if (
      !shouldAutoMoveServerBackup(status, {
        plainMode: storageMode === "plain",
      })
    ) {
      autoSignatureRef.current = null;
      return;
    }
    const signature = serverBackupSignature(status);
    if (!signature) return;
    const force = forceAutoMoveRef.current;
    if (autoSignatureRef.current === signature && !force) return;
    forceAutoMoveRef.current = false;
    autoSignatureRef.current = signature;
    void moveBackup();
  }, [authStatus, moveBackup, status, storageMode]);

  const value = useMemo<ServerBackupContextValue>(
    () => ({
      status,
      loadState,
      loadErrorKey,
      actionErrorKey,
      connectBusy,
      moveBusy,
      deleteBusy,
      busy: connectBusy || moveBusy || deleteBusy,
      refresh,
      connectDrive,
      moveBackup,
      deleteBackup,
      clearActionError,
    }),
    [
      actionErrorKey,
      clearActionError,
      connectBusy,
      connectDrive,
      deleteBackup,
      deleteBusy,
      loadErrorKey,
      loadState,
      moveBackup,
      moveBusy,
      refresh,
      status,
    ],
  );

  return (
    <ServerBackupContext.Provider value={value}>
      {children}
    </ServerBackupContext.Provider>
  );
}
