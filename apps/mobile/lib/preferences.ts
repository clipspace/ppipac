//Co-created by ai DeepSeek V4.1 Flash 1017

/**
 * Per-user preference helpers.
 *
 * The server stores preferences as a flat map and always answers with the full
 * merged object, but an older server (or a hand-written fixture) may omit keys
 * or send a value of the wrong type. Everything here is pure so the merge and
 * the incognito gating can be tested without a renderer.
 */

import {
  isPreferencePending,
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type PreferenceKey,
  type PreferencePatch,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

export type PreferenceGroupId =
  | "privacy"
  | "archive"
  | "media"
  | "messaging"
  | "notifications"
  | "system";

export interface PreferenceGroup {
  id: PreferenceGroupId;
  keys: readonly PreferenceKey[];
}

/**
 * Every key appears exactly once. `preferences.test.ts` fails if the server
 * registry and this grouping drift apart, so adding a preference is a two-line
 * change here plus the translations.
 */
export const PREFERENCE_GROUPS: readonly PreferenceGroup[] = [
  {
    id: "privacy",
    keys: [
      "privacy.read_receipts",
      "privacy.whatsapp_read_receipts",
      "privacy.typing_indicators",
      "privacy.incognito",
    ],
  },
  {
    id: "archive",
    keys: [
      "archive.keep_deleted",
      "archive.keep_view_once",
      "archive.confirm_reveal",
    ],
  },
  { id: "media", keys: ["media.auto_download", "media.save_to_device"] },
  {
    id: "messaging",
    keys: [
      "messaging.send_voice_notes",
      "messaging.local_polls",
      "messaging.scheduler",
      "messaging.rules",
      "messaging.gen_z_mode",
      "messaging.custom_emoji_palette",
    ],
  },
  {
    id: "notifications",
    keys: ["notifications.mode", "notifications.sound", "notifications.vibration"],
  },
  {
    id: "system",
    keys: [
      "system.auto_lock_minutes",
      "system.auto_update",
      "system.update_channel",
    ],
  },
];

/** Values accepted by a `choice` control, in display order. */
export type PreferenceOptionValue =
  | "never"
  | "wifi"
  | "always"
  | "all"
  | "mentions"
  | "none"
  | "stable"
  | "beta";

export const PREFERENCE_OPTIONS: Partial<
  Record<PreferenceKey, readonly PreferenceOptionValue[]>
> = {
  "media.auto_download": ["never", "wifi", "always"],
  "notifications.mode": ["all", "mentions", "none"],
  "system.update_channel": ["stable", "beta"],
};

/** Keys that carry an explainer under the label. */
export type PreferenceHintKey =
  | "privacy.whatsapp_read_receipts"
  | "privacy.incognito"
  | "archive.keep_deleted"
  | "archive.keep_view_once"
  | "archive.confirm_reveal"
  | "media.auto_download"
  | "system.auto_lock_minutes";

const PREFERENCE_HINT_KEYS: readonly PreferenceHintKey[] = [
  "privacy.whatsapp_read_receipts",
  "privacy.incognito",
  "archive.keep_deleted",
  "archive.keep_view_once",
  "archive.confirm_reveal",
  "media.auto_download",
  "system.auto_lock_minutes",
];

export function hasPreferenceHint(key: PreferenceKey): key is PreferenceHintKey {
  return (PREFERENCE_HINT_KEYS as readonly string[]).includes(key);
}

export type PreferenceControl = "switch" | "choice" | "number" | "custom";

/**
 * The control the settings screen should draw for a key. A `custom` key is
 * edited by its own screen (the custom emoji palette lives in Preferences), so
 * the generic preference rows skip it instead of inventing a control.
 */
export function preferenceControl(key: PreferenceKey): PreferenceControl {
  if (key === "messaging.custom_emoji_palette") return "custom";
  const fallback = PREFERENCE_DEFAULTS[key];
  if (typeof fallback === "boolean") return "switch";
  if (typeof fallback === "number") return "number";
  return "choice";
}

/**
 * The media data-saver preferences are stored and validated by the server and
 * enforced by this client (auto-download gates and save-to-device), so they
 * must not render as disabled "future release" controls even though the
 * shared contract still lists them as pending for other clients.
 */
const MOBILE_ENFORCED_PREFS: readonly PreferenceKey[] = [
  "media.auto_download",
  "media.save_to_device",
];

/** Whether the settings screen should render this key as pending/locked. */
export function preferencePending(key: PreferenceKey): boolean {
  if (MOBILE_ENFORCED_PREFS.includes(key)) return false;
  return isPreferencePending(key);
}

/** The one-key patch a settings control sends; the server merges it flat. */
export function preferencePatch(
  key: PreferenceKey,
  value: PreferenceValue,
): PreferencePatch {
  return { [key]: value };
}

/**
 * Defaults overlaid with the known keys that arrived with the right runtime
 * type. Unknown keys are dropped, so a newer server cannot inject state into
 * the client, and `null`/arrays/strings where a boolean is expected fall back
 * to the default instead of throwing.
 */
export function mergePreferences(value: unknown): UserPreferences {
  const merged: UserPreferences = { ...PREFERENCE_DEFAULTS };
  if (!value || typeof value !== "object" || Array.isArray(value)) return merged;

  const record = value as Record<string, unknown>;
  for (const key of PREFERENCE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(record, key)) continue;
    const candidate = record[key];
    const fallback = PREFERENCE_DEFAULTS[key];
    if (typeof candidate !== typeof fallback) continue;
    if (typeof candidate === "number" && !Number.isFinite(candidate)) continue;
    if (typeof candidate === "string" && !candidate.trim()) continue;
    merged[key] = candidate as PreferenceValue;
  }
  return merged;
}

/** Incognito silences the signals that leak activity to the other side. */
const INCOGNITO_BLOCKED: readonly PreferenceKey[] = [
  "privacy.read_receipts",
  "privacy.typing_indicators",
];

/**
 * Whether a switch is forced off by incognito. The UI renders the switch as
 * disabled and keeps the stored value, so turning incognito off restores the
 * user's earlier choice instead of silently rewriting it.
 */
export function preferenceDisabledByIncognito(
  values: UserPreferences,
  key: PreferenceKey,
): boolean {
  return values["privacy.incognito"] === true && INCOGNITO_BLOCKED.includes(key);
}

/** The server accepts 0–1440 minutes; keep the stepper inside that range. */
export const AUTO_LOCK_MIN_MINUTES = 0;
export const AUTO_LOCK_MAX_MINUTES = 1440;

export function clampAutoLockMinutes(value: number): number {
  const fallback = PREFERENCE_DEFAULTS["system.auto_lock_minutes"];
  if (!Number.isFinite(value)) {
    return typeof fallback === "number" ? fallback : 15;
  }
  return Math.min(
    AUTO_LOCK_MAX_MINUTES,
    Math.max(AUTO_LOCK_MIN_MINUTES, Math.round(value)),
  );
}
