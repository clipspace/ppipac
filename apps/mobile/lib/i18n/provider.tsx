//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import {
  detectDeviceLocale,
  LOCALE_STORAGE_KEY,
  LOCALES,
  normalizeLocale,
  resolveLocale,
  setActiveLocale,
  translate,
  translateCurrent,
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
  initialLocale = "en",
}: {
  children: ReactNode;
  /** Keeps the first render deterministic while the stored choice loads. */
  initialLocale?: Locale;
}) {
  const [locale, setLocaleState] = useState<Locale>(
    () => readStoredLocaleSync() ?? initialLocale,
  );
  setActiveLocale(locale);

  useEffect(() => {
    let active = true;
    void (async () => {
      const stored = await readLocale();
      if (!active) return;
      setLocaleState(normalizeLocale(stored) ?? detectDeviceLocale());
    })();
    return () => {
      active = false;
    };
  }, []);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    void writeLocale(next);
  }, []);

  const t = useCallback(
    (key: TranslationKey, params?: TranslationParams) =>
      translate(locale, key, params),
    [locale],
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
