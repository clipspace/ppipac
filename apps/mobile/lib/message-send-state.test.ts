import { describe, expect, it } from "vitest";

import {
  messageSendState,
  messageSendStatusLabelKey,
} from "./message-send-state";
import type { OutboxEntry } from "./outbox";

function entry(
  status: OutboxEntry["status"],
  attempts = 0,
): Pick<OutboxEntry, "status" | "attempts"> {
  return { status, attempts };
}

describe("message send status copy", () => {
  it("shows only the quiet pending clock for a normal online send", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 0),
    );
    expect(state).toEqual({
      queued: true,
      retrying: false,
      pending: true,
      verbose: false,
    });
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });

  it("keeps an online retry quiet too (no Retrying… chatter)", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 1),
    );
    expect(state).toEqual({
      queued: false,
      retrying: true,
      pending: true,
      verbose: false,
    });
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });

  it("shows verbose copy only when offline or genuinely stalled", () => {
    const offline = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 0),
      false,
      { offline: true },
    );
    expect(offline.verbose).toBe(true);
    expect(messageSendStatusLabelKey(offline)).toBe("message.queued");

    const stalled = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 2),
      false,
      { stalled: true },
    );
    expect(stalled.verbose).toBe(true);
    expect(messageSendStatusLabelKey(stalled)).toBe("message.retrying");
  });

  it("treats an optimistic pending bubble as a quiet pending send before sync", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      null,
    );
    expect(state.queued).toBe(true);
    expect(state.retrying).toBe(false);
    expect(state.pending).toBe(true);
    expect(state.verbose).toBe(false);
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });

  it("never shows a scary failed/error state while an outbox entry is active", () => {
    const state = messageSendState(
      { status: "failed", direction: "outgoing" },
      entry("queued", 0),
    );
    expect(state.queued).toBe(true);
    expect(state.retrying).toBe(false);
    expect(state.pending).toBe(true);
    expect(state.verbose).toBe(false);
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });

  it("prioritizes a manual retry latch over queued and ignores sent/failed entries", () => {
    expect(
      messageSendState(
        { status: "sent", direction: "outgoing" },
        entry("sent"),
        true,
      ),
    ).toEqual({
      queued: false,
      retrying: true,
      pending: true,
      verbose: false,
    });
    expect(
      messageSendState(
        { status: "failed", direction: "outgoing" },
        entry("failed"),
      ),
    ).toEqual({
      queued: false,
      retrying: false,
      pending: false,
      verbose: false,
    });
    expect(
      messageSendState(
        { status: "sent", direction: "outgoing" },
        entry("queued", 2),
      ),
    ).toEqual({
      queued: false,
      retrying: true,
      pending: true,
      verbose: false,
    });
  });

  it("keeps incoming bubbles out of queued/retrying copy", () => {
    const state = messageSendState(
      { status: "pending", direction: "incoming" },
      null,
    );
    expect(state).toEqual({
      queued: false,
      retrying: false,
      pending: false,
      verbose: false,
    });
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });
});
