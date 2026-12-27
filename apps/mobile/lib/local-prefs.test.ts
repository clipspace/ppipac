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
const DRAFTS_KEY = "ppipac.localDrafts.v1";
const DEVICE_KEY = "ppipac.devicePrefs.v1";

function storedDrafts(): unknown {
  return JSON.parse(store.data.get(DRAFTS_KEY) ?? "{}");
}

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

describe("draft persistence", () => {
  it("writes an emptied draft immediately over an earlier pending keystroke", async () => {
    vi.useFakeTimers();
    try {
      const { saveDraft, getDraft } = await import("./local-prefs");

      await saveDraft("a", "ahoj");
      expect(store.data.has(DRAFTS_KEY)).toBe(false);
      expect(getDraft("a")).toBe("ahoj");

      await saveDraft("a", "");
      expect(getDraft("a")).toBe("");
      expect(storedDrafts()).toEqual({});

      // The superseded keystroke timer must not resurrect the old draft.
      await vi.advanceTimersByTimeAsync(600);
      expect(storedDrafts()).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it("flushes a pending draft on demand (background save)", async () => {
    vi.useFakeTimers();
    try {
      const { saveDraft, flushDraftSave } = await import("./local-prefs");

      await saveDraft("a", "ahoj ");
      expect(store.data.has(DRAFTS_KEY)).toBe(false);

      await flushDraftSave();
      expect(storedDrafts()).toEqual({ a: "ahoj " });
    } finally {
      vi.useRealTimers();
    }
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
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toEqual({
      haptics: "strong",
      appIcon: "brass",
      pinchZoom: true,
      experimentalInstagramFeed: false,
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
  });

  it("persists the experimental feed toggle, platforms and download policy", async () => {
    const { setDevicePref, getDevicePrefs } = await import("./local-prefs");

    await setDevicePref("experimentalFeed", true);
    await setDevicePref("experimentalFeedPlatforms", ["instagram", "tiktok"]);
    await setDevicePref("experimentalFeedDownloadPolicy", "always");
    await setDevicePref("experimentalTikTokUrls", [
      "https://www.tiktok.com/@alice/video/42",
    ]);

    expect(getDevicePrefs().experimentalFeed).toBe(true);
    expect(getDevicePrefs().experimentalFeedPlatforms).toEqual([
      "instagram",
      "tiktok",
    ]);
    expect(getDevicePrefs().experimentalTikTokUrls).toEqual([
      "https://www.tiktok.com/@alice/video/42",
    ]);
    expect(getDevicePrefs().experimentalFeedDownloadPolicy).toBe("always");
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toMatchObject({
      experimentalFeed: true,
      experimentalFeedPlatforms: ["instagram", "tiktok"],
      experimentalTikTokUrls: ["https://www.tiktok.com/@alice/video/42"],
      experimentalFeedDownloadPolicy: "always",
    });
  });

  it("remembers the Experimental feed Reels tab and ranking mode", async () => {
    const {
      getDevicePrefs,
      isDevicePrefsLoaded,
      setDevicePref,
    } = await import("./local-prefs");

    expect(isDevicePrefsLoaded()).toBe(false);
    expect(getDevicePrefs().experimentalFeedInstagramKind).toBe("feed");
    expect(getDevicePrefs().experimentalFeedMode).toBe("forYou");

    await setDevicePref("experimentalFeedInstagramKind", "reels");
    await setDevicePref("experimentalFeedMode", "following");

    expect(isDevicePrefsLoaded()).toBe(true);
    expect(getDevicePrefs().experimentalFeedInstagramKind).toBe("reels");
    expect(getDevicePrefs().experimentalFeedMode).toBe("following");
    expect(JSON.parse(store.data.get(DEVICE_KEY) ?? "{}")).toMatchObject({
      experimentalFeedInstagramKind: "reels",
      experimentalFeedMode: "following",
    });
  });

  it("reads back a remembered Reels tab and repairs a bad value", async () => {
    store.data.set(
      DEVICE_KEY,
      JSON.stringify({
        experimentalFeedInstagramKind: "reels",
        experimentalFeedMode: "following",
      }),
    );
    const { ensureDevicePrefs, getDevicePrefs } = await import("./local-prefs");

    await ensureDevicePrefs();
    expect(getDevicePrefs().experimentalFeedInstagramKind).toBe("reels");
    expect(getDevicePrefs().experimentalFeedMode).toBe("following");

    vi.resetModules();
    store.data.set(
      DEVICE_KEY,
      JSON.stringify({
        experimentalFeedInstagramKind: "stories",
        experimentalFeedMode: "trending",
      }),
    );
    const reloaded = await import("./local-prefs");
    await reloaded.ensureDevicePrefs();
    expect(reloaded.getDevicePrefs().experimentalFeedInstagramKind).toBe("feed");
    expect(reloaded.getDevicePrefs().experimentalFeedMode).toBe("forYou");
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
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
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
      experimentalFeed: false,
      experimentalFeedPlatforms: ["instagram"],
      experimentalTikTokUrls: [],
      experimentalFeedDownloadPolicy: "wifi",
      experimentalFeedInstagramKind: "feed",
      experimentalFeedMode: "forYou",
    });
  });
});
