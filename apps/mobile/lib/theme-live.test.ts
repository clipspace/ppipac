import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({
  files: new Map<string, string>(),
  system: "light" as "light" | "dark",
  listeners: [] as Array<(event: { colorScheme: "light" | "dark" }) => void>,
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
    }
  },
}));

vi.mock("react-native", () => ({
  Appearance: {
    getColorScheme: () => store.system,
    addChangeListener: (listener: (event: { colorScheme: "light" | "dark" }) => void) => {
      store.listeners.push(listener);
      return { remove: () => {} };
    },
  },
  Platform: { select: (values: Record<string, string>) => values.default },
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));

vi.mock("./settings", () => ({
  kvStore: { removeItem: async () => {} },
}));

import { resetSchemeStoreForTests, setSchemePreference } from "./scheme";
import { colors, createStyles } from "./theme";

beforeEach(() => {
  store.files.clear();
  store.system = "light";
  store.listeners = [];
  resetSchemeStoreForTests();
});

describe("live theme facade", () => {
  it("rebuilds createStyles factories when the scheme changes", () => {
    const styles = createStyles(() => ({
      label: { color: colors.primary, backgroundColor: colors.surface },
      legacy: { color: colors.moss },
    })) as unknown as Record<string, Record<string, string>>;

    expect(styles.label?.color).toBe("#6750A4");
    expect(styles.label?.backgroundColor).toBe("#FEF7FF");
    expect(styles.legacy?.color).toBe("#49454F");

    expect(setSchemePreference("dark")).toBe(true);
    expect(styles.label?.color).toBe("#D0BCFF");
    expect(styles.label?.backgroundColor).toBe("#141218");
    expect(styles.legacy?.color).toBe("#CAC4D0");
  });

  it("follows OS color-scheme changes when preference is system", () => {
    expect(colors.primary).toBe("#6750A4");
    store.system = "dark";
    for (const listener of store.listeners) listener({ colorScheme: "dark" });
    expect(colors.primary).toBe("#D0BCFF");
    expect(colors.surface).toBe("#141218");
  });
});
