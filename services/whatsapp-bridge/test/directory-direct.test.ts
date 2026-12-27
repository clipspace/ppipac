import { afterEach, describe, expect, it, vi } from "vitest";

import { SlidingWindowRateLimiter } from "../src/rate-limit.js";
import { buildServer, parseDirectChatRequest, parseDirectorySearchQuery } from "../src/server.js";
import type { BridgeEventPayload } from "../src/types.js";
import type { SessionContext } from "../src/whatsapp/adapter.js";
import { BaileysWhatsAppAdapter } from "../src/whatsapp/baileys.js";
import { startEventCollector, testConfig, waitFor } from "./helpers.js";

interface FakeSocket {
  ev: { on: (event: string, handler: (payload: unknown) => void) => void };
  sendMessage: ReturnType<typeof vi.fn>;
  onWhatsApp: ReturnType<typeof vi.fn>;
  profilePictureUrl: ReturnType<typeof vi.fn>;
  signalRepository: {
    lidMapping: {
      getPNForLID: ReturnType<typeof vi.fn>;
      getPNsForLIDs: ReturnType<typeof vi.fn>;
      storeLIDPNMappings: ReturnType<typeof vi.fn>;
    };
  };
  user: { id: string };
  end: ReturnType<typeof vi.fn>;
  logout: ReturnType<typeof vi.fn>;
}

const state = vi.hoisted(() => ({
  socket: undefined as FakeSocket | undefined,
  handlers: new Map<string, (payload: unknown) => void>(),
}));

vi.mock("baileys", async (importOriginal) => {
  const actual = await importOriginal<typeof import("baileys")>();
  const makeWASocket = () => {
    const socket: FakeSocket = {
      ev: {
        on: (event, handler) => {
          state.handlers.set(event, handler);
        },
      },
      sendMessage: vi.fn(async () => ({
        key: { remoteJid: "420777000001@s.whatsapp.net", id: "3EB0SENT", fromMe: true },
        messageTimestamp: 1_800_000_000,
      })),
      onWhatsApp: vi.fn(async () => []),
      profilePictureUrl: vi.fn(async () => null),
      signalRepository: {
        lidMapping: {
          getPNForLID: vi.fn(async () => null),
          getPNsForLIDs: vi.fn(async () => []),
          storeLIDPNMappings: vi.fn(async () => {}),
        },
      },
      user: { id: "420792266256@s.whatsapp.net" },
      end: vi.fn(async () => {}),
      logout: vi.fn(async () => {}),
    };
    state.socket = socket;
    return socket;
  };
  return {
    ...actual,
    default: makeWASocket,
    makeWASocket,
    fetchLatestBaileysVersion: async () => ({
      version: [2, 3000, 0] as [number, number, number],
      isLatest: true,
    }),
  };
});

function context(events: BridgeEventPayload[]): SessionContext {
  return {
    userId: "2f1c0000-0000-4000-8000-000000000001",
    internalBaseUrl: "http://127.0.0.1:8080",
    config: testConfig(),
    logger: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
    server: {
      getCreds: async () => null,
      saveCreds: async () => {},
      deleteCreds: async () => {},
      fetchMedia: async () => {
        throw new Error("not used");
      },
      uploadMedia: async () => {
        throw new Error("not used");
      },
      listMissingMedia: async () => [],
    } as unknown as SessionContext["server"],
    callbacks: {
      onQr: () => {},
      onPairingCode: () => {},
      onStatus: () => {},
      onEvent: (event) => events.push(event),
      onDisconnect: () => {},
    },
  };
}

async function startedSession(events: BridgeEventPayload[]) {
  const session = new BaileysWhatsAppAdapter().createSession(context(events));
  await session.start();
  return session;
}

function emit(event: string, payload: unknown): void {
  const handler = state.handlers.get(event);
  if (handler === undefined) throw new Error(`no handler for ${event}`);
  handler(payload);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function seedContacts(): void {
  emit("contacts.upsert", [
    {
      id: "420777111222@s.whatsapp.net",
      name: "Anna Nováková",
      notify: "Ana",
      username: "anna.n",
      phoneNumber: "+420 777 111 222",
      imgUrl: "https://example.test/a.jpg",
    },
    {
      id: "420777333444@s.whatsapp.net",
      notify: "Bob Builder",
      phoneNumber: "420777333444",
    },
    {
      id: "123456789012345@lid",
      name: "Lid Person",
      phoneNumber: "+15550001234@s.whatsapp.net",
    },
    {
      id: "120363041208266147@g.us",
      name: "Group chat",
      phoneNumber: "+420777999888",
    },
    {
      id: "status@broadcast",
      name: "Status",
    },
  ]);
  emit("chats.upsert", [
    {
      id: "420777111222@s.whatsapp.net",
      name: "Anna Nováková",
      conversationTimestamp: 1_800_000_000,
    },
    {
      id: "420777333444@s.whatsapp.net",
      name: "Bob Builder",
      conversationTimestamp: 1_800_000_100,
    },
  ]);
}

describe("SlidingWindowRateLimiter", () => {
  it("rejects calls past the limit until the window expires", () => {
    let now = 1_000;
    const limiter = new SlidingWindowRateLimiter({
      limit: 3,
      windowMs: 1_000,
      now: () => now,
    });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
    now += 1_001;
    expect(limiter.tryAcquire()).toBe(true);
  });
});

describe("WhatsApp directory search", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
  });

  it("filters contacts by name, username, phone digits and JID; skips groups", async () => {
    const session = await startedSession([]);
    try {
      seedContacts();
      await flush();
      const byName = await session.searchDirectory("novak", 20);
      expect(byName).toHaveLength(1);
      expect(byName[0]).toMatchObject({
        remote_id: "420777111222@s.whatsapp.net",
        title: "Anna Nováková",
        username: "anna.n",
        phone: "+420777111222",
        avatar_url: "https://example.test/a.jpg",
      });
      const byUsername = await session.searchDirectory("@ANNA", 20);
      expect(byUsername.map((contact) => contact.remote_id)).toEqual([
        "420777111222@s.whatsapp.net",
      ]);
      // Phone query with spaces/prefix matches normalized digits.
      const byPhone = await session.searchDirectory("+420 777 333", 20);
      expect(byPhone.map((contact) => contact.remote_id)).toEqual([
        "420777333444@s.whatsapp.net",
      ]);
      const byJid = await session.searchDirectory("333444", 20);
      expect(byJid.map((contact) => contact.remote_id)).toEqual([
        "420777333444@s.whatsapp.net",
      ]);
      const group = await session.searchDirectory("Group chat", 20);
      expect(group).toEqual([]);
      const status = await session.searchDirectory("Status", 20);
      expect(status).toEqual([]);
    } finally {
      await session.stop();
    }
  });

  it("dedupes contacts and chats and merges LID into the phone JID", async () => {
    const session = await startedSession([]);
    try {
      emit("contacts.upsert", [
        {
          id: "123456789012345@lid",
          name: "Lid Name",
          phoneNumber: "420777555666@s.whatsapp.net",
          username: "lid.user",
        },
      ]);
      emit("chats.upsert", [
        {
          id: "123456789012345@lid",
          name: "Chat Name",
          conversationTimestamp: 1_800_000_000,
        },
        {
          id: "420777555666@s.whatsapp.net",
          name: "Same Person",
          conversationTimestamp: 1_800_000_100,
        },
      ]);
      await flush();
      const all = await session.searchDirectory("", 20);
      expect(all).toHaveLength(1);
      expect(all[0]).toMatchObject({
        remote_id: "420777555666@s.whatsapp.net",
        phone: "+420777555666",
        username: "lid.user",
      });
    } finally {
      await session.stop();
    }
  });

  it("treats a bare @ and malformed direct ids as invalid/empty", async () => {
    const session = await startedSession([]);
    try {
      seedContacts();
      await flush();
      expect(await session.searchDirectory("@", 20)).toEqual([]);
      await expect(
        session.resolveDirectChat({ username: "@" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      for (const bad of ["@lid", "abc@lid", "foo@s.whatsapp.net", "@c.us", "@"]) {
        await expect(
          session.resolveDirectChat({ remote_id: bad }),
        ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      }
      await expect(
        session.resolveDirectChat({ phone: "420abc777111222" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      state.socket?.onWhatsApp.mockResolvedValueOnce([
        { jid: "420777111222@s.whatsapp.net", exists: true },
      ]);
      await expect(
        session.resolveDirectChat({ phone: "420777111222" }),
      ).resolves.toMatchObject({ chat: { remote_id: "420777111222@s.whatsapp.net" } });
      void session;
      expect(state.socket?.sendMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("writes the verified phone and LID twin back to the contact cache", async () => {
    const session = await startedSession([]);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      emit("contacts.upsert", [
        {
          id: "123456789012345@lid",
          name: "Lid Only",
        },
      ]);
      await flush();
      socket.onWhatsApp.mockResolvedValueOnce([
        {
          jid: "420777000555@s.whatsapp.net",
          lid: "123456789012345@lid",
          exists: true,
        },
      ]);
      const resolved = await session.resolveDirectChat({
        phone: "+420777000555",
      });
      expect(resolved.chat.phone).toBe("+420777000555");
      const byPhone = await session.searchDirectory("420777000555", 20);
      expect(byPhone.map((contact) => contact.remote_id)).toContain(
        "420777000555@s.whatsapp.net",
      );
      // The LID twin is indexed under the same canonical person.
      const byLid = await session.searchDirectory("123456789012345", 20);
      expect(byLid).toHaveLength(1);
      expect(byLid[0]?.remote_id).toBe("420777000555@s.whatsapp.net");
    } finally {
      await session.stop();
    }
  });

  it("returns recent direct peers for empty query and respects limit", async () => {
    const session = await startedSession([]);
    try {
      emit("chats.upsert", [
        { id: "420777000001@s.whatsapp.net", name: "Older", conversationTimestamp: 1_700_000_000 },
        { id: "420777000002@s.whatsapp.net", name: "Newer", conversationTimestamp: 1_800_000_000 },
        { id: "420777000003@s.whatsapp.net", name: "Newest", conversationTimestamp: 1_900_000_000 },
      ]);
      await flush();
      const recent = await session.searchDirectory("", 2);
      expect(recent.map((contact) => contact.title)).toEqual(["Newest", "Newer"]);
      const unlimited = await session.searchDirectory("420", 50);
      expect(unlimited).toHaveLength(3);
    } finally {
      await session.stop();
    }
  });
});

describe("WhatsApp direct chat resolution", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
  });

  it("trusts an explicit JID or raw phone remote_id without calling onWhatsApp", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      seedContacts();
      await flush();
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");

      const cached = await session.resolveDirectChat({
        remote_id: "420777111222@s.whatsapp.net",
        title: "ignored",
      });
      expect(cached).toEqual({
        chat: {
          remote_id: "420777111222@s.whatsapp.net",
          title: "Anna Nováková",
          username: "anna.n",
          phone: "+420777111222",
          avatar_url: "https://example.test/a.jpg",
        },
        created: false,
      });

      const rawPhone = await session.resolveDirectChat({
        remote_id: "+420 777 000 999",
      });
      expect(rawPhone.chat.remote_id).toBe("420777000999@s.whatsapp.net");
      expect(rawPhone.chat.phone).toBe("+420777000999");
      expect(rawPhone.created).toBe(true);

      await expect(
        session.resolveDirectChat({ remote_id: "120363041208266147@g.us" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      expect(socket.onWhatsApp).not.toHaveBeenCalled();
      expect(socket.sendMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("validates a phone through onWhatsApp and returns the canonical JID", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      seedContacts();
      await flush();
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      socket.onWhatsApp.mockResolvedValueOnce([
        { jid: "420777111222@s.whatsapp.net", exists: true },
      ]);
      const result = await session.resolveDirectChat({
        phone: "+420 777 111 222",
      });
      expect(socket.onWhatsApp).toHaveBeenCalledWith("420777111222");
      expect(result).toEqual({
        chat: {
          remote_id: "420777111222@s.whatsapp.net",
          title: "Anna Nováková",
          username: "anna.n",
          phone: "+420777111222",
          avatar_url: "https://example.test/a.jpg",
        },
        created: false,
      });
      expect(socket.sendMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("falls back to a returned lid or constructed phone JID", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      socket.onWhatsApp.mockResolvedValueOnce([
        { jid: "999888777666@lid", exists: true },
      ]);
      const lidResult = await session.resolveDirectChat({ phone: "420777000123" });
      expect(lidResult.chat.remote_id).toBe("999888777666@lid");
      expect(lidResult.chat.phone).toBe("+420777000123");
      socket.onWhatsApp.mockResolvedValueOnce([{ exists: true }]);
      const fallback = await session.resolveDirectChat({ phone: "420777000124" });
      expect(fallback.chat.remote_id).toBe("420777000124@s.whatsapp.net");
    } finally {
      await session.stop();
    }
  });

  it("returns structured errors for missing numbers, lookup failures and bad input", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      socket.onWhatsApp.mockResolvedValueOnce([
        { jid: "420777000999@s.whatsapp.net", exists: false },
      ]);
      await expect(
        session.resolveDirectChat({ phone: "420777000999" }),
      ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });

      socket.onWhatsApp.mockResolvedValueOnce(undefined);
      await expect(
        session.resolveDirectChat({ phone: "420777000998" }),
      ).rejects.toMatchObject({
        code: "bridge_unavailable",
        statusCode: 502,
      });

      socket.onWhatsApp.mockRejectedValueOnce(new Error("network down"));
      await expect(
        session.resolveDirectChat({ phone: "420777000997" }),
      ).rejects.toMatchObject({
        code: "bridge_unavailable",
        statusCode: 502,
      });

      await expect(
        session.resolveDirectChat({ phone: "123" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });

      await expect(
        session.resolveDirectChat({ username: "nobody" }),
      ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });

      socket.onWhatsApp.mockResolvedValueOnce([
        { jid: "420777111222@s.whatsapp.net", exists: true },
      ]);
      void session;
      await expect(
        session.resolveDirectChat({ remote_id: "not a jid" }),
      ).rejects.toMatchObject({ code: "invalid_request", statusCode: 400 });
      expect(socket.sendMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("resolves username only from the cached contact username", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      seedContacts();
      await flush();
      const result = await session.resolveDirectChat({
        username: "@Anna.N",
      });
      expect(result.chat.remote_id).toBe("420777111222@s.whatsapp.net");
      expect(result.chat.title).toBe("Anna Nováková");
    } finally {
      await session.stop();
    }
  });

  it("rate limits onWhatsApp lookups", async () => {
    const events: BridgeEventPayload[] = [];
    const now = 1_800_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      socket.onWhatsApp.mockImplementation(async (digits: string) => [
        { jid: `${digits}@s.whatsapp.net`, exists: true },
      ]);
      for (let index = 0; index < 10; index += 1) {
        await session.resolveDirectChat({
          phone: `42077700${String(1000 + index)}`,
        });
      }
      await expect(
        session.resolveDirectChat({ phone: "420777009999" }),
      ).rejects.toMatchObject({ code: "rate_limited", statusCode: 429 });
      expect(socket.onWhatsApp).toHaveBeenCalledTimes(10);
      expect(socket.sendMessage).not.toHaveBeenCalled();
    } finally {
      await session.stop();
    }
  });

  it("maps onWhatsApp non-array/undefined to bridge_unavailable and empty results to not_found", async () => {
    const events: BridgeEventPayload[] = [];
    const session = await startedSession(events);
    try {
      const socket = state.socket;
      if (socket === undefined) throw new Error("no socket");
      socket.onWhatsApp.mockResolvedValueOnce(undefined);
      await expect(
        session.resolveDirectChat({ phone: "420777000998" }),
      ).rejects.toMatchObject({
        code: "bridge_unavailable",
        statusCode: 502,
      });
      socket.onWhatsApp.mockResolvedValueOnce(null);
      await expect(
        session.resolveDirectChat({ phone: "420777000997" }),
      ).rejects.toMatchObject({
        code: "bridge_unavailable",
        statusCode: 502,
      });
      socket.onWhatsApp.mockResolvedValueOnce([
        { jid: "420777000996@s.whatsapp.net", exists: false },
      ]);
      await expect(
        session.resolveDirectChat({ phone: "420777000996" }),
      ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });
      socket.onWhatsApp.mockResolvedValueOnce([]);
      await expect(
        session.resolveDirectChat({ phone: "420777000995" }),
      ).rejects.toMatchObject({ code: "not_found", statusCode: 404 });
    } finally {
      await session.stop();
    }
  });
});

describe("WhatsApp directory/direct routes", () => {
  const TOKEN = "test-bridge-token";
  const USER_ID = "2f1c0000-0000-4000-8000-0000000000c1";
  const ACCOUNT_ID = "2f1c0000-0000-4000-8000-0000000000c2";

  it("parses query and body bounds", () => {
    expect(parseDirectorySearchQuery({ q: " anna " })).toEqual({
      query: "anna",
      limit: 20,
    });
    expect(parseDirectorySearchQuery({ q: "", limit: "50" })).toEqual({
      query: "",
      limit: 50,
    });
    expect(() => parseDirectorySearchQuery({ limit: "51" })).toThrow();
    expect(() => parseDirectorySearchQuery({ limit: "0" })).toThrow();
    expect(() => parseDirectorySearchQuery({ limit: "abc" })).toThrow();
    expect(() => parseDirectorySearchQuery({ q: "x".repeat(257) })).toThrow();
    expect(parseDirectChatRequest({ phone: "+420 777 111 222" })).toEqual({
      phone: "+420 777 111 222",
    });
    expect(parseDirectChatRequest({ user_id: "420777111222@s.whatsapp.net" })).toEqual({
      user_id: "420777111222@s.whatsapp.net",
    });
    expect(() => parseDirectChatRequest({})).toThrow();
    expect(() => parseDirectChatRequest({ title: "only title" })).toThrow();
    expect(() => parseDirectChatRequest({ phone: 123 })).toThrow();
    expect(parseDirectChatRequest({ phone: "+420 777 111 222", title: "Anna" })).toEqual({
      phone: "+420 777 111 222",
      title: "Anna",
    });
    for (const other of [
      { remote_id: "420777111222@s.whatsapp.net" },
      { user_id: "420777111222@s.whatsapp.net" },
      { username: "anna" },
    ]) {
      expect(() =>
        parseDirectChatRequest({ phone: "+420777111222", ...other }),
      ).toThrow(/phone cannot be combined/);
    }
    expect(() =>
      parseDirectChatRequest({
        phone: "+420777111222",
        username: "anna",
        title: "Anna",
      }),
    ).toThrow(/phone cannot be combined/);
  });

  it("serves session and account routes through the mock session", async () => {
    const app = buildServer(testConfig());
    const collector = await startEventCollector();
    try {
      const start = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/start`,
        headers: { "x-bridge-token": TOKEN },
        payload: { event_url: collector.url, internal_base_url: collector.url },
      });
      expect(start.statusCode).toBe(200);
      await waitFor(() =>
        collector.events.some((event) => event.type === "connection" && event.data.state === "connected"),
      );

      const search = await app.inject({
        method: "GET",
        url: `/sessions/${USER_ID}/directory/search?q=mock&limit=5`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(search.statusCode).toBe(200);
      expect(search.json()).toEqual({
        status: "ok",
        contacts: [
          {
            remote_id: "15550000000@s.whatsapp.net",
            user_id: "15550000000@s.whatsapp.net",
            title: "Mock contact",
            username: "mock",
            phone: "+15550000000",
            existing_chat: true,
          },
        ],
      });

      // Account alias resolves the sole active session, just like mute.
      const accountSearch = await app.inject({
        method: "GET",
        url: `/accounts/${ACCOUNT_ID}/directory/search?q=zzz`,
        headers: { "x-bridge-token": TOKEN },
      });
      expect(accountSearch.statusCode).toBe(200);
      expect(accountSearch.json()).toEqual({ status: "ok", contacts: [] });

      const direct = await app.inject({
        method: "POST",
        url: `/accounts/${ACCOUNT_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+420 777 111 222", title: "Anna" },
      });
      expect(direct.statusCode).toBe(200);
      expect(direct.json()).toEqual({
        status: "ok",
        chat: {
          remote_id: "420777111222@s.whatsapp.net",
          title: "Anna",
          phone: "+420777111222",
        },
        created: true,
      });

      const bad = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: {},
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe("invalid_request");

      const conflict = await app.inject({
        method: "POST",
        url: `/sessions/${USER_ID}/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+420777111222", username: "anna" },
      });
      expect(conflict.statusCode).toBe(400);
      expect(conflict.json().error.code).toBe("invalid_request");

      const missing = await app.inject({
        method: "POST",
        url: `/sessions/2f1c0000-0000-4000-8000-0000000000c9/chats/direct`,
        headers: { "x-bridge-token": TOKEN },
        payload: { phone: "+420777111222" },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().error.code).toBe("not_found");
    } finally {
      await app.close();
      await collector.close();
    }
  });
});
