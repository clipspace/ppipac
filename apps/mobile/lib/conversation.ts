//Co-created by ai DeepSeek V4.1 Flash 1017
import type { Message } from "@ppipac/contracts";

import { dayKey, formatDayLabel } from "./format";
import type { BetaMessage } from "./types";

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
      kind: "day";
      key: string;
      label: string;
    };

const GROUP_WINDOW_MS = 5 * 60 * 1000;

function timeValue(message: BetaMessage): number {
  const value = new Date(message.timestamp).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/** Identity of one author, for deciding which bubbles share a block. */
export type SenderKey = (message: BetaMessage) => string;

/**
 * Two messages share a bubble group only when they are the same person on the
 * same day, close in time, and neither starts a new subject (a reply, media or
 * poll always gets its own group). Bubbles read as one block only then.
 */
function sameGroup(
  older: BetaMessage,
  newer: BetaMessage,
  senderKey: SenderKey,
): boolean {
  if (older.direction !== newer.direction) return false;
  if (senderKey(older) !== senderKey(newer)) return false;
  if (dayKey(older.timestamp) !== dayKey(newer.timestamp)) return false;
  if (Math.abs(timeValue(older) - timeValue(newer)) > GROUP_WINDOW_MS) {
    return false;
  }
  if (older.reply_to || newer.reply_to) return false;
  if (older.media || newer.media || older.poll || newer.poll) return false;
  if (older.deleted || newer.deleted) return false;
  return true;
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

  messagesNewestFirst.forEach((message, index) => {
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

    const older = messagesNewestFirst[index + 1];
    const newer = messagesNewestFirst[index - 1];
    items.push({
      kind: "message",
      key: message.id,
      message,
      showMeta: !(older && sameGroup(older, message, senderKey)),
      showTime: !(newer && sameGroup(message, newer, senderKey)),
    });
  });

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
  if (!reply) return "Earlier message";
  if (reply.direction === "outgoing") return "You";
  return chatTitle;
}

export function messageMap(messages: BetaMessage[]): Map<string, BetaMessage> {
  const map = new Map<string, BetaMessage>();
  for (const message of messages) map.set(message.id, message);
  return map;
}
