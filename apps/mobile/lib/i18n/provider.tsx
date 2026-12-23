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

  const ensureLoaded = useCallback(
    (next: Locale, isActive: () => boolean = () => true) => {
      if (isDictionaryLoaded(next)) return;
      void loadDictionary(next).then((ok) => {
        // Re-render so every `t()` call picks up the just-imported dictionary.
        if (ok && isActive()) setDictionaryVersion((value) => value + 1);
      });
    },
    [],
  );

  useEffect(() => {
    let active = true;
    const isActive = () => active;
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
    };
  }, [ensureLoaded]);

  const setLocale = useCallback(
    (next: Locale) => {
      localeRef.current = next;
      setActiveLocale(next);
      setLocaleState(next);
      void writeLocale(next);
      if (isDictionaryLoaded(next)) return;
      // The new locale's dictionary imports in the background; until it lands
      // `t()` uses English fallback copy instead of crashing or showing keys.
      void loadDictionary(next).then((ok) => {
        if (ok || localeRef.current === next) {
          setDictionaryVersion((value) => value + 1);
        }
      });
    },
    [],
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
