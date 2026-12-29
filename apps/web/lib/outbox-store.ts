import type { OutboxEntry } from "@/lib/outbox";
import {
  mergeOutboxEntries,
  parseOutboxEntries,
  serializeOutboxEntries,
} from "@/lib/outbox";

/**
 * Browser persistence for the offline outbox.
 *
 * Queue metadata lives in localStorage per user (small, synchronous, survives
 * reloads). Pending media blobs live in IndexedDB keyed by `userId:clientId`;
 * once the upload succeeds the blob is deleted and only the media id stays in
 * the entry. Both layers fall back to in-memory maps when storage is blocked
 * (private windows, Node tests).
 *
 * Every tab of the user shares the stored queue, so a tab never writes its own
 * list over it: {@link commitOutboxEntries} applies only what that tab changed.
 * An entry missing from a list means "not seen yet"; one that was sent or
 * discarded is named in a separate list of removed ids.
 */

const OUTBOX_KEY_PREFIX = "ppipac.outbox.v1.";
const REMOVED_KEY_PREFIX = "ppipac.outbox.removed.v1.";
/** A tab asleep for longer than this has to reload anyway. */
const REMOVED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const REMOVED_MAX = 1000;
const MEDIA_DB = "ppipac-outbox";
const MEDIA_STORE = "media";
const memoryStrings = new Map<string, string>();
const memoryBlobs = new Map<string, Blob>();
/** Keys whose latest value lives only in memory because storage failed. */
const memoryBackedKeys = new Set<string>();

function hasLocalStorage(): boolean {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function storageKey(userId: string): string {
  return `${OUTBOX_KEY_PREFIX}${userId}`;
}

function readRaw(key: string): string | null {
  if (!memoryBackedKeys.has(key)) {
    try {
      if (hasLocalStorage()) {
        // Missing means missing: another tab may have emptied the queue.
        return window.localStorage.getItem(key);
      }
    } catch {
      memoryBackedKeys.add(key);
    }
  }
  return memoryStrings.get(key) ?? null;
}

function writeRaw(key: string, value: string): void {
  memoryStrings.set(key, value);
  try {
    if (!hasLocalStorage()) {
      memoryBackedKeys.add(key);
      return;
    }
    window.localStorage.setItem(key, value);
    memoryBackedKeys.delete(key);
  } catch {
    // Quota/private-mode failures keep this tab on the in-memory copy instead
    // of reading a stale localStorage value back later.
    memoryBackedKeys.add(key);
  }
}

function removeRaw(key: string): void {
  memoryStrings.delete(key);
  try {
    if (hasLocalStorage()) {
      window.localStorage.removeItem(key);
      memoryBackedKeys.delete(key);
    } else {
      memoryBackedKeys.add(key);
    }
  } catch {
    // The removal failed, so ignore any stale localStorage value on reads.
    memoryBackedKeys.add(key);
  }
}

export function loadOutboxEntries(userId: string): OutboxEntry[] {
  return parseOutboxEntries(readRaw(storageKey(userId)));
}

export function saveOutboxEntries(
  userId: string,
  entries: readonly OutboxEntry[],
): void {
  const key = storageKey(userId);
  if (entries.length === 0) {
    removeRaw(key);
    return;
  }
  writeRaw(key, serializeOutboxEntries(entries));
}

function loadRemoved(userId: string): Map<string, number> {
  try {
    const parsed: unknown = JSON.parse(
      readRaw(`${REMOVED_KEY_PREFIX}${userId}`) ?? "{}",
    );
    if (!parsed || typeof parsed !== "object") return new Map();
    return new Map(
      Object.entries(parsed).filter(
        (item): item is [string, number] => typeof item[1] === "number",
      ),
    );
  } catch {
    return new Map();
  }
}

function saveRemoved(userId: string, removed: Map<string, number>, now: number): void {
  const kept = [...removed]
    .filter(([, at]) => now - at < REMOVED_TTL_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, REMOVED_MAX);
  writeRaw(`${REMOVED_KEY_PREFIX}${userId}`, JSON.stringify(Object.fromEntries(kept)));
}

function saveIfChanged(
  userId: string,
  stored: readonly OutboxEntry[],
  merged: readonly OutboxEntry[],
): void {
  // Tabs react to each other's writes, so an unchanged list must stay quiet.
  if (serializeOutboxEntries(stored) === serializeOutboxEntries(merged)) return;
  saveOutboxEntries(userId, merged);
}

/** Whether a `storage` event may have changed this user's queue. */
export function isOutboxStorageKey(userId: string, key: string | null): boolean {
  return (
    key === null ||
    key === storageKey(userId) ||
    key === `${REMOVED_KEY_PREFIX}${userId}`
  );
}

/**
 * Store the difference between `previous` and `next` and return the queue as
 * it is now, including what other tabs did in the meantime.
 */
export function commitOutboxEntries(
  userId: string,
  previous: readonly OutboxEntry[],
  next: readonly OutboxEntry[],
  now = Date.now(),
): OutboxEntry[] {
  const before = new Map(previous.map((entry) => [entry.client_id, entry]));
  const after = new Set(next.map((entry) => entry.client_id));
  const removed = loadRemoved(userId);
  let removedChanged = false;
  for (const id of before.keys()) {
    if (after.has(id)) continue;
    removed.set(id, now);
    removedChanged = true;
  }
  const changed = new Set<string>();
  for (const entry of next) {
    const id = entry.client_id;
    if (before.get(id) === entry) continue;
    changed.add(id);
    if (!before.has(id) && removed.delete(id)) removedChanged = true;
  }
  if (removedChanged) saveRemoved(userId, removed, now);
  const stored = loadOutboxEntries(userId);
  const merged = mergeOutboxEntries(next, stored, removed, changed);
  saveIfChanged(userId, stored, merged);
  return merged;
}

/**
 * Take over what other tabs changed. Entries of this tab that their write
 * overtook are put back.
 */
export function syncOutboxEntries(
  userId: string,
  mine: readonly OutboxEntry[],
): OutboxEntry[] {
  const stored = loadOutboxEntries(userId);
  const merged = mergeOutboxEntries(mine, stored, loadRemoved(userId));
  saveIfChanged(userId, stored, merged);
  return merged;
}

/** Messages of every tab that signing out would delete. */
export function unsentMessageCount(userId: string): number {
  return loadOutboxEntries(userId).length;
}

/** Explicit sign-out: forget the queue and its files, in every tab. */
export async function wipeOutbox(userId: string): Promise<void> {
  commitOutboxEntries(userId, loadOutboxEntries(userId), []);
  for (const key of memoryBlobs.keys()) {
    if (key.startsWith(`${userId}:`)) memoryBlobs.delete(key);
  }
  await deleteStoredMedia((key) => key.startsWith(`${userId}:`));
}

/** Files of one user that no queued entry is waiting to upload. */
export function orphanedMediaKeys(
  userId: string,
  keys: readonly string[],
  entries: readonly OutboxEntry[],
): string[] {
  const wanted = new Set(
    entries
      .filter((entry) => entry.pending_file !== null)
      .map((entry) => mediaKey(userId, entry.client_id)),
  );
  return keys.filter((key) => key.startsWith(`${userId}:`) && !wanted.has(key));
}

/** Remove files whose message was sent or discarded without cleaning up. */
export async function pruneOutboxMedia(userId: string): Promise<void> {
  await deleteStoredMedia(
    // The queue is read after the keys: an entry is stored before its file.
    (key) => orphanedMediaKeys(userId, [key], loadOutboxEntries(userId)).length > 0,
  );
}

async function deleteStoredMedia(doomed: (key: string) => boolean): Promise<void> {
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      db.close();
      resolve();
    };
    try {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      const store = tx.objectStore(MEDIA_STORE);
      const request = store.getAllKeys();
      request.onsuccess = () => {
        for (const key of request.result) {
          if (typeof key === "string" && doomed(key)) store.delete(key);
        }
      };
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

function mediaKey(userId: string, clientId: string): string {
  return `${userId}:${clientId}`;
}

function openMediaDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(MEDIA_DB, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) {
          db.createObjectStore(MEDIA_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOutboxMedia(
  userId: string,
  clientId: string,
  blob: Blob,
): Promise<boolean> {
  const key = mediaKey(userId, clientId);
  memoryBlobs.set(key, blob);
  const db = await openMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).put(blob, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
      tx.onabort = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadOutboxMedia(
  userId: string,
  clientId: string,
): Promise<Blob | null> {
  const key = mediaKey(userId, clientId);
  const cached = memoryBlobs.get(key);
  if (cached) return cached;
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const request = tx.objectStore(MEDIA_STORE).get(key);
      request.onsuccess = () => {
        const value: unknown = request.result;
        db.close();
        resolve(typeof Blob !== "undefined" && value instanceof Blob ? value : null);
      };
      request.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteOutboxMedia(
  userId: string,
  clientId: string,
): Promise<void> {
  const key = mediaKey(userId, clientId);
  memoryBlobs.delete(key);
  const db = await openMediaDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).delete(key);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
      tx.onabort = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
