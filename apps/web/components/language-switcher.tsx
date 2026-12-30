"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import { useMemo, useState } from "react";

import {
  CheckIcon,
  ChevronDownIcon,
  SearchIcon,
} from "@/components/ui/icons";
import { Modal } from "@/components/ui/dialog";
import { useI18n, type Locale, type TranslationKey } from "@/lib/i18n";

interface LanguageSwitcherProps {
  className?: string;
  labelKey?: TranslationKey;
  id?: string;
}

const LOCALE_FLAGS: Record<Locale, string> = {
  en: "🇬🇧",
  cs: "🇨🇿",
  de: "🇩🇪",
  es: "🇪🇸",
  fr: "🇫🇷",
  it: "🇮🇹",
  pl: "🇵🇱",
  pt: "🇵🇹",
  ru: "🇷🇺",
  uk: "🇺🇦",
  sk: "🇸🇰",
  nl: "🇳🇱",
  tr: "🇹🇷",
  ja: "🇯🇵",
  ko: "🇰🇷",
  zh: "🇨🇳",
  id: "🇮🇩",
  vi: "🇻🇳",
  genz: "⚡",
};

function normalizeSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/** YORD language selector: compact trigger opening a searchable radio sheet. */
export function LanguageSwitcher({
  className = "",
  labelKey = "common.language",
  id = "ppipac-language",
}: LanguageSwitcherProps) {
  const { locale, setLocale, t, locales } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const current = locales.find((entry) => entry.code === locale);
  const filtered = useMemo(() => {
    const needle = normalizeSearch(query);
    if (!needle) return locales;
    return locales.filter((entry) =>
      [entry.label, entry.englishName, entry.code, LOCALE_FLAGS[entry.code]]
        .map(normalizeSearch)
        .some((haystack) => haystack.includes(needle)),
    );
  }, [locales, query]);

  function close() {
    setOpen(false);
    setQuery("");
  }

  return (
    <>
      <button
        type="button"
        id={id}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen(true)}
        className={[
          "inline-flex min-h-11 max-w-full items-center gap-2 rounded-pill border border-rule bg-paper-raised px-3.5 text-meta text-moss transition-colors",
          "hover:border-edge active:opacity-70",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
          className,
        ].join(" ")}
      >
        <span>{t(labelKey)}</span>
        <span aria-hidden="true">{LOCALE_FLAGS[locale]}</span>
        <span className="min-w-0 truncate font-medium text-ink">
          {current?.label ?? "English"}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="h-4 w-4 shrink-0 text-moss"
        />
      </button>

      <Modal
        open={open}
        onClose={close}
        title={t("settings.interfaceLanguage")}
        description={t("settings.languageHint")}
      >
        <div className="space-y-3">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-moss"
            />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              aria-label={t("nav.search")}
              placeholder={`${t("nav.search")}…`}
              autoComplete="off"
              spellCheck={false}
              className="yord-input border border-rule pl-9"
            />
          </div>

          <div
            role="radiogroup"
            aria-label={t("settings.interfaceLanguage")}
            className="yord-row-list max-h-[min(55dvh,22rem)] overflow-y-auto"
          >
            {filtered.map((entry) => {
              const active = entry.code === locale;
              return (
                <button
                  key={entry.code}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    setLocale(entry.code as Locale);
                    close();
                  }}
                  className={[
                    "yord-row min-h-14 w-full text-left",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
                  ].join(" ")}
                >
                  <span
                    aria-hidden="true"
                    className="yord-row-icon h-8 w-8 shrink-0 rounded-pill bg-paper-sunk text-base"
                  >
                    {LOCALE_FLAGS[entry.code]}
                  </span>
                  <span className="yord-row-copy">
                    <span
                      className={[
                        "yord-row-title",
                        active ? "font-semibold" : "font-medium",
                      ].join(" ")}
                    >
                      {entry.label}
                    </span>
                    {entry.englishName && entry.englishName !== entry.label ? (
                      <span className="yord-row-subtitle">
                        {entry.englishName}
                      </span>
                    ) : null}
                  </span>
                  {active ? (
                    <CheckIcon
                      aria-hidden="true"
                      className="h-[18px] w-[18px] shrink-0 text-signal"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>
          {filtered.length === 0 ? (
            <p
              aria-live="polite"
              className="yord-meta py-4 text-center"
            >
              —
            </p>
          ) : null}
        </div>
      </Modal>
    </>
  );
}
