/**
 * Device-local configuration.
 *
 * - The server origin is not a secret: SQLite key-value store.
 * - The session token, user and wrapped vault live in SecureStore (native) or
 *   sessionStorage (web, where SecureStore is unavailable). Never AsyncStorage.
 * - The DEK never reaches this file: it stays in memory in AuthProvider.
 */

import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { createCachedAsync } from "./cached-async";
import { parsePendingRestore, type PendingRestore } from "./drive-restore";
import { kv } from "./kv";
import type { User, Vault } from "@ppipac/contracts";

const SERVER_KEY = "ppipac.serverUrl";
const SESSION_KEY = "ppipac.session";
const CURSOR_KEY = "ppipac.syncCursor";
const SYNCED_AT_KEY = "ppipac.lastSyncAt";

/**
 * Android emulator loopback. A physical phone needs the LAN/Tailscale address.
 * An optional EXPO_PUBLIC_SERVER_URL overrides the starting value; the setup
 * screen still validates and stores it on the device.
 */
const ENV_SERVER_URL =
  typeof process !== "undefined" ? process.env.EXPO_PUBLIC_SERVER_URL : undefined;
export const DEFAULT_SERVER_URL =
  ENV_SERVER_URL && ENV_SERVER_URL.trim()
    ? ENV_SERVER_URL.trim()
    : "https://ppipac.solta.tech";

export interface StoredSession {
  token: string;
  user: User;
  vault: Vault | null;
  serverUrl: string;
  /** A restore from Google Drive that has not reached the messages yet. */
  pendingRestore?: PendingRestore;
}

let cachedServerUrl: string | null = null;

const memory = new Map<string, string>();

function webSessionStorage(): globalThis.Storage | null {
  if (Platform.OS !== "web") return null;
  try {
    return typeof globalThis.sessionStorage === "undefined"
      ? null
      : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

async function secureRead(key: string): Promise<string | null> {
  if (Platform.OS === "web") return webSessionStorage()?.getItem(key) ?? null;
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

async function secureWrite(key: string, value: string): Promise<void> {
  memory.set(key, value);
  if (Platform.OS === "web") {
    webSessionStorage()?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function secureDelete(key: string): Promise<void> {
  memory.delete(key);
  if (Platform.OS === "web") {
    webSessionStorage()?.removeItem(key);
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch {
    // Already gone is the desired state.
  }
}

/**
 * Accept an origin or an origin with a path, with or without a scheme.
 * A pasted `/api/v1` suffix is removed so request paths do not double up.
 *
 * Deliberately string-based: React Native's URL polyfill has getters but no
 * pathname setter, and setup must work identically on the phone and on web.
 * The parser lives in ./server-url so it has no React Native imports.
 */
import { normalizeServerUrl } from "./server-url";

export { normalizeServerUrl };

/**
 * The address is read once and shared by every caller. The previous version
 * set a `loaded` flag before awaiting SQLite, so a second caller got `null`
 * while the first was still reading. The update gate runs before the auth
 * restore on a cold start, which made restore believe no server was
 * configured and sent a signed-in user back to the setup screen.
 */
const serverUrlCache = createCachedAsync<string | null>(async () => {
  try {
    const stored = await kv.getItem(SERVER_KEY);
    return stored ? normalizeServerUrl(stored) : null;
  } catch {
    return null;
  }
});

export async function loadServerUrl(): Promise<string | null> {
  cachedServerUrl = await serverUrlCache.get();
  return cachedServerUrl;
}

export function getCachedServerUrl(): string | null {
  return cachedServerUrl ?? serverUrlCache.peek() ?? null;
}

export async function saveServerUrl(raw: string): Promise<string> {
  const url = normalizeServerUrl(raw);
  await kv.setItem(SERVER_KEY, url);
  serverUrlCache.set(url);
  cachedServerUrl = url;
  return url;
}

export async function forgetServerUrl(): Promise<void> {
  await kv.removeItem(SERVER_KEY);
  serverUrlCache.reset();
  cachedServerUrl = null;
}

export async function readSession(): Promise<StoredSession | null> {
  const raw = await secureRead(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredSession>;
    if (
      typeof parsed.token !== "string" ||
      !parsed.token ||
      !parsed.user ||
      typeof parsed.user.username !== "string"
    ) {
      return null;
    }
    const pending = parsePendingRestore(parsed.pendingRestore);
    return {
      token: parsed.token,
      user: parsed.user,
      vault: parsed.vault ?? null,
      ...(pending ? { pendingRestore: pending } : {}),
      serverUrl:
        typeof parsed.serverUrl === "string" ? parsed.serverUrl : (cachedServerUrl ?? ""),
    };
  } catch {
    return null;
  }
}

export async function writeSession(session: StoredSession): Promise<void> {
  await secureWrite(SESSION_KEY, JSON.stringify(session));
}

export async function clearSession(): Promise<void> {
  await secureDelete(SESSION_KEY);
}

const SEEN_RESTORE_PREFIX = "ppipac.restore.seen.";

/** The last restore whose data this device has already taken over. */
export async function readSeenRestore(userId: string): Promise<string | null> {
  try {
    return await kv.getItem(SEEN_RESTORE_PREFIX + userId);
  } catch {
    return null;
  }
}

export async function writeSeenRestore(
  userId: string,
  restoreId: string,
): Promise<void> {
  try {
    await kv.setItem(SEEN_RESTORE_PREFIX + userId, restoreId);
  } catch {
    // Worst case the caches are dropped once more on the next start.
  }
}

export async function readSyncCursor(): Promise<string | null> {
  try {
    return await kv.getItem(CURSOR_KEY);
  } catch {
    return null;
  }
}

export async function writeSyncCursor(cursor: string | null): Promise<void> {
  try {
    if (cursor) await kv.setItem(CURSOR_KEY, cursor);
    else await kv.removeItem(CURSOR_KEY);
    await kv.setItem(SYNCED_AT_KEY, new Date().toISOString());
  } catch {
    // A cache hint is not worth failing a sync over.
  }
}

export async function readLastSyncedAt(): Promise<string | null> {
  try {
    return await kv.getItem(SYNCED_AT_KEY);
  } catch {
    return null;
  }
}

export { kv as kvStore };

const LOCALE_KEY = "ppipac.locale";

/** The interface language chosen on this device; English when unset. */
export async function readLocale(): Promise<string | null> {
  try {
    return await kv.getItem(LOCALE_KEY);
  } catch {
    return null;
  }
}

export async function writeLocale(locale: string): Promise<void> {
  try {
    await kv.setItem(LOCALE_KEY, locale);
  } catch {
    // The in-memory switch still works when persistence is unavailable.
  }
}
