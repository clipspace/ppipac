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
      className={`flex flex-wrap items-center gap-2 text-xs text-moss ${className}`}
    >
      <span>{t(labelKey)}</span>
      <select
        id={id}
        value={locale}
        onChange={(event) => setLocale(event.target.value as Locale)}
        className="rounded-control border border-rule bg-paper py-1 pr-6 pl-2 text-xs text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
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
