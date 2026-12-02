"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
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

function remember(next: InstanceResponse): InstanceResponse {
  cachedInstance = next;
  return next;
}

function loadInstance(): Promise<InstanceResponse> {
  if (cachedInstance) return Promise.resolve(cachedInstance);
  if (!inflight) {
    inflight = api
      .instance()
      .then(remember)
      .finally(() => {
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

  useEffect(() => {
    if (cachedInstance) {
      setState({ instance: cachedInstance, status: "ready", error: null });
      return;
    }

    let active = true;
    loadInstance()
      .then((instance) => {
        if (!active) return;
        setState({ instance, status: "ready", error: null });
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({ instance: null, status: "error", error });
      });

    return () => {
      active = false;
    };
  }, []);

  const replace = useCallback((next: InstanceResponse) => {
    remember(next);
    setState({ instance: next, status: "ready", error: null });
  }, []);

  const refresh = useCallback(async (): Promise<InstanceResponse | null> => {
    try {
      const next = remember(await api.instance());
      setState({ instance: next, status: "ready", error: null });
      return next;
    } catch (error) {
      setState((previous) => ({
        instance: previous.instance,
        status: previous.instance ? "ready" : "error",
        error,
      }));
      return null;
    }
  }, []);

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
