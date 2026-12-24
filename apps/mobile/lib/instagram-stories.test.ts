import { describe, expect, it } from "vitest";

import {
  clearFeedCache,
  readFeedStoriesCache,
  readStoriesSeen,
  writeFeedStoriesCache,
  writeStoriesSeen,
  type FeedCacheStore,
} from "./feed-cache";
import {
  FEED_STORIES_CACHE_TTL_MS,
  STORY_IMAGE_DURATION_MS,
  STORY_VIDEO_FALLBACK_DURATION_MS,
  STORIES_SEEN_TTL_MS,
  STORY_SWIPE_NAV_DISTANCE,
  STORY_SWIPE_NAV_VELOCITY,
  firstUnseenStoryUserIndex,
  isStoryItemSeen,
  isStoryUserSeen,
  markStoriesSeen,
  normalizeInstagramStoriesPage,
  normalizeInstagramStoriesTrayItem,
  normalizeInstagramStoryItem,
  parseStoriesCacheMap,
  parseStoriesSeen,
  pruneStoriesSeen,
  putStoriesCacheEntry,
  selectStoriesCacheEntry,
  serializeStoriesCacheMap,
  serializeStoriesSeen,
  storyAvatarUrl,
  storyItemDurationMs,
  storyNextPosition,
  storyOpenUrl,
  storyPreviousPosition,
  storyProgress,
  storyRelativeTime,
  storyRemainingMs,
  storySeenKey,
  storyStartPosition,
  storySwipeDragOffset,
  storySwipeNavigation,
  storySwipeShouldClose,
  storyTapAction,
  type StoriesSeenMap,
} from "./instagram-stories";
import type {
  InstagramStoriesTrayItem,
  InstagramStoryItem,
} from "./types";

const NOW = 1_800_000_000_000;

function storyItem(
  id: string,
  overrides: Partial<InstagramStoryItem> = {},
): InstagramStoryItem {
  return {
    id,
    pk: null,
    media_type: "image",
    url: `https://cdn.example/${id}.jpg`,
    thumbnail_url: null,
    width: 1080,
    height: 1920,
    duration_ms: null,
    taken_at: NOW / 1000 - 3600,
    expiring_at: NOW / 1000 + 3600,
    has_audio: false,
    ...overrides,
  };
}

function trayUser(
  username: string,
  ids: string[],
  pk = `pk-${username}`,
): InstagramStoriesTrayItem {
  return {
    user: {
      pk,
      username,
      full_name: username,
      avatar_url: null,
    },
    latest_taken_at: NOW / 1000 - 60,
    expiring_at: NOW / 1000 + 3600,
    media_count: ids.length,
    seen_count: 0,
    items: ids.map((id) => storyItem(`${pk}-${id}`)),
  };
}

function memoryStore(): FeedCacheStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
}

describe("stories payload normalization", () => {
  it("normalizes image/video items and rejects malformed entries", () => {
    const image = normalizeInstagramStoryItem(
      {
        id: "s1",
        pk: 123,
        media_type: "image",
        url: "https://cdn.example/a.jpg",
        thumbnail_url: "javascript:alert(1)",
        width: "1080",
        height: 1920,
        taken_at: NaN,
      },
      "0",
    );
    expect(image).toEqual({
      id: "s1",
      pk: "123",
      media_type: "image",
      url: "https://cdn.example/a.jpg",
      thumbnail_url: null,
      width: 1080,
      height: 1920,
      duration_ms: null,
      taken_at: null,
      expiring_at: null,
      has_audio: false,
    });

    const video = normalizeInstagramStoryItem({
      id: "s2",
      media_type: "video",
      url: "https://cdn.example/v.mp4",
      thumbnail_url: "https://cdn.example/v.jpg",
      duration_ms: 4200.7,
      taken_at: 1_700_000_000,
      expiring_at: 1_700_086_400_000,
      has_audio: true,
    });
    expect(video?.media_type).toBe("video");
    expect(video?.duration_ms).toBe(4201);
    expect(video?.taken_at).toBe(1_700_000_000);
    expect(video?.expiring_at).toBe(1_700_086_400);
    expect(video?.has_audio).toBe(true);

    expect(
      normalizeInstagramStoryItem({ id: "bad", media_type: "gif", url: "https://x" }),
    ).toBeNull();
    expect(
      normalizeInstagramStoryItem({ id: "bad", media_type: "image", url: "file:///tmp/a" }),
    ).toBeNull();
    expect(normalizeInstagramStoryItem(null)).toBeNull();
  });

  it("normalizes a tray page, hides empty items and dedupes users/items", () => {
    const page = normalizeInstagramStoriesPage({
      status: "ok",
      fetched_at: "2026-12-23T10:00:00Z",
      tray: [
        {
          user: { pk: "1", username: "@alice", full_name: "Alice" },
          media_count: 2,
          seen_count: 1,
          items: [
            {
              id: "a1",
              media_type: "video",
              url: "https://cdn.example/a1.mp4",
              duration_ms: 3000,
              taken_at: 1_700_000_000,
            },
            {
              id: "a1",
              media_type: "video",
              url: "https://cdn.example/dup.mp4",
            },
            { id: "a2", media_type: "image", url: "https://cdn.example/a2.jpg" },
          ],
        },
        {
          // Fallback unavailable: empty items must disappear from the tray.
          user: { pk: "2", username: "bob" },
          items: [],
        },
        {
          user: { pk: "3", username: "carol" },
          items: [{ id: "broken", media_type: "image", url: "" }],
        },
        {
          user: { pk: "1", username: "alice-again" },
          items: [{ id: "a3", media_type: "image", url: "https://cdn.example/a3.jpg" }],
        },
        { user: "nope", items: [] },
      ],
    });
    expect(page.fetched_at).toBe("2026-12-23T10:00:00Z");
    expect(page.tray).toHaveLength(1);
    const alice = page.tray[0]!;
    expect(alice.user.username).toBe("alice");
    expect(alice.items.map((item) => item.id)).toEqual(["a1", "a2"]);
    expect(alice.media_count).toBe(2);
    expect(alice.seen_count).toBe(1);
    expect(alice.latest_taken_at).toBe(1_700_000_000);
  });

  it("drops tray entries with no items or no user", () => {
    expect(
      normalizeInstagramStoriesTrayItem({
        user: { pk: "1", username: "a" },
        items: [],
      }),
    ).toBeNull();
    expect(normalizeInstagramStoriesTrayItem({ user: {}, items: [{}] })).toBeNull();
    expect(normalizeInstagramStoriesPage(null)).toEqual({
      tray: [],
      fetched_at: null,
    });
  });
});

describe("local stories seen state", () => {
  it("keys entries per account and rejects blank ids", () => {
    expect(storySeenKey("acc-1", "s1")).toBe("acc-1:s1");
    expect(storySeenKey("", "s1")).toBe("none:s1");
    expect(storySeenKey("acc-1", "  ")).toBe("");
  });

  it("marks items seen, expires them after 24h and caps old entries", () => {
    const map = markStoriesSeen({}, "acc", ["s1", "s2"], NOW);
    expect(map["acc:s1"]).toBe(NOW);
    expect(isStoryItemSeen(map, "acc", "s1", NOW + 1000)).toBe(true);
    expect(isStoryItemSeen(map, "acc", "s1", NOW + STORIES_SEEN_TTL_MS)).toBe(false);
    expect(isStoryItemSeen(map, "other", "s1", NOW + 1000)).toBe(false);

    const capped = pruneStoriesSeen(
      {
        old: NOW - 1000,
        fresh: NOW - 10,
        "way-too-old": NOW - STORIES_SEEN_TTL_MS - 1,
        future: NOW + 5000,
        bad: "nope" as unknown as number,
      },
      NOW,
      { ttlMs: STORIES_SEEN_TTL_MS, limit: 1 },
    );
    expect(capped).toEqual({ fresh: NOW - 10 });

    const parsed = parseStoriesSeen(
      serializeStoriesSeen({ "acc:s1": NOW, junk: "x" as unknown as number }),
      NOW,
    );
    expect(parsed).toEqual({ "acc:s1": NOW });
    expect(parseStoriesSeen("{oops", NOW)).toEqual({});
    expect(parseStoriesSeen("[]", NOW)).toEqual({});
  });

  it("dims a user's ring only after every item is seen", () => {
    const user = trayUser("alice", ["s1", "s2"]);
    const partial = markStoriesSeen({}, "acc", [user.items[0]!.id], NOW);
    expect(isStoryUserSeen(user, "acc", partial, NOW)).toBe(false);
    const full = markStoriesSeen(
      partial,
      "acc",
      [user.items[1]!.id],
      NOW + 1000,
    );
    expect(isStoryUserSeen(user, "acc", full, NOW + 1000)).toBe(true);
    expect(isStoryUserSeen({ items: [] }, "acc", full, NOW)).toBe(false);
  });

  it("finds the first unseen user and starts at their first unseen item", () => {
    const tray = [
      trayUser("alice", ["a1", "a2"]),
      trayUser("bob", ["b1"]),
    ];
    const seen = markStoriesSeen({}, "acc", [tray[0]!.items[0]!.id], NOW);
    expect(firstUnseenStoryUserIndex(tray, "acc", seen, NOW)).toBe(0);
    expect(storyStartPosition(tray, "acc", 0, seen, NOW)).toEqual({
      userIndex: 0,
      itemIndex: 1,
    });
    const allSeen = markStoriesSeen(
      seen,
      "acc",
      [tray[0]!.items[1]!.id, tray[1]!.items[0]!.id],
      NOW,
    );
    expect(firstUnseenStoryUserIndex(tray, "acc", allSeen, NOW)).toBe(0);
    expect(storyStartPosition(tray, "acc", 1, allSeen, NOW)).toEqual({
      userIndex: 1,
      itemIndex: 0,
    });
    expect(firstUnseenStoryUserIndex([], "acc", seen, NOW)).toBe(-1);
    expect(storyStartPosition([], "acc", 3, seen, NOW)).toEqual({
      userIndex: 0,
      itemIndex: 0,
    });
  });
});

describe("viewer navigation across users", () => {
  const tray = [
    trayUser("alice", ["a1", "a2"]),
    trayUser("bob", ["b1", "b2"]),
  ];

  it("advances within a user, then to the next user, then stops", () => {
    expect(storyNextPosition(tray, { userIndex: 0, itemIndex: 0 })).toEqual({
      done: false,
      position: { userIndex: 0, itemIndex: 1 },
    });
    expect(storyNextPosition(tray, { userIndex: 0, itemIndex: 1 })).toEqual({
      done: false,
      position: { userIndex: 1, itemIndex: 0 },
    });
    expect(storyNextPosition(tray, { userIndex: 1, itemIndex: 0 })).toEqual({
      done: false,
      position: { userIndex: 1, itemIndex: 1 },
    });
    expect(storyNextPosition(tray, { userIndex: 1, itemIndex: 1 })).toEqual({
      done: true,
    });
    expect(storyNextPosition([], { userIndex: 0, itemIndex: 0 })).toEqual({
      done: true,
    });
  });

  it("goes back within a user and into the previous user's last item", () => {
    expect(storyPreviousPosition(tray, { userIndex: 1, itemIndex: 1 })).toEqual({
      userIndex: 1,
      itemIndex: 0,
    });
    expect(storyPreviousPosition(tray, { userIndex: 1, itemIndex: 0 })).toEqual({
      userIndex: 0,
      itemIndex: 1,
    });
    expect(storyPreviousPosition(tray, { userIndex: 0, itemIndex: 0 })).toEqual({
      userIndex: 0,
      itemIndex: 0,
    });
    expect(storyPreviousPosition([], { userIndex: 0, itemIndex: 0 })).toEqual({
      userIndex: 0,
      itemIndex: 0,
    });
  });

  it("clamps out-of-range positions to valid neighbours", () => {
    expect(
      storyNextPosition(tray, { userIndex: 99, itemIndex: 99 }),
    ).toEqual({ done: true });
    expect(
      storyPreviousPosition(tray, { userIndex: 99, itemIndex: 99 }),
    ).toEqual({ userIndex: 1, itemIndex: 0 });
  });
});

describe("stories profile pictures", () => {
  it("keeps avatar URLs https-only and upgrades legacy http links", () => {
    expect(storyAvatarUrl("https://cdn.example/a.jpg")).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(storyAvatarUrl("http://cdn.example/a.jpg")).toBe(
      "https://cdn.example/a.jpg",
    );
    expect(storyAvatarUrl("HTTP://cdn.example/a.jpg?x=1")).toBe(
      "https://cdn.example/a.jpg?x=1",
    );
    expect(storyAvatarUrl("javascript:alert(1)")).toBeNull();
    expect(storyAvatarUrl("file:///tmp/a.jpg")).toBeNull();
    expect(storyAvatarUrl("https://u:p@cdn.example/a.jpg")).toBeNull();
    expect(storyAvatarUrl("https://cdn.example/a b.jpg")).toBeNull();
    expect(storyAvatarUrl("https:///missing-host")).toBeNull();
    expect(storyAvatarUrl("")).toBeNull();
    expect(storyAvatarUrl(null)).toBeNull();
  });

  it("preserves and sanitizes avatar_url on tray users", () => {
    const page = normalizeInstagramStoriesPage({
      tray: [
        {
          user: {
            pk: "1",
            username: "alice",
            full_name: "Alice",
            avatar_url: "http://cdn.example/a.jpg",
          },
          items: [
            { id: "a1", media_type: "image", url: "https://cdn.example/a1.jpg" },
          ],
        },
        {
          user: {
            pk: "2",
            username: "bob",
            profile_pic_url: "https://cdn.example/b.jpg",
          },
          items: [
            { id: "b1", media_type: "image", url: "https://cdn.example/b1.jpg" },
          ],
        },
        {
          user: {
            pk: "3",
            username: "carol",
            avatar_url: "javascript:alert(1)",
          },
          items: [
            { id: "c1", media_type: "image", url: "https://cdn.example/c1.jpg" },
          ],
        },
      ],
    });
    expect(page.tray).toHaveLength(3);
    expect(page.tray[0]?.user.avatar_url).toBe("https://cdn.example/a.jpg");
    expect(page.tray[1]?.user.avatar_url).toBe("https://cdn.example/b.jpg");
    expect(page.tray[2]?.user.avatar_url).toBeNull();
  });
});

describe("story timing, taps and swipe dismissal", () => {
  it("uses 5s for images and duration_ms/fallback for videos", () => {
    expect(storyItemDurationMs(storyItem("a"))).toBe(STORY_IMAGE_DURATION_MS);
    expect(
      storyItemDurationMs(
        storyItem("v", { media_type: "video", duration_ms: 4200 }),
      ),
    ).toBe(4200);
    expect(
      storyItemDurationMs(storyItem("v", { media_type: "video" })),
    ).toBe(STORY_VIDEO_FALLBACK_DURATION_MS);
  });

  it("clamps progress and remaining time", () => {
    expect(storyProgress(2500, 5000)).toBe(0.5);
    expect(storyProgress(-5, 5000)).toBe(0);
    expect(storyProgress(9000, 5000)).toBe(1);
    expect(storyProgress(1, 0)).toBe(0);
    expect(storyProgress(NaN, 5000)).toBe(0);
    expect(storyRemainingMs(2000, 5000)).toBe(3000);
    expect(storyRemainingMs(8000, 5000)).toBe(0);
    expect(storyRemainingMs(NaN, 5000)).toBe(5000);
  });

  it("maps tap zones to previous/next/toggle", () => {
    expect(storyTapAction(10, 300)).toBe("previous");
    expect(storyTapAction(150, 300)).toBe("toggle");
    expect(storyTapAction(290, 300)).toBe("next");
    expect(storyTapAction(99, 300)).toBe("previous");
    expect(storyTapAction(101, 300)).toBe("toggle");
    expect(storyTapAction(200, 300)).toBe("toggle");
    expect(storyTapAction(201, 300)).toBe("next");
    expect(storyTapAction(10, 0)).toBe("toggle");
  });

  it("closes only on a downward swipe past distance or velocity", () => {
    expect(storySwipeShouldClose(120, 0)).toBe(true);
    expect(storySwipeShouldClose(20, 1.2)).toBe(true);
    expect(storySwipeShouldClose(-200, -3)).toBe(false);
    expect(storySwipeShouldClose(40, 0.2)).toBe(false);
    expect(storySwipeShouldClose(NaN, NaN)).toBe(false);
  });

  it("resolves horizontal swipes by distance or flick velocity", () => {
    expect(storySwipeNavigation(-STORY_SWIPE_NAV_DISTANCE, 0)).toBe("next");
    expect(storySwipeNavigation(STORY_SWIPE_NAV_DISTANCE, 10)).toBe(
      "previous",
    );
    expect(
      storySwipeNavigation(-50, 0, -STORY_SWIPE_NAV_VELOCITY, 0),
    ).toBe("next");
    expect(
      storySwipeNavigation(20, 0, STORY_SWIPE_NAV_VELOCITY, 0),
    ).toBe("previous");
    expect(storySwipeNavigation(-59, 0, 0, 0)).toBe("none");
    expect(storySwipeNavigation(-20, 0, 0, 0)).toBe("none");
    expect(storySwipeNavigation(-200, 0, 400, 0)).toBe("next");
    expect(storySwipeNavigation(-70, 0, 0, 0, 40, 100)).toBe("next");
  });

  it("keeps vertical gestures, bad input and opposite flicks from navigating", () => {
    expect(storySwipeNavigation(-30, 80, -600, 0)).toBe("none");
    expect(storySwipeNavigation(-20, 40, -600, 0)).toBe("none");
    expect(
      storySwipeNavigation(-20, 0, -STORY_SWIPE_NAV_VELOCITY, -700),
    ).toBe("none");
    expect(storySwipeNavigation(NaN, 0)).toBe("none");
    expect(storySwipeNavigation(-50, NaN)).toBe("none");
    expect(storySwipeNavigation(59, 0, -500, 0)).toBe("none");
    expect(storySwipeNavigation(-10, 0, -500, 0)).toBe("next");
  });

  it("rubber-bands the drag when there is no target in that direction", () => {
    expect(storySwipeDragOffset(80, true)).toBe(80);
    expect(storySwipeDragOffset(-50, true)).toBe(-50);
    expect(storySwipeDragOffset(80, false)).toBeCloseTo(24);
    expect(storySwipeDragOffset(-80, false, 0.5)).toBeCloseTo(-40);
    expect(storySwipeDragOffset(NaN, false)).toBe(0);
  });

  it("builds the Instagram story URL and relative time safely", () => {
    const url = storyOpenUrl(
      { username: "@alice smith" },
      storyItem("1", { pk: "999_1" }),
    );
    expect(url).toBe(
      "https://www.instagram.com/stories/alice%20smith/999_1/",
    );
    expect(
      storyOpenUrl({ username: "" }, storyItem("abc")),
    ).toBe("https://www.instagram.com/stories/instagram/abc/");
    expect(storyRelativeTime(NOW / 1000 - 7200)).toMatch(/\S/);
    expect(storyRelativeTime(null)).toBe("");
    expect(storyRelativeTime(0)).toBe("");
  });
});

describe("stories tray cache", () => {
  const tray = [trayUser("alice", ["a1"])];

  it("parses/selects fresh and stale entries with a 10 minute TTL", () => {
    expect(FEED_STORIES_CACHE_TTL_MS).toBe(10 * 60 * 1000);
    const map = putStoriesCacheEntry({}, "acc", tray, 1000);
    expect(selectStoriesCacheEntry(map, "acc", 1000).status).toBe("fresh");
    expect(
      selectStoriesCacheEntry(
        map,
        "acc",
        1000 + FEED_STORIES_CACHE_TTL_MS - 1,
      ).status,
    ).toBe("fresh");
    const stale = selectStoriesCacheEntry(
      map,
      "acc",
      1000 + FEED_STORIES_CACHE_TTL_MS,
    );
    expect(stale.status).toBe("stale");
    expect(stale.entry?.tray[0]?.user.username).toBe("alice");
    expect(selectStoriesCacheEntry(map, "missing", 1000).status).toBe("miss");
    expect(selectStoriesCacheEntry(map, "", 1000).status).toBe("miss");
  });

  it("parses stored cache defensively and caps old accounts", () => {
    expect(parseStoriesCacheMap(null)).toEqual({});
    expect(parseStoriesCacheMap("{oops")).toEqual({});
    expect(parseStoriesCacheMap("[]")).toEqual({});
    const raw = serializeStoriesCacheMap({
      acc: { accountId: "acc", tray, fetchedAt: 1000 },
    });
    const parsed = parseStoriesCacheMap(
      JSON.stringify({
        ...JSON.parse(raw),
        broken: { accountId: "broken", tray: "no", fetchedAt: 5 },
        badTime: { tray: [], fetchedAt: "now" },
        empty: { tray: [], fetchedAt: 10 },
      }),
    );
    expect(Object.keys(parsed).sort()).toEqual(["acc", "empty"]);
    expect(parsed.acc?.tray[0]?.items).toHaveLength(1);

    let map = {};
    for (let index = 0; index < 4; index += 1) {
      map = putStoriesCacheEntry(map, `acc-${index}`, tray, 100 + index, 2);
    }
    expect(Object.keys(map).sort()).toEqual(["acc-2", "acc-3"]);
  });

  it("persists seen history and tray cache and clears both with the feed cache", async () => {
    const store = memoryStore();
    expect(await readStoriesSeen(store, NOW)).toEqual({});
    expect(
      await writeStoriesSeen({ "acc:s1": NOW }, store),
    ).toBe(true);
    expect(await readStoriesSeen(store, NOW + 1000)).toEqual({
      "acc:s1": NOW,
    });

    expect(
      await readFeedStoriesCache("acc", NOW, store),
    ).toEqual({ status: "miss", entry: null });
    expect(
      await writeFeedStoriesCache("acc", tray, store, { nowMs: NOW }),
    ).toBe(true);
    const hit = await readFeedStoriesCache("acc", NOW + 1000, store);
    expect(hit.status).toBe("fresh");
    expect(hit.entry?.tray[0]?.user.username).toBe("alice");

    expect(await clearFeedCache(store)).toBe(true);
    expect(await readStoriesSeen(store, NOW)).toEqual({});
    expect((await readFeedStoriesCache("acc", NOW, store)).status).toBe("miss");
  });
});
