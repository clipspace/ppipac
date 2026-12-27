import { describe, expect, it } from "vitest";

import type { Capabilities } from "./types";
import {
  canEditMessage,
  PRIMARY_MESSAGE_ACTIONS,
  primaryMessageActions,
} from "./message-actions";
import { canPinMessage, isMessagePinned } from "./pinned-message";

function capabilities(overrides: Partial<Capabilities> = {}): Capabilities {
  return {
    text: true,
    media: true,
    attachments: true,
    reactions: true,
    replies: true,
    threads: true,
    edits: true,
    deletes: true,
    native_polls: false,
    local_polls: true,
    read_receipts: true,
    typing: true,
    presence: true,
    voice: true,
    stickers: true,
    mentions: true,
    private_reply: true,
    pin: true,
    ...overrides,
  };
}

const ownText = {
  direction: "outgoing" as const,
  kind: "text" as const,
  text: "hello",
  deleted: false,
};

describe("canEditMessage", () => {
  it("allows own editable text messages", () => {
    expect(canEditMessage(capabilities(), ownText)).toBe(true);
  });

  it("rejects incoming, media, empty, deleted, and non-edit sources", () => {
    expect(
      canEditMessage(capabilities(), { ...ownText, direction: "incoming" }),
    ).toBe(false);
    expect(
      canEditMessage(capabilities(), { ...ownText, kind: "image" }),
    ).toBe(false);
    expect(canEditMessage(capabilities(), { ...ownText, text: "" })).toBe(false);
    expect(canEditMessage(capabilities(), { ...ownText, text: null })).toBe(
      false,
    );
    expect(canEditMessage(capabilities(), { ...ownText, deleted: true })).toBe(
      false,
    );
    expect(canEditMessage(capabilities({ edits: false }), ownText)).toBe(false);
    expect(canEditMessage(null, ownText)).toBe(false);
  });
});

describe("message action layout", () => {
  const allActions = {
    retry: true,
    reply: true,
    privateReply: true,
    copy: true,
    edit: true,
    star: true,
    pin: true,
    thread: true,
    remind: true,
    reveal: true,
  };

  it("lists every action flat in reading order with no More toggle", () => {
    expect(PRIMARY_MESSAGE_ACTIONS).toEqual([
      "retry",
      "reply",
      "privateReply",
      "copy",
      "edit",
      "star",
      "pin",
      "thread",
      "remind",
      "reveal",
    ]);
    expect(PRIMARY_MESSAGE_ACTIONS).not.toContain("more");
    expect(primaryMessageActions(allActions)).toEqual([
      "retry",
      "reply",
      "privateReply",
      "copy",
      "edit",
      "star",
      "pin",
      "thread",
      "remind",
      "reveal",
    ]);
  });

  it("places Pin directly after Star and gates it independently", () => {
    const starIndex = PRIMARY_MESSAGE_ACTIONS.indexOf("star");
    expect(PRIMARY_MESSAGE_ACTIONS[starIndex + 1]).toBe("pin");
    expect(
      primaryMessageActions({ ...allActions, pin: false }),
    ).not.toContain("pin");
    expect(primaryMessageActions({ ...allActions, pin: false })).toEqual([
      "retry",
      "reply",
      "privateReply",
      "copy",
      "edit",
      "star",
      "thread",
      "remind",
      "reveal",
    ]);
  });

  it("gates each row independently while keeping flat order", () => {
    expect(
      primaryMessageActions({
        retry: false,
        reply: true,
        privateReply: true,
        copy: true,
        edit: true,
        star: true,
        pin: false,
        thread: false,
        remind: true,
        reveal: false,
      }),
    ).toEqual(["reply", "privateReply", "copy", "edit", "star", "remind"]);
    expect(
      primaryMessageActions({
        retry: false,
        reply: true,
        privateReply: false,
        copy: true,
        edit: true,
        star: true,
        pin: true,
        thread: true,
        remind: false,
        reveal: true,
      }),
    ).toEqual([
      "reply",
      "copy",
      "edit",
      "star",
      "pin",
      "thread",
      "reveal",
    ]);
  });

  it("never returns a More or Less action", () => {
    const actions = primaryMessageActions(allActions) as readonly string[];
    expect(actions).not.toContain("more");
    expect(actions).not.toContain("less");
  });
});

describe("canPinMessage", () => {
  const base = {
    id: "m1",
    kind: "text" as const,
    deleted: false,
    status: "sent" as const,
  };

  it("allows incoming and outgoing live messages on a pin-capable chat", () => {
    expect(canPinMessage(capabilities(), base)).toBe(true);
    expect(
      canPinMessage(capabilities(), { ...base, status: "delivered" }),
    ).toBe(true);
  });

  it("requires the pin capability and hides deleted/system/failed/optimistic rows", () => {
    expect(canPinMessage(capabilities({ pin: false }), base)).toBe(false);
    expect(canPinMessage(null, base)).toBe(false);
    expect(canPinMessage(capabilities(), { ...base, deleted: true })).toBe(
      false,
    );
    expect(
      canPinMessage(capabilities(), { ...base, kind: "system" }),
    ).toBe(false);
    expect(
      canPinMessage(capabilities(), { ...base, status: "failed" }),
    ).toBe(false);
    expect(canPinMessage(capabilities(), { ...base, id: "local:1" })).toBe(
      false,
    );
  });

  it("uses the active pinned state for the Pin vs Unpin label", () => {
    expect(isMessagePinned({ pinned_at: "2026-12-20T10:00:00Z" })).toBe(true);
    expect(
      isMessagePinned({
        pinned_at: "2026-12-20T10:00:00Z",
        pinned_until: "2026-12-21T10:00:00Z",
      }, Date.parse("2026-12-21T10:00:01Z")),
    ).toBe(false);
    expect(isMessagePinned(null)).toBe(false);
  });
});
