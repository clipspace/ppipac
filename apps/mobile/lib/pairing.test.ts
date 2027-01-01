import { describe, expect, it } from "vitest";
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  formatPairingCode,
  mergePairingSnapshot,
  normalizePairingSnapshot,
  pairingDeviceLabel,
  pairingFailureCopy,
  pairingFlowPhase,
  pairingInputDigits,
  pairingAttemptIsActive,
  pairingPhoneLabel,
  pairingQrView,
  pairingRequestFailure,
  pairingScreenBranch,
  pairingView,
  type PairingLiveState,
} from "./pairing";

const T0 = Date.parse("2026-12-14T10:36:00.000Z");
const EXPIRES = T0 + 60_000;

function code(
  overrides: Partial<{ code: string; expires_at: string; phone_number: string }> = {},
) {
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
    updated_at: new Date(T0).toISOString(),
    ...overrides,
  };
}

function live(overrides: Partial<PairingLiveState> = {}): PairingLiveState {
  return {
    status: null,
    pairingCode: null,
    qr: null,
    deviceLabel: null,
    phoneNumber: null,
    phase: null,
    pairingUpdatedAt: null,
    ...overrides,
  };
}

describe("pairingView", () => {
  it("counts the whole seconds left across the full TTL", () => {
    const view = pairingView(code(), T0);
    expect(view?.secondsLeft).toBe(60);
    expect(view?.expired).toBe(false);
    expect(pairingView(code(), EXPIRES - 47_000)?.secondsLeft).toBe(47);
  });

  it("stays usable until expiry and never asks for a silent refresh", () => {
    // The old UI refreshed 15s early and wiped a still-working code.
    for (const left of [45, 30, 15, 5, 1]) {
      const view = pairingView(code(), EXPIRES - left * 1_000);
      expect(view?.expired, `${left}s left`).toBe(false);
      expect(view?.code).toBe("ABCD2345");
      const phase = pairingFlowPhase({
        status: status(),
        codeView: view,
        qrView: null,
        showQr: false,
        starting: false,
        stopped: false,
        failure: null,
      });
      expect(phase).toBe("waiting_approval");
    }
  });

  it("is expired exactly at zero and never counts below zero", () => {
    expect(pairingView(code(), EXPIRES)?.secondsLeft).toBe(0);
    expect(pairingView(code(), EXPIRES)?.expired).toBe(true);
    const late = pairingView(code(), EXPIRES + 90_000);
    expect(late?.secondsLeft).toBe(0);
    expect(late?.expired).toBe(true);
    expect(
      pairingFlowPhase({
        status: status(),
        codeView: late,
        qrView: null,
        showQr: false,
        starting: false,
        stopped: false,
        failure: null,
      }),
    ).toBe("expired");
  });

  it("has nothing to show without a code or a blank code", () => {
    expect(pairingView(null, EXPIRES)).toBeNull();
    expect(pairingView(code({ code: "   " }), EXPIRES)).toBeNull();
  });

  it("keeps the raw code and the dashed one apart", () => {
    const view = pairingView(code(), EXPIRES - 30_000);
    expect(view?.code).toBe("ABCD2345");
    expect(view?.shownCode).toBe("ABCD-2345");
    expect(formatPairingCode("ABC")).toBe("ABC");
  });
});

describe("pairingQrView", () => {
  it("counts down and expires explicitly", () => {
    const qr = {
      qr: "2@abcdef",
      expires_at: new Date(T0 + 160_000).toISOString(),
    };
    expect(pairingQrView(qr, T0)?.secondsLeft).toBe(160);
    expect(pairingQrView(qr, T0)?.expired).toBe(false);
    expect(pairingQrView(qr, T0 + 160_000)?.expired).toBe(true);
    expect(pairingQrView(qr, T0 + 999_000)?.secondsLeft).toBe(0);
  });

  it("accepted a QR with no expiry but does not invent one", () => {
    const view = pairingQrView({ qr: "2@abcdef", expires_at: "" }, T0);
    expect(view?.expiresAt).toBeNull();
    expect(view?.expired).toBe(false);
    expect(view?.qr).toBe("2@abcdef");
    expect(pairingQrView({ qr: " ", expires_at: "" }, T0)).toBeNull();
  });
});

describe("pairingFlowPhase and pairingScreenBranch", () => {
  const codeView = pairingView(code(), T0)!;
  const expiredCode = pairingView(code(), EXPIRES)!;
  const qrView = pairingQrView(
    { qr: "2@abc", expires_at: new Date(T0 + 160_000).toISOString() },
    T0,
  )!;
  const expiredQr = pairingQrView(
    { qr: "2@abc", expires_at: new Date(T0 + 160_000).toISOString() },
    T0 + 160_000,
  )!;
  const base = {
    status: status(),
    codeView: null,
    qrView: null,
    showQr: false,
    starting: false,
    stopped: false,
    failure: null,
  };

  it("names requesting, waiting_approval, stopped, expired and linked", () => {
    expect(pairingFlowPhase({ ...base, starting: true })).toBe("requesting");
    expect(pairingFlowPhase(base)).toBe("requesting");
    expect(pairingFlowPhase({ ...base, status: null })).toBe("idle");
    expect(pairingFlowPhase({ ...base, codeView })).toBe("waiting_approval");
    expect(
      pairingFlowPhase({ ...base, showQr: true, qrView }),
    ).toBe("waiting_approval");
    expect(
      pairingFlowPhase({ ...base, stopped: true, codeView }),
    ).toBe("stopped");
    expect(pairingFlowPhase({ ...base, codeView: expiredCode })).toBe(
      "expired",
    );
    expect(
      pairingFlowPhase({ ...base, showQr: true, qrView: expiredQr }),
    ).toBe("expired");
    expect(
      pairingFlowPhase({
        ...base,
        status: status({ state: "connected", connected: true }),
      }),
    ).toBe("linked");
    expect(
      pairingFlowPhase({
        ...base,
        failure: pairingFailureCopy(
          status({ state: "error", last_error_code: "pairing_expired" }),
        ),
      }),
    ).toBe("failed");
  });

  it("picks the panel branch in priority order", () => {
    expect(
      pairingScreenBranch({
        ...base,
        status: status({ state: "connected", connected: true }),
      }),
    ).toBe("connected");
    const failed = {
      ...base,
      failure: pairingFailureCopy(
        status({ state: "error", last_error_code: "pairing_expired" }),
      ),
    };
    expect(pairingScreenBranch(failed)).toBe("failure");
    expect(pairingScreenBranch({ ...base, codeView })).toBe("code");
    expect(pairingScreenBranch({ ...base, codeView: expiredCode })).toBe(
      "code_expired",
    );
    expect(pairingScreenBranch({ ...base, stopped: true })).toBe("stopped");
    expect(
      pairingScreenBranch({ ...base, showQr: true, qrView }),
    ).toBe("qr");
    expect(
      pairingScreenBranch({ ...base, showQr: true, qrView: expiredQr }),
    ).toBe("qr_expired");
    expect(
      pairingScreenBranch({ ...base, showQr: true, qrView: null }),
    ).toBe("requesting");
    expect(pairingScreenBranch({ ...base, starting: true })).toBe(
      "requesting",
    );
    expect(pairingScreenBranch({ ...base, status: null })).toBe("form");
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

  it("maps timeout, already_linked and unsupported to localized copy", () => {
    const timeout = pairingFailureCopy(
      status({ state: "error", last_error_code: "pairing_timeout" }),
    );
    expect(timeout?.kind).toBe("timeout");
    expect(timeout?.action).toBe("new_code");

    const linked = pairingFailureCopy(
      status({ state: "error", last_error_code: "already_linked" }),
    );
    expect(linked?.kind).toBe("already_linked");
    expect(linked?.action).toBe("unlink");
    expect(linked?.title).toContain("already linked");

    const unsupported = pairingFailureCopy(
      status({ state: "error", last_error_code: "unsupported" }),
    );
    expect(unsupported?.kind).toBe("unsupported");
    expect(unsupported?.action).toBe("qr");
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
    expect(
      pairingFailureCopy(status({ state: "connected", connected: true })),
    ).toBeNull();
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

  it("keeps Connection lost accurate and never shows a bare generic error", () => {
    const network = pairingFailureCopy(
      status({ state: "error", last_error_code: "network" }),
    );
    expect(network?.title).toBe("Connection lost");
    expect(network?.body).toContain("Try again");
    expect(network?.body.toLowerCase()).toContain("connection");

    const samples = [
      undefined,
      "pairing_expired",
      "pairing_rejected",
      "pairing_rate_limited",
      "pairing_wrong_number",
      "pairing_unavailable",
      "pairing_timeout",
      "already_linked",
      "unsupported",
      "device_removed",
      "logged_out",
      "network",
      "some_future_code",
    ];
    for (const last_error_code of samples) {
      const copy = pairingFailureCopy(
        status({ state: "error", last_error_code }),
      );
      expect(copy).not.toBeNull();
      expect(copy!.body.length).toBeGreaterThan(20);
      expect(`${copy!.title} ${copy!.body}`.toLowerCase()).not.toContain(
        "something went wrong",
      );
    }
  });
});

describe("pairingRequestFailure", () => {
  it("maps API errors by code before HTTP status", () => {
    expect(
      pairingRequestFailure({ status: 502, code: "pairing_timeout" }).kind,
    ).toBe("timeout");
    expect(
      pairingRequestFailure({ status: 409, code: "already_linked" }).kind,
    ).toBe("already_linked");
    expect(
      pairingRequestFailure({ status: 400, code: "unsupported" }).kind,
    ).toBe("unsupported");
    expect(
      pairingRequestFailure({ status: 429, code: "rate_limited" }).kind,
    ).toBe("rate_limited");
    expect(
      pairingRequestFailure({ status: 423, code: "locked" }).kind,
    ).toBe("unavailable");
    expect(
      pairingRequestFailure({ status: 400, message: "phone_number must include the country code" }).kind,
    ).toBe("wrong_number");
  });

  it("falls back to network or refresh_failed without leaking raw text", () => {
    expect(pairingRequestFailure({ status: 0, code: "unreachable" }).kind).toBe(
      "network",
    );
    expect(
      pairingRequestFailure({ status: 500, code: "boom", message: "stack" })
        .kind,
    ).toBe("refresh_failed");
    const copy = pairingRequestFailure({ status: 500 });
    expect(copy.title).toBe("Couldn't get a new code");
    expect(copy.body.length).toBeGreaterThan(20);
  });
});

describe("normalizePairingSnapshot", () => {
  it("parses the server's direct WhatsAppPairing code_ready response", () => {
    const snapshot = normalizePairingSnapshot(
      {
        phase: "code_ready",
        active: true,
        code: "ABCD2345",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES).toISOString(),
        retryable: false,
        error: null,
        error_code: null,
        device_name: "Android (ppipac)",
        linked_device_name: null,
        updated_at: new Date(T0).toISOString(),
      },
      T0,
    );
    expect(snapshot.phase).toBe("code_ready");
    expect(snapshot.status?.state).toBe("pairing");
    expect(snapshot.pairingCode).toEqual(code());
    expect(snapshot.pairingCodePresent).toBe(true);
    expect(snapshot.phoneNumber).toBe("+420792266256");
    expect(snapshot.deviceLabel).toBe("Android (ppipac)");
  });

  it("turns linked/failed/expired/abandoned phases into honest state", () => {
    const linked = normalizePairingSnapshot({
      phase: "linked",
      active: false,
      phone_number: "+420792266256",
      linked_device_name: "Pixel 9",
      device_name: "Android (ppipac)",
      updated_at: new Date(T0).toISOString(),
    });
    expect(linked.status?.state).toBe("connected");
    expect(linked.status?.connected).toBe(true);
    expect(linked.deviceLabel).toBe("Pixel 9");

    const failed = normalizePairingSnapshot({
      phase: "failed",
      error_code: "pairing_timeout",
      error: "server sentence",
      updated_at: new Date(T0).toISOString(),
    });
    expect(failed.status?.state).toBe("error");
    expect(failed.status?.last_error_code).toBe("pairing_timeout");
    expect(pairingFailureCopy(failed.status)?.kind).toBe("timeout");

    const expired = normalizePairingSnapshot({
      phase: "expired",
      code: null,
      expires_at: null,
      device_name: "Android (ppipac)",
    });
    expect(expired.status?.state).toBe("error");
    expect(expired.status?.last_error_code).toBe("pairing_expired");
    expect(pairingFailureCopy(expired.status)?.kind).toBe("expired");
    expect(expired.deviceLabel).toBe("Android (ppipac)");

    const abandoned = normalizePairingSnapshot({
      phase: "abandoned",
      phone_number: "+420792266256",
    });
    expect(abandoned.phase).toBe("abandoned");
    expect(abandoned.status?.state).toBe("disconnected");
  });

  it("accepts refresh/subscribe/legacy envelopes", () => {
    const pairingBody = {
      phase: "code_ready",
      active: true,
      code: "ABCD2345",
      phone_number: "+420792266256",
      expires_at: new Date(EXPIRES).toISOString(),
      updated_at: new Date(T0).toISOString(),
    };
    const nested = normalizePairingSnapshot({
      status: status(),
      pairing: pairingBody,
    });
    expect(nested.pairingCode?.code).toBe("ABCD2345");
    expect(nested.status?.state).toBe("pairing");
    const subscribed = normalizePairingSnapshot({ pairing: pairingBody });
    expect(subscribed.pairingCode?.code).toBe("ABCD2345");
    const wrapped = normalizePairingSnapshot({ data: { pairing: pairingBody } });
    expect(wrapped.pairingCode?.code).toBe("ABCD2345");
    const legacy = normalizePairingSnapshot({
      status: status(),
      pairing_code: {
        code: "WXYZ6789",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES).toISOString(),
      },
      qr: { qr: "2@legacy", expires_at: "2026-12-14T10:40:00.000Z" },
      device_label: "Pocket",
    });
    expect(legacy.pairingCode?.code).toBe("WXYZ6789");
    expect(legacy.qr?.qr).toBe("2@legacy");
    expect(legacy.deviceLabel).toBe("Pocket");
  });

  it("supports expires_in TTL and rejects an error code dressed as a code", () => {
    const ttl = normalizePairingSnapshot(
      {
        phase: "code_ready",
        code: "ABCD2345",
        phone_number: "+420792266256",
        expires_in: 60,
      },
      T0,
    );
    expect(ttl.pairingCode?.expires_at).toBe(new Date(EXPIRES).toISOString());
    const fake = normalizePairingSnapshot({ code: "pairing_expired" }, T0);
    expect(fake.pairingCode).toBeNull();
    const empty = normalizePairingSnapshot(null, T0);
    expect(empty.status).toBeNull();
    expect(empty.pairingCodePresent).toBe(false);
  });
});

describe("mergePairingSnapshot recovery and WS replay", () => {
  it("restores a code over REST and ignores an older status replay", () => {
    const current = live({
      status: status({ updated_at: new Date(T0 + 10_000).toISOString() }),
    });
    const recovered = normalizePairingSnapshot(
      {
        phase: "code_ready",
        code: "ABCD2345",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES).toISOString(),
        updated_at: new Date(T0 + 5_000).toISOString(),
      },
      T0,
    );
    const merged = mergePairingSnapshot(current, recovered);
    // Older synthetic status does not regress status freshness, but the code
    // is still recovered.
    expect(merged.status).toBe(current.status);
    expect(merged.pairingCode?.code).toBe("ABCD2345");
    expect(merged.phoneNumber).toBe("+420792266256");
    expect(merged.phase).toBe("code_ready");
  });

  it("WS replay replaces the code only when the new snapshot carries it", () => {
    const withCode = live({ pairingCode: code() });
    const newer = normalizePairingSnapshot(
      {
        phase: "code_ready",
        code: "WXYZ6789",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
        updated_at: new Date(T0 + 1_000).toISOString(),
      },
      T0 + 1_000,
    );
    expect(mergePairingSnapshot(withCode, newer).pairingCode?.code).toBe(
      "WXYZ6789",
    );
    const noCode = normalizePairingSnapshot({
      status: status({ updated_at: new Date(T0 + 2_000).toISOString() }),
    });
    expect(mergePairingSnapshot(withCode, noCode).pairingCode?.code).toBe(
      "ABCD2345",
    );
  });

  it("accepts a synthetic failed phase over an equal-timestamp sequenced status", () => {
    const current = live({
      status: status({
        sequence: 7,
        updated_at: new Date(T0).toISOString(),
      }),
      phase: "code_ready",
    });
    const failed = normalizePairingSnapshot({
      phase: "failed",
      active: false,
      error_code: "pairing_timeout",
      error: "WhatsApp did not return a pairing code in time.",
      updated_at: new Date(T0).toISOString(),
    });
    const merged = mergePairingSnapshot(current, failed);
    expect(merged.status?.state).toBe("error");
    expect(merged.status?.last_error_code).toBe("pairing_timeout");
    expect(merged.phase).toBe("failed");
    expect(pairingFailureCopy(merged.status)?.kind).toBe("timeout");
  });

  it("clears dead codes on connected/error/abandoned and keeps the label", () => {
    const withCode = live({
      pairingCode: code(),
      qr: { qr: "2@abc", expires_at: new Date(EXPIRES).toISOString() },
      deviceLabel: "Android (ppipac)",
    });
    const linked = normalizePairingSnapshot({
      phase: "linked",
      phone_number: "+420792266256",
      linked_device_name: "Pixel 9",
    });
    const merged = mergePairingSnapshot(withCode, linked);
    expect(merged.pairingCode).toBeNull();
    expect(merged.qr).toBeNull();
    expect(merged.status?.state).toBe("connected");
    expect(merged.deviceLabel).toBe("Pixel 9");
    expect(merged.phase).toBe("linked");

    const abandoned = normalizePairingSnapshot({
      phase: "abandoned",
      phone_number: "+420792266256",
    });
    const stopped = mergePairingSnapshot(withCode, abandoned);
    expect(stopped.pairingCode).toBeNull();
    expect(stopped.qr).toBeNull();
    expect(stopped.phase).toBe("abandoned");
  });

  it("preserves the selected country code for national-format retries", () => {
    expect(pairingInputDigits("777 123 456", "CZ")).toBe("420777123456");
    expect(pairingInputDigits("+420 777 123 456", "CZ")).toBe("420777123456");
    expect(pairingInputDigits("420792266256", "CZ")).toBe("420792266256");
    expect(pairingInputDigits("", "CZ")).toBe("");
    expect(pairingPhoneLabel("420792266256")).toBe("+420 792 266 256");
    expect(pairingPhoneLabel("+420792266256")).toBe("+420 792 266 256");
    expect(pairingPhoneLabel(null)).toBeNull();
  });

  it("ignores an older HTTP snapshot after a newer code or phase", () => {
    const current = live({
      pairingCode: code({ code: "NEWCODE1", expires_at: new Date(EXPIRES + 60_000).toISOString() }),
      status: status({ updated_at: new Date(T0 + 20_000).toISOString() }),
      phase: "code_ready",
      pairingUpdatedAt: new Date(T0 + 20_000).toISOString(),
    });
    const stale = normalizePairingSnapshot(
      {
        phase: "code_ready",
        code: "OLDCODE1",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES).toISOString(),
        updated_at: new Date(T0 + 5_000).toISOString(),
      },
      T0,
    );
    const merged = mergePairingSnapshot(current, stale);
    expect(merged.pairingCode?.code).toBe("NEWCODE1");
    expect(merged.phase).toBe("code_ready");
    expect(merged.pairingUpdatedAt).toBe(new Date(T0 + 20_000).toISOString());

    const staleClear = normalizePairingSnapshot(
      {
        phase: "abandoned",
        code: null,
        updated_at: new Date(T0 + 6_000).toISOString(),
      },
      T0,
    );
    const kept = mergePairingSnapshot(current, staleClear);
    expect(kept.pairingCode?.code).toBe("NEWCODE1");
    expect(kept.phase).toBe("code_ready");

    const newer = normalizePairingSnapshot(
      {
        phase: "code_ready",
        code: "FRESH999",
        phone_number: "+420792266256",
        expires_at: new Date(EXPIRES + 120_000).toISOString(),
        updated_at: new Date(T0 + 25_000).toISOString(),
      },
      T0 + 25_000,
    );
    const next = mergePairingSnapshot(current, newer);
    expect(next.pairingCode?.code).toBe("FRESH999");
    expect(next.pairingUpdatedAt).toBe(new Date(T0 + 25_000).toISOString());
  });

  it("abandons a pairing recovered from the server when leaving the screen", () => {
    const base = {
      connected: false,
      stopped: false,
      phase: null as null | "starting" | "code_ready" | "qr" | "failed" | "expired" | "abandoned" | "linked",
      hasCode: false,
      hasQr: false,
    };
    expect(pairingAttemptIsActive({ ...base, phase: "code_ready", hasCode: true })).toBe(true);
    expect(pairingAttemptIsActive({ ...base, phase: "qr", hasQr: true })).toBe(true);
    expect(pairingAttemptIsActive(base)).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "failed" })).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "expired" })).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "abandoned" })).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "linked" })).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "code_ready", stopped: true, hasCode: true })).toBe(false);
    expect(pairingAttemptIsActive({ ...base, phase: "linked", connected: true })).toBe(false);
  });

  it("reads only a server/bridge provided device label", () => {
    expect(
      pairingDeviceLabel({ linked_device_name: "Pixel 9", device_name: "x" }),
    ).toBe("Pixel 9");
    expect(pairingDeviceLabel({ device_name: "Android (ppipac)" })).toBe(
      "Android (ppipac)",
    );
    expect(pairingDeviceLabel({ status: { device_name: "Pocket" } })).toBe(
      "Pocket",
    );
    expect(pairingDeviceLabel({ device_name: "  " })).toBeNull();
    expect(pairingDeviceLabel({ phone_number: "+420792266256" })).toBeNull();
    expect(pairingDeviceLabel(null)).toBeNull();
  });
});
