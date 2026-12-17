/**
 * Pure decisions for the bottom dock: which destination a route belongs to,
 * and whether a conversation is the clip pal room.
 *
 * The dock itself lives in `components/app-dock.tsx`; keeping the route rule
 * here means it can be unit-tested without React Native.
 */

import { isSnoozed } from "./scheduling";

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

/** One dock item's measured frame, in the dock row's coordinates. */
export interface DockCell {
  x: number;
  width: number;
}

/** The floating capsule the Spotlight-style dock draws its items inside. */
export interface DockCapsuleGeometry {
  /** Horizontal gap from each screen edge. */
  insetX: number;
  /** Gap between the capsule and the bottom safe-area edge. */
  gapBottom: number;
  /** Height of the capsule itself, excluding the safe-area gap. */
  height: number;
}

export const DOCK_CAPSULE: DockCapsuleGeometry = {
  insetX: 16,
  gapBottom: 10,
  height: 60,
};

/**
 * Bottom space the dock layout reserves below its capsule: the device's
 * safe-area inset plus the small floating gap. Never negative, so a broken
 * inset cannot pull the capsule off-screen.
 */
export function dockCapsuleBottomOffset(
  safeAreaBottom: number,
  geometry: DockCapsuleGeometry = DOCK_CAPSULE,
): number {
  return Math.max(0, safeAreaBottom) + geometry.gapBottom;
}

/** Where the one shared active pill sits, and whether it can be drawn yet. */
export interface DockIndicator {
  x: number;
  width: number;
  visible: boolean;
}

/** Keep the pill off the cell edges so two neighbours never touch. */
const PILL_INSET = 4;

/**
 * Centre the shared active pill inside the active item's cell.
 *
 * `cells` is in dock order and may have holes before the first layout pass;
 * `pillWidth` is the measured width of the item's content (icon + label), so
 * the pill hugs the content instead of the whole flex cell. Returns
 * `visible: false` until both measurements exist, which is what keeps the pill
 * from flashing at x=0 on the first frame.
 */
export function dockIndicatorGeometry(
  cells: readonly (DockCell | undefined)[],
  index: number,
  pillWidth: number,
): DockIndicator {
  const hidden: DockIndicator = { x: 0, width: 0, visible: false };
  if (index < 0 || index >= cells.length) return hidden;
  const cell = cells[index];
  if (!cell || cell.width <= 0 || pillWidth <= 0) return hidden;
  const width = Math.min(pillWidth, cell.width - PILL_INSET * 2);
  if (width <= 0) return hidden;
  return { x: cell.x + (cell.width - width) / 2, width, visible: true };
}

/** A conversation row, as far as the dock's unread badge is concerned. */
export interface DockUnreadRow {
  chat: {
    unread_count?: number | null;
    archived?: boolean | null;
    muted?: boolean | null;
    snoozed_until?: string | null;
  };
}

/** What the badge needs to know besides the rows. */
export interface DockUnreadOptions {
  /** Now in ms, so a snooze that has run out counts again. */
  nowMs: number;
  /** The destination on screen: its own badge is hidden. */
  activeItem?: DockItemId | null;
}

/**
 * Total unread messages the inbox would show: archived and snoozed chats are
 * skipped, and the active destination reports 0 because it is already on
 * screen. A missing cache is 0, not a crash.
 */
export function dockUnreadCount(
  rows: readonly DockUnreadRow[] | undefined,
  { nowMs, activeItem }: DockUnreadOptions,
): number {
  if (activeItem === "messages") return 0;
  let total = 0;
  for (const row of rows ?? []) {
    if (row.chat.archived) continue;
    // A muted chat must not reveal missed messages through the dock badge.
    if (row.chat.muted) continue;
    if (isSnoozed(row.chat, nowMs)) continue;
    const count = row.chat.unread_count ?? 0;
    if (count > 0) total += count;
  }
  return total;
}

/** The badge text, or null when there is nothing to show; 99+ is the cap. */
export function unreadBadgeLabel(count: number): string | null {
  if (count <= 0) return null;
  return count > 99 ? "99+" : String(count);
}

/**
 * `#RRGGBB` at `alpha` as `#RRGGBBAA` (React Native's hex-with-alpha). A value
 * that is not a six-digit hex colour is returned untouched, so tokens like
 * `transparent` or an already-alpha colour never turn into garbage.
 */
export function withAlpha(color: string, alpha: number): string {
  const hex = color.trim().replace(/^#/, "").slice(0, 6).toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return color;
  const channel = Math.round(Math.min(1, Math.max(0, alpha)) * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase();
  return `#${hex}${channel}`;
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
