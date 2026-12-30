"use client";

import { useEffect, useId, useState } from "react";

import { Switch } from "@/components/ui/switch";
import { api, isApiError } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import {
  announcePreferencesChanged,
  usePreferences,
} from "@/lib/use-preferences";

/**
 * Gen Z quick picks, mirroring mobile `lib/gen-z-emoji.ts`. Kept local because
 * the web reaction picker does not own a shared Gen Z emoji module yet.
 */
export const GEN_Z_QUICK_EMOJI = Object.freeze([
  "💀",
  "😭",
  "🔥",
  "💅",
  "🥀",
  "🤭",
]);

const GEN_Z_MEMES_KEY = "ppipac.genZEmojiMemes.v1";
const GEN_Z_MEMES_EVENT = "ppipac:genz-memes";

function readMemes(): boolean {
  try {
    return window.localStorage.getItem(GEN_Z_MEMES_KEY) !== "0";
  } catch {
    return true;
  }
}

function writeMemes(enabled: boolean): void {
  try {
    window.localStorage.setItem(GEN_Z_MEMES_KEY, enabled ? "1" : "0");
  } catch {
    // Device-local preference only; the live state still applies.
  }
  window.dispatchEvent(
    new CustomEvent<boolean>(GEN_Z_MEMES_EVENT, { detail: enabled }),
  );
}

const GENZ_RUNTIME_CSS = `
html[data-genz-mode="on"][data-genz-memes="on"] .msg-group.msg-emoji-only {
  background: transparent;
  border-color: transparent;
  padding: 2px 0;
}
html[data-genz-mode="on"][data-genz-memes="on"] .msg-group.msg-emoji-only .message-body {
  font-size: clamp(2.6rem, 9vw, 4.25rem);
  line-height: 1.05;
  letter-spacing: 0;
}
html[data-genz-mode="on"][data-genz-memes="on"] .msg-group.msg-emoji-only .msg-meta,
html[data-genz-mode="on"][data-genz-memes="on"] .msg-group.msg-emoji-only .msg-foot {
  color: var(--color-moss);
}
/* Gen Z mode lives under Appearance on mobile; keep one switch on web too. */
.settings-preferences-panel .yord-row:has(#pref-messaging-gen_z_mode-label) {
  display: none !important;
}
`;

/**
 * Consumes `messaging.gen_z_mode` (previously a silent no-op on web) and marks
 * the root so the single-emoji meme treatment reacts live. Mounted once in the
 * control room so every authenticated surface sees the same attribute.
 */
export function GenZModeRuntime() {
  const preferences = usePreferences();
  const enabled = preferences["messaging.gen_z_mode"] === true;
  const [memes, setMemes] = useState(true);

  useEffect(() => {
    setMemes(readMemes());
    const onStorage = (event: StorageEvent) => {
      if (event.key === GEN_Z_MEMES_KEY || event.key === null) {
        setMemes(readMemes());
      }
    };
    const onCustom = (event: Event) => {
      setMemes(Boolean((event as CustomEvent<boolean>).detail));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(GEN_Z_MEMES_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(GEN_Z_MEMES_EVENT, onCustom);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (enabled) root.dataset.genZMode = "on";
    else delete root.dataset.genZMode;
    if (enabled && memes) root.dataset.genzMemes = "on";
    else delete root.dataset.genzMemes;
    return () => {
      delete root.dataset.genZMode;
      delete root.dataset.genzMemes;
    };
  }, [enabled, memes]);

  return <style>{GENZ_RUNTIME_CSS}</style>;
}

/**
 * Gen Z controls in the Appearance cluster: the mode switch writes the shared
 * server preference (and announces it so the runtime updates immediately);
 * the single-emoji meme switch is device-local like mobile's kv record.
 */
export function SettingsGenZControls() {
  const { t } = useI18n();
  const preferences = usePreferences();
  const modeLabelId = useId();
  const modeHintId = useId();
  const memesLabelId = useId();
  const memesHintId = useId();
  const memesA11yId = useId();
  const [memes, setMemes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<boolean | null>(null);

  const stored = preferences["messaging.gen_z_mode"] === true;
  const modeOn = optimistic ?? stored;

  useEffect(() => {
    setMemes(readMemes());
    const onStorage = (event: StorageEvent) => {
      if (event.key === GEN_Z_MEMES_KEY || event.key === null) {
        setMemes(readMemes());
      }
    };
    const onCustom = (event: Event) => {
      setMemes(Boolean((event as CustomEvent<boolean>).detail));
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(GEN_Z_MEMES_EVENT, onCustom);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(GEN_Z_MEMES_EVENT, onCustom);
    };
  }, []);

  useEffect(() => {
    if (optimistic !== null && optimistic === stored) setOptimistic(null);
  }, [optimistic, stored]);

  async function toggleMode(next: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setOptimistic(next);
    try {
      await api.updatePreferences({ "messaging.gen_z_mode": next });
      announcePreferencesChanged();
    } catch (cause) {
      setOptimistic(null);
      setError(
        isApiError(cause) ? cause.displayMessage : t("prefs.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  function toggleMemes(next: boolean) {
    setMemes(next);
    writeMemes(next);
  }

  return (
    <div className="yord-row-list">
      <div className="yord-row min-h-14" aria-busy={busy || undefined}>
        <div className="yord-row-copy min-w-0">
          <p id={modeLabelId} className="yord-row-title font-medium">
            {t("settings.appearance.genZMode")}
          </p>
          <p id={modeHintId} className="yord-row-subtitle mt-0.5">
            {t("settings.appearance.genZModeHint", {
              emojis: GEN_Z_QUICK_EMOJI.join(" "),
            })}
          </p>
          {error ? (
            <p
              role="alert"
              className="mt-1 text-micro leading-[0.95rem] text-danger"
            >
              {error}
            </p>
          ) : null}
        </div>
        <Switch
          checked={modeOn}
          onCheckedChange={(next) => void toggleMode(next)}
          disabled={busy}
          labelledBy={modeLabelId}
          describedBy={modeHintId}
        />
      </div>

      <div className="yord-row min-h-14">
        <div className="yord-row-copy min-w-0">
          <p id={memesLabelId} className="yord-row-title font-medium">
            {t("settings.appearance.genZEmojiMemes")}
          </p>
          <p id={memesHintId} className="yord-row-subtitle mt-0.5">
            {t(
              memes
                ? "settings.appearance.genZEmojiMemesEnabledHint"
                : "settings.appearance.genZEmojiMemesDisabledHint",
            )}
          </p>
          <span id={memesA11yId} className="sr-only">
            {t("settings.appearance.genZEmojiMemesA11yHint")}
          </span>
        </div>
        <Switch
          checked={memes}
          onCheckedChange={toggleMemes}
          labelledBy={memesLabelId}
          describedBy={`${memesHintId} ${memesA11yId}`}
        />
      </div>
    </div>
  );
}
