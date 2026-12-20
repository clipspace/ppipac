/**
 * Live chat filter for the share screen's "Send to" picker and inbox search.
 *
 * Pure and React Native free so it can be tested directly. A chat matches via
 * `contact-search` (title, username/JID, contact name/nickname/phone, device
 * contact saved name, labels and phone digits); an empty query keeps the full
 * order.
 */

import {
  chatMatchesContactSearch,
  filterChatRowsByContact,
  type ContactSearchContext,
} from "./contact-search";
import type { ChatRow } from "./types";

export type ChatSearchOptions = ContactSearchContext;

export function chatMatchesQuery(
  row: ChatRow,
  query: string,
  options: ChatSearchOptions = {},
): boolean {
  return chatMatchesContactSearch(row, query, options);
}

export function filterChatRows(
  rows: readonly ChatRow[],
  query: string,
  options: ChatSearchOptions = {},
): ChatRow[] {
  return filterChatRowsByContact(rows, query, options);
}
