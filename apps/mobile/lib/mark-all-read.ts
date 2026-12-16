/**
 * Decisions behind the inbox "Mark all as read" action.
 *
 * The server clears ppipac's own unread counters and never forwards a read
 * receipt to a network. The inbox no longer has a source filter, so the action
 * always clears everything; `POST /chats/read` still accepts one optional
 * bridge source for other surfaces, but nothing here narrows the call.
 *
 * Kept free of React and React Native so the confirm/cancel behaviour can be
 * tested in the node test runner.
 */

import type { DialogRequest } from "./dialog";
import { upsertChatRow } from "./message-cache";
import type { BetaChat, ChatRow } from "./types";

/**
 * The confirmation the inbox shows before clearing unread counts. `onConfirm`
 * runs only from the primary action; Cancel carries no handler, so dismissing
 * the dialog never issues a request.
 */
export function planMarkAllRead(onConfirm: () => void): DialogRequest {
  return {
    title: "Mark all as read?",
    message:
      "This clears the unread count on every chat in ppipac. Nothing is marked read on the other side.",
    actions: [
      { label: "Cancel", cancel: true },
      { label: "Mark all read", onPress: onConfirm },
    ],
  };
}

/**
 * Fold the chats returned by the endpoint into the inbox cache. Rows keep
 * their last message; the response only carries the updated chat counters.
 */
export function applyReadChats(rows: ChatRow[], chats: BetaChat[]): ChatRow[] {
  let next = rows;
  for (const chat of chats) next = upsertChatRow(next, chat);
  return next;
}
