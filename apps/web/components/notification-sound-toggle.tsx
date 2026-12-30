"use client";
//Co-created by ai DeepSeek V4.1 Flash 1017

import { useCallback, useEffect, useId, useState } from "react";
import type { PreferencePatch } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { PlayIcon } from "@/components/ui/icons";
import { Switch } from "@/components/ui/switch";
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
  const labelId = useId();
  const hintId = useId();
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
    <div className="mt-3 flex flex-wrap items-start justify-between gap-3 border-t border-rule pt-3 first:mt-0 first:border-t-0 first:pt-0">
      <div className="min-w-0 flex-1">
        <p
          id={labelId}
          className="text-[0.9375rem] leading-snug font-medium text-ink"
        >
          {t("settings.sound.toggle")}
        </p>
        <p
          id={hintId}
          className="mt-0.5 max-w-[52ch] text-meta leading-[1.125rem] text-moss"
        >
          {t("settings.sound.hint")}
        </p>
        {error ? (
          <p
            role="alert"
            className="yord-notice yord-notice-danger mt-2"
          >
            {error}
          </p>
        ) : null}
      </div>

      <div
        className="flex shrink-0 items-center gap-1.5"
        aria-busy={busy || undefined}
      >
        <Button
          variant="quiet"
          size="sm"
          onClick={() => {
            primeNotificationSound();
            playNotificationSound();
          }}
        >
          <PlayIcon className="h-3.5 w-3.5" />
          {t("settings.sound.preview")}
        </Button>
        <Switch
          checked={enabled}
          onCheckedChange={() => void toggle()}
          disabled={busy}
          labelledBy={labelId}
          describedBy={hintId}
        />
      </div>
    </div>
  );
}
