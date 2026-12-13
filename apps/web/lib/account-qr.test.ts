//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import {
  applyQrStart,
  applyQrStatus,
  EMPTY_QR_FLOW,
  qrCountdown,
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
