"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017
//Co-created by ai DeepSeek V4.1 Flash 1214

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";

import {
  isPreferencePending,
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type PreferenceKey,
  type PreferencePatch,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api, isApiError } from "@/lib/api";
import {
  normalizeCustomEmojiPalette,
  parseCustomEmojiPalette,
  parseEmojiListInput,
  serializeCustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  AUTO_LOCK_MAX_MINUTES,
  AUTO_LOCK_MIN_MINUTES,
  AUTO_LOCK_STEP_MINUTES,
  mergePreferences,
  PREFERENCE_ENUM_OPTIONS,
  PREFERENCE_GROUPS,
  preferenceDisabledByIncognito,
} from "@/lib/preferences";
import { announcePreferencesChanged } from "@/lib/use-preferences";

type LoadState = "loading" | "ready" | "error";

const INCOGNITO_NOTE_ID = "pref-incognito-note";

function controlId(key: PreferenceKey): string {
  return `pref-${key.replace(/\./g, "-")}`;
}

function CustomEmojiPaletteControl({
  value,
  disabled,
  onSave,
}: {
  value: unknown;
  disabled: boolean;
  onSave: (wire: string) => void;
}) {
  const { t } = useI18n();
  const palette = parseCustomEmojiPalette(value);
  const [enabled, setEnabled] = useState(palette.enabled);
  const [quick, setQuick] = useState(palette.quick.join(" "));
  const [emojis, setEmojis] = useState(palette.emojis.join(" "));
  const enabledLabelId = "pref-custom-emoji-enabled-label";

  useEffect(() => {
    const next = parseCustomEmojiPalette(value);
    setEnabled(next.enabled);
    setQuick(next.quick.join(" "));
    setEmojis(next.emojis.join(" "));
  }, [value]);

  function save() {
    const normalized = normalizeCustomEmojiPalette({
      enabled,
      quick: parseEmojiListInput(quick),
      emojis: parseEmojiListInput(emojis),
    });
    onSave(serializeCustomEmojiPalette(normalized));
  }

  return (
    <div className="mt-2.5 space-y-3">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <p id={enabledLabelId} className="yord-row-title">
          {t("prefs.customEmoji.enabled")}
        </p>
        <Switch
          checked={enabled}
          onCheckedChange={setEnabled}
          disabled={disabled}
          labelledBy={enabledLabelId}
        />
      </div>
      <div>
        <label className="yord-label block">
          {t("prefs.customEmoji.quick")}
          <input
            value={quick}
            disabled={disabled}
            onChange={(event) => setQuick(event.target.value)}
            className="yord-input mt-1.5 disabled:cursor-not-allowed disabled:opacity-45"
            placeholder="👍 ❤️ 😂"
          />
        </label>
      </div>
      <div>
        <label className="yord-label block">
          {t("prefs.customEmoji.emojis")}
          <input
            value={emojis}
            disabled={disabled}
            onChange={(event) => setEmojis(event.target.value)}
            className="yord-input mt-1.5 disabled:cursor-not-allowed disabled:opacity-45"
            placeholder="🔥 🎉"
          />
        </label>
      </div>
      <p className="yord-meta">{t("prefs.customEmoji.inputHint")}</p>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={save}
        className="w-full sm:w-auto"
      >
        {t("prefs.customEmoji.save")}
      </Button>
    </div>
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasKnownPreference(value: Record<string, unknown>): boolean {
  return PREFERENCE_KEYS.some((key) => key in value);
}

/**
 * Per-user preferences for the settings page. Preferences load once on mount;
 * each control saves on its own so one failure cannot undo the whole panel.
 * The change is applied optimistically and rolled back when PATCH fails.
 */
export function PreferencesPanel() {
  const { t } = useI18n();
  const [state, setState] = useState<LoadState>("loading");
  const [values, setValues] = useState<UserPreferences | null>(null);
  const [errors, setErrors] = useState<
    Partial<Record<PreferenceKey, string>>
  >({});
  const [saving, setSaving] = useState<readonly PreferenceKey[]>([]);

  /** Values in flight, so a full response cannot clobber another save. */
  const pending = useRef(new Map<PreferenceKey, PreferenceValue>());

  const load = useCallback(async (signal?: AbortSignal) => {
    setState("loading");
    try {
      const response = await api.preferences(signal);
      if (signal?.aborted) return;
      pending.current.clear();
      setValues(mergePreferences(response));
      setErrors({});
      setState("ready");
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
      setState("error");
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const clearError = useCallback((key: PreferenceKey) => {
    setErrors((current) => {
      if (!(key in current)) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
  }, []);

  const commit = useCallback(
    async (key: PreferenceKey, nextValue: PreferenceValue) => {
      const current = values;
      if (!current || pending.current.has(key)) return;
      const previous = current[key];
      if (previous === nextValue) return;

      pending.current.set(key, nextValue);
      setValues({ ...current, [key]: nextValue });
      setSaving((list) => [...list, key]);
      clearError(key);

      const patch = { [key]: nextValue } as PreferencePatch;
      try {
        const response = await api.updatePreferences(patch);
        pending.current.delete(key);
        if (isPlainObject(response) && hasKnownPreference(response)) {
          const authoritative = mergePreferences(response);
          setValues(() => {
            const merged = { ...authoritative };
            for (const [pendingKey, pendingValue] of pending.current) {
              merged[pendingKey] = pendingValue;
            }
            return merged;
          });
          announcePreferencesChanged();
        }
      } catch (cause) {
        pending.current.delete(key);
        setValues((latest) =>
          latest ? { ...latest, [key]: previous } : latest,
        );
        setErrors((existing) => ({
          ...existing,
          [key]: isApiError(cause)
            ? cause.displayMessage
            : t("prefs.saveFailed"),
        }));
      } finally {
        setSaving((list) => list.filter((entry) => entry !== key));
      }
    },
    [clearError, t, values],
  );

  const hintFor = useCallback(
    (key: PreferenceKey) => t(`prefs.${key}.hint` as TranslationKey),
    [t],
  );

  if (state === "loading") {
    return (
      <div className="mt-4" aria-busy="true">
        <p role="status" className="sr-only">
          {t("prefs.loading")}
        </p>
        <div className="space-y-4" aria-hidden="true">
          <div className="skeleton h-4 w-24 rounded-pill" />
          <div className="yord-card space-y-3 p-4">
            <div className="skeleton h-4 w-2/3 rounded-compact" />
            <div className="skeleton h-4 w-1/2 rounded-compact" />
          </div>
          <div className="skeleton h-14 w-full rounded-card" />
          <div className="skeleton h-14 w-full rounded-card" />
        </div>
      </div>
    );
  }

  if (state === "error" || !values) {
    return (
      <div className="mt-3 space-y-3">
        <p role="alert" className="yord-notice yord-notice-danger">
          {t("prefs.loadFailed")}
        </p>
        <Button variant="secondary" onClick={() => void load()}>
          {t("common.tryAgain")}
        </Button>
      </div>
    );
  }

  const incognito = values["privacy.incognito"] === true;

  return (
    <div className="mt-4 space-y-7">
      <p className="yord-meta">{t("prefs.pendingNote")}</p>
      {PREFERENCE_GROUPS.map((group) => (
        <fieldset key={group.id} className="min-w-0">
          <legend className="yord-label mb-1.5">
            {t(`prefs.group.${group.id}` as TranslationKey)}
          </legend>

          <div className="yord-row-list">
            {group.keys.map((key) => {
              if (key === "messaging.custom_emoji_palette") {
                const labelId = `${controlId(key)}-label`;
                const hintId = `${controlId(key)}-hint`;
                const hint = hintFor(key);
                const busy = saving.includes(key);
                const locked = busy || isPreferencePending(key);
                return (
                  <div
                    key={key}
                    className="py-3"
                    aria-busy={busy || undefined}
                  >
                    <p id={labelId} className="yord-row-title font-medium">
                      {t(`prefs.${key}` as TranslationKey)}
                    </p>
                    {hint ? (
                      <p id={hintId} className="yord-row-subtitle mt-0.5">
                        {hint}
                      </p>
                    ) : null}
                    <CustomEmojiPaletteControl
                      value={values[key]}
                      disabled={locked}
                      onSave={(wire) =>
                        void commit("messaging.custom_emoji_palette", wire)
                      }
                    />
                    {errors[key] ? (
                      <p
                        role="alert"
                        className="mt-1 text-micro leading-[0.95rem] text-danger"
                      >
                        {errors[key]}
                      </p>
                    ) : null}
                  </div>
                );
              }
              // Other string preferences without enum options have no generic
              // control here, so skip them.
              if (
                typeof PREFERENCE_DEFAULTS[key] === "string" &&
                !(key in PREFERENCE_ENUM_OPTIONS)
              ) {
                return null;
              }
              const labelId = `${controlId(key)}-label`;
              const hintId = `${controlId(key)}-hint`;
              const hint = hintFor(key);
              const gated = preferenceDisabledByIncognito(values, key);
              const pending = isPreferencePending(key);
              const busy = saving.includes(key);
              const locked = busy || gated || pending;
              const error = errors[key];
              const value = values[key];
              const describedBy =
                [hint ? hintId : null, gated ? INCOGNITO_NOTE_ID : null]
                  .filter(Boolean)
                  .join(" ") || undefined;
              const label = t(`prefs.${key}` as TranslationKey);
              const labelBlock = (
                <div className="yord-row-copy min-w-0">
                  <p
                    id={labelId}
                    className={`yord-row-title font-medium ${
                      gated ? "text-moss" : ""
                    }`}
                  >
                    {label}
                    {pending ? (
                      <span className="ml-2 inline-flex translate-y-[-1px] items-center rounded-pill border border-rule bg-paper-sunk px-1.5 py-0.5 align-middle text-micro leading-none font-medium text-moss">
                        0.5.0
                      </span>
                    ) : null}
                  </p>
                  {hint ? (
                    <p id={hintId} className="yord-row-subtitle mt-0.5">
                      {hint}
                    </p>
                  ) : null}
                  {error ? (
                    <p
                      role="alert"
                      className="mt-1 text-micro leading-[0.95rem] text-danger"
                    >
                      {error}
                    </p>
                  ) : null}
                </div>
              );

              if (typeof PREFERENCE_DEFAULTS[key] === "boolean") {
                return (
                  <div
                    key={key}
                    className="yord-row min-h-14"
                    aria-busy={busy || undefined}
                  >
                    {labelBlock}
                    <Switch
                      checked={value === true}
                      disabled={locked}
                      labelledBy={labelId}
                      describedBy={describedBy}
                      onCheckedChange={(next) => void commit(key, next)}
                    />
                  </div>
                );
              }

              if (typeof PREFERENCE_DEFAULTS[key] === "number") {
                return (
                  <div
                    key={key}
                    className="py-3"
                    aria-busy={busy || undefined}
                  >
                    {labelBlock}
                    <AutoLockInput
                      value={
                        typeof value === "number"
                          ? value
                          : Number(
                              PREFERENCE_DEFAULTS["system.auto_lock_minutes"],
                            )
                      }
                      label={label}
                      disabled={locked}
                      labelledBy={labelId}
                      describedBy={describedBy}
                      onCommit={(next) => void commit(key, next)}
                    />
                  </div>
                );
              }

              const selected =
                typeof value === "string"
                  ? value
                  : String(PREFERENCE_DEFAULTS[key]);
              return (
                <div
                  key={key}
                  className="py-3"
                  aria-busy={busy || undefined}
                >
                  {labelBlock}
                  <div
                    role="radiogroup"
                    aria-labelledby={labelId}
                    aria-describedby={describedBy}
                    className="yord-segmented mt-2.5 w-full"
                  >
                    {(PREFERENCE_ENUM_OPTIONS[key] ?? []).map((option) => {
                      const active = selected === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={locked}
                          onClick={() => {
                            if (!active) void commit(key, option);
                          }}
                          className={[
                            "yord-segment text-meta font-medium transition-colors",
                            "disabled:cursor-not-allowed disabled:opacity-45",
                          ].join(" ")}
                        >
                          {t(`prefs.option.${option}` as TranslationKey)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          {group.id === "privacy" && incognito ? (
            <p
              id={INCOGNITO_NOTE_ID}
              className="yord-notice yord-notice-signal mt-2.5"
            >
              {t("prefs.incognitoNote")}
            </p>
          ) : null}
        </fieldset>
      ))}
    </div>
  );
}

interface AutoLockInputProps {
  value: number;
  label: string;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  onCommit: (next: number) => void;
}

function AutoLockInput({
  value,
  label,
  disabled,
  labelledBy,
  describedBy,
  onCommit,
}: AutoLockInputProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(raw: string = draft) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.min(
      AUTO_LOCK_MAX_MINUTES,
      Math.max(AUTO_LOCK_MIN_MINUTES, parsed),
    );
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") {
      event.preventDefault();
      event.currentTarget.blur();
    }
  }

  const stepClass = [
    "grid h-11 w-11 shrink-0 place-items-center rounded-control border border-edge text-ui text-ink transition-colors",
    "hover:bg-paper-sunk active:opacity-70",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
    "disabled:cursor-not-allowed",
  ].join(" ");

  return (
    <div
      className={[
        "mt-2.5 flex shrink-0 items-center gap-1.5",
        disabled ? "opacity-45" : "",
      ].join(" ")}
    >
      <button
        type="button"
        aria-label={`${label} −`}
        disabled={disabled}
        onClick={() => commit(String(value - AUTO_LOCK_STEP_MINUTES))}
        className={stepClass}
      >
        −
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={AUTO_LOCK_MIN_MINUTES}
        max={AUTO_LOCK_MAX_MINUTES}
        step={AUTO_LOCK_STEP_MINUTES}
        value={draft}
        disabled={disabled}
        aria-labelledby={labelledBy}
        aria-describedby={describedBy}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => commit()}
        onKeyDown={handleKeyDown}
        className="yord-input h-11 min-h-11 w-20 px-2 text-center tabular-nums disabled:cursor-not-allowed"
      />
      <button
        type="button"
        aria-label={`${label} +`}
        disabled={disabled}
        onClick={() => commit(String(value + AUTO_LOCK_STEP_MINUTES))}
        className={stepClass}
      >
        +
      </button>
    </div>
  );
}
