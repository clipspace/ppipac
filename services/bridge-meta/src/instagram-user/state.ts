//Co-created by ai DeepSeek V4.1 Flash 1214
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";

/**
 * Durable per-account Instagram sync state.
 *
 * Only identifiers and cursors live here: no message text, credentials or
 * contact data. The store is file-backed in production so a restart/reconnect
 * does not replay the inbox history as live messages again.
 */
export interface InstagramThreadCursor {
  /** Normalized item timestamp in microseconds. */
  timestampUs: number;
  itemId: string;
}

export interface InstagramSyncState {
  version: 1;
  /** True after a baseline sync has been imported at least once. */
  initialized: boolean;
  /**
   * Newest item timestamp (microseconds) seen in the baseline import, or 0
   * when the baseline was empty. Used to classify old items in threads first
   * seen after the baseline.
   */
  initializedAt: number;
  /** Recent remote item ids, oldest first, bounded by the session. */
  seen: string[];
  /** Newest ingested item per thread id. */
  threads: Record<string, InstagramThreadCursor>;
  /** Remote item id -> Instagram `client_context` for quote replies. */
  clientContexts: Record<string, string>;
  /**
   * Thread id -> external peer id for new direct chats opened through the
   * directory contract. Such chats are keyed by peer pk until the server has
   * seen them; the alias keeps later events on the same remote id.
   */
  peerAliases?: Record<string, string>;
  /** Peer pks whose direct thread does not exist yet (first send creates it). */
  pendingPeers?: string[];
  updatedAt: string;
}

/**
 * A rotated Instagram session that could not be pushed to the server (for
 * example while the vault was locked). It is stored separately from the sync
 * state because it contains the serialized private-API state, and is written
 * atomically with mode 0600 under the bridge state directory. `baseVersion` is
 * the credentials generation the session was based on, so a newer login on the
 * server marks it superseded.
 */
export interface PendingInstagramSession {
  session: string;
  baseVersion: number;
  savedAt: string;
}

export interface InstagramStateStore {
  load(accountId: string): InstagramSyncState | null;
  save(accountId: string, state: InstagramSyncState): void;
  /** Durable rotated session awaiting replay after a locked/failed push. */
  loadPendingSession?(accountId: string): PendingInstagramSession | null;
  savePendingSession?(accountId: string, pending: PendingInstagramSession): void;
  clearPendingSession?(accountId: string): void;
}

export function emptyInstagramSyncState(): InstagramSyncState {
  return {
    version: 1,
    initialized: false,
    initializedAt: 0,
    seen: [],
    threads: {},
    clientContexts: {},
    peerAliases: {},
    pendingPeers: [],
    updatedAt: new Date(0).toISOString(),
  };
}

function cloneState(state: InstagramSyncState): InstagramSyncState {
  return JSON.parse(JSON.stringify(state)) as InstagramSyncState;
}

/** In-memory store used by tests and when persistence is disabled. */
export class MemoryInstagramStateStore implements InstagramStateStore {
  private readonly states = new Map<string, InstagramSyncState>();
  private readonly pendingSessions = new Map<string, PendingInstagramSession>();

  load(accountId: string): InstagramSyncState | null {
    const state = this.states.get(accountId);
    return state === undefined ? null : cloneState(state);
  }

  save(accountId: string, state: InstagramSyncState): void {
    this.states.set(accountId, cloneState(state));
  }

  loadPendingSession(accountId: string): PendingInstagramSession | null {
    const pending = this.pendingSessions.get(accountId);
    return pending === undefined ? null : { ...pending };
  }

  savePendingSession(accountId: string, pending: PendingInstagramSession): void {
    this.pendingSessions.set(accountId, { ...pending });
  }

  clearPendingSession(accountId: string): void {
    this.pendingSessions.delete(accountId);
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizeState(raw: unknown): InstagramSyncState | null {
  const record = asRecord(raw);
  if (record === null || record["version"] !== 1) return null;
  const seen = Array.isArray(record["seen"])
    ? record["seen"].filter((entry): entry is string => typeof entry === "string")
    : [];
  const threads: Record<string, InstagramThreadCursor> = {};
  for (const [threadId, value] of Object.entries(asRecord(record["threads"]) ?? {})) {
    const cursor = asRecord(value);
    if (cursor === null) continue;
    const itemId = cursor["itemId"];
    const timestampUs = cursor["timestampUs"];
    if (typeof itemId !== "string" || itemId === "") continue;
    if (typeof timestampUs !== "number" || !Number.isFinite(timestampUs)) continue;
    threads[threadId] = { timestampUs, itemId };
  }
  const clientContexts: Record<string, string> = {};
  for (const [itemId, value] of Object.entries(
    asRecord(record["clientContexts"]) ?? {},
  )) {
    if (typeof value === "string" && value.length > 0) {
      clientContexts[itemId] = value;
    }
  }
  const peerAliases: Record<string, string> = {};
  for (const [threadId, value] of Object.entries(
    asRecord(record["peerAliases"]) ?? {},
  )) {
    if (typeof value === "string" && value.length > 0) {
      peerAliases[threadId] = value;
    }
  }
  const pendingPeers = Array.isArray(record["pendingPeers"])
    ? record["pendingPeers"].filter(
        (entry): entry is string =>
          typeof entry === "string" && /^\d+$/.test(entry),
      )
    : [];
  const initializedAt = record["initializedAt"];
  return {
    version: 1,
    initialized: record["initialized"] === true,
    initializedAt:
      typeof initializedAt === "number" && Number.isFinite(initializedAt)
        ? initializedAt
        : 0,
    seen,
    threads,
    clientContexts,
    peerAliases,
    pendingPeers,
    updatedAt:
      typeof record["updatedAt"] === "string"
        ? record["updatedAt"]
        : new Date(0).toISOString(),
  };
}

function stateFileName(accountId: string): string {
  return `${accountId.replace(/[^A-Za-z0-9_-]/g, "_")}.json`;
}

function pendingSessionFileName(accountId: string): string {
  return `${accountId.replace(/[^A-Za-z0-9_-]/g, "_")}.pending-session.json`;
}

function normalizePendingSession(raw: unknown): PendingInstagramSession | null {
  const record = asRecord(raw);
  if (record === null) return null;
  const session = record["session"];
  const baseVersion = record["baseVersion"];
  const savedAt = record["savedAt"];
  if (typeof session !== "string" || session === "") return null;
  if (
    typeof baseVersion !== "number" ||
    !Number.isInteger(baseVersion) ||
    baseVersion < 0 ||
    !Number.isSafeInteger(baseVersion)
  ) {
    return null;
  }
  return {
    session,
    baseVersion,
    savedAt:
      typeof savedAt === "string" ? savedAt : new Date(0).toISOString(),
  };
}

/**
 * Atomic JSON file per account under the configured state directory. The
 * directory is created on demand with private permissions.
 */
export class FileInstagramStateStore implements InstagramStateStore {
  private readonly dir: string;

  constructor(dir: string) {
    this.dir = dir;
  }

  load(accountId: string): InstagramSyncState | null {
    const path = join(this.dir, stateFileName(accountId));
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch (error) {
      if (asRecord(error)?.["code"] === "ENOENT") return null;
      throw error;
    }
    return normalizeState(JSON.parse(raw) as unknown);
  }

  save(accountId: string, state: InstagramSyncState): void {
    const path = join(this.dir, stateFileName(accountId));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeAtomicPrivate(path, JSON.stringify(state));
  }

  loadPendingSession(accountId: string): PendingInstagramSession | null {
    const path = join(this.dir, pendingSessionFileName(accountId));
    let raw: string;
    try {
      raw = readFileSync(path, "utf8");
    } catch (error) {
      if (asRecord(error)?.["code"] === "ENOENT") return null;
      throw error;
    }
    try {
      return normalizePendingSession(JSON.parse(raw) as unknown);
    } catch {
      return null;
    }
  }

  savePendingSession(accountId: string, pending: PendingInstagramSession): void {
    const path = join(this.dir, pendingSessionFileName(accountId));
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeAtomicPrivate(path, JSON.stringify(pending));
  }

  clearPendingSession(accountId: string): void {
    const path = join(this.dir, pendingSessionFileName(accountId));
    try {
      unlinkSync(path);
    } catch (error) {
      if (asRecord(error)?.["code"] !== "ENOENT") throw error;
    }
  }
}

/**
 * Write a JSON file through a private temp file + rename so a crash never
 * leaves a partial secret on disk and the final path is always mode 0600.
 */
function writeAtomicPrivate(path: string, contents: string): void {
  const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, contents, { encoding: "utf8", mode: 0o600 });
    renameSync(temp, path);
  } catch (error) {
    try {
      unlinkSync(temp);
    } catch {
      // The temp file may not have been created.
    }
    throw error;
  }
}
