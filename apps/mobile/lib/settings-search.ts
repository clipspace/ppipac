/**
 * Live search for the settings index.
 *
 * Pure and React Native free so it can be tested directly. A row matches when
 * every word in the query appears somewhere in its title, current value,
 * group/section name, the visible rows inside that section or its keyword
 * list; an empty query returns every row in its original order.
 */

import type { TranslationKey } from "./i18n";
import { translate } from "./i18n/locales";
import {
  SETTINGS_GROUPS,
  type SettingsGroupId,
  type SettingsSection,
  type SettingsSectionId,
} from "./settings-sections";

/**
 * One searchable row inside a settings section. Translated rows are stored as
 * their translation key so the search matches whatever the current locale
 * displays; rows whose component still has a hardcoded English literal are
 * stored as `{ label }`.
 */
export type SettingsRowSearchEntry =
  | TranslationKey
  | { readonly label: string };

/**
 * Every visible row/control inside each section, so searching "language" or
 * "Jazyk" finds Device even when the section title itself does not say it.
 * Keys are checked against `TranslationKey` at compile time.
 */
export const SECTION_ROW_KEYS: Record<
  SettingsSectionId,
  readonly SettingsRowSearchEntry[]
> = {
  account: [
    "auth.storageHeading",
    { label: "Plain storage" },
    { label: "Lock now" },
    { label: "Quick unlock" },
    { label: "Automatic unlock" },
    { label: "Quick PIN" },
    { label: "Turn off quick PIN" },
    { label: "Fingerprint unlock" },
    { label: "Face unlock" },
    { label: "Device PIN" },
  ],
  chats: [
    "chat.allAccounts",
    { label: "WhatsApp" },
    { label: "Sync" },
    { label: "Last sync" },
  ],
  appearance: [
    { label: "Colour palette" },
    { label: "Custom palette" },
    { label: "Colour scheme" },
    { label: "System" },
    { label: "Light" },
    { label: "Dark" },
    { label: "Chat wallpaper" },
    { label: "Remove wallpaper" },
    { label: "Avatar shape" },
    { label: "Circle" },
    { label: "Rounded" },
    { label: "Square" },
    { label: "Background for emoji-only messages" },
    "settings.appearance.customEmojiPalette",
    { label: "Gen Z mode" },
    { label: "Gen Z emoji memes" },
    { label: "Show the design picker again" },
    { label: "Reset to defaults" },
  ],
  notifications: [
    "prefs.group.notifications",
    "prefs.notifications.mode",
    "prefs.notifications.sound",
    "prefs.notifications.vibration",
  ],
  preferences: [
    "prefs.group.privacy",
    "prefs.group.archive",
    "prefs.group.media",
    "prefs.group.messaging",
    "prefs.privacy.read_receipts",
    "prefs.privacy.whatsapp_read_receipts",
    "prefs.privacy.typing_indicators",
    "prefs.privacy.incognito",
    "prefs.archive.keep_deleted",
    "prefs.archive.keep_view_once",
    "prefs.archive.confirm_reveal",
    "prefs.media.auto_download",
    "prefs.media.save_to_device",
    "prefs.messaging.send_voice_notes",
    "prefs.messaging.local_polls",
    "prefs.messaging.scheduler",
    "prefs.messaging.rules",
    "prefs.messaging.gen_z_mode",
  ],
  automation: [
    { label: "Rules" },
    { label: "Saved messages" },
    { label: "Scheduled messages" },
    { label: "Reminders" },
  ],
  backup: [
    "settings.backup.download",
    "backup.server.title",
    "settings.backupDrive.title",
    "settings.backupDrive.connect",
    "settings.backupDrive.reconnect",
    "settings.backupDrive.backUpNow",
    "settings.backupDrive.autoTitle",
    "settings.backupDrive.mediaTitle",
    "settings.backupDrive.offload.title",
    "settings.backupDrive.retentionTitle",
    "settings.backupDrive.restore.title",
  ],
  feedback: [
    { label: "Send feedback" },
    { label: "Email the author" },
    { label: "Your message" },
    { label: "Open mail app" },
    { label: "Copy message" },
  ],
  experimental: [
    "settings.experimental.instagram",
    "settings.experimental.toggle",
    "settings.experimental.openFeed",
    "settings.experimental.accounts",
    "settings.experimental.reconnect",
    "settings.experimental.feedSection",
    "settings.experimental.feedToggle",
    "settings.experimental.feedToggleHint",
    "settings.experimental.platforms",
    "settings.experimental.platformInstagram",
    "settings.experimental.platformTiktok",
    "settings.experimental.platformsHint",
    "settings.experimental.downloadPolicy",
    "settings.experimental.downloadPolicyHint",
    "settings.experimental.downloadOff",
    "settings.experimental.downloadWifi",
    "settings.experimental.downloadAlways",
    "settings.experimental.clearFeedCache",
    "settings.experimental.clearFeedCacheHint",
    "settings.experimental.openExperimentalFeed",
    "settings.experimental.openInstagramFeed",
    "settings.experimental.openTiktokChats",
    "settings.experimental.tiktokChatsHint",
  ],
  device: [
    "settings.language",
    "settings.interfaceLanguage",
    "prefs.group.system",
    "prefs.system.auto_lock_minutes",
    "prefs.system.auto_update",
    "prefs.system.update_channel",
    { label: "Haptics" },
    { label: "App icon" },
    { label: "Photos" },
    { label: "Pinch to zoom" },
    { label: "Diagnostics" },
    { label: "Last app error" },
    { label: "Server" },
    { label: "Updates" },
    { label: "Check for updates" },
    { label: "Download page" },
    { label: "Update details" },
  ],
  danger: [
    "settings.logOut",
    "settings.logoutTitle",
    { label: "Log out" },
  ],
};

/**
 * Extra words a destination answers to beyond its visible title/value/group
 * and the rows inside it. Kept in English like the rest of the settings copy;
 * section translation only changes what the index draws, not what the user can
 * search for.
 */
export const SETTINGS_SEARCH_KEYWORDS: Partial<
  Record<SettingsSectionId, readonly string[]>
> = {
  account: [
    "login",
    "lock",
    "locked",
    "unlocked",
    "unlock",
    "quick pin",
    "pin",
    "biometric",
    "biometrics",
    "fingerprint",
    "face",
    "storage",
    "plain",
    "encrypted",
    "password",
    "security",
    "sign out",
  ],
  chats: [
    "accounts",
    "whatsapp",
    "conversations",
    "messages",
    "inbox",
    "sync",
    "refresh",
    "reload",
  ],
  appearance: [
    "theme",
    "palette",
    "dark",
    "light",
    "system",
    "colours",
    "colors",
    "font",
    "wallpaper",
    "mode",
    "custom",
    "emoji",
    "emojis",
    "jumbo",
    "sticker",
    "stickers",
    "gen z",
    "meme",
    "memes",
    "reaction",
    "reactions",
    "avatar",
    "avatar shape",
    "shape",
    "circle",
    "rounded",
    "square",
    "onboarding",
    "design picker",
    "first-run",
    "reset",
    "yord",
    "beeper",
  ],
  notifications: [
    "alerts",
    "push",
    "sound",
    "muted",
    "mentions",
    "badges",
    "vibration",
    "vibrate",
    "notification level",
  ],
  preferences: [
    "privacy",
    "incognito",
    "media",
    "archive",
    "messaging",
    "scheduler",
    "save",
    "read receipts",
    "read receipt",
    "typing",
    "typing indicators",
    "deleted",
    "view-once",
    "view once",
    "reveal",
    "auto-download",
    "auto download",
    "save to device",
    "voice notes",
    "voice note",
    "polls",
    "poll",
    "rules",
    "automation rules",
    "gen z",
    "gen z mode",
  ],
  automation: [
    "scheduler",
    "schedule",
    "send later",
    "clock",
    "queue",
    "rules",
    "saved",
    "saved messages",
    "reminders",
    "remind",
  ],
  backup: [
    "export",
    "download",
    "restore",
    "data",
    "import",
    "backup",
    "plaintext",
    "json",
    "google",
    "google drive",
    "drive",
    "encrypted",
    "vault",
    "sync",
  ],
  feedback: [
    "email",
    "e-mail",
    "mail",
    "bug",
    "idea",
    "contact",
    "author",
    "report",
    "support",
    "jachym",
    "send feedback",
  ],
  experimental: [
    "experimental",
    "labs",
    "beta",
    "instagram",
    "tiktok",
    "inbox",
    "messages",
    "web",
    "feed",
    "reels",
    "media",
    "browse",
  ],
  device: [
    "version",
    "build",
    "about",
    "update",
    "updates",
    "ota",
    "apk",
    "download",
    "install",
    "phone",
    "device",
    "haptics",
    "haptic",
    "vibration",
    "vibrate",
    "language",
    "locale",
    "translation",
    "translations",
    "translate",
    "launcher",
    "pinch",
    "zoom",
    "photo",
    "photos",
    "image",
    "images",
    "diagnostics",
    "diagnostic",
    "crash",
    "error",
    "last error",
    "server",
    "address",
    "url",
    "auto lock",
    "autolock",
    "auto-lock",
    "idle",
    "automatic updates",
    "automatic update",
    "update channel",
  ],
  danger: ["logout", "log out", "sign out", "delete", "reset", "wipe"],
};

function groupTitle(group: SettingsGroupId): string {
  return SETTINGS_GROUPS.find((entry) => entry.id === group)?.title ?? group;
}

function rowSearchTexts(
  entry: SettingsRowSearchEntry,
  translateRow: (key: TranslationKey) => string,
): string[] {
  if (typeof entry !== "string") return [entry.label];
  const localized = translateRow(entry);
  const english = translate("en", entry);
  return localized === english ? [localized] : [localized, english];
}

function searchableText(
  row: SettingsSection,
  translateRow: (key: TranslationKey) => string,
): string {
  const keywords = SETTINGS_SEARCH_KEYWORDS[row.id] ?? [];
  const rowTexts = (SECTION_ROW_KEYS[row.id] ?? []).flatMap((entry) =>
    rowSearchTexts(entry, translateRow),
  );
  return [
    row.title,
    row.value,
    row.group,
    groupTitle(row.group),
    ...rowTexts,
    ...keywords,
  ]
    .join(" ")
    .toLowerCase();
}

/** Every whitespace-separated term, lowercased; empty for a blank query. */
export function settingsSearchTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/**
 * Whether every token appears as a whole word in the section title. Used only
 * for ordering, so e.g. "device" puts This device above Preferences' "Save to
 * device" row without letting "app" promote "Appearance" over "Chats".
 */
function titleMatches(section: SettingsSection, tokens: string[]): boolean {
  const words = section.title
    .toLowerCase()
    .split(/[\s.,;:!?()\[\]{}\/–—-]+/)
    .filter(Boolean);
  return tokens.every((token) => words.includes(token));
}

/**
 * Rows whose title, value, group name, section rows or keywords contain every
 * query term. Title matches are ordered first; ties keep the original order.
 */
export function filterSettingsSections(
  rows: readonly SettingsSection[],
  query: string,
  translateRow?: (key: TranslationKey) => string,
): SettingsSection[] {
  const tokens = settingsSearchTokens(query);
  if (tokens.length === 0) return [...rows];
  const t = translateRow ?? ((key: TranslationKey) => translate("en", key));
  return rows
    .map((row, index) => {
      const haystack = searchableText(row, t);
      const matches = tokens.every((token) => haystack.includes(token));
      return {
        row,
        index,
        priority: matches && titleMatches(row, tokens) ? 0 : 1,
        matches,
      };
    })
    .filter((entry) => entry.matches)
    .sort((a, b) => a.priority - b.priority || a.index - b.index)
    .map((entry) => entry.row);
}
