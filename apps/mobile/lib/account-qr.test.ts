import { describe, expect, it } from "vitest";

import {
  QR_POLL_MS,
  qrAcceptsScan,
  startedQrFlow,
  type AccountQrFlow,
} from "./beta";
import {
  qrAfterStatus,
  qrPollDelay,
  qrShouldPoll,
  qrStartErrorCopy,
} from "./account-qr";

const T0 = Date.parse("2026-12-14T10:36:00.000Z");

function flow(overrides: Partial<AccountQrFlow> = {}): AccountQrFlow {
  return {
    phase: "pending",
    qr: "https://discord.com/ra/ticket",
    detail: null,
    expires_at: T0 + 160_000,
    ...overrides,
  };
}

describe("account QR polling helpers", () => {
  it("polls only while the ticket is pending and still scannable", () => {
    expect(qrShouldPoll(flow(), T0)).toBe(true);
    expect(qrPollDelay(flow(), T0)).toBe(QR_POLL_MS);
    expect(qrShouldPoll(flow(), T0 + 160_000)).toBe(false);
    expect(qrPollDelay(flow(), T0 + 160_000)).toBeNull();
    expect(qrShouldPoll(null, T0)).toBe(false);
    expect(qrShouldPoll(flow({ phase: "connected", qr: null }), T0)).toBe(false);
    expect(qrShouldPoll(flow({ phase: "expired", qr: null }), T0)).toBe(false);
    expect(qrShouldPoll(flow({ phase: "error" }), T0)).toBe(false);
  });

  it("applies a poll answer and stops on connected/expired or timeout", () => {
    const pending = qrAfterStatus(
      flow(),
      { state: "pending", detail: null },
      T0 + 2_000,
    );
    expect(pending.flow.phase).toBe("pending");
    expect(pending.pollAgain).toBe(true);

    const connected = qrAfterStatus(
      flow(),
      { state: "connected", detail: null },
      T0 + 4_000,
    );
    expect(connected.flow.phase).toBe("connected");
    expect(connected.flow.qr).toBeNull();
    expect(connected.pollAgain).toBe(false);

    const expired = qrAfterStatus(
      flow(),
      { state: "expired", detail: "expired" },
      T0 + 2_000,
    );
    expect(expired.flow.phase).toBe("expired");
    expect(expired.pollAgain).toBe(false);

    const raced = qrAfterStatus(
      flow(),
      { state: "pending", detail: null },
      T0 + 160_000,
    );
    expect(raced.pollAgain).toBe(false);
  });

  it("recovers from a stale ticket and keeps expiry local", () => {
    const started = startedQrFlow(
      {
        state: "pending",
        qr: "https://discord.com/ra/ticket",
        detail: null,
        expires_in: 160,
      } as never,
      T0,
    );
    expect(started.expires_at).toBe(T0 + 160_000);
    expect(qrAcceptsScan(started, T0 + 159_000)).toBe(true);
    expect(qrAcceptsScan(started, T0 + 160_000)).toBe(false);
  });

  it("maps refresh failures to localized copy", () => {
    expect(qrStartErrorCopy({ status: 504, code: "timeout" }, "raw")).toBe(
      "The server did not answer in time.",
    );
    expect(
      qrStartErrorCopy({ status: 400, code: "unsupported" }, "raw"),
    ).toBe("Couldn't refresh the QR code. Try again.");
    expect(qrStartErrorCopy({ status: 0 }, "raw")).toBe(
      "The server cannot be reached.",
    );
    expect(
      qrStartErrorCopy({ status: 500, code: "boom" }, "friendly fallback"),
    ).toBe("friendly fallback");
  });
});
