/**
 * Live search for the settings index.
 *
 * Pure and React Native free so it can be tested directly. A row matches when
 * every word in the query appears somewhere in its title, current value,
 * group/section name or keyword list; an empty query returns every row in its
 * original order.
 */

import {
  SETTINGS_GROUPS,
  type SettingsGroupId,
  type SettingsSection,
  type SettingsSectionId,
} from "./settings-sections";

/**
 * Extra words a destination answers to beyond its visible title/value/group.
 * Kept in English like the rest of the settings copy; section translation only
 * changes what the index draws, not what the user can search for.
 */
export const SETTINGS_SEARCH_KEYWORDS: Partial<
  Record<SettingsSectionId, readonly string[]>
> = {
  account: [
    "login",
    "lock",
    "locked",
    "unlocked",
    "storage",
    "plain",
    "encrypted",
    "password",
    "security",
    "sign out",
  ],
  chats: ["accounts", "whatsapp", "conversations", "messages", "inbox"],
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
  ],
  notifications: ["alerts", "push", "sound", "muted", "mentions", "badges"],
  preferences: [
    "privacy",
    "incognito",
    "media",
    "archive",
    "auto lock",
    "autolock",
    "messaging",
    "scheduler",
    "save",
  ],
  automation: ["scheduler", "schedule", "send later", "clock", "queue"],
  backup: ["export", "download", "restore", "data", "import"],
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
    "phone",
    "haptics",
    "haptic",
    "vibration",
    "vibrate",
  ],
  danger: ["logout", "log out", "sign out", "delete", "reset", "wipe"],
};

function groupTitle(group: SettingsGroupId): string {
  return SETTINGS_GROUPS.find((entry) => entry.id === group)?.title ?? group;
}

function searchableText(row: SettingsSection): string {
  const keywords = SETTINGS_SEARCH_KEYWORDS[row.id] ?? [];
  return [
    row.title,
    row.value,
    row.group,
    groupTitle(row.group),
    ...keywords,
  ]
    .join(" ")
    .toLowerCase();
}

/** Every whitespace-separated term, lowercased; empty for a blank query. */
export function settingsSearchTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** Rows whose title, value, group name or keywords contain every query term. */
export function filterSettingsSections(
  rows: readonly SettingsSection[],
  query: string,
): SettingsSection[] {
  const tokens = settingsSearchTokens(query);
  if (tokens.length === 0) return [...rows];
  return rows.filter((row) => {
    const haystack = searchableText(row);
    return tokens.every((token) => haystack.includes(token));
  });
}
