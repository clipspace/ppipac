import { avatarUrlCache, clearAvatarFailures } from "@/lib/avatars";
import { parsePendingRestore, type PendingRestore } from "@/lib/drive-restore";
import {
  deleteOutboxMedia,
  loadOutboxEntries,
  saveOutboxEntries,
} from "@/lib/outbox-store";

/**
 * What the browser remembers about a restore from Google Drive.
 *
 * The pending one lives next to the session in this tab: after a reload the
 * vault that was sent has to replace the stored one, or the new messages could
 * not be unlocked. It is the wrapped form; no password, PIN or key is stored.
 */

const PENDING_KEY = "ppipac.restore.pending.v1";
const SEEN_PREFIX = "ppipac.restore.seen.v1.";
const WANTED_KEY = "ppipac.restore.wanted.v1";
const DRAFT_PREFIX = "ppipac:draft:";
const RECENT_SEARCHES_KEY = "ppipac.search.recent";

export function readPendingRestore(userId: string): PendingRestore | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_KEY);
    const pending = raw ? parsePendingRestore(JSON.parse(raw)) : null;
    return pending?.user_id === userId ? pending : null;
  } catch {
    return null;
  }
}

export function writePendingRestore(pending: PendingRestore | null): void {
  try {
    // A restore only ever sends a wrapped encrypted vault; anything else is
    // stale or damaged and must not replace what is remembered.
    const valid = pending ? parsePendingRestore(pending) : null;
    if (valid) {
      window.sessionStorage.setItem(PENDING_KEY, JSON.stringify(valid));
    } else {
      window.sessionStorage.removeItem(PENDING_KEY);
    }
  } catch {
    // Without storage it works until the tab is reloaded.
  }
}

/** The last restore whose data this browser has already taken over. */
export function readSeenRestore(userId: string): string | null {
  try {
    return window.localStorage.getItem(`${SEEN_PREFIX}${userId}`);
  } catch {
    return null;
  }
}

export function writeSeenRestore(userId: string, restoreId: string): void {
  try {
    window.localStorage.setItem(`${SEEN_PREFIX}${userId}`, restoreId);
  } catch {
    // Worst case the caches are dropped once more after a reload.
  }
}

/** The way to a restore may lead through Google's page and back. */
export function markRestoreWanted(): void {
  try {
    window.sessionStorage.setItem(WANTED_KEY, "1");
  } catch {
    // The settings still offer it by hand.
  }
}

export function takeRestoreWanted(): boolean {
  try {
    const wanted = window.sessionStorage.getItem(WANTED_KEY) !== null;
    window.sessionStorage.removeItem(WANTED_KEY);
    return wanted;
  } catch {
    return false;
  }
}

/** Drop everything kept in this browser that belongs to the old messages. */
export function forgetAccountData(userId: string): void {
  try {
    const { sessionStorage } = window;
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith(DRAFT_PREFIX)) sessionStorage.removeItem(key);
    }
    sessionStorage.removeItem(PENDING_KEY);
  } catch {
    // Storage can be unavailable in private modes.
  }
  try {
    window.localStorage.removeItem(RECENT_SEARCHES_KEY);
  } catch {
    // Keep the other cleanup working when one storage is blocked.
  }
  for (const entry of loadOutboxEntries(userId)) {
    void deleteOutboxMedia(userId, entry.client_id);
  }
  saveOutboxEntries(userId, []);
  avatarUrlCache.clear();
  clearAvatarFailures();
}
