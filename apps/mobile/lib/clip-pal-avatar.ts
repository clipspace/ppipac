/**
 * Which drawing a conversation's avatar uses.
 *
 * clip pal is the instance's own assistant, so it shows the paperclip on brass
 * instead of initials. Every other chat keeps the normal photo/initials path.
 */
import { isClipPalChat, type DockChatLike } from "./app-dock";

export type ChatAvatarKind = "paperclip" | "initials";

/** The avatar a chat gets: clip pal's paperclip, or the usual initials. */
export function chatAvatarKind(
  chat: DockChatLike | null | undefined,
): ChatAvatarKind {
  return isClipPalChat(chat) ? "paperclip" : "initials";
}
