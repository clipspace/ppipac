/**
 * Pure decisions for the bottom dock: which destination a route belongs to,
 * and whether a conversation is the clip pal room.
 *
 * The dock itself lives in `components/app-dock.tsx`; keeping the route rule
 * here means it can be unit-tested without React Native.
 */

/** The four destinations, in the order the dock draws them. */
export type DockItemId = "messages" | "clipPal" | "settings" | "account";

/** What a route needs to know besides its own segments. */
export interface DockRouteInfo {
  /** The clip pal conversation id, when the app has resolved it. */
  clipPalChatId?: string | null;
}

/** The fields of a conversation the dock cares about. */
export interface DockChatLike {
  id?: string;
  title?: string | null;
  source?: string | null;
  kind?: string | null;
}

/** A conversation row, shaped like `ChatRow` without importing it. */
export interface DockChatRowLike {
  chat: DockChatLike;
}

/** Path segments from `usePathname`, without empty pieces. */
export function dockSegments(pathname: string): string[] {
  return pathname.split("/").filter((segment) => segment.length > 0);
}

/**
 * True for the instance's own assistant conversation: a local, direct room
 * titled `clip pal`. The server reserves that account, so the title is the
 * stable handle the client sees (the remote id is not part of the chat shape).
 */
export function isClipPalChat(chat: DockChatLike | null | undefined): boolean {
  if (!chat) return false;
  if (chat.source !== "local") return false;
  if (chat.kind && chat.kind !== "direct") return false;
  return (chat.title ?? "").trim().toLowerCase() === "clip pal";
}

/** The clip pal conversation id from the cached inbox, or null. */
export function findClipPalChatId(
  rows: readonly DockChatRowLike[] | undefined,
): string | null {
  for (const row of rows ?? []) {
    if (row.chat.id && isClipPalChat(row.chat)) return row.chat.id;
  }
  return null;
}

/**
 * The dock item a route belongs to, or null where the dock is hidden.
 *
 * - Inbox → Messages, Settings (and its sections) → Settings, Accounts → Account.
 * - A conversation → clip pal only when it is the clip pal room; every other
 *   chat owns the bottom with its composer.
 * - Modals and the other stack screens (search, saved, assistant, connect…)
 *   return null.
 */
export function dockItemForRoute(
  segments: readonly string[],
  info: DockRouteInfo = {},
): DockItemId | null {
  const path = segments.filter(
    (segment) =>
      segment.length > 0 &&
      !(segment.startsWith("(") && segment.endsWith(")")),
  );
  if (path.length === 0) return "messages";

  const [head, second] = path;
  if (head === "index") return "messages";
  if (head === "settings") return "settings";
  if (head === "accounts") return "account";
  if (head === "chat") {
    if (!second || !info.clipPalChatId) return null;
    return second === info.clipPalChatId ? "clipPal" : null;
  }
  return null;
}
