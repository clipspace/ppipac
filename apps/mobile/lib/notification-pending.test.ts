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

import { rememberPendingStep, takePendingSteps } from "./notification-pending";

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
});
