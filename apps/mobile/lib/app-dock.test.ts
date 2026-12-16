import { describe, expect, it } from "vitest";

import {
  dockItemForRoute,
  dockSegments,
  findClipPalChatId,
  isClipPalChat,
} from "./app-dock";

const CLIP_PAL = "chat-clip-pal";

function row(chat: {
  id?: string;
  title?: string;
  source?: string;
  kind?: string;
}) {
  return { chat };
}

describe("dockSegments", () => {
  it("splits a pathname and drops the empty pieces", () => {
    expect(dockSegments("/")).toEqual([]);
    expect(dockSegments("/settings/appearance")).toEqual([
      "settings",
      "appearance",
    ]);
  });
});

describe("dockItemForRoute", () => {
  it("marks the inbox at the root", () => {
    expect(dockItemForRoute(dockSegments("/"))).toBe("messages");
    expect(dockItemForRoute(["(app)", "index"])).toBe("messages");
  });

  it("marks settings, including its sections", () => {
    expect(dockItemForRoute(["settings"])).toBe("settings");
    expect(dockItemForRoute(["settings", "appearance"])).toBe("settings");
  });

  it("marks the accounts screen", () => {
    expect(dockItemForRoute(["accounts"])).toBe("account");
  });

  it("marks clip pal only while its conversation is open", () => {
    expect(
      dockItemForRoute(["chat", CLIP_PAL], { clipPalChatId: CLIP_PAL }),
    ).toBe("clipPal");
    expect(
      dockItemForRoute(["chat", "another-chat"], { clipPalChatId: CLIP_PAL }),
    ).toBeNull();
    // The id is not known yet: the dock stays hidden rather than guessing.
    expect(dockItemForRoute(["chat", CLIP_PAL])).toBeNull();
  });

  it("hides on modals and on the other stack screens", () => {
    for (const path of [
      ["assistant"],
      ["connect"],
      ["picker"],
      ["saved"],
      ["rules"],
      ["search"],
      ["scheduled"],
      ["reminders"],
      ["share"],
    ]) {
      expect(dockItemForRoute(path)).toBeNull();
    }
  });
});

describe("isClipPalChat", () => {
  it("accepts the local direct room titled clip pal", () => {
    expect(
      isClipPalChat({ title: " clip pal ", source: "local", kind: "direct" }),
    ).toBe(true);
    expect(isClipPalChat({ title: "CLIP PAL", source: "local" })).toBe(true);
  });

  it("rejects other chats that share the title", () => {
    expect(isClipPalChat({ title: "clip pal", source: "whatsapp" })).toBe(false);
    expect(
      isClipPalChat({ title: "clip pal", source: "local", kind: "group" }),
    ).toBe(false);
    expect(isClipPalChat(null)).toBe(false);
  });
});

describe("findClipPalChatId", () => {
  it("finds the clip pal row in the inbox cache", () => {
    expect(
      findClipPalChatId([
        row({ id: "wa", title: "Anna", source: "whatsapp" }),
        row({ id: CLIP_PAL, title: "clip pal", source: "local", kind: "direct" }),
      ]),
    ).toBe(CLIP_PAL);
  });

  it("ignores a chat on another network with the same title", () => {
    expect(
      findClipPalChatId([
        row({ id: "wa", title: "clip pal", source: "whatsapp" }),
      ]),
    ).toBeNull();
  });

  it("returns null before the inbox has loaded", () => {
    expect(findClipPalChatId(undefined)).toBeNull();
    expect(findClipPalChatId([])).toBeNull();
  });
});
