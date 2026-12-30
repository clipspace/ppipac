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
