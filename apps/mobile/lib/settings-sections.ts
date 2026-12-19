/**
 * The settings index: one row per destination.
 *
 * The index is only a summary, so every value it prints must come from the
 * same state its section screen reads. Keeping the mapping here (and pure)
 * means a row cannot disagree with the screen it opens.
 *
 * Titles are English literals unless a translation key already existed for
 * that string; adding new translations is a separate change.
 */

import type { TranslationKey } from "./i18n";

export type SettingsSectionId =
  | "account"
  | "chats"
  | "appearance"
  | "notifications"
  | "preferences"
  | "automation"
  | "backup"
  | "feedback"
  | "experimental"
  | "device"
  | "danger";

export type SettingsGroupId = "personal" | "app" | "advanced";

export interface SettingsGroup {
  id: SettingsGroupId;
  title: string;
}

/** Beeper's three clusters: the person, the app, the plumbing. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { id: "personal", title: "Personal" },
  { id: "app", title: "App" },
  { id: "advanced", title: "Advanced" },
];

export interface SettingsSectionDefinition {
  id: SettingsSectionId;
  group: SettingsGroupId;
  /** English fallback and the index label when no translation exists. */
  title: string;
  titleKey?: TranslationKey;
}

/** One row per destination, in the order the index draws them. */
export const SETTINGS_SECTION_DEFINITIONS: readonly SettingsSectionDefinition[] = [
  {
    id: "account",
    group: "personal",
    title: "Account",
    titleKey: "settings.account",
  },
  { id: "chats", group: "personal", title: "Chats" },
  { id: "appearance", group: "app", title: "Appearance" },
  {
    id: "notifications",
    group: "app",
    title: "Notifications",
    titleKey: "prefs.group.notifications",
  },
  {
    id: "preferences",
    group: "app",
    title: "Preferences",
    titleKey: "settings.preferences.title",
  },
  { id: "automation", group: "app", title: "Automation" },
  { id: "backup", group: "app", title: "Backup" },
  { id: "feedback", group: "app", title: "Feedback" },
  { id: "experimental", group: "advanced", title: "Experimental", titleKey: "settings.experimental.title" },
  { id: "device", group: "advanced", title: "This device" },
  {
    id: "danger",
    group: "advanced",
    title: "Danger zone",
    titleKey: "settings.dangerTitle",
  },
];

export interface SettingsSectionState {
  /** `AuthStatus`; "locked" and "unlocked" are the two the index names. */
  accountStatus: string;
  storageMode: string | null;
  accountCount: number;
  appearanceName: string;
  /** `null` when the appearance mode pins its own palette. */
  paletteName: string | null;
  notificationsMode: "all" | "mentions" | "none" | null;
  incognito: boolean | null;
  scheduler: boolean | null;
  /** Device-local experimental toggle; absent on callers that do not read it. */
  experimentalInstagram?: boolean | null;
  version: string;
  build: number;
}

export interface SettingsSection {
  id: SettingsSectionId;
  title: string;
  value: string;
  group: SettingsGroupId;
}

/** Told apart from "no data yet" so a loading row never claims a value. */
const UNKNOWN = "—";

export function isSettingsSectionId(value: string): value is SettingsSectionId {
  return SETTINGS_SECTION_DEFINITIONS.some((entry) => entry.id === value);
}

export function settingsSection(
  id: SettingsSectionId,
): SettingsSectionDefinition {
  return (
    SETTINGS_SECTION_DEFINITIONS.find((entry) => entry.id === id) ??
    (SETTINGS_SECTION_DEFINITIONS[0] as SettingsSectionDefinition)
  );
}

export function sectionTitle(
  id: SettingsSectionId,
  translate?: (key: TranslationKey) => string,
): string {
  const definition = settingsSection(id);
  return translate && definition.titleKey
    ? translate(definition.titleKey)
    : definition.title;
}

function accountValue(state: SettingsSectionState): string {
  if (state.storageMode === "plain") return "Plain storage";
  if (state.accountStatus === "unlocked") return "Unlocked";
  if (state.accountStatus === "locked") return "Locked";
  return UNKNOWN;
}

function chatsValue(state: SettingsSectionState): string {
  if (state.accountCount <= 0) return "No accounts";
  if (state.accountCount === 1) return "1 account";
  return `${state.accountCount} accounts`;
}

function appearanceValue(state: SettingsSectionState): string {
  return state.paletteName
    ? `${state.appearanceName} · ${state.paletteName}`
    : state.appearanceName;
}

const NOTIFICATION_VALUES: Record<"all" | "mentions" | "none", string> = {
  all: "All",
  mentions: "Mentions only",
  none: "Muted",
};

function notificationsValue(state: SettingsSectionState): string {
  return state.notificationsMode
    ? NOTIFICATION_VALUES[state.notificationsMode]
    : UNKNOWN;
}

function preferencesValue(state: SettingsSectionState): string {
  if (state.incognito === null) return UNKNOWN;
  return state.incognito ? "Incognito on" : "Incognito off";
}

function automationValue(state: SettingsSectionState): string {
  if (state.scheduler === null) return UNKNOWN;
  return state.scheduler ? "Scheduler on" : "Scheduler off";
}

function experimentalValue(state: SettingsSectionState): string {
  return state.experimentalInstagram === true ? "On" : "Off";
}

/**
 * The export runs when the button is pressed; there is no schedule to name.
 * Say so instead of inventing a cadence the app never runs.
 */
function backupValue(): string {
  return "On demand";
}

function deviceValue(state: SettingsSectionState): string {
  return state.build > 0
    ? `${state.version} · build ${state.build}`
    : state.version;
}

function valueFor(
  id: SettingsSectionId,
  state: SettingsSectionState,
): string {
  switch (id) {
    case "account":
      return accountValue(state);
    case "chats":
      return chatsValue(state);
    case "appearance":
      return appearanceValue(state);
    case "notifications":
      return notificationsValue(state);
    case "preferences":
      return preferencesValue(state);
    case "automation":
      return automationValue(state);
    case "backup":
      return backupValue();
    case "experimental":
      return experimentalValue(state);
    case "feedback":
      return "Email the author";
    case "device":
      return deviceValue(state);
    case "danger":
      return "Log out";
  }
}

/**
 * The index rows. Titles go through `translate` when they have a key, so the
 * index and a section header cannot name the same destination differently.
 */
export function sections(
  state: SettingsSectionState,
  translate?: (key: TranslationKey) => string,
): SettingsSection[] {
  return SETTINGS_SECTION_DEFINITIONS.map((definition) => ({
    id: definition.id,
    title: sectionTitle(definition.id, translate),
    value: valueFor(definition.id, state),
    group: definition.group,
  }));
}
