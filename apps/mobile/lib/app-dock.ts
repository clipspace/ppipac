/**
 * Pure decisions for the bottom dock: which destination a route belongs to,
 * and whether a conversation is the clip pal room.
 *
 * The dock itself lives in `components/app-dock.tsx`; keeping the route rule
 * here means it can be unit-tested without React Native.
 */

import { isSnoozed } from "./scheduling";

/** The five destinations, in the order the dock draws them. */
export type DockItemId =
  | "messages"
  | "experimental"
  | "clipPal"
  | "settings"
  | "account";

/** The destinations in draw (and swipe) order: tap, dock drag and content swipe walk this. */
export const DOCK_ORDER: readonly DockItemId[] = [
  "messages",
  "experimental",
  "clipPal",
  "settings",
  "account",
];

/**
 * The dock items for the current device preferences. The experimental feed
 * entry only exists while its Experimental toggle is on, so turning it on or
 * off reflects live in the already-mounted dock.
 */
export function dockItemsForPrefs(
  experimentalFeed: boolean,
): DockItemId[] {
  return experimentalFeed
    ? [...DOCK_ORDER]
    : DOCK_ORDER.filter((item) => item !== "experimental");
}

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

/** Capsule corner radius (= the row's 44 pt pill radius plus the 6 pt inset). */
export const CAPSULE_RADIUS = 28;
/** Inset between the capsule rim and its 44 pt row; also its padding. */
export const CAPSULE_PAD = 6;

/**
 * Spotlight dock geometry, ported from yotim's `dockLayout`: an icons-only row
 * in which the focused tab's pill grows to show its label inline.
 * `height` is the touch target (ppipac's `layout.touch`, 44).
 */
export const SPOT = {
  height: 44,
  pad: 14,
  icon: 22,
  gap: 6,
  minSlot: 44,
} as const;

/** The floating capsule the Spotlight-style dock draws its items inside. */
export interface DockCapsuleGeometry {
  /** Horizontal gap from each screen edge. */
  insetX: number;
  /** Minimum gap between the capsule and the bottom edge. */
  gapBottom: number;
  /** Height of the capsule itself, including its 6 pt padding. */
  height: number;
}

export const DOCK_CAPSULE: DockCapsuleGeometry = {
  insetX: 12,
  gapBottom: 8,
  height: SPOT.height + CAPSULE_PAD * 2,
};

/**
 * Bottom space the dock layout reserves below its capsule. Like yotim's
 * floating dock this is `max(safe-area inset, 8)`: the capsule hugs the home
 * indicator on devices with one, and keeps an 8 pt gap when there is none.
 */
export function dockCapsuleBottomOffset(
  safeAreaBottom: number,
  geometry: DockCapsuleGeometry = DOCK_CAPSULE,
): number {
  return Math.max(
    Math.max(0, Number.isFinite(safeAreaBottom) ? safeAreaBottom : 0),
    geometry.gapBottom,
  );
}

/** Width of each collapsed slot while tab `k` is expanded to `pills[k]`. */
export function spotSlot(
  rowW: number,
  pills: readonly number[],
  k: number,
): number {
  "worklet";
  const n = pills.length;
  return n > 1 ? Math.max(0, (rowW - (pills[k] ?? 0)) / (n - 1)) : 0;
}

/** Centre x of tab `j`'s icon while tab `k` is expanded (its icon leads its pill). */
function spotIconIn(
  rowW: number,
  pills: readonly number[],
  k: number,
  j: number,
): number {
  "worklet";
  const s = spotSlot(rowW, pills, k);
  if (j < k) return (j + 0.5) * s;
  if (j === k) return k * s + SPOT.pad + SPOT.icon / 2;
  return k * s + (pills[k] ?? 0) + (j - k - 0.5) * s;
}

/** Neighbouring settled layouts around the fractional focus `f`. */
function around(n: number, f: number) {
  "worklet";
  const i = Math.min(Math.max(Math.floor(f), 0), n - 1);
  const j = Math.min(i + 1, n - 1);
  return { i, j, t: Math.min(Math.max(f - i, 0), 1) };
}

/** Tab `j`'s icon centre at the fractional focus `f` (between two settled layouts). */
export function spotIconAt(
  rowW: number,
  pills: readonly number[],
  f: number,
  j: number,
): number {
  "worklet";
  const { i, j: next, t } = around(pills.length, f);
  const a = spotIconIn(rowW, pills, i, j);
  return a + (spotIconIn(rowW, pills, next, j) - a) * t;
}

/** The expanded pill's left edge and width at the fractional focus `f`. */
export function spotPillAt(
  rowW: number,
  pills: readonly number[],
  f: number,
): { left: number; width: number } {
  "worklet";
  const { i, j, t } = around(pills.length, f);
  const leftI = i * spotSlot(rowW, pills, i);
  const leftJ = j * spotSlot(rowW, pills, j);
  return {
    left: leftI + (leftJ - leftI) * t,
    width:
      (pills[i] ?? 0) + ((pills[j] ?? 0) - (pills[i] ?? 0)) * t,
  };
}

/** The tab under `x` while tab `k` is expanded (its whole pill is its hit area). */
export function spotHit(
  rowW: number,
  pills: readonly number[],
  k: number,
  x: number,
): number {
  "worklet";
  const n = pills.length;
  if (n === 0) return -1;
  const s = spotSlot(rowW, pills, k);
  const left = k * s;
  const right = left + (pills[k] ?? 0);
  if (x >= left && x <= right) return k;
  if (s <= 0) return k;
  const at =
    x < left ? Math.floor(x / s) : k + 1 + Math.floor((x - right) / s);
  return Math.min(Math.max(at, 0), n - 1);
}

/**
 * Cap for an expanded glyph so the other tabs keep at least `minSlot` (44 pt)
 * each; undefined until the row has been measured.
 */
export function spotGlyphCap(rowW: number, count: number): number | undefined {
  if (rowW <= 0 || count <= 0) return undefined;
  return Math.max(SPOT.minSlot, rowW - (count - 1) * SPOT.minSlot);
}

/**
 * A colour as an opaque base + alpha (`rgba(…)`, `#rrggbbaa` or opaque). Pieces
 * that overlap (the Spotlight pill's caps and middle) are drawn opaque and
 * faded as one group, so a translucent token keeps its exact look without
 * darker seams.
 */
export function splitAlpha(color: string): { solid: string; alpha: number } {
  const rgba = /^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/.exec(color);
  if (rgba) {
    return {
      solid: `rgb(${rgba[1]},${rgba[2]},${rgba[3]})`,
      alpha: Number(rgba[4]),
    };
  }
  if (/^#[0-9a-f]{8}$/i.test(color)) {
    return {
      solid: color.slice(0, 7),
      alpha: parseInt(color.slice(7), 16) / 255,
    };
  }
  return { solid: color, alpha: 1 };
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
 * Number of chats with unread messages in the inbox: archived, muted and
 * snoozed chats are skipped, and the active destination reports 0 because it
 * is already on screen. A missing cache is 0, not a crash.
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
    if (count > 0) total += 1;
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
  if (head === "experimental" && second === "feed") return "experimental";
  if (head === "chat") {
    if (!second || !info.clipPalChatId) return null;
    return second === info.clipPalChatId ? "clipPal" : null;
  }
  return null;
}
