"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { AppearancePicker } from "@/components/appearance-picker";
import { useAppearance } from "@/components/appearance-provider";
import { ConnectionsPanel } from "@/components/connections-panel";
import { useConnections } from "@/components/connections-provider";
import { DriveBackupSettings } from "@/components/drive-backup-settings";
import { DisplayNameSettings } from "@/components/display-name-settings";
import { ExportBackup } from "@/components/export-backup";
import { InstanceSettings } from "@/components/instance-settings";
import { LegalLinks } from "@/components/legal/legal-links";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NotificationSoundToggle } from "@/components/notification-sound-toggle";
import { PreferencesPanel } from "@/components/preferences-panel";
import { useAuth } from "@/components/providers";
import { SecretSettings } from "@/components/secret-settings";
import { ServerBackupNotice } from "@/components/server-backup-actions";
import { SettingsAutomationSection } from "@/components/settings-automation";
import { SettingsChatsSyncSection } from "@/components/settings-chats-sync";
import { SettingsFeedbackSection } from "@/components/settings-feedback";
import { SettingsGenZControls } from "@/components/settings-gen-z";
import {
  SETTINGS_GROUPS_META,
  SETTINGS_SECTION_META,
  buildSettingsIndexGroups,
  normalizeSettingsSearch,
  settingsSectionMeta,
  settingsSectionValue,
  type SettingsGroupMeta,
  type SettingsIndexState,
  type SettingsSectionId,
  type SettingsSectionMeta,
} from "@/components/settings-model";
import {
  SettingsInfoRow,
  SettingsSubheading,
} from "@/components/settings-hub";
import { TranslationFeedback } from "@/components/translation-feedback";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { LockIcon } from "@/components/ui/icons";
import { UnsentWarning } from "@/components/unsent-warning";
import { appearancePreset, type AppearanceMode } from "@/lib/appearance";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { userRole } from "@/lib/instance";
import { preferenceValue, usePreferences } from "@/lib/use-preferences";

const FOCUS_RING =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper";

const PALETTE_NAME_KEYS: Record<string, TranslationKey> = {
  graphite: "appearance.palette.graphite",
  moss: "appearance.palette.moss",
  cobalt: "appearance.palette.cobalt",
  violet: "appearance.palette.violet",
  clay: "appearance.palette.clay",
  custom: "appearance.palette.custom",
};

export interface SettingsCatalogSection extends SettingsSectionMeta {
  title: string;
  value?: string;
  body: ReactNode;
}

export interface SettingsCatalogGroup {
  group: SettingsGroupMeta;
  title: string;
  sections: SettingsCatalogSection[];
}

/**
 * Builds every settings section body once for the desktop long-scroll page
 * and for the per-section mobile route. Keeping the catalogue here means the
 * index, deep links and both layouts share one source of truth.
 */
export function useSettingsCatalog(onLogout: () => void) {
  const { user, storageMode, locked, lock } = useAuth();
  const { t, locale, locales } = useI18n();
  const router = useRouter();
  const { accounts } = useConnections();
  const appearance = useAppearance();
  const preferences = usePreferences();
  const isOwner = userRole(user) === "owner";

  const paletteSelection = appearance.paletteSelection;
  const paletteNameKey =
    paletteSelection !== null ? PALETTE_NAME_KEYS[paletteSelection] : undefined;
  const appearanceName = appearancePreset(
    appearance.mode as AppearanceMode,
  ).label;
  const rawNotificationMode = preferenceValue(preferences, "notifications.mode");
  const notificationsMode =
    rawNotificationMode === "all" ||
    rawNotificationMode === "mentions" ||
    rawNotificationMode === "none"
      ? rawNotificationMode
      : null;
  const localeName =
    locales.find((entry) => entry.code === locale)?.label ?? null;

  const state: SettingsIndexState = {
    storageMode,
    locked,
    accountCount: accounts.length,
    appearanceName,
    paletteName: paletteNameKey ? t(paletteNameKey) : null,
    notificationsMode,
    incognito: preferenceValue(preferences, "privacy.incognito") === true,
    scheduler: preferenceValue(preferences, "messaging.scheduler") === true,
    localeName,
  };

  function renderBody(id: SettingsSectionId): ReactNode {
    switch (id) {
      case "account":
        return (
          <div className="space-y-5">
            <DisplayNameSettings />
            <dl className="yord-row-list border-t border-rule">
              <SettingsInfoRow
                label={t("auth.username")}
                value={user?.username ?? "—"}
              />
              <SettingsInfoRow
                label={t("settings.storageMode")}
                value={
                  storageMode === "plain" ? t("auth.plain") : t("auth.encrypted")
                }
              />
              <SettingsInfoRow
                label={t("settings.accountCreated")}
                value={user ? formatFullTimestamp(user.created_at) : "—"}
              />
              <SettingsInfoRow
                label={t("settings.accountId")}
                value={user?.id ?? "—"}
                mono
              />
            </dl>
            <p className="yord-meta">{t("settings.sessionNote")}</p>
          </div>
        );
      case "security":
        return (
          <div className="space-y-6">
            <div className="space-y-2">
              <SettingsSubheading>{t("secret.title")}</SettingsSubheading>
              <div className="[&>section]:py-0 [&>section>h2]:sr-only">
                <SecretSettings />
              </div>
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="storage-settings-title">
                {t("settings.storageAndEncryption")}
              </SettingsSubheading>
              {storageMode === "encrypted" ? (
                <div className="yord-body space-y-3 text-moss">
                  <p>{t("settings.encryptedNote1")}</p>
                  <p>{t("settings.encryptedNote2")}</p>
                  <p>{t("settings.encryptedNote3")}</p>
                  <p className="yord-notice yord-notice-warn">
                    {t("settings.noPasswordRecovery")}
                  </p>
                </div>
              ) : (
                <div className="yord-notice yord-notice-warn space-y-1">
                  <p className="font-medium text-ink">
                    {t("settings.plainTitle")}
                  </p>
                  <p className="text-moss">{t("settings.plainBody")}</p>
                </div>
              )}
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="vault-settings-title">
                {t("settings.vaultAndLock")}
              </SettingsSubheading>
              <p className="yord-body text-moss">
                {storageMode === "encrypted"
                  ? locked
                    ? t("settings.vaultLockedBody")
                    : t("settings.vaultUnlockedBody")
                  : t("settings.vaultPlainBody")}
              </p>
              {storageMode === "encrypted" && !locked ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={async () => {
                    await lock();
                    router.push("/unlock");
                  }}
                >
                  <LockIcon className="h-4 w-4" />
                  {t("nav.lockNow")}
                </Button>
              ) : null}
              <p className="yord-meta">{t("settings.autoLockNote")}</p>
            </div>
          </div>
        );
      case "chats":
        return (
          <div className="space-y-5">
            <SettingsChatsSyncSection />
            <div className="space-y-2 border-t border-rule pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <SettingsSubheading id="sources-settings-title">
                  {t("settings.sourcesAndAccounts")}
                </SettingsSubheading>
                <Link
                  href="/app/sources"
                  className={`inline-flex min-h-11 items-center text-meta text-moss underline decoration-edge underline-offset-4 transition-colors hover:text-ink ${FOCUS_RING}`}
                >
                  {t("settings.openSourcesPage")}
                </Link>
              </div>
              <ConnectionsPanel compact />
            </div>
          </div>
        );
      case "appearance":
        return (
          <div className="space-y-5">
            <AppearancePicker />
            <div className="border-t border-rule pt-4">
              <SettingsGenZControls />
            </div>
          </div>
        );
      case "notifications":
        return (
          <div className="space-y-3">
            <p className="yord-meta">{t("settings.sound.lede")}</p>
            <div>
              <NotificationSoundToggle />
            </div>
          </div>
        );
      case "preferences":
        return (
          <div className="space-y-3">
            <p className="yord-meta">{t("settings.preferences.lede")}</p>
            <div className="settings-preferences-panel">
              <PreferencesPanel />
            </div>
          </div>
        );
      case "automation":
        return <SettingsAutomationSection />;
      case "backup":
        return (
          <div className="space-y-6">
            <div className="space-y-2">
              <SettingsSubheading id="export-settings-title">
                {t("settings.export.title")}
              </SettingsSubheading>
              <ServerBackupNotice />
              <ExportBackup />
            </div>
            <div className="space-y-2 border-t border-rule pt-4">
              <SettingsSubheading id="drive-backup-settings-title">
                {t("settings.backupDrive.title")}
              </SettingsSubheading>
              <p className="yord-meta">{t("settings.backupDrive.lede")}</p>
              <DriveBackupSettings />
            </div>
          </div>
        );
      case "feedback":
        return <SettingsFeedbackSection />;
      case "language":
        return (
          <div className="space-y-4">
            <p className="yord-meta">{t("settings.languageLede")}</p>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
              <LanguageSwitcher labelKey="settings.interfaceLanguage" />
              <TranslationFeedback />
            </div>
            <p className="yord-meta">{t("settings.languageHint")}</p>
          </div>
        );
      case "instance":
        return (
          <div className="[&>section]:py-0 [&>section>div:first-child>h2]:sr-only">
            <InstanceSettings />
          </div>
        );
      case "legal":
        return (
          <div className="space-y-3">
            <p className="yord-body max-w-[65ch] text-moss">
              {t("settings.legalBody")}
            </p>
            <LegalLinks className="mt-1 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center [&_a]:text-meta" />
          </div>
        );
      case "danger":
        return (
          <div className="space-y-3">
            <p className="yord-body text-moss">{t("settings.dangerBody")}</p>
            <Button variant="danger" onClick={onLogout}>
              {t("settings.logOut")}
            </Button>
          </div>
        );
    }
  }

  const sections: SettingsCatalogSection[] = SETTINGS_SECTION_META.filter(
    (meta) => meta.id !== "instance" || isOwner,
  ).map((meta) => ({
    ...meta,
    title: t(meta.titleKey),
    value: settingsSectionValue(meta.id, state, t) || undefined,
    body: renderBody(meta.id),
  }));

  const groups: SettingsCatalogGroup[] = SETTINGS_GROUPS_META.map((group) => ({
    group,
    title: t(group.titleKey),
    sections: sections.filter((section) => section.group === group.id),
  })).filter((group) => group.sections.length > 0);

  const indexGroups = buildSettingsIndexGroups(
    sections.map((section) => ({
      meta: section,
      title: section.title,
      value: section.value,
    })),
    t,
  );

  return { groups, sections, state, indexGroups };
}

/** Shared logout confirmation used by the desktop page and section screens. */
export function SettingsLogoutDialog({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { user, logout } = useAuth();
  const { t } = useI18n();
  const router = useRouter();

  return (
    <ConfirmDialog
      open={open}
      onClose={onClose}
      title={t("settings.logoutTitle")}
      description={t("settings.logoutDescription")}
      confirmLabel={t("settings.logOut")}
      tone="danger"
      onConfirm={async () => {
        await logout();
        router.replace("/login");
      }}
    >
      <UnsentWarning userId={user?.id} />
      <p className="yord-body text-moss">{t("settings.logoutDetail")}</p>
    </ConfirmDialog>
  );
}

export function settingsCatalogSection(
  sections: readonly SettingsCatalogSection[],
  id: string,
): SettingsCatalogSection | null {
  return sections.find((section) => section.id === id) ?? null;
}

// Re-exported so route modules only need this module's public surface.
export {
  SETTINGS_SECTION_META,
  settingsSectionMeta,
  normalizeSettingsSearch,
};
