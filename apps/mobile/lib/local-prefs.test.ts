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
const DEVICE_KEY = "ppipac.devicePrefs.v1";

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

describe("device preferences", () => {
  it("persists haptics and the app icon in one map", async () => {
    const { setDevicePref, getDevicePrefs } = await import("./local-prefs");

    await setDevicePref("haptics", "strong");
    await setDevicePref("appIcon", "brass");

    expect(getDevicePrefs()).toEqual({
      haptics: "strong",
      appIcon: "brass",
      pinchZoom: true,
      experimentalInstagramFeed: false,
    });
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toEqual({
      haptics: "strong",
      appIcon: "brass",
      pinchZoom: true,
      experimentalInstagramFeed: false,
    });
  });

  it("persists the experimental Instagram feed switch off by default", async () => {
    const { setDevicePref, getDevicePrefs } = await import("./local-prefs");

    expect(getDevicePrefs().experimentalInstagramFeed).toBe(false);
    await setDevicePref("experimentalInstagramFeed", true);
    expect(getDevicePrefs().experimentalInstagramFeed).toBe(true);
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toMatchObject({
      experimentalInstagramFeed: true,
    });
  });

  it("persists the pinch switch", async () => {
    const { setDevicePref, getDevicePrefs } = await import("./local-prefs");

    await setDevicePref("pinchZoom", false);

    expect(getDevicePrefs().pinchZoom).toBe(false);
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toMatchObject({
      pinchZoom: false,
    });
  });

  it("reads back a stored map and repairs unknown values", async () => {
    store.data.set(
      DEVICE_KEY,
      JSON.stringify({ haptics: "loud", appIcon: "mono" }),
    );
    const { getDevicePrefs, ensureDevicePrefs } = await import("./local-prefs");

    await ensureDevicePrefs();

    expect(getDevicePrefs()).toEqual({
      haptics: "medium",
      appIcon: "mono",
      pinchZoom: true,
      experimentalInstagramFeed: false,
    });
  });

  it("falls back to defaults when storage is corrupt", async () => {
    store.data.set(DEVICE_KEY, "{not json");
    const { getDevicePrefs, ensureDevicePrefs } = await import("./local-prefs");

    await ensureDevicePrefs();

    expect(getDevicePrefs()).toEqual({
      haptics: "medium",
      appIcon: "default",
      pinchZoom: true,
      experimentalInstagramFeed: false,
    });
  });
});
