//Co-created by ai DeepSeek V4.1 Flash 1017
import { api } from "./api";
import { normalizeChat } from "./beta";
import { queryClient, queryKeys } from "./query";

/**
 * Open clip pal as an ordinary conversation.
 *
 * clip pal is a reserved ppipac account on the instance, so there is no
 * assistant surface to render: the server hands back a normal 1:1 room. The
 * inbox is refreshed first so the row exists behind the chat when the user comes
 * back to it, then callers open the conversation with the returned id -
 * `navigate` to reuse an existing screen, `dismissTo` when it may be below.
 */
export async function openAssistantChat(): Promise<string> {
  const chat = normalizeChat(await api.openAssistantChat());
  if (!chat) throw new Error("The server returned an unreadable chat.");
  await queryClient.invalidateQueries({ queryKey: queryKeys.chats });
  return chat.id;
}
