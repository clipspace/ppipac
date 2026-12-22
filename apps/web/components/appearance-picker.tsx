"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import { useEffect, useRef, useState } from "react";

import { useAppearance } from "@/components/appearance-provider";
import {
  APPEARANCE_PRESETS,
  SCHEME_PREFERENCES,
  appearanceOwnsBackground,
  appearanceOverridesPalette,
  effectiveAppearancePreview,
  type AppearanceMode,
  type SchemePreference,
} from "@/lib/appearance";
import {
  AVATAR_SHAPES,
  MAX_WALLPAPER_FILE_BYTES,
  isAllowedWallpaper,
  type AvatarShape,
} from "@/lib/appearance-choices";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  CUSTOM_ROLES,
  customChoiceFrom,
  deriveCustomPalette,
  type CustomPaletteChoice,
  type CustomRole,
} from "@/lib/palette-custom";
import {
  customDraftAfterCancel,
  customDraftFor,
  customTilePalette,
} from "@/lib/appearance-picker-state";
import { schemePalette } from "@/lib/palette-color";
import {
  paletteById,
  USER_PALETTES,
  type Palette,
  type PaletteSelection,
} from "@/lib/palettes";

const PALETTE_NAME_KEYS: Record<string, TranslationKey> = {
  graphite: "appearance.palette.graphite",
  moss: "appearance.palette.moss",
  cobalt: "appearance.palette.cobalt",
  violet: "appearance.palette.violet",
  clay: "appearance.palette.clay",
  custom: "appearance.palette.custom",
};

const SCHEME_LABEL_KEYS: Record<SchemePreference, TranslationKey> = {
  system: "appearance.schemeSystem",
  light: "appearance.schemeLight",
  dark: "appearance.schemeDark",
};

const AVATAR_LABEL_KEYS: Record<AvatarShape, TranslationKey> = {
  circle: "appearance.avatarCircle",
  rounded: "appearance.avatarRounded",
  square: "appearance.avatarSquare",
};

const ROLE_LABEL_KEYS: Record<CustomRole, TranslationKey> = {
  ground: "appearance.customRole.ground",
  surface: "appearance.customRole.surface",
  ink: "appearance.customRole.ink",
  accent: "appearance.customRole.accent",
};

const ROLE_HINT_KEYS: Record<CustomRole, TranslationKey> = {
  ground: "appearance.customRole.groundHint",
  surface: "appearance.customRole.surfaceHint",
  ink: "appearance.customRole.inkHint",
  accent: "appearance.customRole.accentHint",
};

function PaletteSwatch({ palette }: { palette: Palette }) {
  const bands: Array<{ color: string; grow: number }> = [
    { color: palette.colors.ground, grow: 5 },
    { color: palette.colors.surface, grow: 3 },
    { color: palette.colors.text, grow: 3 },
    { color: palette.colors.accent, grow: 2 },
  ];
  return (
    <span
      aria-hidden="true"
      className="flex h-11 w-full flex-col overflow-hidden rounded-control border border-rule"
      style={{ backgroundColor: palette.colors.ground }}
    >
      {bands.map((band, index) => (
        <span
          key={`${band.color}-${index}`}
          style={{ flexGrow: band.grow, backgroundColor: band.color }}
        />
      ))}
    </span>
  );
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/**
 * Full appearance settings: mode gallery (YORD default), System / Light / Dark,
 * the ppipac palette row (5 stock + custom), wallpaper, avatar shape and the
 * emoji-only bubble toggle. No logo, icon or wordmark from another app is used:
 * every mode is a named colour study with its own note.
 */
export function AppearancePicker() {
  const {
    mode,
    scheme,
    schemePreference,
    paletteSelection,
    customPalette,
    extras,
    setMode,
    setSchemePreference,
    setPaletteSelection,
    saveCustomPalette,
    setWallpaper,
    setAvatarShape,
    setEmojiOnlyBackground,
  } = useAppearance();
  const { t } = useI18n();
  const selected = APPEARANCE_PRESETS.find((preset) => preset.id === mode);
  const paletteDisabled = appearanceOverridesPalette(mode);
  const ownsBackground = appearanceOwnsBackground(mode);

  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState<CustomPaletteChoice>(() =>
    customDraftFor(customPalette, paletteSelection),
  );
  const [wallpaperError, setWallpaperError] = useState<string | null>(null);
  const [paletteError, setPaletteError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setCustomDraft(customDraftFor(customPalette, paletteSelection));
  }, [customOpen, customPalette, paletteSelection]);

  const customDerived = deriveCustomPalette(customDraft);
  const customPreview = customTilePalette(customPalette);

  function applySetting(saved: boolean): boolean {
    setSettingsError(saved ? null : t("appearance.storageSaveFailed"));
    return saved;
  }

  function choosePalette(selection: PaletteSelection) {
    setPaletteError(null);
    if (!setPaletteSelection(selection)) {
      setPaletteError(t("appearance.storageSaveFailed"));
    }
  }

  async function handleWallpaperFile(file: File | undefined) {
    if (!file) return;
    setWallpaperError(null);
    if (!file.type.startsWith("image/")) {
      setWallpaperError(t("appearance.wallpaperTypeError"));
      return;
    }
    if (file.size > MAX_WALLPAPER_FILE_BYTES) {
      setWallpaperError(t("appearance.wallpaperTooLarge"));
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      if (!isAllowedWallpaper(dataUrl)) {
        setWallpaperError(t("appearance.wallpaperTooLarge"));
        return;
      }
      if (!setWallpaper(dataUrl)) {
        setWallpaperError(t("appearance.storageSaveFailed"));
      }
    } catch {
      setWallpaperError(t("appearance.wallpaperReadFailed"));
    }
  }

  return (
    <div className="mt-4 space-y-6">
      {settingsError ? (
        <p className="text-xs text-danger" role="alert">
          {settingsError}
        </p>
      ) : null}
      <div>
        <div
          role="radiogroup"
          aria-label={t("appearance.modeLabel")}
          className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5"
        >
          {APPEARANCE_PRESETS.map((preset) => {
            const active = preset.id === mode;
            const preview = effectiveAppearancePreview(
              preset.id,
              scheme,
              preset.id === "ppipac" ? paletteSelection : null,
              customPalette,
            );
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => applySetting(setMode(preset.id as AppearanceMode))}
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
        {selected ? (
          <p className="mt-3 text-xs leading-5 text-ink">
            {t(selected.noteKey as TranslationKey)}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span
          id="appearance-scheme-label"
          className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase"
        >
          {t("appearance.schemeLabel")}
        </span>
        <div
          role="group"
          aria-labelledby="appearance-scheme-label"
          className="inline-flex overflow-hidden rounded-control border border-rule"
        >
          {SCHEME_PREFERENCES.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={schemePreference === option}
              onClick={() => applySetting(setSchemePreference(option))}
              className={`min-h-8 px-3 text-xs font-medium ${
                schemePreference === option
                  ? "bg-ink text-paper"
                  : "bg-paper text-moss hover:text-ink"
              }`}
            >
              {t(SCHEME_LABEL_KEYS[option])}
            </button>
          ))}
        </div>
        {schemePreference === "system" ? (
          <span className="text-2xs text-moss">
            {t("appearance.schemeFollows", {
              scheme: t(
                scheme === "light"
                  ? "appearance.schemeLight"
                  : "appearance.schemeDark",
              ),
            })}
          </span>
        ) : null}
      </div>

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span
            id="appearance-palette-label"
            className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase"
          >
            {t("appearance.paletteLabel")}
          </span>
          {paletteSelection !== null && !paletteDisabled ? (
            <button
              type="button"
              onClick={() => choosePalette(null)}
              className="text-2xs font-medium text-moss underline decoration-rule underline-offset-2 hover:text-ink"
            >
              {t("appearance.paletteHouse")}
            </button>
          ) : null}
        </div>
        <div
          role="group"
          aria-labelledby="appearance-palette-label"
          className="mt-2 flex flex-wrap gap-2"
        >
          {USER_PALETTES.map((palette) => {
            const active = paletteSelection === palette.id;
            const shown = schemePalette(palette, scheme);
            return (
              <button
                key={palette.id}
                type="button"
                disabled={paletteDisabled}
                aria-pressed={active}
                aria-label={t(PALETTE_NAME_KEYS[palette.id] ?? "appearance.paletteLabel")}
                title={t(PALETTE_NAME_KEYS[palette.id] ?? "appearance.paletteLabel")}
                onClick={() => choosePalette(palette.id as PaletteSelection)}
                className={`w-12 rounded-control border-2 p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
                  active ? "border-ink" : "border-rule hover:border-edge"
                }`}
              >
                <PaletteSwatch palette={shown} />
              </button>
            );
          })}
          <button
            type="button"
            disabled={paletteDisabled}
            aria-pressed={paletteSelection === "custom"}
            aria-label={t("appearance.palette.custom")}
            title={t("appearance.palette.custom")}
            onClick={() => {
              if (paletteDisabled) return;
              if (customPalette) {
                choosePalette("custom");
                return;
              }
              setPaletteError(null);
              setCustomOpen(true);
            }}
            className={`w-12 rounded-control border-2 border-dashed p-0.5 transition-colors disabled:cursor-not-allowed disabled:opacity-35 ${
              paletteSelection === "custom"
                ? "border-ink"
                : "border-rule hover:border-edge"
            }`}
          >
            {customPalette && customPreview ? (
              <PaletteSwatch palette={schemePalette(customPreview, scheme)} />
            ) : (
              <span className="grid h-11 w-full place-items-center rounded-control bg-paper-sunk text-xs text-moss">
                +
              </span>
            )}
          </button>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={paletteDisabled}
            aria-expanded={customOpen}
            onClick={() => {
              if (paletteDisabled) return;
              setPaletteError(null);
              setCustomOpen(true);
            }}
            className="min-h-7 rounded-control border border-rule bg-paper px-2 text-2xs font-medium text-moss hover:border-edge hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
          >
            {t(
              customPalette
                ? "appearance.customPaletteEdit"
                : "appearance.customPaletteOpen",
            )}
          </button>
        </div>
        <p className="mt-1.5 text-xs leading-5 text-moss">
          {paletteDisabled
            ? t("appearance.paletteOwnColours")
            : t("appearance.paletteHint")}
        </p>
        {paletteError ? (
          <p className="mt-1.5 text-xs text-danger" role="alert">
            {paletteError}
          </p>
        ) : null}

        {customOpen && !paletteDisabled ? (
          <div className="mt-3 rounded-card border border-rule bg-paper-sunk p-3">
            <p className="text-xs font-semibold text-ink">
              {t("appearance.customPaletteTitle")}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {t("appearance.customPaletteBody")}
            </p>
            <div className="mt-3">
              <span className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase">
                {t("appearance.customPaletteBase")}
              </span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {USER_PALETTES.map((palette) => {
                  const active = customDraft.base === palette.id;
                  const name = t(
                    PALETTE_NAME_KEYS[palette.id] ?? "appearance.paletteLabel",
                  );
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      aria-pressed={active}
                      aria-label={t("appearance.customPaletteStartFrom", { name })}
                      onClick={() =>
                        setCustomDraft(customChoiceFrom(palette))
                      }
                      className={`flex items-center gap-1.5 rounded-control border px-2 py-1 text-2xs ${
                        active
                          ? "border-ink bg-paper text-ink"
                          : "border-rule bg-paper text-moss hover:text-ink"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-4 w-4 rounded-[4px] border border-rule"
                        style={{ backgroundColor: palette.colors.ground }}
                      />
                      {name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              aria-hidden="true"
              className="mt-3 flex h-14 items-center justify-between rounded-control px-3"
              style={{ backgroundColor: customDerived.colors.ground }}
            >
              <span
                className="rounded-control px-2 py-1 text-xs font-semibold"
                style={{
                  backgroundColor: customDerived.colors.surface,
                  color: customDerived.colors.text,
                }}
              >
                Aa
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="h-3 w-10 rounded-full"
                  style={{ backgroundColor: customDerived.colors.bubbleIn }}
                />
                <span
                  className="h-3 w-10 rounded-full"
                  style={{ backgroundColor: customDerived.colors.bubbleOut }}
                />
                <span
                  className="h-3 w-3 rounded-full"
                  style={{ backgroundColor: customDerived.colors.accent }}
                />
              </span>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {CUSTOM_ROLES.map((role) => {
                const value = customDraft.colors[role];
                const roleLabel = t(ROLE_LABEL_KEYS[role]);
                const inputId = `custom-palette-${role}`;
                return (
                  <div
                    key={role}
                    className="flex items-center gap-2 rounded-control border border-rule bg-paper px-2.5 py-2"
                  >
                    <input
                      id={inputId}
                      type="color"
                      value={value}
                      aria-label={roleLabel}
                      onChange={(event) =>
                        setCustomDraft((previous) => ({
                          ...previous,
                          colors: {
                            ...previous.colors,
                            [role]: event.target.value.toUpperCase(),
                          },
                        }))
                      }
                      className="h-7 w-7 shrink-0 cursor-pointer rounded-[4px] border border-rule bg-transparent p-0"
                    />
                    <label htmlFor={inputId} className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-ink">
                        {roleLabel}
                      </span>
                      <span className="block truncate text-2xs text-moss">
                        {t(ROLE_HINT_KEYS[role])}
                      </span>
                    </label>
                    <span className="font-mono text-2xs text-moss">
                      {value.toUpperCase()}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setPaletteError(null);
                  if (saveCustomPalette(customDraft)) {
                    setCustomOpen(false);
                  } else {
                    setPaletteError(t("appearance.storageSaveFailed"));
                  }
                }}
                className="min-h-8 rounded-control border border-signal bg-signal px-3 text-xs font-medium text-paper"
              >
                {t("appearance.customPaletteSave")}
              </button>
              <button
                type="button"
                onClick={() => {
                  setCustomDraft(
                    customDraftAfterCancel(customPalette, paletteSelection),
                  );
                  setCustomOpen(false);
                }}
                className="min-h-8 rounded-control border border-rule px-3 text-xs font-medium text-moss hover:text-ink"
              >
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : null}
      </div>

      <div>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span
            id="appearance-wallpaper-label"
            className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase"
          >
            {t("appearance.wallpaperLabel")}
          </span>
          <span className="text-2xs text-moss">
            {ownsBackground
              ? t("appearance.wallpaperOwnBackground")
              : t("appearance.wallpaperHint")}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            disabled={ownsBackground}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              void handleWallpaperFile(file);
            }}
            className="sr-only"
            aria-labelledby="appearance-wallpaper-label"
          />
          <button
            type="button"
            disabled={ownsBackground}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-8 rounded-control border border-rule bg-paper px-3 text-xs font-medium text-ink hover:border-edge disabled:cursor-not-allowed disabled:opacity-40"
          >
            {extras.wallpaper
              ? t("appearance.wallpaperChange")
              : t("appearance.wallpaperChoose")}
          </button>
          {extras.wallpaper ? (
            <button
              type="button"
              disabled={ownsBackground}
              onClick={() => {
                setWallpaperError(null);
                if (!setWallpaper(null)) {
                  setWallpaperError(t("appearance.storageSaveFailed"));
                }
              }}
              className="min-h-8 rounded-control border border-rule bg-paper px-3 text-xs font-medium text-moss hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              {t("appearance.wallpaperRemove")}
            </button>
          ) : null}
        </div>
        {wallpaperError ? (
          <p className="mt-1.5 text-xs text-danger">{wallpaperError}</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span
          id="appearance-avatar-label"
          className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase"
        >
          {t("appearance.avatarShape")}
        </span>
        <div
          role="group"
          aria-labelledby="appearance-avatar-label"
          className="inline-flex overflow-hidden rounded-control border border-rule"
        >
          {AVATAR_SHAPES.map((shape) => (
            <button
              key={shape}
              type="button"
              aria-pressed={extras.avatarShape === shape}
              onClick={() => applySetting(setAvatarShape(shape))}
              className={`min-h-8 px-3 text-xs font-medium ${
                extras.avatarShape === shape
                  ? "bg-ink text-paper"
                  : "bg-paper text-moss hover:text-ink"
              }`}
            >
              {t(AVATAR_LABEL_KEYS[shape])}
            </button>
          ))}
        </div>
        <span className="text-2xs text-moss">
          {t("appearance.avatarShapeHint")}
        </span>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p id="appearance-emoji-label" className="text-xs font-medium text-ink">
            {t("appearance.emojiOnlyBackground")}
          </p>
          <p className="mt-0.5 text-2xs leading-4 text-moss">
            {t("appearance.emojiOnlyBackgroundHint")}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={extras.emojiOnlyBackground}
          aria-labelledby="appearance-emoji-label"
          onClick={() =>
            applySetting(setEmojiOnlyBackground(!extras.emojiOnlyBackground))
          }
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
            extras.emojiOnlyBackground
              ? "border-signal bg-signal"
              : "border-edge bg-paper-sunk"
          }`}
        >
          <span
            aria-hidden="true"
            className={`inline-block h-4 w-4 rounded-full transition-transform ${
              extras.emojiOnlyBackground
                ? "translate-x-[1.375rem] bg-paper"
                : "translate-x-0.5 bg-moss"
            }`}
          />
        </button>
      </div>

      <p className="max-w-[65ch] text-xs leading-5 text-moss">
        {t("appearance.disclaimer")}
      </p>
    </div>
  );
}
