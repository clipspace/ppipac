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

describe("whatsappUiState", () => {
  it("maps reconnecting and transient connecting to a subtle reconnecting state", () => {
    expect(whatsappUiState(reconnecting())).toBe("reconnecting");
    expect(whatsappUiState(status({ state: "connecting", connected: false }))).toBe(
      "reconnecting",
    );
    expect(isWhatsAppLinked(reconnecting())).toBe(true);
    expect(isWhatsAppDown(reconnecting())).toBe(false);
    expect(isWhatsAppDown(status({ state: "connecting", connected: false }))).toBe(
      false,
    );
  });

  it("keeps real disconnected and error states as alarms", () => {
    for (const state of ["disconnected", "error"] as const) {
      const value = status({ state, connected: false, last_error: "boom" });
      expect(whatsappUiState(value)).toBe(state);
      expect(isWhatsAppDown(value)).toBe(true);
      expect(isWhatsAppLinked(value)).toBe(false);
    }
  });

  it("keeps pairing distinct from reconnect", () => {
    const pairing = status({
      state: "pairing",
      connected: false,
      phone_number: null,
    });
    expect(whatsappUiState(pairing)).toBe("pairing");
    expect(isWhatsAppLinked(pairing)).toBe(false);
    expect(isWhatsAppDown(pairing)).toBe(false);
  });

  it("treats a missing status as offline", () => {
    expect(whatsappUiState(null)).toBe("disconnected");
    expect(isWhatsAppDown(null)).toBe(true);
  });
});

describe("monotonic WhatsApp status", () => {
  it("ignores an older timestamp that would overwrite a fresh connected state", () => {
    const fresh = status();
    const stale = status({
      state: "disconnected",
      connected: false,
      updated_at: "2026-12-30T09:59:59.000Z",
    });
    expect(isStaleWhatsAppStatus(fresh, stale)).toBe(true);
    expect(selectWhatsAppStatus(fresh, stale)).toBe(fresh);
  });

  it("applies a newer timestamp even when it is a downgrade", () => {
    const fresh = reconnecting();
    const newerDisconnect = status({
      state: "disconnected",
      connected: false,
      updated_at: "2026-12-30T10:00:01.000Z",
    });
    expect(isStaleWhatsAppStatus(fresh, newerDisconnect)).toBe(false);
    expect(selectWhatsAppStatus(fresh, newerDisconnect)).toBe(newerDisconnect);
  });

  it("orders by timestamp first and breaks equal timestamps by sequence", () => {
    const current = status({ updated_at: "2026-12-30T10:00:05.000Z", sequence: 4 });
    const newerTimeStaleSeq = reconnecting({
      updated_at: "2026-12-30T10:00:09.000Z",
      sequence: 3,
    });
    const olderTimeHigherSeq = reconnecting({
      updated_at: "2026-12-30T09:00:00.000Z",
      sequence: 5,
    });
    const sameTimeStaleSeq = reconnecting({
      updated_at: "2026-12-30T10:00:05.000Z",
      sequence: 3,
    });
    const sameTimeNextSeq = reconnecting({
      updated_at: "2026-12-30T10:00:05.000Z",
      sequence: 5,
    });
    expect(isStaleWhatsAppStatus(current, newerTimeStaleSeq)).toBe(false);
    expect(isStaleWhatsAppStatus(current, olderTimeHigherSeq)).toBe(true);
    expect(isStaleWhatsAppStatus(current, sameTimeStaleSeq)).toBe(true);
    expect(isStaleWhatsAppStatus(current, sameTimeNextSeq)).toBe(false);
  });

  it("ignores a conflicting payload with the same revision", () => {
    const current = status({ sequence: 7 });
    const conflicting = reconnecting({ sequence: 7 });
    expect(isStaleWhatsAppStatus(current, conflicting)).toBe(true);
    // The exact same snapshot is harmless to apply.
    expect(isStaleWhatsAppStatus(current, { ...current })).toBe(false);
  });

  it("accepts older payloads that carry no timestamp or sequence", () => {
    const current = status({ updated_at: "2026-12-30T10:00:00.000Z" });
    const legacy = status({ state: "reconnecting", connected: false });
    delete (legacy as unknown as { updated_at?: string }).updated_at;
    expect(isStaleWhatsAppStatus(current, legacy)).toBe(false);
    expect(selectWhatsAppStatus(current, legacy)).toBe(legacy);
  });

  it("supports camelCase updatedAt", () => {
    const current = status({
      updated_at: undefined,
      updatedAt: "2026-12-30T10:00:10.000Z",
    });
    const stale = reconnecting({
      updated_at: undefined,
      updatedAt: "2026-12-30T10:00:00.000Z",
    });
    expect(isStaleWhatsAppStatus(current, stale)).toBe(true);
  });
});

describe("monotonic account updates", () => {
  const current = {
    id: "acc1",
    status: "connected",
    last_error: null,
    updated_at: "2026-12-30T10:00:10.000Z",
  };

  it("ignores a stale connection event", () => {
    const stale = {
      id: "acc1",
      status: "disconnected",
      last_error: null,
      updated_at: "2026-12-30T10:00:00.000Z",
    };
    expect(isStaleAccountUpdate(current, stale)).toBe(true);
  });

  it("accepts reconnecting and then connected in order", () => {
    const middle = {
      id: "acc1",
      status: "reconnecting",
      last_error: null,
      updated_at: "2026-12-30T10:00:11.000Z",
    };
    const later = {
      id: "acc1",
      status: "connected",
      last_error: null,
      updated_at: "2026-12-30T10:00:12.000Z",
    };
    expect(isStaleAccountUpdate(current, middle)).toBe(false);
    expect(isStaleAccountUpdate(middle, current)).toBe(true);
    expect(isStaleAccountUpdate(middle, later)).toBe(false);
  });

  it("merges server lists without letting an older row replace a fresh one", () => {
    const incoming = [
      {
        id: "acc1",
        status: "disconnected",
        last_error: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
      {
        id: "acc2",
        status: "connected",
        last_error: null,
        updated_at: "2026-12-30T10:00:00.000Z",
      },
    ];
    const merged = mergeAccountsByFreshness([current], incoming);
    expect(merged[0]?.status).toBe("connected");
    expect(merged[1]?.id).toBe("acc2");
  });
});
