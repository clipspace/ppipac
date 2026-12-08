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

/**
 * Two messages share a bubble group only when they are the same person on the
 * same day, close in time, and neither starts a new subject (a reply, media or
 * poll always gets its own group). Bubbles read as one block only then.
 */
function sameGroup(older: BetaMessage, newer: BetaMessage): boolean {
  if (older.direction !== newer.direction) return false;
  if (older.sender_id !== newer.sender_id) return false;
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
      showMeta: !(older && sameGroup(older, message)),
      showTime: !(newer && sameGroup(message, newer)),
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
