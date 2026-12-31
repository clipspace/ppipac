import type { StorageMode, User, Vault } from "@ppipac/contracts";

import { openCachePayload, sealCachePayload } from "@/lib/crypto";

const SESSION_KEY = "ppipac.session.v1";
const RETURN_KEY = "ppipac.returnTo.v1";
const CHAT_CACHE_PREFIX = "ppipac.chatCache.v1.";

export interface StoredSession {
  token: string;
  username: string;
  vault: Vault | null;
  /** Snapshot used to render the shell while the server is unreachable. */
  user?: User;
  /** Last known lock state, used only for optimistic restore. */
  locked?: boolean;
  /**
   * The vault was opened locally while the server was unreachable, so the
   * per-session server unlock has not been confirmed yet. Cleared on reconnect.
   */
  serverCheckPending?: boolean;
  expiresAt?: string;
}

const memory = new Map<string, string>();
const cacheMemory = new Map<string, string>();
/** Cache keys whose latest value lives only in memory because storage failed. */
const cacheMemoryBacked = new Set<string>();

function readRaw(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

function writeRaw(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

function removeRaw(key: string): void {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // The memory fallback is removed below.
  }
  memory.delete(key);
}

function isVault(value: unknown): value is Vault {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return false;
  if (record.mode === "plain") return true;
  if (record.mode !== "encrypted") return false;
  return (
    typeof record.wrapped_dek_b64 === "string" &&
    typeof record.verifier_b64 === "string" &&
    typeof record.kdf === "object" &&
    record.kdf !== null
  );
}

function isStorageMode(value: unknown): value is StorageMode {
  return value === "encrypted" || value === "plain";
}

function isUser(value: unknown): value is User {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.username === "string" &&
    isStorageMode(record.storage_mode) &&
    typeof record.created_at === "string"
  );
}

export function readStoredSession(): StoredSession | null {
  const raw = readRaw(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    if (typeof record.token !== "string" || record.token.length === 0) {
      return null;
    }
    if (typeof record.username !== "string" || record.username.length === 0) {
      return null;
    }
    const vault = isVault(record.vault) ? record.vault : null;
    const user = isUser(record.user) ? record.user : undefined;
    const locked = typeof record.locked === "boolean" ? record.locked : undefined;
    const serverCheckPending =
      typeof record.serverCheckPending === "boolean"
        ? record.serverCheckPending
        : undefined;
    const expiresAt =
      typeof record.expiresAt === "string" ? record.expiresAt : undefined;
    return {
      token: record.token,
      username: record.username,
      vault,
      ...(user ? { user } : {}),
      ...(locked !== undefined ? { locked } : {}),
      ...(serverCheckPending !== undefined ? { serverCheckPending } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    };
  } catch {
    return null;
  }
}

export function writeStoredSession(session: StoredSession): void {
  writeRaw(SESSION_KEY, JSON.stringify(session));
}

export function updateStoredSession(
  patch: Partial<Omit<StoredSession, "token" | "username">>,
): StoredSession | null {
  const current = readStoredSession();
  if (!current) return null;
  const next: StoredSession = { ...current, ...patch };
  writeStoredSession(next);
  return next;
}

/**
 * Remember whether a locally-opened vault still needs `/auth/unlock` when the
 * server is reachable again. Kept next to the session in this tab; it holds no
 * secret, only the fact that the confirmation is outstanding.
 */
export function markServerCheckPending(pending: boolean): void {
  updateStoredSession({ serverCheckPending: pending });
}

export function readServerCheckPending(): boolean {
  return readStoredSession()?.serverCheckPending === true;
}

export function clearStoredSession(): void {
  removeRaw(SESSION_KEY);
}

/* -------------------------------------------------------------------------- */
/* Persisted chat/message cache                                               */
/* -------------------------------------------------------------------------- */

interface StoredChatCacheEnvelope {
  version: 1;
  savedAt: number;
  encrypted: boolean;
  data: string;
}

function hasLocalStorage(): boolean {
  return typeof window !== "undefined" && Boolean(window.localStorage);
}

function chatCacheKey(userId: string): string {
  return `${CHAT_CACHE_PREFIX}${userId}`;
}

function readCacheRaw(key: string): string | null {
  if (!cacheMemoryBacked.has(key)) {
    try {
      if (hasLocalStorage()) {
        return window.localStorage.getItem(key);
      }
    } catch {
      cacheMemoryBacked.add(key);
    }
  }
  return cacheMemory.get(key) ?? null;
}

function writeCacheRaw(key: string, value: string): boolean {
  cacheMemory.set(key, value);
  try {
    if (!hasLocalStorage()) {
      cacheMemoryBacked.add(key);
      return false;
    }
    window.localStorage.setItem(key, value);
    cacheMemoryBacked.delete(key);
    return true;
  } catch {
    // Quota/private-mode failures keep this tab on its in-memory copy.
    cacheMemoryBacked.add(key);
    return false;
  }
}

function removeCacheRaw(key: string): void {
  cacheMemory.delete(key);
  try {
    if (hasLocalStorage()) {
      window.localStorage.removeItem(key);
      cacheMemoryBacked.delete(key);
    } else {
      cacheMemoryBacked.add(key);
    }
  } catch {
    cacheMemoryBacked.add(key);
  }
}

/**
 * Persist one user's chat list and message pages. With a vault key the payload
 * is sealed with XChaCha20-Poly1305 bound to the key and user id, so a locked
 * vault or another account cannot read the cache; plain accounts store JSON.
 */
export function writeStoredChatCache(
  userId: string,
  plaintext: string,
  key: Uint8Array | null = null,
  now: number = Date.now(),
  mode?: StorageMode,
): boolean {
  const effectiveMode: StorageMode = mode ?? (key ? "encrypted" : "plain");
  if (effectiveMode === "encrypted" && !key) return false;
  if (effectiveMode === "plain" && key) return false;
  let envelope: StoredChatCacheEnvelope;
  try {
    envelope =
      effectiveMode === "encrypted" && key
        ? {
            version: 1,
            savedAt: now,
            encrypted: true,
            data: sealCachePayload(key, userId, plaintext),
          }
        : { version: 1, savedAt: now, encrypted: false, data: plaintext };
  } catch {
    return false;
  }
  return writeCacheRaw(chatCacheKey(userId), JSON.stringify(envelope));
}

/**
 * Read the cached payload; `null` when missing, corrupt, locked or when the
 * envelope's encryption mode does not match the account. Plain accounts must
 * ask for `"plain"` explicitly so a forged plaintext envelope cannot downgrade
 * an encrypted account's cache.
 */
export function readStoredChatCache(
  userId: string,
  key: Uint8Array | null = null,
  mode?: StorageMode,
): string | null {
  const raw = readCacheRaw(chatCacheKey(userId));
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  if (
    record.version !== 1 ||
    typeof record.savedAt !== "number" ||
    typeof record.data !== "string" ||
    typeof record.encrypted !== "boolean"
  ) {
    return null;
  }
  const expectedMode: StorageMode =
    mode ?? (key !== null ? "encrypted" : "plain");
  if (expectedMode === "plain") {
    if (mode === undefined && key === null) return null;
    if (record.encrypted || key !== null) return null;
    return record.data;
  }
  if (!record.encrypted || !key) return null;
  return openCachePayload(key, userId, record.data);
}

/** Drop one user's persisted cache (sign-out, restore). */
export function removeStoredChatCache(userId: string): void {
  removeCacheRaw(chatCacheKey(userId));
}

/** Drop every user's persisted cache in this browser. */
export function clearAllStoredChatCaches(): void {
  for (const key of [...cacheMemory.keys()]) {
    if (key.startsWith(CHAT_CACHE_PREFIX)) cacheMemory.delete(key);
  }
  try {
    if (hasLocalStorage()) {
      const storage = window.localStorage;
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key?.startsWith(CHAT_CACHE_PREFIX)) storage.removeItem(key);
      }
    }
  } catch {
    // The memory copy stays cleared; blocked storage has nothing to remove.
  }
}

function isSafeReturnTo(path: string): boolean {
  if (!path.startsWith("/") || path.startsWith("//")) return false;
  if (path.includes("\\") || /[\u0000-\u001f\u007f]/.test(path)) return false;
  if (path.startsWith("/login") || path.startsWith("/register")) return false;
  try {
    const base = "https://ppipac.invalid";
    const url = new URL(path, base);
    return url.origin === base && url.pathname.startsWith("/");
  } catch {
    return false;
  }
}

/** Store the path a signed-out visitor was trying to reach. */
export function rememberReturnTo(path: string): void {
  if (!path || path === "/" || !isSafeReturnTo(path)) return;
  writeRaw(RETURN_KEY, path);
}

/** Read and clear the stored return path. Only same-origin paths are accepted. */
export function consumeReturnTo(): string | null {
  const value = readRaw(RETURN_KEY);
  removeRaw(RETURN_KEY);
  if (!value || !isSafeReturnTo(value)) return null;
  return value;
}
