import { describe, expect, it } from "vitest";

import {
  SNAP_CONTENT_TYPES,
  buildMessagePayload,
  classifyMessage,
  parseSnapshot,
  type RawSnapConversation,
  type RawSnapMessage,
} from "../src/mapper.js";
import { directoryFromSnapshot } from "../src/snapchat/session.js";

function message(overrides: Partial<RawSnapMessage> = {}): RawSnapMessage {
  return {
    id: "100",
    senderId: "friend-1",
    senderName: "Alice",
    createdAt: 1_700_000_000_000,
    contentType: 2,
    text: "hi",
    hasMedia: false,
    remoteMediaCount: 0,
    quotedId: "",
    quotedSenderId: "",
    ...overrides,
  };
}

function conversation(overrides: Partial<RawSnapConversation> = {}): RawSnapConversation {
  return {
    id: "conv-1",
    title: "Alice",
    kind: "direct",
    participants: [
      { id: "self-1", name: "Me", username: "me" },
      { id: "friend-1", name: "Alice", username: "alice" },
    ],
    messages: [],
    lastAt: 0,
    ...overrides,
  };
}

describe("snapshot parsing", () => {
  it("parses valid snapshots and drops malformed entries", () => {
    const snapshot = parseSnapshot({
      ok: true,
      userId: "self-1",
      conversations: [
        {
          id: "conv-1",
          title: "Alice",
          kind: "direct",
          participants: [{ id: "friend-1", name: "Alice", username: "alice" }],
          messages: [
            { id: "m1", senderId: "friend-1", createdAt: 123, contentType: 2, text: "hi" },
            { noId: true },
          ],
        },
        { title: "missing id" },
      ],
    });
    expect(snapshot.ok).toBe(true);
    expect(snapshot.userId).toBe("self-1");
    expect(snapshot.conversations).toHaveLength(1);
    expect(snapshot.conversations[0]?.messages).toHaveLength(1);
    expect(snapshot.conversations[0]?.messages[0]).toMatchObject({
      id: "m1",
      text: "hi",
      hasMedia: false,
    });
  });

  it("maps invalid snapshots to a safe failure object", () => {
    expect(parseSnapshot(null)).toEqual({
      ok: false,
      reason: "invalid_snapshot",
      userId: "",
      conversations: [],
    });
    expect(parseSnapshot({ ok: false, reason: "store_missing" })).toMatchObject({
      ok: false,
      reason: "store_missing",
    });
  });
});

describe("content type mapping", () => {
  it("maps text chat messages to text", () => {
    expect(classifyMessage(message())).toMatchObject({
      action: "text",
      kind: "text",
      text: "hi",
      viewOnce: false,
      placeholder: false,
    });
  });

  it("maps snap with media to view-once media", () => {
    expect(
      classifyMessage(
        message({
          contentType: SNAP_CONTENT_TYPES.SNAP,
          text: "",
          hasMedia: true,
          remoteMediaCount: 1,
        }),
      ),
    ).toEqual({
      action: "media",
      contentType: 1,
      viewOnce: true,
      placeholderText: expect.stringContaining("Snap"),
    });
  });

  it("maps payload-less mobile snaps to a placeholder with metadata", () => {
    const mapped = classifyMessage(
      message({
        contentType: SNAP_CONTENT_TYPES.SNAP,
        text: "",
        hasMedia: false,
      }),
    );
    expect(mapped).toMatchObject({
      action: "text",
      kind: "text",
      viewOnce: true,
      placeholder: true,
      placeholderReason: "payload_less",
    });
    if (mapped.action === "text") expect(mapped.text).toContain("Snap");
  });

  it("maps saved chat media (external media) to non-view-once media", () => {
    expect(
      classifyMessage(
        message({
          contentType: SNAP_CONTENT_TYPES.EXTERNAL_MEDIA,
          text: "",
          hasMedia: true,
          remoteMediaCount: 1,
        }),
      ),
    ).toMatchObject({
      action: "media",
      viewOnce: false,
    });
    expect(
      classifyMessage(
        message({
          contentType: SNAP_CONTENT_TYPES.EXTERNAL_MEDIA,
          text: "",
          hasMedia: false,
        }),
      ),
    ).toMatchObject({
      action: "text",
      placeholder: true,
      placeholderReason: "payload_less",
      viewOnce: false,
    });
  });

  it("maps chat content with media but no text to media", () => {
    expect(
      classifyMessage(
        message({
          contentType: SNAP_CONTENT_TYPES.CHAT,
          text: "",
          hasMedia: true,
        }),
      ),
    ).toMatchObject({ action: "media", viewOnce: false });
    expect(
      classifyMessage(
        message({
          contentType: SNAP_CONTENT_TYPES.CHAT,
          text: "",
          hasMedia: false,
        }),
      ),
    ).toMatchObject({
      action: "text",
      kind: "system",
      placeholderReason: "empty_message",
    });
  });

  it("maps share/note/sticker/status/location/unknown content types", () => {
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.SHARE, text: "", hasMedia: false }),
      ),
    ).toMatchObject({ action: "text", kind: "text", text: "[Shared content]" });
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.NOTE, text: "note text" }),
      ),
    ).toMatchObject({ action: "text", text: "note text" });
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.STICKER, text: "", hasMedia: false }),
      ),
    ).toMatchObject({ action: "text", text: "[Sticker]" });
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.STICKER, text: "", hasMedia: true }),
      ),
    ).toMatchObject({ action: "media", viewOnce: false });
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.STATUS, text: "", hasMedia: false }),
      ),
    ).toMatchObject({ action: "text", kind: "system" });
    expect(
      classifyMessage(
        message({ contentType: SNAP_CONTENT_TYPES.LOCATION, text: "", hasMedia: false }),
      ),
    ).toMatchObject({ action: "text", text: "[Location]" });
    expect(
      classifyMessage(message({ contentType: 99, text: "", hasMedia: false })),
    ).toMatchObject({ action: "text", kind: "system" });
  });
});

describe("message payload building", () => {
  it("builds a direct incoming message with reply and view_once", () => {
    const payload = buildMessagePayload({
      conversation: conversation(),
      message: message({ quotedId: "99" }),
      selfId: "self-1",
      kind: "image",
      text: null,
      media: {
        id: "media-1",
        kind: "image",
        mime_type: "image/jpeg",
        file_name: "image.jpg",
        size_bytes: 4,
        width: null,
        height: null,
        duration_ms: null,
        thumbnail_available: false,
      },
      viewOnce: true,
      historical: false,
      status: null,
      extraMetadata: { decrypted: true },
    });
    expect(payload.chat).toEqual({ remote_id: "conv-1", title: "Alice", kind: "direct" });
    expect(payload.message).toMatchObject({
      remote_id: "100",
      sender_remote_id: "friend-1",
      sender_name: "Alice",
      direction: "incoming",
      kind: "image",
      text: null,
      view_once: true,
      reply_to_remote_id: "99",
      media: { id: "media-1" },
    });
    expect(payload.message.timestamp).toBe(new Date(1_700_000_000_000).toISOString());
    expect(payload.raw_metadata).toMatchObject({
      snapchat: { content_type: 2, decrypted: true },
    });
  });

  it("marks own messages outgoing and group chats as group", () => {
    const payload = buildMessagePayload({
      conversation: conversation({
        kind: "group",
        title: "Group",
        participants: [
          { id: "self-1", name: "Me", username: "me" },
          { id: "friend-1", name: "Alice", username: "alice" },
          { id: "friend-2", name: "Bob", username: "bob" },
        ],
      }),
      message: message({ senderId: "self-1", senderName: "" }),
      selfId: "self-1",
      kind: "text",
      text: "mine",
      media: null,
      viewOnce: false,
      historical: true,
      status: "sent",
    });
    expect(payload.chat.kind).toBe("group");
    expect(payload.message.direction).toBe("outgoing");
    expect(payload.message.sender_name).toBe("Me");
    expect(payload.message.status).toBe("sent");
    expect(payload.message.media).toBeNull();
  });
});

describe("directory search from snapshot", () => {
  const snapshot = {
    ok: true,
    reason: "",
    userId: "self-1",
    conversations: [
      conversation({ id: "conv-1", title: "Alice", lastAt: 1 }),
      conversation({
        id: "conv-2",
        title: "Bob",
        participants: [
          { id: "self-1", name: "Me", username: "me" },
          { id: "friend-2", name: "Bob", username: "bobby" },
        ],
        lastAt: 2,
      }),
    ],
  };

  it("matches names/usernames and keeps existing chat targets", () => {
    const byName = directoryFromSnapshot(snapshot, "ali", 10);
    expect(byName).toHaveLength(1);
    expect(byName[0]).toMatchObject({
      remote_id: "conv-1",
      user_id: "friend-1",
      title: "Alice",
      username: "alice",
      existing_chat: true,
    });
    const byUsername = directoryFromSnapshot(snapshot, "BOBBY", 10);
    expect(byUsername[0]).toMatchObject({ remote_id: "conv-2", user_id: "friend-2" });
  });

  it("honours limit and empty queries", () => {
    expect(directoryFromSnapshot(snapshot, "", 10)).toEqual([]);
    expect(directoryFromSnapshot(snapshot, "a", 1)).toHaveLength(1);
  });
});
