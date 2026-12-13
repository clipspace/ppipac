"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

import {
  APPEARANCE_SCHEME_STORAGE_KEY,
  APPEARANCE_STORAGE_KEY,
  appearanceAttributes,
  appearanceThemeColor,
  DEFAULT_APPEARANCE,
  DEFAULT_SCHEME,
  resolveAppearance,
  resolveAppearanceScheme,
  type AppearanceMode,
  type AppearanceScheme,
} from "@/lib/appearance";

interface AppearanceState {
  mode: AppearanceMode;
  scheme: AppearanceScheme;
}

interface AppearanceContextValue extends AppearanceState {
  setMode: (mode: AppearanceMode) => void;
  setScheme: (scheme: AppearanceScheme) => void;
}

const AppearanceContext = createContext<AppearanceContextValue | null>(null);

export function useAppearance(): AppearanceContextValue {
  const value = useContext(AppearanceContext);
  if (!value) {
    throw new Error("useAppearance must be used inside AppearanceProvider");
  }
  return value;
}

/** Reads what the boot script already applied. Safe in private modes. */
export function readStoredAppearance(): AppearanceState {
  const fallback: AppearanceState = {
    mode: DEFAULT_APPEARANCE,
    scheme: DEFAULT_SCHEME,
  };
  if (typeof document === "undefined") return fallback;

  const root = document.documentElement;
  let mode: AppearanceMode = fallback.mode;
  let scheme: AppearanceScheme = fallback.scheme;
  try {
    mode = resolveAppearance(
      root.getAttribute("data-appearance") ??
        window.localStorage.getItem(APPEARANCE_STORAGE_KEY),
    );
    scheme = resolveAppearanceScheme(
      root.getAttribute("data-appearance-scheme") ??
        window.localStorage.getItem(APPEARANCE_SCHEME_STORAGE_KEY),
    );
  } catch {
    // localStorage can be unavailable in private modes; the attributes are
    // still there and the defaults are honest.
  }
  return { mode, scheme };
}

function persist(state: AppearanceState): void {
  try {
    window.localStorage.setItem(APPEARANCE_STORAGE_KEY, state.mode);
    window.localStorage.setItem(APPEARANCE_SCHEME_STORAGE_KEY, state.scheme);
  } catch {
    // Not fatal: the choice still applies for this page.
  }
}

function paint(state: AppearanceState): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(
    appearanceAttributes(state.mode, state.scheme),
  )) {
    root.setAttribute(name, value);
  }
  const theme = appearanceThemeColor(state.mode, state.scheme);
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]',
  );
  if (meta) meta.content = theme;
}

/**
 * Holds the appearance choice. `<html>` is already painted by the boot script
 * in app/layout.tsx, so there is no flash of the house theme; this provider
 * only keeps React state in step with what is on screen and writes changes.
 */
export function AppearanceProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AppearanceState>({
    mode: DEFAULT_APPEARANCE,
    scheme: DEFAULT_SCHEME,
  });
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setState(readStoredAppearance());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    paint(state);
  }, [hydrated, state]);

  const setMode = useCallback((mode: AppearanceMode) => {
    setState((current) => {
      const next = { ...current, mode };
      persist(next);
      return next;
    });
  }, []);

  const setScheme = useCallback((scheme: AppearanceScheme) => {
    setState((current) => {
      const next = { ...current, scheme };
      persist(next);
      return next;
    });
  }, []);

  // Another tab may change the choice; follow it.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (
        event.key !== null &&
        event.key !== APPEARANCE_STORAGE_KEY &&
        event.key !== APPEARANCE_SCHEME_STORAGE_KEY
      ) {
        return;
      }
      setState(readStoredAppearance());
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const value = useMemo<AppearanceContextValue>(
    () => ({ ...state, setMode, setScheme }),
    [state, setMode, setScheme],
  );

  return (
    <AppearanceContext.Provider value={value}>
      {children}
    </AppearanceContext.Provider>
  );
}
