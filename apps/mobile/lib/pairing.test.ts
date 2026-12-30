import { describe, expect, it } from "vitest";
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  PAIRING_REFRESH_LEAD_SECONDS,
  formatPairingCode,
  pairingFailureCopy,
  pairingView,
  shouldRefreshPairing,
} from "./pairing";

const EXPIRES = Date.parse("2026-12-14T10:36:00.000Z");

function code(overrides: Partial<{ code: string; expires_at: string }> = {}) {
  return {
    code: "ABCD2345",
    phone_number: "+420792266256",
    expires_at: new Date(EXPIRES).toISOString(),
    ...overrides,
  };
}

function status(overrides: Partial<WhatsAppStatus> = {}): WhatsAppStatus {
  return {
    state: "pairing",
    connected: false,
    phone_number: null,
    last_error: null,
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

describe("pairingView", () => {
  it("counts the whole seconds left", () => {
    const view = pairingView(code(), EXPIRES - 47_000);
    expect(view?.secondsLeft).toBe(47);
    expect(view?.expired).toBe(false);
    expect(view?.expiring).toBe(false);
  });

  it("is expired exactly at zero", () => {
    const view = pairingView(code(), EXPIRES);
    expect(view?.secondsLeft).toBe(0);
    expect(view?.expired).toBe(true);
    expect(view?.expiring).toBe(false);
  });

  it("never counts below zero", () => {
    const view = pairingView(code(), EXPIRES + 90_000);
    expect(view?.secondsLeft).toBe(0);
    expect(view?.expired).toBe(true);
  });

  it("is expiring inside the refresh lead", () => {
    const view = pairingView(code(), EXPIRES - PAIRING_REFRESH_LEAD_SECONDS * 1_000);
    expect(view?.secondsLeft).toBe(PAIRING_REFRESH_LEAD_SECONDS);
    expect(view?.expiring).toBe(true);
  });

  it("is not expiring one second before the lead", () => {
    const view = pairingView(
      code(),
      EXPIRES - (PAIRING_REFRESH_LEAD_SECONDS + 1) * 1_000,
    );
    expect(view?.expiring).toBe(false);
    expect(shouldRefreshPairing(view, null)).toBe(false);
  });

  it("has nothing to show without a code", () => {
    expect(pairingView(null, EXPIRES)).toBeNull();
  });

  it("keeps the raw code and the dashed one apart", () => {
    const view = pairingView(code(), EXPIRES - 30_000);
    expect(view?.code).toBe("ABCD2345");
    expect(view?.shownCode).toBe("ABCD-2345");
  });

  it("leaves short codes alone", () => {
    expect(formatPairingCode("ABC")).toBe("ABC");
  });
});

describe("shouldRefreshPairing", () => {
  it("asks for a new code at expiry", () => {
    const view = pairingView(code(), EXPIRES);
    expect(shouldRefreshPairing(view, null)).toBe(true);
  });

  it("asks for a new code inside the lead", () => {
    const view = pairingView(code(), EXPIRES - 5_000);
    expect(shouldRefreshPairing(view, null)).toBe(true);
  });

  it("does not ask twice for the same code", () => {
    const view = pairingView(code(), EXPIRES - 5_000);
    expect(shouldRefreshPairing(view, view!.refreshKey)).toBe(false);
  });

  it("asks again for a new code, even after a refresh already ran", () => {
    const first = pairingView(code(), EXPIRES - 5_000)!;
    const second = pairingView(
      code({
        code: "WXYZ6789",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
      }),
      EXPIRES - 5_000,
    )!;
    expect(shouldRefreshPairing(second, first.refreshKey)).toBe(false);
    expect(second.refreshKey).not.toBe(first.refreshKey);
    const late = pairingView(
      code({
        code: "WXYZ6789",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
      }),
      EXPIRES + 55_000,
    )!;
    expect(shouldRefreshPairing(late, first.refreshKey)).toBe(true);
  });

  it("does nothing without a code", () => {
    expect(shouldRefreshPairing(null, null)).toBe(false);
  });
});

describe("pairingFailureCopy", () => {
  it("says the code expired and what to do", () => {
    const copy = pairingFailureCopy(
      status({ state: "error", last_error_code: "pairing_expired" }),
    );
    expect(copy?.kind).toBe("expired");
    expect(copy?.action).toBe("new_code");
    expect(copy?.body).toContain("new code");
  });

  it("keeps an expired code and a removed device apart", () => {
    const removed = pairingFailureCopy(
      status({ state: "error", last_error_code: "device_removed" }),
    );
    expect(removed?.kind).toBe("device_removed");
  });

  it("maps a rejected number to editing the number", () => {
    const copy = pairingFailureCopy(
      status({ last_error_code: "pairing_wrong_number" }),
    );
    expect(copy?.kind).toBe("wrong_number");
    expect(copy?.action).toBe("edit_number");
  });

  it("offers the QR code when WhatsApp is rate limiting", () => {
    const copy = pairingFailureCopy(
      status({ last_error_code: "pairing_rate_limited" }),
    );
    expect(copy?.action).toBe("qr");
  });

  it("maps a network loss to a retry", () => {
    expect(
      pairingFailureCopy(status({ state: "error", last_error_code: "network" }))
        ?.kind,
    ).toBe("network");
  });

  it("shows the bridge's sentence when only that arrived", () => {
    const copy = pairingFailureCopy(
      status({
        state: "error",
        last_error: "WhatsApp logged this device out. Link it again.",
      }),
    );
    expect(copy?.kind).toBe("unknown");
    expect(copy?.body).toContain("logged this device out");
    expect(copy?.body).toContain("new code");
  });

  it("has nothing to say while everything is fine", () => {
    expect(pairingFailureCopy(null)).toBeNull();
    expect(pairingFailureCopy(status())).toBeNull();
    expect(pairingFailureCopy(status({ state: "connected", connected: true }))).toBeNull();
    expect(
      pairingFailureCopy(
        status({
          state: "reconnecting" as WhatsAppStatus["state"],
          connected: false,
          last_error_code: "network",
        }),
      ),
    ).toBeNull();
  });

  it("keeps Connection lost accurate for a real pairing network failure and gives retry guidance", () => {
    const copy = pairingFailureCopy(
      status({ state: "error", last_error_code: "network" }),
    );
    expect(copy?.kind).toBe("network");
    expect(copy?.title).toBe("Connection lost");
    expect(copy?.body).toContain("Try again");
    expect(copy?.body.toLowerCase()).toContain("connection");
  });

  it("never shows a bare generic error", () => {
    const samples = [
      undefined,
      "pairing_expired",
      "pairing_rejected",
      "pairing_rate_limited",
      "pairing_wrong_number",
      "pairing_unavailable",
      "device_removed",
      "logged_out",
      "network",
      "some_future_code",
    ];
    for (const last_error_code of samples) {
      const copy = pairingFailureCopy(status({ state: "error", last_error_code }));
      expect(copy).not.toBeNull();
      expect(copy!.body.length).toBeGreaterThan(20);
      expect(`${copy!.title} ${copy!.body}`.toLowerCase()).not.toContain(
        "something went wrong",
      );
    }
  });
});
