import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const state = {
    generation: 1,
    cursor: "c0" as string | null,
    setCalls: [] as Array<[unknown, unknown]>,
    removeCalls: [] as unknown[],
    invalidateCalls: [] as unknown[],
    invalidateChatMediaCalls: [] as string[],
    cursorWrites: [] as Array<string | null>,
    accounts: [] as unknown[],
  };
  return {
    state,
    setQueryData: vi.fn((key: unknown, data: unknown) => {
      state.setCalls.push([key, data]);
    }),
    getQueryData: vi.fn((_key: unknown) => undefined as unknown),
    removeQueries: vi.fn((arg: unknown) => {
      state.removeCalls.push(arg);
    }),
    invalidateQueries: vi.fn(async (arg: unknown) => {
      state.invalidateCalls.push(arg);
    }),
    invalidateChatMedia: vi.fn((chatId?: string) => {
      state.invalidateChatMediaCalls.push(chatId ?? "all");
    }),
    readSyncCursor: vi.fn(async () => state.cursor),
    writeSyncCursor: vi.fn(async (cursor: string | null) => {
      state.cursor = cursor;
      state.cursorWrites.push(cursor);
    }),
    bootstrap: vi.fn(),
    chats: vi.fn(),
    whatsappStatus: vi.fn(),
    sync: vi.fn(),
    setAccountsCache: vi.fn((accounts: unknown) => {
      state.accounts.push(accounts);
    }),
  };
});

vi.mock("./api", () => ({
  api: {
    bootstrap: mocks.bootstrap,
    chats: mocks.chats,
    whatsappStatus: mocks.whatsappStatus,
    sync: mocks.sync,
  },
  isNotFound: (error: unknown) =>
    Boolean(
      error &&
        typeof error === "object" &&
        (error as { status?: number }).status === 404,
    ),
  getSessionGeneration: () => mocks.state.generation,
}));

vi.mock("./beta", () => ({
  normalizeAccounts: (accounts: unknown) => accounts,
  normalizeChat: (chat: unknown) => chat,
  normalizeMessage: (message: unknown) => message,
}));

vi.mock("./media-cache-gc", () => ({
  pruneMediaCacheOnce: vi.fn(async () => undefined),
}));

vi.mock("./message-cache", () => ({
  mergeMessages: (data: unknown, incoming: unknown[]) => ({ data, incoming }),
  normalizeChatRows: (rows: unknown) => rows,
  readMessagePages: (data: unknown) => data,
  upsertChatRow: (current: unknown) => current,
  withoutDeletedChats: (current: unknown) => current,
}));

vi.mock("./query", () => ({
  queryClient: {
    setQueryData: mocks.setQueryData,
    getQueryData: mocks.getQueryData,
    removeQueries: mocks.removeQueries,
    invalidateQueries: mocks.invalidateQueries,
  },
  queryKeys: {
    chats: ["chats"],
    chat: (id: string) => ["chat", id],
    messages: (id: string) => ["messages", id],
    whatsapp: ["whatsapp"],
  },
  invalidateChatMedia: mocks.invalidateChatMedia,
}));

vi.mock("./settings", () => ({
  readSyncCursor: mocks.readSyncCursor,
  writeSyncCursor: mocks.writeSyncCursor,
}));

vi.mock("./use-beta", () => ({
  readAccounts: () => [],
  setAccountsCache: mocks.setAccountsCache,
}));

import type { BootstrapPayload, SyncPayload } from "./types";
import { bootstrapAll, syncDelta } from "./sync";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function bootstrapPayload(chats: unknown[] = [], cursor = "boot-cursor"): BootstrapPayload {
  return {
    chats,
    contacts: [],
    whatsapp: null,
    accounts: [],
    cursor,
  } as unknown as BootstrapPayload;
}

function syncPayload(cursor: string, extra: Partial<SyncPayload> = {}): SyncPayload {
  return {
    chats: [],
    messages: [],
    contacts: [],
    whatsapp: null,
    accounts: [],
    cursor,
    has_more: false,
    deleted_chat_ids: [],
    ...extra,
  } as unknown as SyncPayload;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) await Promise.resolve();
}

beforeEach(() => {
  mocks.state.generation = 1;
  mocks.state.cursor = "c0";
  mocks.state.setCalls.length = 0;
  mocks.state.removeCalls.length = 0;
  mocks.state.invalidateCalls.length = 0;
  mocks.state.invalidateChatMediaCalls.length = 0;
  mocks.state.cursorWrites.length = 0;
  mocks.state.accounts.length = 0;
  mocks.setQueryData.mockClear();
  mocks.getQueryData.mockReset().mockReturnValue(undefined);
  mocks.removeQueries.mockClear();
  mocks.invalidateQueries.mockClear();
  mocks.invalidateChatMedia.mockClear();
  mocks.readSyncCursor.mockClear();
  mocks.writeSyncCursor.mockReset().mockImplementation(async (cursor: string | null) => {
    mocks.state.cursor = cursor;
    mocks.state.cursorWrites.push(cursor);
  });
  mocks.bootstrap.mockReset();
  mocks.chats.mockReset();
  mocks.whatsappStatus.mockReset();
  mocks.sync.mockReset();
  mocks.setAccountsCache.mockClear();
});

describe("bootstrapAll session binding", () => {
  it("joins one in-flight bootstrap for the same session", async () => {
    const pending = deferred<BootstrapPayload>();
    mocks.bootstrap.mockReturnValueOnce(pending.promise);
    const first = bootstrapAll();
    const second = bootstrapAll();
    expect(second).toBe(first);
    expect(mocks.bootstrap).toHaveBeenCalledTimes(1);
    pending.resolve(bootstrapPayload());
    await expect(first).resolves.toMatchObject({ chats: [] });
  });

  it("discards a stale bootstrap response instead of writing it to the cache", async () => {
    const pending = deferred<BootstrapPayload>();
    mocks.bootstrap.mockReturnValueOnce(pending.promise);
    const old = bootstrapAll();
    mocks.state.generation = 2;
    pending.resolve(bootstrapPayload([{ chat: { id: "old-chat" } }], "old-cursor"));
    await expect(old).resolves.toBeNull();

    expect(mocks.setQueryData).not.toHaveBeenCalled();
    expect(mocks.writeSyncCursor).not.toHaveBeenCalled();
    expect(mocks.state.cursorWrites).toEqual([]);
  });

  it("starts a fresh bootstrap for the next session instead of joining an old one", async () => {
    const oldPending = deferred<BootstrapPayload>();
    mocks.bootstrap.mockReturnValueOnce(oldPending.promise);
    const old = bootstrapAll();
    mocks.state.generation = 2;
    const fresh = deferred<BootstrapPayload>();
    mocks.bootstrap.mockReturnValueOnce(fresh.promise);
    const next = bootstrapAll();
    expect(next).not.toBe(old);
    expect(mocks.bootstrap).toHaveBeenCalledTimes(2);

    oldPending.resolve(bootstrapPayload([], "old-cursor"));
    await expect(old).resolves.toBeNull();
    fresh.resolve(bootstrapPayload([], "new-cursor"));
    await expect(next).resolves.toMatchObject({ chats: [] });

    expect(mocks.setQueryData).toHaveBeenCalledWith(["chats"], []);
    expect(mocks.writeSyncCursor).toHaveBeenCalledWith("new-cursor");
    expect(mocks.state.cursorWrites).toEqual(["new-cursor"]);
  });
});

describe("syncDelta session binding and coalescing", () => {
  it("discards a delta response from an earlier session before touching the cache", async () => {
    const pending = deferred<SyncPayload>();
    mocks.sync.mockReturnValueOnce(pending.promise);
    const old = syncDelta();
    await flush();
    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(mocks.sync).toHaveBeenCalledWith("c0");

    mocks.state.generation = 2;
    pending.resolve(
      syncPayload("c1", {
        messages: [{ id: "m1", chat_id: "chat-1" }] as never,
        deleted_chat_ids: ["chat-old"],
      }),
    );
    await expect(old).resolves.toBe(false);

    expect(mocks.setQueryData).not.toHaveBeenCalled();
    expect(mocks.removeQueries).not.toHaveBeenCalled();
    expect(mocks.invalidateChatMedia).not.toHaveBeenCalled();
    expect(mocks.writeSyncCursor).not.toHaveBeenCalled();
  });

  it("runs a follow-up delta when requested while a same-session sync is in flight", async () => {
    const firstPending = deferred<SyncPayload>();
    mocks.sync
      .mockReturnValueOnce(firstPending.promise)
      .mockResolvedValueOnce(syncPayload("c2"));
    const first = syncDelta();
    await flush();
    const second = syncDelta();
    expect(second).toBe(first);
    expect(mocks.sync).toHaveBeenCalledTimes(1);

    firstPending.resolve(syncPayload("c1"));
    await expect(first).resolves.toBe(true);
    await flush();

    expect(mocks.sync).toHaveBeenCalledTimes(2);
    expect(mocks.sync.mock.calls[0]?.[0]).toBe("c0");
    expect(mocks.sync.mock.calls[1]?.[0]).toBe("c1");
    expect(mocks.state.cursorWrites).toEqual(["c1", "c2"]);
  });

  it("starts immediately for a new session and ignores the old in-flight result", async () => {
    const oldPending = deferred<SyncPayload>();
    mocks.sync
      .mockReturnValueOnce(oldPending.promise)
      .mockResolvedValueOnce(syncPayload("new-cursor"));
    const old = syncDelta();
    await flush();
    expect(mocks.sync).toHaveBeenCalledTimes(1);

    mocks.state.generation = 2;
    const fresh = syncDelta();
    await expect(fresh).resolves.toBe(true);
    const callsAfterFresh = mocks.state.setCalls.length;
    expect(callsAfterFresh).toBeGreaterThan(0);
    expect(mocks.state.cursorWrites).toEqual(["new-cursor"]);

    oldPending.resolve(syncPayload("stale-cursor", { deleted_chat_ids: ["stale"] }));
    await expect(old).resolves.toBe(false);
    await flush();

    expect(mocks.state.setCalls.length).toBe(callsAfterFresh);
    expect(mocks.removeQueries).not.toHaveBeenCalled();
    expect(mocks.state.cursorWrites).toEqual(["new-cursor"]);
  });

  it("invalidates the media tab when a delta carries messages", async () => {
    mocks.sync.mockResolvedValueOnce(
      syncPayload("c1", {
        messages: [{ id: "m1", chat_id: "chat-1" }] as never,
      }),
    );
    await expect(syncDelta()).resolves.toBe(true);
    expect(mocks.invalidateChatMedia).toHaveBeenCalledWith();
  });

  it("ignores a stale WhatsApp status from sync when the cache already has a newer one", async () => {
    const fresh = {
      state: "connected",
      connected: true,
      phone_number: "+420777123456",
      last_error: null,
      updated_at: "2026-12-30T10:00:10.000Z",
    };
    const stale = {
      state: "disconnected",
      connected: false,
      phone_number: null,
      last_error: null,
      updated_at: "2026-12-30T10:00:00.000Z",
    };
    mocks.getQueryData.mockImplementation((key: unknown) =>
      Array.isArray(key) && key[0] === "whatsapp" ? fresh : undefined,
    );
    mocks.sync.mockResolvedValueOnce(syncPayload("c1", { whatsapp: stale as never }));
    await syncDelta();
    const whatsappWrites = mocks.state.setCalls.filter(
      ([key]) => Array.isArray(key) && key[0] === "whatsapp",
    );
    expect(whatsappWrites).toEqual([]);
  });

  it("applies a newer WhatsApp status from sync", async () => {
    const fresh = {
      state: "reconnecting",
      connected: false,
      phone_number: "+420777123456",
      last_error: null,
      updated_at: "2026-12-30T10:00:10.000Z",
    };
    mocks.sync.mockResolvedValueOnce(syncPayload("c1", { whatsapp: fresh as never }));
    await syncDelta();
    expect(mocks.setQueryData).toHaveBeenCalledWith(["whatsapp"], fresh);
  });
});
