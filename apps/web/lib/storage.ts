import type { StorageMode, User, Vault } from "@ppipac/contracts";

const SESSION_KEY = "ppipac.session.v1";
const RETURN_KEY = "ppipac.returnTo.v1";

export interface StoredSession {
  token: string;
  username: string;
  vault: Vault | null;
  /** Snapshot used to render the shell while the server is unreachable. */
  user?: User;
  /** Last known lock state, used only for optimistic restore. */
  locked?: boolean;
  expiresAt?: string;
}

const memory = new Map<string, string>();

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
    const expiresAt =
      typeof record.expiresAt === "string" ? record.expiresAt : undefined;
    return {
      token: record.token,
      username: record.username,
      vault,
      ...(user ? { user } : {}),
      ...(locked !== undefined ? { locked } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    };
  } catch {
    return null;
  }
}

export function writeStoredSession(session: StoredSession): void {
  writeRaw(SESSION_KEY, JSON.stringify(session));
}

export function clearStoredSession(): void {
  removeRaw(SESSION_KEY);
}

/** Store the path a signed-out visitor was trying to reach. */
export function rememberReturnTo(path: string): void {
  if (!path || path === "/" || path.startsWith("/login")) return;
  writeRaw(RETURN_KEY, path);
}

/** Read and clear the stored return path. Only same-origin paths are accepted. */
export function consumeReturnTo(): string | null {
  const value = readRaw(RETURN_KEY);
  removeRaw(RETURN_KEY);
  if (!value || !value.startsWith("/") || value.startsWith("//")) return null;
  return value;
}
