/**
 * The Add-apps window: its state machine, source classification and the
 * morph mapping.
 *
 * Everything here is pure so the window's behaviour can be tested without a
 * renderer: the component only feeds it measurements and renders the result.
 */

import { accountsForSource, SOURCE_IDS } from "./beta";
import type { AccountStatus, BridgeAccount, Source } from "./types";

/* -------------------------------------------------------------------------- */
/* State machine                                                              */
/* -------------------------------------------------------------------------- */

export type AddAppsPhase = "closed" | "launcher" | "login" | "manage";

export interface AddAppsState {
  phase: AddAppsPhase;
  /** The source the login/manage body belongs to; null in the launcher. */
  source: Source | null;
}

export const ADD_APPS_CLOSED: AddAppsState = { phase: "closed", source: null };

export function addAppsLauncher(): AddAppsState {
  return { phase: "launcher", source: null };
}

/** A tap on a tile: connected opens the account list, the rest the login. */
export function addAppsPick(source: Source, connected: boolean): AddAppsState {
  return { phase: connected ? "manage" : "login", source };
}

/** The header back button: detail → launcher → closed. */
export function addAppsBack(state: AddAppsState): AddAppsState {
  switch (state.phase) {
    case "login":
    case "manage":
      return addAppsLauncher();
    case "launcher":
      return ADD_APPS_CLOSED;
    default:
      return state;
  }
}

/** A completed sign-in or a dismissed window. */
export function addAppsClose(): AddAppsState {
  return ADD_APPS_CLOSED;
}

/* -------------------------------------------------------------------------- */
/* Header                                                                     */
/* -------------------------------------------------------------------------- */

export interface AddAppsHeader {
  /** The launcher title owns the header slot at rest. */
  launcher: boolean;
  /** The source whose glyph and name own the header slot at rest. */
  detail: Source | null;
}

/**
 * Which header title is visible at rest.
 *
 * The two labels share one slot and crossfade, so both are mounted mid-flight,
 * but at rest exactly one is opaque: "Add app" in the launcher, the picked
 * source in a login/manage body. Nothing in the window is open when closed.
 */
export function addAppsHeader(
  phase: AddAppsPhase,
  source: Source | null,
): AddAppsHeader {
  if ((phase === "login" || phase === "manage") && source !== null) {
    return { launcher: false, detail: source };
  }
  return { launcher: phase === "launcher", detail: null };
}

/* -------------------------------------------------------------------------- */
/* Classification                                                             */
/* -------------------------------------------------------------------------- */

/** WhatsApp keeps its own section (and `/(app)/connect`), so it is not a tile. */
export const ADD_APP_SOURCES: Source[] = SOURCE_IDS.filter(
  (source) => source !== "whatsapp",
);

export function connectedSources(accounts: BridgeAccount[]): Source[] {
  return ADD_APP_SOURCES.filter(
    (source) => accountsForSource(accounts, source).length > 0,
  );
}

export function notConnectedSources(accounts: BridgeAccount[]): Source[] {
  return ADD_APP_SOURCES.filter(
    (source) => accountsForSource(accounts, source).length === 0,
  );
}

/**
 * Whether a source counts as connected in the launcher. WhatsApp and SMS are
 * not bridge accounts: their state comes from the live bridge / the phone
 * gateway instead.
 */
export function sourceConnected(
  source: Source,
  accounts: BridgeAccount[],
  whatsappConnected = false,
  smsConnected = false,
): boolean {
  if (source === "whatsapp") return whatsappConnected;
  if (source === "sms") return smsConnected;
  return accountsForSource(accounts, source).length > 0;
}

/**
 * The tiles of one launcher section. WhatsApp and SMS are always offered
 * exactly once (the inbox sheet used to list WhatsApp as its own row), on top
 * of the bridge sources, so both Add-apps surfaces show the same items.
 */
export function launcherSources(
  accounts: BridgeAccount[],
  whatsappConnected: boolean,
  which: "connected" | "disconnected",
  smsConnected = false,
): Source[] {
  const wanted = which === "connected";
  return SOURCE_IDS.filter(
    (source) =>
      sourceConnected(source, accounts, whatsappConnected, smsConnected) ===
      wanted,
  );
}

/** Worst wins: an error hides a healthy account, a healthy one hides nothing. */
const STATUS_RANK: Record<AccountStatus, number> = {
  connected: 0,
  connecting: 1,
  reconnecting: 1,
  disconnected: 2,
  error: 3,
};

/** The worst status in a list; null when the list is empty. */
export function worstStatus(statuses: AccountStatus[]): AccountStatus | null {
  let worst: AccountStatus | null = null;
  for (const status of statuses) {
    if (worst === null || STATUS_RANK[status] > STATUS_RANK[worst]) {
      worst = status;
    }
  }
  return worst;
}

export function worstAccountStatus(
  accounts: BridgeAccount[],
): AccountStatus | null {
  return worstStatus(accounts.map((account) => account.status));
}

/* -------------------------------------------------------------------------- */
/* Morph mapping                                                              */
/* -------------------------------------------------------------------------- */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ScreenSize {
  width: number;
  height: number;
}

export interface MorphGeometry {
  scaleX: number;
  scaleY: number;
  translateX: number;
  translateY: number;
  borderRadius: number;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * The full-screen window at `progress` between the button rect (0) and the
 * screen (1). The surface is scaled around its own centre, so the translation
 * puts the scaled top-left corner exactly on the button's corner:
 *
 *   left = (W - W·sx) / 2 + tx  =  anchor.x
 */
export function morphGeometry(
  progress: number,
  anchor: Rect,
  screen: ScreenSize,
  fromRadius = 12,
): MorphGeometry {
  const p = clamp01(progress);
  const width = Math.max(1, screen.width);
  const height = Math.max(1, screen.height);
  const scaleX = Math.max(0.0001, anchor.width / width);
  const scaleY = Math.max(0.0001, anchor.height / height);
  const originX = (width - width * scaleX) / 2;
  const originY = (height - height * scaleY) / 2;
  return {
    scaleX: scaleX + (1 - scaleX) * p,
    scaleY: scaleY + (1 - scaleY) * p,
    // `+ 0` normalises a negative zero, which would fail deep equality at p=1.
    translateX: (anchor.x - originX) * (1 - p) + 0,
    translateY: (anchor.y - originY) * (1 - p) + 0,
    borderRadius: fromRadius * (1 - p),
  };
}

/**
 * The text/form layer never scales with the surface: it stays invisible until
 * the window is nearly full-screen, then fades and lifts into place.
 */
export function contentReveal(progress: number): {
  opacity: number;
  translateY: number;
} {
  const p = clamp01(progress);
  const t = clamp01((p - 0.75) / 0.25);
  return { opacity: t, translateY: 8 * (1 - t) };
}

/** Tile exit/entrance stagger in ms, capped so a long list stays quick. */
export function tileDelay(index: number, step = 18, cap = 6): number {
  return Math.min(Math.max(0, index), cap) * step;
}

/** Field stagger in ms; the cap keeps a long credential form snappy. */
export function fieldDelay(index: number, step = 20, cap = 4): number {
  return Math.min(Math.max(0, index), cap) * step;
}

/* -------------------------------------------------------------------------- */
/* Login code paste helper                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The code a "Paste 123456" chip would insert, or null for no chip.
 *
 * Only a bare 4–8 digit code qualifies, and only into an empty field: a
 * half-typed code or a longer clipboard text must never be overwritten by a
 * tap. The chip inserts; it never submits.
 */
export function otpPasteOffer(
  clipboard: string | null | undefined,
  field: string,
): string | null {
  if (field.length > 0) return null;
  const code = (clipboard ?? "").trim();
  return /^\d{4,8}$/.test(code) ? code : null;
}
