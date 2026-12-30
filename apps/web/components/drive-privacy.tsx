"use client";

import { useI18n } from "@/lib/i18n/provider";

/** What Google gets from the Drive backup and what it never gets. */
export function DrivePrivacy() {
  const { t } = useI18n();
  return (
    <div className="space-y-2">
      <p className="yord-meta">{t("settings.backupDrive.privacy")}</p>
      <p className="yord-meta">{t("settings.backupDrive.privacyNever")}</p>
    </div>
  );
}

/** The same text as a section of the privacy page, in the user's language. */
export function DrivePrivacySection() {
  const { t } = useI18n();
  return (
    <section
      id="google-drive"
      aria-labelledby="google-drive-title"
      className="mt-10 border-t border-rule pt-6"
    >
      <h2 id="google-drive-title" className="yord-section">
        {t("settings.backupDrive.title")}
      </h2>
      <div className="mt-3 space-y-2">
        <p className="yord-body text-moss">
          {t("settings.backupDrive.settingsHintConnect")}
        </p>
        <DrivePrivacy />
      </div>
    </section>
  );
}
