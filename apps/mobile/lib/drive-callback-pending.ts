//Co-created by ai DeepSeek V4.1 Flash 1214
import type { AuthStatus } from "./auth-route";
import {
  parseDriveCallbackQuery,
  type DriveCallbackOutcome,
} from "./drive-backup";
import { kv } from "./kv";

const PENDING_KEY = "ppipac.drive.callback.pending";
const GROUP_SEGMENT = /^\([^)]+\)$/;

/** Serialize a callback outcome as a query string for persistent storage. */
export function serializeDriveCallback(outcome: DriveCallbackOutcome): string {
  const params = new URLSearchParams();
  params.set("drive", outcome.result);
  if (outcome.result === "error" && outcome.reason) {
    params.set("reason", outcome.reason);
  }
  return params.toString();
}

/** Parse a persisted callback payload; malformed or empty values return null. */
export function parsePendingDriveCallback(
  raw: string | null | undefined,
): DriveCallbackOutcome | null {
  if (!raw) return null;
  return parseDriveCallbackQuery(raw);
}

/**
 * Whether a pathname is the settings screen (or one of its sections), after
 * stripping route groups and query/hash. Matches the `ppipac://settings`
 * return target.
 */
export function isSettingsCallbackPath(pathname: string): boolean {
  const clean = pathname.split("?")[0]?.split("#")[0] ?? "";
  const parts = clean
    .split("/")
    .filter((part) => part.length > 0 && !GROUP_SEGMENT.test(part));
  const key = `/${parts.join("/")}`;
  return key === "/settings" || key.startsWith("/settings/");
}

/**
 * A Drive OAuth callback only needs saving while the vault is locked on the
 * settings route: the auth guard is about to replace it with `/unlock` and
 * drop the query string.
 */
export function shouldRememberDriveCallback(
  status: AuthStatus,
  pathname: string,
  outcome: DriveCallbackOutcome | null,
): outcome is DriveCallbackOutcome {
  return (
    status === "locked" &&
    outcome !== null &&
    isSettingsCallbackPath(pathname)
  );
}

/** Route that opens the Backup settings section and triggers its one-shot toast. */
export function driveCallbackRoute(outcome: DriveCallbackOutcome): {
  pathname: "/(app)/settings/[section]";
  params: { section: "backup"; drive: "connected" | "error"; reason?: string };
} {
  return {
    pathname: "/(app)/settings/[section]",
    params: {
      section: "backup",
      drive: outcome.result,
      ...(outcome.result === "error" && outcome.reason
        ? { reason: outcome.reason }
        : {}),
    },
  };
}

/** Serialize read-modify-write cycles so a quick unlock cannot miss the save. */
let pendingQueue: Promise<void> = Promise.resolve();

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = pendingQueue.then(task, task);
  pendingQueue = run.then(
    () => {},
    () => {},
  );
  return run;
}

export function rememberPendingDriveCallback(
  outcome: DriveCallbackOutcome,
): Promise<void> {
  return enqueue(async () => {
    try {
      await kv.setItem(PENDING_KEY, serializeDriveCallback(outcome));
    } catch {
      // Storage gone: the callback cannot be restored across unlock.
    }
  });
}

export function takePendingDriveCallback(): Promise<DriveCallbackOutcome | null> {
  return enqueue(async () => {
    try {
      const raw = await kv.getItem(PENDING_KEY);
      if (!raw) return null;
      await kv.removeItem(PENDING_KEY);
      return parsePendingDriveCallback(raw);
    } catch {
      return null;
    }
  });
}
