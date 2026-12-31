import { describe, expect, it } from "vitest";

import {
  feedMediaAspect,
  feedPostFromInstagramFeedItem,
  feedPostFromInstagramReel,
  feedPostKey,
  feedPostsFromInstagramPage,
  feedPostsFromInstagramReelsPage,
  mergeFeedPosts,
  normalizeStoredFeedPage,
  normalizeStoredFeedPost,
  withFreshAuthorAvatars,
  withFreshFeedMedia,
  type FeedPost,
} from "./experimental-feed";
import type {
  InstagramFeedItem,
  InstagramReelItem,
} from "./types";

function feedItem(overrides: Partial<InstagramFeedItem> = {}): InstagramFeedItem {
  return {
    id: "post-1",
    kind: "photo",
    caption: "hello",
    author: {
      pk: "42",
      username: "ada",
      full_name: "Ada Lovelace",
      avatar_url: "https://cdn.example/a.jpg",
    },
    taken_at: "1700000000",
    like_count: 12,
    comment_count: 3,
    media: [
      {
        id: "m1",
        kind: "photo",
        url: "https://cdn.example/p.jpg",
        width: 1000,
        height: 800,
        video_url: null,
        duration_ms: null,
      },
    ],
    ...overrides,
  };
}

function reelItem(overrides: Partial<InstagramReelItem> = {}): InstagramReelItem {
  return {
    id: "reel-1",
    caption: "clip",
    author: {
      pk: "7",
      username: "bob",
      full_name: "Bob",
      avatar_url: null,
    },
    taken_at: "1700000100",
    play_count: 500,
    like_count: 40,
    video_url: "https://cdn.example/v.mp4",
    thumbnail_url: "https://cdn.example/t.jpg",
    width: 720,
    height: 1280,
    duration_ms: 15000,
    ...overrides,
  };
}

describe("experimental feed normalizers", () => {
  it("maps an Instagram feed item into a platform-tagged FeedPost", () => {
    const post = feedPostFromInstagramFeedItem(feedItem());
    expect(post).toEqual({
      id: "post-1",
      platform: "instagram",
      author: {
        id: "42",
        username: "ada",
        displayName: "Ada Lovelace",
        avatarUrl: "https://cdn.example/a.jpg",
      },
      caption: "hello",
      media: [
        {
          id: "m1",
          kind: "photo",
          url: "https://cdn.example/p.jpg",
          videoUrl: null,
          width: 1000,
          height: 800,
          durationMs: null,
        },
      ],
      likeCount: 12,
      commentCount: 3,
      takenAt: "1700000000",
      sourceRef: "post-1",
    });
    expect(feedPostKey(post)).toBe("instagram:post-1");
  });

  it("maps reels to a single video post with poster and view count", () => {
    const post = feedPostFromInstagramReel(reelItem());
    expect(post.platform).toBe("instagram");
    expect(post.sourceRef).toBe("reel-1");
    expect(post.media).toEqual([
      {
        id: "reel-1-video",
        kind: "video",
        url: "https://cdn.example/t.jpg",
        videoUrl: "https://cdn.example/v.mp4",
        width: 720,
        height: 1280,
        durationMs: 15000,
      },
    ]);
    expect(post.viewCount).toBe(500);
    expect(post.likeCount).toBe(40);
    expect(post.isReel).toBe(true);

    const withMediaId = feedPostFromInstagramReel(
      reelItem({
        id: "reel-bob-1700000100-0",
        media_id: "3996242083173720380_7",
      }),
    );
    expect(withMediaId.id).toBe("reel-bob-1700000100-0");
    expect(withMediaId.sourceRef).toBe("3996242083173720380_7");
    expect(feedPostKey(withMediaId)).toBe(
      "instagram:3996242083173720380_7",
    );
    expect(feedPostKey(withMediaId)).not.toContain("reel-");

    const withShortcode = feedPostFromInstagramReel(
      reelItem({
        id: "3996242083173720380_7",
        shortcode: "Dd1gQBsCWE8",
        permalink: "https://www.instagram.com/reel/Dd1gQBsCWE8/",
      }),
    );
    expect(withShortcode.shortcode).toBe("Dd1gQBsCWE8");
    expect(withShortcode.permalink).toBe(
      "https://www.instagram.com/reel/Dd1gQBsCWE8/",
    );
  });

  it("maps pages and preserves order", () => {
    const feedPosts = feedPostsFromInstagramPage({
      items: [feedItem({ id: "a" }), feedItem({ id: "b" })],
      next_cursor: "c1",
    });
    expect(feedPosts.map((post) => post.sourceRef)).toEqual(["a", "b"]);
    const reelPosts = feedPostsFromInstagramReelsPage({
      items: [reelItem({ id: "r1" })],
      next_cursor: null,
    });
    expect(reelPosts.map((post) => post.sourceRef)).toEqual(["r1"]);
  });

  it("dedupes by platform+sourceRef when merging pools", () => {
    const a = feedPostFromInstagramFeedItem(feedItem({ id: "same" }));
    const b = feedPostFromInstagramFeedItem(feedItem({ id: "same", caption: "dup" }));
    const c = feedPostFromInstagramFeedItem(feedItem({ id: "other" }));
    const merged = mergeFeedPosts([a], [b, c]);
    expect(merged).toHaveLength(2);
    expect(merged[0]?.caption).toBe("hello");
  });

  it("validates cached posts and drops malformed ones", () => {
    const valid = {
      id: "cached-1",
      platform: "instagram",
      author: { id: "1", username: "ada" },
      caption: "cached",
      media: [{ id: "m", kind: "video", videoUrl: "https://cdn.example/v.mp4" }],
      likeCount: "7",
      takenAt: 1700000000,
      sourceRef: "cached-1",
      permalink: "https://instagram.com/p/cached",
    };
    const post = normalizeStoredFeedPost(valid);
    expect(post).not.toBeNull();
    expect(post?.likeCount).toBe(7);
    expect(post?.media[0]?.kind).toBe("video");
    expect(post?.takenAt).toBe("1700000000");
    const cachedReel = normalizeStoredFeedPost({
      ...valid,
      shortcode: "Dd1gQBsCWE8",
      isReel: true,
    });
    expect(cachedReel?.shortcode).toBe("Dd1gQBsCWE8");
    expect(cachedReel?.isReel).toBe(true);
    expect(normalizeStoredFeedPost({ ...valid, platform: "facebook" })).toBeNull();
    expect(
      normalizeStoredFeedPost({ ...valid, media: [{ id: "x", kind: "photo" }] }),
    ).toBeNull();
    expect(normalizeStoredFeedPost("junk")).toBeNull();
  });

  it("normalizes a stored page defensively", () => {
    const good = normalizeStoredFeedPost({
      id: "p1",
      platform: "instagram",
      author: { username: "ada" },
      media: [{ id: "m", kind: "photo", url: "https://cdn.example/a.jpg" }],
    });
    const page = normalizeStoredFeedPage({
      items: [good, good, null, { id: "broken" }],
      nextCursor: "  next-1 ",
    });
    expect(page.items.map((post) => post.id)).toEqual(["p1"]);
    expect(page.nextCursor).toBe("next-1");
    expect(normalizeStoredFeedPage("nope")).toEqual({
      items: [],
      nextCursor: null,
    });
  });

  it("clamps media aspect ratios into the card range", () => {
    const base = {
      id: "m",
      kind: "photo" as const,
      url: "https://cdn.example/a.jpg",
      videoUrl: null,
      width: null,
      height: null,
      durationMs: null,
    };
    expect(feedMediaAspect(null)).toBe(1);
    expect(feedMediaAspect(base)).toBe(1);
    expect(feedMediaAspect({ ...base, width: 100, height: 100 })).toBe(1);
    expect(feedMediaAspect({ ...base, width: 10, height: 100 })).toBe(0.6);
    expect(feedMediaAspect({ ...base, width: 100, height: 10 })).toBe(1.91);
  });
});

describe("stable stream URLs", () => {
  it("maps server stream_url/media_proxy_url into FeedPostMedia and cache", () => {
    const proxy =
      "https://ppipac.test/api/v1/instagram/media/stream?url=cdn&token=abc";
    const post = feedPostFromInstagramFeedItem(
      feedItem({
        kind: "video",
        media: [
          {
            id: "m1",
            kind: "video",
            url: "https://cdn.example/p.jpg",
            width: 100,
            height: 100,
            video_url: "https://cdn.example/v.mp4",
            duration_ms: 1000,
            stream_url: proxy,
            media_proxy_url: proxy,
          },
        ],
      }),
    );
    expect(post.media[0]?.videoUrl).toBe("https://cdn.example/v.mp4");
    expect(post.media[0]?.streamUrl).toBe(proxy);

    const fromAlias = feedPostFromInstagramFeedItem(
      feedItem({
        kind: "video",
        media: [
          {
            id: "m1",
            kind: "video",
            url: "https://cdn.example/p.jpg",
            width: 100,
            height: 100,
            video_url: "https://cdn.example/v.mp4",
            duration_ms: 1000,
            media_proxy_url: proxy,
          },
        ],
      }),
    );
    expect(fromAlias.media[0]?.streamUrl).toBe(proxy);

    const reel = feedPostFromInstagramReel(
      reelItem({ stream_url: proxy, media_proxy_url: proxy }),
    );
    expect(reel.media[0]?.streamUrl).toBe(proxy);

    const itemFallback = feedPostFromInstagramFeedItem(
      feedItem({
        kind: "video",
        stream_url: proxy,
        media: [
          {
            id: "m1",
            kind: "video",
            url: "https://cdn.example/p.jpg",
            width: 100,
            height: 100,
            video_url: "https://cdn.example/v.mp4",
            duration_ms: 1000,
          },
        ],
      }),
    );
    expect(itemFallback.media[0]?.streamUrl).toBe(proxy);

    const stored = normalizeStoredFeedPost({
      id: "p1",
      platform: "instagram",
      author: { username: "ada" },
      media: [
        {
          id: "m1",
          kind: "video",
          url: "https://cdn.example/p.jpg",
          videoUrl: "https://cdn.example/v.mp4",
          stream_url: proxy,
          streamUrl: proxy,
        },
      ],
    });
    expect(stored?.media[0]?.streamUrl).toBe(proxy);
  });

  it("adopts fresh stream URLs when merging duplicate posts in a refreshed pool", () => {
    const oldUrl = "https://cdn.example/expired-v.mp4";
    const proxy =
      "https://ppipac.test/api/v1/instagram/media/stream?url=v&token=new";
    const oldPost = feedPostFromInstagramReel(
      reelItem({ video_url: oldUrl }),
    );
    const freshPost = feedPostFromInstagramReel(
      reelItem({ video_url: oldUrl, stream_url: proxy }),
    );
    const merged = mergeFeedPosts([oldPost], [freshPost]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.media[0]?.streamUrl).toBeUndefined();
    expect(withFreshFeedMedia([oldPost], [freshPost])[0]?.media[0]?.streamUrl).toBe(
      proxy,
    );
    expect(merged[0]?.caption).toBe(oldPost.caption);
    expect(withFreshFeedMedia([oldPost], [])[0]).toBe(oldPost);
  });
});

describe("unknown counts", () => {
  it("leaves unreported counts out instead of claiming zero", () => {
    const post = feedPostFromInstagramFeedItem(
      feedItem({
        like_count: 0,
        comment_count: 0,
        like_count_unknown: true,
        comment_count_unknown: true,
      }),
    );
    expect(post.likeCount).toBeUndefined();
    expect(post.commentCount).toBeUndefined();
    expect(
      feedPostFromInstagramFeedItem(feedItem({ comment_count: 0 })).commentCount,
    ).toBe(0);
  });
});

describe("withFreshAuthorAvatars", () => {
  const post = (ref: string, author: string, avatarUrl: string | null): FeedPost => ({
    ...feedPostFromInstagramFeedItem(feedItem({ id: ref })),
    author: { id: author, username: author, displayName: author, avatarUrl },
  });

  it("copies an author's newest avatar onto older posts", () => {
    const old = [post("1", "ada", "https://cdn/old"), post("2", "bob", "https://cdn/b")];
    const next = withFreshAuthorAvatars(old, [post("9", "ada", "https://cdn/new")]);
    expect(next.map((entry) => entry.author.avatarUrl)).toEqual([
      "https://cdn/new",
      "https://cdn/b",
    ]);
    expect(next[1]).toBe(old[1]);
  });

  it("keeps the same array when nothing changes or the avatar is missing", () => {
    const old = [post("1", "ada", "https://cdn/old")];
    expect(withFreshAuthorAvatars(old, [post("9", "ada", null)])).toBe(old);
  });
});
