import { describe, expect, it, vi } from "vitest";

import { applyChatLeft, canLeaveGroup, planLeaveGroup } from "./leave-group";
import type { BetaChat, BetaMessage, ChatRow } from "./types";

function chat(overrides: Partial<BetaChat>): BetaChat {
  return {
    id: "chat-1",
    title: "Federal Goon Bureau(FGB)",
    kind: "group",
    source: "instagram",
    unread_count: 0,
    last_message_at: "2026-12-18T09:00:00.000Z",
    ...overrides,
  } as BetaChat;
}

function row(id: string): ChatRow {
  return {
    chat: chat({ id }),
    last_message: {
      id: `m-${id}`,
      chat_id: id,
      sender_id: "u1",
      timestamp: "2026-12-18T09:00:00.000Z",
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

describe("leave group visibility", () => {
  it("offers leaving for a bridged group", () => {
    expect(canLeaveGroup(chat({}))).toBe(true);
    expect(
      canLeaveGroup(chat({ source: "whatsapp", title: "Team" })),
    ).toBe(true);
    expect(canLeaveGroup(chat({ source: "discord", title: "Friends" }))).toBe(
      true,
    );
  });

  it("hides leaving for direct chats, channels and unknown kinds", () => {
    expect(canLeaveGroup(chat({ kind: "direct" }))).toBe(false);
    expect(canLeaveGroup(chat({ kind: "channel" }))).toBe(false);
    expect(canLeaveGroup(chat({ kind: "unknown" }))).toBe(false);
    expect(canLeaveGroup(null)).toBe(false);
  });

  it("never offers leaving for the local clip pal thread", () => {
    expect(
      canLeaveGroup(
        chat({
          source: "local",
          kind: "direct",
          title: "clip pal",
        }),
      ),
    ).toBe(false);
    expect(
      canLeaveGroup(
        chat({
          source: "local",
          kind: "group",
          title: "clip pal",
        }),
      ),
    ).toBe(false);
    // A local group room (the lobby) is still leaveable/hideable locally.
    expect(
      canLeaveGroup(chat({ source: "local", kind: "group", title: "Lobby" })),
    ).toBe(true);
  });
});

describe("leave group confirmation", () => {
  it("names the group and warns that messages stop", () => {
    const dialog = planLeaveGroup(
      { title: "Federal Goon Bureau(FGB)" },
      () => {},
    );
    expect(dialog.title).toBe("Leave Federal Goon Bureau(FGB)?");
    expect(dialog.message).toBe(
      "You will stop receiving messages from this group.",
    );
    expect(dialog.actions).toHaveLength(2);
    expect(dialog.actions.find((action) => action.cancel)?.label).toBe(
      "Cancel",
    );
    expect(dialog.actions.find((action) => !action.cancel)).toMatchObject({
      label: "Leave",
      destructive: true,
    });
  });

  it("runs the request only from the destructive Leave action", () => {
    const request = vi.fn();
    const dialog = planLeaveGroup({ title: "Team" }, request);
    const cancel = dialog.actions.find((action) => action.cancel);
    const confirm = dialog.actions.find((action) => !action.cancel);
    expect(cancel?.onPress).toBeUndefined();
    cancel?.onPress?.();
    expect(request).not.toHaveBeenCalled();
    confirm?.onPress?.();
    expect(request).toHaveBeenCalledTimes(1);
  });
});

describe("optimistic removal", () => {
  it("drops only the left chat from the cached inbox", () => {
    const rows = [row("a"), row("left"), row("b")];
    const next = applyChatLeft(rows, "left");
    expect(next.map((entry) => entry.chat.id)).toEqual(["a", "b"]);
    expect(rows).toHaveLength(3);
  });

  it("is a no-op when the chat is already gone", () => {
    const rows = [row("a")];
    expect(applyChatLeft(rows, "missing")).toEqual(rows);
  });
});
