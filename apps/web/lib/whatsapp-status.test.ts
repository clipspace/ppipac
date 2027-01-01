import { describe, expect, it } from "vitest";
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  isStaleAccountUpdate,
  isStaleWhatsAppStatus,
  isWhatsAppDown,
  isWhatsAppLinked,
  mergeAccountsByFreshness,
  selectWhatsAppStatus,
  whatsappUiState,
} from "./whatsapp-status";

function status(overrides: Record<string, unknown> = {}): WhatsAppStatus {
  return {
    state: "connected",
    connected: true,
    phone_number: "+420777123456",
    last_error: null,
    updated_at: "2026-12-30T10:00:00.000Z",
    ...overrides,
  } as unknown as WhatsAppStatus;
}

function reconnecting(overrides: Record<string, unknown> = {}): WhatsAppStatus {
  return status({
    state: "reconnecting",
    connected: false,
    ...overrides,
  });
}

describe("web WhatsApp status mapping", () => {
  it("treats reconnecting/connecting as subtle linked state, not disconnected", () => {
    for (const value of [reconnecting(), status({ state: "connecting", connected: false })]) {
      expect(whatsappUiState(value)).toBe("reconnecting");
      expect(isWhatsAppLinked(value)).toBe(true);
      expect(isWhatsAppDown(value)).toBe(false);
    }
  });

  it("keeps real disconnected/error states as alarms", () => {
    for (const state of ["disconnected", "error"] as const) {
      const value = status({ state, connected: false });
      expect(whatsappUiState(value)).toBe(state);
      expect(isWhatsAppDown(value)).toBe(true);
      expect(isWhatsAppLinked(value)).toBe(false);
    }
  });

  it("keeps pairing separate from reconnecting", () => {
    const pairing = status({ state: "pairing", connected: false, phone_number: null });
    expect(whatsappUiState(pairing)).toBe("pairing");
    expect(isWhatsAppLinked(pairing)).toBe(false);
    expect(isWhatsAppDown(pairing)).toBe(false);
  });
});

describe("web monotonic WhatsApp status", () => {
  it("ignores a stale event that would overwrite fresh connected state", () => {
    const fresh = status();
    const stale = status({
      state: "disconnected",
      connected: false,
      updated_at: "2026-12-30T09:59:00.000Z",
    });
    expect(isStaleWhatsAppStatus(fresh, stale)).toBe(true);
    expect(selectWhatsAppStatus(fresh, stale)).toBe(fresh);
  });

  it("applies a newer state even when it disconnects", () => {
    const current = reconnecting();
    const next = status({
      state: "disconnected",
      connected: false,
      updated_at: "2026-12-30T10:01:00.000Z",
    });
    expect(isStaleWhatsAppStatus(current, next)).toBe(false);
    expect(selectWhatsAppStatus(current, next)).toBe(next);
  });

  it("breaks equal timestamps by sequence and ignores conflicting equal revisions", () => {
    const current = status({ sequence: 10, updated_at: "2026-12-30T10:00:00.000Z" });
    expect(
      isStaleWhatsAppStatus(current, reconnecting({ sequence: 9, updated_at: current.updated_at })),
    ).toBe(true);
    expect(
      isStaleWhatsAppStatus(current, reconnecting({ sequence: 11, updated_at: current.updated_at })),
    ).toBe(false);
    expect(
      isStaleWhatsAppStatus(current, reconnecting({ sequence: 10, updated_at: current.updated_at })),
    ).toBe(true);
  });

  it("accepts legacy payloads without timestamps", () => {
    const current = status();
    const legacy = reconnecting();
    delete (legacy as unknown as { updated_at?: string }).updated_at;
    expect(isStaleWhatsAppStatus(current, legacy)).toBe(false);
    expect(selectWhatsAppStatus(current, legacy)).toBe(legacy);
  });
});

describe("web monotonic account events", () => {
  const current = {
    id: "acc1",
    status: "connected",
    last_error: null,
    updated_at: "2026-12-30T10:00:10.000Z",
  };

  it("ignores a stale connection event", () => {
    expect(
      isStaleAccountUpdate(current, {
        status: "disconnected",
        last_error: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      }),
    ).toBe(true);
  });

  it("merges fresh server rows without losing newer local state", () => {
    const incoming = [
      {
        id: "acc1",
        status: "disconnected",
        last_error: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
      {
        id: "acc2",
        status: "reconnecting",
        last_error: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
    ];
    const merged = mergeAccountsByFreshness([current], incoming);
    expect(merged.map((row) => row.status)).toEqual(["connected", "reconnecting"]);
  });
});

import {
  PAIRING_REFRESH_LEAD_SECONDS,
  WHATSAPP_PAIRING_STEPS,
  WHATSAPP_DEVICE_NAME,
  WHATSAPP_RECONNECTING_BODY,
  countryForRegion,
  dialCodeForRegion,
  flagEmoji,
  formatPairingCode,
  linkedDeviceLabel,
  mergeWhatsAppPairingState,
  normalizeWhatsAppPairingPhase,
  pairingFailureCopy,
  pairingPhaseAt,
  pairingStateFromEvent,
  pairingStateFromStatus,
  pairingView,
  parseWhatsAppPairingPayload,
  preferredPhoneRegion,
  regionFromLocale,
  regionFromTimeZone,
  shouldRefreshPairing,
  toInternationalDigits,
  whatsappActionErrorKey,
  whatsappActionErrorMessage,
  whatsappDeviceName,
  whatsappReconnectingCopy,
  whatsappStatusKey,
  whatsappStatusWord,
} from "./whatsapp-status";

const EXPIRES = Date.parse("2026-12-14T10:36:00.000Z");

function pairingCode(
  overrides: Partial<{ code: string; expires_at: string }> = {},
) {
  return {
    code: "ABCD2345",
    phone_number: "+420792266256",
    expires_at: new Date(EXPIRES).toISOString(),
    ...overrides,
  };
}

describe("WhatsApp phone pairing view", () => {
  it("counts down, formats and expires the 8-character code", () => {
    const view = pairingView(pairingCode(), EXPIRES - 47_000);
    expect(view?.secondsLeft).toBe(47);
    expect(view?.expired).toBe(false);
    expect(view?.expiring).toBe(false);
    expect(view?.shownCode).toBe("ABCD-2345");
    expect(view?.code).toBe("ABCD2345");

    const expiring = pairingView(
      pairingCode(),
      EXPIRES - PAIRING_REFRESH_LEAD_SECONDS * 1_000,
    );
    expect(expiring?.expiring).toBe(true);
    // A still-valid code is never rotated automatically before it expires.
    expect(shouldRefreshPairing(expiring, null)).toBe(false);
    expect(shouldRefreshPairing(expiring, expiring!.refreshKey)).toBe(false);

    const expired = pairingView(pairingCode(), EXPIRES);
    expect(expired?.secondsLeft).toBe(0);
    expect(expired?.expired).toBe(true);
    expect(expired?.expiring).toBe(false);
    expect(shouldRefreshPairing(expired, null)).toBe(true);
    expect(shouldRefreshPairing(expired, expired!.refreshKey)).toBe(false);
    expect(pairingView(pairingCode(), EXPIRES + 90_000)?.secondsLeft).toBe(0);
  });

  it("has nothing to show without a valid code or expiry", () => {
    expect(pairingView(null, EXPIRES)).toBeNull();
    expect(
      pairingView(pairingCode({ expires_at: "not-a-date" }), EXPIRES),
    ).toBeNull();
    expect(formatPairingCode("ABC")).toBe("ABC");
    expect(shouldRefreshPairing(null, null)).toBe(false);
  });

  it("asks for a fresh code only when a code key is expired", () => {
    const first = pairingView(pairingCode(), EXPIRES - 5_000)!;
    const second = pairingView(
      pairingCode({
        code: "WXYZ6789",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
      }),
      EXPIRES - 5_000,
    )!;
    expect(shouldRefreshPairing(second, first.refreshKey)).toBe(false);
    expect(second.refreshKey).not.toBe(first.refreshKey);
    const late = pairingView(
      pairingCode({
        code: "WXYZ6789",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
      }),
      EXPIRES + 55_000,
    )!;
    expect(shouldRefreshPairing(late, first.refreshKey)).toBe(false);
    const dead = pairingView(
      pairingCode({
        code: "WXYZ6789",
        expires_at: new Date(EXPIRES + 60_000).toISOString(),
      }),
      EXPIRES + 60_000,
    )!;
    expect(shouldRefreshPairing(dead, first.refreshKey)).toBe(true);
    expect(shouldRefreshPairing(dead, dead.refreshKey)).toBe(false);
  });
});

describe("WhatsApp pairing failure copy", () => {
  it("maps every machine code to actionable copy", () => {
    const wrong = pairingFailureCopy(
      status({ state: "error", connected: false, last_error_code: "pairing_wrong_number" }),
    );
    expect(wrong?.kind).toBe("wrong_number");
    expect(wrong?.action).toBe("edit_number");
    expect(wrong?.body).toContain("country code");

    const rate = pairingFailureCopy(
      status({ state: "error", connected: false, last_error_code: "pairing_rate_limited" }),
    );
    expect(rate?.action).toBe("qr");

    const network = pairingFailureCopy(
      status({ state: "error", connected: false, last_error_code: "network" }),
    );
    expect(network?.title).toBe("Connection lost");
    expect(network?.body).toContain("Try again");
  });

  it("surfaces the bridge's sentence when only that arrived", () => {
    const copy = pairingFailureCopy(
      status({
        state: "error",
        connected: false,
        last_error: "WhatsApp logged this device out. Link it again.",
      }),
    );
    expect(copy?.kind).toBe("unknown");
    expect(copy?.body).toContain("logged this device out");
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
      const copy = pairingFailureCopy(
        status({ state: "error", connected: false, last_error_code }),
      );
      expect(copy).not.toBeNull();
      expect(copy!.body.length).toBeGreaterThan(20);
      expect(`${copy!.title} ${copy!.body}`.toLowerCase()).not.toContain(
        "something went wrong",
      );
    }
  });

  it("ignores stale timestamps by ignoring pairing errors while reconnecting", () => {
    const reconnectingWithStaleError = status({
      state: "reconnecting",
      connected: false,
      last_error_code: "network",
      last_error: "old failure",
      updated_at: "2026-12-30T09:00:00.000Z",
    });
    expect(pairingFailureCopy(reconnectingWithStaleError)).toBeNull();
    expect(whatsappReconnectingCopy(reconnectingWithStaleError)).toBe(
      WHATSAPP_RECONNECTING_BODY,
    );
    expect(whatsappReconnectingCopy(reconnectingWithStaleError)).toContain(
      "reconnecting",
    );
    expect(whatsappReconnectingCopy(status())).toBeNull();
    expect(whatsappStatusWord(reconnectingWithStaleError)).toBe("Reconnecting…");
    expect(whatsappStatusWord(status())).toBe("Connected");
    expect(whatsappStatusWord(status({ state: "pairing", connected: false }))).toBe(
      "Pairing",
    );
    expect(whatsappStatusWord(status({ state: "error", connected: false }))).toBe(
      "Error",
    );
    expect(whatsappStatusWord(null)).toBe("Off");
  });

  it("has nothing to say while a valid attempt or connection is fine", () => {
    expect(pairingFailureCopy(null)).toBeNull();
    expect(pairingFailureCopy(status())).toBeNull();
    expect(
      pairingFailureCopy(status({ state: "pairing", connected: false })),
    ).toBeNull();
  });
});

describe("WhatsApp pairing phone and device details", () => {
  it("resolves the default country like mobile", () => {
    expect(regionFromLocale("cs-CZ")).toBe("CZ");
    expect(regionFromLocale("en_US")).toBe("US");
    expect(regionFromLocale(undefined)).toBe("CZ");
    expect(regionFromTimeZone("Europe/Prague")).toBe("CZ");
    expect(regionFromTimeZone("europe/prague")).toBe("CZ");
    expect(regionFromTimeZone("Unknown/Zone")).toBeNull();
    expect(preferredPhoneRegion("en-US", "Europe/Berlin")).toBe("DE");
    expect(preferredPhoneRegion("en-US", undefined)).toBe("US");
    expect(countryForRegion("cz").dial).toBe("420");
    expect(dialCodeForRegion("US")).toBe("1");
    expect(flagEmoji("CZ")).toBe("🇨🇿");
    expect(flagEmoji("bad")).toBe("");
  });

  it("adds the country code only when the number needs one", () => {
    expect(toInternationalDigits("+420 777 123 456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("00420 777 123 456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("0777 123 456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("420777123456", "CZ")).toBe("420777123456");
    expect(toInternationalDigits("792 266 256", "CZ")).toBe("420792266256");
    expect(toInternationalDigits("   ", "CZ")).toBe("");
  });

  it("ships the web pairing steps and device name note", () => {
    expect(WHATSAPP_PAIRING_STEPS).toHaveLength(5);
    expect(WHATSAPP_PAIRING_STEPS.join(" ")).toContain("Linked devices");
    expect(WHATSAPP_DEVICE_NAME).toBe("ppipac");
  });
});

describe("recoverable WhatsApp pairing state", () => {
  const future = new Date(EXPIRES + 60_000).toISOString();
  const serverPairing = (overrides: Record<string, unknown> = {}) => ({
    phase: "code_ready",
    active: true,
    code: "ABCD2345",
    phone_number: "+420792266256",
    expires_at: future,
    retryable: false,
    error: null,
    error_code: null,
    device_name: "ppipac",
    linked_device_name: null,
    updated_at: "2026-12-14T10:35:05.000Z",
    ...overrides,
  });

  it("parses the server's snake_case pairing payload and camelCase variants", () => {
    const parsed = parseWhatsAppPairingPayload(serverPairing(), { now: EXPIRES });
    expect(parsed).toMatchObject({
      phase: "waiting",
      status: "code_ready",
      code: "ABCD2345",
      phoneNumber: "+420792266256",
      expiresAt: future,
      deviceName: "ppipac",
    });

    const nested = parseWhatsAppPairingPayload(
      {
        pairing: {
          status: "waiting_for_approval",
          code: "wxyz-6789",
          phoneNumber: "+420777123456",
          expiresAt: future,
          deviceName: "Android (ppipac)",
        },
      },
      { now: EXPIRES },
    );
    expect(nested).toMatchObject({
      phase: "waiting",
      code: "WXYZ6789",
      phoneNumber: "+420777123456",
      deviceName: "Android (ppipac)",
    });

    const envelope = parseWhatsAppPairingPayload(
      {
        status: { state: "pairing", connected: false },
        pairing: serverPairing({ linked_device_name: "Android (ppipac)" }),
      },
      { now: EXPIRES },
    );
    expect(envelope?.phase).toBe("waiting");
    expect(envelope?.deviceName).toBe("Android (ppipac)");

    expect(parseWhatsAppPairingPayload(null)).toBeNull();
    expect(parseWhatsAppPairingPayload({})).toBeNull();
  });

  it("maps every server pairing phase and expires waiting codes by clock", () => {
    expect(normalizeWhatsAppPairingPhase("starting")).toBe("requesting");
    expect(normalizeWhatsAppPairingPhase("code_ready")).toBe("waiting");
    expect(normalizeWhatsAppPairingPhase("expired")).toBe("expired");
    expect(normalizeWhatsAppPairingPhase("failed")).toBe("error");
    expect(normalizeWhatsAppPairingPhase("abandoned")).toBe("stopped");
    expect(normalizeWhatsAppPairingPhase("linked")).toBe("linked");
    expect(normalizeWhatsAppPairingPhase("unavailable")).toBe("error");
    expect(normalizeWhatsAppPairingPhase("qr")).toBe("requesting");

    const state = parseWhatsAppPairingPayload(
      serverPairing({ expires_at: new Date(EXPIRES - 1_000).toISOString() }),
      { now: EXPIRES },
    );
    expect(state?.phase).toBe("expired");
    expect(pairingPhaseAt(state, EXPIRES)).toBe("expired");

    const live = parseWhatsAppPairingPayload(serverPairing(), { now: EXPIRES });
    expect(pairingPhaseAt(live, EXPIRES)).toBe("waiting");
    expect(pairingPhaseAt(live, EXPIRES + 60_000)).toBe("expired");
  });

  it("keeps plain status payloads separate from pairing snapshots", () => {
    expect(pairingStateFromStatus(status())).toBeNull();
    expect(
      pairingStateFromStatus(
        status({ state: "disconnected", connected: false, phone_number: null }),
      ),
    ).toBeNull();
    expect(
      pairingStateFromStatus(
        status({ state: "pairing", connected: false, phone_number: null }),
      ),
    )?.toMatchObject({ phase: "requesting" });
    const extended = pairingStateFromStatus(
      status({
        device_name: "ppipac",
        linked_device_name: "Android (ppipac)",
      }),
    );
    expect(extended?.phase).toBe("linked");
    expect(extended?.deviceName).toBe("Android (ppipac)");
  });

  it("merges replays without erasing a valid code and replaces with new codes", () => {
    const waiting = parseWhatsAppPairingPayload(serverPairing(), { now: EXPIRES })!;
    const replay = parseWhatsAppPairingPayload(
      serverPairing({ code: null, expires_at: null, phase: "starting" }),
      { now: EXPIRES },
    )!;
    const merged = mergeWhatsAppPairingState(waiting, replay);
    expect(merged?.code).toBe("ABCD2345");
    expect(merged?.expiresAt).toBe(future);
    expect(merged?.phase).toBe("waiting");

    const newer = parseWhatsAppPairingPayload(
      serverPairing({
        code: "EFGH9876",
        expires_at: new Date(EXPIRES + 120_000).toISOString(),
        updated_at: "2026-12-14T10:36:05.000Z",
      }),
      { now: EXPIRES },
    )!;
    const replaced = mergeWhatsAppPairingState(waiting, newer);
    expect(replaced?.code).toBe("EFGH9876");
    expect(replaced?.expiresAt).toBe(new Date(EXPIRES + 120_000).toISOString());

    const older = parseWhatsAppPairingPayload(
      serverPairing({
        code: "OLD23456",
        updated_at: "2026-12-14T10:34:00.000Z",
      }),
      { now: EXPIRES },
    )!;
    expect(mergeWhatsAppPairingState(waiting, older)).toBe(waiting);

    const stopped = parseWhatsAppPairingPayload(
      serverPairing({
        phase: "abandoned",
        code: null,
        expires_at: null,
        updated_at: "2026-12-14T10:36:10.000Z",
      }),
      { now: EXPIRES },
    )!;
    const afterStop = mergeWhatsAppPairingState(waiting, stopped);
    expect(afterStop?.phase).toBe("stopped");
    expect(afterStop?.code).toBeNull();

    const legacyIdle = parseWhatsAppPairingPayload({ status: "idle", phase: "idle" })!;
    expect(mergeWhatsAppPairingState(waiting, legacyIdle)?.code).toBe("ABCD2345");
  });

  it("normalizes pairing_code and pairing_state WS events", () => {
    const codeEvent = pairingStateFromEvent("whatsapp.pairing_code", {
      code: "ABCD2345",
      phone_number: "+420792266256",
      expires_at: future,
      phase: "code_ready",
      device_name: "ppipac",
    }, EXPIRES);
    expect(codeEvent).toMatchObject({ phase: "waiting", code: "ABCD2345" });

    const stateEvent = pairingStateFromEvent(
      "whatsapp.pairing_state",
      serverPairing({ phase: "expired", code: null, expires_at: null, error_code: "pairing_expired" }),
      EXPIRES,
    );
    expect(stateEvent?.phase).toBe("expired");
    expect(pairingStateFromEvent("whatsapp.pairing_code", { code: "" })).toBeNull();
    expect(pairingStateFromEvent("whatsapp.pairing_state", null)).toBeNull();
  });

  it("shows real linked device labels and never invents Android", () => {
    expect(
      linkedDeviceLabel(
        status({ linked_device_name: "Android (ppipac)" }),
        null,
      ),
    ).toBe("Android (ppipac)");
    expect(
      linkedDeviceLabel(status(), {
        phase: "linked",
        status: "linked",
        code: null,
        phoneNumber: null,
        expiresAt: null,
        error: null,
        errorCode: null,
        deviceName: "Chrome (ppipac)",
        updatedAt: null,
        sequence: null,
        explicit: true,
      }),
    ).toBe("Chrome (ppipac)");
    expect(linkedDeviceLabel(status(), null)).toBe("ppipac");
    expect(whatsappDeviceName({ device: { platform: "Android", name: "ppipac" } })).toBe(
      "Android (ppipac)",
    );
    expect(whatsappDeviceName(status())).toBeNull();
  });

  it("maps 409 already_linked, unsupported, locked and network errors to friendly copy", () => {
    const err = (statusCode: number, code: string, kind?: string) => ({
      status: statusCode,
      code,
      kind,
      message: "raw technical message",
    });
    expect(whatsappActionErrorKey(err(409, "already_linked"))).toBe(
      "connect.errors.alreadyLinked",
    );
    expect(whatsappActionErrorKey(err(400, "unsupported"))).toBe(
      "connect.errors.unsupported",
    );
    expect(whatsappActionErrorKey(err(501, "not_implemented"))).toBe(
      "connect.errors.unsupported",
    );
    expect(whatsappActionErrorKey(err(423, "locked", "locked"))).toBe(
      "connect.errors.locked",
    );
    expect(whatsappActionErrorKey(err(401, "unauthorized"))).toBe(
      "connect.errors.unauthorized",
    );
    expect(whatsappActionErrorKey(err(502, "bridge_unavailable"))).toBe(
      "connect.errors.unavailable",
    );
    expect(whatsappActionErrorKey(err(429, "pairing_rate_limited"))).toBe(
      "connect.errors.rateLimited",
    );
    expect(whatsappActionErrorKey(err(0, "server_unreachable"))).toBe(
      "connect.errors.network",
    );
    expect(whatsappActionErrorKey(err(500, "internal_error"), "refresh")).toBe(
      "connect.errors.refreshFailed",
    );
    expect(whatsappActionErrorKey(err(500, "internal_error"), "stop")).toBe(
      "connect.errors.stopFailed",
    );
    expect(whatsappActionErrorKey(err(400, "pairing_expired"))).toBe(
      "connect.errors.expired",
    );
    expect(whatsappActionErrorKey({ message: "opaque failure" })).toBe(
      "connect.errors.generic",
    );
    expect(whatsappActionErrorMessage(err(409, "already_linked"), "cs")).toBe(
      "WhatsApp je na tomto serveru už propojený. Pro spárování jiného telefonu ho nejdřív odpojte.",
    );
    expect(whatsappStatusKey(status())).toBe("connect.statusConnected");
    expect(whatsappStatusKey(status({ state: "disconnected", connected: false }))).toBe(
      "connect.statusOff",
    );
  });

  it("maps already_linked and pairing_timeout failure codes to actionable copy", () => {
    const linked = pairingFailureCopy(
      status({ state: "error", connected: false, last_error_code: "already_linked" }),
    );
    expect(linked?.kind).toBe("already_linked");
    expect(linked?.body).toContain("Unlink");
    const timeout = pairingFailureCopy(
      status({ state: "error", connected: false, last_error_code: "pairing_timeout" }),
    );
    expect(timeout?.kind).toBe("unavailable");
    expect(timeout?.body).toContain("Try again");
  });
});
