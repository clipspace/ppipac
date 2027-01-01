import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  SETTINGS_GROUPS_META,
  SETTINGS_SECTION_IDS,
  SETTINGS_SECTION_META,
  buildSettingsIndexGroups,
  filterSettingsIndexGroups,
  isSettingsSectionId,
  settingsSectionFromHash,
  settingsSectionHref,
  settingsSectionValue,
  type SettingsIndexRow,
  type SettingsIndexState,
} from "@/components/settings-model";
import { SettingsMobileIndex } from "@/components/settings-mobile";
import { I18nProvider, translate } from "@/lib/i18n";

function readWeb(relativePath: string): string {
  return readFileSync(
    fileURLToPath(new URL(`../${relativePath}`, import.meta.url)),
    "utf8",
  );
}

function t(
  key: Parameters<typeof translate>[1],
  params?: Parameters<typeof translate>[2],
): string {
  return translate("en", key, params);
}

const STATE: SettingsIndexState = {
  storageMode: "encrypted",
  locked: false,
  accountCount: 2,
  appearanceName: "YORD",
  paletteName: "Graphite",
  notificationsMode: "all",
  incognito: true,
  scheduler: true,
  localeName: "English",
};

function allRows(): SettingsIndexRow[] {
  return SETTINGS_SECTION_META.map((meta) => ({
    meta,
    title: t(meta.titleKey),
    value: settingsSectionValue(meta.id, STATE, t),
  }));
}

describe("settings index and section mapping", () => {
  it("keeps the native three groups and every web settings section", () => {
    expect(SETTINGS_GROUPS_META.map((group) => group.id)).toEqual([
      "personal",
      "app",
      "advanced",
    ]);
    expect(SETTINGS_SECTION_IDS).toEqual([
      "account",
      "security",
      "chats",
      "appearance",
      "notifications",
      "preferences",
      "automation",
      "backup",
      "feedback",
      "language",
      "instance",
      "legal",
      "danger",
    ]);
    expect(isSettingsSectionId("backup")).toBe(true);
    expect(isSettingsSectionId("nope")).toBe(false);
    expect(settingsSectionHref("appearance")).toBe("/app/settings/appearance");
  });

  it("maps every legacy in-page anchor and direct id to a section route", () => {
    expect(settingsSectionFromHash("#drive-backup-settings-title")).toBe(
      "backup",
    );
    expect(settingsSectionFromHash("#sources-settings-title")).toBe("chats");
    expect(settingsSectionFromHash("#secret-settings-title")).toBe("security");
    expect(settingsSectionFromHash("#settings-section-preferences")).toBe(
      "preferences",
    );
    expect(settingsSectionFromHash("#danger")).toBe("danger");
    expect(settingsSectionFromHash("#unknown-anchor")).toBeNull();
  });

  it("groups rows in native order with live values", () => {
    const groups = buildSettingsIndexGroups(allRows(), t);
    expect(groups.map((group) => group.group.id)).toEqual([
      "personal",
      "app",
      "advanced",
    ]);
    expect(groups[0]?.rows.map((row) => row.meta.id)).toEqual([
      "account",
      "security",
      "chats",
    ]);
    expect(groups[1]?.rows.map((row) => row.meta.id)).toEqual([
      "appearance",
      "notifications",
      "preferences",
      "automation",
      "backup",
      "feedback",
    ]);
    expect(groups[2]?.rows[0]?.meta.id).toBe("language");

    expect(settingsSectionValue("account", STATE, t)).toBe("Unlocked");
    expect(
      settingsSectionValue(
        "account",
        { ...STATE, storageMode: "plain" },
        t,
      ),
    ).toBe("Plain storage");
    expect(settingsSectionValue("chats", STATE, t)).toBe("2 accounts");
    expect(settingsSectionValue("appearance", STATE, t)).toBe(
      "YORD · Graphite",
    );
    expect(settingsSectionValue("notifications", STATE, t)).toBe("All");
    expect(settingsSectionValue("preferences", STATE, t)).toBe(
      "Incognito on",
    );
    expect(settingsSectionValue("automation", STATE, t)).toBe(
      "Scheduler on",
    );
    expect(settingsSectionValue("backup", STATE, t)).toBe("On demand");
  });

  it("filters sections/rows by title, value, group and keywords", () => {
    const groups = buildSettingsIndexGroups(allRows(), t);
    const ids = (query: string) =>
      filterSettingsIndexGroups(groups, query).flatMap((group) =>
        group.rows.map((row) => row.meta.id),
      );

    expect(ids("drive")).toContain("backup");
    expect(ids("google drive")).toEqual(["backup"]);
    expect(ids("privacy")).toContain("preferences");
    expect(ids("incognito")).toEqual(["preferences"]);
    expect(ids("whatsapp")).toEqual(["chats"]);
    expect(ids("display name")).toEqual(["account"]);
    expect(ids("2 accounts")).toEqual(["chats"]);
    expect(ids("YORD")).toEqual(["appearance"]);
    expect(ids("zzznope")).toEqual([]);
  });
});

describe("settings routes use the native index + section split", () => {
  it("serves the mobile index with native header, search pill and 56px rows", () => {
    const html = renderToStaticMarkup(
      createElement(I18nProvider, {
        initialLocale: "en",
        children: createElement(SettingsMobileIndex, {
          groups: buildSettingsIndexGroups(allRows(), t),
          query: "",
          onQueryChange: () => {},
          version: "0.1.0",
        }),
      }),
    );
    expect(html).toContain("Personal");
    expect(html).toContain("Account");
    expect(html).toContain("Unlocked");
    expect(html).toContain('href="/app/settings/account"');
    expect(html).toContain('href="/app/settings/backup"');
    expect(html).toContain("yord-row-list");
    expect(html).toContain("yord-row");
  });

  it("keeps a section route for every index destination", () => {
    expect(existsSync(fileURLToPath(new URL("../app/app/settings/page.tsx", import.meta.url)))).toBe(true);
    expect(
      existsSync(
        fileURLToPath(new URL("../app/app/settings/[section]/page.tsx", import.meta.url)),
      ),
    ).toBe(true);

    const index = readWeb("app/app/settings/page.tsx");
    expect(index).toContain("SettingsMobileHeader");
    expect(index).toContain("SettingsMobileSearch");
    expect(index).toContain("SettingsMobileIndex");
    expect(index).toContain("SettingsRouteStyle");
    expect(index).toContain("useIsDesktopViewport");
    expect(index).toContain("settingsSectionFromHash");
    expect(index).toContain("/app/settings/backup");
    expect(index).toContain("data-settings-section");

    const section = readWeb("app/app/settings/[section]/page.tsx");
    expect(section).toContain("useSettingsCatalog");
    expect(section).toContain("SettingsMobileHeader");
    expect(section).toContain("SettingsRouteStyle");
    expect(section).toContain("settings-section-scroll");
    expect(section).toContain("backHref=\"/app/settings\"");

    const catalog = readWeb("components/settings-catalog.tsx");
    for (const panel of [
      "DisplayNameSettings",
      "SecretSettings",
      "SettingsChatsSyncSection",
      "ConnectionsPanel",
      "AppearancePicker",
      "SettingsGenZControls",
      "NotificationSoundToggle",
      "PreferencesPanel",
      "SettingsAutomationSection",
      "ExportBackup",
      "DriveBackupSettings",
      "SettingsFeedbackSection",
      "LanguageSwitcher",
      "InstanceSettings",
      "LegalLinks",
    ]) {
      expect(catalog, panel).toContain(panel);
    }
  });
});
