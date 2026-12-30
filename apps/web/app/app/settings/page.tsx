"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";

import { RequireAuth } from "@/components/auth/require-auth";
import { AppearancePicker } from "@/components/appearance-picker";
import { ConnectionsPanel } from "@/components/connections-panel";
import { ControlRoom } from "@/components/control-room";
import { DriveBackupSettings } from "@/components/drive-backup-settings";
import { DisplayNameSettings } from "@/components/display-name-settings";
import { ExportBackup } from "@/components/export-backup";
import { InstanceSettings } from "@/components/instance-settings";
import { LegalLinks } from "@/components/legal/legal-links";
import { LanguageSwitcher } from "@/components/language-switcher";
import { NotificationSoundToggle } from "@/components/notification-sound-toggle";
import { PreferencesPanel } from "@/components/preferences-panel";
import { SecretSettings } from "@/components/secret-settings";
import { ServerBackupNotice } from "@/components/server-backup-actions";
import { useAuth } from "@/components/providers";
import { TranslationFeedback } from "@/components/translation-feedback";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { UnsentWarning } from "@/components/unsent-warning";
import { LockIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";
import { formatFullTimestamp } from "@/lib/format";

export default function SettingsPage() {
  return (
    <RequireAuth>
      <ControlRoom>
        <SettingsBody />
      </ControlRoom>
    </RequireAuth>
  );
}

function SettingsBody() {
  const { user, storageMode, locked, lock, logout } = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [logoutOpen, setLogoutOpen] = useState(false);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-5 py-8 sm:px-8 sm:py-10">
        <header className="border-b border-rule pb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">
            {t("settings.title")}
          </h1>
          <p className="mt-1 text-sm leading-6 text-moss">{t("settings.lede")}</p>
        </header>

        <div className="divide-y divide-rule">
          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">
              {t("settings.account")}
            </h2>
            <DisplayNameSettings />
            <dl className="mt-5 space-y-2 text-sm">
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">{t("auth.username")}</dt>
                <dd className="font-medium text-ink">{user?.username ?? "—"}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">{t("settings.storageMode")}</dt>
                <dd className="text-ink">
                  {storageMode === "plain"
                    ? t("auth.plain")
                    : t("auth.encrypted")}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <dt className="text-moss">{t("settings.accountCreated")}</dt>
                <dd className="text-ink">
                  {user ? formatFullTimestamp(user.created_at) : "—"}
                </dd>
              </div>
              <div className="flex flex-wrap justify-between gap-3">
                <dt className="text-moss">{t("settings.accountId")}</dt>
                <dd className="max-w-full break-all text-right text-2xs text-moss">
                  {user?.id ?? "—"}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs leading-5 text-moss">
              {t("settings.sessionNote")}
            </p>
          </section>

          <SecretSettings />

          <section className="py-6" aria-labelledby="preferences-settings-title">
            <h2
              id="preferences-settings-title"
              className="text-md font-semibold text-ink"
            >
              {t("settings.preferences.title")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {t("settings.preferences.lede")}
            </p>
            <PreferencesPanel />
          </section>

          <section className="py-6" aria-labelledby="appearance-settings-title">
            <h2
              id="appearance-settings-title"
              className="text-md font-semibold text-ink"
            >
              {t("settings.appearance.title")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {t("settings.appearance.lede")}
            </p>
            <AppearancePicker />
          </section>

          <section className="py-6" aria-labelledby="sound-settings-title">
            <h2
              id="sound-settings-title"
              className="text-md font-semibold text-ink"
            >
              {t("settings.sound.title")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {t("settings.sound.lede")}
            </p>
            <NotificationSoundToggle />
          </section>

          <InstanceSettings />

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">
              {t("settings.storageAndEncryption")}
            </h2>
            {storageMode === "encrypted" ? (
              <div className="mt-3 space-y-3 text-sm leading-6 text-moss">
                <p>{t("settings.encryptedNote1")}</p>
                <p>{t("settings.encryptedNote2")}</p>
                <p>{t("settings.encryptedNote3")}</p>
                <p className="border-l-2 border-signal pl-3 text-ink">
                  {t("settings.noPasswordRecovery")}
                </p>
              </div>
            ) : (
              <div className="mt-3 border-l-2 border-signal pl-3 text-sm leading-6 text-ink">
                <p className="font-medium">{t("settings.plainTitle")}</p>
                <p className="mt-1 text-moss">{t("settings.plainBody")}</p>
              </div>
            )}
          </section>

          <section className="py-6" aria-labelledby="export-settings-title">
            <h2 id="export-settings-title" className="text-md font-semibold text-ink">
              {t("settings.export.title")}
            </h2>
            <ServerBackupNotice />
            <ExportBackup />
          </section>

          <section className="py-6" aria-labelledby="drive-backup-settings-title">
            <h2
              id="drive-backup-settings-title"
              className="text-md font-semibold text-ink"
            >
              {t("settings.backupDrive.title")}
            </h2>
            <DriveBackupSettings />
          </section>

          <section className="py-6" aria-labelledby="language-settings-title">
            <h2
              id="language-settings-title"
              className="text-md font-semibold text-ink"
            >
              {t("settings.language")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {t("settings.languageLede")}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2">
              <LanguageSwitcher labelKey="settings.interfaceLanguage" />
              <TranslationFeedback />
            </div>
            <p className="mt-3 text-xs leading-5 text-moss">
              {t("settings.languageHint")}
            </p>
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">
              {t("settings.vaultAndLock")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {storageMode === "encrypted"
                ? locked
                  ? t("settings.vaultLockedBody")
                  : t("settings.vaultUnlockedBody")
                : t("settings.vaultPlainBody")}
            </p>
            {storageMode === "encrypted" && !locked ? (
              <Button
                variant="secondary"
                className="mt-3"
                onClick={async () => {
                  await lock();
                  router.push("/unlock");
                }}
              >
                <LockIcon className="h-4 w-4" />
                {t("nav.lockNow")}
              </Button>
            ) : null}
            <p className="mt-3 text-xs leading-5 text-moss">
              {t("settings.autoLockNote")}
            </p>
          </section>

          <section className="py-6" aria-labelledby="sources-settings-title">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 id="sources-settings-title" className="text-md font-semibold text-ink">
                {t("settings.sourcesAndAccounts")}
              </h2>
              <Link
                href="/app/sources"
                className="text-2xs text-moss underline decoration-edge underline-offset-4 hover:text-ink"
              >
                {t("settings.openSourcesPage")}
              </Link>
            </div>
            <ConnectionsPanel compact />
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-ink">
              {t("settings.legalAndSource")}
            </h2>
            <p className="mt-2 max-w-[65ch] text-sm leading-6 text-moss">
              {t("settings.legalBody")}
            </p>
            <LegalLinks className="mt-3" />
          </section>

          <section className="py-6">
            <h2 className="text-md font-semibold text-danger">
              {t("settings.dangerTitle")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-moss">
              {t("settings.dangerBody")}
            </p>
            <Button
              variant="danger"
              className="mt-3"
              onClick={() => setLogoutOpen(true)}
            >
              {t("settings.logOut")}
            </Button>
          </section>
        </div>
      </div>

      <ConfirmDialog
        open={logoutOpen}
        onClose={() => setLogoutOpen(false)}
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
        <p className="text-sm leading-6 text-moss">
          {t("settings.logoutDetail")}
        </p>
      </ConfirmDialog>
    </div>
  );
}
