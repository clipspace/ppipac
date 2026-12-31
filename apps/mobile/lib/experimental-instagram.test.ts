import { describe, expect, it } from "vitest";

import {
  appendUniqueById,
  compactInstagramCount,
  feedMediaAspect,
  INSTAGRAM_FEED_UNAVAILABLE,
  INSTAGRAM_GENERIC_ERROR,
  INSTAGRAM_OFFLINE,
  INSTAGRAM_RATE_LIMITED,
  INSTAGRAM_REELS_UNAVAILABLE,
  INSTAGRAM_SESSION_EXPIRED,
  INSTAGRAM_STORIES_UNAVAILABLE,
  instagramAccountSupportsLikes,
  instagramFeatureGate,
  instagramFeedError,
  INSTAGRAM_PERSONAL_SESSION_REQUIRED,
  instagramRelativeTime,
  isPersonalInstagramAccount,
  knownCountLabel,
  mergeInstagramPage,
  normalizeCursor,
  normalizeInstagramFeedPage,
  normalizeInstagramFeedItem,
  normalizeInstagramReelsPage,
  pickInstagramAccount,
  reelShouldPlay,
  viewCountLabel,
  walkInstagramNextPage,
} from "./experimental-instagram";
import type { BridgeAccount } from "./types";

function account(overrides: Partial<BridgeAccount> = {}): BridgeAccount {
  return {
    id: "acc-1",
    source: "instagram",
    display_name: "IG",
    remote_account_id: "1",
    status: "connected",
    last_error: null,
    capabilities: {
      text: true,
      media: true,
      attachments: false,
      reactions: false,
      replies: false,
      threads: false,
      edits: false,
      deletes: false,
      native_polls: false,
      local_polls: false,
      read_receipts: false,
      typing: false,
      presence: false,
      voice: false,
      stickers: false,
      mentions: false,
      private_reply: false,
      pin: false,
    },
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("Instagram account like capability pre-detection", () => {
  it("allows personal user sessions and hides Graph/bot likes up front", () => {
    expect(instagramAccountSupportsLikes(null)).toBe(false);
    expect(instagramAccountSupportsLikes(account())).toBe(true);
    expect(instagramAccountSupportsLikes(account({ mode: "user" }))).toBe(true);
    expect(instagramAccountSupportsLikes(account({ mode: "bot" }))).toBe(false);
    expect(
      instagramAccountSupportsLikes(
        account({
          status: "disconnected",
        }),
      ),
    ).toBe(false);
    expect(
      instagramAccountSupportsLikes({
        ...account(),
        source: "facebook",
      }),
    ).toBe(false);
    expect(
      instagramAccountSupportsLikes(
        account({
          capabilities: {
            ...account().capabilities,
            local_polls: true,
            replies: true,
            typing: true,
          },
        }),
      ),
    ).toBe(false);
  });
});

describe("Instagram feed normalization", () => {
  it("normalizes a photo page and drops malformed entries", () => {
    const page = normalizeInstagramFeedPage({
      items: [
        {
          id: "p1",
          kind: "photo",
          caption: "  hello  ",
          author: { pk: 42, username: "@alice", full_name: "" },
          taken_at: "2026-12-18T10:00:00Z",
          like_count: 12.9,
          comment_count: "3",
          media: [
            {
              id: "m1",
              kind: "photo",
              url: "https://cdn.example/a.jpg",
              width: 1080,
              height: 1350,
            },
          ],
        },
        { id: "broken" },
        null,
      ],
      next_cursor: "  cursor-2  ",
    });
    expect(page.next_cursor).toBe("cursor-2");
    expect(page.items).toHaveLength(1);
    const item = page.items[0]!;
    expect(item.author).toEqual({
      pk: "42",
      username: "alice",
      full_name: "alice",
      avatar_url: null,
    });
    expect(item.like_count).toBe(12);
    expect(item.comment_count).toBe(3);
    expect(item.caption).toBe("hello");
    expect(item.media[0]?.url).toBe("https://cdn.example/a.jpg");
  });

  it("infers carousel/video kinds and keeps video URLs", () => {
    const video = normalizeInstagramFeedItem({
      id: "v1",
      caption: "clip",
      author: { username: "bob" },
      media: [
        {
          id: "m1",
          kind: "video",
          url: "https://cdn/poster.jpg",
          video_url: "https://cdn/clip.mp4",
          duration_ms: 1200.4,
        },
      ],
    });
    expect(video?.kind).toBe("video");
    expect(video?.media[0]?.video_url).toBe("https://cdn/clip.mp4");
    expect(video?.media[0]?.duration_ms).toBe(1200);

    const carousel = normalizeInstagramFeedItem({
      id: "c1",
      author: { username: "bob" },
      media: [
        { id: "a", url: "https://cdn/a.jpg" },
        { id: "b", url: "https://cdn/b.jpg" },
      ],
    });
    expect(carousel?.kind).toBe("carousel");
    expect(carousel?.media).toHaveLength(2);
  });

  it("skips media-less posts and deduplicates ids", () => {
    const page = normalizeInstagramFeedPage({
      items: [
        { id: "a", media: [{ id: "m", url: "https://cdn/a.jpg" }] },
        { id: "a", media: [{ id: "m", url: "https://cdn/a.jpg" }] },
        { id: "b", media: [] },
      ],
    });
    expect(page.items.map((item) => item.id)).toEqual(["a"]);
    expect(page.next_cursor).toBeNull();
  });

  it("normalizes reels and requires a playable video URL", () => {
    const page = normalizeInstagramReelsPage({
      items: [
        {
          id: "r1",
          caption: "dance",
          author: { pk: "9", username: "carol", avatar_url: "https://cdn/a.jpg" },
          taken_at: "2026-12-18T10:00:00Z",
          play_count: 2500,
          like_count: 100,
          video_url: "https://cdn/reel.mp4",
          thumbnail_url: "https://cdn/thumb.jpg",
          width: 720,
          height: 1280,
          duration_ms: 15000,
        },
        { id: "r2", video_url: "" },
      ],
      next_cursor: null,
    });
    expect(page.items).toHaveLength(1);
    const reel = page.items[0]!;
    expect(reel.play_count).toBe(2500);
    expect(reel.video_url).toBe("https://cdn/reel.mp4");
    expect(reel.thumbnail_url).toBe("https://cdn/thumb.jpg");
    expect(reel.width).toBe(720);
  });

  it("normalizes stable server stream URLs from feed media, items and reels", () => {
    const proxy =
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn&token=abc";
    const feed = normalizeInstagramFeedPage({
      items: [
        {
          id: "p1",
          author: { username: "alice" },
          stream_url: proxy,
          permalink: "https://www.instagram.com/p/AbCdE12345/",
          media: [
            {
              id: "m1",
              kind: "video",
              url: "https://cdn.example/poster.jpg",
              video_url: "https://cdn.example/v.mp4",
              stream_url: proxy,
              media_proxy_url: proxy,
            },
          ],
        },
      ],
    });
    expect(feed.items[0]?.stream_url).toBe(proxy);
    expect(feed.items[0]?.media[0]?.stream_url).toBe(proxy);
    expect(feed.items[0]?.media[0]?.media_proxy_url).toBe(proxy);
    expect(feed.items[0]?.permalink).toBe(
      "https://www.instagram.com/p/AbCdE12345/",
    );

    const itemFallback = normalizeInstagramFeedItem({
      id: "p2",
      author: { username: "alice" },
      media_proxy_url: proxy,
      media: [
        {
          id: "m1",
          kind: "video",
          url: "https://cdn.example/poster.jpg",
          video_url: "https://cdn.example/v.mp4",
        },
      ],
    });
    expect(itemFallback?.media[0]?.stream_url).toBe(proxy);

    const reels = normalizeInstagramReelsPage({
      items: [
        {
          id: "r1",
          author: { username: "alice" },
          video_url: "https://cdn.example/r.mp4",
          stream_url: proxy,
          media_proxy_url: proxy,
        },
        {
          id: "r2",
          author: { username: "alice" },
          stream_url: proxy,
        },
      ],
    });
    expect(reels.items).toHaveLength(2);
    expect(reels.items[0]?.stream_url).toBe(proxy);
    expect(reels.items[1]?.video_url).toBe(proxy);
    expect(reels.items[1]?.stream_url).toBe(proxy);
    expect(
      normalizeInstagramReelsPage({
        items: [{ id: "bad", author: { username: "a" }, video_url: "file:///x.mp4" }],
      }).items,
    ).toEqual([]);
  });

  it("accepts the server's numeric timestamps and nullable optional fields", () => {
    const feed = normalizeInstagramFeedPage({
      items: [
        {
          id: "srv-feed-1",
          kind: "photo",
          caption: null,
          author: {
            pk: 7,
            username: "server_user",
            full_name: null,
            avatar_url: null,
          },
          taken_at: 1_765_000_000,
          like_count: null,
          comment_count: null,
          media: [
            {
              id: "srv-m1",
              kind: "photo",
              url: "https://cdn.example/p.jpg",
              width: 1080,
              height: 1350,
              video_url: null,
              duration_ms: null,
            },
          ],
        },
      ],
      next_cursor: null,
    });
    expect(feed.items).toHaveLength(1);
    expect(feed.items[0]?.taken_at).toBe("1765000000");
    expect(feed.items[0]?.caption).toBe("");
    expect(feed.items[0]?.like_count).toBe(0);
    expect(feed.items[0]?.comment_count).toBe(0);

    const reels = normalizeInstagramReelsPage({
      items: [
        {
          id: "srv-reel-1",
          caption: null,
          author: { pk: 7, username: "server_user", full_name: null },
          taken_at: 1_765_000_000,
          play_count: null,
          like_count: null,
          video_url: "https://cdn.example/r.mp4",
          thumbnail_url: null,
          width: 720,
          height: 1280,
          duration_ms: 0,
        },
      ],
      next_cursor: null,
    });
    expect(reels.items).toHaveLength(1);
    expect(reels.items[0]?.play_count).toBe(0);
    expect(reels.items[0]?.duration_ms).toBe(0);
    expect(reels.items[0]?.thumbnail_url).toBeNull();
  });

  it("accepts bare-array envelopes and camelCase cursors", () => {
    const feed = normalizeInstagramFeedPage([
      {
        id: "arr-feed",
        author: { username: "alice" },
        media: [{ id: "m", url: "https://cdn.example/a.jpg" }],
      },
    ]);
    expect(feed.items.map((item) => item.id)).toEqual(["arr-feed"]);
    expect(feed.next_cursor).toBeNull();

    const reels = normalizeInstagramReelsPage([
      {
        id: "arr-reel",
        video_url: "https://cdn.example/r.mp4",
        author: { username: "alice" },
      },
    ]);
    expect(reels.items.map((item) => item.id)).toEqual(["arr-reel"]);
    expect(reels.next_cursor).toBeNull();

    expect(
      normalizeInstagramFeedPage({ items: [], nextCursor: "feed-next" })
        .next_cursor,
    ).toBe("feed-next");
    expect(
      normalizeInstagramReelsPage({ items: [], nextCursor: "reels-next" })
        .next_cursor,
    ).toBe("reels-next");
  });

  it("treats zero or negative taken_at as absent", () => {
    const feed = normalizeInstagramFeedItem({
      id: "zero-feed",
      taken_at: 0,
      author: { username: "alice" },
      media: [{ id: "m", url: "https://cdn.example/a.jpg" }],
    });
    expect(feed?.taken_at).toBeNull();

    const reels = normalizeInstagramReelsPage({
      items: [
        {
          id: "zero-reel",
          video_url: "https://cdn.example/r.mp4",
          taken_at: "0",
          author: { username: "alice" },
        },
        {
          id: "neg-reel",
          video_url: "https://cdn.example/r2.mp4",
          taken_at: -5,
          author: { username: "alice" },
        },
      ],
    });
    expect(reels.items.map((item) => item.taken_at)).toEqual([null, null]);
    expect(instagramRelativeTime("0")).toBe("");
    expect(instagramRelativeTime("-5")).toBe("");
    expect(instagramRelativeTime(null)).toBe("");
    expect(instagramRelativeTime("1765000000")).not.toBe("");
  });

  it("rejects non-http(s) media, avatar and video URLs", () => {
    expect(
      normalizeInstagramFeedItem({
        id: "file-feed",
        author: { username: "alice", avatar_url: "file:///etc/passwd" },
        media: [{ id: "m", url: "file:///etc/passwd" }],
      }),
    ).toBeNull();

    const mixed = normalizeInstagramFeedItem({
      id: "mixed-feed",
      author: { username: "alice", avatar_url: "javascript:alert(1)" },
      media: [
        {
          id: "m",
          url: "data:image/png;base64,AAAA",
          video_url: "https://cdn.example/clip.mp4",
        },
      ],
    });
    expect(mixed?.author.avatar_url).toBeNull();
    expect(mixed?.media[0]?.url).toBeNull();
    expect(mixed?.media[0]?.video_url).toBe("https://cdn.example/clip.mp4");

    const reels = normalizeInstagramReelsPage({
      items: [
        {
          id: "reel-file",
          video_url: "file:///sdcard/reel.mp4",
          author: { username: "alice" },
        },
        {
          id: "reel-ok",
          video_url: "HTTPS://cdn.example/reel.mp4",
          thumbnail_url: "file:///sdcard/thumb.jpg",
          author: { username: "alice", avatar_url: "ftp://cdn.example/a.jpg" },
        },
      ],
    });
    expect(reels.items.map((item) => item.id)).toEqual(["reel-ok"]);
    expect(reels.items[0]?.thumbnail_url).toBeNull();
    expect(reels.items[0]?.author.avatar_url).toBeNull();
  });

  it("survives garbage envelopes instead of throwing", () => {
    expect(normalizeInstagramFeedPage(null)).toEqual({
      items: [],
      next_cursor: null,
    });
    expect(normalizeInstagramReelsPage("nope")).toEqual({
      items: [],
      next_cursor: null,
    });
    expect(normalizeInstagramFeedPage({ items: "nope" }).items).toEqual([]);
  });
});

describe("cursor and pagination helpers", () => {
  it("treats blank and literal-null cursors as the end", () => {
    expect(normalizeCursor("abc")).toBe("abc");
    expect(normalizeCursor("   ")).toBeNull();
    expect(normalizeCursor("null")).toBeNull();
    expect(normalizeCursor("undefined")).toBeNull();
    expect(normalizeCursor(null)).toBeNull();
    expect(normalizeCursor(12)).toBeNull();
  });

  it("appends new items in order without duplicating ids", () => {
    const merged = appendUniqueById(
      [
        { id: "1", v: "a" },
        { id: "2", v: "b" },
      ],
      [
        { id: "2", v: "dupe" },
        { id: "3", v: "c" },
      ],
    );
    expect(merged.map((item) => item.v)).toEqual(["a", "b", "c"]);
  });

  it("advances the cursor only when a page adds new ids and changes it", () => {
    const merged = mergeInstagramPage(
      [{ id: "1", v: "a" }],
      [{ id: "2", v: "b" }],
      "cursor-1",
      "cursor-2",
    );
    expect(merged.items.map((item) => item.v)).toEqual(["a", "b"]);
    expect(merged.added).toBe(1);
    expect(merged.nextCursor).toBe("cursor-2");

    // Repeated cursor is the end even when items arrived.
    expect(
      mergeInstagramPage([{ id: "1" }], [{ id: "2" }], "same", "same").nextCursor,
    ).toBeNull();

    // An empty page with a fresh cursor keeps the cursor; it is a gap, not an
    // all-duplicate page.
    const empty = mergeInstagramPage(
      [{ id: "1" }],
      [],
      "cursor-1",
      "cursor-2",
    );
    expect(empty.added).toBe(0);
    expect(empty.nextCursor).toBe("cursor-2");
  });

  it("stops auto-loading when every incoming id is a duplicate", () => {
    const merged = mergeInstagramPage(
      [
        { id: "1", v: "a" },
        { id: "2", v: "b" },
      ],
      [
        { id: "1", v: "old" },
        { id: "2", v: "old" },
      ],
      "cursor-2",
      "cursor-3",
    );
    expect(merged.items.map((item) => item.v)).toEqual(["a", "b"]);
    expect(merged.added).toBe(0);
    expect(merged.nextCursor).toBeNull();
  });
});

describe("empty-page pagination walk", () => {
  it("caps empty pages instead of requesting forever", async () => {
    let calls = 0;
    const seenCursors: string[] = [];
    const merged = await walkInstagramNextPage(
      [{ id: "existing" }],
      "cursor-0",
      async (cursor) => {
        calls += 1;
        seenCursors.push(cursor);
        return { items: [], next_cursor: `cursor-${calls}` };
      },
      { maxEmptyPageHops: 4 },
    );
    expect(calls).toBe(4);
    expect(seenCursors).toEqual([
      "cursor-0",
      "cursor-1",
      "cursor-2",
      "cursor-3",
    ]);
    expect(merged.added).toBe(0);
    expect(merged.hops).toBe(4);
    expect(merged.nextCursor).toBeNull();
    expect(merged.items.map((item) => item.id)).toEqual(["existing"]);
  });

  it("stops on a repeated cursor even before the hop budget", async () => {
    let calls = 0;
    const merged = await walkInstagramNextPage(
      [],
      "loop",
      async () => {
        calls += 1;
        return { items: [], next_cursor: "loop" };
      },
      { maxEmptyPageHops: 10 },
    );
    expect(calls).toBe(1);
    expect(merged.nextCursor).toBeNull();
  });

  it("hops past empty gaps and merges the first page with new items", async () => {
    const pages = [
      { items: [], next_cursor: "c1" },
      { items: [], next_cursor: "c2" },
      { items: [{ id: "new" }], next_cursor: "c3" },
    ];
    let index = 0;
    const merged = await walkInstagramNextPage([{ id: "old" }], "c0", async () => {
      const page = pages[Math.min(index, pages.length - 1)]!;
      index += 1;
      return page;
    });
    expect(index).toBe(3);
    expect(merged.hops).toBe(3);
    expect(merged.added).toBe(1);
    expect(merged.items.map((item) => item.id)).toEqual(["old", "new"]);
    expect(merged.nextCursor).toBe("c3");
  });

  it("stops auto-loading when a page only repeats existing ids", async () => {
    const merged = await walkInstagramNextPage([{ id: "a" }], "c0", async () => ({
      items: [{ id: "a" }],
      next_cursor: "c1",
    }));
    expect(merged.added).toBe(0);
    expect(merged.nextCursor).toBeNull();
  });

  it("stops without merging after cancellation", async () => {
    const merged = await walkInstagramNextPage(
      [{ id: "a" }],
      "c0",
      async () => ({ items: [{ id: "b" }], next_cursor: "c1" }),
      { isCancelled: () => true },
    );
    expect(merged.items.map((item) => item.id)).toEqual(["a"]);
    expect(merged.nextCursor).toBeNull();
    expect(merged.hops).toBe(0);
  });
});

describe("experimental gating", () => {
  it("is disabled when the toggle is off even with a linked account", () => {
    const gate = instagramFeatureGate(false, [account()]);
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toBe("toggle-off");
    expect(gate.account?.id).toBe("acc-1");
  });

  it("is disabled when no Instagram account is linked", () => {
    const telegram = account({ id: "tg", source: "telegram" });
    const gate = instagramFeatureGate(true, [telegram]);
    expect(gate.enabled).toBe(false);
    expect(gate.reason).toBe("no-account");
    expect(gate.account).toBeNull();
  });

  it("enables only when the toggle is on and an account is linked", () => {
    const gate = instagramFeatureGate(true, [account()]);
    expect(gate.enabled).toBe(true);
    expect(gate.reason).toBe("enabled");
  });

  it("prefers a connected Instagram account and ignores disconnected ones", () => {
    const connected = account({ id: "ok", status: "connected" });
    const errored = account({ id: "bad", status: "error" });
    const disconnected = account({ id: "off", status: "disconnected" });
    expect(pickInstagramAccount([errored, connected])?.id).toBe("ok");
    expect(pickInstagramAccount([disconnected, errored])?.id).toBe("bad");
    expect(pickInstagramAccount([disconnected])).toBeNull();
  });

  it("excludes Graph/bot Instagram accounts without a personal session", () => {
    const graph = account({
      id: "graph",
      mode: "bot",
      capabilities: {
        ...account().capabilities,
        local_polls: true,
        replies: true,
        typing: true,
      },
    });
    const graphLegacy = account({
      id: "graph-legacy",
      capabilities: {
        ...account().capabilities,
        local_polls: true,
        replies: true,
        typing: true,
      },
    });
    const personal = account({ id: "personal", mode: "user" });
    const taggedUserGraphCaps = account({
      id: "tagged-user",
      mode: "user",
      capabilities: {
        ...account().capabilities,
        local_polls: true,
        replies: true,
        typing: true,
      },
    });
    const staleConnecting = account({
      id: "stale-connecting",
      status: "connecting",
      capabilities: {
        ...account().capabilities,
        local_polls: true,
        replies: true,
        typing: true,
      },
    });
    expect(isPersonalInstagramAccount(graph)).toBe(false);
    // An older server does not tag `mode`; a connected account whose cached
    // capabilities are the source defaults must not be hard-blocked forever.
    // A real Graph account still gets the honest 409 from the bridge.
    expect(isPersonalInstagramAccount(graphLegacy)).toBe(true);
    expect(isPersonalInstagramAccount(personal)).toBe(true);
    expect(isPersonalInstagramAccount(taggedUserGraphCaps)).toBe(true);
    expect(isPersonalInstagramAccount(staleConnecting)).toBe(true);
    expect(pickInstagramAccount([graph, graphLegacy])?.id).toBe("graph-legacy");
    expect(pickInstagramAccount([graph, personal])?.id).toBe("personal");

    const noPersonal = instagramFeatureGate(true, [graph]);
    expect(noPersonal.enabled).toBe(false);
    expect(noPersonal.reason).toBe("personal-session-required");
    expect(noPersonal.account).toBeNull();

    const legacyGate = instagramFeatureGate(true, [graphLegacy]);
    expect(legacyGate.enabled).toBe(true);
    expect(legacyGate.reason).toBe("enabled");

    const both = instagramFeatureGate(true, [graph, personal]);
    expect(both.enabled).toBe(true);
    expect(both.account?.id).toBe("personal");

    // With the toggle off, explain the toggle even if only a Graph account
    // is linked; the missing-account copy waits until the feature is on.
    const off = instagramFeatureGate(false, [graph]);
    expect(off.enabled).toBe(false);
    expect(off.reason).toBe("toggle-off");
  });

  it("treats a cached account with missing capabilities as a personal session", () => {
    const legacyCache = account({
      id: "cached",
      capabilities: undefined as unknown as BridgeAccount["capabilities"],
    });
    expect(() => isPersonalInstagramAccount(legacyCache)).not.toThrow();
    expect(isPersonalInstagramAccount(legacyCache)).toBe(true);
    const gate = instagramFeatureGate(true, [legacyCache]);
    expect(gate.enabled).toBe(true);
    expect(gate.reason).toBe("enabled");

    const nullCaps = account({
      id: "null-caps",
      capabilities: null as unknown as BridgeAccount["capabilities"],
    });
    expect(isPersonalInstagramAccount(nullCaps)).toBe(true);
  });

  it("never weakens the gate for non-Instagram sources", () => {
    const botCaps = {
      ...account().capabilities,
      local_polls: true,
      replies: true,
      typing: true,
    };
    const facebook = account({
      id: "fb",
      source: "facebook",
      capabilities: botCaps,
    });
    expect(isPersonalInstagramAccount(facebook)).toBe(false);
    expect(instagramFeatureGate(true, [facebook]).enabled).toBe(false);
    expect(instagramFeatureGate(true, [facebook]).reason).toBe("no-account");
  });
});

describe("honest error copy", () => {
  it("maps expired sessions (401) to the reconnect hint", () => {
    expect(instagramFeedError({ status: 401 })).toBe(
      INSTAGRAM_SESSION_EXPIRED,
    );
    expect(instagramFeedError({ status: 400, code: "login_required" })).toBe(
      INSTAGRAM_SESSION_EXPIRED,
    );
  });

  it("maps missing endpoints (404/405/501) and gateway failures (502) to the not-available hint", () => {
    expect(instagramFeedError({ status: 404 })).toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
    expect(instagramFeedError({ status: 405 })).toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
    expect(instagramFeedError({ status: 501 })).toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
    expect(instagramFeedError({ status: 502 })).toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
    expect(
      instagramFeedError({
        status: 502,
        code: "bridge_unavailable",
        message: "Instagram reels are unavailable right now.",
      }),
    ).toBe(INSTAGRAM_FEED_UNAVAILABLE);
  });

  it("maps 429/501/502 story errors to the stories-unavailable copy", () => {
    expect(
      instagramFeedError({ status: 501, code: "unsupported_source" }, "stories"),
    ).toBe(INSTAGRAM_STORIES_UNAVAILABLE);
    expect(
      instagramFeedError({ status: 502, code: "bridge_unavailable" }, "stories"),
    ).toBe(INSTAGRAM_STORIES_UNAVAILABLE);
    expect(
      instagramFeedError({ status: 429, code: "rate_limited" }, "stories"),
    ).toBe(INSTAGRAM_RATE_LIMITED);
    expect(
      instagramFeedError({ status: 401, code: "instagram_session_expired" }, "stories"),
    ).toBe(INSTAGRAM_SESSION_EXPIRED);
  });

  it("tells offline apart from a broken feed", () => {
    expect(instagramFeedError({ status: 0 })).toBe(INSTAGRAM_OFFLINE);
    expect(instagramFeedError(new Error("boom"))).not.toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
  });

  it("maps spaced session/login messages to the reconnect hint", () => {
    expect(
      instagramFeedError({
        status: 400,
        message: "Instagram session expired. Sign in again.",
      }),
    ).toBe(INSTAGRAM_SESSION_EXPIRED);
    expect(
      instagramFeedError({ status: 403, code: "login required" }),
    ).toBe(INSTAGRAM_SESSION_EXPIRED);
    expect(
      instagramFeedError({
        status: 401,
        code: "instagram_session_expired",
        message: "Instagram session expired. Sign in again to browse.",
      }),
    ).toBe(INSTAGRAM_SESSION_EXPIRED);
  });

  it("maps 409 unsupported_capability to the personal-login hint", () => {
    expect(
      instagramFeedError({
        status: 409,
        code: "unsupported_capability",
        message: "Instagram browsing requires a personal Instagram session.",
      }),
    ).toBe(INSTAGRAM_PERSONAL_SESSION_REQUIRED);
    expect(
      instagramFeedError({
        status: 409,
        message: "Instagram browsing requires a personal Instagram session.",
      }),
    ).toBe(INSTAGRAM_PERSONAL_SESSION_REQUIRED);
  });

  it("maps rate limits and server errors honestly", () => {
    expect(instagramFeedError({ status: 429 })).toBe(INSTAGRAM_RATE_LIMITED);
    expect(
      instagramFeedError({ status: 429, code: "too_many_requests" }),
    ).toBe(INSTAGRAM_RATE_LIMITED);
    expect(instagramFeedError({ status: 500 })).toBe(INSTAGRAM_GENERIC_ERROR);
    expect(
      instagramFeedError({ status: 503, code: "internal_error" }),
    ).toBe(INSTAGRAM_GENERIC_ERROR);
  });

  it("reports the server's honest Instagram messages", () => {
    expect(
      instagramFeedError({
        status: 401,
        message: "Instagram session expired. Sign in again to browse.",
      }),
    ).toBe(INSTAGRAM_SESSION_EXPIRED);
    expect(
      instagramFeedError({
        status: 502,
        code: "bridge_unavailable",
        message: "Instagram feed is unavailable right now.",
      }),
    ).toBe(INSTAGRAM_FEED_UNAVAILABLE);
    expect(instagramFeedError({ status: 404 })).toBe(
      INSTAGRAM_FEED_UNAVAILABLE,
    );
    expect(instagramFeedError({ status: 502 }, "reels")).toBe(
      INSTAGRAM_REELS_UNAVAILABLE,
    );
    expect(instagramFeedError({ status: 404 }, "reels")).toBe(
      INSTAGRAM_REELS_UNAVAILABLE,
    );
    expect(
      instagramFeedError(
        {
          status: 502,
          code: "bridge_unavailable",
          message: "Instagram reels are unavailable right now.",
        },
        "reels",
      ),
    ).toBe(INSTAGRAM_REELS_UNAVAILABLE);
    // Session/rate-limit copy is shared between feed and reels.
    expect(instagramFeedError({ status: 401 }, "reels")).toBe(
      INSTAGRAM_SESSION_EXPIRED,
    );
    expect(instagramFeedError({ status: 429 }, "reels")).toBe(
      INSTAGRAM_RATE_LIMITED,
    );
    expect(instagramFeedError({ status: 0 }, "reels")).toBe(INSTAGRAM_OFFLINE);
  });
});

describe("view helpers", () => {
  it("formats counts compactly and promotes at the suffix boundary", () => {
    expect(compactInstagramCount(0)).toBe("0");
    expect(compactInstagramCount(999)).toBe("999");
    expect(compactInstagramCount(1200)).toBe("1.2K");
    expect(compactInstagramCount(12_400)).toBe("12.4K");
    expect(compactInstagramCount(999_949)).toBe("999.9K");
    expect(compactInstagramCount(999_950)).toBe("1M");
    expect(compactInstagramCount(999_999)).toBe("1M");
    expect(compactInstagramCount(1_000_000)).toBe("1M");
  });

  it("clamps feed media aspect ratios", () => {
    expect(feedMediaAspect(null)).toBe(1);
    expect(
      feedMediaAspect({
        id: "m",
        kind: "photo",
        url: "u",
        width: 100,
        height: 1000,
        video_url: null,
        duration_ms: null,
      }),
    ).toBe(0.6);
    expect(
      feedMediaAspect({
        id: "m",
        kind: "photo",
        url: "u",
        width: 4000,
        height: 1000,
        video_url: null,
        duration_ms: null,
      }),
    ).toBe(1.91);
  });

  it("plays a reel only when visible, focused and in the foreground", () => {
    expect(reelShouldPlay(1, 1, true, true)).toBe(true);
    expect(reelShouldPlay(1, 2, true, true)).toBe(false);
    expect(reelShouldPlay(1, 1, false, true)).toBe(false);
    expect(reelShouldPlay(1, 1, true, false)).toBe(false);
  });
});

describe("count labels", () => {
  it("shows a reported zero but never an unknown count", () => {
    expect(knownCountLabel(0)).toBe("0");
    expect(knownCountLabel(12_400)).toBe(compactInstagramCount(12_400));
    for (const value of [undefined, null, Number.NaN, -1]) {
      expect(knownCountLabel(value)).toBeNull();
    }
  });

  it("never shows zero views", () => {
    expect(viewCountLabel(0)).toBeNull();
    expect(viewCountLabel(null)).toBeNull();
    expect(viewCountLabel(7)).toBe("7");
  });
});
