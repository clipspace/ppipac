import { beforeAll, describe, expect, it } from "vitest";

import {
  loadDictionary,
  translate,
  TRANSLATION_KEYS,
  type TranslationKey,
} from "./i18n/locales";
import {
  filterSettingsSections,
  SECTION_ROW_KEYS,
  settingsSearchTokens,
} from "./settings-search";
import {
  SETTINGS_SECTION_DEFINITIONS,
  sections,
  type SettingsSectionState,
} from "./settings-sections";

beforeAll(async () => {
  await loadDictionary("cs");
});

function state(
  overrides: Partial<SettingsSectionState> = {},
): SettingsSectionState {
  return {
    accountStatus: "unlocked",
    accountCount: 2,
    appearanceName: "ppipac",
    paletteName: "Graphite",
    notificationsMode: "all",
    incognito: false,
    scheduler: true,
    version: "0.5.0",
    build: 35,
    ...overrides,
  };
}

function ids(
  query: string,
  translateRow?: (key: TranslationKey) => string,
): string[] {
  return filterSettingsSections(sections(state()), query, translateRow).map(
    (row) => row.id,
  );
}

describe("settings search", () => {
  it("returns every row for an empty or blank query", () => {
    const rows = sections(state());
    expect(filterSettingsSections(rows, "")).toEqual(rows);
    expect(filterSettingsSections(rows, "   ")).toEqual(rows);
    expect(filterSettingsSections(rows, "")).not.toBe(rows);
  });

  it("matches titles case-insensitively", () => {
    expect(ids("APPEARANCE")).toEqual(["appearance"]);
    expect(ids("appearance")).toEqual(["appearance"]);
    expect(ids("  chats  ")).toEqual(["chats"]);
    expect(ids("FEEDBACK")).toEqual(["feedback"]);
  });

  it("matches current values so a visible word finds its row", () => {
    expect(ids("Graphite")).toEqual(["appearance"]);
    expect(ids("build 35")).toEqual(["device"]);
    expect(
      filterSettingsSections(
        sections(state({ notificationsMode: "mentions" })),
        "Mentions only",
      ).map((row) => row.id),
    ).toEqual(["notifications"]);
  });

  it("matches keywords that are not printed as labels", () => {
    expect(ids("dark")).toEqual(["appearance"]);
    for (const query of ["emoji", "jumbo", "meme", "sticker"]) {
      expect(ids(query), query).toEqual(["appearance"]);
    }
    expect(ids("custom emoji palette")).toEqual(["appearance"]);
    expect(ids("incognito")).toEqual(["preferences"]);
    expect(ids("logout")).toEqual(["danger"]);
    expect(ids("export")).toEqual(["backup"]);
  });

  it("finds feedback by its email, bug, idea and contact words", () => {
    for (const query of ["feedback", "email", "bug", "idea", "contact"]) {
      expect(ids(query)).toEqual(["feedback"]);
    }
    expect(ids("email author")).toEqual(["feedback"]);
  });

  it("finds the haptics section under device by haptics and vibration", () => {
    expect(ids("haptics")).toEqual(["device"]);
    // Vibration is both a Device haptics word and a real Notifications row.
    expect(ids("vibration")).toEqual(["notifications", "device"]);
  });

  it("finds the experimental section by its feature words", () => {
    for (const query of ["experimental", "instagram", "reels"]) {
      expect(ids(query)).toEqual(["experimental"]);
    }
    // "feed" is a substring of Feedback too, so both appear; the experiment
    // row is always among them.
    expect(ids("feed")).toContain("experimental");
  });

  it("matches the section/group name", () => {
    expect(ids("advanced")).toEqual(["experimental", "device", "danger"]);
    expect(ids("personal")).toEqual(["account", "chats"]);
  });

  it("requires every query word and keeps the original order", () => {
    expect(ids("app notif")).toEqual(["notifications"]);
    expect(ids("appearance dark")).toEqual(["appearance"]);
    expect(ids("appearance dark plugin")).toEqual([]);
    expect(ids("app")).toEqual([
      "chats",
      "appearance",
      "notifications",
      "preferences",
      "automation",
      "backup",
      "feedback",
      "device",
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(ids("zzzz-nothing")).toEqual([]);
  });

  it("no longer offers plain storage in search", () => {
    expect(ids("plain")).not.toContain("account");
    expect(ids("plain storage")).toEqual([]);
  });

  it("splits tokens without accents or punctuation requirements", () => {
    expect(settingsSearchTokens("  This   Device ")).toEqual(["this", "device"]);
    expect(settingsSearchTokens("")).toEqual([]);
  });

  it("indexes row titles inside each section, including Language", () => {
    expect(ids("language")).toEqual(["device"]);
    expect(ids("interface language")).toEqual(["device"]);
    expect(ids("locale")).toEqual(["device"]);
  });

  it("matches translated row titles in the current locale", () => {
    const czech = (key: TranslationKey) => translate("cs", key);
    expect(ids("Jazyk", czech)).toEqual(["device"]);
    expect(ids("Jazyk rozhraní", czech)).toEqual(["device"]);
    expect(ids("Vibrace", czech)).toContain("notifications");
    // English aliases stay searchable even when rows render in Czech.
    expect(ids("interface", czech)).toEqual(["device"]);
  });

  it("finds device rows and synonyms from app icon to update", () => {
    for (const query of [
      "app icon",
      "launcher",
      "pinch",
      "zoom",
      "photos",
      "diagnostics",
      "crash",
      "error",
      "server",
      "auto lock",
      "auto-lock",
      "update",
      "OTA",
      "APK",
    ]) {
      expect(ids(query), query).toContain("device");
    }
  });

  it("finds quick unlock rows under account", () => {
    for (const query of [
      "quick pin",
      "PIN",
      "device unlock",
      "biometric",
      "fingerprint",
      "face",
      "unlock",
    ]) {
      expect(ids(query), query).toContain("account");
    }
  });

  it("finds appearance extras such as avatar shape and reset", () => {
    for (const query of [
      "avatar shape",
      "shape",
      "design picker",
      "onboarding",
      "reset",
      "yord",
      "beeper",
    ]) {
      expect(ids(query), query).toContain("appearance");
    }
  });

  it("finds preference rows and their synonyms", () => {
    for (const query of [
      "read receipts",
      "typing indicators",
      "typing",
      "deleted",
      "view-once",
      "reveal",
      "auto-download",
      "voice notes",
      "polls",
      "rules",
      "gen z",
    ]) {
      expect(ids(query), query).toContain("preferences");
    }
    expect(ids("rules")).toContain("automation");
    expect(ids("gen z")).toContain("appearance");
  });

  it("finds automation, chat and notification rows", () => {
    for (const query of ["rules", "saved", "reminders"]) {
      expect(ids(query), query).toContain("automation");
    }
    for (const query of ["sync", "refresh"]) {
      expect(ids(query), query).toContain("chats");
    }
    for (const query of ["vibration", "notification level"]) {
      expect(ids(query), query).toContain("notifications");
    }
  });

  it("orders title matches ahead of child-row and keyword matches", () => {
    // "Save to device" lives in Preferences and "Device unlock" in Account;
    // "This device" is the section title and comes first.
    expect(ids("device")).toEqual(["device", "account", "preferences"]);
  });

  it("lists at least one searchable row for every section with valid keys", () => {
    const validKeys = new Set<string>(TRANSLATION_KEYS);
    for (const definition of SETTINGS_SECTION_DEFINITIONS) {
      const rows = SECTION_ROW_KEYS[definition.id];
      expect(rows, definition.id).toBeTruthy();
      expect(rows.length, definition.id).toBeGreaterThan(0);
      for (const entry of rows) {
        if (typeof entry === "string") {
          expect(validKeys.has(entry), `${definition.id}: ${entry}`).toBe(true);
        } else {
          expect(entry.label.trim().length, definition.id).toBeGreaterThan(0);
        }
      }
    }
  });
});
