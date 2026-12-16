//Co-created by ai SubQ Savant 1.4 Free
import { describe, expect, it } from "vitest";

import { replyReducer, type ReplyState } from "./composer-reply";

const target = { id: "m1" };
/** A banner already showing, i.e. the user swiped or long-pressed reply. */
const replying: ReplyState = { target };

describe("reply banner", () => {
  it("is cleared by a send that created a message", () => {
    expect(replyReducer(replying, { type: "send", created: true })).toEqual({
      target: null,
    });
  });

  it("is cleared when the user cancels", () => {
    expect(replyReducer(replying, { type: "cancel" })).toEqual({ target: null });
  });

  it("is kept when the send was rejected before a message existed", () => {
    expect(replyReducer(replying, { type: "send", created: false })).toBe(
      replying,
    );
  });

  it("is replaced by the next reply target", () => {
    const next = { id: "m2" };
    expect(replyReducer(replying, { type: "reply", target: next })).toEqual({
      target: next,
    });
  });

  it("stays empty through a cancel or send with no target", () => {
    const empty: ReplyState = { target: null };
    expect(replyReducer(empty, { type: "cancel" })).toEqual(empty);
    expect(replyReducer(empty, { type: "send", created: true })).toEqual(empty);
  });
});
