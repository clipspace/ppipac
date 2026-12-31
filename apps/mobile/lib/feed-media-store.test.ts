import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const files = new Map<string, number>();
  const dirs = new Set<string>();
  const kvData = new Map<string, string>();
  const state = {
    active: 0,
    maxActive: 0,
    mimeType: "image/jpeg" as string | null,
    os: "android",
  };
  const downloadAsync = vi.fn();
  const savePhotoFile = vi.fn();
  return {
    files,
    dirs,
    kvData,
    state,
    downloadAsync,
    savePhotoFile,
    purgeHooks: [] as Array<() => Promise<void> | void>,
  };
});

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.state.os;
    },
  },
}));

vi.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "file:///cache/",
  getInfoAsync: vi.fn(async (uri: string) => {
    if (mocks.dirs.has(uri)) {
      return { exists: true, isDirectory: true };
    }
    if (mocks.files.has(uri)) {
      return { exists: true, size: mocks.files.get(uri) };
    }
    return { exists: false };
  }),
  makeDirectoryAsync: vi.fn(async (uri: string) => {
    mocks.dirs.add(uri);
  }),
  downloadAsync: mocks.downloadAsync,
  deleteAsync: vi.fn(async (uri: string, options?: { idempotent?: boolean }) => {
    if (mocks.files.delete(uri)) return;
    if (mocks.dirs.delete(uri)) {
      for (const file of [...mocks.files.keys()]) {
        if (file.startsWith(uri)) mocks.files.delete(file);
      }
      return;
    }
    if (!options?.idempotent) throw new Error(`missing ${uri}`);
  }),
  moveAsync: vi.fn(async ({ from, to }: { from: string; to: string }) => {
    if (!mocks.files.has(from)) throw new Error("missing source");
    const size = mocks.files.get(from) as number;
    mocks.files.delete(from);
    mocks.files.set(to, size);
  }),
  readDirectoryAsync: vi.fn(async (dir: string) => {
    if (!mocks.dirs.has(dir)) throw new Error("missing dir");
    return [...mocks.files.keys()]
      .filter((file) => file.startsWith(dir))
      .map((file) => file.slice(dir.length))
      .filter((name) => !name.includes("/"));
  }),
}));

vi.mock("./kv", () => ({
  kv: {
    getItem: vi.fn(async (key: string) => mocks.kvData.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      mocks.kvData.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      mocks.kvData.delete(key);
    }),
  },
}));

vi.mock("./i18n/locales", () => ({
  translateCurrent: (key: string) => key,
}));

vi.mock("./media", () => ({
  savePhotoFile: mocks.savePhotoFile,
  registerMediaPurgeHook: (hook: () => Promise<void> | void) => {
    mocks.purgeHooks.push(hook);
    return () => {};
  },
}));

import {
  clearFeedMediaCache,
  ensureCachedFeedMedia,
  getCachedFeedMedia,
  getCachedFeedMediaMime,
  invalidateCachedFeedMedia,
  pinFeedMedia,
  prefetchFeedPostMedia,
  prefetchFeedPostsMedia,
  pruneFeedMediaCache,
  refreshCachedFeedMediaUrl,
  saveFeedPostMedia,
  setFeedMediaDownloadContext,
} from "./feed-media-store";
import {
  FEED_MEDIA_DIR,
  FEED_MEDIA_INDEX_KEY,
  feedMediaCacheKey,
} from "./feed-media-cache";
import type { FeedPostMedia } from "./experimental-feed";

const DIR = `file:///cache/${FEED_MEDIA_DIR}`;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function defaultDownload() {
  mocks.downloadAsync.mockImplementation(
    async (_uri: string, target: string) => {
      mocks.state.active += 1;
      mocks.state.maxActive = Math.max(
        mocks.state.maxActive,
        mocks.state.active,
      );
      try {
        await new Promise<void>((resolve) => setTimeout(resolve, 1));
        mocks.files.set(target, 128);
        return {
          status: 200,
          uri: target,
          mimeType: mocks.state.mimeType,
        };
      } finally {
        mocks.state.active -= 1;
      }
    },
  );
}

function media(
  id: string,
  url: string,
  kind: FeedPostMedia["kind"] = "photo",
): FeedPostMedia {
  return {
    id,
    kind,
    url,
    videoUrl: kind === "video" ? url : null,
    width: 100,
    height: 100,
    durationMs: null,
  };
}

beforeEach(async () => {
  await clearFeedMediaCache();
  mocks.files.clear();
  mocks.dirs.clear();
  mocks.kvData.clear();
  mocks.state.active = 0;
  mocks.state.maxActive = 0;
  mocks.state.mimeType = "image/jpeg";
  mocks.state.os = "android";
  mocks.downloadAsync.mockReset();
  mocks.savePhotoFile.mockReset();
  defaultDownload();
  setFeedMediaDownloadContext("wifi", "wifi");
});

describe("feed media store policy gating and integrity", () => {
  it("does not auto-download when policy/network disallows it", async () => {
    setFeedMediaDownloadContext("off", "wifi");
    expect(await ensureCachedFeedMedia("https://cdn.example/a.jpg")).toBeNull();
    setFeedMediaDownloadContext("wifi", "cellular");
    expect(await ensureCachedFeedMedia("https://cdn.example/a.jpg")).toBeNull();
    expect(mocks.downloadAsync).not.toHaveBeenCalled();

    prefetchFeedPostMedia(
      { media: [media("m1", "https://cdn.example/a.jpg")] },
      { policy: "wifi", network: "cellular", visible: true },
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(mocks.downloadAsync).not.toHaveBeenCalled();

    setFeedMediaDownloadContext("wifi", "wifi");
    const uri = await ensureCachedFeedMedia("https://cdn.example/a.jpg");
    expect(uri).toContain(DIR);
  });

  it("discards an in-flight automatic download when the policy changes", async () => {
    setFeedMediaDownloadContext("always", "wifi");
    const gate = deferred<{
      status: number;
      uri: string;
      mimeType: string;
    }>();
    mocks.downloadAsync.mockImplementation(async (_uri: string, target: string) => {
      const result = await gate.promise;
      mocks.files.set(target, 99);
      return result;
    });
    const pending = ensureCachedFeedMedia("https://cdn.example/clip.jpg");
    await new Promise((resolve) => setTimeout(resolve, 0));
    setFeedMediaDownloadContext("wifi", "cellular");
    gate.resolve({
      status: 200,
      uri: "ignored",
      mimeType: "image/jpeg",
    });
    await expect(pending).resolves.toBeNull();
    expect([...mocks.files.keys()]).toEqual([]);
    expect(await getCachedFeedMedia("https://cdn.example/clip.jpg")).toBeNull();
  });

  it("uses response MIME for the file extension and recorded MIME", async () => {
    mocks.state.mimeType = "image/png; charset=binary";
    const local = await ensureCachedFeedMedia(
      "https://cdn.example/poster",
      "photo",
    );
    expect(local).toMatch(/\.png$/);
    expect(await getCachedFeedMediaMime(local)).toBe("image/png");
    expect(await getCachedFeedMedia("https://cdn.example/poster")).toBe(local);
    expect(
      await getCachedFeedMedia("https://cdn.example/poster", "video"),
    ).toBeNull();
  });

  it("evicts entries whose URL/kind or age no longer matches", async () => {
    const url = "https://cdn.example/a.jpg";
    const key = feedMediaCacheKey(url, "photo");
    const file = `${DIR}feed-photo-stale.jpg`;
    mocks.files.set(file, 10);
    mocks.kvData.set(
      FEED_MEDIA_INDEX_KEY,
      JSON.stringify({
        [key]: {
          key,
          url: "https://cdn.example/other.jpg",
          fileUri: file,
          kind: "photo",
          sizeBytes: 10,
          lastAccessMs: Date.now(),
        },
      }),
    );
    expect(await getCachedFeedMedia(url)).toBeNull();
    expect(mocks.files.has(file)).toBe(false);

    // Age-expired entry: treated as a miss and deleted.
    await clearFeedMediaCache();
    const oldFile = `${DIR}feed-photo-old.jpg`;
    mocks.files.set(oldFile, 10);
    mocks.kvData.set(
      FEED_MEDIA_INDEX_KEY,
      JSON.stringify({
        [key]: {
          key,
          url,
          fileUri: oldFile,
          kind: "photo",
          sizeBytes: 10,
          lastAccessMs: Date.now() - 8 * 24 * 60 * 60 * 1000,
        },
      }),
    );
    expect(await getCachedFeedMedia(url)).toBeNull();
    expect(mocks.files.has(oldFile)).toBe(false);
  });
});

describe("feed media reels preload list priority and dedupe", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

  function controlledDownloads() {
    const started: string[] = [];
    const gates = new Map<
      string,
      ReturnType<typeof deferred<{ status: number; uri: string; mimeType: string }>>
    >();
    mocks.downloadAsync.mockImplementation(async (uri: string, target: string) => {
      started.push(uri);
      let gate = gates.get(uri);
      if (!gate) {
        gate = deferred<{ status: number; uri: string; mimeType: string }>();
        gates.set(uri, gate);
      }
      await gate.promise;
      mocks.files.set(target, 64);
      return { status: 200, uri: target, mimeType: "image/jpeg" };
    });
    return { started, gates };
  }

  it("gates a reel preload list by policy and visible flag", async () => {
    prefetchFeedPostsMedia(
      [{ media: [media("m1", "https://cdn.example/ahead.jpg")] }],
      { policy: "wifi", network: "cellular", visible: true },
    );
    prefetchFeedPostsMedia(
      [{ media: [media("m2", "https://cdn.example/off.jpg")] }],
      { policy: "off", network: "wifi", visible: true },
    );
    prefetchFeedPostsMedia(
      [{ media: [media("m3", "https://cdn.example/hidden.jpg")] }],
      { policy: "wifi", network: "wifi", visible: false },
    );
    await flush();
    expect(mocks.downloadAsync).not.toHaveBeenCalled();

    prefetchFeedPostsMedia(
      [{ media: [media("m4", "https://cdn.example/ready.jpg")] }],
      { policy: "wifi", network: "wifi", visible: true, priority: "active-first" },
    );
    await flush();
    expect(mocks.downloadAsync).toHaveBeenCalledTimes(1);
  });

  it("dedupes repeated media across the preload list", async () => {
    prefetchFeedPostsMedia(
      [
        { media: [media("m1", "https://cdn.example/same.jpg")] },
        { media: [media("m2", "https://cdn.example/same.jpg")] },
      ],
      { policy: "wifi", network: "wifi", visible: true, priority: "active-first" },
    );
    await flush();
    expect(mocks.downloadAsync).toHaveBeenCalledTimes(1);
    const cached = await getCachedFeedMedia("https://cdn.example/same.jpg");
    expect(cached).toContain(DIR);
  });

  it("runs active-first media before queued reels and promotes queued active work", async () => {
    const { started, gates } = controlledDownloads();
    const ok = { status: 200, uri: "x", mimeType: "image/jpeg" };
    const busyOne = ensureCachedFeedMedia("https://cdn.example/busy-1.jpg");
    const busyTwo = ensureCachedFeedMedia("https://cdn.example/busy-2.jpg");
    await flush();
    expect(started).toEqual([
      "https://cdn.example/busy-1.jpg",
      "https://cdn.example/busy-2.jpg",
    ]);

    // Two slow transfers occupy the concurrency slots.
    const next = ensureCachedFeedMedia("https://cdn.example/next.jpg");
    await flush();
    const active = ensureCachedFeedMedia("https://cdn.example/active.jpg");
    await flush();
    expect(started).toHaveLength(2);

    // Active-first request promotes the queued active URL ahead of `next`
    // without enqueueing a duplicate download.
    prefetchFeedPostsMedia(
      [{ media: [media("a", "https://cdn.example/active.jpg")] }],
      { policy: "wifi", network: "wifi", visible: true, priority: "active-first" },
    );
    await flush();
    gates.get("https://cdn.example/busy-1.jpg")!.resolve(ok);
    await flush();
    expect(started[2]).toBe("https://cdn.example/active.jpg");
    expect(
      started.filter((uri) => uri === "https://cdn.example/active.jpg"),
    ).toHaveLength(1);

    // A new active reel jumps the normal queue before an older queued reel.
    prefetchFeedPostsMedia(
      [{ media: [media("hot", "https://cdn.example/hot.jpg")] }],
      { policy: "wifi", network: "wifi", visible: true, priority: "active-first" },
    );
    await flush();
    gates.get("https://cdn.example/busy-2.jpg")!.resolve(ok);
    await flush();
    expect(started[3]).toBe("https://cdn.example/hot.jpg");

    gates.get("https://cdn.example/active.jpg")!.resolve(ok);
    gates.get("https://cdn.example/hot.jpg")!.resolve(ok);
    await flush();
    gates.get("https://cdn.example/next.jpg")!.resolve(ok);
    await Promise.all([busyOne, busyTwo, next, active]);
    await flush();
    expect(started).toEqual([
      "https://cdn.example/busy-1.jpg",
      "https://cdn.example/busy-2.jpg",
      "https://cdn.example/active.jpg",
      "https://cdn.example/hot.jpg",
      "https://cdn.example/next.jpg",
    ]);
  });
});

describe("feed media store queue, cleanup and clear races", () => {
  it("caps concurrent downloads at two and runs the third after a slot frees", async () => {
    mocks.state.mimeType = "image/jpeg";
    const gates = [
      deferred<{ status: number; uri: string; mimeType: string }>(),
      deferred<{ status: number; uri: string; mimeType: string }>(),
      deferred<{ status: number; uri: string; mimeType: string }>(),
    ];
    let started = 0;
    mocks.downloadAsync.mockImplementation(async (_uri: string, target: string) => {
      const index = started;
      started += 1;
      mocks.state.active += 1;
      mocks.state.maxActive = Math.max(
        mocks.state.maxActive,
        mocks.state.active,
      );
      try {
        const result = await gates[index]!.promise;
        mocks.files.set(target, 50);
        return result;
      } finally {
        mocks.state.active -= 1;
      }
    });
    const pending = [
      ensureCachedFeedMedia("https://cdn.example/1.jpg"),
      ensureCachedFeedMedia("https://cdn.example/2.jpg"),
      ensureCachedFeedMedia("https://cdn.example/3.jpg"),
    ];
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(mocks.state.maxActive).toBe(2);
    expect(started).toBe(2);
    gates[0]!.resolve({ status: 200, uri: "x", mimeType: "image/jpeg" });
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(started).toBe(3);
    gates[1]!.resolve({ status: 200, uri: "x", mimeType: "image/jpeg" });
    gates[2]!.resolve({ status: 200, uri: "x", mimeType: "image/jpeg" });
    const results = await Promise.all(pending);
    expect(results.every(Boolean)).toBe(true);

    // Manual saves bypass a disallowed automatic policy.
    await clearFeedMediaCache();
    defaultDownload();
    setFeedMediaDownloadContext("off", "cellular");
    const manual = await ensureCachedFeedMedia(
      "https://cdn.example/save.jpg",
      "photo",
      { manual: true },
    );
    expect(manual).toContain(DIR);
  });

  it("prunes expired, orphan and temp files without touching pinned entries", async () => {
    mocks.dirs.add(DIR);
    const pinnedUrl = "https://cdn.example/pinned.jpg";
    const pinnedKey = feedMediaCacheKey(pinnedUrl, "photo");
    const pinnedFile = `${DIR}feed-photo-pinned.jpg`;
    mocks.files.set(pinnedFile, 20);
    mocks.files.set(`${DIR}.tmp-1-orphan.jpg`, 5);
    mocks.files.set(`${DIR}feed-photo-orphan.jpg`, 6);
    mocks.kvData.set(
      FEED_MEDIA_INDEX_KEY,
      JSON.stringify({
        [pinnedKey]: {
          key: pinnedKey,
          url: pinnedUrl,
          fileUri: pinnedFile,
          kind: "photo",
          sizeBytes: 20,
          lastAccessMs: Date.now() - 10 * 24 * 60 * 60 * 1000,
        },
      }),
    );
    const release = pinFeedMedia(pinnedUrl, "photo");
    expect(await pruneFeedMediaCache()).toBe(2);
    expect(mocks.files.has(pinnedFile)).toBe(true);
    expect(mocks.files.has(`${DIR}.tmp-1-orphan.jpg`)).toBe(false);
    expect(mocks.files.has(`${DIR}feed-photo-orphan.jpg`)).toBe(false);
    release();
    expect(await pruneFeedMediaCache()).toBe(1);
    expect(mocks.files.has(pinnedFile)).toBe(false);
  });

  it("clears the directory and discards a download that resolves after clear", async () => {
    const gate = deferred<{
      status: number;
      uri: string;
      mimeType: string;
    }>();
    mocks.downloadAsync.mockImplementation(async (_uri: string, target: string) => {
      const result = await gate.promise;
      mocks.files.set(target, 77);
      return result;
    });
    const pending = ensureCachedFeedMedia("https://cdn.example/race.jpg");
    await new Promise((resolve) => setTimeout(resolve, 0));
    await expect(clearFeedMediaCache()).resolves.toBe(true);
    gate.resolve({ status: 200, uri: "x", mimeType: "image/jpeg" });
    await expect(pending).resolves.toBeNull();
    expect([...mocks.files.keys()]).toEqual([]);
  });
});

describe("proxy downloads and cache URL refresh", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

  function videoMedia(overrides: Partial<FeedPostMedia> = {}): FeedPostMedia {
    return {
      id: "v",
      kind: "video",
      url: null,
      videoUrl: "https://scontent.cdninstagram.com/v.mp4",
      width: 720,
      height: 1280,
      durationMs: 1000,
      ...overrides,
    };
  }

  it("downloads the stable proxy URL and attaches auth only to an unsigned same-origin proxy", async () => {
    const seen: Array<{
      uri: string;
      options?: { headers?: Record<string, string> };
    }> = [];
    mocks.downloadAsync.mockImplementation(
      async (
        uri: string,
        target: string,
        options?: { headers?: Record<string, string> },
      ) => {
        seen.push({ uri, options });
        mocks.files.set(target, 64);
        return { status: 200, uri: target, mimeType: "video/mp4" };
      },
    );

    prefetchFeedPostsMedia(
      [
        {
          media: [
            videoMedia({
              streamUrl: "/api/v1/instagram/media/stream?url=cdn",
            }),
          ],
        },
      ],
      {
        policy: "wifi",
        network: "wifi",
        visible: true,
        baseUrl: "https://ppipac.test",
        token: "tok-123",
      },
    );
    await flush();
    expect(seen[0]?.uri).toBe(
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn",
    );
    expect(seen[0]?.options).toEqual({
      headers: { Authorization: "Bearer tok-123" },
    });
    expect(
      await getCachedFeedMedia(
        "https://ppipac.test/api/v1/instagram/media/stream?url=cdn",
        "video",
      ),
    ).toContain(DIR);

    var signedUrl =
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn&token=abc.def";
    prefetchFeedPostsMedia(
      [{ media: [videoMedia({ streamUrl: signedUrl })] }],
      {
        policy: "wifi",
        network: "wifi",
        visible: true,
        baseUrl: "https://ppipac.test",
        token: "tok-123",
      },
    );
    await flush();
    expect(seen[1]?.uri).toBe(signedUrl);
    expect(seen[1]?.options).toBeUndefined();
  });

  it("falls back to the direct CDN URL on an old server without a proxy", async () => {
    const seen: string[] = [];
    mocks.downloadAsync.mockImplementation(async (uri: string, target: string) => {
      seen.push(uri);
      mocks.files.set(target, 64);
      return { status: 200, uri: target, mimeType: "video/mp4" };
    });
    prefetchFeedPostsMedia(
      [{ media: [videoMedia()] }],
      {
        policy: "wifi",
        network: "wifi",
        visible: true,
        baseUrl: "https://ppipac.test",
        token: "tok-123",
      },
    );
    await flush();
    expect(seen).toEqual(["https://scontent.cdninstagram.com/v.mp4"]);
  });

  it("invalidates a corrupt cached copy so retry downloads it again", async () => {
    const url = "https://scontent.cdninstagram.com/bad.mp4";
    const first = await ensureCachedFeedMedia(url, "video");
    expect(first).toContain(DIR);
    expect(await getCachedFeedMedia(url, "video")).toBe(first);
    await invalidateCachedFeedMedia(url, "video");
    expect(await getCachedFeedMedia(url, "video")).toBeNull();
    expect(mocks.files.has(first as string)).toBe(false);
    const again = await ensureCachedFeedMedia(url, "video");
    expect(again).toContain(DIR);
  });

  it("re-keys cached bytes when a refreshed stream URL differs", async () => {
    const oldUrl = "https://ppipac.test/api/v1/instagram/media/stream?token=old";
    const newUrl = "https://ppipac.test/api/v1/instagram/media/stream?token=new";
    const cached = await ensureCachedFeedMedia(oldUrl, "video");
    expect(cached).toContain(DIR);
    const moved = await refreshCachedFeedMediaUrl(oldUrl, newUrl, "video");
    expect(moved).toBe(cached);
    expect(await getCachedFeedMedia(oldUrl, "video")).toBeNull();
    expect(await getCachedFeedMedia(newUrl, "video")).toBe(cached);
    // Unknown old URL is a no-op.
    expect(
      await refreshCachedFeedMediaUrl(
        "https://ppipac.test/api/v1/instagram/media/stream?token=missing",
        "https://ppipac.test/api/v1/instagram/media/stream?token=other",
        "video",
      ),
    ).toBeNull();
  });
});

describe("feed save outcomes", () => {
  it("caps share-sheet fallback and reports structured permission denial", async () => {
    const post = {
      media: [
        media("m1", "https://cdn.example/1.jpg"),
        media("m2", "https://cdn.example/2.jpg"),
        media("m3", "https://cdn.example/3.jpg"),
      ],
    };
    mocks.savePhotoFile.mockResolvedValue("sheet");
    const shared = await saveFeedPostMedia(post);
    expect(shared.status).toBe("shared");
    expect(shared.sheetCount).toBe(1);
    expect(mocks.savePhotoFile).toHaveBeenCalledTimes(1);

    mocks.savePhotoFile.mockReset();
    mocks.savePhotoFile.mockResolvedValue("denied");
    const denied = await saveFeedPostMedia(post);
    expect(denied.status).toBe("denied");
    expect(denied.deniedCount).toBe(1);
    expect(mocks.savePhotoFile).toHaveBeenCalledTimes(1);
    expect(mocks.savePhotoFile.mock.calls[0]?.[1]).toMatchObject({
      mimeType: "image/jpeg",
    });
  });

  it("does not mask failures behind a saved slide and reports web open honestly", async () => {
    const post = {
      media: [
        media("m1", "https://cdn.example/1.jpg"),
        media("m2", "https://cdn.example/2.jpg"),
      ],
    };
    mocks.savePhotoFile
      .mockRejectedValueOnce(new Error("write failed"))
      .mockResolvedValueOnce("gallery");
    const failed = await saveFeedPostMedia(post);
    expect(failed.status).toBe("failed");
    expect(failed.failedCount).toBe(1);
    expect(failed.savedCount).toBe(1);

    mocks.state.os = "web";
    mocks.savePhotoFile.mockReset();
    mocks.savePhotoFile.mockResolvedValue("opened");
    const web = await saveFeedPostMedia(post);
    expect(web.status).toBe("shared");
    expect(web.openedCount).toBe(1);
    expect(web.sheetCount).toBe(0);
    expect(mocks.savePhotoFile).toHaveBeenCalledTimes(1);
  });
});
