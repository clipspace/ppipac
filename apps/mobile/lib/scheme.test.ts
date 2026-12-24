import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  deleted: [] as string[],
  listeners: [] as Array<(event: { colorScheme: string | null }) => void>,
  systemScheme: "dark" as "light" | "dark" | null,
  removedKv: [] as string[],
}));

vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    readonly name: string;
    constructor(_directory: string, name: string) {
      this.name = name;
    }
    get exists() {
      return store.files.has(this.name);
    }
    textSync() {
      const value = store.files.get(this.name);
      if (value === undefined) throw new Error(`missing ${this.name}`);
      return value;
    }
    writeSync(text: string) {
      store.files.set(this.name, text);
    }
    delete() {
      store.files.delete(this.name);
      store.deleted.push(this.name);
    }
  },
}));

vi.mock("react-native", () => ({
  Appearance: {
    getColorScheme: () => store.systemScheme,
    addChangeListener: (listener: (event: { colorScheme: string | null }) => void) => {
      store.listeners.push(listener);
      return { remove: () => {} };
    },
  },
}));

vi.mock("./settings", () => ({
  kvStore: {
    removeItem: async (key: string) => {
      store.removedKv.push(key);
    },
  },
}));

import {
  cleanupLegacySchemeFiles,
  getActiveScheme,
  getSchemePreference,
  getThemeVersion,
  LEGACY_SCHEME_FILES,
  M3_SCHEME_FILE,
  parseSchemePreference,
  readSchemePreference,
  resetSchemeStoreForTests,
  resolveScheme,
  setSchemePreference,
  subscribeTheme,
  writeSchemePreference,
} from "./scheme";

beforeEach(() => {
  store.files.clear();
  store.deleted = [];
  store.listeners = [];
  store.systemScheme = "dark";
  store.removedKv = [];
  resetSchemeStoreForTests();
});

describe("scheme preference and resolver", () => {
  it("parses only system | light | dark and defaults to system", () => {
    expect(parseSchemePreference("light")).toBe("light");
    expect(parseSchemePreference(" dark ")).toBe("dark");
    expect(parseSchemePreference("system")).toBe("system");
    expect(parseSchemePreference("yord")).toBe("system");
    expect(parseSchemePreference(null)).toBe("system");
  });

  it("resolves explicit choices and falls back to Light for unknown OS", () => {
    expect(resolveScheme("light", "dark")).toBe("light");
    expect(resolveScheme("dark", "light")).toBe("dark");
    expect(resolveScheme("system", "dark")).toBe("dark");
    expect(resolveScheme("system", "light")).toBe("light");
    expect(resolveScheme("system", null)).toBe("light");
    expect(resolveScheme("system", undefined)).toBe("light");
  });
});

describe("canonical scheme file and migration", () => {
  it("reads missing/invalid as system and persists under ppipac-m3-scheme.txt", () => {
    expect(readSchemePreference()).toBe("system");
    expect(writeSchemePreference("light")).toBe(true);
    expect(store.files.get(M3_SCHEME_FILE)).toBe("light");
    expect(readSchemePreference()).toBe("light");
    store.files.set(M3_SCHEME_FILE, "bogus");
    expect(readSchemePreference()).toBe("system");
  });

  it("deletes every legacy appearance/palette/scheme/onboarding file", () => {
    for (const name of LEGACY_SCHEME_FILES) store.files.set(name, "yord");
    cleanupLegacySchemeFiles();
    for (const name of LEGACY_SCHEME_FILES) {
      expect(store.files.has(name), name).toBe(false);
    }
    expect(store.deleted.sort()).toEqual([...LEGACY_SCHEME_FILES].sort());
    // Legacy values are not reinterpreted: missing canonical file = system.
    expect(readSchemePreference()).toBe("system");
  });

  it("cleans legacy files and kv keys when the live store initializes", () => {
    store.files.set("ppipac-appearance-v2.txt", "whatsapp");
    store.files.set("ppipac-palette.txt", "custom");
    expect(getSchemePreference()).toBe("system");
    expect(store.files.has("ppipac-appearance-v2.txt")).toBe(false);
    expect(store.files.has("ppipac-palette.txt")).toBe(false);
    expect(getActiveScheme()).toBe("dark"); // System follows OS dark.
  });
});

describe("live scheme store", () => {
  it("switches live, persists and notifies subscribers", () => {
    let calls = 0;
    const unsubscribe = subscribeTheme(() => {
      calls += 1;
    });
    expect(getSchemePreference()).toBe("system");
    expect(getActiveScheme()).toBe("dark");
    const before = getThemeVersion();
    expect(setSchemePreference("light")).toBe(true);
    expect(getSchemePreference()).toBe("light");
    expect(getActiveScheme()).toBe("light");
    expect(getThemeVersion()).toBeGreaterThan(before);
    expect(calls).toBe(1);
    expect(store.files.get(M3_SCHEME_FILE)).toBe("light");
    unsubscribe();
  });

  it("updates live when System follows an OS color-scheme flip", () => {
    let calls = 0;
    const unsubscribe = subscribeTheme(() => {
      calls += 1;
    });
    getActiveScheme(); // initializes listener
    expect(store.listeners.length).toBeGreaterThan(0);
    expect(getActiveScheme()).toBe("dark");
    store.systemScheme = "light";
    for (const listener of store.listeners) listener({ colorScheme: "light" });
    expect(getActiveScheme()).toBe("light");
    expect(calls).toBe(1);
    // Unknown OS report falls back to Light.
    store.systemScheme = null;
    for (const listener of store.listeners) listener({ colorScheme: null });
    expect(getActiveScheme()).toBe("light");
    unsubscribe();
  });

  it("ignores OS flips while an explicit scheme is chosen", () => {
    getActiveScheme();
    setSchemePreference("dark");
    const version = getThemeVersion();
    store.systemScheme = "light";
    for (const listener of store.listeners) listener({ colorScheme: "light" });
    expect(getActiveScheme()).toBe("dark");
    expect(getThemeVersion()).toBe(version);
  });

  it("cleans legacy kv keys on init", async () => {
    getActiveScheme();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(store.removedKv).toContain("ppipac.appearanceExtras.v1");
  });
});
