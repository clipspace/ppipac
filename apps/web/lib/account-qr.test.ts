//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import {
  applyQrStart,
  applyQrStatus,
  ACCOUNT_QR_STATES,
  EMPTY_QR_FLOW,
  QR_POLL_MS,
  qrAcceptsScan,
  qrCountdown,
  qrPhaseFor,
  qrKeepsPolling,
  qrSecondsLeft,
} from "@/lib/account-qr";

const NOW = 1_700_000_000_000;

describe("QR sign-in state machine", () => {
  it("keeps the ticket URL and computes the expiry", () => {
    const flow = applyQrStart(
      {
        state: "pending",
        qr: "https://discord.com/ra/abc",
        expires_in: 120,
      },
      NOW,
    );
    expect(flow.phase).toBe("pending");
    expect(flow.qr).toBe("https://discord.com/ra/abc");
    expect(flow.expiresAt).toBe(NOW + 120_000);
    expect(flow.error).toBeNull();
    expect(qrKeepsPolling(flow)).toBe(true);
  });

  it("fails honestly when the server returns no ticket", () => {
    const flow = applyQrStart({ state: "pending", qr: null, expires_in: 120 }, NOW);
    expect(flow.phase).toBe("error");
    expect(flow.error).toMatch(/QR/i);
    expect(qrKeepsPolling(flow)).toBe(false);
  });

  it("keeps polling only while pending", () => {
    const pending = applyQrStart(
      { state: "pending", qr: "https://discord.com/ra/abc", expires_in: 120 },
      NOW,
    );
    const stillPending = applyQrStatus(pending, { state: "pending", detail: null });
    expect(stillPending.phase).toBe("pending");
    expect(stillPending.qr).toBe(pending.qr);

    const connected = applyQrStatus(stillPending, {
      state: "connected",
      detail: null,
    });
    expect(connected.phase).toBe("connected");
    expect(connected.qr).toBeNull();
    expect(qrKeepsPolling(connected)).toBe(false);
  });

  it("surfaces an expired ticket and a failed scan", () => {
    const pending = applyQrStart(
      { state: "pending", qr: "https://discord.com/ra/abc", expires_in: 120 },
      NOW,
    );
    const expired = applyQrStatus(pending, {
      state: "expired",
      detail: "The code expired.",
    });
    expect(expired.phase).toBe("expired");
    expect(expired.error).toBe("The code expired.");

    const failed = applyQrStatus(pending, {
      state: "error",
      detail: "The bridge rejected the scan.",
    });
    expect(failed.phase).toBe("error");
    expect(failed.error).toBe("The bridge rejected the scan.");
  });

  it("counts down the ticket and stops at zero", () => {
    expect(qrSecondsLeft(NOW + 90_500, NOW)).toBe(91);
    expect(qrSecondsLeft(NOW - 1000, NOW)).toBe(0);
    expect(qrSecondsLeft(null, NOW)).toBe(0);
    expect(qrCountdown(120)).toBe("2:00");
    expect(qrCountdown(9)).toBe("0:09");
  });

  it("maps unknown states to error and drops a QR that cannot be scanned", () => {
    expect(ACCOUNT_QR_STATES).toEqual(["pending", "connected", "expired", "error"]);
    expect(QR_POLL_MS).toBe(2_000);
    expect(qrPhaseFor("pending")).toBe("pending");
    expect(qrPhaseFor("approved")).toBe("error");

    const flow = applyQrStart(
      { state: "pending", qr: "https://discord.com/ra/abc", expires_in: 120 },
      NOW,
    );
    expect(qrAcceptsScan(flow, NOW)).toBe(true);
    expect(qrAcceptsScan(flow, NOW + 121_000)).toBe(false);
    expect(qrAcceptsScan(null, NOW)).toBe(false);

    const unknown = applyQrStart(
      {
        state: "pending",
        qr: "https://discord.com/ra/abc",
        expires_in: 120,
        detail: "  QR sign-in is refused.  ",
      },
      NOW,
    );
    expect(unknown.detail).toBe("QR sign-in is refused.");

    const failed = applyQrStatus(flow, { state: "error", detail: null });
    expect(failed.phase).toBe("error");
    expect(failed.qr).toBeNull();
    expect(failed.error).toBe("The QR sign-in failed.");

    const connected = applyQrStatus(flow, { state: "connected", detail: null });
    expect(connected.qr).toBeNull();
    expect(connected.expiresAt).toBeNull();

    const refused = applyQrStart(
      {
        state: "error",
        qr: null,
        expires_in: 0,
        detail: "Discord refused the QR sign-in request",
      },
      NOW,
    );
    expect(refused.phase).toBe("error");
    expect(refused.error).toContain("refused");

    const nonPending = applyQrStart(
      { state: "connected", qr: "https://discord.com/ra/abc", expires_in: 120 },
      NOW,
    );
    expect(nonPending.phase).toBe("connected");
    expect(nonPending.qr).toBeNull();
    expect(nonPending.expiresAt).toBeNull();
  });

  it("treats a missing expiry as a code without a countdown", () => {
    const flow = applyQrStart(
      { state: "pending", qr: "https://discord.com/ra/abc", expires_in: 0 },
      NOW,
    );
    expect(flow.expiresAt).toBeNull();
    expect(qrAcceptsScan(flow, NOW + 86_400_000)).toBe(true);
    expect(qrSecondsLeft(flow.expiresAt, NOW)).toBe(0);
  });

  it("starts idle with nothing on screen", () => {
    expect(EMPTY_QR_FLOW).toEqual({
      phase: "idle",
      qr: null,
      expiresAt: null,
      detail: null,
      error: null,
    });
  });
});
