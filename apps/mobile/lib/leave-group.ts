/**
 * Decisions behind "Leave group" in the conversation context sheet.
 *
 * Kept free of React and React Native so visibility, confirmation and the
 * optimistic cache removal can be tested in the node test runner.
 */

import { isClipPalChat } from "./app-dock";
import type { DialogRequest } from "./dialog";
import { translateCurrent } from "./i18n/locales";
import type { ChatRow } from "./types";

export interface LeaveGroupChatLike {
  kind?: string | null;
  source?: string | null;
  title?: string | null;
}

/**
 * Leave is offered only for group conversations, never for a direct chat,
 * channel, or the local clip pal thread.
 */
export function canLeaveGroup(
  chat: LeaveGroupChatLike | null | undefined,
): boolean {
  if (!chat || chat.kind !== "group") return false;
  if (isClipPalChat(chat)) return false;
  if (
    chat.source === "local" &&
    (chat.title ?? "").trim().toLowerCase() === "clip pal"
  ) {
    return false;
  }
  return true;
}

/**
 * Confirmation shown before leaving. Cancel carries no handler, so dismissing
 * the dialog never issues a request.
 */
export function planLeaveGroup(
  chat: Pick<LeaveGroupChatLike, "title">,
  onConfirm: () => void,
): DialogRequest {
  const title = chat.title?.trim();
  return {
    title: title
      ? translateCurrent("leaveGroup.named", { title })
      : translateCurrent("leaveGroup.generic"),
    message: translateCurrent("leaveGroup.message"),
    actions: [
      { label: translateCurrent("common.cancel"), cancel: true },
      {
        label: translateCurrent("details.leave"),
        destructive: true,
        onPress: onConfirm,
      },
    ],
  };
}

/** Optimistically drop the left chat from the cached inbox rows. */
export function applyChatLeft(rows: ChatRow[], chatId: string): ChatRow[] {
  return rows.filter((row) => row.chat.id !== chatId);
}
