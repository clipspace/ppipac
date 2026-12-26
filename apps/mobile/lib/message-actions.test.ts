import { describe, expect, it } from "vitest";

import type { Capabilities } from "./types";
import {
  canEditMessage,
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
  const allActions = {
    retry: true,
    reply: true,
    privateReply: true,
    copy: true,
    edit: true,
    star: true,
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
        thread: true,
        remind: false,
        reveal: true,
      }),
    ).toEqual(["reply", "copy", "edit", "star", "thread", "reveal"]);
  });

  it("never returns a More or Less action", () => {
    const actions = primaryMessageActions(allActions) as readonly string[];
    expect(actions).not.toContain("more");
    expect(actions).not.toContain("less");
  });
});
