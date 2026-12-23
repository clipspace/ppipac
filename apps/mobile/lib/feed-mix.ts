/**
 * Pure mixing algorithm for the experimental multi-platform feed.
 *
 * Each platform keeps its own score-ordered queue. Platforms are interleaved
 * with a deterministic weighted round-robin (smooth weighted round-robin
 * credit) and capped so no platform or author runs more than twice in a row.
 * Scores combine recency decay, log engagement and platform/author affinity;
 * already seen posts and 2-second impressions are downweighted.
 */

import {
  FEED_PLATFORMS,
  feedPostKey,
  type FeedPlatform,
  type FeedPost,
} from "./experimental-feed";

export type FeedMode = "forYou" | "following";

export const MAX_CONSECUTIVE_SAME_PLATFORM = 2;
export const MAX_CONSECUTIVE_SAME_AUTHOR = 2;
export const FEED_RECENCY_HALF_LIFE_HOURS = 48;
export const FEED_SEEN_DOWNWEIGHT = 0.25;
export const FEED_IMPRESSION_DOWNWEIGHT = 0.3;
export const DEFAULT_FEED_PLATFORM_WEIGHTS: Record<FeedPlatform, number> = {
  instagram: 1,
  tiktok: 1,
};
export const DEFAULT_FEED_PLATFORM_AFFINITY: Record<FeedPlatform, number> = {
  instagram: 0.15,
  tiktok: 0.1,
};

export interface FeedMixOptions {
  /** Session seed: the same posts/options/seed always mix the same way. */
  seed?: string | number;
  nowMs?: number;
  mode?: FeedMode;
  seenKeys?: Iterable<string>;
  impressionKeys?: Iterable<string>;
  /** Optional follow filter; omitted means use the whole source pool. */
  followedAuthors?: Iterable<string>;
  followedPlatforms?: Iterable<FeedPlatform>;
  platformWeights?: Partial<Record<FeedPlatform, number>>;
  platformAffinity?: Partial<Record<FeedPlatform, number>>;
  authorAffinity?: Record<string, number>;
}

function normalizeAuthorKey(value: string): string {
  return value.trim().replace(/^@+/, "").toLowerCase();
}

/** FNV-1a 32-bit: stable, dependency-free tie breaking. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function createFeedSessionSeed(nowMs: number = Date.now()): string {
  return `${Math.floor(nowMs).toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
}

/** Parse seconds, milliseconds or an ISO timestamp into epoch ms. */
export function feedTimestampMs(value: string | undefined | null): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    const numeric = Number(trimmed);
    if (!Number.isFinite(numeric) || numeric <= 0) return null;
    return numeric >= 1_000_000_000_000 ? numeric : numeric * 1000;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function recencyDecay(
  post: Pick<FeedPost, "takenAt">,
  nowMs: number,
  halfLifeHours: number = FEED_RECENCY_HALF_LIFE_HOURS,
): number {
  const timestamp = feedTimestampMs(post.takenAt);
  // Unknown age gets a modest fixed score instead of looking brand new.
  if (timestamp === null) return 0.35;
  const ageHours = Math.max(0, nowMs - timestamp) / 3_600_000;
  const halfLife = halfLifeHours > 0 ? halfLifeHours : 48;
  return Math.pow(0.5, ageHours / halfLife);
}

export function engagementScore(post: FeedPost): number {
  const likes = Math.max(0, post.likeCount ?? 0);
  const comments = Math.max(0, post.commentCount ?? 0);
  const views = Math.max(0, post.viewCount ?? 0);
  return Math.log10(1 + likes + 2 * comments + views / 20);
}

function scorePost(
  post: FeedPost,
  options: {
    seed: string;
    nowMs: number;
    mode: FeedMode;
    seen: ReadonlySet<string>;
    impressions: ReadonlySet<string>;
    followedAuthors: ReadonlySet<string>;
    platformAffinity: Record<FeedPlatform, number>;
    authorAffinity: Record<string, number>;
  },
): number {
  const key = feedPostKey(post);
  const recency = recencyDecay(post, options.nowMs);
  const engagement = engagementScore(post);
  const affinity =
    (options.platformAffinity[post.platform] ?? 0) * 0.5 +
    (options.authorAffinity[normalizeAuthorKey(post.author.username)] ?? 0);
  const followed = options.followedAuthors.has(
    normalizeAuthorKey(post.author.username),
  )
    ? 0.75
    : 0;
  // Seeded jitter only explores in For you; Following stays predictable.
  const jitter =
    options.mode === "forYou"
      ? ((hashString(`${options.seed}:jitter:${key}`) % 1000) / 1000 - 0.5) *
        0.12
      : 0;
  const recencyWeight = options.mode === "following" ? 1.5 : 0.9;
  // Following is closer to chronological; For you rewards engagement.
  const engagementWeight = options.mode === "following" ? 0.08 : 0.45;
  let score =
    recency * recencyWeight +
    engagement * engagementWeight +
    affinity +
    followed +
    jitter;
  if (options.seen.has(key)) score *= FEED_SEEN_DOWNWEIGHT;
  if (options.impressions.has(key)) score *= FEED_IMPRESSION_DOWNWEIGHT;
  return Math.max(0, score);
}

function toKeySet(values: Iterable<string> | undefined): Set<string> {
  const set = new Set<string>();
  if (!values) return set;
  for (const value of values) set.add(value);
  return set;
}

function toAuthorSet(values: Iterable<string> | undefined): Set<string> {
  const set = new Set<string>();
  if (!values) return set;
  for (const value of values) {
    const normalized = normalizeAuthorKey(value);
    if (normalized) set.add(normalized);
  }
  return set;
}

function toPlatformSet(
  values: Iterable<FeedPlatform> | undefined,
): Set<FeedPlatform> {
  const set = new Set<FeedPlatform>();
  if (!values) return set;
  for (const value of values) {
    if (FEED_PLATFORMS.includes(value)) set.add(value);
  }
  return set;
}

/**
 * Mix posts from several platforms into one scroll order.
 * The same pool order/options/seed always returns the same order.
 */
export function mixFeedPosts(
  posts: readonly FeedPost[],
  options: FeedMixOptions = {},
): FeedPost[] {
  const seed = String(options.seed ?? "ppipac-feed");
  const nowMs = options.nowMs ?? Date.now();
  const mode: FeedMode = options.mode === "following" ? "following" : "forYou";
  const seen = toKeySet(options.seenKeys);
  const impressions = toKeySet(options.impressionKeys);
  const followedAuthors = toAuthorSet(options.followedAuthors);
  const followedPlatforms = toPlatformSet(options.followedPlatforms);
  const platformAffinity: Record<FeedPlatform, number> = {
    ...DEFAULT_FEED_PLATFORM_AFFINITY,
    ...options.platformAffinity,
  };
  const platformWeights: Record<FeedPlatform, number> = {
    ...DEFAULT_FEED_PLATFORM_WEIGHTS,
    ...options.platformWeights,
  };
  for (const platform of FEED_PLATFORMS) {
    if (
      !Number.isFinite(platformWeights[platform]) ||
      platformWeights[platform] <= 0
    ) {
      platformWeights[platform] = 1;
    }
  }
  const authorAffinity: Record<string, number> = {};
  for (const [author, weight] of Object.entries(options.authorAffinity ?? {})) {
    if (Number.isFinite(weight)) {
      authorAffinity[normalizeAuthorKey(author)] = weight;
    }
  }

  const scoring = {
    seed,
    nowMs,
    mode,
    seen,
    impressions,
    followedAuthors,
    platformAffinity,
    authorAffinity,
  };

  // Dedupe by platform+sourceRef and apply an optional follow filter.
  const unique = new Map<string, FeedPost>();
  for (const post of posts) {
    const key = feedPostKey(post);
    if (unique.has(key)) continue;
    const author = normalizeAuthorKey(post.author.username);
    const hasAuthorFilter = followedAuthors.size > 0;
    const hasPlatformFilter = followedPlatforms.size > 0;
    if (hasAuthorFilter && !followedAuthors.has(author)) continue;
    if (hasPlatformFilter && !followedPlatforms.has(post.platform)) continue;
    unique.set(key, post);
  }

  const scored = [...unique.entries()].map(([key, post]) => ({
    key,
    post,
    score: scorePost(post, scoring),
  }));

  const queues = new Map<FeedPlatform, typeof scored>();
  for (const platform of FEED_PLATFORMS) queues.set(platform, []);
  for (const entry of scored) {
    queues.get(entry.post.platform)?.push(entry);
  }
  for (const queue of queues.values()) {
    queue.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const ha = hashString(`${seed}:tie:${a.key}`);
      const hb = hashString(`${seed}:tie:${b.key}`);
      return ha - hb;
    });
  }

  const credits: Record<FeedPlatform, number> = {
    instagram: 0,
    tiktok: 0,
  };
  const result: FeedPost[] = [];
  let lastPlatform: FeedPlatform | null = null;
  let platformRun = 0;
  let lastAuthor = "";
  let authorRun = 0;
  const total = scored.length;

  while (result.length < total) {
    const active = FEED_PLATFORMS.filter(
      (platform) => (queues.get(platform)?.length ?? 0) > 0,
    );
    if (active.length === 0) break;

    let totalWeight = 0;
    for (const platform of active) {
      credits[platform] += platformWeights[platform];
      totalWeight += platformWeights[platform];
    }

    const capAllowed =
      active.length > 1
        ? active.filter(
            (platform) =>
              platform !== lastPlatform ||
              platformRun < MAX_CONSECUTIVE_SAME_PLATFORM,
          )
        : active;
    let candidates = capAllowed.length > 0 ? capAllowed : active;

    // Lookahead: avoid consuming a platform so early that the leftovers of
    // another platform would be forced into one long tail run. For example
    // weights 2:1 over equal 8/8 queues must still finish II TT II TT.
    if (active.length > 1 && candidates.length > 1) {
      const totalRemaining = active.reduce(
        (sum, platform) => sum + (queues.get(platform)?.length ?? 0),
        0,
      );
      const feasible = candidates.filter((platform) => {
        const after: Partial<Record<FeedPlatform, number>> = {};
        for (const q of active) {
          const length = queues.get(q)?.length ?? 0;
          after[q] = q === platform ? length - 1 : length;
        }
        const left = totalRemaining - 1;
        return active.every((q) => {
          const count = after[q] ?? 0;
          if (count <= 0) return true;
          const separators = left - count;
          return count <= MAX_CONSECUTIVE_SAME_PLATFORM * (separators + 1);
        });
      });
      if (feasible.length > 0) candidates = feasible;
    }

    let chosen = candidates[0] as FeedPlatform;
    let chosenCredit = credits[chosen];
    let chosenTie = hashString(`${seed}:platform:${chosen}:${result.length}`);
    for (const platform of candidates.slice(1)) {
      const credit = credits[platform];
      const tie = hashString(`${seed}:platform:${platform}:${result.length}`);
      if (credit > chosenCredit || (credit === chosenCredit && tie < chosenTie)) {
        chosen = platform;
        chosenCredit = credit;
        chosenTie = tie;
      }
    }

    credits[chosen] -= totalWeight;
    const queue = queues.get(chosen);
    if (!queue || queue.length === 0) continue;

    // Prefer a post from an author who has not hit the run cap; if every
    // remaining post is by the same author, relaxing beats stalling.
    let pickIndex = queue.findIndex((entry) => {
      const author = normalizeAuthorKey(entry.post.author.username);
      const run = author === lastAuthor ? authorRun : 0;
      return run < MAX_CONSECUTIVE_SAME_AUTHOR;
    });
    if (pickIndex < 0) pickIndex = 0;
    const [picked] = queue.splice(pickIndex, 1);
    if (!picked) continue;

    const pickedAuthor = normalizeAuthorKey(picked.post.author.username);
    if (picked.post.platform === lastPlatform) platformRun += 1;
    else {
      lastPlatform = picked.post.platform;
      platformRun = 1;
    }
    if (pickedAuthor === lastAuthor) authorRun += 1;
    else {
      lastAuthor = pickedAuthor;
      authorRun = 1;
    }
    result.push(picked.post);
  }

  return result;
}

/**
 * Merge a background refresh's freshly mixed order into the displayed list.
 *
 * At the top (or with no viewable anchor) the fresh mix replaces the list so
 * newly fetched posts land near the top. Once the person has scrolled, every
 * post up to and including the viewable anchor keeps its index, so replacing
 * the state never jumps the content under their thumb; the refreshed suffix
 * still follows the new mix order with new posts right below the anchor.
 */
export function mergeRefreshedMix(
  current: readonly FeedPost[],
  mixed: readonly FeedPost[],
  anchorKey?: string | null,
): FeedPost[] {
  if (!anchorKey) return [...mixed];
  const freshByKey = new Map<string, FeedPost>();
  for (const post of mixed) freshByKey.set(feedPostKey(post), post);
  const anchorIndex = current.findIndex(
    (post) => feedPostKey(post) === anchorKey,
  );
  if (anchorIndex <= 0 || !freshByKey.has(anchorKey)) return [...mixed];
  const prefix = current
    .slice(0, anchorIndex + 1)
    .map((post) => freshByKey.get(feedPostKey(post)) ?? post);
  const prefixKeys = new Set(prefix.map(feedPostKey));
  const rest = mixed.filter((post) => !prefixKeys.has(feedPostKey(post)));
  return [...prefix, ...rest];
}
