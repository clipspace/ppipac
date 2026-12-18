import { describe, expect, it } from "vitest";

import {
  filterSettingsSections,
  settingsSearchTokens,
} from "./settings-search";
import { sections, type SettingsSectionState } from "./settings-sections";

function state(
  overrides: Partial<SettingsSectionState> = {},
): SettingsSectionState {
  return {
    accountStatus: "unlocked",
    storageMode: "encrypted",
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

function ids(query: string): string[] {
  return filterSettingsSections(sections(state()), query).map((row) => row.id);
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
    expect(ids("incognito")).toEqual(["preferences"]);
    expect(ids("logout")).toEqual(["danger"]);
    expect(ids("export")).toEqual(["backup"]);
  });

  it("matches the section/group name", () => {
    expect(ids("advanced")).toEqual(["device", "danger"]);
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
    ]);
  });

  it("returns an empty list when nothing matches", () => {
    expect(ids("zzzz-nothing")).toEqual([]);
  });

  it("splits tokens without accents or punctuation requirements", () => {
    expect(settingsSearchTokens("  This   Device ")).toEqual(["this", "device"]);
    expect(settingsSearchTokens("")).toEqual([]);
  });
});
