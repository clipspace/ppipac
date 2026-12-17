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
 * - `network`: no route, DNS, timeout, refused connection. The phone (or the
 *   server's network) is unreachable.
 * - `server`: the server answered, but with an error (4xx/5xx). The connection
 *   works; saying "no internet" here would be a lie.
 * - `unknown`: neither, e.g. a local bug or an explicit abort.
 */
export type FailureKind = "network" | "server" | "unknown";

/**
 * Read the shape `ApiError` exposes instead of importing it: the same rule then
 * applies to an error that crossed a module boundary or was rebuilt by a test.
 *
 * `status === 0` is not enough to mean "offline": `ApiError(0, …)` is also how a
 * missing server configuration and a user abort are reported. Only the two
 * transport codes may claim the network is gone.
 */
export function classifyFailure(error: unknown): FailureKind {
  if (!error || typeof error !== "object") return "unknown";
  const { status, code } = error as { status?: unknown; code?: unknown };
  if (typeof status !== "number") return "unknown";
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

/**
 * A request either proves contact (something came back, even an error) or
 * failed. Only a network-class failure flips the app offline; a 401 or a 500
 * leaves the state alone, because it says nothing about the connection.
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
  "create-chat",
  "update-check",
  "edit-message",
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
const ACTION_COPY: Record<OfflineAction, string> = {
  "send-message": "You're offline. Sending needs a connection.",
  "send-media": "You're offline. Sending media needs a connection.",
  vote: "You're offline. Voting needs a connection.",
  mute: "You're offline. Changing notifications needs a connection.",
  delete: "You're offline. Deleting needs a connection.",
  clear: "You're offline. Clearing needs a connection.",
  react: "You're offline. Reacting needs a connection.",
  "create-chat": "You're offline. Starting a conversation needs a connection.",
  "update-check": "You're offline. Checking for updates needs a connection.",
  "edit-message": "You're offline. Editing needs a connection.",
  unlock: "You're offline. Unlocking needs a connection.",
  "mark-read": "",
};

export function offlineCopy(action: OfflineAction): string {
  return ACTION_COPY[action];
}

/** True for actions whose failure is deliberately silent (see `ACTION_COPY`). */
export function isQuietOfflineAction(action: OfflineAction): boolean {
  return ACTION_COPY[action] === "";
}

const NOTICE_LINES = new Set(
  OFFLINE_ACTIONS.map((action) => ACTION_COPY[action]).filter(
    (copy) => copy !== "",
  ),
);

/**
 * Whether a message already on screen is one of these lines. Surfaces use it to
 * render the reason in the calm offline tone instead of the danger tone: being
 * offline is not an error the person caused.
 */
export function isOfflineNotice(text: string | null | undefined): boolean {
  return typeof text === "string" && NOTICE_LINES.has(text);
}

/**
 * Why the inbox has nothing to draw while offline. It must not say the account
 * is empty: the device simply has no cache from the last sync.
 */
export function offlineEmptyCopy(): { title: string; body: string } {
  return {
    title: "Offline. Nothing cached on this device.",
    body:
      "No conversations are cached from the last sync yet. They load as soon as the connection is back.",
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
  return stamp ? `Offline · last synced ${stamp}` : "Offline · no sync yet";
}
