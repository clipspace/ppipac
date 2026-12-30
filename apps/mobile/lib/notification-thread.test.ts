import { beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
  native: null as unknown,
  dismiss: vi.fn(async () => {}),
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => hoisted.native,
}));

vi.mock("./push", () => ({
  dismissChatNotification: hoisted.dismiss,
}));

import {
  appendSentNotificationForMessage,
  clearChatNotification,
  resetSentNotificationDedupeForTests,
  sentNotificationDedupeKeys,
} from "./notification-thread";
import { resetReplyConfirmationForTests } from "./reply-confirmation";

beforeEach(() => {
  hoisted.native = null;
  hoisted.dismiss.mockClear();
  resetReplyConfirmationForTests();
  resetSentNotificationDedupeForTests();
});

describe("notification thread sent-message bridge", () => {
  it("appends a text send with client/message id and parsed timestamp", () => {
    const append = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, appendSentMessage: append };
    const result = appendSentNotificationForMessage(
      {
        id: "msg-1",
        chat_id: "chat-1",
        client_id: "cid-1",
        text: "  hello\n world ",
        kind: "text",
        timestamp: "2026-12-30T10:00:00.000Z",
      },
      { chatId: "chat-1" },
    );
    expect(result).toBe(true);
    expect(append).toHaveBeenCalledWith(
      "chat-1",
      "hello world",
      "cid-1",
      "msg-1",
      Date.parse("2026-12-30T10:00:00.000Z"),
    );
  });

  it("uses localized media labels for captionless media sends", () => {
    const append = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, appendSentMessage: append };
    expect(
      appendSentNotificationForMessage(
        {
          id: "msg-photo",
          chat_id: "chat-1",
          client_id: "cid-photo",
          text: null,
          kind: "image",
          media: { kind: "image" },
          timestamp: "2026-12-30T10:00:00.000Z",
        },
        { chatId: "chat-1" },
      ),
    ).toBe(true);
    expect(append).toHaveBeenLastCalledWith(
      "chat-1",
      "Photo",
      "cid-photo",
      "msg-photo",
      Date.parse("2026-12-30T10:00:00.000Z"),
    );
    expect(
      appendSentNotificationForMessage(
        {
          id: "msg-voice",
          chat_id: "chat-1",
          client_id: "cid-voice",
          text: null,
          kind: "voice",
          media: { kind: "audio", voice_note: true },
          timestamp: "2026-12-30T10:00:00.000Z",
        },
        { chatId: "chat-1" },
      ),
    ).toBe(true);
    expect(append).toHaveBeenLastCalledWith(
      "chat-1",
      "Voice note",
      "cid-voice",
      "msg-voice",
      Date.parse("2026-12-30T10:00:00.000Z"),
    );
  });

  it("dedupes retries/echoes by client id or message id before calling native", () => {
    const append = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, appendSentMessage: append };
    const message = {
      id: "msg-1",
      chat_id: "chat-1",
      client_id: "cid-1",
      text: "hi",
      kind: "text",
      timestamp: "2026-12-30T10:00:00.000Z",
    };
    expect(appendSentNotificationForMessage(message, { chatId: "chat-1" })).toBe(
      true,
    );
    expect(appendSentNotificationForMessage(message, { chatId: "chat-1" })).toBe(
      false,
    );
    // Native echo carrying only the same client id is also skipped.
    expect(
      appendSentNotificationForMessage(
        { ...message, id: "msg-echo" },
        { chatId: "chat-1" },
      ),
    ).toBe(false);
    // Same message id with a different client id (or missing) is skipped too.
    expect(
      appendSentNotificationForMessage(
        { ...message, client_id: "cid-other" },
        { chatId: "chat-1" },
      ),
    ).toBe(false);
    expect(append).toHaveBeenCalledTimes(1);

    // A genuinely new send in the same chat still appends.
    expect(
      appendSentNotificationForMessage(
        { ...message, id: "msg-2", client_id: "cid-2", text: "again" },
        { chatId: "chat-1" },
      ),
    ).toBe(true);
    expect(append).toHaveBeenCalledTimes(2);
  });

  it("builds chat-scoped dedupe keys", () => {
    expect(
      sentNotificationDedupeKeys({
        chatId: "chat-1",
        clientId: "cid-1",
        messageId: "msg-1",
      }),
    ).toEqual(["c:chat-1\u0000cid-1", "m:chat-1\u0000msg-1"]);
    expect(sentNotificationDedupeKeys({ chatId: "", clientId: "cid-1" })).toEqual(
      [],
    );
  });

  it("returns false for missing ids or an absent/old native module", () => {
    const append = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, appendSentMessage: append };
    expect(
      appendSentNotificationForMessage(
        { id: "", chat_id: "chat-1", client_id: "", text: "hi" },
        { chatId: "chat-1" },
      ),
    ).toBe(false);
    expect(
      appendSentNotificationForMessage(
        { id: "msg-1", chat_id: "", client_id: "cid-1", text: "hi" },
        { chatId: "" },
      ),
    ).toBe(false);
    expect(append).not.toHaveBeenCalled();

    resetSentNotificationDedupeForTests();
    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false };
    expect(
      appendSentNotificationForMessage(
        { id: "msg-old", chat_id: "chat-1", client_id: "cid-old", text: "hi" },
        { chatId: "chat-1" },
      ),
    ).toBe(false);
    resetReplyConfirmationForTests();
    hoisted.native = null;
    expect(
      appendSentNotificationForMessage(
        { id: "msg-none", chat_id: "chat-1", client_id: "cid-none", text: "hi" },
        { chatId: "chat-1" },
      ),
    ).toBe(false);
  });
});

describe("clear notification on chat open/read", () => {
  it("clears native thread and dismisses the expo banner for a valid chat", async () => {
    const clear = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, clearChatNotification: clear };
    await clearChatNotification(" chat-1 ");
    expect(clear).toHaveBeenCalledWith("chat-1");
    expect(hoisted.dismiss).toHaveBeenCalledWith("chat-1");
  });

  it("does nothing for an empty/invalid chat id", async () => {
    const clear = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, clearChatNotification: clear };
    await clearChatNotification("");
    await clearChatNotification("   ");
    await clearChatNotification(null);
    await clearChatNotification(undefined);
    expect(clear).not.toHaveBeenCalled();
    expect(hoisted.dismiss).not.toHaveBeenCalled();
  });

  it("keeps the expo dismissal fallback when the native method is missing", async () => {
    hoisted.native = { finishReply: () => false };
    await clearChatNotification("chat-1");
    expect(hoisted.dismiss).toHaveBeenCalledWith("chat-1");
  });
});
