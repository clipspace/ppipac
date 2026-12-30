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

import { api } from "@/lib/api";
import type { InstanceResponse } from "@/lib/instance";

export type InstanceLoadStatus = "loading" | "ready" | "error";

interface InstanceContextValue {
  instance: InstanceResponse | null;
  status: InstanceLoadStatus;
  error: unknown;
  /** Re-read `/instance` after a setup or an owner edit. */
  refresh: () => Promise<InstanceResponse | null>;
  /** Apply a known instance shape (for example the PATCH response). */
  replace: (next: InstanceResponse) => void;
}

const InstanceContext = createContext<InstanceContextValue | null>(null);

/**
 * One public GET per app load. The cache survives route changes and remounts,
 * and nothing polls. A failed read is not cached, so a reload retries.
 */
let cachedInstance: InstanceResponse | null = null;
let inflight: Promise<InstanceResponse> | null = null;
let fetchSeq = 0;

function remember(next: InstanceResponse): InstanceResponse {
  cachedInstance = next;
  fetchSeq += 1;
  return next;
}

function fetchInstance(): Promise<InstanceResponse> {
  const seq = ++fetchSeq;
  return api.instance().then((next) => {
    // A late reply must not overwrite a newer refresh or PATCH response.
    if (seq === fetchSeq) cachedInstance = next;
    return next;
  });
}

function loadInstance(): Promise<InstanceResponse> {
  if (cachedInstance) return Promise.resolve(cachedInstance);
  if (!inflight) {
    inflight = fetchInstance().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}

export function useInstance(): InstanceContextValue {
  const value = useContext(InstanceContext);
  if (!value) {
    throw new Error("useInstance must be used inside InstanceProvider");
  }
  return value;
}

export function InstanceProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{
    instance: InstanceResponse | null;
    status: InstanceLoadStatus;
    error: unknown;
  }>(() =>
    cachedInstance
      ? { instance: cachedInstance, status: "ready", error: null }
      : { instance: null, status: "loading", error: null },
  );

  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (cachedInstance) {
      setState({ instance: cachedInstance, status: "ready", error: null });
      return;
    }

    let active = true;
    const requestSeq = ++requestSeqRef.current;
    loadInstance()
      .then((instance) => {
        if (!active || requestSeqRef.current !== requestSeq) return;
        setState({ instance, status: "ready", error: null });
      })
      .catch((error: unknown) => {
        if (!active || requestSeqRef.current !== requestSeq) return;
        setState({ instance: null, status: "error", error });
      });

    return () => {
      active = false;
    };
  }, []);

  const replace = useCallback((next: InstanceResponse) => {
    requestSeqRef.current += 1;
    remember(next);
    setState({ instance: next, status: "ready", error: null });
  }, []);

  const refresh = useCallback(async (): Promise<InstanceResponse | null> => {
    const requestSeq = ++requestSeqRef.current;
    try {
      const next = await fetchInstance();
      if (requestSeqRef.current !== requestSeq) return null;
      setState({ instance: next, status: "ready", error: null });
      return next;
    } catch (error) {
      if (requestSeqRef.current !== requestSeq) return null;
      setState((previous) => ({
        instance: previous.instance,
        status: previous.instance ? "ready" : "error",
        error,
      }));
      return null;
    }
  }, []);

  // A failed first load (offline start / server restarting) is not cached;
  // retry as soon as the browser regains connectivity, without polling.
  useEffect(() => {
    const onOnline = () => {
      void refresh();
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [refresh]);

  const value = useMemo<InstanceContextValue>(
    () => ({
      instance: state.instance,
      status: state.status,
      error: state.error,
      refresh,
      replace,
    }),
    [state, refresh, replace],
  );

  return (
    <InstanceContext.Provider value={value}>
      {children}
    </InstanceContext.Provider>
  );
}
