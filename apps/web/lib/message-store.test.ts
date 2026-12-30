import { describe, expect, it } from "vitest";
import type { Message } from "@ppipac/contracts";

import {
  applyDeleted,
  applyReceipt,
  isOptimisticId,
  markOptimisticFailed,
  markOptimisticPending,
  mergeOlderMessages,
  removeMessage,
  replaceOptimistic,
  sortMessages,
  upsertMessage,
  withoutDeletedChats,
} from "@/lib/message-store";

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
