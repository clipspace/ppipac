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
  finishNotificationReply,
  normalizeStaleReplies,
  resetReplyConfirmationForTests,
  takeStaleReplyDrafts,
} from "./reply-confirmation";

beforeEach(() => {
  hoisted.native = null;
  hoisted.dismiss.mockClear();
  resetReplyConfirmationForTests();
});

describe("inline reply outcome bridge", () => {
  it("uses the native finishReply bridge when present", async () => {
    const finishReply = vi.fn(() => true);
    hoisted.native = { finishReply, takeStaleReplies: () => [] };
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

  it("falls back to dismissing the slot on older APKs", async () => {
    await expect(
      finishNotificationReply({ chatId: "chat-1", sent: false }),
    ).resolves.toBe(false);
    expect(hoisted.dismiss).toHaveBeenCalledWith("chat-1");
  });

  it("reads stale drafts and drops malformed entries", async () => {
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
      { chatId: "chat-1", text: "hello" },
    ]);
    expect(normalizeStaleReplies("bad")).toEqual([]);
  });
});
