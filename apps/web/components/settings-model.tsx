import type { TranslationKey, TranslationParams } from "@/lib/i18n";

/**
 * Pure web settings catalogue + navigation/search helpers.
 *
 * Mirrors apps/mobile/lib/settings-sections.ts and settings-search.ts so the
 * native index, section screens and deep links share one mapping. Kept free of
 * React so it can be unit-tested in the node vitest environment.
 */

export type SettingsSectionId =
  | "account"
  | "security"
  | "chats"
  | "appearance"
  | "notifications"
  | "preferences"
  | "automation"
  | "backup"
  | "feedback"
  | "language"
  | "instance"
  | "legal"
  | "danger";

export type SettingsGroupId = "personal" | "app" | "advanced";

export type SettingsIconName =
  | "user"
  | "shield"
  | "chat"
  | "eye"
  | "bell"
  | "settings"
  | "clock"
  | "download"
  | "send"
  | "device"
  | "file"
  | "alert";

export interface SettingsGroupMeta {
  id: SettingsGroupId;
  titleKey: TranslationKey;
}

export const SETTINGS_GROUPS_META: readonly SettingsGroupMeta[] = [
  { id: "personal", titleKey: "settings.group.personal" },
  { id: "app", titleKey: "settings.group.app" },
  { id: "advanced", titleKey: "settings.group.advanced" },
];

export interface SettingsSectionMeta {
  id: SettingsSectionId;
  group: SettingsGroupId;
  titleKey: TranslationKey;
  /** Existing heading id kept so old in-page anchors still resolve. */
  titleId: string;
  icon: SettingsIconName;
  keywords: readonly string[];
  danger?: boolean;
  bodyClassName?: string;
}

export const SETTINGS_SECTION_META: readonly SettingsSectionMeta[] = [
  {
    id: "account",
    group: "personal",
    titleKey: "settings.section.account.title",
    titleId: "account-settings-title",
    icon: "user",
    keywords: [
      "account",
      "profile",
      "display name",
      "username",
      "login",
      "storage",
      "created",
      "account id",
      "session",
    ],
  },
  {
    id: "security",
    group: "personal",
    titleKey: "settings.section.security.title",
    titleId: "security-settings-title",
    icon: "shield",
    keywords: [
      "security",
      "password",
      "pin",
      "vault",
      "lock",
      "lock now",
      "encryption",
      "storage mode",
      "plain",
      "encrypted",
      "auto-lock",
    ],
  },
  {
    id: "chats",
    group: "personal",
    titleKey: "settings.section.chats.title",
    titleId: "chats-sync-settings-title",
    icon: "chat",
    keywords: [
      "chats",
      "sync",
      "sync now",
      "last sync",
      "whatsapp",
      "accounts",
      "all accounts",
      "sources",
      "connections",
      "linked",
    ],
  },
  {
    id: "appearance",
    group: "app",
    titleKey: "settings.section.appearance.title",
    titleId: "appearance-settings-title",
    icon: "eye",
    bodyClassName: "px-1 pb-1 pt-1",
    keywords: [
      "appearance",
      "theme",
      "look",
      "palette",
      "colour",
      "color",
      "scheme",
      "light",
      "dark",
      "wallpaper",
      "avatar",
      "emoji",
      "gen z",
      "gen z mode",
      "gen z emoji memes",
      "custom emoji",
      "yord",
    ],
  },
  {
    id: "notifications",
    group: "app",
    titleKey: "settings.section.notifications.title",
    titleId: "sound-settings-title",
    icon: "bell",
    keywords: [
      "notifications",
      "sound",
      "mute",
      "blip",
      "alert",
      "vibration",
      "notification mode",
    ],
  },
  {
    id: "preferences",
    group: "app",
    titleKey: "settings.section.preferences.title",
    titleId: "preferences-settings-title",
    icon: "settings",
    bodyClassName: "px-1 pb-1 pt-1",
    keywords: [
      "preferences",
      "privacy",
      "read receipts",
      "typing indicators",
      "incognito",
      "archive",
      "media",
      "auto-download",
      "save to device",
      "messaging",
      "voice notes",
      "polls",
      "scheduler",
      "rules",
      "system",
      "auto-lock",
      "update channel",
    ],
  },
  {
    id: "automation",
    group: "app",
    titleKey: "settings.section.automation.title",
    titleId: "automation-settings-title",
    icon: "clock",
    keywords: [
      "automation",
      "rules",
      "filters",
      "saved messages",
      "saved",
      "scheduled",
      "scheduled messages",
      "reminders",
    ],
  },
  {
    id: "backup",
    group: "app",
    titleKey: "settings.section.backup.title",
    titleId: "backup-settings-title",
    icon: "download",
    keywords: [
      "backup",
      "export",
      "download",
      "json",
      "encrypted",
      "google drive",
      "drive",
      "restore",
      "offload",
      "server backup",
    ],
  },
  {
    id: "feedback",
    group: "app",
    titleKey: "settings.section.feedback.title",
    titleId: "feedback-settings-title",
    icon: "send",
    keywords: [
      "feedback",
      "send feedback",
      "bug",
      "idea",
      "email",
      "contact",
      "author",
      "translation",
    ],
  },
  {
    id: "language",
    group: "advanced",
    titleKey: "settings.section.language.title",
    titleId: "language-settings-title",
    icon: "device",
    keywords: [
      "language",
      "locale",
      "translation",
      "translate",
      "interface language",
      "device",
      "about",
      "version",
    ],
  },
  {
    id: "instance",
    group: "advanced",
    titleKey: "settings.section.instance.title",
    titleId: "instance-section-title",
    icon: "settings",
    keywords: [
      "instance",
      "server",
      "owner",
      "registration",
      "max users",
      "public domain",
    ],
  },
  {
    id: "legal",
    group: "advanced",
    titleKey: "settings.section.legal.title",
    titleId: "legal-settings-title",
    icon: "file",
    keywords: [
      "legal",
      "privacy policy",
      "terms",
      "source",
      "license",
      "imprint",
    ],
  },
  {
    id: "danger",
    group: "advanced",
    titleKey: "settings.section.danger.title",
    titleId: "danger-settings-title",
    icon: "alert",
    danger: true,
    keywords: ["danger", "log out", "logout", "sign out", "leave", "session"],
  },
];

export const SETTINGS_SECTION_IDS: readonly SettingsSectionId[] =
  SETTINGS_SECTION_META.map((section) => section.id);

export function isSettingsSectionId(
  value: string,
): value is SettingsSectionId {
  return SETTINGS_SECTION_META.some((section) => section.id === value);
}

export function settingsSectionMeta(
  id: SettingsSectionId,
): SettingsSectionMeta {
  return (
    SETTINGS_SECTION_META.find((section) => section.id === id) ??
    SETTINGS_SECTION_META[0]!
  );
}

export function settingsSectionTitle(
  id: SettingsSectionId,
  t: (key: TranslationKey, params?: TranslationParams) => string,
): string {
  return t(settingsSectionMeta(id).titleKey);
}

export function settingsSectionHref(id: SettingsSectionId): string {
  return `/app/settings/${id}`;
}

/** Old in-page anchors and direct ids all resolve to a section route. */
export const SETTINGS_HASH_TO_SECTION: Readonly<
  Record<string, SettingsSectionId>
> = {
  "account-settings-title": "account",
  "security-settings-title": "security",
  "secret-settings-title": "security",
  "storage-settings-title": "security",
  "vault-settings-title": "security",
  "chats-sync-settings-title": "chats",
  "sources-settings-title": "chats",
  "appearance-settings-title": "appearance",
  "sound-settings-title": "notifications",
  "notifications-settings-title": "notifications",
  "preferences-settings-title": "preferences",
  "automation-settings-title": "automation",
  "backup-settings-title": "backup",
  "export-settings-title": "backup",
  "drive-backup-settings-title": "backup",
  "feedback-settings-title": "feedback",
  "language-settings-title": "language",
  "instance-settings-title": "instance",
  "legal-settings-title": "legal",
  "danger-settings-title": "danger",
  "settings-section-account": "account",
  "settings-section-security": "security",
  "settings-section-chats": "chats",
  "settings-section-appearance": "appearance",
  "settings-section-notifications": "notifications",
  "settings-section-preferences": "preferences",
  "settings-section-automation": "automation",
  "settings-section-backup": "backup",
  "settings-section-feedback": "feedback",
  "settings-section-language": "language",
  "settings-section-instance": "instance",
  "settings-section-legal": "legal",
  "settings-section-danger": "danger",
};

export function settingsSectionFromHash(
  hash: string,
): SettingsSectionId | null {
  const cleaned = decodeURIComponent(hash.replace(/^#/, "")).trim();
  if (!cleaned) return null;
  if (Object.prototype.hasOwnProperty.call(SETTINGS_HASH_TO_SECTION, cleaned)) {
    return SETTINGS_HASH_TO_SECTION[cleaned]!;
  }
  return isSettingsSectionId(cleaned) ? cleaned : null;
}

export interface SettingsIndexState {
  storageMode: string | null;
  locked: boolean;
  accountCount: number;
  appearanceName: string;
  paletteName?: string | null;
  notificationsMode: "all" | "mentions" | "none" | null;
  incognito: boolean | null;
  scheduler: boolean | null;
  localeName?: string | null;
}

const NOTIFICATION_VALUE_KEYS: Record<
  "all" | "mentions" | "none",
  TranslationKey
> = {
  all: "settings.value.notificationsAll",
  mentions: "settings.value.mentionsOnly",
  none: "settings.value.muted",
};

/** One-line index value for a section, mirroring mobile SettingsRow values. */
export function settingsSectionValue(
  id: SettingsSectionId,
  state: SettingsIndexState,
  t: (key: TranslationKey, params?: TranslationParams) => string,
): string | undefined {
  switch (id) {
    case "account":
      if (state.storageMode === "plain") {
        return t("settings.value.plainStorage");
      }
      return t(state.locked ? "settings.value.locked" : "settings.value.unlocked");
    case "security":
      return t(state.locked ? "settings.value.locked" : "settings.value.unlocked");
    case "chats":
      if (state.accountCount <= 0) return t("settings.value.noAccounts");
      if (state.accountCount === 1) return t("settings.value.oneAccount");
      return t("settings.value.accounts", { count: state.accountCount });
    case "appearance":
      return state.paletteName
        ? `${state.appearanceName} · ${state.paletteName}`
        : state.appearanceName;
    case "notifications":
      return state.notificationsMode
        ? t(NOTIFICATION_VALUE_KEYS[state.notificationsMode])
        : undefined;
    case "preferences":
      if (state.incognito === null) return undefined;
      return t(
        state.incognito
          ? "settings.value.incognitoOn"
          : "settings.value.incognitoOff",
      );
    case "automation":
      if (state.scheduler === null) return undefined;
      return t(
        state.scheduler
          ? "settings.value.schedulerOn"
          : "settings.value.schedulerOff",
      );
    case "backup":
      return t("settings.value.onDemand");
    case "language":
      return state.localeName ?? undefined;
    case "feedback":
    case "instance":
    case "legal":
    case "danger":
      return undefined;
  }
}

export function normalizeSettingsSearch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function settingsSearchTokens(query: string): string[] {
  return normalizeSettingsSearch(query).split(/\s+/).filter(Boolean);
}

export interface SettingsIndexRow {
  meta: SettingsSectionMeta;
  title: string;
  value?: string;
}

export interface SettingsIndexGroup {
  group: SettingsGroupMeta;
  title: string;
  rows: SettingsIndexRow[];
}

export function settingsRowMatches(
  row: SettingsIndexRow,
  groupTitle: string,
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return true;
  const haystack = normalizeSettingsSearch(
    [
      row.title,
      row.value ?? "",
      row.meta.id,
      row.meta.keywords.join(" "),
      groupTitle,
    ].join(" "),
  );
  return tokens.every((token) => haystack.includes(token));
}

/** Filter index rows by title, value, group or keywords, keeping group order. */
export function filterSettingsIndexGroups(
  groups: readonly SettingsIndexGroup[],
  query: string,
): SettingsIndexGroup[] {
  const tokens = settingsSearchTokens(query);
  if (tokens.length === 0) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      rows: group.rows.filter((row) =>
        settingsRowMatches(row, group.title, tokens),
      ),
    }))
    .filter((group) => group.rows.length > 0);
}

/** Build the grouped index for the sections available to this account. */
export function buildSettingsIndexGroups(
  rows: readonly SettingsIndexRow[],
  t: (key: TranslationKey, params?: TranslationParams) => string,
): SettingsIndexGroup[] {
  const order = new Map<SettingsSectionMeta["id"], number>(
    SETTINGS_SECTION_IDS.map((id, index) => [id, index]),
  );
  const sorted = [...rows].sort(
    (a, b) =>
      (order.get(a.meta.id) ?? 0) - (order.get(b.meta.id) ?? 0),
  );
  return SETTINGS_GROUPS_META.map((group) => ({
    group,
    title: t(group.titleKey),
    rows: sorted.filter((row) => row.meta.group === group.id),
  })).filter((group) => group.rows.length > 0);
}
