import { describe, expect, it } from "vitest";

import { parseCredentials } from "../src/credentials.js";
import { MetaSessionManager } from "../src/sessions/manager.js";
import { SendIdempotency, SEND_DEDUPE_TTL_MS } from "../src/send-idempotency.js";
import type { MetaAdapter, MetaSession } from "../src/meta/session.js";
import type { SendRequest, SendResult } from "../src/types.js";
import {
  ACCOUNT_ID,
  CHAT_ID,
  USER_ID,
  facebookCredentials,
  testConfig,
} from "./helpers.js";

function result(id: string): SendResult {
  return { remote_message_id: id, timestamp: "2026-01-01T00:00:00.000Z" };
}

function sendRequest(
  overrides: Partial<SendRequest> = {},
): SendRequest {
  return {
    remote_id: CHAT_ID,
    kind: "text",
    text: "hello",
    media: null,
    poll: null,
    reply_to: null,
    thread_id: null,
    quick_replies: null,
    template: null,
    ...overrides,
  };
}

describe("SendIdempotency", () => {
  it("returns the cached result for retries with the same client_id", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    const op = async (): Promise<SendResult> => {
      calls += 1;
      return result(`r-${calls}`);
    };
    const first = await idempotency.run("remote-1", "client-1", op);
    const second = await idempotency.run("remote-1", "  client-1 ", op);
    expect(first).toEqual(result("r-1"));
    expect(second).toEqual(result("r-1"));
    expect(calls).toBe(1);
    expect((await idempotency.run("remote-2", "client-1", op)).remote_message_id).toBe("r-2");
    expect((await idempotency.run("remote-1", "client-2", op)).remote_message_id).toBe("r-3");
    expect(calls).toBe(3);
  });

  it("coalesces concurrent in-flight sends with the same client_id", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const op = async (): Promise<SendResult> => {
      calls += 1;
      await gate;
      return result("inflight");
    };
    const first = idempotency.run("chat-1", "same", op);
    const second = idempotency.run("chat-1", "same", op);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([
      result("inflight"),
      result("inflight"),
    ]);
    expect(calls).toBe(1);
    expect(idempotency.size).toBe(1);
  });

  it("does not cache rejected sends and ignores missing client ids", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    await expect(
      idempotency.run("chat-1", "retry-me", async () => {
        calls += 1;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const retried = await idempotency.run("chat-1", "retry-me", async () => {
      calls += 1;
      return result("ok");
    });
    expect(retried.remote_message_id).toBe("ok");
    expect(calls).toBe(2);

    await idempotency.run("chat-1", undefined, async () => result("a"));
    await idempotency.run("chat-1", null, async () => result("b"));
    expect(idempotency.size).toBe(1);
  });

  it("expires entries after TTL and evicts past maxEntries", async () => {
    let clock = 1_000;
    const idempotency = new SendIdempotency({
      ttlMs: 100,
      maxEntries: 2,
      now: () => clock,
    });
    let calls = 0;
    const op = async (): Promise<SendResult> => {
      calls += 1;
      return result(`r-${calls}`);
    };
    await idempotency.run("chat-1", "c1", op);
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-1");
    clock += 101;
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-2");

    await idempotency.run("chat-1", "c2", op);
    await idempotency.run("chat-1", "c3", op);
    expect(idempotency.size).toBe(2);
    expect((await idempotency.run("chat-1", "c1", op)).remote_message_id).toBe("r-5");
  });
});

function fakeSession(
  handler: (request: SendRequest) => Promise<SendResult>,
): { session: MetaSession; calls: () => number } {
  const config = testConfig({ mockBridges: false });
  const credentials = parseCredentials(facebookCredentials(), config);
  let sendCalls = 0;
  const status = {
    state: "connected" as const,
    connected: true,
    source: "facebook" as const,
    remote_account_id: "page-12345",
    display_name: "Fake",
    last_error: null,
    capabilities: null,
    updated_at: "2026-01-01T00:00:00.000Z",
  };
  const session = {
    async start() {},
    async stop() {},
    status: () => status,
    async send(request: SendRequest) {
      sendCalls += 1;
      return await handler(request);
    },
    async edit() {},
    async delete() {},
    async leave() {},
    async read() {},
    async typing() {},
    async mute() {
      return { applied: false };
    },
    async react() {},
    async vote() {
      return { local: false, synced_to_meta: false };
    },
    async closePoll() {
      return { local: false, synced_to_meta: false };
    },
    async logout() {},
    async handleWebhookEntry() {},
    credentials: () => credentials,
    async profilePicture() {
      return null;
    },
    async searchDirectory() {
      return [];
    },
    async resolveDirectChat() {
      throw new Error("not used");
    },
  } as unknown as MetaSession;
  return { session, calls: () => sendCalls };
}

describe("MetaSessionManager send idempotency", () => {
  async function managerWith(
    handler: (request: SendRequest) => Promise<SendResult>,
    now: () => number = Date.now,
  ): Promise<{
    manager: MetaSessionManager;
    calls: () => number;
  }> {
    const config = testConfig({ mockBridges: false });
    const credentials = parseCredentials(facebookCredentials(), config);
    const fake = fakeSession(handler);
    const adapter: MetaAdapter = {
      name: "fake",
      source: "facebook",
      capabilities: {
        text: true,
        media: true,
        attachments: true,
        reactions: true,
        replies: true,
        threads: false,
        edits: false,
        deletes: true,
        native_polls: false,
        native_poll_create: false,
        local_polls: true,
        media_captions: true,
        read_receipts: true,
        typing: true,
        presence: false,
        voice: true,
        stickers: false,
        mentions: true,
        private_reply: false,
      },
      createSession: () => fake.session,
    };
    const manager = new MetaSessionManager({
      config,
      logger: {
        debug() {},
        info() {},
        warn() {},
        error() {},
      },
      adapters: { facebook: adapter },
      sendIdempotencyOptions: { now },
    });
    await manager.start(ACCOUNT_ID, {
      source: "facebook",
      user_id: USER_ID,
      event_url: "http://127.0.0.1:9/events",
      internal_base_url: "http://127.0.0.1:9",
      credentials,
    });
    return { manager, calls: fake.calls };
  }

  it("coalesces retries with the same client_id into one session call", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { manager, calls } = await managerWith(async () => {
      await gate;
      return result("cached");
    });
    try {
      const request = sendRequest({ client_id: "client-1" });
      const first = manager.send(ACCOUNT_ID, request);
      const second = manager.send(ACCOUNT_ID, request);
      release();
      await expect(Promise.all([first, second])).resolves.toEqual([
        result("cached"),
        result("cached"),
      ]);
      expect(calls()).toBe(1);
      await expect(manager.send(ACCOUNT_ID, request)).resolves.toEqual(result("cached"));
      expect(calls()).toBe(1);
      // A different client_id or remote chat is a new send.
      await manager.send(ACCOUNT_ID, sendRequest({ client_id: "client-2" }));
      await manager.send(
        ACCOUNT_ID,
        sendRequest({ remote_id: "psid-other", client_id: "client-1" }),
      );
      expect(calls()).toBe(3);
    } finally {
      await manager.shutdown();
    }
  });

  it("does not cache failed sends, ignores missing client_id, and reuses client_id after TTL", async () => {
    let clock = 1_000;
    let failNext = true;
    const received: SendRequest[] = [];
    const { manager, calls } = await managerWith(async (request) => {
      received.push(request);
      if (failNext) {
        failNext = false;
        throw new Error("bridge down");
      }
      return result(`attempt-${calls()}`);
    }, () => clock);
    try {
      const retryable = sendRequest({ client_id: "retry-1" });
      await expect(manager.send(ACCOUNT_ID, retryable)).rejects.toThrow("bridge down");
      expect(calls()).toBe(1);
      await expect(manager.send(ACCOUNT_ID, retryable)).resolves.toEqual(result("attempt-2"));
      expect(calls()).toBe(2);
      expect(received.map((request) => request.client_id)).toEqual(["retry-1", "retry-1"]);

      await manager.send(ACCOUNT_ID, sendRequest({ text: "no id a" }));
      await manager.send(ACCOUNT_ID, sendRequest({ text: "no id b" }));
      expect(calls()).toBe(4);

      clock += SEND_DEDUPE_TTL_MS + 1;
      await expect(manager.send(ACCOUNT_ID, retryable)).resolves.toEqual(result("attempt-5"));
      expect(calls()).toBe(5);
      expect(received.at(-1)?.client_id).toBe("retry-1");
    } finally {
      await manager.shutdown();
    }
  });
});
