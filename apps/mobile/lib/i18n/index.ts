//Co-created by ai DeepSeek V4.1 Flash 1017

export {
  SUPPORTED_LOCALES,
  LOCALES,
  LOCALE_STORAGE_KEY,
  dictionaries,
  TRANSLATION_KEYS,
  isLocale,
  normalizeLocale,
  resolveLocale,
  detectDeviceLocale,
  isDictionaryLoaded,
  interpolate,
  loadAllDictionaries,
  loadDictionary,
  setActiveLocale,
  translate,
  translateCurrent,
  buildTranslationIssueUrl,
} from "./locales";
export type {
  Locale,
  LocaleInfo,
  TranslationKey,
  TranslationParams,
  TranslationIssueInput,
  TranslationStatus,
} from "./locales";
export { I18nProvider, useI18n } from "./provider";
export type { I18nValue } from "./provider";
