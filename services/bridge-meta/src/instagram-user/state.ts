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

export interface InstagramStateStore {
  load(accountId: string): InstagramSyncState | null;
  save(accountId: string, state: InstagramSyncState): void;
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

  load(accountId: string): InstagramSyncState | null {
    const state = this.states.get(accountId);
    return state === undefined ? null : cloneState(state);
  }

  save(accountId: string, state: InstagramSyncState): void {
    this.states.set(accountId, cloneState(state));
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
    const temp = `${path}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(temp, JSON.stringify(state), { encoding: "utf8", mode: 0o600 });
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
}
