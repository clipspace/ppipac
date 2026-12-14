import { describe, expect, it } from "vitest";

import {
  PAIRING_CODE_TTL_MS,
  pairingCloseOutcome,
  pairingHandshakeTimeout,
  pairingRequestFailure,
} from "../src/whatsapp/pairing.js";

describe("PAIRING_CODE_TTL_MS", () => {
  it("is the about-a-minute value WhatsApp's own linking screen advertises", () => {
    expect(PAIRING_CODE_TTL_MS).toBe(60_000);
    // The login socket dies at 160 s; a code advertised for longer than that
    // would outlive the socket that carries it.
    expect(PAIRING_CODE_TTL_MS).toBeLessThan(160_000);
  });
});

describe("pairingCloseOutcome", () => {
  it("treats 515 as a successful pairing asking for a reconnect", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 515,
      registered: true,
      phoneAttempt: true,
      deviceRemoved: false,
    });
    expect(outcome).toEqual({
      quiet: true,
      wipe: false,
      stop: false,
      failure: null,
    });
  });

  it("ends a phone attempt that WhatsApp rejected with 401", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 401,
      registered: false,
      phoneAttempt: true,
      deviceRemoved: false,
    });
    expect(outcome.stop).toBe(true);
    expect(outcome.wipe).toBe(true);
    expect(outcome.failure?.code).toBe("pairing_expired");
    expect(outcome.failure?.message).toContain("new code");
  });

  it("ends a phone attempt whose socket timed out at 160 s", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 408,
      registered: false,
      phoneAttempt: true,
      deviceRemoved: false,
    });
    expect(outcome.stop).toBe(true);
    expect(outcome.wipe).toBe(true);
    expect(outcome.failure?.code).toBe("pairing_expired");
  });

  it("ends a phone attempt that dropped before the handshake finished", () => {
    const outcome = pairingCloseOutcome({
      statusCode: undefined,
      registered: false,
      phoneAttempt: true,
      deviceRemoved: false,
    });
    expect(outcome.stop).toBe(true);
    expect(outcome.failure?.code).toBe("pairing_expired");
  });

  it("reports a removed device as removed, not as an expired code", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 401,
      registered: true,
      phoneAttempt: false,
      deviceRemoved: true,
    });
    expect(outcome.failure?.code).toBe("device_removed");
    expect(outcome.stop).toBe(true);
    expect(outcome.wipe).toBe(true);
  });

  it("keeps a logged-out account logged out", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 401,
      registered: true,
      phoneAttempt: false,
      deviceRemoved: false,
    });
    expect(outcome.failure?.code).toBe("logged_out");
    expect(outcome.stop).toBe(true);
  });

  it("reconnects a registered account after a network loss", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 428,
      registered: true,
      phoneAttempt: false,
      deviceRemoved: false,
    });
    expect(outcome.stop).toBe(false);
    expect(outcome.wipe).toBe(false);
    expect(outcome.failure?.code).toBe("network");
  });

  it("leaves the QR path reconnecting exactly as before", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 408,
      registered: false,
      phoneAttempt: false,
      deviceRemoved: false,
    });
    expect(outcome.stop).toBe(false);
    expect(outcome.wipe).toBe(false);
    expect(outcome.failure?.code).toBe("network");
  });

  it("keeps a specific refusal on screen instead of replacing it with expired", () => {
    const outcome = pairingCloseOutcome({
      statusCode: 408,
      registered: false,
      phoneAttempt: true,
      deviceRemoved: false,
      previousFailure: true,
    });
    expect(outcome.stop).toBe(true);
    expect(outcome.wipe).toBe(true);
    expect(outcome.quiet).toBe(false);
    expect(outcome.failure).toBeNull();
  });

  it("never returns an empty message", () => {
    for (const statusCode of [undefined, 400, 401, 403, 408, 428, 429, 500, 515]) {
      for (const registered of [true, false]) {
        for (const phoneAttempt of [true, false]) {
          for (const deviceRemoved of [true, false]) {
            const outcome = pairingCloseOutcome({
              statusCode,
              registered,
              phoneAttempt,
              deviceRemoved,
            });
            if (outcome.failure !== null) {
              expect(outcome.failure.message.length).toBeGreaterThan(10);
            }
          }
        }
      }
    }
  });
});

describe("pairingRequestFailure", () => {
  it("maps a rate limit to its own reason", () => {
    expect(pairingRequestFailure(429).code).toBe("pairing_rate_limited");
  });

  it("maps a rejected number to a number problem", () => {
    expect(pairingRequestFailure(400).code).toBe("pairing_wrong_number");
  });

  it("maps an explicit refusal to a refusal", () => {
    expect(pairingRequestFailure(403).code).toBe("pairing_rejected");
  });

  it("does not invent a reason when WhatsApp sends no status", () => {
    expect(pairingRequestFailure(undefined).code).toBe("pairing_unavailable");
  });
});

describe("pairingHandshakeTimeout", () => {
  it("points the person at the QR code", () => {
    const failure = pairingHandshakeTimeout();
    expect(failure.code).toBe("pairing_unavailable");
    expect(failure.message).toContain("QR");
  });
});
