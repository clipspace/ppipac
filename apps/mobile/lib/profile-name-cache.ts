import type { ChatParticipant } from "@ppipac/contracts";

import { queryClient, queryKeys } from "./query";
import { readMessagePages } from "./message-cache";
import {
  renameInChatRows,
  renameParticipant,
  renameSenderInPages,
  shownName,
  type UserUpdated,
} from "./profile-name";
import type { BetaChat, ChatRow } from "./types";

/**
 * Show a person's new name everywhere this phone already lists them, then ask
 * the server for the chat list, which has the final word on titles.
 */
export function applyUserUpdated(event: UserUpdated, ownId: string | null): void {
  const name = shownName(event);
  const former = new Set<string>();

  const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
  for (const { chat } of rows) {
    if (chat.source !== "local") continue;
    const key = queryKeys.messages(chat.id);
    const data = readMessagePages(queryClient.getQueryData(key));
    if (data) {
      for (const page of data.pages) {
        for (const message of page.messages) {
          if (message.sender_id === event.user_id && message.sender_name) {
            former.add(message.sender_name);
          }
        }
      }
      const next = renameSenderInPages(data, event.user_id, name);
      if (next !== data) queryClient.setQueryData(key, next);
    }
    const members = queryClient.getQueryData<ChatParticipant[]>([
      "chat-participants",
      chat.id,
    ]);
    if (Array.isArray(members)) {
      const next = renameParticipant(members, event.user_id, name);
      if (next !== members) {
        queryClient.setQueryData(["chat-participants", chat.id], next);
      }
    }
  }

  const renamed = renameInChatRows(rows, event, ownId, [...former]);
  if (renamed !== rows) {
    queryClient.setQueryData(queryKeys.chats, renamed);
    renamed.forEach((row, index) => {
      if (row.chat === rows[index]?.chat) return;
      queryClient.setQueryData<BetaChat>(queryKeys.chat(row.chat.id), (chat) =>
        chat ? { ...chat, title: row.chat.title } : chat,
      );
    });
  }
  void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
}
