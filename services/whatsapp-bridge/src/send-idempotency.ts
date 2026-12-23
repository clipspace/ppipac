import type { SendResult } from "./types.js";

/**
 * How long a completed send is reused for retries with the same client_id.
 * The server media send timeout is 60 s, so ten minutes covers a user tapping
 * "Try again" after a timeout, reconnect, or slow tap.
 */
export const SEND_DEDUPE_TTL_MS = 10 * 60 * 1000;
/** Hard cap on remembered sends/mappings so a long session stays bounded. */
export const SEND_DEDUPE_MAX_ENTRIES = 2_000;

interface RecentSend {
  result: SendResult;
  expiresAt: number;
}

interface RemoteClientId {
  clientId: string;
  expiresAt: number;
}

function normalizeClientId(clientId: string | null | undefined): string {
  return typeof clientId === "string" ? clientId.trim() : "";
}

function copyResult(result: SendResult): SendResult {
  if (result.poll === undefined) return { ...result };
  return { ...result, poll: structuredClone(result.poll) };
}

/**
 * In-flight + recent-result dedupe for outbound sends keyed by
 * `(chat remote id, client_id)`, plus a remote-id -> client-id map used to
 * stamp echoes with the sender's idempotency key.
 *
 * `run` guarantees that concurrent or repeated sends with the same key call
 * the underlying socket operation once and all callers observe the same
 * `{remote_message_id, timestamp}` result. A rejected send is not cached, so
 * the server can retry after a real failure.
 */
export class SendIdempotency {
  private readonly inflight = new Map<string, Promise<SendResult>>();
  private readonly recent = new Map<string, RecentSend>();
  private readonly remoteClientIds = new Map<string, RemoteClientId>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(
    options: {
      ttlMs?: number;
      maxEntries?: number;
      now?: () => number;
    } = {},
  ) {
    this.ttlMs = options.ttlMs ?? SEND_DEDUPE_TTL_MS;
    this.maxEntries = options.maxEntries ?? SEND_DEDUPE_MAX_ENTRIES;
    this.now = options.now ?? Date.now;
  }

  async run(
    chatId: string,
    clientId: string | null | undefined,
    operation: () => Promise<SendResult>,
  ): Promise<SendResult> {
    const normalized = normalizeClientId(clientId);
    if (normalized === "") return operation();
    this.sweep();
    const key = `${chatId}\u0000${normalized}`;
    const recent = this.recent.get(key);
    if (recent !== undefined) {
      if (recent.expiresAt > this.now()) return copyResult(recent.result);
      this.recent.delete(key);
    }
    const pending = this.inflight.get(key);
    if (pending !== undefined) return copyResult(await pending);

    const promise = (async () => {
      const result = await operation();
      this.remember(chatId, normalized, result);
      return result;
    })();
    this.inflight.set(key, promise);
    try {
      return copyResult(await promise);
    } finally {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    }
  }

  /** The sender's client id for a network message id, when still remembered. */
  clientIdForRemote(remoteId: string): string | undefined {
    this.sweep();
    const entry = this.remoteClientIds.get(remoteId);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.now()) {
      this.remoteClientIds.delete(remoteId);
      return undefined;
    }
    return entry.clientId;
  }

  private remember(chatId: string, clientId: string, result: SendResult): void {
    const expiresAt = this.now() + this.ttlMs;
    const key = `${chatId}\u0000${clientId}`;
    this.recent.delete(key);
    this.recent.set(key, { result: copyResult(result), expiresAt });
    const remoteId = result.remote_message_id.trim();
    if (remoteId !== "") {
      this.remoteClientIds.delete(remoteId);
      this.remoteClientIds.set(remoteId, { clientId, expiresAt });
    }
    this.evict(this.recent);
    this.evict(this.remoteClientIds);
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.recent) {
      if (entry.expiresAt <= now) this.recent.delete(key);
    }
    for (const [key, entry] of this.remoteClientIds) {
      if (entry.expiresAt <= now) this.remoteClientIds.delete(key);
    }
  }

  private evict(map: Map<string, unknown>): void {
    while (map.size > this.maxEntries) {
      const oldest = map.keys().next();
      if (oldest.done === true) return;
      map.delete(oldest.value);
    }
  }
}
