import type { OutboxEntry } from "@/lib/outbox";
import { parseOutboxEntries, serializeOutboxEntries } from "@/lib/outbox";

/**
 * Browser persistence for the offline outbox.
 *
 * Queue metadata lives in localStorage per user (small, synchronous, survives
 * reloads). Pending media blobs live in IndexedDB keyed by `userId:clientId`;
 * once the upload succeeds the blob is deleted and only the media id stays in
 * the entry. Both layers fall back to in-memory maps when storage is blocked
 * (private windows, Node tests).
 */

const OUTBOX_KEY_PREFIX = "ppipac.outbox.v1.";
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
        const stored = window.localStorage.getItem(key);
        if (stored !== null) return stored;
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
