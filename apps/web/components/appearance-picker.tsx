"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import { useEffect, useRef, useState } from "react";

import { AppearancePreview } from "@/components/appearance-preview";
import { useAppearance } from "@/components/appearance-provider";
import {
  APPEARANCE_PRESETS,
  SCHEME_PREFERENCES,
  appearanceOwnsBackground,
  appearanceOverridesPalette,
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

const FIELD_LABEL_CLASS =
  "text-2xs font-semibold tracking-[0.14em] text-moss uppercase";

/** Four stacked bands: ground, surface, ink, accent. No text. */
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
      className="flex h-full w-full flex-col overflow-hidden"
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

function PlusBadge() {
  return (
    <span
      aria-hidden="true"
      className="grid h-[22px] w-[22px] place-items-center rounded-full border border-ink bg-paper"
    >
      <span className="relative block h-[10px] w-[10px]">
        <span className="absolute top-1/2 left-0 h-[1.5px] w-full -translate-y-1/2 bg-ink" />
        <span className="absolute top-0 left-1/2 h-full w-[1.5px] -translate-x-1/2 bg-ink" />
      </span>
    </span>
  );
}

function ImageGlyph() {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
      <circle cx="7" cy="8" r="1.2" />
      <path d="m3.5 14 4-4 3 3 2-2 4 4" />
    </svg>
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
 * Appearance settings in the mobile YORD order: palette strip first, then the
 * System / Light / Dark pill, the live look gallery, and the compact rows for
 * wallpaper, avatar shape and emoji-only bubbles. Every label/note still comes
 * from the shared i18n keys.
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
    <div className="mt-4 space-y-5">
      {settingsError ? (
        <p className="text-xs text-danger" role="alert">
          {settingsError}
        </p>
      ) : null}

      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span id="appearance-palette-label" className={FIELD_LABEL_CLASS}>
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
          className="flex items-start gap-2 overflow-x-auto py-0.5"
        >
          {USER_PALETTES.map((palette) => {
            const active = paletteSelection === palette.id;
            const shown = schemePalette(palette, scheme);
            const name = t(
              PALETTE_NAME_KEYS[palette.id] ?? "appearance.paletteLabel",
            );
            return (
              <button
                key={palette.id}
                type="button"
                disabled={paletteDisabled}
                aria-pressed={active}
                aria-label={name}
                title={name}
                onClick={() => choosePalette(palette.id as PaletteSelection)}
                className={`h-[60px] w-[60px] shrink-0 overflow-hidden rounded-card border-2 p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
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
            className={`relative h-[60px] w-[60px] shrink-0 overflow-hidden rounded-card border-2 border-dashed p-0 transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
              paletteSelection === "custom"
                ? "border-ink"
                : "border-rule hover:border-edge"
            }`}
          >
            {paletteSelection === "custom" && customPalette && customPreview ? (
              <>
                <PaletteSwatch palette={schemePalette(customPreview, scheme)} />
                <span className="pointer-events-none absolute inset-0 grid place-items-center">
                  <PlusBadge />
                </span>
              </>
            ) : (
              <span className="grid h-full w-full place-items-center bg-paper-raised">
                <PlusBadge />
              </span>
            )}
          </button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-2xs leading-4 text-moss">
            {paletteDisabled
              ? t("appearance.paletteOwnColours")
              : t("appearance.paletteHint")}
          </p>
          <button
            type="button"
            disabled={paletteDisabled}
            aria-expanded={customOpen}
            onClick={() => {
              if (paletteDisabled) return;
              setPaletteError(null);
              setCustomOpen(true);
            }}
            className="min-h-7 shrink-0 rounded-control border border-rule bg-paper px-2 text-2xs font-medium text-moss hover:border-edge hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
          >
            {t(
              customPalette
                ? "appearance.customPaletteEdit"
                : "appearance.customPaletteOpen",
            )}
          </button>
        </div>
        {paletteError ? (
          <p className="text-xs text-danger" role="alert">
            {paletteError}
          </p>
        ) : null}

        {customOpen && !paletteDisabled ? (
          <div className="rounded-card border border-rule bg-paper-sunk p-3">
            <p className="text-xs font-semibold text-ink">
              {t("appearance.customPaletteTitle")}
            </p>
            <p className="mt-1 text-2xs leading-4 text-moss">
              {t("appearance.customPaletteBody")}
            </p>
            <div className="mt-3">
              <span className={FIELD_LABEL_CLASS}>
                {t("appearance.customPaletteBase")}
              </span>
              <div className="mt-1.5 flex gap-2 overflow-x-auto pb-1">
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
                      aria-label={t("appearance.customPaletteStartFrom", {
                        name,
                      })}
                      onClick={() => setCustomDraft(customChoiceFrom(palette))}
                      className={`flex shrink-0 flex-col items-center gap-1 rounded-card border p-1.5 transition-colors ${
                        active
                          ? "border-ink bg-paper text-ink"
                          : "border-rule bg-paper text-moss hover:text-ink"
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="flex h-[30px] w-[30px] flex-col overflow-hidden rounded-[6px]"
                        style={{ backgroundColor: palette.colors.ground }}
                      >
                        <span
                          className="flex-1"
                          style={{ backgroundColor: palette.colors.surface }}
                        />
                        <span
                          className="h-1.5"
                          style={{ backgroundColor: palette.colors.accent }}
                        />
                      </span>
                      <span className="text-2xs">{name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              aria-hidden="true"
              className="mt-3 flex h-[92px] flex-col justify-between rounded-card p-2.5"
              style={{ backgroundColor: customDerived.colors.ground }}
            >
              <div
                className="flex items-center justify-between rounded-[6px] px-2.5 py-[7px]"
                style={{ backgroundColor: customDerived.colors.surface }}
              >
                <span
                  className="text-base leading-5 font-semibold"
                  style={{ color: customDerived.colors.text }}
                >
                  Aa
                </span>
                <span
                  className="h-2 w-[26px] rounded"
                  style={{ backgroundColor: customDerived.colors.accent }}
                />
              </div>
              <div className="flex gap-1.5">
                <span
                  className="h-4 w-[74px] rounded-lg"
                  style={{ backgroundColor: customDerived.colors.raised }}
                />
                <span
                  className="ml-auto h-4 w-[74px] rounded-lg"
                  style={{ backgroundColor: customDerived.colors.bubbleOut }}
                />
              </div>
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {CUSTOM_ROLES.map((role) => {
                const value = customDraft.colors[role];
                const roleLabel = t(ROLE_LABEL_KEYS[role]);
                const inputId = `custom-palette-${role}`;
                return (
                  <div
                    key={role}
                    className="flex items-center gap-2 rounded-control border border-rule bg-paper px-2 py-1.5"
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
                      className="h-[30px] w-[30px] shrink-0 cursor-pointer rounded-[6px] border border-rule bg-transparent p-0"
                    />
                    <label htmlFor={inputId} className="min-w-0 flex-1">
                      <span className="block text-xs font-medium text-ink">
                        {roleLabel}
                      </span>
                      <span className="block truncate text-2xs leading-4 text-moss">
                        {t(ROLE_HINT_KEYS[role])}
                      </span>
                    </label>
                    <span className="shrink-0 font-mono text-2xs text-moss">
                      {value.toUpperCase()}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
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
      </section>

      <section className="space-y-2">
        <span id="appearance-scheme-label" className={FIELD_LABEL_CLASS}>
          {t("appearance.schemeLabel")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="appearance-scheme-label"
          className="inline-flex w-full max-w-sm rounded-full bg-paper-raised p-0.5"
        >
          {SCHEME_PREFERENCES.map((option) => {
            const active = schemePreference === option;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => applySetting(setSchemePreference(option))}
                className={`min-h-8 flex-1 rounded-full px-3 text-xs font-medium transition-colors ${
                  active
                    ? "bg-signal text-paper"
                    : "text-ink hover:bg-paper-sunk"
                }`}
              >
                {t(SCHEME_LABEL_KEYS[option])}
              </button>
            );
          })}
        </div>
        {schemePreference === "system" ? (
          <p className="text-2xs leading-4 text-moss">
            {t("appearance.schemeFollows", {
              scheme: t(
                scheme === "light"
                  ? "appearance.schemeLight"
                  : "appearance.schemeDark",
              ),
            })}
          </p>
        ) : null}
      </section>

      <section className="space-y-2">
        <span id="appearance-mode-label" className={FIELD_LABEL_CLASS}>
          {t("appearance.modeLabel")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="appearance-mode-label"
          className="grid grid-cols-2 gap-2.5"
        >
          {APPEARANCE_PRESETS.map((preset) => {
            const active = preset.id === mode;
            const note = t(preset.noteKey as TranslationKey);
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={`${preset.label}. ${note}`}
                onClick={() =>
                  applySetting(setMode(preset.id as AppearanceMode))
                }
                className={`flex min-w-0 flex-col gap-2 rounded-card border-2 p-2.5 text-left transition-colors ${
                  active
                    ? "border-ink"
                    : "border-rule hover:border-edge"
                }`}
              >
                <span className="block min-w-0">
                  <span className="block truncate text-xs font-semibold text-ink">
                    {preset.label}
                  </span>
                  <span className="mt-0.5 block text-2xs leading-4 text-moss">
                    {note}
                  </span>
                </span>
                <AppearancePreview
                  mode={preset.id}
                  scheme={scheme}
                  paletteSelection={
                    preset.id === "ppipac" ? paletteSelection : null
                  }
                  customPalette={customPalette}
                />
              </button>
            );
          })}
        </div>
      </section>

      <section className="rounded-card border border-rule bg-paper-sunk p-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-card border border-rule bg-paper-raised text-moss"
            style={
              extras.wallpaper
                ? {
                    backgroundImage: `url("${extras.wallpaper}")`,
                    backgroundSize: "cover",
                    backgroundPosition: "center",
                  }
                : undefined
            }
          >
            {extras.wallpaper ? null : <ImageGlyph />}
          </span>
          <div className="min-w-0 flex-1">
            <p
              id="appearance-wallpaper-label"
              className="text-xs font-medium text-ink"
            >
              {t("appearance.wallpaperLabel")}
            </p>
            <p className="mt-0.5 text-2xs leading-4 text-moss">
              {ownsBackground
                ? t("appearance.wallpaperOwnBackground")
                : t("appearance.wallpaperHint")}
            </p>
          </div>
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
            className="min-h-8 shrink-0 rounded-control border border-edge bg-paper px-3 text-xs font-medium text-ink hover:border-signal disabled:cursor-not-allowed disabled:opacity-40"
          >
            {extras.wallpaper
              ? t("appearance.wallpaperChange")
              : t("appearance.wallpaperChoose")}
          </button>
        </div>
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
            className="mt-2 text-2xs font-medium text-moss underline decoration-rule underline-offset-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
          >
            {t("appearance.wallpaperRemove")}
          </button>
        ) : null}
        {wallpaperError ? (
          <p className="mt-1.5 text-xs text-danger">{wallpaperError}</p>
        ) : null}
      </section>

      <section className="space-y-2">
        <span id="appearance-avatar-label" className={FIELD_LABEL_CLASS}>
          {t("appearance.avatarShape")}
        </span>
        <div
          role="radiogroup"
          aria-labelledby="appearance-avatar-label"
          className="inline-flex w-full max-w-xs rounded-full bg-paper-raised p-0.5"
        >
          {AVATAR_SHAPES.map((shape) => {
            const active = extras.avatarShape === shape;
            return (
              <button
                key={shape}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => applySetting(setAvatarShape(shape))}
                className={`min-h-8 flex-1 rounded-full px-3 text-xs font-medium transition-colors ${
                  active
                    ? "bg-signal text-paper"
                    : "text-ink hover:bg-paper-sunk"
                }`}
              >
                {t(AVATAR_LABEL_KEYS[shape])}
              </button>
            );
          })}
        </div>
        <p className="text-2xs leading-4 text-moss">
          {t("appearance.avatarShapeHint")}
        </p>
      </section>

      <section className="flex items-center justify-between gap-4 rounded-card border border-rule bg-paper-sunk p-3">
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
      </section>

      <p className="max-w-[65ch] text-2xs leading-4 text-moss">
        {t("appearance.disclaimer")}
      </p>
    </div>
  );
}
