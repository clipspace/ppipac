/**
 * Which reels are shown again.
 *
 * Every post already on screen once is remembered on this device. The regular
 * feed only ranks those lower, but Reels leaves them out: Instagram happily
 * re-serves the same clips. The exclusion always works on a snapshot taken when
 * the list was loaded, so watching a reel never removes it from the session.
 */

import { feedPostKey, type FeedPost } from "./experimental-feed";

/** Extra pages fetched at most when everything so far was already seen. */
export const UNSEEN_PAGE_BUDGET = 5;

type SeenPost = Pick<FeedPost, "id" | "platform" | "sourceRef" | "shortcode">;

const SHORTCODE_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** The media pk inside `pk` or `pk_authorid`, or null. */
function mediaPk(value: string): string | null {
  return /^(\d{1,30})(?:_\d{1,30})?$/.exec(value)?.[1] ?? null;
}

/** Decode the public shortcode; private ones append a token after 11 chars. */
function pkFromShortcode(shortcode: string | undefined): string | null {
  const code = (shortcode ?? "").trim().slice(0, 11);
  if (!/^[A-Za-z0-9_-]{5,11}$/.test(code)) return null;
  let value = 0n;
  for (const char of code) {
    value = value * 64n + BigInt(SHORTCODE_ALPHABET.indexOf(char));
  }
  return value > 0n ? value.toString() : null;
}

/**
 * Stable identity of a post across accounts and refreshes. Instagram returns
 * the same reel as `pk`, as `pk_authorid`, or without any id, in which case the
 * app invents an index-based one that changes with every load.
 */
export function feedSeenKey(post: SeenPost): string {
  if (post.platform === "instagram") {
    const pk =
      mediaPk((post.sourceRef || post.id).trim()) ??
      pkFromShortcode(post.shortcode);
    if (pk) return `instagram:${pk}`;
  }
  return feedPostKey(post);
}

/** Bring keys stored by older versions to the same form. */
export function canonicalSeenKey(key: string): string {
  const prefix = "instagram:";
  if (!key.startsWith(prefix)) return key;
  const pk = mediaPk(key.slice(prefix.length));
  return pk ? `${prefix}${pk}` : key;
}

/** Remember a key as the most recent one, so the history cap drops it last. */
export function touchSeenKey(seen: Set<string>, key: string): void {
  seen.delete(key);
  seen.add(key);
}

/**
 * Posts Reels may show. Curated TikTok links are the person's own list and are
 * never left out. The same reel under two id forms is kept once.
 */
export function unseenReels(
  posts: readonly FeedPost[],
  excluded: ReadonlySet<string>,
): FeedPost[] {
  const kept = new Set<string>();
  return posts.filter((post) => {
    const key = feedSeenKey(post);
    if (kept.has(key)) return false;
    if (post.platform === "instagram" && excluded.has(key)) return false;
    kept.add(key);
    return true;
  });
}

/**
 * Swap in a refreshed order without touching anything up to and including the
 * reel on screen; only its fields (such as a renewed avatar URL) are updated.
 */
export function keepWatchedReels(
  current: readonly FeedPost[],
  mixed: readonly FeedPost[],
  visibleKey: string | null,
): FeedPost[] {
  const index = visibleKey
    ? current.findIndex((post) => feedPostKey(post) === visibleKey)
    : -1;
  if (index < 0) return [...mixed];
  const fresh = new Map(mixed.map((post) => [feedSeenKey(post), post]));
  const head = current.slice(0, index + 1);
  const headKeys = new Set(head.map(feedSeenKey));
  return [
    ...head.map((post) => {
      const next = fresh.get(feedSeenKey(post));
      return next && feedPostKey(next) === feedPostKey(post) ? next : post;
    }),
    ...mixed.filter((post) => !headKeys.has(feedSeenKey(post))),
  ];
}
