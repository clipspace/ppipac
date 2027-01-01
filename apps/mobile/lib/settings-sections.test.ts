import { describe, expect, it } from "vitest";

import {
  isSettingsSectionId,
  sectionTitle,
  sections,
  SETTINGS_GROUPS,
  SETTINGS_SECTION_DEFINITIONS,
  type SettingsSection,
  type SettingsSectionId,
  type SettingsSectionState,
} from "./settings-sections";

function state(
  overrides: Partial<SettingsSectionState> = {},
): SettingsSectionState {
  return {
    accountStatus: "unlocked",
    accountCount: 0,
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

function valueOf(
  rows: SettingsSection[],
  id: SettingsSectionId,
): string | undefined {
  return rows.find((row) => row.id === id)?.value;
}

describe("settings sections", () => {
  it("lists the eleven destinations in a stable order", () => {
    expect(sections(state()).map((row) => row.id)).toEqual([
      "account",
      "chats",
      "appearance",
      "notifications",
      "preferences",
      "automation",
      "backup",
      "feedback",
      "experimental",
      "device",
      "danger",
    ]);
  });

  it("gives every row a non-empty title, value and a known group", () => {
    const groupIds = SETTINGS_GROUPS.map((group) => group.id);
    for (const row of sections(state())) {
      expect(row.title.length).toBeGreaterThan(0);
      expect(row.value.length).toBeGreaterThan(0);
      expect(groupIds).toContain(row.group);
    }
  });

  it("keeps ids unique and resolvable", () => {
    const ids = SETTINGS_SECTION_DEFINITIONS.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(isSettingsSectionId(id)).toBe(true);
    }
    expect(isSettingsSectionId("nope")).toBe(false);
  });

  it("summarises the account lock state", () => {
    expect(valueOf(sections(state({ accountStatus: "locked" })), "account")).toBe(
      "Locked",
    );
    expect(
      valueOf(sections(state({ accountStatus: "unlocked" })), "account"),
    ).toBe("Unlocked");
    expect(
      valueOf(sections(state({ accountStatus: "signed_out" })), "account"),
    ).toBe("—");
    // A stale plain-mode field from an old caller is ignored.
    const legacyState = { ...state(), storageMode: "plain" } as SettingsSectionState;
    expect(valueOf(sections(legacyState), "account")).toBe("Unlocked");
    expect(sections(legacyState).map((row) => row.value)).not.toContain(
      "Plain storage",
    );
  });

  it("counts linked accounts, including none", () => {
    expect(valueOf(sections(state({ accountCount: 0 })), "chats")).toBe(
      "No accounts",
    );
    expect(valueOf(sections(state({ accountCount: 1 })), "chats")).toBe(
      "1 account",
    );
    expect(valueOf(sections(state({ accountCount: 2 })), "chats")).toBe(
      "2 accounts",
    );
  });

  it("names the appearance mode and the palette it paints", () => {
    expect(valueOf(sections(state()), "appearance")).toBe("ppipac · Graphite");
    expect(
      valueOf(
        sections(state({ appearanceName: "Beeper", paletteName: null })),
        "appearance",
      ),
    ).toBe("Beeper");
  });

  it("reads the notification mode for muted and unmuted", () => {
    expect(
      valueOf(sections(state({ notificationsMode: "all" })), "notifications"),
    ).toBe("All");
    expect(
      valueOf(
        sections(state({ notificationsMode: "mentions" })),
        "notifications",
      ),
    ).toBe("Mentions only");
    expect(
      valueOf(sections(state({ notificationsMode: "none" })), "notifications"),
    ).toBe("Muted");
  });

  it("reports the backup as on demand because there is no schedule", () => {
    expect(valueOf(sections(state()), "backup")).toBe("On demand");
  });

  it("summarises the experimental Instagram toggle", () => {
    expect(
      valueOf(sections(state({ experimentalInstagram: true })), "experimental"),
    ).toBe("On");
    expect(
      valueOf(sections(state({ experimentalInstagram: false })), "experimental"),
    ).toBe("Off");
    expect(
      valueOf(sections(state({ experimentalFeed: true })), "experimental"),
    ).toBe("On");
    expect(valueOf(sections(state()), "experimental")).toBe("Off");
  });

  it("summarises the feedback destination as emailing the author", () => {
    expect(valueOf(sections(state()), "feedback")).toBe("Email the author");
  });

  it("falls back to a dash while preferences have not arrived", () => {
    const rows = sections(
      state({
        notificationsMode: null,
        incognito: null,
        scheduler: null,
      }),
    );
    expect(valueOf(rows, "notifications")).toBe("—");
    expect(valueOf(rows, "preferences")).toBe("—");
    expect(valueOf(rows, "automation")).toBe("—");
  });

  it("translates titled sections and leaves literal titles alone", () => {
    const rows = sections(state(), (key) => `[${key}]`);
    expect(rows.find((row) => row.id === "account")?.title).toBe(
      "[settings.account]",
    );
    expect(rows.find((row) => row.id === "notifications")?.title).toBe(
      "[prefs.group.notifications]",
    );
    expect(rows.find((row) => row.id === "chats")?.title).toBe(
      "[settings.section.chats.title]",
    );
    expect(rows.find((row) => row.id === "device")?.title).toBe(
      "[settings.section.device.title]",
    );
  });

  it("translates values through the same translator", () => {
    const keys: string[] = [];
    const rows = sections(state({ accountCount: 2 }), (key, params) => {
      keys.push(key);
      return params ? `${key}:${JSON.stringify(params)}` : `[${key}]`;
    });
    expect(rows.find((row) => row.id === "chats")?.value).toBe(
      'settings.value.accounts:{"count":2}',
    );
    expect(keys).toContain("settings.action.logOut");
    expect(keys).toContain("settings.action.emailAuthor");
  });

  it("resolves a header title for every section", () => {
    for (const id of SETTINGS_SECTION_DEFINITIONS.map((entry) => entry.id)) {
      expect(sectionTitle(id).length).toBeGreaterThan(0);
      expect(sectionTitle(id, (key) => key).length).toBeGreaterThan(0);
    }
  });
});
