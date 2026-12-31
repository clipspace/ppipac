//Co-created by ai DeepSeek V4.1 Flash 1017
import type { Message } from "@ppipac/contracts";

import { dayKey, formatDayLabel } from "./format";
import { translateCurrent } from "./i18n/locales";
import {
  canPairMediaCaption,
  isLinkedCaptionMessage,
  isLinkedMediaMessage,
} from "./media-group";
import type { BetaMessage } from "./types";
import { isHiddenSystemMessage } from "./system-message";

export type ConversationItem =
  | {
      kind: "message";
      key: string;
      message: BetaMessage;
      /** First (oldest) message of a group: sender name and avatar go here. */
      showMeta: boolean;
      /** Last (newest) message of a group: time, ticks and the tail corner. */
      showTime: boolean;
    }
  | {
      kind: "mediaGroup";
      key: string;
      /** Visual half: older, keeps reply/thread metadata and the viewer item. */
      media: BetaMessage;
      /** Text half: newer linked caption row. */
      caption: BetaMessage;
      showMeta: boolean;
      showTime: boolean;
    }
  | {
      kind: "day";
      key: string;
      label: string;
    }
  | {
      kind: "album";
      key: string;
      /** Oldest first: the grid reads in send order. */
      messages: BetaMessage[];
      showMeta: boolean;
      showTime: boolean;
    };

const GROUP_WINDOW_MS = 5 * 60 * 1000;
/**
 * How many rows may sit between a linked caption and its media row. The
 * server stamps the caption 1 ms after the media, but another device's message
 * can land between their timestamps; a small bounded look-ahead keeps the pair
 * together without scanning the whole history for an orphan caption.
 */
const MAX_MEDIA_GROUP_GAP = 8;
/**
 * Largest grid one album bubble may mount. A history import can contain
 * hundreds of consecutive photos; folding the whole run into one album mounts
 * every tile (and requests every thumbnail) at once. Split into extra album
 * rows of at most this many tiles.
 */
export const MAX_ALBUM_MESSAGES = 6;

function timeValue(message: BetaMessage): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/** Identity of one author, for deciding which bubbles share a block. */
export type SenderKey = (message: BetaMessage) => string;

/**
 * Two messages share a bubble group when they are the same person on the same
 * day and close in time. A reply, a photo or a poll does not start a new run:
 * WhatsApp keeps one name + avatar across all of them, and the newest bubble
 * still owns the tail. A deleted placeholder always stands alone.
 */
function sameGroup(
  older: BetaMessage,
  newer: BetaMessage,
  senderKey: SenderKey,
): boolean {
  if (older.kind === "system" || newer.kind === "system") return false;
  if (older.direction !== newer.direction) return false;
  if (senderKey(older) !== senderKey(newer)) return false;
  if (dayKey(older.timestamp) !== dayKey(newer.timestamp)) return false;
  if (Math.abs(timeValue(older) - timeValue(newer)) > GROUP_WINDOW_MS) {
    return false;
  }
  if (older.deleted || newer.deleted) return false;
  return true;
}

/**
 * A photo or clip that may join an album. A sticker, a view-once item, a
 * caption or a reply stays its own bubble: each needs its own chrome. A
 * reacted photo or an outgoing photo with read receipts also stays out of the
 * grid: `AlbumRow` has no reaction chips or seen-by line, and folding it into
 * an album would silently drop them.
 */
function albumEligible(message: BetaMessage): boolean {
  return Boolean(
    message.media &&
      (message.kind === "image" || message.kind === "video") &&
      message.status !== "failed" &&
      !message.view_once &&
      !message.deleted &&
      // A linked media+caption pair is rendered by its own grouped item; an
      // orphan media half must not be folded into an album and lose its link.
      !isLinkedMediaMessage(message) &&
      !isLinkedCaptionMessage(message) &&
      !message.text &&
      !message.reply_to &&
      !message.poll &&
      (message.reactions?.length ?? 0) === 0 &&
      (message.reads?.length ?? 0) === 0,
  );
}

function sameAlbum(
  older: BetaMessage,
  newer: BetaMessage,
  senderKey: SenderKey,
): boolean {
  return (
    albumEligible(older) && albumEligible(newer) && sameGroup(older, newer, senderKey)
  );
}

/**
 * Build the inverted-list data. Messages arrive newest-first; a day separator
 * for a newer day is appended after that day's block, which places it above the
 * block once the list is inverted.
 *
 * In this order, a group's *newest* message is on top and its *oldest* at the
 * bottom, so `showTime` marks the newest (time under the text) and `showMeta`
 * marks the oldest (sender name above the group).
 */
export function buildConversationItems(
  messagesNewestFirst: BetaMessage[],
  senderKey: SenderKey = (message) => message.sender_id,
): ConversationItem[] {
  const items: ConversationItem[] = [];
  let currentDay: string | null = null;
  let dayAnchor: string | null = null;
  /** Media rows already folded into an earlier linked caption's bubble. */
  const consumed = new Set<number>();

  const nextUnconsumed = (from: number): BetaMessage | undefined => {
    for (let index = from; index < messagesNewestFirst.length; index += 1) {
      if (!consumed.has(index)) return messagesNewestFirst[index];
    }
    return undefined;
  };
  const previousUnconsumed = (from: number): BetaMessage | undefined => {
    for (let index = from; index >= 0; index -= 1) {
      if (!consumed.has(index)) return messagesNewestFirst[index];
    }
    return undefined;
  };
  /**
   * Find this caption's linked media row a bounded number of rows older on
   * the same day. Unrelated newer rows stay in their slots; the matching media
   * row is marked consumed so it is not drawn twice.
   */
  const findLinkedMedia = (captionIndex: number, day: string): number | null => {
    const caption = messagesNewestFirst[captionIndex]!;
    const limit = Math.min(
      messagesNewestFirst.length,
      captionIndex + 1 + MAX_MEDIA_GROUP_GAP,
    );
    for (let index = captionIndex + 1; index < limit; index += 1) {
      if (consumed.has(index)) continue;
      const candidate = messagesNewestFirst[index]!;
      // Rows are newest-first: crossing into a different day means no link.
      if (dayKey(candidate.timestamp) !== day) break;
      if (canPairMediaCaption(candidate, caption)) return index;
    }
    return null;
  };

  for (let index = 0; index < messagesNewestFirst.length; index += 1) {
    if (consumed.has(index)) continue;
    const message = messagesNewestFirst[index]!;
    // Legacy generic/empty system placeholders draw nothing; skip them before
    // day anchors and grouping so they leave no blank row or orphan date.
    if (isHiddenSystemMessage(message)) continue;
    const day = dayKey(message.timestamp);
    if (currentDay && day !== currentDay) {
      items.push({
        kind: "day",
        key: `day-${currentDay}`,
        label: formatDayLabel(dayAnchor ?? message.timestamp),
      });
    }
    if (day !== currentDay) {
      currentDay = day;
      dayAnchor = message.timestamp;
    }

    // The server stores a split media+caption send newest-first as
    // [caption, ...maybe an unrelated row..., media]. Pair the linked caption
    // with its media within a small bounded window on the same day; an
    // unpaired row falls back to the ordinary message path below.
    if (isLinkedCaptionMessage(message)) {
      const mediaIndex = findLinkedMedia(index, day);
      if (mediaIndex !== null) {
        const media = messagesNewestFirst[mediaIndex]!;
        consumed.add(mediaIndex);
        const older = nextUnconsumed(index + 1);
        const newer = previousUnconsumed(index - 1);
        items.push({
          kind: "mediaGroup",
          // Same key as the media row's own message bubble, so the optimistic
          // single bubble → split pair transition keeps the row mounted.
          key: media.client_id || media.id,
          media,
          caption: message,
          // The group is rendered at the caption's slot; its visible neighbours
          // are the rows adjacent to that slot, not the folded media's old slot.
          showMeta: !(older && sameGroup(older, message, senderKey)),
          showTime: !(newer && sameGroup(message, newer, senderKey)),
        });
        continue;
      }
    }

    // Consecutive photos/clips from one sender in one window are one grid
    // bubble. The album stays inside a day (sameAlbum checks it), so no day
    // separator can be skipped by consuming the run.
    if (albumEligible(message)) {
      // Consumed rows are folded into an earlier media group and not rendered,
      // so scan past them and compare each surviving candidate with the last
      // photo already collected into this album.
      const run: BetaMessage[] = [message];
      let end = index + 1;
      while (end < messagesNewestFirst.length && run.length < MAX_ALBUM_MESSAGES) {
        if (consumed.has(end)) {
          end += 1;
          continue;
        }
        const candidate = messagesNewestFirst[end]!;
        if (!sameAlbum(candidate, run[run.length - 1]!, senderKey)) break;
        run.push(candidate);
        end += 1;
      }
      if (run.length > 1) {
        const newest = run[0]!;
        const oldest = run[run.length - 1]!;
        const older = nextUnconsumed(end);
        const newer = previousUnconsumed(index - 1);
        items.push({
          kind: "album",
          // The oldest id is stable while newer photos join the same album.
          key: `album-${oldest.client_id || oldest.id}`,
          messages: [...run].reverse(),
          showMeta: !(older && sameGroup(older, oldest, senderKey)),
          showTime: !(newer && sameGroup(newest, newer, senderKey)),
        });
        index = end - 1;
        continue;
      }
    }

    const older = nextUnconsumed(index + 1);
    const newer = previousUnconsumed(index - 1);
    items.push({
      kind: "message",
      // The client id survives the optimistic `local:*` → saved id swap, so
      // FlashList keeps the bubble mounted across the send reconcile.
      key: message.client_id || message.id,
      message,
      showMeta: !(older && sameGroup(older, message, senderKey)),
      showTime: !(newer && sameGroup(message, newer, senderKey)),
    });
  }

  if (currentDay) {
    items.push({
      kind: "day",
      key: `day-${currentDay}`,
      label: formatDayLabel(dayAnchor ?? new Date()),
    });
  }

  return items;
}

/** Floor between two "load older" requests, in ms. */
export const OLDER_LOAD_GAP_MS = 400;

/**
 * Where the reader sits relative to the top of an inverted list.
 *
 * An inverted chat list puts the oldest message at the visual top, so the page
 * loader lives at the maximum scroll offset. `threshold` is the same multiple
 * of the viewport height `FlashList` uses for `onEndReachedThreshold`.
 *
 * Unknown metrics (before the first scroll event, or a zero-height layout) are
 * reported as "near", so the list's own math stays in charge instead of a
 * guessed position blocking a real load.
 */
export function isNearInvertedTop(metrics: {
  offset: number;
  contentHeight: number;
  visibleLength: number;
  threshold?: number;
}): boolean {
  const { offset, contentHeight, visibleLength, threshold = 0.5 } = metrics;
  if (!(contentHeight > 0) || !(visibleLength > 0)) return true;
  return Math.ceil(offset + visibleLength) >= contentHeight - threshold * visibleLength;
}

/**
 * Decide whether an `onEndReached` call may start a page load.
 *
 * Necessary because FlashList resets its own "already fired" flag every time
 * the data array is replaced. In this app any incoming message, reaction,
 * receipt or poll vote replaces it, so a burst of events near the top of the
 * history can queue several page loads in the middle of a flick — and the
 * fetch re-renders the whole list while the finger is still moving.
 *
 * `retryInMs > 0` means the request was refused only because of the cooldown;
 * the caller should come back once so a page is never silently dropped.
 */
export function planOlderPageLoad(input: {
  hasMore: boolean;
  fetching: boolean;
  nearTop: boolean;
  /** Timestamp of the last accepted request; 0 when none ran yet. */
  lastCallAt: number;
  now: number;
  gapMs?: number;
}): { load: boolean; retryInMs: number } {
  const { hasMore, fetching, nearTop, lastCallAt, now, gapMs = OLDER_LOAD_GAP_MS } = input;
  if (!hasMore || fetching || !nearTop) return { load: false, retryInMs: 0 };
  const waited = now - lastCallAt;
  if (waited < gapMs) return { load: false, retryInMs: gapMs - waited };
  return { load: true, retryInMs: 0 };
}

export function replyLabel(
  reply: BetaMessage | null | undefined,
  chatTitle: string,
): string {
  if (!reply) return translateCurrent("message.earlierMessage");
  if (reply.direction === "outgoing") return translateCurrent("chat.you");
  return chatTitle;
}

export function messageMap(messages: BetaMessage[]): Map<string, BetaMessage> {
  const map = new Map<string, BetaMessage>();
  for (const message of messages) map.set(message.id, message);
  return map;
}
