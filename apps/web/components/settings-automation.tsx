"use client";

import { SettingsLinkRow } from "@/components/settings-hub";
import { RulesIcon, StarIcon } from "@/components/ui/icons";
import { useI18n } from "@/lib/i18n";

/**
 * Automation hub rows. Rules and Saved are full web routes; scheduled messages
 * and reminders have no standalone web route yet (recorded parity gap).
 */
export function SettingsAutomationSection() {
  const { t } = useI18n();
  return (
    <div className="yord-row-list">
      <SettingsLinkRow
        href="/app/rules"
        label={t("settings.automation.rules")}
        icon={<RulesIcon className="h-5 w-5" />}
      />
      <SettingsLinkRow
        href="/app/saved"
        label={t("settings.automation.savedMessages")}
        icon={<StarIcon className="h-5 w-5" />}
      />
    </div>
  );
}
