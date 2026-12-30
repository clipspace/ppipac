import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => {
  const store = new Map<string, string>();
  const kv = {
    getItem: vi.fn(async (key: string) => {
      await Promise.resolve();
      return store.get(key) ?? null;
    }),
    setItem: vi.fn(async (key: string, value: string) => {
      await Promise.resolve();
      store.set(key, value);
    }),
    removeItem: vi.fn(async (key: string) => {
      await Promise.resolve();
      store.delete(key);
    }),
    clear: () => {
      store.clear();
      kv.getItem.mockClear();
      kv.setItem.mockClear();
      kv.removeItem.mockClear();
    },
  };
  return { store, kv };
});

vi.mock("./kv", () => ({ kv: hoisted.kv }));

import {
  clearPendingNotifications,
  pendingPayloadKey,
  rememberPendingPayloads,
  rememberPendingStep,
  takePendingPayloads,
  takePendingSteps,
} from "./notification-pending";

beforeEach(() => {
  hoisted.kv.clear();
});

describe("pending notification queue", () => {
  it("serializes concurrent remember calls so no step is lost", async () => {
    await Promise.all([
      rememberPendingStep({ type: "queue-open-chat", chatId: "chat-1" }),
      rememberPendingStep({ type: "queue-open-chat", chatId: "chat-2" }),
      rememberPendingStep({ type: "queue-mark-all-read" }),
    ]);
    const steps = await takePendingSteps();
    expect(steps).toEqual([
      { type: "queue-open-chat", chatId: "chat-1" },
      { type: "queue-open-chat", chatId: "chat-2" },
      { type: "queue-mark-all-read" },
    ]);
    await expect(takePendingSteps()).resolves.toEqual([]);
  });

  it("replaces a queued open for the same chat instead of duplicating it", async () => {
    await rememberPendingStep({ type: "queue-open-chat", chatId: "chat-1" });
    await rememberPendingStep({ type: "queue-open-chat", chatId: "chat-1" });
    await expect(takePendingSteps()).resolves.toEqual([
      { type: "queue-open-chat", chatId: "chat-1" },
    ]);
  });

  it("keeps full notification payloads and dedupes by chat/message identity", async () => {
    const first = {
      chat_id: "chat-1",
      message_id: "msg-1",
      text: "hello",
      sender_name: "Ada",
      kind: "text",
      timestamp: "1765000000000",
      source: "whatsapp",
      picture: "https://ppipac.test/p",
      is_group: "true",
      unread: "2",
    };
    const updated = { ...first, text: "hello updated" };
    await Promise.all([
      rememberPendingPayloads([first]),
      rememberPendingPayloads([updated]),
    ]);
    const pending = await takePendingPayloads();
    expect(pending).toEqual([updated]);
    expect(pendingPayloadKey(pending[0]!)).toBe("chat-1:msg-1");
  });

  it("clears persisted steps and payloads on logout", async () => {
    await rememberPendingStep({ type: "queue-open-chat", chatId: "chat-1" });
    await rememberPendingPayloads([
      { chat_id: "chat-1", message_id: "msg-1", text: "secret" },
    ]);
    await clearPendingNotifications();
    expect(await takePendingSteps()).toEqual([]);
    expect(await takePendingPayloads()).toEqual([]);
    expect(hoisted.store.size).toBe(0);
  });

  it("keeps locked banners without message_id by their target/timestamp and clears on take", async () => {
    const locked = {
      chat_ref: "42@s.whatsapp.net",
      chat_ref_account: "acc-1",
      text: "hi",
      timestamp: "1765000000000",
      locked: "true",
    };
    await rememberPendingPayloads([locked]);
    expect(await takePendingPayloads()).toEqual([locked]);
    expect(await takePendingPayloads()).toEqual([]);
  });
});
