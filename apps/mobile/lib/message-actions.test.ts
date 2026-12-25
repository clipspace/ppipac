import { describe, expect, it } from "vitest";

import type { Capabilities } from "./types";
import {
  canEditMessage,
  hasOverflowActions,
  PRIMARY_MESSAGE_ACTIONS,
  primaryMessageActions,
} from "./message-actions";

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
  it("promotes Edit next to Copy, before Save/More", () => {
    expect(PRIMARY_MESSAGE_ACTIONS).toEqual([
      "retry",
      "reply",
      "privateReply",
      "copy",
      "edit",
      "star",
      "more",
    ]);
    expect(
      primaryMessageActions({
        retry: false,
        reply: true,
        privateReply: true,
        copy: true,
        edit: true,
        star: true,
        more: true,
      }),
    ).toEqual(["reply", "privateReply", "copy", "edit", "star", "more"]);
  });

  it("shows Edit as a primary row with no More when nothing else overflows", () => {
    const flags = { canThread: false, canReveal: false, canRemind: false };
    expect(hasOverflowActions(flags)).toBe(false);
    expect(
      primaryMessageActions({
        retry: false,
        reply: true,
        privateReply: false,
        copy: true,
        edit: true,
        star: true,
        more: hasOverflowActions(flags),
      }),
    ).toEqual(["reply", "copy", "edit", "star"]);
  });

  it("keeps More only for thread, reveal, or remind overflow", () => {
    expect(
      hasOverflowActions({ canThread: true, canReveal: false, canRemind: false }),
    ).toBe(true);
    expect(
      hasOverflowActions({ canThread: false, canReveal: true, canRemind: false }),
    ).toBe(true);
    expect(
      hasOverflowActions({ canThread: false, canReveal: false, canRemind: true }),
    ).toBe(true);
  });
});
