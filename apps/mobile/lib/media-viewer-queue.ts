/**
 * Pure queue and swipe decisions for the full-screen media viewer.
 *
 * The chat screen registers every viewable photo/clip from its loaded messages
 * (chronological, album items individually) so the viewer can move between
 * them with a horizontal swipe. Unopened view-once media is deliberately left
 * out of the queue: a swipe must never spend somebody's single view.
 *
 * The release thresholds are shared with `lib/tab-swipe.ts` (distance,
 * velocity-aware flick, rubber band at the ends); the helpers here stay pure
 * and worklet-safe so they can be pinned by node tests.
 */

import type { BetaMessage } from "./types";
import { instagramPostUrlFromMetadata } from "./instagram-reel-link";
import { swipeDirection, swipeDragOffset } from "./tab-swipe";

/** Which neighbour a horizontal swipe moves to. */
export type ViewerDirection = "previous" | "next";

export interface ViewerMediaItem {
  /** Stable identity: message id plus media id. */
  key: string;
  messageId: string;
  mediaId: string;
  message: BetaMessage;
  senderLabel: string;
  kind: "image" | "video";
}

/** px of travel after which a release commits, even without speed. */
export const VIEWER_SWIPE_COMMIT_DISTANCE = 48;
/** px/s of flick speed that commits a shorter drag. */
export const VIEWER_SWIPE_COMMIT_VELOCITY = 500;
/** Minimum travel for a flick to count (mirrors `SWIPE_SLOP`). */
export const VIEWER_SWIPE_FLICK_MIN_DISTANCE = 10;
/** Rubber-band limit at the first / last item. */
export const VIEWER_SWIPE_RUBBER_LIMIT = 10;

function timeValue(message: BetaMessage): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

export function viewerMediaKey(message: BetaMessage): string | null {
  const media = message.media;
  if (!media) return null;
  const id = typeof media.id === "string" ? media.id.trim() : "";
  if (!id || id.startsWith("notification-media:")) return null;
  return `${message.id}:${media.id}`;
}

function isViewOnce(message: BetaMessage): boolean {
  return Boolean(message.view_once || message.media?.view_once);
}

function isUnopenedViewOnce(message: BetaMessage): boolean {
  if (!isViewOnce(message)) return false;
  const media = message.media;
  const viewed = Boolean(message.viewed_at || media?.viewed_at);
  const revealed = Boolean(
    message.revealed_at ||
      media?.revealed_at ||
      (message.deleted && (message.text || media)),
  );
  return !viewed && !revealed;
}

function isViewable(message: BetaMessage): boolean {
  const media = message.media;
  if (!media) return false;
  if (viewerMediaKey(message) === null) return false;
  if (media.kind !== "image" && media.kind !== "video") return false;
  if (isUnopenedViewOnce(message)) return false;
  // Shared Instagram posts have their own carousel viewer; their archived
  // preview must not enter the chat-wide swipe queue.
  if (instagramPostUrlFromMetadata(message.raw_metadata) !== null) return false;
  return true;
}

/**
 * Build the ordered viewer queue from the loaded messages (given newest-first,
 * like the chat store) in chronological send order. Album items are ordinary
 * messages here, so each becomes its own entry. Missing media, audio/documents/
 * stickers and unopened view-once media are skipped.
 */
export function buildViewerQueue(
  messagesNewestFirst: readonly BetaMessage[],
  senderLabel: (message: BetaMessage) => string,
): ViewerMediaItem[] {
  // Reverse first so equal timestamps keep send order (oldest first).
  const chronological = [...messagesNewestFirst].reverse();
  const entries: Array<{ item: ViewerMediaItem; index: number; time: number }> = [];
  for (const message of chronological) {
    if (!isViewable(message)) continue;
    const media = message.media!;
    const key = `${message.id}:${media.id}`;
    entries.push({
      index: entries.length,
      time: timeValue(message),
      item: {
        key,
        messageId: message.id,
        mediaId: media.id,
        message,
        senderLabel: senderLabel(message),
        kind: media.kind === "video" ? "video" : "image",
      },
    });
  }
  entries.sort((left, right) => left.time - right.time || left.index - right.index);
  return entries.map((entry) => entry.item);
}

/** Position of a media item in the queue, or -1 when it is not registered. */
export function viewerIndexOf(
  items: readonly ViewerMediaItem[] | null | undefined,
  key: string | null | undefined,
): number {
  if (!items || !key) return -1;
  return items.findIndex((item) => item.key === key);
}

/**
 * The neighbour index in `direction`, clamped at the ends (no wrap). Returns
 * null for an invalid index or when there is no neighbour.
 */
export function adjacentViewerIndex(
  count: number,
  index: number,
  direction: ViewerDirection,
): number | null {
  "worklet";
  if (!Number.isInteger(count) || count <= 0) return null;
  if (!Number.isInteger(index) || index < 0 || index >= count) return null;
  const next = direction === "next" ? index + 1 : index - 1;
  return next >= 0 && next < count ? next : null;
}

/**
 * Whether a released drag moves to a neighbour and which way: a leftward drag
 * (negative translation/velocity) goes to the next item, a rightward one to the
 * previous. Travel past 48 px commits, or a fast flick (>= 500 px/s) with at
 * least 10 px of same-direction travel.
 */
export function viewerSwipeDirection(
  translationX: number,
  velocityX: number,
): ViewerDirection | null {
  "worklet";
  return swipeDirection(translationX, velocityX);
}

/** The direction a released swipe should take from `index`, or null at an end. */
export function viewerSwipeTarget(
  count: number,
  index: number,
  metrics: { translationX: number; velocityX: number },
): ViewerDirection | null {
  "worklet";
  const direction = swipeDirection(metrics.translationX, metrics.velocityX);
  if (!direction) return null;
  return adjacentViewerIndex(count, index, direction) === null ? null : direction;
}

/**
 * The strip offset while the finger drags: 1:1 up to one screen width when
 * there is a neighbour in that direction, rubber-banding at the ends.
 */
export function viewerSwipeOffset(
  translationX: number,
  hasTarget: boolean,
  width: number = 100000,
): number {
  "worklet";
  return swipeDragOffset(translationX, hasTarget, width);
}
