import { describe, expect, it } from "vitest";

import type { FeedPost } from "./experimental-feed";
import { instagramShortcodeFromMediaId } from "./feed-actions";
import {
  canonicalSeenKey,
  feedSeenKey,
  keepWatchedReels,
  touchSeenKey,
  unseenReels,
} from "./feed-seen";

const PK = "3141592653589793238";

function reel(ref: string, extra: Partial<FeedPost> = {}): FeedPost {
  return {
    id: ref,
    platform: "instagram",
    author: { id: "a", username: "a", displayName: "a", avatarUrl: null },
    caption: "",
    media: [],
    sourceRef: ref,
    isReel: true,
    ...extra,
  };
}

const refs = (posts: FeedPost[]) => posts.map((post) => post.sourceRef);

describe("seen key", () => {
  it("is the same for every form Instagram uses for one reel", () => {
    const shortcode = instagramShortcodeFromMediaId(PK)!;
    const key = `instagram:${PK}`;
    expect(feedSeenKey(reel(PK))).toBe(key);
    expect(feedSeenKey(reel(`${PK}_42`))).toBe(key);
    expect(feedSeenKey(reel("reel-a-1-0", { shortcode }))).toBe(key);
    expect(feedSeenKey(reel("reel-a-1-7", { shortcode: `${shortcode}PrivateToken` }))).toBe(key);
  });

  it("upgrades keys stored by older versions and leaves others alone", () => {
    expect(canonicalSeenKey(`instagram:${PK}_42`)).toBe(`instagram:${PK}`);
    expect(canonicalSeenKey("instagram:reel-a-1-0")).toBe("instagram:reel-a-1-0");
    expect(canonicalSeenKey("tiktok:123_4")).toBe("tiktok:123_4");
  });

  it("moves a key seen again to the end of the history", () => {
    const seen = new Set(["a", "b"]);
    touchSeenKey(seen, "a");
    expect([...seen]).toEqual(["b", "a"]);
  });
});

describe("unseenReels", () => {
  it("leaves out seen Instagram reels but never curated TikTok links", () => {
    const tiktok = reel("9", { platform: "tiktok" });
    const result = unseenReels(
      [reel("1"), reel("2_7"), tiktok, reel("3")],
      new Set(["instagram:1", "instagram:2", "tiktok:9"]),
    );
    expect(refs(result)).toEqual(["9", "3"]);
  });

  it("keeps one copy of a reel that came under two ids", () => {
    expect(refs(unseenReels([reel("5"), reel("5_1")], new Set()))).toEqual(["5"]);
  });
});

describe("keepWatchedReels", () => {
  it("never moves or removes what is on screen or above it", () => {
    const current = [reel("1"), reel("2"), reel("3")];
    const next = keepWatchedReels(
      current,
      [reel("9"), reel("2", { caption: "fresh" }), reel("3")],
      "instagram:2",
    );
    expect(refs(next)).toEqual(["1", "2", "9", "3"]);
    expect(next[1]?.caption).toBe("fresh");
  });

  it("holds the very first reel too, and takes the new order before that", () => {
    const current = [reel("1"), reel("2")];
    expect(refs(keepWatchedReels(current, [reel("9"), reel("1")], "instagram:1"))).toEqual(["1", "9"]);
    expect(refs(keepWatchedReels(current, [reel("9")], null))).toEqual(["9"]);
  });
});
