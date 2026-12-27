"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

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
    <div className="mt-2 space-y-2">
      <label className="flex items-center gap-2 text-xs text-ink">
        <input
          type="checkbox"
          checked={enabled}
          disabled={disabled}
          onChange={(event) => setEnabled(event.target.checked)}
          className="h-4 w-4 accent-ink"
        />
        {t("prefs.customEmoji.enabled")}
      </label>
      <div>
        <label className="block text-2xs font-medium text-moss">
          {t("prefs.customEmoji.quick")}
          <input
            value={quick}
            disabled={disabled}
            onChange={(event) => setQuick(event.target.value)}
            className="mt-1 block w-full rounded-control border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:border-signal focus-visible:outline-none"
            placeholder="👍 ❤️ 😂"
          />
        </label>
      </div>
      <div>
        <label className="block text-2xs font-medium text-moss">
          {t("prefs.customEmoji.emojis")}
          <input
            value={emojis}
            disabled={disabled}
            onChange={(event) => setEmojis(event.target.value)}
            className="mt-1 block w-full rounded-control border border-rule bg-paper px-2.5 py-1.5 text-xs text-ink focus-visible:border-signal focus-visible:outline-none"
            placeholder="🔥 🎉"
          />
        </label>
      </div>
      <p className="text-2xs leading-5 text-moss">
        {t("prefs.customEmoji.inputHint")}
      </p>
      <Button
        variant="secondary"
        size="sm"
        disabled={disabled}
        onClick={save}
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
        <div className="space-y-3" aria-hidden="true">
          <div className="skeleton h-3 w-24" />
          <div className="skeleton h-11 w-full" />
          <div className="skeleton h-11 w-full" />
          <div className="skeleton h-11 w-2/3" />
        </div>
      </div>
    );
  }

  if (state === "error" || !values) {
    return (
      <div className="mt-3 space-y-3">
        <p role="alert" className="text-sm leading-6 text-danger">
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
    <div className="mt-4 space-y-6">
      <p className="text-xs leading-5 text-moss">{t("prefs.pendingNote")}</p>
      {PREFERENCE_GROUPS.map((group, index) => (
        <fieldset
          key={group.id}
          className={index === 0 ? "" : "border-t border-rule pt-5"}
        >
          <legend className="text-2xs font-semibold tracking-[0.14em] text-moss uppercase">
            {t(`prefs.group.${group.id}` as TranslationKey)}
          </legend>

          <div className="mt-1 divide-y divide-rule">
            {group.keys.map((key) => {
              if (key === "messaging.custom_emoji_palette") {
                const labelId = `${controlId(key)}-label`;
                const hintId = `${controlId(key)}-hint`;
                const hint = hintFor(key);
                const busy = saving.includes(key);
                const locked = busy || isPreferencePending(key);
                return (
                  <div key={key} className="py-3">
                    <p id={labelId} className="text-sm font-medium text-ink">
                      {t(`prefs.${key}` as TranslationKey)}
                    </p>
                    {hint ? (
                      <p id={hintId} className="mt-0.5 text-xs leading-5 text-moss">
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
                      <p role="alert" className="mt-1 text-xs leading-5 text-danger">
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

              return (
                <div
                  key={key}
                  className="flex items-start justify-between gap-4 py-3"
                >
                  <div className="min-w-0">
                    <p
                      id={labelId}
                      className="text-sm font-medium text-ink"
                    >
                      {t(`prefs.${key}` as TranslationKey)}
                      {pending ? (
                        <span className="ml-2 rounded-full border border-rule px-1.5 py-0.5 align-middle text-2xs font-semibold tracking-[0.08em] text-moss">
                          0.5.0
                        </span>
                      ) : null}
                    </p>
                    {hint ? (
                      <p
                        id={hintId}
                        className="mt-0.5 text-xs leading-5 text-moss"
                      >
                        {hint}
                      </p>
                    ) : null}
                    {error ? (
                      <p
                        role="alert"
                        className="mt-1 text-xs leading-5 text-danger"
                      >
                        {error}
                      </p>
                    ) : null}
                  </div>

                  {typeof PREFERENCE_DEFAULTS[key] === "boolean" ? (
                    <Switch
                      id={controlId(key)}
                      checked={value === true}
                      disabled={locked}
                      busy={busy}
                      labelledBy={labelId}
                      describedBy={describedBy}
                      onToggle={() => void commit(key, value !== true)}
                    />
                  ) : typeof PREFERENCE_DEFAULTS[key] === "number" ? (
                    <AutoLockInput
                      value={
                        typeof value === "number"
                          ? value
                          : Number(
                              PREFERENCE_DEFAULTS["system.auto_lock_minutes"],
                            )
                      }
                      disabled={locked}
                      labelledBy={labelId}
                      describedBy={describedBy}
                      onCommit={(next) => void commit(key, next)}
                    />
                  ) : (
                    <select
                      id={controlId(key)}
                      value={
                        typeof value === "string"
                          ? value
                          : String(PREFERENCE_DEFAULTS[key])
                      }
                      disabled={locked}
                      aria-labelledby={labelId}
                      aria-describedby={describedBy}
                      aria-busy={busy || undefined}
                      onChange={(event) =>
                        void commit(key, event.target.value)
                      }
                      className="rounded-control border border-rule bg-paper py-1.5 pr-6 pl-2 text-xs text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal disabled:cursor-not-allowed"
                    >
                      {(PREFERENCE_ENUM_OPTIONS[key] ?? []).map((option) => (
                        <option key={option} value={option}>
                          {t(`prefs.option.${option}` as TranslationKey)}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
          </div>

          {group.id === "privacy" && incognito ? (
            <p
              id={INCOGNITO_NOTE_ID}
              className="mt-2 border-l-2 border-signal pl-3 text-xs leading-5 text-moss"
            >
              {t("prefs.incognitoNote")}
            </p>
          ) : null}
        </fieldset>
      ))}
    </div>
  );
}

interface SwitchProps {
  id: string;
  checked: boolean;
  disabled?: boolean;
  busy?: boolean;
  labelledBy: string;
  describedBy?: string;
  onToggle: () => void;
}

/** A small accessible switch; no dependency needed for one control. */
function Switch({
  id,
  checked,
  disabled,
  busy,
  labelledBy,
  describedBy,
  onToggle,
}: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      aria-busy={busy || undefined}
      disabled={disabled}
      onClick={onToggle}
      className={[
        "relative mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
        "disabled:cursor-not-allowed",
        checked
          ? "border-signal bg-signal"
          : "border-edge bg-paper-sunk",
        disabled ? "opacity-50" : "",
      ].join(" ")}
    >
      <span
        aria-hidden="true"
        className={[
          "inline-block h-4 w-4 transform rounded-full transition-transform",
          checked
            ? "translate-x-6 bg-paper"
            : "translate-x-1 bg-moss",
        ].join(" ")}
      />
    </button>
  );
}

interface AutoLockInputProps {
  value: number;
  disabled?: boolean;
  labelledBy: string;
  describedBy?: string;
  onCommit: (next: number) => void;
}

function AutoLockInput({
  value,
  disabled,
  labelledBy,
  describedBy,
  onCommit,
}: AutoLockInputProps) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit() {
    const parsed = Number.parseInt(draft, 10);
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

  return (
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
      onBlur={commit}
      onKeyDown={handleKeyDown}
      className="block w-24 rounded-control border border-edge bg-paper-raised px-3 py-2 text-right text-sm text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-1 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-50"
    />
  );
}
