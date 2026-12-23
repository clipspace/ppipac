//Co-created by ai DeepSeek V4.1 Flash 1017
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

import {
  detectDeviceLocale,
  isDictionaryLoaded,
  loadDictionary,
  LOCALE_STORAGE_KEY,
  LOCALES,
  normalizeLocale,
  resolveLocale,
  setActiveLocale,
  translate,
  type Locale,
  type TranslationKey,
  type TranslationParams,
} from "./locales";
import { readLocale, writeLocale } from "../settings";
import { kv } from "../kv";

export interface I18nValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: TranslationKey, params?: TranslationParams) => string;
  locales: typeof LOCALES;
}

const I18nContext = createContext<I18nValue | null>(null);

export interface LocaleRetryState {
  timer: { current: ReturnType<typeof setTimeout> | null };
  attempts: { current: number };
  clear: () => void;
  localeRef: { current: Locale };
}

/**
 * Imports a dictionary and, on failure, retries with bounded backoff while the
 * locale is still active. Once the provider is disposed this must never
 * schedule another timer or touch React state.
 */
export function ensureLocaleLoaded(
  next: Locale,
  isActive: () => boolean,
  retry: LocaleRetryState,
  isDisposed: () => boolean,
  onLoaded: () => void,
  load: (locale: Locale) => Promise<boolean> = loadDictionary,
): void {
  const isAlive = () => !isDisposed() && isActive();
  if (isDictionaryLoaded(next)) {
    retry.attempts.current = 0;
    retry.clear();
    return;
  }
  const attempt = () => {
    void load(next).then((ok) => {
      if (isDisposed()) return;
      // Re-render so every `t()` call picks up the just-imported dictionary.
      if (ok) {
        retry.attempts.current = 0;
        retry.clear();
        if (isAlive()) onLoaded();
        return;
      }
      // Offline or a missing chunk: keep English fallback and try again
      // later with bounded backoff while this locale is still shown.
      if (!isAlive() || retry.timer.current) return;
      const delay = Math.min(30_000, 2_000 * 2 ** retry.attempts.current);
      retry.attempts.current = Math.min(retry.attempts.current + 1, 4);
      retry.timer.current = setTimeout(() => {
        retry.timer.current = null;
        if (!isAlive() || retry.localeRef.current !== next) return;
        if (isDictionaryLoaded(next)) return;
        attempt();
      }, delay);
    });
  };
  attempt();
}

/** Native kv-store offers getItemSync; web storage has no synchronous read. */
function readStoredLocaleSync(): Locale | null {
  try {
    const store = kv as { getItemSync?: (key: string) => string | null };
    return normalizeLocale(store.getItemSync?.(LOCALE_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function I18nProvider({
  children,
  initialLocale,
}: {
  children: ReactNode;
  /** Keeps the first render deterministic while the stored choice loads. */
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(
    () => readStoredLocaleSync() ?? initialLocale ?? detectDeviceLocale(),
  );
  const [dictionaryVersion, setDictionaryVersion] = useState(0);
  const localeRef = useRef(locale);
  localeRef.current = locale;
  /** Keeps non-hook code (e.g. auth errors) on the locale being rendered. */
  setActiveLocale(locale);

  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryAttempts = useRef(0);
  const disposedRef = useRef(false);
  const clearRetry = useCallback(() => {
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  const ensureLoaded = useCallback(
    (next: Locale, isActive: () => boolean = () => true) => {
      ensureLocaleLoaded(
        next,
        isActive,
        {
          timer: retryTimer,
          attempts: retryAttempts,
          clear: clearRetry,
          localeRef,
        },
        () => disposedRef.current,
        () => setDictionaryVersion((value) => value + 1),
      );
    },
    [clearRetry],
  );

  useEffect(() => {
    let active = true;
    disposedRef.current = false;
    const isActive = () => active && !disposedRef.current;
    ensureLoaded(localeRef.current, isActive);
    void (async () => {
      // The synchronous read above covers native; this confirms the stored
      // choice (and reads localStorage on web) without blocking first paint.
      const stored = await readLocale();
      if (!active) return;
      const next = normalizeLocale(stored) ?? detectDeviceLocale();
      if (next !== localeRef.current) {
        setActiveLocale(next);
        setLocaleState(next);
      }
      ensureLoaded(next, isActive);
    })();
    return () => {
      active = false;
      disposedRef.current = true;
      clearRetry();
    };
  }, [clearRetry, ensureLoaded]);

  const setLocale = useCallback(
    (next: Locale) => {
      if (disposedRef.current) return;
      localeRef.current = next;
      setActiveLocale(next);
      setLocaleState(next);
      void writeLocale(next);
      retryAttempts.current = 0;
      clearRetry();
      if (isDictionaryLoaded(next)) return;
      // The new locale's dictionary imports in the background; until it lands
      // `t()` uses English fallback copy instead of crashing or showing keys.
      ensureLoaded(
        next,
        () => !disposedRef.current && localeRef.current === next,
      );
    },
    [clearRetry, ensureLoaded],
  );

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) => {
      void dictionaryVersion;
      return translate(locale, key, params);
    },
    [locale, dictionaryVersion],
  );

  const value = useMemo<I18nValue>(
    () => ({ locale, setLocale, t, locales: LOCALES }),
    [locale, setLocale, t],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) {
    throw new Error("useI18n must be used inside I18nProvider");
  }
  return value;
}

export { resolveLocale };
