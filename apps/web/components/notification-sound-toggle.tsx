"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useCallback, useEffect, useState } from "react";
import type { PreferencePatch } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { api, isApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  playNotificationSound,
  primeNotificationSound,
} from "@/lib/notification-sound";
import {
  announcePreferencesChanged,
  usePreferences,
} from "@/lib/use-preferences";

/**
 * Mute toggle for the in-app notification blip. It writes the same
 * `notifications.sound` preference the rest of the app reads, so the choice
 * follows the account to the other clients; muted chats and
 * `notifications.mode` keep working on top of it.
 */
export function NotificationSoundToggle() {
  const preferences = usePreferences();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);

  const stored = preferences["notifications.sound"] === true;
  const enabled = optimistic ?? stored;

  // The shared cache resets to the defaults while it reloads; drop the local
  // value as soon as the reloaded map agrees with it.
  useEffect(() => {
    if (optimistic !== null && optimistic === stored) setOptimistic(null);
  }, [optimistic, stored]);

  const toggle = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const next = !enabled;
    setOptimistic(next);
    const patch: PreferencePatch = { "notifications.sound": next };
    try {
      await api.updatePreferences(patch);
      announcePreferencesChanged();
      if (next) {
        // The click is the gesture browsers need; make the promise concrete.
        primeNotificationSound();
      }
    } catch (cause) {
      setOptimistic(null);
      setError(
        isApiError(cause) ? cause.displayMessage : t("prefs.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }, [busy, enabled, t]);

  return (
    <div className="mt-3 flex flex-wrap items-start justify-between gap-4 border-t border-outline-variant pt-3 first:mt-0 first:border-t-0 first:pt-0">
      <div className="min-w-0">
        <p className="text-title-small text-on-surface">
          {t("settings.sound.toggle")}
        </p>
        <p className="mt-0.5 max-w-[52ch] text-body-small text-on-surface-variant">
          {t("settings.sound.hint")}
        </p>
        {error ? (
          <p role="alert" className="mt-1 text-body-small text-error">
            {error}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="quiet"
          size="sm"
          onClick={() => {
            primeNotificationSound();
            playNotificationSound();
          }}
        >
          {t("settings.sound.preview")}
        </Button>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-busy={busy || undefined}
          aria-label={t("settings.sound.toggle")}
          disabled={busy}
          onClick={() => void toggle()}
          className={[
            "relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 transition-colors after:absolute after:-inset-2 after:content-['']",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface",
            "disabled:cursor-not-allowed disabled:opacity-38",
            enabled
              ? "border-primary bg-primary"
              : "border-outline bg-surface-container-highest",
          ].join(" ")}
        >
          <span
            aria-hidden="true"
            className={[
              "pointer-events-none absolute top-1/2 -translate-y-1/2 transform rounded-full transition-[left,width,height,background-color] duration-[var(--md-sys-motion-duration-short4)] ease-[var(--md-sys-motion-easing-emphasized)]",
              enabled
                ? "left-[1.25rem] h-7 w-7 bg-on-primary"
                : "left-0.5 h-6 w-6 bg-outline",
            ].join(" ")}
          />
        </button>
      </div>
    </div>
  );
}
