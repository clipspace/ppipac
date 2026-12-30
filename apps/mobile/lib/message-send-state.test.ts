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
  it("shows the quiet queued state for a persisted first-attempt send", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 0),
    );
    expect(state).toEqual({ queued: true, retrying: false });
    expect(messageSendStatusLabelKey(state)).toBe("message.queued");
  });

  it("shows Retrying… once the outbox has attempted the entry", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      entry("queued", 1),
    );
    expect(state).toEqual({ queued: false, retrying: true });
    expect(messageSendStatusLabelKey(state)).toBe("message.retrying");
  });

  it("treats an optimistic pending bubble as queued before the outbox row syncs", () => {
    const state = messageSendState(
      { status: "pending", direction: "outgoing" },
      null,
    );
    expect(state.queued).toBe(true);
    expect(state.retrying).toBe(false);
  });

  it("never shows a scary failed/error state while an outbox entry is active", () => {
    const state = messageSendState(
      { status: "failed", direction: "outgoing" },
      entry("queued", 0),
    );
    expect(state.queued).toBe(true);
    expect(state.retrying).toBe(false);
    expect(messageSendStatusLabelKey(state)).toBe("message.queued");
  });

  it("prioritizes a manual retry latch over queued and ignores sent/failed entries", () => {
    expect(
      messageSendState(
        { status: "sent", direction: "outgoing" },
        entry("sent"),
        true,
      ),
    ).toEqual({ queued: false, retrying: true });
    expect(
      messageSendState(
        { status: "failed", direction: "outgoing" },
        entry("failed"),
      ),
    ).toEqual({ queued: false, retrying: false });
    expect(
      messageSendState(
        { status: "sent", direction: "outgoing" },
        entry("queued", 2),
      ),
    ).toEqual({ queued: false, retrying: true });
  });

  it("keeps incoming bubbles out of queued/retrying copy", () => {
    const state = messageSendState(
      { status: "pending", direction: "incoming" },
      null,
    );
    expect(state).toEqual({ queued: false, retrying: false });
    expect(messageSendStatusLabelKey(state)).toBeNull();
  });
});
