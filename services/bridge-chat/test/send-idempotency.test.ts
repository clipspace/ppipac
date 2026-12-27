import { describe, expect, it } from "vitest";

import { AccountManager } from "../src/accounts/manager.js";
import { MockAdapter } from "../src/adapters/mock.js";
import type { ChatAdapter } from "../src/adapters/base.js";
import { parseSendRequest } from "../src/validation.js";
import { SendIdempotency, SEND_DEDUPE_TTL_MS } from "../src/send-idempotency.js";
import type { SendRequest, SendResult } from "../src/types.js";
import {
  startEventCollector,
  testConfig,
  type EventCollector,
} from "./helpers.js";

const ACCOUNT_ID = "2f1c0000-0000-4000-8000-000000000101";
const USER_ID = "2f1c0000-0000-4000-8000-000000000001";
const TOKEN = "test-bridge-token";

function result(id: string): SendResult {
  return { remote_message_id: id, timestamp: "2026-01-01T00:00:00.000Z" };
}

function sendRequest(overrides: Partial<SendRequest> = {}): SendRequest {
  return {
    remote_id: "mock-telegram-chat",
    kind: "text",
    text: "hello",
    ...overrides,
  };
}

describe("send request client_id validation", () => {
  it("accepts a bounded client_id and omits it when absent", () => {
    expect(
      parseSendRequest({
        remote_id: "chat-1",
        kind: "text",
        text: "hi",
        client_id: "  client-1 ",
      }).client_id,
    ).toBe("client-1");
    expect(
      parseSendRequest({ remote_id: "chat-1", kind: "text", text: "hi" }).client_id,
    ).toBeUndefined();
    expect(() =>
      parseSendRequest({
        remote_id: "chat-1",
        kind: "text",
        text: "hi",
        client_id: "x".repeat(201),
      }),
    ).toThrow(/client_id is too long/);
  });
});

describe("SendIdempotency", () => {
  it("returns cached results and coalesces concurrent sends per client_id", async () => {
    const idempotency = new SendIdempotency();
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const op = async (): Promise<SendResult> => {
      calls += 1;
      await gate;
      return result(`r-${calls}`);
    };
    const first = idempotency.run("chat-1", "client-1", op);
    const second = idempotency.run("chat-1", " client-1 ", op);
    release();
    await expect(Promise.all([first, second])).resolves.toEqual([
      result("r-1"),
      result("r-1"),
    ]);
    expect(calls).toBe(1);
    expect((await idempotency.run("chat-1", "client-1", op)).remote_message_id).toBe("r-1");
    expect(calls).toBe(1);
    expect((await idempotency.run("chat-2", "client-1", op)).remote_message_id).toBe("r-2");
    expect((await idempotency.run("chat-1", "client-2", op)).remote_message_id).toBe("r-3");
    expect(calls).toBe(3);
  });

  it("does not cache failures, ignores missing client_id, and enforces TTL/bounds", async () => {
    let clock = 1_000;
    const idempotency = new SendIdempotency({
      ttlMs: 100,
      maxEntries: 2,
      now: () => clock,
    });
    let calls = 0;
    await expect(
      idempotency.run("chat-1", "retry", async () => {
        calls += 1;
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    await expect(
      idempotency.run("chat-1", "retry", async () => {
        calls += 1;
        return result("ok");
      }),
    ).resolves.toEqual(result("ok"));
    expect(calls).toBe(2);

    await idempotency.run("chat-1", undefined, async () => result("a"));
    await idempotency.run("chat-1", "", async () => result("b"));
    expect(idempotency.size).toBe(1);
    clock += 101;
    expect((await idempotency.run("chat-1", "retry", async () => result("new"))).remote_message_id).toBe("new");
    expect(idempotency.size).toBe(1);
  });
});

function managerWith(
  sessionSend: (request: SendRequest) => Promise<SendResult>,
  now: () => number = Date.now,
): {
  manager: AccountManager;
  collector: EventCollector;
  start: () => Promise<void>;
} {
  const base = new MockAdapter("telegram");
  const adapter: ChatAdapter = {
    source: "telegram",
    createSession(context) {
      const session = base.createSession(context);
      session.send = (request: SendRequest) => sessionSend(request);
      return session;
    },
  };
  const config = testConfig();
  const manager = new AccountManager({
    config,
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
    },
    adapters: { telegram: adapter },
    sendIdempotencyOptions: { now },
  });
  let collector!: EventCollector;
  return {
    manager,
    get collector() {
      return collector;
    },
    async start() {
      collector = await startEventCollector();
      await manager.start(ACCOUNT_ID, {
        source: "telegram",
        event_url: collector.url,
        internal_base_url: collector.url,
        user_id: USER_ID,
        account_token: TOKEN,
        credentials: {},
      });
    },
  };
}

describe("AccountManager send idempotency", () => {
  it("calls the adapter once for repeated/concurrent client_id sends", async () => {
    let calls = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const harness = managerWith(async () => {
      calls += 1;
      await gate;
      return result("out-1");
    });
    await harness.start();
    try {
      const request = sendRequest({ client_id: "client-1" });
      const first = harness.manager.send(ACCOUNT_ID, request);
      const second = harness.manager.send(ACCOUNT_ID, request);
      release();
      const [a, b] = await Promise.all([first, second]);
      expect(a).toEqual(result("out-1"));
      expect(b).toEqual(result("out-1"));
      expect(calls).toBe(1);
      expect(await harness.manager.send(ACCOUNT_ID, request)).toEqual(result("out-1"));
      expect(calls).toBe(1);

      await harness.manager.send(ACCOUNT_ID, sendRequest({ client_id: "client-2" }));
      await harness.manager.send(
        ACCOUNT_ID,
        sendRequest({ remote_id: "chat-2", client_id: "client-1" }),
      );
      await harness.manager.send(ACCOUNT_ID, sendRequest({ text: "no id 1" }));
      await harness.manager.send(ACCOUNT_ID, sendRequest({ text: "no id 2" }));
      expect(calls).toBe(5);
    } finally {
      await harness.manager.shutdown();
      await harness.collector.close();
    }
  });

  it("does not cache failed sends and retries after TTL", async () => {
    let clock = 1_000;
    let calls = 0;
    let failNext = true;
    const harness = managerWith(async () => {
      calls += 1;
      if (failNext) {
        failNext = false;
        throw new Error("provider down");
      }
      return result(`out-${calls}`);
    }, () => clock);
    await harness.start();
    try {
      const request = sendRequest({ client_id: "retry-1" });
      await expect(harness.manager.send(ACCOUNT_ID, request)).rejects.toThrow("provider down");
      expect(calls).toBe(1);
      expect(await harness.manager.send(ACCOUNT_ID, request)).toEqual(result("out-2"));
      expect(calls).toBe(2);
      clock += SEND_DEDUPE_TTL_MS + 1;
      expect(await harness.manager.send(ACCOUNT_ID, request)).toEqual(result("out-3"));
      expect(calls).toBe(3);
    } finally {
      await harness.manager.shutdown();
      await harness.collector.close();
    }
  });
});
