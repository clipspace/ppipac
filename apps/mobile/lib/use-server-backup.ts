import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { isApiError } from "@ppipac/client-core";

import { api } from "./api";
import { useAuth } from "./auth";
import { isAbortError } from "./drive-backup";
import type { TranslationKey } from "./i18n";
import {
  emptyServerBackupStatus,
  isServerBackupUnsupportedError,
  serverBackupErrorKeyFor,
  type ServerBackupStatus,
} from "./server-backup";
import { subscribeServerBackupRefresh } from "./server-backup-refresh";

export interface ServerBackupStatusHandle {
  status: ServerBackupStatus | null;
  loading: boolean;
  errorKey: TranslationKey | null;
  /** Refetch now; `silent` keeps the previous status visible while asking. */
  refresh: (options?: { silent?: boolean }) => void;
  /** A successful move/delete just made the archive disappear locally. */
  markResolved: () => void;
}

/**
 * Shared mobile loader for `/backup/server/status`. Refetches when the vault
 * unlocks, when the app returns to the foreground, and whenever another
 * screen reports that Drive or the archive changed.
 */
export function useServerBackupStatus(
  options: { enabled?: boolean } = {},
): ServerBackupStatusHandle {
  const auth = useAuth();
  const userId = auth.user?.id ?? null;
  const active =
    (options.enabled ?? true) &&
    auth.status === "unlocked" &&
    Boolean(userId);

  const [status, setStatus] = useState<ServerBackupStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorKey, setErrorKey] = useState<TranslationKey | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);
  const activeRef = useRef(active);
  activeRef.current = active;

  const load = useCallback(
    async (silent: boolean) => {
      if (!activeRef.current || !userId) return;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = ++requestIdRef.current;
      if (!silent) setLoading(true);
      try {
        const next = await api.getServerBackupStatus(controller.signal);
        if (
          controller.signal.aborted ||
          requestId !== requestIdRef.current ||
          !activeRef.current
        ) {
          return;
        }
        setStatus(next);
        setErrorKey(null);
      } catch (cause) {
        if (
          controller.signal.aborted ||
          requestId !== requestIdRef.current ||
          isAbortError(cause) ||
          (isApiError(cause) && cause.code === "aborted")
        ) {
          return;
        }
        // An older server without the endpoint cannot have pending server
        // backups this client knows how to resolve; hide the gate cleanly.
        if (isServerBackupUnsupportedError(cause)) {
          setStatus(emptyServerBackupStatus());
          setErrorKey(null);
          return;
        }
        // Keep a previously known pending status on screen so a transient
        // network error never unlocks the forced gate; the notice offers retry.
        setErrorKey(serverBackupErrorKeyFor(cause));
      } finally {
        if (requestId === requestIdRef.current) {
          setLoading(false);
        }
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [userId],
  );

  const refresh = useCallback(
    (refreshOptions: { silent?: boolean } = {}) => {
      void load(refreshOptions.silent === true);
    },
    [load],
  );

  const markResolved = useCallback(() => {
    setStatus((previous) =>
      previous
        ? { ...previous, pending: false, files: [], total_bytes: 0 }
        : previous,
    );
    setErrorKey(null);
  }, []);

  // Auth/unlock/account changes start a clean fetch (and never leak the last
  // account's pending archive into the next one).
  useEffect(() => {
    abortRef.current?.abort();
    requestIdRef.current += 1;
    setStatus(null);
    setErrorKey(null);
    setLoading(active);
    if (!active) return;
    void load(false);
    return () => {
      abortRef.current?.abort();
    };
  }, [active, userId, load]);

  // Returning from the system browser or any app switch asks again; an OAuth
  // connection or the server's automatic move may have resolved the archive.
  useEffect(() => {
    if (!active) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "active") void load(true);
    });
    return () => subscription.remove();
  }, [active, load]);

  useEffect(() => {
    if (!active) return;
    return subscribeServerBackupRefresh(() => {
      void load(true);
    });
  }, [active, load]);

  return { status, loading, errorKey, refresh, markResolved };
}
