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
  ackStaleReplyDrafts,
  appendNativeSentMessage,
  clearNativeAllNotifications,
  clearNativeChatNotification,
  finishNotificationReply,
  mergeStaleReplyDraft,
  normalizeStaleReplies,
  peekStaleReplyDrafts,
  resetReplyConfirmationForTests,
  takeNativePendingNotificationMessages,
  takeStaleReplyDrafts,
} from "./reply-confirmation";

beforeEach(() => {
  hoisted.native = null;
  hoisted.dismiss.mockClear();
  resetReplyConfirmationForTests();
});

describe("inline reply outcome bridge", () => {
  it("forwards the reply token to a token-aware native module", async () => {
    const finishReply = vi.fn(() => true);
    hoisted.native = {
      supportsReplyTokens: () => true,
      finishReply,
      peekStaleReplies: () => "[]",
      ackStaleReplies: () => true,
    };
    await expect(
      finishNotificationReply({
        chatId: "chat-1",
        token: "reply-a",
        sent: true,
        title: "Ada",
        text: "Sent",
      }),
    ).resolves.toBe(true);
    expect(finishReply).toHaveBeenCalledWith(
      "chat-1",
      "reply-a",
      true,
      "Ada",
      "Sent",
    );
    expect(hoisted.dismiss).not.toHaveBeenCalled();
  });

  it("lets native no-op when a token-aware module gets no token", async () => {
    const finishReply = vi.fn(() => false);
    hoisted.native = {
      supportsReplyTokens: () => true,
      finishReply,
      peekStaleReplies: () => "[]",
      ackStaleReplies: () => true,
    };
    await expect(
      finishNotificationReply({ chatId: "chat-1", sent: false }),
    ).resolves.toBe(false);
    expect(finishReply).toHaveBeenCalledWith(
      "chat-1",
      "",
      false,
      null,
      null,
    );
    expect(hoisted.dismiss).not.toHaveBeenCalled();
  });

  it("keeps the legacy 4-arg finishReply path for old APK modules", async () => {
    const finishReply = vi.fn(() => true);
    hoisted.native = {
      finishReply,
      takeStaleReplies: () => [],
    };
    await expect(
      finishNotificationReply({
        chatId: "chat-1",
        sent: true,
        title: "Ada",
        text: "Sent",
      }),
    ).resolves.toBe(true);
    expect(finishReply).toHaveBeenCalledWith("chat-1", true, "Ada", "Sent");
    expect(hoisted.dismiss).not.toHaveBeenCalled();
  });

  it("falls back to dismissing the slot without the native module", async () => {
    await expect(
      finishNotificationReply({ chatId: "chat-1", sent: false }),
    ).resolves.toBe(false);
    expect(hoisted.dismiss).toHaveBeenCalledWith("chat-1");
  });

  it("parses JSON-string stale replies from native with their ids", async () => {
    hoisted.native = {
      supportsReplyTokens: () => true,
      finishReply: () => false,
      peekStaleReplies: () =>
        JSON.stringify([
          { id: "s1", chatId: "chat-1", text: "hello" },
          { id: "s2", chatId: "chat-2", text: "   " },
        ]),
      ackStaleReplies: () => true,
    };
    await expect(peekStaleReplyDrafts()).resolves.toEqual([
      { id: "s1", chatId: "chat-1", text: "hello" },
    ]);
  });

  it("reads legacy array stale drafts and drops malformed entries", async () => {
    hoisted.native = {
      finishReply: () => false,
      takeStaleReplies: () => [
        { chatId: "chat-1", text: "hello" },
        { chatId: "", text: "nope" },
        { chatId: "chat-2", text: "   " },
        null,
      ],
    };
    await expect(takeStaleReplyDrafts()).resolves.toEqual([
      { id: "legacy:chat-1:hello", chatId: "chat-1", text: "hello" },
    ]);
    expect(normalizeStaleReplies("bad")).toEqual([]);
  });

  it("acknowledges only persisted stale ids as a JSON array string", async () => {
    const ack = vi.fn(() => true);
    hoisted.native = {
      supportsReplyTokens: () => true,
      finishReply: () => false,
      peekStaleReplies: () => "[]",
      ackStaleReplies: ack,
    };
    await ackStaleReplyDrafts(["s1", "", "s2"]);
    expect(ack).toHaveBeenCalledWith(JSON.stringify(["s1", "s2"]));
  });

  it("reads optional native pending message payloads safely", () => {
    hoisted.native = {
      finishReply: () => false,
      consumePendingMessages: () => JSON.stringify([{ chat_id: "chat-1" }]),
    };
    expect(takeNativePendingNotificationMessages()).toBe(
      JSON.stringify([{ chat_id: "chat-1" }]),
    );
    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false };
    expect(takeNativePendingNotificationMessages()).toEqual([]);
    resetReplyConfirmationForTests();
    hoisted.native = {
      finishReply: () => false,
      consumePendingMessages: () => {
        throw new Error("native failure");
      },
    };
    expect(takeNativePendingNotificationMessages()).toEqual([]);
  });

  it("clears all native notification state optionally and safely", () => {
    const clearAll = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, clearAllNotifications: clearAll };
    expect(clearNativeAllNotifications()).toBe(true);
    expect(clearAll).toHaveBeenCalledTimes(1);

    // Older APK without clearAllNotifications: drain pending payloads instead.
    const consume = vi.fn(() => "[]");
    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false, consumePendingMessages: consume };
    expect(clearNativeAllNotifications()).toBe(false);
    expect(consume).toHaveBeenCalledTimes(1);

    // Missing module / missing methods / native failure never throw.
    resetReplyConfirmationForTests();
    hoisted.native = null;
    expect(clearNativeAllNotifications()).toBe(false);
    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false };
    expect(clearNativeAllNotifications()).toBe(false);
    resetReplyConfirmationForTests();
    hoisted.native = {
      finishReply: () => false,
      clearAllNotifications: () => {
        throw new Error("native failure");
      },
    };
    expect(clearNativeAllNotifications()).toBe(false);
  });

  it("skips ack when there is nothing persisted", async () => {
    const ack = vi.fn(() => true);
    hoisted.native = {
      supportsReplyTokens: () => true,
      finishReply: () => false,
      peekStaleReplies: () => "[]",
      ackStaleReplies: ack,
    };
    await ackStaleReplyDrafts([]);
    expect(ack).not.toHaveBeenCalled();
  });

  it("appends sent messages through the optional native method safely", () => {
    const append = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, appendSentMessage: append };
    expect(
      appendNativeSentMessage({
        chatId: " chat-1 ",
        text: " hello ",
        clientId: "cid-1",
        messageId: "msg-1",
        timestamp: 1765000000123,
      }),
    ).toBe(true);
    expect(append).toHaveBeenCalledWith(
      "chat-1",
      "hello",
      "cid-1",
      "msg-1",
      1765000000123,
    );
    // Invalid timestamp falls back to null (native clock) and blanks fail early.
    expect(
      appendNativeSentMessage({
        chatId: "chat-1",
        text: "hi",
        timestamp: Number.NaN,
      }),
    ).toBe(true);
    expect(append).toHaveBeenLastCalledWith("chat-1", "hi", "", "", null);
    expect(
      appendNativeSentMessage({ chatId: "  ", text: "hi" }),
    ).toBe(false);
    expect(
      appendNativeSentMessage({ chatId: "chat-1", text: "   " }),
    ).toBe(false);
    append.mockClear();

    // Older APK without the method: false, no crash.
    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false };
    expect(
      appendNativeSentMessage({ chatId: "chat-1", text: "hi" }),
    ).toBe(false);
    // Native throwing: false, no crash.
    resetReplyConfirmationForTests();
    hoisted.native = {
      finishReply: () => false,
      appendSentMessage: () => {
        throw new Error("native failure");
      },
    };
    expect(
      appendNativeSentMessage({ chatId: "chat-1", text: "hi" }),
    ).toBe(false);
    // No native module at all.
    resetReplyConfirmationForTests();
    hoisted.native = null;
    expect(
      appendNativeSentMessage({ chatId: "chat-1", text: "hi" }),
    ).toBe(false);
  });

  it("clears a chat notification through the optional native method safely", () => {
    const clear = vi.fn(() => true);
    hoisted.native = { finishReply: () => false, clearChatNotification: clear };
    expect(clearNativeChatNotification(" chat-1 ")).toBe(true);
    expect(clear).toHaveBeenCalledWith("chat-1");
    expect(clearNativeChatNotification("   ")).toBe(false);
    expect(clearNativeChatNotification("")).toBe(false);
    expect(clear).toHaveBeenCalledTimes(1);

    resetReplyConfirmationForTests();
    hoisted.native = { finishReply: () => false };
    expect(clearNativeChatNotification("chat-1")).toBe(false);
    resetReplyConfirmationForTests();
    hoisted.native = {
      finishReply: () => false,
      clearChatNotification: () => {
        throw new Error("native failure");
      },
    };
    expect(clearNativeChatNotification("chat-1")).toBe(false);
    resetReplyConfirmationForTests();
    hoisted.native = null;
    expect(clearNativeChatNotification("chat-1")).toBe(false);
  });
});

describe("stale draft merge", () => {
  it("uses the stale text when no draft exists", () => {
    expect(mergeStaleReplyDraft("", "hello")).toBe("hello");
    expect(mergeStaleReplyDraft("  ", "hello")).toBe("hello");
  });

  it("keeps the existing user draft and appends the stale text on a new line", () => {
    expect(mergeStaleReplyDraft("typed", "stale")).toBe("typed\nstale");
    expect(mergeStaleReplyDraft("typed\n", "stale")).toBe("typed\nstale");
  });

  it("is idempotent when a stale entry is replayed before ack", () => {
    expect(mergeStaleReplyDraft("stale", "stale")).toBe("stale");
    expect(mergeStaleReplyDraft("typed\nstale", "stale")).toBe("typed\nstale");
  });

  it("leaves the existing draft untouched for blank stale text", () => {
    expect(mergeStaleReplyDraft("typed", "  ")).toBe("typed");
  });
});
