"use client";

import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useAuth, type RestoreStart } from "@/components/providers";
import { useToast } from "@/components/ui/toast";
import { api } from "@/lib/api";
import { DriveRequestGate } from "@/lib/drive-media";
import {
  isRestoreUnsupported,
  restorePollInterval,
  type RestoreStatus,
} from "@/lib/drive-restore";
import { useI18n } from "@/lib/i18n/provider";

interface DriveRestoreContextValue {
  /** Null until the server answered; false hides the whole feature. */
  supported: boolean | null;
  restore: RestoreStatus | null;
  refresh: () => Promise<void>;
  /** Stop, or continue after a stop and with files that failed. */
  act: (action: "cancel" | "retry") => Promise<void>;
  start: (input: Omit<RestoreStart, "previousId">) => Promise<void>;
  /** Keep the file progress fresh while it is on screen. */
  watch: () => () => void;
}

const DriveRestoreContext = createContext<DriveRestoreContextValue | null>(null);

export function useDriveRestore(): DriveRestoreContextValue {
  const value = useContext(DriveRestoreContext);
  if (!value) {
    throw new Error("useDriveRestore must be used inside DriveRestoreProvider");
  }
  return value;
}

/**
 * The one place that asks about a restore. It sits above everything that shows
 * account data, because the moment the messages are replaced all of that has
 * to start afresh, whichever page is open.
 */
export function DriveRestoreProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const {
    user,
    status: authStatus,
    storageMode,
    restorePending,
    startRestore,
    settleWithRestore,
    dataEpoch,
  } = useAuth();
  const { pushToast } = useToast();
  const { t } = useI18n();
  const userId =
    storageMode === "encrypted" &&
    (authStatus === "unlocked" || authStatus === "locked")
      ? (user?.id ?? null)
      : null;

  const [supported, setSupported] = useState<boolean | null>(null);
  const [restore, setRestore] = useState<RestoreStatus | null>(null);
  const [visible, setVisible] = useState(true);
  const [watchers, setWatchers] = useState(0);
  const gateRef = useRef(new DriveRequestGate());
  const latest = useRef({ settleWithRestore, pushToast, t });
  latest.current = { settleWithRestore, pushToast, t };

  const show = useCallback((next: RestoreStatus | null) => {
    setSupported(true);
    setRestore(next);
    const { settleWithRestore: settle, pushToast: toast, t: tr } = latest.current;
    if (settle(next)) {
      toast({
        message: tr("settings.backupDrive.restore.ready"),
        tone: "success",
      });
    }
  }, []);

  const refresh = useCallback(async () => {
    const gate = gateRef.current;
    const ticket = gate.startPoll();
    if (!ticket) return;
    try {
      const next = await api.driveRestoreStatus();
      if (gate.finishPoll(ticket)) show(next);
    } catch (cause) {
      if (gate.finishPoll(ticket) && isRestoreUnsupported(cause)) {
        setSupported(false);
      }
      // Anything else is transient; the next poll or visit asks again.
    }
  }, [show]);

  const act = useCallback(
    async (action: "cancel" | "retry") => {
      const gate = gateRef.current;
      const ticket = gate.startAction();
      let next: RestoreStatus | null = null;
      try {
        next = await api.driveRestoreAction(action);
      } catch (cause) {
        gate.finishAction(ticket);
        throw cause;
      }
      if (gate.finishAction(ticket)) show(next);
    },
    [show],
  );

  const lastIdRef = useRef<string | null>(null);
  lastIdRef.current = restore?.id ?? null;
  const start = useCallback(
    async (input: Omit<RestoreStart, "previousId">) => {
      const gate = gateRef.current;
      // Also drops a status asked for before: it knows nothing of this restore.
      const ticket = gate.startAction();
      let next: RestoreStatus | null = null;
      try {
        next = await startRestore({ ...input, previousId: lastIdRef.current });
      } catch (cause) {
        gate.finishAction(ticket);
        throw cause;
      }
      if (gate.finishAction(ticket)) show(next);
    },
    [show, startRestore],
  );

  const watch = useCallback(() => {
    setWatchers((value) => value + 1);
    return () => setWatchers((value) => Math.max(0, value - 1));
  }, []);

  useEffect(() => {
    setSupported(null);
    setRestore(null);
    if (!userId) return;
    const gate = gateRef.current;
    gate.open();
    void refresh();
    return () => gate.close();
  }, [refresh, userId]);

  const watched = watchers > 0;
  useEffect(() => {
    if (userId && watched) void refresh();
  }, [refresh, userId, watched]);

  useEffect(() => {
    const onChange = () => {
      const next = document.visibilityState === "visible";
      setVisible(next);
      if (next && userId && (watched || restorePending)) void refresh();
    };
    setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    return () => document.removeEventListener("visibilitychange", onChange);
  }, [refresh, restorePending, userId, watched]);

  const interval =
    userId && supported !== false
      ? restorePollInterval(restore, {
          visible,
          watched,
          pending: restorePending,
        })
      : null;
  useEffect(() => {
    if (interval === null) return;
    let stopped = false;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(() => {
        void refresh().finally(() => {
          if (!stopped) schedule();
        });
      }, interval);
    };
    schedule();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [interval, refresh]);

  const value = useMemo<DriveRestoreContextValue>(
    () => ({ supported, restore, refresh, act, start, watch }),
    [act, refresh, restore, start, supported, watch],
  );

  return (
    <DriveRestoreContext.Provider value={value}>
      <Fragment key={dataEpoch}>{children}</Fragment>
    </DriveRestoreContext.Provider>
  );
}
