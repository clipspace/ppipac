import { describe, expect, it } from "vitest";

import {
  dictionaries,
  isDictionaryLoaded,
  loadDictionary,
  translate,
} from "./locales";

describe("lazy locale loading", () => {
  it("boots with English only and falls back while another locale imports", () => {
    expect(isDictionaryLoaded("en")).toBe(true);
    expect(isDictionaryLoaded("cs")).toBe(false);
    expect(dictionaries.cs).toBeUndefined();
    // Pending locale: no crash, English copy is shown instead of a raw key.
    expect(translate("cs", "common.cancel")).toBe("Cancel");
  });

  it("imports the requested dictionary once and serves synchronous lookups", async () => {
    const [first, second] = await Promise.all([
      loadDictionary("cs"),
      loadDictionary("cs"),
    ]);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(isDictionaryLoaded("cs")).toBe(true);
    expect(translate("cs", "common.cancel")).toBe("Zrušit");
    await expect(loadDictionary("cs")).resolves.toBe(true);
  });

  it("English is always ready without an import", async () => {
    await expect(loadDictionary("en")).resolves.toBe(true);
  });
});
