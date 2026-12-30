import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";

import { registerAccountReset } from "@/lib/account-reset";
import { api, startNewSessionGeneration } from "@/lib/api";
import { useAuth, type RestoreStart } from "@/lib/auth";
import { DriveRequestGate } from "@/lib/drive-media";
import {
  isRestoreUnsupported,
  restorePollInterval,
  type RestoreStatus,
} from "@/lib/drive-restore";
import { clearDrafts } from "@/lib/local-prefs";
import { forgetOutbox } from "@/lib/outbox-runtime";
import { restartQueryCache } from "@/lib/query";
import { writeSyncCursor } from "@/lib/settings";

// Everything on this phone that points at messages a restore has replaced.
registerAccountReset(async (userId) => {
  // First: answers still on their way describe the old messages.
  startNewSessionGeneration();
  await writeSyncCursor(null).catch(() => undefined);
  restartQueryCache();
  await Promise.all([
    clearDrafts().catch(() => undefined),
    forgetOutbox(userId).catch(() => undefined),
  ]);
});

let wantedBy: string | null = null;

/** The way to a restore may lead through Google's page and back. */
export function markRestoreWanted(userId: string): void {
  wantedBy = userId;
}

export function takeRestoreWanted(userId: string | undefined): boolean {
  const wanted = wantedBy !== null && wantedBy === userId;
  wantedBy = null;
  return wanted;
}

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
 * The one place that asks about a restore. It lives above the screens, because
 * the new messages have to be taken over whichever one is open.
 */
export function DriveRestoreProvider({ children }: { children: ReactNode }) {
  const {
    user,
    status: authStatus,
    storageMode,
    restorePending,
    startRestore,
    settleWithRestore,
  } = useAuth();
  const userId =
    storageMode === "encrypted" &&
    (authStatus === "unlocked" || authStatus === "locked")
      ? (user?.id ?? null)
      : null;

  const [supported, setSupported] = useState<boolean | null>(null);
  const [restore, setRestore] = useState<RestoreStatus | null>(null);
  const [visible, setVisible] = useState(
    () => AppState.currentState !== "background",
  );
  const [watchers, setWatchers] = useState(0);
  const gateRef = useRef(new DriveRequestGate());
  const settleRef = useRef(settleWithRestore);
  settleRef.current = settleWithRestore;

  const show = useCallback((next: RestoreStatus | null) => {
    setSupported(true);
    setRestore(next);
    void settleRef.current(next).catch(() => undefined);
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
    return () => setWatchers((value) => value - 1);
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
    const subscription = AppState.addEventListener("change", (next) => {
      setVisible(next !== "background");
      if (next === "active" && userId && (watched || restorePending)) {
        void refresh();
      }
    });
    return () => subscription.remove();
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
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        void refresh().finally(() => {
          if (!stopped) schedule();
        });
      }, interval);
    };
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [interval, refresh]);

  const value = useMemo<DriveRestoreContextValue>(
    () => ({ supported, restore, refresh, act, start, watch }),
    [act, refresh, restore, start, supported, watch],
  );

  return (
    <DriveRestoreContext.Provider value={value}>
      {children}
    </DriveRestoreContext.Provider>
  );
}
