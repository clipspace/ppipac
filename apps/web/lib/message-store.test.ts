import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Chat, Message } from "@ppipac/contracts";

import {
  applyDeleted,
  applyReceipt,
  cacheChats,
  cacheMessages,
  canonicalHealSignature,
  emptyChatCache,
  healStaleHead,
  isHeadStale,
  isOptimisticId,
  loadChatCache,
  markOptimisticFailed,
  markOptimisticPending,
  MAX_CACHED_MESSAGES_PER_CHAT,
  mergeCachedChats,
  mergeCachedMessages,
  mergeOlderMessages,
  mergeServerMessages,
  normalizeChatCache,
  purgeChatCache,
  removeMessage,
  replaceOptimistic,
  saveChatCache,
  sanitizeMessageForCache,
  sortMessages,
  staleHeadDedupeKey,
  upsertMessage,
  withoutDeletedChats,
} from "@/lib/message-store";
import {
  markServerCheckPending,
  readServerCheckPending,
  readStoredSession,
  rememberReturnTo,
  consumeReturnTo,
  writeStoredSession,
} from "@/lib/storage";

export function message(overrides: Partial<Message> = {}): Message {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    chat_id: "10000000-0000-4000-8000-000000000001",
    sender_id: "20000000-0000-4000-8000-000000000001",
    direction: "incoming",
    kind: "text",
    text: "Hello",
    media: null,
    timestamp: "2026-12-02T12:00:00.000Z",
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "sent",
    raw_metadata: null,
    ...overrides,
  };
}

describe("message store", () => {
  it("sorts oldest first and keeps insertion stable by id", () => {
    const late = message({ id: "b", timestamp: "2026-12-02T12:02:00.000Z" });
    const early = message({ id: "c", timestamp: "2026-12-02T12:00:00.000Z" });
    const mid = message({ id: "a", timestamp: "2026-12-02T12:01:00.000Z" });
    expect(sortMessages([late, early, mid]).map((item) => item.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
  });

  it("upserts by id instead of duplicating", () => {
    const first = message();
    const edited = { ...first, text: "Edited", edited_at: new Date().toISOString() };
    const result = upsertMessage([first], edited);
    expect(result).toHaveLength(1);
    expect(result[0]?.text).toBe("Edited");
  });

  it("replaces an optimistic row and drops it if the server row already arrived", () => {
    const temp = message({ id: "local:abc", status: "pending" });
    const saved = message({ id: "saved" });
    expect(replaceOptimistic([temp], "local:abc", saved).map((item) => item.id)).toEqual([
      "saved",
    ]);
    expect(
      replaceOptimistic([temp, saved], "local:abc", saved).map((item) => item.id),
    ).toEqual(["saved"]);
  });

  it("preserves the hydrated reply preview across store operations", () => {
    const reply = {
      id: "30000000-0000-4000-8000-000000000001",
      direction: "incoming" as const,
      sender_name: "Alice",
      text: "Original",
      deleted: false,
      created_at: "2026-12-02T11:00:00.000Z",
    };
    const first = message({ id: "reply-1", reply });
    expect(upsertMessage([], first)[0]?.reply).toEqual(reply);
    const temp = message({ id: "local:reply", reply });
    const saved = message({ id: "reply-1", reply });
    expect(replaceOptimistic([temp], "local:reply", saved)[0]?.reply).toEqual(reply);
    expect(
      mergeOlderMessages([first], [message({ id: "older" }), saved])[0]?.reply,
    ).toBeUndefined();
    expect(mergeOlderMessages([first], [saved, first])[0]?.reply).toEqual(reply);
  });

  it("marks optimistic rows failed, pending, and removable", () => {
    const temp = message({ id: "local:abc", status: "pending" });
    expect(markOptimisticFailed([temp], temp.id)[0]?.status).toBe("failed");
    expect(markOptimisticPending([temp], temp.id)[0]?.status).toBe("pending");
    expect(removeMessage([temp], temp.id)).toHaveLength(0);
    expect(isOptimisticId(temp.id)).toBe(true);
  });

  it("applies a soft delete and hides the content", () => {
    const result = applyDeleted([message({ deleted: false, text: "secret" })], {
      message_id: "00000000-0000-4000-8000-000000000001",
      chat_id: "10000000-0000-4000-8000-000000000001",
      deleted_at: "2026-12-02T13:00:00.000Z",
      deleted_reason: "deleted_for_everyone",
    });
    expect(result[0]).toMatchObject({
      deleted: true,
      text: null,
      media: null,
      deleted_reason: "deleted_for_everyone",
    });
  });

  it("upgrades receipt status but never downgrades", () => {
    const read = message({ id: "read", status: "read" });
    const pending = message({ id: "pending", status: "pending" });
    const sent = message({ id: "sent", status: "sent" });

    const afterDowngrade = applyReceipt([read], ["read"], "delivered");
    expect(afterDowngrade[0]?.status).toBe("read");

    const afterUpgrade = applyReceipt([pending, sent], ["pending", "sent"], "delivered");
    expect(afterUpgrade.map((item) => item.status)).toEqual(["delivered", "delivered"]);
  });

  it("lets a rejection override a tick and recovers on a real ack", () => {
    const read = message({ id: "read", status: "read" });
    expect(applyReceipt([read], ["read"], "failed")[0]?.status).toBe("failed");

    // A resend that WhatsApp accepted recovers the bubble.
    const failed = message({ id: "failed", status: "failed" });
    expect(applyReceipt([failed], ["failed"], "delivered")[0]?.status).toBe("delivered");
  });

  it("keeps the local caption on a failed split media row", () => {
    const mediaRef = {
      id: "media-1",
      kind: "image" as const,
      file_name: "photo.jpg",
      mime_type: "image/jpeg",
      size_bytes: 10,
      width: 1,
      height: 1,
      duration_ms: null,
      thumbnail_available: false,
    };
    const temp = message({
      id: "local:1",
      client_id: "cid-fail",
      text: "caption text",
      media: mediaRef,
      status: "pending",
    });
    const failed = message({
      id: "server-fail",
      client_id: "cid-fail",
      kind: "image",
      text: null,
      media: mediaRef,
      status: "failed",
      raw_metadata: {
        media_group_id: "g1",
        media_group_role: "media",
      },
    });
    const replaced = replaceOptimistic([temp], temp.id, failed);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]?.text).toBe("caption text");
    expect(replaced[0]?.status).toBe("failed");
    const upserted = upsertMessage([temp], failed);
    expect(upserted[0]?.text).toBe("caption text");
  });

  it("reconciles optimistic rows by client_id", () => {
    const temp = message({
      id: "local:abc",
      client_id: "client-1",
      status: "pending",
    });
    const saved = message({ id: "saved", client_id: "client-1", status: "sent" });
    expect(upsertMessage([temp], saved).map((item) => item.id)).toEqual(["saved"]);
    expect(
      replaceOptimistic([temp], "local:abc", saved).map((item) => item.id),
    ).toEqual(["saved"]);
  });

  it("replaces a 201 failed server row with a later sent row by client_id", () => {
    const failed = message({
      id: "server-failed",
      client_id: "client-1",
      status: "failed",
    });
    const optimistic = message({
      id: "local:abc",
      client_id: "client-1",
      status: "pending",
    });
    const sent = message({
      id: "server-sent",
      client_id: "client-1",
      status: "sent",
    });
    expect(
      replaceOptimistic([optimistic, failed], "local:abc", sent).map(
        (item) => item.id,
      ),
    ).toEqual(["server-sent"]);
  });

  it("updates a same-id 201 failed row to sent instead of keeping stale data", () => {
    const failed = message({
      id: "server-x",
      client_id: "client-1",
      status: "failed",
      text: "hello",
      raw_metadata: {
        send_error: { code: "bridge_unavailable", message: "down", at: "x" },
      },
    });
    const sent = message({
      id: "server-x",
      client_id: "client-1",
      status: "sent",
      text: "hello updated",
      raw_metadata: null,
    });
    // The temporary id was already replaced by the 201 failed server row.
    const replaced = replaceOptimistic([failed], "local:gone", sent);
    expect(replaced).toHaveLength(1);
    expect(replaced[0]).toMatchObject({
      id: "server-x",
      status: "sent",
      text: "hello updated",
      raw_metadata: null,
    });
  });

  it("drops tombstoned chats from the inbox", () => {
    const chats = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(withoutDeletedChats(chats, ["b", "c"]).map((chat) => chat.id)).toEqual([
      "a",
    ]);
    expect(withoutDeletedChats(chats, [])).toBe(chats);
    expect(withoutDeletedChats(chats, undefined)).toBe(chats);
  });

  it("merges an older page without overwriting loaded messages", () => {
    const existing = message({ id: "new", timestamp: "2026-12-02T12:05:00.000Z", text: "new" });
    const duplicate = message({
      id: "new",
      timestamp: "2026-12-02T12:05:00.000Z",
      text: "stale",
    });
    const older = message({ id: "old", timestamp: "2026-12-02T11:55:00.000Z" });
    const merged = mergeOlderMessages([existing], [duplicate, older]);
    expect(merged.map((item) => item.id)).toEqual(["old", "new"]);
    expect(merged[1]?.text).toBe("new");
  });
});

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    title: "Chat",
    kind: "direct",
    avatar_url: null,
    last_message_at: "2026-12-02T12:00:00.000Z",
    unread_count: 0,
    archived: false,
    muted: false,
    source: "local",
    last_message_preview: "Hello",
    ...overrides,
  } as Chat;
}

describe("offline chat cache", () => {
  const backing = new Map<string, string>();
  let failWrites = false;
  const key = new Uint8Array(32).fill(5);
  const otherKey = new Uint8Array(32).fill(6);

  beforeEach(() => {
    backing.clear();
    failWrites = false;
    const storage = {
      get length() {
        return backing.size;
      },
      key(index: number) {
        return [...backing.keys()][index] ?? null;
      },
      getItem(keyName: string) {
        return backing.get(keyName) ?? null;
      },
      setItem(keyName: string, value: string) {
        if (failWrites) throw new Error("QuotaExceededError");
        backing.set(keyName, value);
      },
      removeItem(keyName: string) {
        backing.delete(keyName);
      },
    };
    Object.defineProperty(globalThis, "window", {
      value: {
        localStorage: storage,
        sessionStorage: storage,
      },
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(globalThis, "window");
  });

  it("persists a sealed cache that is unreadable while locked or with another key", () => {
    const snapshot = {
      ...emptyChatCache(1000),
      chats: [chat()],
      messagesByChat: { [chat().id]: [message()] },
    };
    expect(saveChatCache("user-1", snapshot, key, 2000)).toBe(true);

    const stored = [...backing.values()].join("");
    expect(stored).not.toContain("Hello");
    expect(stored).not.toContain("Chat");

    const loaded = loadChatCache("user-1", key);
    expect(loaded?.chats[0]?.title).toBe("Chat");
    expect(loaded?.messagesByChat[chat().id]?.[0]?.text).toBe("Hello");
    expect(loaded?.savedAt).toBe(2000);

    // Locked vault has no DEK, another key/user does not open it either.
    expect(loadChatCache("user-1", null)).toBeNull();
    expect(loadChatCache("user-1", otherKey)).toBeNull();
    expect(loadChatCache("user-2", key)).toBeNull();
  });

  it("stores plain accounts without a key and purges per user or globally", () => {
    const snapshot = {
      ...emptyChatCache(1000),
      chats: [chat()],
      messagesByChat: { [chat().id]: [message()] },
    };
    expect(saveChatCache("plain-user", snapshot, null, 1500, "plain")).toBe(true);
    const loaded = loadChatCache("plain-user", null, "plain");
    expect(loaded?.messagesByChat[chat().id]?.[0]?.text).toBe("Hello");

    saveChatCache("user-2", snapshot, key, 1500, "encrypted");
    purgeChatCache("plain-user");
    expect(loadChatCache("plain-user", null, "plain")).toBeNull();
    expect(loadChatCache("user-2", key, "encrypted")).not.toBeNull();
    purgeChatCache();
    expect(loadChatCache("user-2", key, "encrypted")).toBeNull();
  });

  it("rejects a forged plaintext downgrade for encrypted accounts and mode mismatches", () => {
    const snapshot = {
      ...emptyChatCache(1000),
      chats: [chat({ title: "Forged" })],
    };
    saveChatCache("encrypted-user", snapshot, key, 2000, "encrypted");
    backing.set(
      "ppipac.chatCache.v1.encrypted-user",
      JSON.stringify({
        version: 1,
        savedAt: 2000,
        encrypted: false,
        data: JSON.stringify(snapshot),
      }),
    );
    expect(loadChatCache("encrypted-user", key, "encrypted")).toBeNull();
    expect(loadChatCache("encrypted-user", null, "encrypted")).toBeNull();
    // A read without an explicit account mode rejects plaintext.
    expect(loadChatCache("encrypted-user", null)).toBeNull();
    saveChatCache("plain-mode-user", snapshot, null, 2000, "plain");
    expect(loadChatCache("plain-mode-user", null, "encrypted")).toBeNull();
    expect(loadChatCache("plain-mode-user", key, "encrypted")).toBeNull();
    expect(saveChatCache("encrypted-user", snapshot, null, 2000, "encrypted")).toBe(
      false,
    );
    expect(saveChatCache("plain-user", snapshot, key, 2000, "plain")).toBe(false);
  });

  it("keeps only same-origin relative return paths", () => {
    rememberReturnTo("/app/chat/abc?message=m#top");
    expect(consumeReturnTo()).toBe("/app/chat/abc?message=m#top");
    rememberReturnTo("/\\evil.com");
    expect(consumeReturnTo()).toBeNull();
    rememberReturnTo("//evil.com/path");
    expect(consumeReturnTo()).toBeNull();
    rememberReturnTo("/app\n/evil");
    expect(consumeReturnTo()).toBeNull();
    window.sessionStorage.setItem("ppipac.returnTo.v1", "/\\evil.com");
    expect(consumeReturnTo()).toBeNull();
  });

  it("only hydrates from cache offline; an authoritative empty server list wins", () => {
    const cached = [chat({ id: "c1", title: "Cached" })];
    expect(mergeCachedChats(cached, [])).toEqual([]);
    const fresh = [chat({ id: "c2", title: "Fresh" })];
    expect(mergeCachedChats(cached, fresh).map((item) => item.id)).toEqual(["c2"]);
  });

  it("keeps an in-memory copy when localStorage writes fail and drops corrupt JSON", () => {
    const snapshot = { ...emptyChatCache(1000), chats: [chat()] };
    failWrites = true;
    expect(saveChatCache("user-1", snapshot, key, 2000)).toBe(false);
    const loaded = loadChatCache("user-1", key);
    expect(loaded?.chats[0]?.id).toBe(chat().id);

    backing.set("ppipac.chatCache.v1.user-3", "{not json");
    expect(loadChatCache("user-3", key)).toBeNull();
  });

  it("keeps placeholder heal detection across sealed cache hydration", () => {
    const placeholder = message({
      id: "m-placeholder",
      kind: "image",
      text: null,
      timestamp: "2026-12-02T12:00:00.000Z",
      media: {
        id: "",
        kind: "image",
      } as unknown as Message["media"],
      raw_metadata: { notification_media_placeholder: true },
    });
    const snapshot = {
      ...emptyChatCache(1000),
      chats: [chat()],
      messagesByChat: { [chat().id]: [placeholder] },
    };
    expect(saveChatCache("user-1", snapshot, key, 2000)).toBe(true);
    const loaded = loadChatCache("user-1", key);
    expect(
      isHeadStale(loaded?.messagesByChat[chat().id], {
        last_message_at: placeholder.timestamp,
      }),
    ).toBe(true);
    expect(loadChatCache("user-1", otherKey)).toBeNull();
    expect(loadChatCache("user-1", null)).toBeNull();
  });

  it("keeps system kind, text and activity metadata across cache and merge", () => {
    const cachedSystem = message({
      id: "system-activity",
      kind: "system",
      text: "Alice joined the group",
      raw_metadata: {
        platform: "instagram",
        activity_type: "member_joined",
        activity_actor_ids: ["7"],
        activity_target_ids: ["99"],
        huge_unknown_blob: "ignored",
        actor_name: "Alice",
      },
    });
    const sanitized = sanitizeMessageForCache(cachedSystem);
    expect(sanitized.kind).toBe("system");
    expect(sanitized.text).toBe("Alice joined the group");
    expect(sanitized.raw_metadata).toEqual({
      activity_type: "member_joined",
      activity_actor_ids: ["7"],
      activity_target_ids: ["99"],
      actor_name: "Alice",
    });

    const placeholder = message({
      id: "legacy-placeholder",
      kind: "system",
      text: "Chat updated.",
    });
    const merged = mergeCachedMessages([placeholder, cachedSystem], []);
    expect(merged.map((item) => item.id)).toEqual([
      "legacy-placeholder",
      "system-activity",
    ]);
    expect(merged[0]).toMatchObject({
      kind: "system",
      text: "Chat updated.",
      raw_metadata: null,
    });
    expect(merged[1]).toMatchObject({
      kind: "system",
      text: "Alice joined the group",
      raw_metadata: {
        activity_type: "member_joined",
        activity_actor_ids: ["7"],
        activity_target_ids: ["99"],
        actor_name: "Alice",
      },
    });

    const incoming = message({
      id: "system-activity",
      kind: "system",
      text: "Alice joined the group",
      raw_metadata: {
        activity_type: "member_joined",
        actor_name: "Alice",
        activity_actor_ids: ["7"],
      },
    });
    const refreshed = mergeCachedMessages([sanitized], [incoming]);
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0]?.raw_metadata).toMatchObject({
      activity_type: "member_joined",
      actor_name: "Alice",
    });
  });

  it("sanitizes and bounds cached messages and chats", () => {
    const raw = message({
      id: "m1",
      raw_metadata: {
        media_group_id: "g1",
        send_error: { code: "x", message: "y", at: "z" },
        huge_unknown_blob: "x".repeat(5000),
      },
    });
    const sanitized = sanitizeMessageForCache(raw);
    expect(sanitized.raw_metadata).toEqual({
      media_group_id: "g1",
      send_error: { code: "x", message: "y", at: "z" },
    });

    const many = Array.from({ length: MAX_CACHED_MESSAGES_PER_CHAT + 15 }, (_, i) =>
      message({
        id: `m-${String(i).padStart(3, "0")}`,
        chat_id: chat().id,
        timestamp: new Date(Date.UTC(2026, 11, 2, 12, 0, i)).toISOString(),
      }),
    );
    const snapshot = cacheMessages(
      cacheChats(emptyChatCache(1000), [chat()], 1000),
      chat().id,
      many,
      2000,
    );
    const cached = snapshot.messagesByChat[chat().id] ?? [];
    expect(cached).toHaveLength(MAX_CACHED_MESSAGES_PER_CHAT);
    expect(cached[0]?.id).toBe("m-015");
    expect(cached.at(-1)?.id).toBe("m-114");

    const normalized = normalizeChatCache({
      version: 1,
      savedAt: 5,
      chats: [{ id: "bad" }, chat()],
      messagesByChat: {
        [chat().id]: [
          message(),
          { id: "broken" },
          message({ id: "other-message", chat_id: "other" }),
        ],
      },
    });
    expect(normalized?.chats).toHaveLength(1);
    expect(normalized?.messagesByChat[chat().id]).toHaveLength(1);
    expect(normalizeChatCache({ version: 2, savedAt: 5 })).toBeNull();
  });

  it("merges fresh rows over cached ones while keeping optimistic and older history", () => {
    const older = message({ id: "older", timestamp: "2026-12-02T11:00:00.000Z" });
    const stale = message({
      id: "server-1",
      timestamp: "2026-12-02T12:00:00.000Z",
      text: "old text",
    });
    const pending = message({
      id: "local:1",
      client_id: "client-1",
      status: "pending",
      text: "queued",
      timestamp: "2026-12-02T12:01:00.000Z",
    });
    const saved = message({
      id: "server-2",
      client_id: "client-1",
      status: "sent",
      text: "queued",
      timestamp: "2026-12-02T12:01:00.000Z",
    });
    const edited = message({
      id: "server-1",
      timestamp: "2026-12-02T12:00:00.000Z",
      text: "new text",
    });
    const merged = mergeCachedMessages(
      [older, stale, pending],
      [edited, saved],
    );
    expect(merged.map((item) => item.id)).toEqual(["older", "server-1", "server-2"]);
    expect(merged.find((item) => item.id === "server-1")?.text).toBe("new text");
    expect(merged.some((item) => item.id === "local:1")).toBe(false);
  });

  it("detects a stale head and heals notification seeds and placeholder media", () => {
    const current = message({ id: "m2", timestamp: "2026-12-02T12:02:00.000Z" });
    expect(isHeadStale([message()], { last_message_at: current.timestamp })).toBe(true);
    expect(
      isHeadStale([current], { last_message_at: current.timestamp }),
    ).toBe(false);
    expect(isHeadStale([], { last_message_at: current.timestamp })).toBe(true);
    expect(isHeadStale(undefined, { last_message_at: current.timestamp })).toBe(false);
    expect(isHeadStale([current], { last_message: current, last_message_at: null })).toBe(
      false,
    );

    const seeded = message({
      id: "m2",
      timestamp: current.timestamp,
      raw_metadata: { notification_seed: true },
    });
    expect(isHeadStale([seeded], { last_message_at: current.timestamp })).toBe(true);
    const placeholder = message({
      id: "m2",
      timestamp: current.timestamp,
      media: {
        id: "",
        kind: "image",
      } as unknown as Message["media"],
    });
    expect(isHeadStale([placeholder], { last_message_at: current.timestamp })).toBe(
      true,
    );

    const canonical = message({
      id: "m2",
      timestamp: current.timestamp,
      media: {
        id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
        kind: "image",
      } as unknown as Message["media"],
    });
    const healed = healStaleHead([seeded], [canonical]);
    expect(healed.find((item) => item.id === "m2")?.media?.id).toBe(
      "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
    );
    expect(
      isHeadStale(healed, { last_message_at: current.timestamp }),
    ).toBe(false);
  });

  it("scans every cached row for placeholder/seed rows behind a newer canonical row", () => {
    const newer = message({
      id: "m-new",
      timestamp: "2026-12-02T12:05:00.000Z",
      text: "newer text",
    });
    const olderPlaceholder = message({
      id: "m-old",
      timestamp: "2026-12-02T12:00:00.000Z",
      kind: "image",
      text: null,
      media: {
        id: "",
        kind: "image",
      } as unknown as Message["media"],
      raw_metadata: { notification_media_placeholder: true },
    });
    const chatRow = { last_message_at: newer.timestamp };
    expect(isHeadStale([olderPlaceholder, newer], chatRow)).toBe(true);
    expect(
      isHeadStale([olderPlaceholder, newer], {
        last_message: newer,
        last_message_at: newer.timestamp,
      }),
    ).toBe(true);

    const sameTimestampPlaceholder = message({
      ...olderPlaceholder,
      timestamp: newer.timestamp,
      media: {
        id: "notification-media:11111111-1111-4111-8111-111111111111",
        kind: "image",
      } as unknown as Message["media"],
    });
    expect(isHeadStale([newer, sameTimestampPlaceholder], chatRow)).toBe(true);

    const syntheticSeed = message({
      id: "notification:c1:1765477980000:abcd1234",
      timestamp: "2026-12-02T11:00:00.000Z",
      raw_metadata: {
        notification_seed: true,
        notification_synthetic_id: true,
      },
    });
    expect(isHeadStale([syntheticSeed, newer], chatRow)).toBe(true);
  });

  it("merges a canonical row over its seed and drops placeholder extras", () => {
    const seeded = message({
      id: "m2",
      kind: "image",
      text: null,
      timestamp: "2026-12-02T12:02:00.000Z",
      media: {
        id: "",
        kind: "image",
      } as unknown as Message["media"],
      raw_metadata: {
        notification_seed: true,
        notification_media_placeholder: true,
      },
    });
    const canonical = message({
      id: "m2",
      kind: "image",
      text: null,
      timestamp: "2026-12-02T12:02:00.000Z",
      media: {
        id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
        kind: "image",
      } as unknown as Message["media"],
      raw_metadata: null,
    });
    const healed = mergeCachedMessages([seeded], [canonical]);
    expect(healed).toHaveLength(1);
    expect(healed[0]?.media?.id).toBe("ca7d2498-2b3e-44ff-bea3-7f2950061c66");
    expect(healed[0]?.raw_metadata).toBeNull();
    expect(canonicalHealSignature(healed)).toBe("");
    expect(isHeadStale(healed, { last_message_at: canonical.timestamp })).toBe(
      false,
    );

    // A late seed echo can never regress the canonical media row.
    const regressed = mergeServerMessages(healed, [seeded]);
    expect(regressed).toHaveLength(1);
    expect(regressed[0]?.media?.id).toBe(
      "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
    );
    expect(regressed[0]?.raw_metadata).toBeNull();
  });

  it("replaces a synthetic notification seed with its content-matched canonical row", () => {
    const seeded = message({
      id: "notification:c1:1765477980000:abcd1234",
      kind: "image",
      text: null,
      timestamp: "2026-12-02T12:02:00.000Z",
      media: {
        id: "",
        kind: "image",
      } as unknown as Message["media"],
      raw_metadata: {
        notification_seed: true,
        notification_synthetic_id: true,
        notification_media_placeholder: true,
      },
    });
    const canonical = message({
      id: "server-m1",
      kind: "image",
      text: null,
      timestamp: "2026-12-02T12:02:00.000Z",
      media: {
        id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
        kind: "image",
      } as unknown as Message["media"],
    });
    const healed = mergeCachedMessages([seeded], [canonical]);
    expect(healed.map((item) => item.id)).toEqual(["server-m1"]);
    expect(healed[0]?.media?.id).toBe("ca7d2498-2b3e-44ff-bea3-7f2950061c66");
    expect(healed[0]?.raw_metadata).toBeNull();
    expect(isHeadStale(healed, { last_message_at: canonical.timestamp })).toBe(
      false,
    );
  });

  it("includes the canonical-heal signature in the stale-head dedupe key", () => {
    const canonical = message({
      id: "m2",
      kind: "image",
      timestamp: "2026-12-02T12:02:00.000Z",
      media: {
        id: "ca7d2498-2b3e-44ff-bea3-7f2950061c66",
        kind: "image",
      } as unknown as Message["media"],
    });
    const placeholder = message({
      ...canonical,
      media: { id: "", kind: "image" } as unknown as Message["media"],
      raw_metadata: { notification_media_placeholder: true },
    });
    const row = { last_message_at: canonical.timestamp };
    const staleKey = staleHeadDedupeKey("c1", [placeholder], row);
    const healedKey = staleHeadDedupeKey("c1", [canonical], row);
    expect(staleKey).not.toBe(healedKey);
    expect(staleKey).toContain(canonicalHealSignature([placeholder]));
    expect(healedKey).toContain(canonicalHealSignature([canonical]));
    expect(healedKey.endsWith(":")).toBe(true);
  });

  it("remembers the pending server unlock confirmation next to the session", () => {
    writeStoredSession({
      token: "tok",
      username: "alice",
      vault: null,
    });
    expect(readServerCheckPending()).toBe(false);
    markServerCheckPending(true);
    expect(readServerCheckPending()).toBe(true);
    expect(readStoredSession()?.serverCheckPending).toBe(true);
    markServerCheckPending(false);
    expect(readServerCheckPending()).toBe(false);
  });
});
