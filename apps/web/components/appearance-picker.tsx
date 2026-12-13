"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useAppearance } from "@/components/appearance-provider";
import {
  APPEARANCE_PRESETS,
  APPEARANCE_SCHEMES,
  appearancePreview,
  type AppearanceMode,
  type AppearanceScheme,
} from "@/lib/appearance";
import { useI18n, type TranslationKey } from "@/lib/i18n";

/**
 * Four colour studies, two mini bubbles each. No logo, icon or wordmark from
 * another app is used: the mode is a named visual choice and the note under the
 * grid says so. The preview reads the same palette the shell applies, so what
 * the swatch shows is what the conversation gets.
 */
export function AppearancePicker() {
  const { mode, scheme, setMode, setScheme } = useAppearance();
  const { t } = useI18n();
  const selected = APPEARANCE_PRESETS.find((preset) => preset.id === mode);

  return (
    <div className="mt-4">
      <div
        role="radiogroup"
        aria-label={t("appearance.modeLabel")}
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-4"
      >
        {APPEARANCE_PRESETS.map((preset) => {
          const active = preset.id === mode;
          const preview = appearancePreview(preset.id, scheme);
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setMode(preset.id as AppearanceMode)}
              className={`rounded-card border p-2.5 text-left transition-colors ${
                active
                  ? "border-signal bg-paper-raised"
                  : "border-rule bg-paper hover:border-edge"
              }`}
            >
              <span
                aria-hidden="true"
                className="flex h-11 flex-col justify-center gap-1"
              >
                <span
                  className="h-3.5 w-3/5 rounded-[8px]"
                  style={{
                    background: preview.incoming.background,
                    border: `1px solid ${preview.incoming.foreground}22`,
                  }}
                />
                <span
                  className="ml-auto h-3.5 w-1/2 rounded-[8px]"
                  style={{ background: preview.outgoing.background }}
                />
              </span>
              <span className="mt-2 flex items-center justify-between gap-1">
                <span className="truncate text-xs font-medium text-ink">
                  {preset.label}
                </span>
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    active ? "bg-signal" : "border border-edge"
                  }`}
                />
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span
          id="appearance-scheme-label"
          className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase"
        >
          {t("appearance.scheme")}
        </span>
        <div
          role="group"
          aria-labelledby="appearance-scheme-label"
          className="inline-flex overflow-hidden rounded-control border border-rule"
        >
          {APPEARANCE_SCHEMES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={scheme === option}
              onClick={() => setScheme(option as AppearanceScheme)}
              className={`min-h-8 px-3 text-xs font-medium ${
                scheme === option
                  ? "bg-ink text-paper"
                  : "bg-paper text-moss hover:text-ink"
              }`}
            >
              {t(
                option === "dark"
                  ? ("appearance.dark" as TranslationKey)
                  : ("appearance.light" as TranslationKey),
              )}
            </button>
          ))}
        </div>
      </div>

      {selected ? (
        <p className="mt-3 text-xs leading-5 text-ink">
          {t(selected.noteKey as TranslationKey)}
        </p>
      ) : null}
      <p className="mt-1 max-w-[65ch] text-xs leading-5 text-moss">
        {t("appearance.disclaimer")}
      </p>
    </div>
  );
}
