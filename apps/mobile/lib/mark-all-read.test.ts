import { describe, expect, it, vi } from "vitest";

import { applyReadChats, planMarkAllRead } from "./mark-all-read";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

function chat(id: string, unread: number): BetaChat {
  return {
    id,
    title: id,
    kind: "direct",
    source: "whatsapp",
    unread_count: unread,
    last_message_at: "2026-12-16T10:00:00.000Z",
  } as BetaChat;
}

function row(id: string, unread: number): ChatRow {
  return {
    chat: chat(id, unread),
    last_message: {
      id: `m-${id}`,
      chat_id: id,
      sender_id: "u1",
      timestamp: "2026-12-16T10:00:00.000Z",
      direction: "incoming",
      kind: "text",
      status: "delivered",
      text: "hi",
      media: null,
      poll: null,
      reactions: [],
    } as unknown as BetaMessage,
  };
}

describe("mark all as read prompt", () => {
  it("always asks for the whole inbox, with no source filter", () => {
    const dialog = planMarkAllRead(() => {});
    expect(dialog.title).toBe("Mark all as read?");
    expect(dialog.message).toContain("every chat");
    expect(dialog.message).not.toMatch(/WhatsApp|Telegram|Discord/);
  });

  it("runs the request only from the confirm action", () => {
    const request = vi.fn();
    const dialog = planMarkAllRead(request);

    const cancel = dialog.actions.find((action) => action.cancel);
    const confirm = dialog.actions.find((action) => !action.cancel);
    expect(cancel?.onPress).toBeUndefined();
    cancel?.onPress?.();
    expect(request).not.toHaveBeenCalled();

    confirm?.onPress?.();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("applyReadChats", () => {
  it("clears unread counters from the response and keeps the other rows", () => {
    const rows = [row("a", 3), row("b", 1)];
    const next = applyReadChats(rows, [chat("a", 0)]);

    expect(next).toHaveLength(2);
    expect(next.find((entry) => entry.chat.id === "a")?.chat.unread_count).toBe(0);
    expect(next.find((entry) => entry.chat.id === "b")?.chat.unread_count).toBe(1);
    expect(next.find((entry) => entry.chat.id === "a")?.last_message?.id).toBe("m-a");
  });

  it("adds a chat the inbox had not cached yet", () => {
    const next = applyReadChats([row("a", 3)], [chat("new", 0)]);
    expect(next).toHaveLength(2);
    expect(next.find((entry) => entry.chat.id === "new")?.last_message).toBeNull();
  });

  it("is a no-op for an empty response", () => {
    const rows = [row("a", 3)];
    expect(applyReadChats(rows, [])).toBe(rows);
  });
});
