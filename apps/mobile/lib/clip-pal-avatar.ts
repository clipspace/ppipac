/**
 * Which drawing a conversation's avatar uses.
 *
 * clip pal is the instance's own assistant, so it shows its bundled picture
 * instead of initials. Every other chat keeps the normal photo/initials path.
 */
import { isClipPalChat, type DockChatLike } from "./app-dock";

export type ChatAvatarKind = "clipPal" | "initials";

/** The avatar a chat gets: clip pal's picture, or the usual initials. */
export function chatAvatarKind(
  chat: DockChatLike | null | undefined,
): ChatAvatarKind {
  return isClipPalChat(chat) ? "clipPal" : "initials";
}
