/**
 * Live chat filter for the share screen's "Send to" picker.
 *
 * Pure and React Native free so it can be tested directly. A chat matches when
 * the trimmed, case-insensitive query appears in its title (which is also the
 * handle/username the row shows); an empty query keeps the full order.
 */

import type { ChatRow } from "./types";

export function chatMatchesQuery(row: ChatRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return row.chat.title.toLowerCase().includes(needle);
}

export function filterChatRows(
  rows: readonly ChatRow[],
  query: string,
): ChatRow[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...rows];
  return rows.filter((row) => row.chat.title.toLowerCase().includes(needle));
}
