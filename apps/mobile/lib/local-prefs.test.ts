/**
 * The per-chat prefs map must not keep empty entries around: a chat whose only
 * pref was its wallpaper should disappear when that wallpaper is cleared.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, string>() }));

vi.mock("./settings", () => ({
  kvStore: {
    getItem: async (key: string) => store.data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.data.set(key, value);
    },
  },
}));

const PREFS_KEY = "ppipac.localChatPrefs.v1";

function stored(): unknown {
  return JSON.parse(store.data.get(PREFS_KEY) ?? "{}");
}

beforeEach(() => {
  store.data.clear();
  // The module caches the map in memory, so each test needs a fresh copy.
  vi.resetModules();
});

describe("clearing chat wallpapers", () => {
  it("drops a chat whose only pref was its wallpaper", async () => {
    store.data.set(
      PREFS_KEY,
      JSON.stringify({
        a: { wallpaper: "file:///a.jpg" },
        b: { starred: true, wallpaper: "file:///b.jpg" },
        c: { pinned: true },
      }),
    );
    const { clearAllChatWallpapers } = await import("./local-prefs");

    const removed = await clearAllChatWallpapers();

    expect(removed).toEqual(["file:///a.jpg", "file:///b.jpg"]);
    expect(stored()).toEqual({
      b: { starred: true },
      c: { pinned: true },
    });
  });

  it("does not leave an empty entry when one wallpaper is cleared", async () => {
    store.data.set(
      PREFS_KEY,
      JSON.stringify({ a: { wallpaper: "file:///a.jpg" } }),
    );
    const { setChatWallpaper } = await import("./local-prefs");

    await setChatWallpaper("a", null);

    expect(stored()).toEqual({});
  });
});
