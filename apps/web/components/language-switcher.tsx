"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useI18n, type Locale, type TranslationKey } from "@/lib/i18n";

interface LanguageSwitcherProps {
  className?: string;
  labelKey?: TranslationKey;
  id?: string;
}

/** A native select keeps the existing visual language and needs no library. */
export function LanguageSwitcher({
  className = "",
  labelKey = "common.language",
  id = "ppipac-language",
}: LanguageSwitcherProps) {
  const { locale, setLocale, t, locales } = useI18n();

  return (
    <label
      htmlFor={id}
      className={`flex flex-wrap items-center gap-2 text-label-large text-on-surface-variant ${className}`}
    >
      <span>{t(labelKey)}</span>
      <select
        id={id}
        value={locale}
        onChange={(event) => setLocale(event.target.value as Locale)}
        className="min-h-10 rounded-xs border border-outline bg-surface px-3 py-1.5 pr-8 text-body-medium text-on-surface focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
      >
        {locales.map((entry) => (
          <option key={entry.code} value={entry.code}>
            {entry.label}
          </option>
        ))}
      </select>
    </label>
  );
}
