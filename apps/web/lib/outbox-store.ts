import type { StorageMode } from "@ppipac/contracts";

import {
  openOutboxMedia,
  openOutboxPayload,
  sealOutboxMedia,
  sealOutboxPayload,
} from "@/lib/crypto";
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
 * Encrypted accounts seal both the queue envelope and pending blobs with the
 * unlocked vault DEK. A locked vault has no key, so the stored queue/media
 * stays unreadable and cannot be replaced with a plaintext downgrade; the
 * envelope keeps only a message count for the unlock screen's warning.
 *
 * Every tab of the user shares the stored queue, so a tab never writes its own
 * list over it: {@link commitOutboxEntries} applies only what that tab changed.
 * An entry missing from a list means "not seen yet"; one that was sent or
 * discarded is named in a separate list of removed ids.
 */

const OUTBOX_KEY_PREFIX = "ppipac.outbox.v1.";
const REMOVED_KEY_PREFIX = "ppipac.outbox.removed.v1.";
const WIPED_KEY_PREFIX = "ppipac.outbox.wiped.v1.";
/** A tab asleep for longer than this has to reload anyway. */
const REMOVED_TTL_MS = 14 * 24 * 60 * 60 * 1000;
const REMOVED_MAX = 1000;
const MEDIA_DB = "ppipac-outbox";
const MEDIA_STORE = "media";
const memoryStrings = new Map<string, string>();
const memoryBlobs = new Map<string, StoredMediaValue>();
/** Keys whose latest value lives only in memory because storage failed. */
const memoryBackedKeys = new Set<string>();

export interface OutboxStorageOptions {
  /** Account storage mode. When omitted, a key implies encrypted. */
  mode?: StorageMode;
  /** Unlocked vault DEK; required for encrypted reads/writes. */
  key?: Uint8Array | null;
}

interface ResolvedProtection {
  encrypted: boolean;
  key: Uint8Array | null;
}

function resolveProtection(
  options?: OutboxStorageOptions,
): ResolvedProtection {
  const encrypted =
    options?.mode === "encrypted" ||
    (options?.mode === undefined && Boolean(options?.key));
  return { encrypted, key: encrypted ? (options?.key ?? null) : null };
}

interface StoredOutboxEnvelope {
  version: 1;
  encrypted: true;
  /** Message count only, for the locked unlock-screen warning. */
  count: number;
  data: string;
}

interface EncryptedMediaRecord {
  version: 1;
  encrypted: true;
  data: Uint8Array;
}

type StoredMediaValue = Blob | EncryptedMediaRecord;

function parseEncryptedEnvelope(raw: string): StoredOutboxEnvelope | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (
      record.version !== 1 ||
      record.encrypted !== true ||
      typeof record.data !== "string"
    ) {
      return null;
    }
    const count =
      typeof record.count === "number" &&
      Number.isFinite(record.count) &&
      record.count >= 0
        ? Math.floor(record.count)
        : 0;
    return { version: 1, encrypted: true, count, data: record.data };
  } catch {
    return null;
  }
}

function isEncryptedMediaRecord(value: unknown): value is EncryptedMediaRecord {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    (value as { version?: unknown }).version === 1 &&
    (value as { encrypted?: unknown }).encrypted === true &&
    (value as { data?: unknown }).data instanceof Uint8Array
  );
}

function hasLocalStorage(): boolean {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function storageKey(userId: string): string {
  return `${OUTBOX_KEY_PREFIX}${userId}`;
}

function readWipeMarker(userId: string): number | null {
  const raw = readRaw(`${WIPED_KEY_PREFIX}${userId}`);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function filterWipedEntries(
  userId: string,
  entries: readonly OutboxEntry[],
): OutboxEntry[] {
  const wipedAt = readWipeMarker(userId);
  if (wipedAt === null) return [...entries];
  return entries.filter((entry) => {
    const createdAt = Date.parse(entry.created_at);
    return Number.isFinite(createdAt) && createdAt > wipedAt;
  });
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

export function loadOutboxEntries(
  userId: string,
  options?: OutboxStorageOptions,
): OutboxEntry[] {
  const { encrypted, key } = resolveProtection(options);
  const raw = readRaw(storageKey(userId));
  if (!raw) return [];
  if (!encrypted) return filterWipedEntries(userId, parseOutboxEntries(raw));
  if (!key) return [];
  const envelope = parseEncryptedEnvelope(raw);
  if (!envelope) return [];
  const plaintext = openOutboxPayload(key, userId, envelope.data);
  if (plaintext === null) return [];
  return filterWipedEntries(userId, parseOutboxEntries(plaintext));
}

export function saveOutboxEntries(
  userId: string,
  entries: readonly OutboxEntry[],
  options?: OutboxStorageOptions,
): boolean {
  const { encrypted, key } = resolveProtection(options);
  const keyName = storageKey(userId);
  const surviving = filterWipedEntries(userId, entries);
  if (surviving.length === 0) {
    removeRaw(keyName);
    return true;
  }
  if (!encrypted) {
    writeRaw(keyName, serializeOutboxEntries(surviving));
    return true;
  }
  if (!key) return false;
  try {
    const envelope: StoredOutboxEnvelope = {
      version: 1,
      encrypted: true,
      count: surviving.length,
      data: sealOutboxPayload(
        key,
        userId,
        serializeOutboxEntries(surviving),
      ),
    };
    writeRaw(keyName, JSON.stringify(envelope));
    return true;
  } catch {
    return false;
  }
}

function loadRemoved(
  userId: string,
  options?: OutboxStorageOptions,
): Map<string, number> {
  const { encrypted, key } = resolveProtection(options);
  const raw = readRaw(`${REMOVED_KEY_PREFIX}${userId}`);
  let text = raw;
  if (encrypted) {
    if (!raw || !key) return new Map();
    const envelope = parseEncryptedEnvelope(raw);
    if (!envelope) return new Map();
    text = openOutboxPayload(key, `${userId}:removed`, envelope.data);
    if (text === null) return new Map();
  }
  if (!text) return new Map();
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return new Map();
    }
    return new Map(
      Object.entries(parsed).filter(
        (item): item is [string, number] => typeof item[1] === "number",
      ),
    );
  } catch {
    return new Map();
  }
}

function saveRemoved(
  userId: string,
  removed: Map<string, number>,
  now: number,
  options?: OutboxStorageOptions,
): void {
  const { encrypted, key } = resolveProtection(options);
  const kept = [...removed]
    .filter(([, at]) => now - at < REMOVED_TTL_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, REMOVED_MAX);
  const keyName = `${REMOVED_KEY_PREFIX}${userId}`;
  const text = JSON.stringify(Object.fromEntries(kept));
  if (!encrypted) {
    writeRaw(keyName, text);
    return;
  }
  if (!key) return;
  try {
    const envelope: StoredOutboxEnvelope = {
      version: 1,
      encrypted: true,
      count: kept.length,
      data: sealOutboxPayload(key, `${userId}:removed`, text),
    };
    writeRaw(keyName, JSON.stringify(envelope));
  } catch {
    // Keep the previous sealed list rather than falling back to plaintext.
  }
}

function saveIfChanged(
  userId: string,
  stored: readonly OutboxEntry[],
  merged: readonly OutboxEntry[],
  options?: OutboxStorageOptions,
): void {
  // Tabs react to each other's writes, so an unchanged list must stay quiet.
  if (serializeOutboxEntries(stored) === serializeOutboxEntries(merged)) return;
  saveOutboxEntries(userId, merged, options);
}

/** Whether a `storage` event may have changed this user's queue. */
export function isOutboxStorageKey(userId: string, key: string | null): boolean {
  return (
    key === null ||
    key === storageKey(userId) ||
    key === `${REMOVED_KEY_PREFIX}${userId}` ||
    key === `${WIPED_KEY_PREFIX}${userId}`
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
  options?: OutboxStorageOptions,
): OutboxEntry[] {
  const { encrypted, key } = resolveProtection(options);
  // Locked encrypted account: never touch the sealed queue or write plaintext.
  if (encrypted && !key) return [...next];
  const alivePrevious = filterWipedEntries(userId, previous);
  const aliveNext = filterWipedEntries(userId, next);
  const before = new Map(alivePrevious.map((entry) => [entry.client_id, entry]));
  const after = new Set(aliveNext.map((entry) => entry.client_id));
  const removed = loadRemoved(userId, options);
  let removedChanged = false;
  for (const id of before.keys()) {
    if (after.has(id)) continue;
    removed.set(id, now);
    removedChanged = true;
  }
  const changed = new Set<string>();
  for (const entry of aliveNext) {
    const id = entry.client_id;
    if (before.get(id) === entry) continue;
    changed.add(id);
    if (!before.has(id) && removed.delete(id)) removedChanged = true;
  }
  if (removedChanged) saveRemoved(userId, removed, now, options);
  const stored = loadOutboxEntries(userId, options);
  const merged = mergeOutboxEntries(aliveNext, stored, removed, changed);
  saveIfChanged(userId, stored, merged, options);
  return merged;
}

/**
 * Take over what other tabs changed. Entries of this tab that their write
 * overtook are put back.
 */
export function syncOutboxEntries(
  userId: string,
  mine: readonly OutboxEntry[],
  options?: OutboxStorageOptions,
): OutboxEntry[] {
  const { encrypted, key } = resolveProtection(options);
  if (encrypted && !key) return [...mine];
  const aliveMine = filterWipedEntries(userId, mine);
  const stored = loadOutboxEntries(userId, options);
  const merged = mergeOutboxEntries(
    aliveMine,
    stored,
    loadRemoved(userId, options),
  );
  saveIfChanged(userId, stored, merged, options);
  return merged;
}

/** Messages of every tab that signing out would delete. */
export function unsentMessageCount(
  userId: string,
  options?: OutboxStorageOptions,
): number {
  const raw = readRaw(storageKey(userId));
  if (!raw) return 0;
  const { encrypted, key } = resolveProtection(options);
  const envelope = parseEncryptedEnvelope(raw);
  if (encrypted) {
    if (!key) return envelope?.count ?? 0;
    return loadOutboxEntries(userId, options).length;
  }
  if (envelope) {
    // The unlock screen asks without a key only to warn that a queue exists.
    return envelope.count;
  }
  return parseOutboxEntries(raw).length;
}

/** Explicit sign-out: forget the queue and its files, in every tab. */
export async function wipeOutbox(userId: string): Promise<void> {
  // Mark the wipe first so other tabs drop their in-memory copies instead of
  // writing them back; client ids/contents are not stored in the marker.
  writeRaw(`${WIPED_KEY_PREFIX}${userId}`, String(Date.now()));
  removeRaw(storageKey(userId));
  removeRaw(`${REMOVED_KEY_PREFIX}${userId}`);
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
export async function pruneOutboxMedia(
  userId: string,
  options?: OutboxStorageOptions,
): Promise<void> {
  const { encrypted, key } = resolveProtection(options);
  if (encrypted && !key) return;
  await deleteStoredMedia(
    // The queue is read after the keys: an entry is stored before its file.
    (key) =>
      orphanedMediaKeys(userId, [key], loadOutboxEntries(userId, options))
        .length > 0,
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
  options?: OutboxStorageOptions,
): Promise<boolean> {
  const { encrypted, key } = resolveProtection(options);
  let value: StoredMediaValue;
  if (encrypted) {
    if (!key) return false;
    try {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const sealed = sealOutboxMedia(key, userId, clientId, bytes);
      value = { version: 1, encrypted: true, data: sealed };
    } catch {
      return false;
    }
  } else {
    value = blob;
  }
  const keyName = mediaKey(userId, clientId);
  memoryBlobs.set(keyName, value);
  const db = await openMediaDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readwrite");
      tx.objectStore(MEDIA_STORE).put(value, keyName);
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

function decodeStoredMedia(
  value: unknown,
  encrypted: boolean,
  key: Uint8Array | null,
  userId: string,
  clientId: string,
): Blob | null {
  if (encrypted) {
    if (!key || !isEncryptedMediaRecord(value)) return null;
    const bytes = openOutboxMedia(key, userId, clientId, value.data);
    if (!bytes) return null;
    const copy = new Uint8Array(bytes.length);
    copy.set(bytes);
    return new Blob([copy.buffer]);
  }
  return typeof Blob !== "undefined" && value instanceof Blob ? value : null;
}

export async function loadOutboxMedia(
  userId: string,
  clientId: string,
  options?: OutboxStorageOptions,
): Promise<Blob | null> {
  const { encrypted, key } = resolveProtection(options);
  const keyName = mediaKey(userId, clientId);
  const cached = memoryBlobs.get(keyName);
  if (cached) {
    return decodeStoredMedia(cached, encrypted, key, userId, clientId);
  }
  const db = await openMediaDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(MEDIA_STORE, "readonly");
      const request = tx.objectStore(MEDIA_STORE).get(keyName);
      request.onsuccess = () => {
        const value: unknown = request.result;
        db.close();
        resolve(decodeStoredMedia(value, encrypted, key, userId, clientId));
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
