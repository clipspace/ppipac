//Co-created by ai DeepSeek V4.1 Flash 1017
import type { TranslationKey } from "./locales/en";
import { en } from "./locales/en";

export type { TranslationKey } from "./locales/en";

export const SUPPORTED_LOCALES = [
  "en",
  "cs",
  "de",
  "es",
  "fr",
  "it",
  "pl",
  "pt",
  "ru",
  "uk",
  "sk",
  "nl",
  "tr",
  "ja",
  "ko",
  "zh",
  "id",
  "vi",
  "genz",
] as const;

export type Locale = (typeof SUPPORTED_LOCALES)[number];

export type TranslationStatus = "core" | "community" | "experimental";

export interface LocaleInfo {
  code: Locale;
  /** Endonym, shown in the language picker. */
  label: string;
  englishName: string;
  status: TranslationStatus;
}

/**
 * `core` locales are maintained with the repository and were written for the
 * first release. `community` locales are complete but should be reviewed by
 * native speakers; the in-app feedback action exists for exactly that.
 * `experimental` is the English-based Gen Z slang locale.
 */
export const LOCALES: readonly LocaleInfo[] = [
  { code: "en", label: "English", englishName: "English", status: "core" },
  { code: "cs", label: "Čeština", englishName: "Czech", status: "core" },
  { code: "de", label: "Deutsch", englishName: "German", status: "community" },
  { code: "es", label: "Español", englishName: "Spanish", status: "community" },
  { code: "fr", label: "Français", englishName: "French", status: "community" },
  { code: "it", label: "Italiano", englishName: "Italian", status: "community" },
  { code: "pl", label: "Polski", englishName: "Polish", status: "community" },
  {
    code: "pt",
    label: "Português",
    englishName: "Portuguese",
    status: "community",
  },
  { code: "ru", label: "Русский", englishName: "Russian", status: "community" },
  { code: "uk", label: "Українська", englishName: "Ukrainian", status: "community" },
  { code: "sk", label: "Slovenčina", englishName: "Slovak", status: "community" },
  { code: "nl", label: "Nederlands", englishName: "Dutch", status: "community" },
  { code: "tr", label: "Türkçe", englishName: "Turkish", status: "community" },
  { code: "ja", label: "日本語", englishName: "Japanese", status: "community" },
  { code: "ko", label: "한국어", englishName: "Korean", status: "community" },
  { code: "zh", label: "中文（简体）", englishName: "Chinese (Simplified)", status: "community" },
  { code: "id", label: "Bahasa Indonesia", englishName: "Indonesian", status: "community" },
  { code: "vi", label: "Tiếng Việt", englishName: "Vietnamese", status: "community" },
  { code: "genz", label: "Gen Z 🔥", englishName: "Gen Z slang", status: "experimental" },
] as const;

export type Dictionary = Record<TranslationKey, string>;
/**
 * Only the locales loaded so far. English is always present so every lookup
 * has a safe fallback while another locale is still being imported.
 */
export type Dictionaries = Partial<
  Record<Locale, Partial<Record<TranslationKey, string>>>
>;

/**
 * Boot used to import all 19 locale files eagerly (~2.8 MB of TypeScript
 * sources) even though a launch shows exactly one language. English ships in
 * the main chunk; every other dictionary is a lazy import resolved on demand
 * (stored locale at boot, or the language picker later). The object is filled
 * in place so existing `translate()` callers keep their synchronous lookup.
 */
export const dictionaries: Dictionaries = {
  en,
};

type LocaleLoader = () => Promise<Partial<Record<TranslationKey, string>>>;

const localeLoaders: Record<Exclude<Locale, "en">, LocaleLoader> = {
  cs: () => import("./locales/cs").then((module) => module.cs),
  de: () => import("./locales/de").then((module) => module.de),
  es: () => import("./locales/es").then((module) => module.es),
  fr: () => import("./locales/fr").then((module) => module.fr),
  it: () => import("./locales/it").then((module) => module.it),
  pl: () => import("./locales/pl").then((module) => module.pl),
  pt: () => import("./locales/pt").then((module) => module.pt),
  ru: () => import("./locales/ru").then((module) => module.ru),
  uk: () => import("./locales/uk").then((module) => module.uk),
  sk: () => import("./locales/sk").then((module) => module.sk),
  nl: () => import("./locales/nl").then((module) => module.nl),
  tr: () => import("./locales/tr").then((module) => module.tr),
  ja: () => import("./locales/ja").then((module) => module.ja),
  ko: () => import("./locales/ko").then((module) => module.ko),
  zh: () => import("./locales/zh").then((module) => module.zh),
  id: () => import("./locales/id").then((module) => module.id),
  vi: () => import("./locales/vi").then((module) => module.vi),
  genz: () => import("./locales/genz").then((module) => module.genz),
};

const pendingLoads = new Map<Locale, Promise<boolean>>();

/** Whether a locale's dictionary is resident in memory already. */
export function isDictionaryLoaded(locale: Locale): boolean {
  return locale === "en" || Boolean(dictionaries[locale]);
}

/**
 * Import one dictionary and publish it into `dictionaries`. Concurrent
 * callers share one import; a failed import is forgotten so a later attempt
 * can retry. Until it settles `translate()` falls back to English.
 */
export function loadDictionary(locale: Locale): Promise<boolean> {
  if (isDictionaryLoaded(locale)) return Promise.resolve(true);
  const existing = pendingLoads.get(locale);
  if (existing) return existing;
  const loader = localeLoaders[locale as Exclude<Locale, "en">];
  if (!loader) return Promise.resolve(false);
  const task = loader()
    .then((dictionary) => {
      dictionaries[locale] = dictionary;
      return true;
    })
    .catch(() => false)
    .finally(() => {
      pendingLoads.delete(locale);
    });
  pendingLoads.set(locale, task);
  return task;
}

/** Used by parity tests and scripts that must inspect every dictionary. */
export async function loadAllDictionaries(): Promise<void> {
  await Promise.all(SUPPORTED_LOCALES.map((locale) => loadDictionary(locale)));
}

/** Stable key list for the translation-feedback picker and tests. */
export const TRANSLATION_KEYS = Object.keys(en) as TranslationKey[];

export function isLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * `cs-CZ`, `cs_CZ` and `CS` all become `cs`. Returns `null` when the language
 * has no dictionary, so callers can decide whether to fall back to English.
 */
export function normalizeLocale(
  raw: string | null | undefined,
): Locale | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().replace(/_/g, "-").split("-")[0];
  if (!base) return null;
  return isLocale(base) ? base : null;
}

export function resolveLocale(raw: string | null | undefined): Locale {
  return normalizeLocale(raw) ?? "en";
}

/** Stored preference key, shared with the web client's naming. */
export const LOCALE_STORAGE_KEY = "ppipac.locale";

/**
 * Best-effort device language. `expo-localization` is not a dependency, so this
 * reads `Intl` when the runtime exposes it and otherwise returns English.
 */
export function detectDeviceLocale(): Locale {
  try {
    const intl = Intl as typeof Intl & {
      DateTimeFormat?: () => { resolvedOptions?: () => { locale?: string } };
    };
    const locale = intl.DateTimeFormat?.().resolvedOptions?.().locale;
    return resolveLocale(locale);
  } catch {
    return "en";
  }
}

export type TranslationParams = Record<string, string | number>;

/** Replaces `{name}` placeholders. Unknown placeholders are left intact. */
export function interpolate(
  template: string,
  params?: TranslationParams,
): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });
}

/**
 * Looks up a message in the selected locale, then English. Empty values and
 * unknown keys produce an empty string rather than leaking the raw key into
 * the interface. A locale that has not finished lazy-loading yet simply falls
 * back to English instead of crashing.
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  params?: TranslationParams,
  messages: Dictionaries = dictionaries,
): string {
  const selected = messages[locale]?.[key];
  if (typeof selected === "string" && selected.trim()) {
    return interpolate(selected, params);
  }
  const fallback = messages.en?.[key];
  if (typeof fallback === "string" && fallback.trim()) {
    return interpolate(fallback, params);
  }
  return "";
}

let activeLocale: Locale = "en";

/** Keeps non-hook code (e.g. auth errors) on the locale the provider shows. */
export function setActiveLocale(locale: Locale): void {
  activeLocale = locale;
}

/** Translate in the active locale, with English fallback, without a hook. */
/** The interface language in use right now, for code outside React. */
export function getActiveLocale(): Locale {
  return activeLocale;
}

export function translateCurrent(
  key: TranslationKey,
  params?: TranslationParams,
): string {
  return translate(activeLocale, key, params);
}

export { buildTranslationIssueUrl } from "./suggestion";
export type { TranslationIssueInput } from "./suggestion";
