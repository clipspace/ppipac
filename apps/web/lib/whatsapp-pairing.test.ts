import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  PAIRING_CODE_TTL_SECONDS,
  pairingPhoneForRefresh,
  pairingProgressPercent,
  pairingScreenModel,
} from "./whatsapp-pairing";
import {
  mergeWhatsAppPairingState,
  pairingView,
  parseWhatsAppPairingPayload,
  shouldRefreshPairing,
  type WhatsAppPairingState,
} from "./whatsapp-status";

const T0 = Date.parse("2026-12-14T10:36:00.000Z");

function status(overrides: Record<string, unknown> = {}): WhatsAppStatus {
  return {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    updated_at: "2026-12-14T10:35:00.000Z",
    ...overrides,
  } as unknown as WhatsAppStatus;
}

function pairingState(
  overrides: Record<string, unknown> = {},
): WhatsAppPairingState {
  return parseWhatsAppPairingPayload({
    phase: "code_ready",
    code: "ABCD2345",
    phone_number: "+420792266256",
    expires_at: new Date(T0 + 60_000).toISOString(),
    updated_at: "2026-12-14T10:35:10.000Z",
    ...overrides,
  }, { now: T0 })!;
}

function code(overrides: Record<string, unknown> = {}) {
  return {
    code: "ABCD2345",
    phone_number: "+420792266256",
    expires_at: new Date(T0 + 60_000).toISOString(),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WhatsApp pairing screen model", () => {
  it("keeps a valid code stable for its whole TTL without auto-refresh", () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const state = pairingState();
    const model = pairingScreenModel({
      status: status(),
      pairingState: state,
      pairingCode: code(),
      now: Date.now(),
    });
    expect(model.screen).toBe("code");
    expect(model.phase).toBe("waiting");
    expect(model.codeView?.shownCode).toBe("ABCD-2345");
    expect(model.waitingForApproval).toBe(true);
    expect(model.canCopyCode).toBe(true);
    expect(model.refreshLabelKey).toBe("connect.refreshCode");
    expect(model.showStop).toBe(true);

    // 15 s before expiry the old web client used to rotate and wipe the socket.
    vi.advanceTimersByTime(45_000);
    const beforeExpiry = pairingScreenModel({
      status: status(),
      pairingState: state,
      pairingCode: code(),
      now: Date.now(),
    });
    expect(beforeExpiry.screen).toBe("code");
    expect(beforeExpiry.codeView?.code).toBe("ABCD2345");
    expect(beforeExpiry.codeView?.secondsLeft).toBe(15);
    expect(beforeExpiry.codeView?.expiring).toBe(true);
    expect(
      shouldRefreshPairing(
        pairingView(code(), Date.now()),
        null,
      ),
    ).toBe(false);

    // The same code and expiry remain visible right up to zero.
    vi.advanceTimersByTime(14_000);
    expect(
      pairingScreenModel({
        status: status(),
        pairingState: state,
        pairingCode: code(),
        now: Date.now(),
      }).screen,
    ).toBe("code");

    vi.advanceTimersByTime(1_000);
    const expired = pairingScreenModel({
      status: status(),
      pairingState: state,
      pairingCode: code(),
      now: Date.now(),
    });
    expect(expired.screen).toBe("expired");
    expect(expired.phase).toBe("expired");
    expect(expired.codeExpired).toBe(true);
    expect(expired.statementKey).toBe("connect.codeExpiredTitle");
    expect(expired.canCopyCode).toBe(false);
    expect(expired.showGetNewCode).toBe(true);
  });

  it("keeps the current code visible while an explicit refresh is in flight and replaces it on arrival", () => {
    const state = pairingState();
    const refreshing = pairingScreenModel({
      status: status(),
      pairingState: state,
      pairingCode: code(),
      now: T0 + 10_000,
      refreshing: true,
    });
    expect(refreshing.screen).toBe("code");
    expect(refreshing.codeView?.code).toBe("ABCD2345");

    const replacement = parseWhatsAppPairingPayload(
      {
        phase: "code_ready",
        code: "EFGH9876",
        phone_number: "+420792266256",
        expires_at: new Date(T0 + 120_000).toISOString(),
        updated_at: new Date(T0 + 11_000).toISOString(),
      },
      { now: T0 + 11_000 },
    )!;
    const merged = mergeWhatsAppPairingState(state, replacement)!;
    expect(merged.code).toBe("EFGH9876");
    const next = pairingScreenModel({
      status: status(),
      pairingState: merged,
      pairingCode: {
        code: merged.code!,
        phone_number: merged.phoneNumber!,
        expires_at: merged.expiresAt!,
      },
      now: T0 + 11_000,
      refreshing: false,
    });
    expect(next.screen).toBe("code");
    expect(next.codeView?.shownCode).toBe("EFGH-9876");
  });

  it("shows an expired restart as explicit and starts a new attempt only after the snapshot arrives", () => {
    const expiredState = pairingState({
      phase: "expired",
      code: null,
      expires_at: null,
      error_code: "pairing_expired",
      error: "The pairing code expired. Get a new code.",
    });
    const expired = pairingScreenModel({
      status: status(),
      pairingState: expiredState,
      pairingCode: null,
      now: T0 + 60_000,
    });
    expect(expired.screen).toBe("expired");
    expect(expired.phoneNumber).toBe("+420792266256");

    const restarting = pairingScreenModel({
      status: status(),
      pairingState: expiredState,
      pairingCode: null,
      now: T0 + 61_000,
      refreshing: true,
    });
    expect(restarting.screen).toBe("expired");

    const fresh = pairingState({
      code: "WXYZ6789",
      expires_at: new Date(T0 + 121_000).toISOString(),
      updated_at: new Date(T0 + 62_000).toISOString(),
    });
    const after = pairingScreenModel({
      status: status(),
      pairingState: fresh,
      pairingCode: null,
      now: T0 + 62_000,
      refreshing: false,
    });
    expect(after.screen).toBe("code");
    expect(after.codeView?.shownCode).toBe("WXYZ-6789");
  });

  it("recovers the code/expiry/status after reload, WS reconnect or resume", () => {
    // Fresh panel after reload: only a plain pairing status, no code yet.
    const reloading = pairingScreenModel({
      status: status({ state: "pairing" }),
      pairingState: null,
      pairingCode: null,
      now: T0,
    });
    expect(reloading.screen).toBe("requesting");
    expect(reloading.showStop).toBe(true);

    // REST snapshot or WS replay restores the same code/expiry.
    const replay = pairingScreenModel({
      status: status({ state: "pairing" }),
      pairingState: pairingState(),
      pairingCode: null,
      now: T0 + 5_000,
    });
    expect(replay.screen).toBe("code");
    expect(replay.codeView?.code).toBe("ABCD2345");
    expect(replay.codeView?.secondsLeft).toBe(55);

    // A reconnect replay with the same code does not flicker or change expiry.
    const again = pairingScreenModel({
      status: status({ state: "pairing" }),
      pairingState: pairingState(),
      pairingCode: code(),
      now: T0 + 6_000,
    });
    expect(again.codeView?.refreshKey).toBe(replay.codeView?.refreshKey);
    expect(again.codeView?.expiresAt).toBe(replay.codeView?.expiresAt);
  });

  it("shows requesting, waiting, stopped and linked phases clearly", () => {
    const requesting = pairingScreenModel({
      status: status({ state: "pairing" }),
      pairingState: pairingState({
        phase: "starting",
        code: null,
        expires_at: null,
      }),
      pairingCode: null,
      now: T0,
    });
    expect(requesting.screen).toBe("requesting");
    expect(requesting.statementKey).toBe("connect.requestingCode");

    const waiting = pairingScreenModel({
      status: status({ state: "pairing" }),
      pairingState: pairingState({
        phase: "waiting",
        code: null,
        expires_at: null,
      }),
      pairingCode: null,
      now: T0,
    });
    expect(waiting.screen).toBe("waiting");
    expect(waiting.waitingForApproval).toBe(true);
    expect(waiting.showGetNewCode).toBe(true);

    const stopped = pairingScreenModel({
      status: status(),
      pairingState: pairingState({
        phase: "abandoned",
        code: null,
        expires_at: null,
        updated_at: new Date(T0 + 1_000).toISOString(),
      }),
      pairingCode: null,
      now: T0,
    });
    expect(stopped.screen).toBe("stopped");
    expect(stopped.statementKey).toBe("connect.pairingStoppedTitle");
    expect(stopped.showGetNewCode).toBe(true);

    const editing = pairingScreenModel({
      status: status(),
      pairingState: pairingState({ phase: "abandoned", code: null, expires_at: null }),
      pairingCode: null,
      now: T0,
      editNumber: true,
    });
    expect(editing.screen).toBe("phone");

    const linked = pairingScreenModel({
      status: status({
        state: "connected",
        connected: true,
        phone_number: "+420792266256",
        linked_device_name: "Android (ppipac)",
      }),
      pairingState: null,
      pairingCode: null,
      now: T0,
    });
    expect(linked.screen).toBe("connected");
    expect(linked.phase).toBe("linked");
    expect(linked.deviceName).toBe("Android (ppipac)");
    expect(linked.statementKey).toBe("connect.connected");

    const linkedUnknown = pairingScreenModel({
      status: status({
        state: "connected",
        connected: true,
        phone_number: "+420792266256",
      }),
      pairingState: null,
      pairingCode: null,
      now: T0,
    });
    expect(linkedUnknown.deviceName).toBe("ppipac");
    expect(linkedUnknown.deviceName).not.toContain("Android");
  });

  it("maps failure states and expired failures to the right screens", () => {
    const rate = pairingScreenModel({
      status: status({
        state: "error",
        connected: false,
        last_error_code: "pairing_rate_limited",
      }),
      pairingState: null,
      pairingCode: null,
      now: T0,
    });
    expect(rate.screen).toBe("failure");
    expect(rate.failure?.kind).toBe("rate_limited");
    expect(rate.failure?.action).toBe("qr");
    expect(rate.statementKey).toBe("common.tryAgain");

    const already = pairingScreenModel({
      status: status(),
      pairingState: pairingState({
        phase: "failed",
        code: null,
        expires_at: null,
        error_code: "already_linked",
        error: "already linked",
      }),
      pairingCode: null,
      now: T0,
    });
    expect(already.screen).toBe("failure");
    expect(already.failure?.kind).toBe("already_linked");

    const expired = pairingScreenModel({
      status: status({
        state: "error",
        connected: false,
        last_error_code: "pairing_expired",
      }),
      pairingState: null,
      pairingCode: null,
      now: T0,
    });
    expect(expired.screen).toBe("expired");
    expect(expired.statementKey).toBe("connect.codeExpiredTitle");
  });

  it("keeps the phone number available for explicit refresh and startup", () => {
    expect(
      pairingPhoneForRefresh({
        codeView: pairingView(code(), T0),
        pairingState: null,
        status: null,
        lastPhone: "777 123 456",
        resolved: "420777123456",
      }),
    ).toBe("420792266256");
    expect(
      pairingPhoneForRefresh({
        pairingState: pairingState(),
        lastPhone: "+420 777 123 456",
      }),
    ).toBe("420792266256");
    expect(
      pairingPhoneForRefresh({
        pairingState: null,
        status: status({ phone_number: "+420 777 123 456" }),
      }),
    ).toBe("420777123456");
    expect(
      pairingPhoneForRefresh({
        status: status(),
        lastPhone: "777 123 456",
      }),
    ).toBe("777123456");
    expect(pairingPhoneForRefresh({ status: status() })).toBe("");
  });

  it("computes a bounded expiry progress percentage", () => {
    expect(pairingProgressPercent(60)).toBe(100);
    expect(pairingProgressPercent(30)).toBe(50);
    expect(pairingProgressPercent(0)).toBe(0);
    expect(pairingProgressPercent(90)).toBe(100);
    expect(pairingProgressPercent(-5)).toBe(0);
    expect(pairingProgressPercent(30, 120)).toBe(25);
    expect(PAIRING_CODE_TTL_SECONDS).toBe(60);
  });
});

describe("WhatsApp pairing WS replay events", () => {
  it("parses whatsapp.pairing_state and narrows its event type", async () => {
    const { isPairingStateEvent, parseRealtimeEvent } = await import("./ws");
    const parsed = parseRealtimeEvent(
      JSON.stringify({
        type: "whatsapp.pairing_state",
        data: {
          phase: "code_ready",
          active: true,
          code: "ABCD2345",
          phone_number: "+420792266256",
          expires_at: new Date(T0 + 60_000).toISOString(),
          retryable: false,
          device_name: "ppipac",
          linked_device_name: null,
          updated_at: new Date(T0).toISOString(),
        },
      }),
    );
    expect(parsed).not.toBeNull();
    expect(parsed !== null && isPairingStateEvent(parsed)).toBe(true);
    if (parsed && isPairingStateEvent(parsed)) {
      expect(parsed.data.phase).toBe("code_ready");
    }
    const providerSource = readFileSync(
      fileURLToPath(
        new URL("../components/realtime-provider.tsx", import.meta.url),
      ),
      "utf8",
    );
    expect(providerSource).toContain("pairingStateFromEvent");
    expect(providerSource).toContain("isPairingStateEvent");
    expect(providerSource).toContain("setPairingState");
    expect(providerSource).toContain("pairingState");
  });
});
