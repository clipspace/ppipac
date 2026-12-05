import type { Message } from "@ppipac/contracts";

import { dayKey, formatDayLabel } from "./format";
import type { BetaMessage } from "./types";

export type ConversationItem =
  | {
      kind: "message";
      key: string;
      message: BetaMessage;
      showMeta: boolean;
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
 * Build the inverted-list data. Messages arrive newest-first; a day separator
 * for a newer day is appended after that day's block, which places it above the
 * block once the list is inverted. Meta appears on the oldest message of a
 * group, matching how the group reads on screen.
 */
export function buildConversationItems(messagesNewestFirst: BetaMessage[]): ConversationItem[] {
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
    const sameGroup =
      older &&
      older.direction === message.direction &&
      older.sender_id === message.sender_id &&
      dayKey(older.timestamp) === day &&
      Math.abs(timeValue(older) - timeValue(message)) <= GROUP_WINDOW_MS;

    items.push({
      kind: "message",
      key: message.id,
      message,
      showMeta: !sameGroup,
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
