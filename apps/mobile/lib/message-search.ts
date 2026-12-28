/**
 * Pure helpers for in-chat message search: local matching over loaded
 * messages plus merging/de-duplicating debounced server results fetched with
 * `chat_id`.
 */

import type { BetaMessage } from "./types";
import { foldSearchText } from "./search-fold";

/**
 * Case- and diacritic-insensitive match against the message text, sender
 * name, transcript, and rendered snippet. An empty query matches every
 * message.
 */
export function messageMatchesQuery(
  message: BetaMessage,
  query: string,
  snippet = "",
): boolean {
  const needle = foldSearchText(query.trim());
  if (!needle) return true;
  return foldSearchText(
    [
      message.text ?? "",
      message.sender_name ?? "",
      message.transcript ?? "",
      snippet,
    ].join(" "),
  ).includes(needle);
}

/**
 * Merge local hits and server hits (same chat), keeping one copy per message
 * id and ordering newest-first like the chat log. Local entries win on a
 * collision because they may carry optimistic state.
 */
export function mergeSearchMessages(
  local: readonly BetaMessage[],
  server: readonly BetaMessage[],
): BetaMessage[] {
  const byId = new Map<string, BetaMessage>();
  for (const message of local) {
    if (!byId.has(message.id)) byId.set(message.id, message);
  }
  for (const message of server) {
    if (!byId.has(message.id)) byId.set(message.id, message);
  }
  return [...byId.values()].sort((left, right) => {
    const leftTime = new Date(left.timestamp).getTime();
    const rightTime = new Date(right.timestamp).getTime();
    if (leftTime !== rightTime) return rightTime - leftTime;
    return left.id.localeCompare(right.id);
  });
}
