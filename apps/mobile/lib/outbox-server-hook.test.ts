import { afterEach, describe, expect, it, vi } from "vitest";

import {
  noteServerMessagesForOutbox,
  setOutboxServerMessageHandler,
} from "./outbox-server-hook";
import type { BetaMessage } from "./types";

afterEach(() => {
  setOutboxServerMessageHandler(null);
});

describe("outbox server message hook", () => {
  it("forwards wire/sync rows to the registered handler", () => {
    const handler = vi.fn();
    setOutboxServerMessageHandler(handler);
    const message = { id: "m1", status: "failed" } as BetaMessage;
    noteServerMessagesForOutbox([message]);
    expect(handler).toHaveBeenCalledWith([message]);
  });

  it("is a no-op before the runtime registers and swallows handler failures", async () => {
    expect(() => noteServerMessagesForOutbox([{ id: "x" } as BetaMessage])).not.toThrow();
    setOutboxServerMessageHandler(() => {
      throw new Error("boom");
    });
    expect(() => noteServerMessagesForOutbox([{ id: "x" } as BetaMessage])).not.toThrow();
    setOutboxServerMessageHandler(async () => {
      throw new Error("async boom");
    });
    expect(() => noteServerMessagesForOutbox([{ id: "x" } as BetaMessage])).not.toThrow();
    await Promise.resolve();
  });
});
