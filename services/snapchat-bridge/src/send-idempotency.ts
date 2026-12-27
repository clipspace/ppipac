import type { SendResult } from "./types.js";

export const SEND_DEDUPE_TTL_MS = 10 * 60 * 1000;
export const SEND_DEDUPE_MAX_ENTRIES = 2_000;

interface RecentSend {
  result: SendResult;
  expiresAt: number;
}

function normalizeClientId(clientId: string | null | undefined): string {
  return typeof clientId === "string" ? clientId.trim() : "";
}

/**
 * Per-account bounded TTL + in-flight dedupe for outbound sends keyed by
 * `(chat remote id, client_id)`. Retries with the same client_id return the
 * original result without calling Snapchat again; rejected sends are not
 * cached so the server can retry after a real failure.
 */
export class SendIdempotency {
  private readonly inflight = new Map<string, Promise<SendResult>>();
  private readonly recent = new Map<string, RecentSend>();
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
      if (recent.expiresAt > this.now()) return { ...recent.result };
      this.recent.delete(key);
    }
    const pending = this.inflight.get(key);
    if (pending !== undefined) return { ...(await pending) };

    const promise = (async () => {
      const result = await operation();
      this.remember(key, result);
      return result;
    })();
    this.inflight.set(key, promise);
    try {
      return { ...(await promise) };
    } finally {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    }
  }

  get size(): number {
    this.sweep();
    return this.recent.size;
  }

  private remember(key: string, result: SendResult): void {
    const expiresAt = this.now() + this.ttlMs;
    this.recent.delete(key);
    this.recent.set(key, { result: { ...result }, expiresAt });
    while (this.recent.size > this.maxEntries) {
      const oldest = this.recent.keys().next();
      if (oldest.done === true) return;
      this.recent.delete(oldest.value);
    }
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.recent) {
      if (entry.expiresAt <= now) this.recent.delete(key);
    }
  }
}
