import type { Chat } from "@ppipac/contracts";

import { chatPreview } from "./format";
import { foldSearchText } from "./text-fold";

export { foldSearchText } from "./text-fold";

/**
 * Free-text match for the inbox chat list: only the chat's own title and
 * displayed preview match. Connected account display names and source labels
 * are deliberately excluded so typing your own profile name does not list
 * every chat on that account; account and source keep their filter chips.
 */
export function chatMatchesInboxQuery(
  chat: Chat,
  query: string,
  preview?: string | null,
): boolean {
  const needle = foldSearchText(query.trim());
  if (!needle) return true;
  if (foldSearchText(chat.title ?? "").includes(needle)) return true;
  return foldSearchText(chatPreview(chat, preview)).includes(needle);
}
