import { describe, expect, it } from "vitest";

import { feedPostKey, type FeedPost, type FeedPlatform } from "./experimental-feed";
import {
  MAX_CONSECUTIVE_SAME_AUTHOR,
  MAX_CONSECUTIVE_SAME_PLATFORM,
  engagementScore,
  feedTimestampMs,
  hashString,
  mergeRefreshedMix,
  mixFeedPosts,
  recencyDecay,
} from "./feed-mix";

const NOW = Date.parse("2026-12-23T12:00:00.000Z");

function post(
  id: string,
  options: {
    platform?: FeedPlatform;
    author?: string;
    hoursAgo?: number;
    likeCount?: number;
    commentCount?: number;
  } = {},
): FeedPost {
  const platform = options.platform ?? "instagram";
  const author = options.author ?? "ada";
  const taken =
    options.hoursAgo === undefined
      ? undefined
      : new Date(NOW - options.hoursAgo * 3_600_000).toISOString();
  return {
    id,
    platform,
    author: {
      id: author,
      username: author,
      displayName: author,
      avatarUrl: null,
    },
    caption: id,
    media: [
      {
        id: `${id}-m`,
        kind: "photo",
        url: `https://cdn.example/${id}.jpg`,
        videoUrl: null,
        width: 100,
        height: 100,
        durationMs: null,
      },
    ],
    likeCount: options.likeCount ?? 0,
    commentCount: options.commentCount ?? 0,
    takenAt: taken,
    sourceRef: id,
  };
}

function maxRuns(posts: readonly FeedPost[], pick: (post: FeedPost) => string) {
  let max = 0;
  let run = 0;
  let last: string | null = null;
  for (const item of posts) {
    const value = pick(item);
    if (value === last) run += 1;
    else {
      last = value;
      run = 1;
    }
    max = Math.max(max, run);
  }
  return max;
}

describe("feed scoring helpers", () => {
  it("hashes stably and parses timestamps", () => {
    expect(hashString("abc")).toBe(hashString("abc"));
    expect(hashString("abc")).not.toBe(hashString("abd"));
    expect(feedTimestampMs("1700000000")).toBe(1_700_000_000_000);
    expect(feedTimestampMs("1700000000000")).toBe(1_700_000_000_000);
    expect(feedTimestampMs("2026-12-23T12:00:00.000Z")).toBe(NOW);
    expect(feedTimestampMs("0")).toBeNull();
    expect(feedTimestampMs("not a date")).toBeNull();
  });

  it("decays recency and grows engagement logarithmically", () => {
    const fresh = recencyDecay(post("a", { hoursAgo: 0 }), NOW);
    const older = recencyDecay(post("a", { hoursAgo: 48 }), NOW);
    expect(fresh).toBeCloseTo(1, 3);
    expect(older).toBeCloseTo(0.5, 3);
    expect(recencyDecay(post("a"), NOW)).toBeLessThan(older);
    expect(engagementScore(post("a", { likeCount: 10 }))).toBeGreaterThan(
      engagementScore(post("a", { likeCount: 1 })),
    );
    expect(engagementScore(post("a", { likeCount: 1000 }))).toBeLessThan(4);
  });
});

describe("mixFeedPosts", () => {
  it("is deterministic for the same seed and inputs", () => {
    const posts = [
      post("i1", { platform: "instagram", author: "ada", hoursAgo: 1 }),
      post("i2", { platform: "instagram", author: "bob", hoursAgo: 2 }),
      post("t1", { platform: "tiktok", author: "cleo", hoursAgo: 3 }),
      post("t2", { platform: "tiktok", author: "dan", hoursAgo: 4 }),
    ];
    const a = mixFeedPosts(posts, { seed: "session-1", nowMs: NOW });
    const b = mixFeedPosts(posts, { seed: "session-1", nowMs: NOW });
    expect(a.map(feedPostKey)).toEqual(b.map(feedPostKey));
    expect(a).toHaveLength(4);
  });

  it("dedupes posts by platform+sourceRef", () => {
    const a = post("same", { platform: "instagram" });
    const b = post("same", { platform: "instagram" });
    const c = post("same", { platform: "tiktok" });
    const mixed = mixFeedPosts([a, b, c], { seed: "s", nowMs: NOW });
    expect(mixed).toHaveLength(2);
  });

  it("caps consecutive runs of one platform and one author when alternatives exist", () => {
    const posts: FeedPost[] = [];
    for (let index = 0; index < 8; index += 1) {
      posts.push(
        post(`i${index}`, {
          platform: "instagram",
          author: `iuser${index}`,
          hoursAgo: index * 0.1,
          likeCount: 100 - index,
        }),
      );
    }
    for (let index = 0; index < 8; index += 1) {
      posts.push(
        post(`t${index}`, {
          platform: "tiktok",
          author: `tuser${index}`,
          hoursAgo: index * 0.2,
          likeCount: 50,
        }),
      );
    }
    const mixed = mixFeedPosts(posts, {
      seed: "diversity",
      nowMs: NOW,
      platformWeights: { instagram: 2, tiktok: 1 },
    });
    expect(mixed).toHaveLength(16);
    expect(maxRuns(mixed, (p) => p.platform)).toBeLessThanOrEqual(
      MAX_CONSECUTIVE_SAME_PLATFORM,
    );
    expect(maxRuns(mixed, (p) => p.author.username)).toBeLessThanOrEqual(
      MAX_CONSECUTIVE_SAME_AUTHOR,
    );
  });

  it("caps consecutive posts by one author when distinct authors are available", () => {
    const posts: FeedPost[] = [];
    for (let index = 0; index < 4; index += 1) {
      posts.push(
        post(`i-ada-${index}`, {
          platform: "instagram",
          author: "ada",
          hoursAgo: index * 0.1,
          likeCount: 1000,
        }),
      );
      posts.push(
        post(`i-other-${index}`, {
          platform: "instagram",
          author: `other${index}`,
          hoursAgo: 5 + index,
          likeCount: 1,
        }),
      );
      posts.push(
        post(`t-ada-${index}`, {
          platform: "tiktok",
          author: "ada",
          hoursAgo: index * 0.2,
          likeCount: 1000,
        }),
      );
      posts.push(
        post(`t-other-${index}`, {
          platform: "tiktok",
          author: `tother${index}`,
          hoursAgo: 6 + index,
          likeCount: 1,
        }),
      );
    }
    const mixed = mixFeedPosts(posts, { seed: "author-cap", nowMs: NOW });
    expect(mixed).toHaveLength(16);
    expect(maxRuns(mixed, (p) => p.author.username)).toBeLessThanOrEqual(
      MAX_CONSECUTIVE_SAME_AUTHOR,
    );
  });

  it("lookahead keeps 2:1 weighted equal queues interleaved instead of a tail", () => {
    const posts: FeedPost[] = [];
    for (let index = 0; index < 4; index += 1) {
      posts.push(
        post(`i${index}`, {
          platform: "instagram",
          author: `ia${index}`,
          hoursAgo: 1,
          likeCount: 10,
        }),
      );
      posts.push(
        post(`t${index}`, {
          platform: "tiktok",
          author: `ta${index}`,
          hoursAgo: 1,
          likeCount: 10,
        }),
      );
    }
    const mixed = mixFeedPosts(posts, {
      seed: "lookahead",
      nowMs: NOW,
      platformWeights: { instagram: 2, tiktok: 1 },
    });
    const pattern = mixed.map((p) => (p.platform === "instagram" ? "I" : "T"));
    expect(pattern).toEqual(["I", "T", "I", "I", "T", "I", "T", "T"]);
    expect(maxRuns(mixed, (p) => p.platform)).toBeLessThanOrEqual(
      MAX_CONSECUTIVE_SAME_PLATFORM,
    );
  });

  it("weights platform frequency and still returns every platform", () => {
    const posts: FeedPost[] = [];
    for (let index = 0; index < 6; index += 1) {
      posts.push(post(`i${index}`, { platform: "instagram", author: `a${index}` }));
      posts.push(post(`t${index}`, { platform: "tiktok", author: `b${index}` }));
    }
    const mixed = mixFeedPosts(posts, {
      seed: "weights",
      nowMs: NOW,
      platformWeights: { instagram: 3, tiktok: 1 },
    });
    const instagram = mixed.filter((p) => p.platform === "instagram").length;
    const tiktok = mixed.filter((p) => p.platform === "tiktok").length;
    expect(instagram).toBe(6);
    expect(tiktok).toBe(6);
    // In the first half the heavier platform should appear at least as often.
    const firstHalf = mixed.slice(0, 4);
    expect(firstHalf.filter((p) => p.platform === "instagram").length).toBeGreaterThanOrEqual(
      firstHalf.filter((p) => p.platform === "tiktok").length,
    );
  });

  it("ranks fresher and more engaging posts first within a platform", () => {
    const old = post("old", { hoursAgo: 200, likeCount: 0 });
    const fresh = post("fresh", { hoursAgo: 1, likeCount: 50 });
    const popular = post("popular", { hoursAgo: 2, likeCount: 5000 });
    const mixed = mixFeedPosts([old, fresh, popular], {
      seed: "rank",
      nowMs: NOW,
    });
    expect(mixed.map((p) => p.id)).toEqual(["popular", "fresh", "old"]);
  });

  it("downweights seen and impressed posts without dropping them", () => {
    const posts = [
      post("seen", { hoursAgo: 1, likeCount: 500 }),
      post("unseen", { hoursAgo: 2, likeCount: 10 }),
      post("impressed", { hoursAgo: 0.5, likeCount: 1000 }),
    ];
    const mixed = mixFeedPosts(posts, {
      seed: "weights-down",
      nowMs: NOW,
      seenKeys: [feedPostKey(posts[0] as FeedPost)],
      impressionKeys: [feedPostKey(posts[2] as FeedPost)],
    });
    expect(mixed).toHaveLength(3);
    expect(mixed.map((p) => p.id)).toContain("seen");
    expect(mixed.map((p) => p.id)).toContain("impressed");
    // The unseen post should outrank a seen post with similar engagement.
    const seenOnly = [post("seen", { hoursAgo: 1, likeCount: 500 }), post("unseen", { hoursAgo: 1, likeCount: 500 })];
    const reordered = mixFeedPosts(seenOnly, {
      seed: "tie",
      nowMs: NOW,
      seenKeys: [feedPostKey(seenOnly[0] as FeedPost)],
    });
    expect(reordered[0]?.id).toBe("unseen");
  });

  it("uses author affinity and followed-author boost", () => {
    const alice = post("alice", { author: "alice", hoursAgo: 3, likeCount: 1 });
    const bob = post("bob", { author: "bob", hoursAgo: 3, likeCount: 1 });
    const withAffinity = mixFeedPosts([alice, bob], {
      seed: "affinity",
      nowMs: NOW,
      authorAffinity: { bob: 2 },
    });
    expect(withAffinity[0]?.author.username).toBe("bob");
    const followed = mixFeedPosts([alice, bob], {
      seed: "followed",
      nowMs: NOW,
      followedAuthors: ["alice"],
    });
    expect(followed[0]?.author.username).toBe("alice");
  });

  it("filters to followed authors/platforms only when provided", () => {
    const posts = [
      post("a", { platform: "instagram", author: "alice" }),
      post("b", { platform: "tiktok", author: "bob" }),
    ];
    const byAuthor = mixFeedPosts(posts, {
      seed: "s",
      nowMs: NOW,
      mode: "following",
      followedAuthors: ["alice"],
    });
    expect(byAuthor.map((p) => p.id)).toEqual(["a"]);
    const byPlatform = mixFeedPosts(posts, {
      seed: "s",
      nowMs: NOW,
      mode: "following",
      followedPlatforms: ["tiktok"],
    });
    expect(byPlatform.map((p) => p.id)).toEqual(["b"]);
  });

  it("switches between For you and Following ordering deterministically", () => {
    const posts = [
      post("new-low", { hoursAgo: 0.2, likeCount: 0 }),
      post("old-high", { hoursAgo: 96, likeCount: 100000 }),
    ];
    const forYou = mixFeedPosts(posts, { seed: "modes", nowMs: NOW, mode: "forYou" });
    const following = mixFeedPosts(posts, {
      seed: "modes",
      nowMs: NOW,
      mode: "following",
    });
    // For you rewards engagement more; Following rewards recency more.
    expect(forYou[0]?.id).toBe("old-high");
    expect(following[0]?.id).toBe("new-low");
  });

  it("handles a single post, empty input, and one-platform-only pools", () => {
    expect(mixFeedPosts([], { seed: "s", nowMs: NOW })).toEqual([]);
    const only = [post("a"), post("b"), post("c")];
    const mixed = mixFeedPosts(only, { seed: "s", nowMs: NOW });
    expect(mixed).toHaveLength(3);
    expect(maxRuns(mixed, (p) => p.platform)).toBeLessThanOrEqual(3);
  });

  it("merges a refreshed mix near the top without jumping a scrolled anchor", () => {
    const a = post("a");
    const b = post("b");
    const c = post("c");
    const current = [a, b, c];
    const refreshedA = { ...a, caption: "refreshed a" };
    const mixed = [
      post("new1"),
      post("new2"),
      refreshedA,
      b,
      c,
    ];
    // No anchor (at top): the fresh mix leads with new posts.
    expect(mergeRefreshedMix(current, mixed).map((p) => p.id)).toEqual([
      "new1",
      "new2",
      "a",
      "b",
      "c",
    ]);
    // Scrolled to b: up through b keeps its index; new posts follow it and
    // the refreshed version of a is used.
    const preserved = mergeRefreshedMix(
      current,
      mixed,
      feedPostKey(b),
    );
    expect(preserved.map((p) => p.id)).toEqual([
      "a",
      "b",
      "new1",
      "new2",
      "c",
    ]);
    expect(preserved[0]?.caption).toBe("refreshed a");
    // Missing anchor falls back to the fresh mixed order.
    expect(
      mergeRefreshedMix(current, mixed, "instagram:missing").map((p) => p.id),
    ).toEqual(["new1", "new2", "a", "b", "c"]);
  });
});
