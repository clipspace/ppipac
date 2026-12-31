/**
 * Offline rules: what a failed request means, and what the interface says
 * about it.
 *
 * Deliberately free of React and React Native so the decisions can be tested
 * without a renderer. `lib/api.ts` owns the live snapshot (every request goes
 * through it) and `lib/use-offline.ts` exposes it to screens.
 *
 * There is no NetInfo in this app: a new native module means a new APK and a
 * split OTA path. Connectivity is derived from request outcomes plus the
 * explicit probe in `api.probeConnectivity`. That has an honest blind spot:
 * the app only learns it is offline when something is attempted, so an idle
 * app on a plane shows the last known state until the next request.
 */

import { translateCurrent, type TranslationKey } from "./i18n/locales";

export type Connectivity = "online" | "offline";

export interface ConnectivitySnapshot {
  state: Connectivity;
  /**
   * Epoch ms of the last contact the app can stand behind: a successful
   * request, or the last sync the cache recorded. `null` until either exists.
   */
  lastContactAt: number | null;
}

/**
 * - `network`: no route, DNS, timeout, refused connection, or the ppipac server
 *   / upstream bridge itself is down (502/503/504/5xx). These all mean "try
 *   again later automatically"; treating 5xx as an online server answer used to
 *   leave the app thinking it was online during a server outage.
 * - `server`: the server answered and rejected the request (4xx). The
 *   connection works; saying "no internet" here would be a lie.
 * - `unknown`: neither, e.g. a local bug or an explicit abort.
 */
export type FailureKind = "network" | "server" | "unknown";

/**
 * Read the shape `ApiError` exposes instead of importing it: the same rule then
 * applies to an error that crossed a module boundary or was rebuilt by a test.
 *
 * `status === 0` is not enough to mean "offline": `ApiError(0, …)` is also how a
 * missing server configuration and a user abort are reported. Only transport
 * codes (and upstream 5xx answers) may claim the network is gone.
 */
export function classifyFailure(error: unknown): FailureKind {
  if (!error || typeof error !== "object") return "unknown";
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (typeof code === "string" && /^http_5\d\d$/i.test(code.trim())) {
    return "network";
  }
  if (typeof status !== "number") return "unknown";
  if (status >= 500) return "network";
  if (status >= 100) return "server";
  if (status !== 0) return "unknown";
  return code === "network_error" || code === "timeout" ? "network" : "unknown";
}

export function isNetworkFailure(error: unknown): boolean {
  return classifyFailure(error) === "network";
}

/**
 * What to do with a vault key after asking the server to unlock the session.
 *
 * - `unlock`: the server accepted the key (or there was nothing to send).
 * - `keep`: the request never reached the server (no route, DNS, timeout). The
 *   key is locally verified, so the device may use it now and confirm later.
 * - `zeroize`: the server answered and rejected the key (401/423) or gave any
 *   other non-transport error. Key material must never be kept in that case.
 */
export type UnlockKeyDecision = "unlock" | "keep" | "zeroize";

export function decideUnlockKey(error?: unknown): UnlockKeyDecision {
  if (error === undefined || error === null) return "unlock";
  return isNetworkFailure(error) ? "keep" : "zeroize";
}

export interface UnlockControlInput {
  busy: boolean;
  bioBusy: boolean;
  offline: boolean;
}

export interface UnlockControls {
  fieldDisabled: boolean;
  pinButtonDisabled: boolean;
  bioDisabled: boolean;
}

/**
 * Which local unlock controls are disabled. Connectivity is deliberately not
 * part of the answer: password, vault PIN, quick PIN and biometrics all unlock
 * against the vault/keystore on this device, and the server confirmation is
 * deferred while offline (`serverCheckPending`, retried on reconnect).
 */
export function unlockControls(input: UnlockControlInput): UnlockControls {
  return {
    fieldDisabled: input.busy || input.bioBusy,
    pinButtonDisabled: input.bioBusy,
    bioDisabled: input.busy || input.bioBusy,
  };
}

/**
 * A request either proves contact (something came back, even an error) or
 * failed. A transport failure or a 5xx/server-down answer flips the app
 * offline so sends queue and retry; a 401/4xx leaves the state alone, because
 * the server is reachable and the problem is the request.
 */
export type ConnectivityChange =
  | { kind: "contact"; at: number }
  | { kind: "failure"; at: number; error: unknown };

export function applyOutcome(
  snapshot: ConnectivitySnapshot,
  change: ConnectivityChange,
): ConnectivitySnapshot {
  if (change.kind === "contact") {
    return { state: "online", lastContactAt: change.at };
  }
  if (classifyFailure(change.error) !== "network") return snapshot;
  // The previous timestamp is still the truth about the last contact.
  return { state: "offline", lastContactAt: snapshot.lastContactAt };
}

/* ------------------------------------------------------------------ copy */

/**
 * Everything a person can attempt that the server has to do for them. This is
 * the single answer to "does this need the network?" — screens ask for the
 * matching sentence instead of inventing their own.
 */
export const OFFLINE_ACTIONS = [
  "send-message",
  "send-media",
  "vote",
  "mute",
  "delete",
  "clear",
  "react",
  "transcribe",
  "create-chat",
  "update-check",
  "edit-message",
  "pin",
  "unlock",
  "mark-read",
] as const;

export type OfflineAction = (typeof OFFLINE_ACTIONS)[number];

/**
 * One short sentence per action, said in the surface where it was attempted.
 * An empty string means "stay quiet": marking a chat read is a background
 * nicety, and a line about it would interrupt reading for no benefit — the
 * calm banner already explains why the unread badge is not clearing.
 */
const ACTION_KEYS: Record<OfflineAction, TranslationKey | null> = {
  "send-message": "offline.sendMessage",
  "send-media": "offline.sendMedia",
  vote: "offline.vote",
  mute: "offline.mute",
  delete: "offline.delete",
  clear: "offline.clear",
  react: "offline.react",
  transcribe: "offline.transcribe",
  "create-chat": "offline.createChat",
  "update-check": "offline.updateCheck",
  "edit-message": "offline.editMessage",
  pin: "offline.pin",
  unlock: "offline.unlock",
  "mark-read": null,
};

export function offlineCopy(action: OfflineAction): string {
  const key = ACTION_KEYS[action];
  return key ? translateCurrent(key) : "";
}

/** True for actions whose failure is deliberately silent (see `ACTION_COPY`). */
export function isQuietOfflineAction(action: OfflineAction): boolean {
  return ACTION_KEYS[action] === null;
}

/**
 * Whether a message already on screen is one of these lines. Surfaces use it to
 * render the reason in the calm offline tone instead of the danger tone: being
 * offline is not an error the person caused.
 */
export function isOfflineNotice(text: string | null | undefined): boolean {
  if (typeof text !== "string") return false;
  return OFFLINE_ACTIONS.some((action) => {
    const key = ACTION_KEYS[action];
    return key !== null && translateCurrent(key) === text;
  });
}

/**
 * Why the inbox has nothing to draw while offline. It must not say the account
 * is empty: the device simply has no cache from the last sync.
 */
export function offlineEmptyCopy(): { title: string; body: string } {
  return {
    title: translateCurrent("offline.emptyTitle"),
    body: translateCurrent("offline.emptyBody"),
  };
}

/* ---------------------------------------------------------------- banner */

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/**
 * `14:32` for today, `12 Dec 14:32` for anything older. `null` when the cache
 * has no usable timestamp, so the caller can say "no sync yet" instead of
 * inventing a time.
 */
export function formatLastSync(
  lastContactAt: number | null,
  now: number,
): string | null {
  if (lastContactAt === null || !Number.isFinite(lastContactAt)) return null;
  const then = new Date(lastContactAt);
  const reference = new Date(now);
  if (Number.isNaN(then.getTime())) return null;
  const clock = `${pad2(then.getHours())}:${pad2(then.getMinutes())}`;
  const sameDay =
    then.getFullYear() === reference.getFullYear() &&
    then.getMonth() === reference.getMonth() &&
    then.getDate() === reference.getDate();
  if (sameDay) return clock;
  return `${then.getDate()} ${MONTHS[then.getMonth()]} ${clock}`;
}

/** The one line the offline banner shows. */
export function offlineBanner(
  lastContactAt: number | null,
  now: number = Date.now(),
): string {
  const stamp = formatLastSync(lastContactAt, now);
  return stamp
    ? translateCurrent("offline.bannerSynced", { stamp })
    : translateCurrent("offline.bannerNoSync");
}
