/**
 * The settings index: one row per destination.
 *
 * The index is only a summary, so every value it prints must come from the
 * same state its section screen reads. Keeping the mapping here (and pure)
 * means a row cannot disagree with the screen it opens.
 *
 * Titles and values are translation keys with English fallbacks, so the index
 * and every section header name the same destination in the active language.
 */

type Translate = (key: TranslationKey, params?: TranslationParams) => string;

function translateEnglishDefault(key: TranslationKey, params?: TranslationParams): string {
  return translateEnglish("en", key, params);
}

import type { TranslationKey, TranslationParams } from "./i18n";
import type { SchemePreference } from "./scheme";
import { translate as translateEnglish } from "./i18n/locales";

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
  titleKey: TranslationKey;
}

/** Three clusters: the person, the app, the plumbing. */
export const SETTINGS_GROUPS: readonly SettingsGroup[] = [
  { id: "personal", title: "Personal", titleKey: "settings.group.personal" },
  { id: "app", title: "App", titleKey: "settings.group.app" },
  { id: "advanced", title: "Advanced", titleKey: "settings.group.advanced" },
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
  {
    id: "chats",
    group: "personal",
    title: "Chats",
    titleKey: "settings.section.chats.title",
  },
  {
    id: "appearance",
    group: "app",
    title: "Appearance",
    titleKey: "settings.section.appearance.title",
  },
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
  {
    id: "automation",
    group: "app",
    title: "Automation",
    titleKey: "settings.section.automation.title",
  },
  {
    id: "backup",
    group: "app",
    title: "Backup",
    titleKey: "settings.section.backup.title",
  },
  {
    id: "feedback",
    group: "app",
    title: "Feedback",
    titleKey: "settings.section.feedback.title",
  },
  { id: "experimental", group: "advanced", title: "Experimental", titleKey: "settings.experimental.title" },
  {
    id: "device",
    group: "advanced",
    title: "This device",
    titleKey: "settings.section.device.title",
  },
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
  /** Device color scheme preference: system | light | dark. */
  schemePreference: SchemePreference;
  notificationsMode: "all" | "mentions" | "none" | null;
  incognito: boolean | null;
  scheduler: boolean | null;
  /** Device-local experimental toggles; absent on callers that do not read them. */
  experimentalInstagram?: boolean | null;
  experimentalFeed?: boolean | null;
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
  translate?: Translate,
): string {
  const definition = settingsSection(id);
  return translate && definition.titleKey
    ? translate(definition.titleKey)
    : definition.title;
}

function accountValue(state: SettingsSectionState, translate: Translate): string {
  if (state.storageMode === "plain") return translate("settings.value.plainStorage");
  if (state.accountStatus === "unlocked") return translate("settings.value.unlocked");
  if (state.accountStatus === "locked") return translate("settings.value.locked");
  return UNKNOWN;
}

function chatsValue(state: SettingsSectionState, translate: Translate): string {
  if (state.accountCount <= 0) return translate("settings.value.noAccounts");
  if (state.accountCount === 1) return translate("settings.value.oneAccount");
  return translate("settings.value.accounts", { count: state.accountCount });
}

const SCHEME_VALUE_KEYS: Record<SchemePreference, TranslationKey> = {
  system: "settings.appearance.schemeSystem",
  light: "settings.appearance.schemeLight",
  dark: "settings.appearance.schemeDark",
};

function appearanceValue(
  state: SettingsSectionState,
  translate: Translate,
): string {
  return translate(SCHEME_VALUE_KEYS[state.schemePreference] ?? SCHEME_VALUE_KEYS.system);
}

const NOTIFICATION_VALUES: Record<
  "all" | "mentions" | "none",
  TranslationKey
> = {
  all: "settings.value.notificationsAll",
  mentions: "settings.value.mentionsOnly",
  none: "settings.value.muted",
};

function notificationsValue(
  state: SettingsSectionState,
  translate: Translate,
): string {
  return state.notificationsMode
    ? translate(NOTIFICATION_VALUES[state.notificationsMode])
    : UNKNOWN;
}

function preferencesValue(state: SettingsSectionState, translate: Translate): string {
  if (state.incognito === null) return UNKNOWN;
  return translate(
    state.incognito ? "settings.value.incognitoOn" : "settings.value.incognitoOff",
  );
}

function automationValue(state: SettingsSectionState, translate: Translate): string {
  if (state.scheduler === null) return UNKNOWN;
  return translate(
    state.scheduler ? "settings.value.schedulerOn" : "settings.value.schedulerOff",
  );
}

function experimentalValue(state: SettingsSectionState, translate: Translate): string {
  const on =
    state.experimentalFeed === true || state.experimentalInstagram === true;
  return translate(on ? "settings.value.on" : "settings.value.off");
}

/**
 * The export runs when the button is pressed; there is no schedule to name.
 * Say so instead of inventing a cadence the app never runs.
 */
function backupValue(translate: Translate): string {
  return translate("settings.value.onDemand");
}

function deviceValue(state: SettingsSectionState, translate: Translate): string {
  return state.build > 0
    ? translate("settings.value.deviceBuild", {
        version: state.version,
        build: state.build,
      })
    : state.version;
}

function valueFor(
  id: SettingsSectionId,
  state: SettingsSectionState,
  translate: Translate,
): string {
  switch (id) {
    case "account":
      return accountValue(state, translate);
    case "chats":
      return chatsValue(state, translate);
    case "appearance":
      return appearanceValue(state, translate);
    case "notifications":
      return notificationsValue(state, translate);
    case "preferences":
      return preferencesValue(state, translate);
    case "automation":
      return automationValue(state, translate);
    case "backup":
      return backupValue(translate);
    case "experimental":
      return experimentalValue(state, translate);
    case "feedback":
      return translate("settings.action.emailAuthor");
    case "device":
      return deviceValue(state, translate);
    case "danger":
      return translate("settings.action.logOut");
  }
}

/**
 * The index rows. Titles and values go through `translate` (English by
 * default), so the index and a section header cannot name the same destination
 * differently.
 */
export function sections(
  state: SettingsSectionState,
  translate?: Translate,
): SettingsSection[] {
  const tr = translate ?? translateEnglishDefault;
  return SETTINGS_SECTION_DEFINITIONS.map((definition) => ({
    id: definition.id,
    title: sectionTitle(definition.id, tr),
    value: valueFor(definition.id, state, tr),
    group: definition.group,
  }));
}
