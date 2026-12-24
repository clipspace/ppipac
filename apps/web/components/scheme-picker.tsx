"use client";

import { useId } from "react";

import { CheckIcon } from "@/components/ui/icons";
import { useM3Theme } from "@/components/m3-theme-provider";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { SCHEME_PREFERENCES, type SchemePreference } from "@/lib/m3";

const LABEL_KEYS: Record<SchemePreference, TranslationKey> = {
  system: "appearance.schemeSystem",
  light: "appearance.schemeLight",
  dark: "appearance.schemeDark",
};

/** The only appearance control: a 3-way M3 segmented button for the scheme. */
export function SchemePicker() {
  const { t } = useI18n();
  const { appearanceScheme, resolvedScheme, setAppearanceScheme } = useM3Theme();
  const labelId = useId();

  return (
    <div className="mt-4">
      <p id={labelId} className="text-title-small text-on-surface">
        {t("appearance.schemeLabel")}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="mt-2 inline-flex max-w-full flex-wrap overflow-hidden rounded-full border border-outline bg-surface"
      >
        {SCHEME_PREFERENCES.map((option) => {
          const active = appearanceScheme === option;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setAppearanceScheme(option)}
              className={`m3-state inline-flex min-h-10 items-center gap-1.5 px-4 text-label-large whitespace-nowrap transition-[color,background-color] duration-[var(--md-sys-motion-duration-short3)] ease-[var(--md-sys-motion-easing-emphasized)] ${
                active
                  ? "bg-secondary-container text-on-secondary-container"
                  : "text-on-surface hover:text-on-surface"
              }`}
            >
              {active ? <CheckIcon className="h-4 w-4" /> : null}
              {t(LABEL_KEYS[option])}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-body-small text-on-surface-variant">
        {appearanceScheme === "system"
          ? t("appearance.schemeFollows", {
              scheme: t(
                resolvedScheme === "dark"
                  ? "appearance.schemeDark"
                  : "appearance.schemeLight",
              ),
            })
          : t("appearance.scheme")}
      </p>
    </div>
  );
}
