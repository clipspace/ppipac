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
    : "http://10.0.2.2:8080";

export interface StoredSession {
  token: string;
  user: User;
  vault: Vault | null;
  serverUrl: string;
}

let cachedServerUrl: string | null = null;
let loaded = false;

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
 */
export function normalizeServerUrl(raw: string): string {
  let value = raw.trim();
  if (!value) throw new Error("Enter the address of your ppipac server.");
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `http://${value}`;

  const match = value.match(/^(https?):\/\/([^/?#]+)(\/[^?#]*)?(?:[?#].*)?$/i);
  if (!match) {
    throw new Error("That is not a valid address. Try http://192.168.1.20:8080.");
  }
  const protocol = (match[1] ?? "http").toLowerCase();
  if (protocol !== "http" && protocol !== "https") {
    throw new Error("Use http:// or https://.");
  }

  const host = (match[2] ?? "").trim();
  if (!host || /\s/.test(host) || host.includes("@")) {
    throw new Error("That is not a valid address. Try http://192.168.1.20:8080.");
  }
  if (!host.includes(".") && !host.includes(":") && host !== "localhost") {
    // A single-label host is only useful with an explicit port.
    throw new Error("Add a port, for example http://myserver:8080.");
  }

  let path = (match[3] ?? "").replace(/\/+$/, "");
  path = path.replace(/\/api\/v1$/i, "");
  return `${protocol}://${host}${path}`;
}

export async function loadServerUrl(): Promise<string | null> {
  if (loaded) return cachedServerUrl;
  loaded = true;
  try {
    const stored = await kv.getItem(SERVER_KEY);
    cachedServerUrl = stored ? normalizeServerUrl(stored) : null;
  } catch {
    cachedServerUrl = null;
  }
  return cachedServerUrl;
}

export function getCachedServerUrl(): string | null {
  return cachedServerUrl;
}

export async function saveServerUrl(raw: string): Promise<string> {
  const url = normalizeServerUrl(raw);
  await kv.setItem(SERVER_KEY, url);
  cachedServerUrl = url;
  loaded = true;
  return url;
}

export async function forgetServerUrl(): Promise<void> {
  await kv.removeItem(SERVER_KEY);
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
    return {
      token: parsed.token,
      user: parsed.user,
      vault: parsed.vault ?? null,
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
