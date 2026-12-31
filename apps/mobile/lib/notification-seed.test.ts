import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  queryClient: null as unknown,
  persistQueryCacheNow: vi.fn(async () => {}),
  hydrateQueryCache: vi.fn(async () => {}),
  store: new Map<string, string>(),
}));

vi.mock("./kv", () => ({
  kv: {
    getItem: async (key: string) => hoisted.store.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      hoisted.store.set(key, value);
    },
    removeItem: async (key: string) => {
      hoisted.store.delete(key);
    },
  },
}));

vi.mock("./query", async () => {
  const { QueryClient } = await import("@tanstack/react-query");
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  hoisted.queryClient = queryClient;
  return {
    queryClient,
    queryKeys: {
      chats: ["chats"] as const,
      chat: (id: string) => ["chat", id] as const,
      messages: (chatId: string) => ["messages", chatId] as const,
      contacts: ["contacts"] as const,
    },
    scheduleQueryCacheSave: vi.fn(),
    flushQueryCacheSave: vi.fn(),
    persistQueryCacheNow: hoisted.persistQueryCacheNow,
    hydrateQueryCache: hoisted.hydrateQueryCache,
  };
});

import type { QueryClient } from "@tanstack/react-query";

import {
  dedupeMessages,
  insertMessage,
  readMessagePages,
  type MessagePages,
} from "./message-cache";
import {
  peekPendingPayloads,
  rememberPendingPayloads,
  takePendingPayloads,
} from "./notification-pending";
import {
  applyNotificationSeedToClient,
  buildNotificationMessage,
  cacheSentNotificationMessage,
  extractNotificationPayloads,
  hasNotificationMessageTarget,
  normalizeNotificationPayload,
  resolveNotificationAvatars,
  seedFromNotificationPayloads,
  seedFromPendingNotificationPayloads,
  seedLockedNotificationPayloads,
} from "./notification-seed";
import { queryClient, queryKeys } from "./query";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

const client = queryClient as QueryClient;

function basePayload(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    title: "Team",
    body: "Anna: see you at six",
    chat_id: "chat-1",
    message_id: "11111111-1111-4111-8111-111111111111",
    text: "see you at six",
    sender_name: "Anna",
    sender_id: "anna@s.whatsapp.net",
    kind: "text",
    timestamp: "1765000000000",
    source: "whatsapp",
    is_group: "true",
    ...overrides,
  };
}

function canonical(
  overrides: Partial<BetaMessage> = {},
): BetaMessage {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    chat_id: "chat-1",
    sender_id: "anna@s.whatsapp.net",
    sender_name: "Anna",
    sender_avatar: null,
    direction: "incoming",
    kind: "text",
    text: "see you at six",
    mentions: null,
    media: null,
    timestamp: "2025-12-06T05:46:40.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reply: null,
    reactions: [],
    status: "delivered",
    raw_metadata: null,
    poll: null,
    thread_id: null,
    source: "whatsapp",
    account_id: null,
    ...overrides,
  };
}

function chatRow(
  overrides: Partial<BetaChat> = {},
  lastMessage: BetaMessage | null = null,
): ChatRow {
  return {
    chat: {
      id: "chat-1",
      title: "Team",
      kind: "group",
      avatar_url: null,
      last_message_at: "2025-12-05T00:00:00.000Z",
      unread_count: 0,
      archived: false,
      muted: false,
      notification_level: "all",
      source: "whatsapp",
      account_id: null,
      last_message_preview: "old preview",
      ...overrides,
    } as BetaChat,
    last_message: lastMessage,
  };
}

beforeEach(() => {
  client.clear();
  hoisted.store.clear();
  hoisted.persistQueryCacheNow.mockClear();
  hoisted.hydrateQueryCache.mockClear();
});

describe("notification payload extraction", () => {
  it("extracts the full FCM data from an expo response with content fallbacks", () => {
    const response = {
      actionIdentifier: "expo.modules.notifications.actions.DEFAULT",
      notification: {
        date: 1765000000999,
        request: {
          identifier: "chat-1",
          content: {
            title: "Team",
            body: "Anna: hi",
            data: basePayload({
              title: undefined,
              body: undefined,
              picture: "https://ppipac.test/media",
              sender_avatar: "https://ppipac.test/sender",
              avatar: "https://ppipac.test/avatar",
              unread: "3",
            }),
          },
        },
      },
    };
    const payloads = extractNotificationPayloads(response);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).toMatchObject({
      chat_id: "chat-1",
      message_id: "11111111-1111-4111-8111-111111111111",
      title: "Team",
      body: "Anna: hi",
      text: "see you at six",
      sender_name: "Anna",
      sender_id: "anna@s.whatsapp.net",
      sender_avatar: "https://ppipac.test/sender",
      avatar: "https://ppipac.test/avatar",
      picture: "https://ppipac.test/media",
      kind: "text",
      timestamp: "1765000000000",
      source: "whatsapp",
      is_group: "true",
      unread: "3",
      notification_date: 1765000000999,
    });
  });

  it("unwraps a nested expoNotification.data payload and queued arrays", () => {
    const wrapped = {
      expoNotification: {
        data: basePayload({ message_id: "msg-a" }),
      },
    };
    expect(extractNotificationPayloads(wrapped)[0]).toMatchObject({
      chat_id: "chat-1",
      message_id: "msg-a",
    });

    const queued = JSON.stringify([
      basePayload({ message_id: "msg-1" }),
      basePayload({ message_id: "msg-2" }),
    ]);
    expect(extractNotificationPayloads(queued).map((item) => item.message_id)).toEqual([
      "msg-1",
      "msg-2",
    ]);
    expect(
      extractNotificationPayloads({
        notifications: [basePayload({ message_id: "msg-3" })],
      }),
    ).toHaveLength(1);
  });

  it("is safe on malformed payloads", () => {
    expect(extractNotificationPayloads(null)).toEqual([]);
    expect(extractNotificationPayloads(42)).toEqual([]);
    expect(extractNotificationPayloads("{bad json")).toEqual([]);
    expect(normalizeNotificationPayload(null)).toBeNull();
    expect(normalizeNotificationPayload([])).toBeNull();
    expect(buildNotificationMessage({ text: "no chat" })).toBeNull();
    expect(hasNotificationMessageTarget({ route: "updates" })).toBe(false);
    expect(hasNotificationMessageTarget({ chat_ref: "42@s.whatsapp.net" })).toBe(true);
  });

  it("reads the native pending-messages JSON shape (numbers and booleans)", () => {
    const nativePending = JSON.stringify([
      {
        chat_id: "chat-1",
        message_id: "msg-native",
        text: "hi",
        sender_name: "Ada",
        sender_id: "ada@s.whatsapp.net",
        kind: "text",
        timestamp: 1765000000000,
        source: "whatsapp",
        picture: "",
        avatar: "",
        sender_avatar: "",
        title: "Ada",
        is_group: false,
        unread: 2,
        body: "Ada: hi",
        received_at: 1765000000100,
      },
    ]);
    const payloads = extractNotificationPayloads(nativePending);
    expect(payloads).toHaveLength(1);
    const message = buildNotificationMessage(payloads[0], {
      now: 1_765_000_000_100,
    });
    expect(message).toMatchObject({
      id: "msg-native",
      chat_id: "chat-1",
      sender_name: "Ada",
      text: "hi",
      source: "whatsapp",
      media: null,
      timestamp: "2025-12-06T05:46:40.000Z",
    });
  });
});

describe("notification seed message", () => {
  it("builds an incoming and messages core fields from the FCM data", () => {
    const message = buildNotificationMessage(
      basePayload({
        sender_avatar: "https://ppipac.test/sender",
        account_id: "acc-1",
        unread: "2",
      }),
      { now: 1_700_000_000_000 },
    );
    expect(message).not.toBeNull();
    expect(message).toMatchObject({
      id: "11111111-1111-4111-8111-111111111111",
      chat_id: "chat-1",
      sender_id: "anna@s.whatsapp.net",
      sender_name: "Anna",
      sender_avatar: "https://ppipac.test/sender",
      direction: "incoming",
      kind: "text",
      text: "see you at six",
      timestamp: "2025-12-06T05:46:40.000Z",
      source: "whatsapp",
      account_id: "acc-1",
      media: null,
      status: "sent",
      deleted: false,
      view_once: false,
      reactions: [],
    });
    expect(message?.raw_metadata).toMatchObject({ notification_seed: true });
  });

  it("uses payload media metadata when a real server media_id is present", () => {
    const mediaId = "ca7d2498-2b3e-44ff-bea3-7f2950061c66";
    const message = buildNotificationMessage(
      basePayload({
        message_id: "ac835802-9c36-4f56-ad54-a1de6195d9b1",
        kind: "video",
        text: undefined,
        body: "Anna: Video",
        picture: "https://ppipac.test/pic",
        media_id: mediaId,
        media_kind: "video",
        media_mime_type: "video/mp4",
        media_size_bytes: "12345",
        media_width: "720",
        media_height: "1280",
        media_duration_ms: "4200",
        media_file_name: "clip.mp4",
        thumbnail_available: "true",
      }),
    );
    expect(message?.media).toEqual({
      id: mediaId,
      kind: "video",
      mime_type: "video/mp4",
      file_name: "clip.mp4",
      size_bytes: 12345,
      width: 720,
      height: 1280,
      duration_ms: 4200,
      thumbnail_available: true,
    });
    expect(message?.raw_metadata).toMatchObject({ notification_seed: true });
    expect(message?.raw_metadata).not.toHaveProperty(
      "notification_media_placeholder",
    );
  });

  it("accepts camelCase media metadata defensively", () => {
    const mediaId = "ca7d2498-2b3e-44ff-bea3-7f2950061c66";
    const message = buildNotificationMessage(
      basePayload({
        kind: "document",
        text: "pdf",
        mediaId,
        mediaKind: "document",
        mediaMimeType: "application/pdf",
        mediaSizeBytes: 2048,
        mediaFileName: "notes.pdf",
        mediaThumbnailAvailable: false,
      }),
    );
    expect(message?.media).toEqual({
      id: mediaId,
      kind: "document",
      mime_type: "application/pdf",
      file_name: "notes.pdf",
      size_bytes: 2048,
      width: null,
      height: null,
      duration_ms: null,
      thumbnail_available: false,
    });
  });

  it("keeps a non-downloadable placeholder when the payload has no real media_id", () => {
    const image = buildNotificationMessage(
      basePayload({
        message_id: "msg-image",
        kind: "image",
        text: undefined,
        body: "Anna: Photo",
        picture: "https://ppipac.test/pic",
      }),
    );
    expect(image?.kind).toBe("image");
    expect(image?.text).toBeNull();
    expect(image?.media).toMatchObject({
      id: "",
      kind: "image",
      mime_type: "image/jpeg",
      size_bytes: 0,
    });
    expect(image?.media?.id).not.toContain("notification-media:");
    expect(image?.raw_metadata).toMatchObject({
      notification_seed: true,
      notification_media_placeholder: true,
    });

    const syntheticId = buildNotificationMessage(
      basePayload({
        kind: "video",
        text: undefined,
        media_id: "notification-media:11111111-1111-4111-8111-111111111111",
      }),
    );
    expect(syntheticId?.media?.id).toBe("");
    expect(syntheticId?.raw_metadata).toMatchObject({
      notification_media_placeholder: true,
    });

    const fallback = buildNotificationMessage(
      {
        chat_id: "chat-1",
        sender_name: "Anna",
        body: "Anna: hello",
        timestamp: "not-a-date",
      },
      { now: 1_765_000_000_000 },
    );
    expect(fallback).not.toBeNull();
    expect(fallback?.id.startsWith("notification:")).toBe(true);
    expect(fallback?.kind).toBe("text");
    expect(fallback?.text).toBe("hello");
    expect(fallback?.sender_id).toBe("Anna");
    expect(fallback?.timestamp).toBe(new Date(1_765_000_000_000).toISOString());
  });

  it("strips the locked-vault unlock hint from remembered text", () => {
    const payload = {
      title: "Ada",
      body: "hello\n🔒 Unlock ppipac to read it",
      text: "hello\n🔒 Unlock ppipac to read it",
      chat_ref: "42@s.whatsapp.net",
      sender_name: "Ada",
      kind: "text",
      timestamp: "1765000000000",
      locked: "true",
    };
    expect(normalizeNotificationPayload(payload)).toMatchObject({
      text: "hello",
      body: "hello",
      lockedRemoteId: "42@s.whatsapp.net",
    });
  });
});

describe("seeding the query cache", () => {
  it("inserts multiple payloads ordered newest first with an older-history cursor", async () => {
    const result = await seedFromNotificationPayloads(
      [
        basePayload({
          message_id: "msg-old",
          text: "older",
          timestamp: "1765000000000",
        }),
        basePayload({
          message_id: "msg-new",
          text: "newer",
          timestamp: "1765000005000",
        }),
      ],
      { activeChatId: null },
    );
    expect(result.chatIds).toEqual(["chat-1"]);
    const pages = readMessagePages(client.getQueryData(queryKeys.messages("chat-1")));
    expect(pages?.pages[0]?.messages.map((m) => m.id)).toEqual([
      "msg-new",
      "msg-old",
    ]);
    expect(pages?.pages[0]?.has_more).toBe(true);
    expect(pages?.pages[0]?.next_cursor).toBe("msg-old");

    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats);
    expect(rows?.[0]?.last_message?.id).toBe("msg-new");
    expect(rows?.[0]?.chat.last_message_preview).toBe("newer");
    expect(rows?.[0]?.chat.unread_count).toBe(2);
    expect(rows?.[0]?.chat.last_message_at).toBe(
      new Date(1_765_000_005_000).toISOString(),
    );
    expect(hoisted.persistQueryCacheNow).toHaveBeenCalled();
  });

  it("does not overwrite a canonical cached message when a late tap seeds the same id", async () => {
    const server = canonical({
      text: "canonical text",
      sender_name: "Anna Canonical",
      raw_metadata: { transcript: "kept" },
    });
    const pages: MessagePages = {
      pages: [{ messages: [server], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
    client.setQueryData(queryKeys.messages("chat-1"), pages);
    client.setQueryData(queryKeys.chats, [chatRow({}, server)]);

    await seedFromNotificationPayloads(
      [basePayload({ text: "notification text", sender_name: "Anna" })],
      { activeChatId: null },
    );

    const after = readMessagePages(client.getQueryData(queryKeys.messages("chat-1")));
    expect(after?.pages[0]?.messages).toHaveLength(1);
    expect(after?.pages[0]?.messages[0]).toMatchObject({
      id: server.id,
      text: "canonical text",
      sender_name: "Anna Canonical",
      raw_metadata: { transcript: "kept" },
    });
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats);
    expect(rows?.[0]?.last_message?.text).toBe("canonical text");
  });

  it("reconciles a seeded message with the canonical echo without duplicates or seed flag", () => {
    const seed = buildNotificationMessage(basePayload());
    expect(seed?.raw_metadata).toMatchObject({ notification_seed: true });
    let pages: MessagePages = {
      pages: [{ messages: [seed!], has_more: true, next_cursor: seed!.id }],
      pageParams: [null],
    };
    const server = canonical({
      sender_name: null,
      text: "see you at six",
      status: "read",
      media: {
        id: "real-media",
        kind: "image",
        mime_type: "image/jpeg",
        file_name: null,
        size_bytes: 10,
        width: 1,
        height: 1,
        duration_ms: null,
        thumbnail_available: true,
      },
    });
    pages = insertMessage(pages, server);
    expect(pages.pages[0]?.messages).toHaveLength(1);
    const reconciled = pages.pages[0]!.messages[0]!;
    expect(reconciled.id).toBe(server.id);
    expect(reconciled.status).toBe("read");
    expect(reconciled.raw_metadata).toBeNull();
    expect(reconciled.sender_name).toBe("Anna");
    expect(reconciled.media?.id).toBe("real-media");
  });

  it("reconciles a synthetic missing-id seed with a canonical row by content", () => {
    const seed = buildNotificationMessage(
      basePayload({ message_id: undefined, timestamp: "1765000000000" }),
    );
    expect(seed?.id.startsWith("notification:")).toBe(true);
    const pages: MessagePages = {
      pages: [{ messages: [seed!], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
    const server = canonical({
      id: "22222222-2222-4222-8222-222222222222",
      timestamp: "2025-12-06T05:46:40.000Z",
    });
    const next = insertMessage(pages, server);
    expect(next.pages[0]?.messages).toHaveLength(1);
    expect(next.pages[0]?.messages[0]).toMatchObject({
      id: "22222222-2222-4222-8222-222222222222",
      raw_metadata: null,
    });
  });

  it("canonical insert clears a placeholder seed media even when the row omits it", () => {
    const seed = buildNotificationMessage(
      basePayload({
        message_id: "ac835802-9c36-4f56-ad54-a1de6195d9b1",
        kind: "video",
        text: undefined,
        picture: "https://ppipac.test/pic",
      }),
    )!;
    expect(seed.media?.id).toBe("");
    expect(seed.raw_metadata).toMatchObject({
      notification_seed: true,
      notification_media_placeholder: true,
    });
    const pages: MessagePages = {
      pages: [{ messages: [seed], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
    const sparseCanonical = {
      ...canonical({
        id: seed.id,
        kind: "video",
        text: null,
        media: null,
        raw_metadata: null,
      }),
      media: undefined,
      raw_metadata: undefined,
    } as unknown as BetaMessage;
    const next = insertMessage(pages, sparseCanonical);
    expect(next.pages[0]?.messages).toHaveLength(1);
    expect(next.pages[0]?.messages[0]).toMatchObject({
      id: seed.id,
      media: null,
      raw_metadata: null,
    });
  });

  it("canonical insert replaces a placeholder seed media with the real media id", () => {
    const mediaId = "ca7d2498-2b3e-44ff-bea3-7f2950061c66";
    const seed = buildNotificationMessage(
      basePayload({
        message_id: "ac835802-9c36-4f56-ad54-a1de6195d9b1",
        kind: "video",
        text: undefined,
      }),
    )!;
    const pages: MessagePages = {
      pages: [{ messages: [seed], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
    const server = canonical({
      id: seed.id,
      kind: "video",
      text: null,
      media: {
        id: mediaId,
        kind: "video",
        mime_type: "video/mp4",
        file_name: null,
        size_bytes: 0,
        width: 720,
        height: 1280,
        duration_ms: 4200,
        thumbnail_available: true,
      },
      raw_metadata: null,
    });
    const next = insertMessage(pages, server);
    expect(next.pages[0]?.messages).toHaveLength(1);
    expect(next.pages[0]?.messages[0]?.media?.id).toBe(mediaId);
    expect(next.pages[0]?.messages[0]?.raw_metadata).toBeNull();
  });

  it("dedupe drops the seed media/pending flag when the canonical row wins", () => {
    const seed = buildNotificationMessage(
      basePayload({
        kind: "image",
        text: undefined,
        picture: "https://ppipac.test/pic",
      }),
    )!;
    expect(seed.media).not.toBeNull();
    expect(seed.raw_metadata).toMatchObject({ notification_seed: true });
    const server = canonical({
      id: seed.id,
      kind: "image",
      text: null,
      media: null,
      raw_metadata: null,
      status: "delivered",
    });
    const merged = dedupeMessages([seed, server]);
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({
      id: seed.id,
      raw_metadata: null,
      media: null,
      status: "delivered",
    });
  });

  it("updates an existing inbox row preview, unread, order and title safely", async () => {
    client.setQueryData<ChatRow[]>(queryKeys.chats, [
      chatRow(
        { id: "chat-1", title: "", unread_count: 1, avatar_url: null },
        null,
      ),
      chatRow({ id: "chat-2", title: "Old", last_message_at: "2025-12-02T00:00:00.000Z" }),
    ]);
    await seedFromNotificationPayloads(
      [
        basePayload({
          title: "Team renamed",
          unread: "3",
          avatar: "https://ppipac.test/avatar",
        }),
      ],
      { activeChatId: null },
    );
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows[0]?.chat.id).toBe("chat-1");
    expect(rows[0]?.chat.title).toBe("Team renamed");
    expect(rows[0]?.chat.avatar_url).toBe("https://ppipac.test/avatar");
    expect(rows[0]?.chat.unread_count).toBe(3);
    expect(rows[0]?.chat.last_message_preview).toBe("see you at six");
    expect(rows[0]?.last_message?.id).toBe(
      "11111111-1111-4111-8111-111111111111",
    );
  });

  it("does not bump unread for the active chat or reveal a muted chat", async () => {
    client.setQueryData<ChatRow[]>(queryKeys.chats, [
      chatRow({ id: "chat-1", unread_count: 0 }),
    ]);
    await seedFromNotificationPayloads([basePayload({ unread: "5" })], {
      activeChatId: "chat-1",
    });
    expect(
      client.getQueryData<ChatRow[]>(queryKeys.chats)?.[0]?.chat.unread_count,
    ).toBe(0);

    client.clear();
    client.setQueryData<ChatRow[]>(queryKeys.chats, [
      chatRow({
        id: "chat-1",
        muted: true,
        unread_count: 2,
        last_message_preview: "old preview",
      }),
    ]);
    await seedFromNotificationPayloads([basePayload({ unread: "5" })], {
      activeChatId: null,
    });
    const muted = client.getQueryData<ChatRow[]>(queryKeys.chats)![0]!;
    expect(muted.chat.unread_count).toBe(2);
    expect(muted.chat.last_message_preview).toBe("old preview");
    expect(muted.last_message).toBeNull();
  });

  it("creates a synthetic chat row for a chat missing from the inbox cache", async () => {
    await seedFromNotificationPayloads([basePayload({ unread: "2" })], {
      activeChatId: null,
    });
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.chat).toMatchObject({
      id: "chat-1",
      title: "Team",
      kind: "group",
      source: "whatsapp",
      unread_count: 2,
      last_message_preview: "see you at six",
    });
    expect(client.getQueryData<BetaChat>(queryKeys.chat("chat-1"))?.id).toBe(
      "chat-1",
    );
  });

  it("is idempotent for a repeated tap of the same notification", async () => {
    const first = await seedFromNotificationPayloads([basePayload()], {
      activeChatId: null,
    });
    expect(first.changed).toBe(true);
    hoisted.persistQueryCacheNow.mockClear();
    const second = await seedFromNotificationPayloads([basePayload()], {
      activeChatId: null,
    });
    expect(second.messages).toHaveLength(0);
    const pages = readMessagePages(client.getQueryData(queryKeys.messages("chat-1")));
    expect(pages?.pages[0]?.messages).toHaveLength(1);
    expect(
      client.getQueryData<ChatRow[]>(queryKeys.chats)?.[0]?.chat.unread_count,
    ).toBe(1);
    expect(hoisted.persistQueryCacheNow).not.toHaveBeenCalled();
  });
});

describe("locked pending payloads", () => {
  const lockedPayload = {
    title: "Ada",
    body: "hello\n🔒 Unlock ppipac to read it",
    text: "hello\n🔒 Unlock ppipac to read it",
    chat_ref: "42@s.whatsapp.net",
    chat_ref_account: "acc-1",
    sender_name: "Ada",
    sender_id: "ada@s.whatsapp.net",
    kind: "text",
    timestamp: "1765000000000",
    source: "whatsapp",
    locked: "true",
  };

  it("keeps unresolved locked payloads while seeding chat-id payloads", async () => {
    await rememberPendingPayloads([
      basePayload({ message_id: "msg-chat" }),
      lockedPayload,
    ]);
    const result = await seedFromPendingNotificationPayloads({
      activeChatId: null,
    });
    expect(result.messages).toHaveLength(1);
    expect(
      await peekPendingPayloads(),
    ).toEqual([lockedPayload]);
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows[0]?.last_message?.id).toBe("msg-chat");
  });

  it("seeds a locked banner against the resolved chat id only for its own target", async () => {
    const otherLocked = {
      ...lockedPayload,
      chat_ref: "99@s.whatsapp.net",
      text: "other\n🔒 Unlock ppipac to read it",
      timestamp: "1765000001000",
    };
    await rememberPendingPayloads([lockedPayload, otherLocked]);
    client.setQueryData<ChatRow[]>(queryKeys.chats, [
      chatRow({ id: "chat-9", title: "Ada", unread_count: 0 }),
    ]);

    const result = await seedLockedNotificationPayloads(
      "chat-9",
      { remoteId: "42@s.whatsapp.net", accountId: "acc-1" },
      { activeChatId: null },
    );
    expect(result.messages).toHaveLength(1);
    const pages = readMessagePages(client.getQueryData(queryKeys.messages("chat-9")));
    expect(pages?.pages[0]?.messages[0]).toMatchObject({
      chat_id: "chat-9",
      text: "hello",
      sender_name: "Ada",
      direction: "incoming",
    });
    // The other locked banner waits for its own chat resolution.
    expect(await peekPendingPayloads()).toHaveLength(1);
    expect((await peekPendingPayloads())[0]?.chat_ref).toBe("99@s.whatsapp.net");
  });

  it("ignores malformed stored payloads safely", async () => {
    await rememberPendingPayloads([
      null,
      "nonsense",
      { chat_id: "chat-1", message_id: "msg-1", text: "hi" },
    ]);
    expect(await takePendingPayloads()).toHaveLength(1);
    expect(await takePendingPayloads()).toEqual([]);
  });
});

describe("inline reply cache seeding", () => {
  const sent = canonical({
    id: "msg-sent",
    direction: "outgoing",
    text: "my reply",
    sender_id: "me",
    sender_name: "Me",
    timestamp: "2025-12-06T07:00:00.000Z",
    status: "sent",
  });

  it("inserts my sent reply and updates the inbox row before the app opens", async () => {
    client.setQueryData<ChatRow[]>(queryKeys.chats, [
      chatRow(
        {
          id: "chat-1",
          title: "Team",
          unread_count: 2,
          last_message_at: "2025-12-06T05:46:40.000Z",
          last_message_preview: "see you at six",
        },
        canonical(),
      ),
    ]);
    const changed = await cacheSentNotificationMessage(sent, {
      chatId: "chat-1",
      clientId: "reply-client-1",
      title: "Team",
      activeChatId: null,
    });
    expect(changed).toBe(true);
    const pages = readMessagePages(client.getQueryData(queryKeys.messages("chat-1")));
    expect(pages?.pages[0]?.messages).toHaveLength(1);
    expect(pages?.pages[0]?.messages[0]).toMatchObject({
      id: "msg-sent",
      client_id: "reply-client-1",
      direction: "outgoing",
      text: "my reply",
    });
    const row = client.getQueryData<ChatRow[]>(queryKeys.chats)![0]!;
    expect(row.last_message?.id).toBe("msg-sent");
    expect(row.chat.last_message_preview).toBe("my reply");
    expect(row.chat.unread_count).toBe(2);
  });

  it("is idempotent with the later websocket echo and creates a row if missing", async () => {
    await cacheSentNotificationMessage(sent, {
      chatId: "chat-1",
      clientId: "reply-client-1",
      title: "Team",
    });
    await cacheSentNotificationMessage(
      canonical({
        ...sent,
        client_id: "reply-client-1",
        text: "my reply",
      }),
      { chatId: "chat-1", clientId: "reply-client-1", title: "Team" },
    );
    const pages = readMessagePages(client.getQueryData(queryKeys.messages("chat-1")));
    expect(pages?.pages[0]?.messages).toHaveLength(1);
    expect(pages?.pages[0]?.has_more).toBe(true);
    expect(pages?.pages[0]?.next_cursor).toBe("msg-sent");
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.chat.title).toBe("Team");
    expect(rows[0]?.chat.unread_count).toBe(0);
  });

  it("ignores malformed send responses", async () => {
    expect(await cacheSentNotificationMessage(null)).toBe(false);
    expect(
      await cacheSentNotificationMessage({ ...sent, id: "" } as BetaMessage),
    ).toBe(false);
  });
});

describe("notification avatar seeding and fallback", () => {
  const base = "https://ppipac.test";
  const signedChat = `${base}/api/v1/notify/avatar/user-1/chat-1/token-a?v=chatv1`;
  const signedSender =
    `${base}/api/v1/notify/sender/user-1/chat-1/` +
    `616e6e6140732e77686174736170702e6e6574/token-b?v=annav2`;
  const canonicalChat = `${base}/api/v1/chats/chat-1/avatar?v=chatv1`;
  const canonicalSender =
    `${base}/api/v1/chats/chat-1/senders/anna%40s.whatsapp.net/avatar?v=annav2`;

  it("normalizes signed notify avatar URLs in payloads and accepts aliases", () => {
    const data = normalizeNotificationPayload(
      basePayload({
        sender_avatar: signedSender,
        avatar: signedChat,
      }),
    );
    expect(data?.senderAvatar).toBe(canonicalSender);
    expect(data?.avatar).toBe(canonicalChat);

    const camel = normalizeNotificationPayload(
      basePayload({
        sender_avatar: undefined,
        senderAvatar: signedSender,
        avatar: undefined,
        chat_avatar: signedChat,
      }),
    );
    expect(camel?.senderAvatar).toBe(canonicalSender);
    expect(camel?.avatar).toBe(canonicalChat);
  });

  it("uses the chat photo for a direct sender row but never for a group row", () => {
    const direct = buildNotificationMessage(
      basePayload({
        is_group: "false",
        avatar: signedChat,
        sender_avatar: undefined,
      }),
    );
    expect(direct?.sender_avatar).toBe(canonicalChat);

    const group = buildNotificationMessage(
      basePayload({
        is_group: "true",
        avatar: signedChat,
        sender_avatar: undefined,
      }),
    );
    expect(group?.sender_avatar).toBeNull();
  });

  it("resolves sender fallback order and keeps the group composite off sender rows", () => {
    const input = {
      chatId: "chat-1",
      senderId: "anna@s.whatsapp.net",
      isGroup: true,
      source: "whatsapp" as const,
      apiBaseUrl: base,
    };
    expect(
      resolveNotificationAvatars({
        ...input,
        senderAvatar: signedSender,
        participantAvatar: "https://participant.test/photo",
        contactAvatar: "https://contact.test/photo",
        cachedSenderAvatar: "https://cached.test/photo",
        avatar: signedChat,
      }).senderAvatar,
    ).toBe(canonicalSender);

    expect(
      resolveNotificationAvatars({
        ...input,
        participantAvatar: "https://participant.test/photo",
        contactAvatar: "https://contact.test/photo",
        cachedSenderAvatar: "https://cached.test/photo",
      }).senderAvatar,
    ).toBe("https://participant.test/photo");

    expect(
      resolveNotificationAvatars({
        ...input,
        contactAvatar: "https://contact.test/photo",
      }).senderAvatar,
    ).toBe("https://contact.test/photo");

    expect(resolveNotificationAvatars(input).senderAvatar).toBe(
      `${base}/api/v1/chats/chat-1/senders/anna%40s.whatsapp.net/avatar`,
    );

    expect(
      resolveNotificationAvatars({
        ...input,
        source: "telegram",
        cachedSenderAvatar: "https://cached.test/photo",
      }).senderAvatar,
    ).toBe("https://cached.test/photo");

    expect(
      resolveNotificationAvatars({
        ...input,
        source: "telegram",
        avatar: "https://chat.test/photo",
      }).senderAvatar,
    ).toBeNull();
    expect(
      resolveNotificationAvatars({
        ...input,
        isGroup: false,
        source: "telegram",
        avatar: "https://chat.test/photo",
      }).senderAvatar,
    ).toBe("https://chat.test/photo");
  });

  it("seeds canonical avatar routes when the push omits sender_avatar", async () => {
    await seedFromNotificationPayloads(
      [
        basePayload({
          sender_avatar: undefined,
          avatar: undefined,
          sender_id: "anna@s.whatsapp.net",
        }),
      ],
      { activeChatId: null, apiBaseUrl: base },
    );
    const pages = readMessagePages(
      client.getQueryData(queryKeys.messages("chat-1")),
    );
    expect(pages?.pages[0]?.messages[0]?.sender_avatar).toBe(
      `${base}/api/v1/chats/chat-1/senders/anna%40s.whatsapp.net/avatar`,
    );
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows[0]?.chat.avatar_url).toBe(
      `${base}/api/v1/chats/chat-1/avatar`,
    );
  });

  it("resolves a missing sender avatar from cached contacts", async () => {
    client.setQueryData(queryKeys.contacts, [
      {
        id: "anna@s.whatsapp.net",
        name: "Anna",
        avatar_url: "https://contact.test/anna",
        alias_ids: [],
      },
    ]);
    await seedFromNotificationPayloads(
      [
        basePayload({
          sender_avatar: undefined,
          sender_id: "anna@s.whatsapp.net",
        }),
      ],
      { activeChatId: null, apiBaseUrl: base },
    );
    const pages = readMessagePages(
      client.getQueryData(queryKeys.messages("chat-1")),
    );
    expect(pages?.pages[0]?.messages[0]?.sender_avatar).toBe(
      "https://contact.test/anna",
    );
  });

  it("fills missing avatars on an existing canonical message and last-good fallback", async () => {
    const server = canonical({
      sender_avatar: null,
      raw_metadata: null,
    });
    client.setQueryData(queryKeys.messages("chat-1"), {
      pages: [{ messages: [server], has_more: false, next_cursor: null }],
      pageParams: [null],
    });
    client.setQueryData(queryKeys.chats, [
      chatRow({ id: "chat-1", avatar_url: null }, server),
    ]);

    await seedFromNotificationPayloads(
      [
        basePayload({
          sender_avatar: signedSender,
          avatar: signedChat,
        }),
      ],
      { activeChatId: null },
    );

    const pages = readMessagePages(
      client.getQueryData(queryKeys.messages("chat-1")),
    );
    expect(pages?.pages[0]?.messages[0]).toMatchObject({
      id: server.id,
      sender_name: "Anna",
      sender_avatar: canonicalSender,
      text: "see you at six",
    });
    const rows = client.getQueryData<ChatRow[]>(queryKeys.chats)!;
    expect(rows[0]?.chat.avatar_url).toBe(canonicalChat);
    expect(rows[0]?.last_message?.sender_avatar).toBe(canonicalSender);

    // A different message from the same sender without an avatar reuses the
    // last-good photo already cached for that sender.
    await seedFromNotificationPayloads(
      [
        basePayload({
          message_id: "22222222-2222-4222-8222-222222222222",
          timestamp: "1765000100000",
          sender_avatar: undefined,
          avatar: undefined,
          source: "telegram",
        }),
      ],
      { activeChatId: null, apiBaseUrl: base },
    );
    const after = readMessagePages(
      client.getQueryData(queryKeys.messages("chat-1")),
    );
    const newest = after?.pages[0]?.messages.find(
      (item) => item.id === "22222222-2222-4222-8222-222222222222",
    );
    expect(newest?.sender_avatar).toBe(canonicalSender);
  });

  it("keeps the notification avatar over a blank canonical echo", () => {
    const seed = buildNotificationMessage(
      basePayload({ sender_avatar: signedSender }),
    )!;
    const pages: MessagePages = {
      pages: [{ messages: [seed], has_more: false, next_cursor: null }],
      pageParams: [null],
    };
    const blank = canonical({
      id: seed.id,
      sender_avatar: "",
      raw_metadata: null,
    });
    const next = insertMessage(pages, blank);
    expect(next.pages[0]?.messages[0]?.sender_avatar).toBe(canonicalSender);
    const deduped = dedupeMessages([seed, blank]);
    expect(deduped[0]?.sender_avatar).toBe(canonicalSender);
  });
});

describe("pure applyNotificationSeedToClient", () => {
  it("skips records without a resolvable chat id and reports them", () => {
    const result = applyNotificationSeedToClient(
      client,
      [{ route: "updates" }, { chat_id: "chat-1", text: "hi", timestamp: "1765000000000" }],
      { now: 1_765_000_000_000 },
    );
    expect(result.skipped).toBe(1);
    expect(result.chatIds).toEqual(["chat-1"]);
  });
});

describe("legacy system placeholder payloads", () => {
  it("keeps kind and text so the renderer can filter without deleting cache", () => {
    const normalized = normalizeNotificationPayload(
      basePayload({
        kind: "system",
        body: "Chat updated.",
        text: "Chat updated.",
      }),
    );
    expect(normalized).toMatchObject({
      kind: "system",
      text: "Chat updated.",
      body: "Chat updated.",
    });
  });
});
