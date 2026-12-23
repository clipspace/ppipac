//Co-created by ai DeepSeek V4.1 Flash 1017

import {
  PREFERENCE_DEFAULTS,
  PREFERENCE_KEYS,
  type ChatKind,
  type PreferenceKey,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

import {
  messageMentionsSelf,
  type InAppNotifyMessage,
  type SelfMentionIdentity,
} from "@/lib/notification-level";

/**
 * Pure helpers for the per-user preference map. The server owns the values;
 * this module only normalizes what may be a stale cache or a partial response.
 */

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

/** Display order for the settings panel. Every key appears exactly once. */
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
  {
    id: "media",
    keys: ["media.auto_download", "media.save_to_device"],
  },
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
    keys: [
      "notifications.mode",
      "notifications.sound",
      "notifications.vibration",
    ],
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

/** Allowed values for the keys rendered as a select. Order is display order. */
export const PREFERENCE_ENUM_OPTIONS: Partial<
  Record<PreferenceKey, readonly string[]>
> = {
  "media.auto_download": ["never", "wifi", "always"],
  "notifications.mode": ["all", "mentions", "none"],
  "system.update_channel": ["stable", "beta"],
};

/** Bounds shared by the panel and the tests. */
export const AUTO_LOCK_MIN_MINUTES = 0;
export const AUTO_LOCK_MAX_MINUTES = 1440;
export const AUTO_LOCK_STEP_MINUTES = 5;

/** Toggles that have no meaning while privacy.incognito is on. */
const INCOGNITO_GATED_KEYS: readonly PreferenceKey[] = [
  "privacy.read_receipts",
  "privacy.whatsapp_read_receipts",
  "privacy.typing_indicators",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAcceptableValue(key: PreferenceKey, value: unknown): boolean {
  const fallback = PREFERENCE_DEFAULTS[key];
  if (typeof value !== typeof fallback) return false;
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "string") {
    // The custom emoji palette is JSON text whose default "no custom palette"
    // value is the empty string, so blank is a legitimate stored value there.
    if (key === "messaging.custom_emoji_palette") {
      return value.length === 0 || value.trim().length > 0;
    }
    return value.trim().length > 0;
  }
  return true;
}

/**
 * Starts from the defaults and keeps only known keys whose value has the same
 * primitive type as that key's default. Unknown keys, wrong types, `null` and
 * non-object payloads are dropped rather than thrown, because localStorage and
 * an older server cache are allowed to lag behind the current contract.
 */
export function mergePreferences(value: unknown): UserPreferences {
  const merged: UserPreferences = { ...PREFERENCE_DEFAULTS };
  if (!isRecord(value)) return merged;

  for (const key of PREFERENCE_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) continue;
    const candidate = value[key];
    if (!isAcceptableValue(key, candidate)) continue;
    merged[key] = candidate as PreferenceValue;
  }

  return merged;
}

/** True when `key` is a toggle that incognito mode has silenced. */
export function preferenceDisabledByIncognito(
  values: UserPreferences,
  key: PreferenceKey,
): boolean {
  return values["privacy.incognito"] === true && INCOGNITO_GATED_KEYS.includes(key);
}

/**
 * Case-insensitive `@username` lookup for `notifications.mode: "mentions"`.
 * The name must not continue into a longer word, so `@ann` does not match
 * `@anna`, and an email address does not count as a mention.
 */
export function mentionsUsername(
  text: string | null | undefined,
  username: string | null | undefined,
): boolean {
  if (!text || !username) return false;
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w@])@${escaped}(?![\\w])`, "i").test(text);
}

export interface InAppNotificationContext {
  username?: string | null;
  identity?: SelfMentionIdentity | null;
  chat?: { kind?: ChatKind | null } | null;
}

export type InAppNotificationContent = string | InAppNotifyMessage | null | undefined;

/**
 * Should an incoming message raise an in-app notification? Mirrors the server
 * side of `notifications.mode`, which gates ntfy push. `mentions` uses the
 * same shared self-mention rules as per-chat levels: direct chats always
 * count, and group messages must mention the account (aliases, structured
 * mention refs, `@all`/`@everyone`/`@here`/`@channel`, poll text included).
 * The legacy three-argument call `(values, text, username)` remains supported.
 */
export function shouldShowInAppNotification(
  values: UserPreferences,
  content: InAppNotificationContent,
  usernameOrContext: string | null | undefined | InAppNotificationContext,
  extraContext?: InAppNotificationContext,
): boolean {
  const mode = values["notifications.mode"];
  if (mode === "none") return false;
  if (mode !== "mentions") return true;

  const context: InAppNotificationContext =
    typeof usernameOrContext === "string" || usernameOrContext == null
      ? { ...extraContext, username: extraContext?.username ?? usernameOrContext ?? null }
      : { ...usernameOrContext, ...extraContext };
  if (context.chat?.kind === "direct") return true;

  const message: InAppNotifyMessage =
    content && typeof content === "object"
      ? content
      : { direction: "incoming", text: typeof content === "string" ? content : null };
  const identity: SelfMentionIdentity = {
    ...(context.identity ?? {}),
    username: context.identity?.username ?? context.username ?? null,
  };
  return messageMentionsSelf(identity, message);
}
