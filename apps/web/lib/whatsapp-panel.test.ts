import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WhatsAppStatus } from "@ppipac/contracts";

import { parseWhatsAppPairingPayload } from "./whatsapp-status";

const state = vi.hoisted(() => ({
  realtime: null as unknown as Record<string, unknown>,
}));

vi.mock("@/components/providers", () => ({
  useAuth: () => ({ token: "test-token" }),
}));

vi.mock("@/components/realtime-provider", () => ({
  useRealtime: () => state.realtime,
}));

vi.mock("@/components/ui/dialog", async () => {
  const React = await import("react");
  return {
    Modal: ({ children }: { children?: React.ReactNode }) =>
      React.createElement("div", { "data-modal": "open" }, children),
  };
});

vi.mock("@/components/ui/confirm", async () => {
  const React = await import("react");
  return {
    ConfirmDialog: ({ open, title }: { open?: boolean; title?: string }) =>
      open ? React.createElement("div", { "data-confirm": title ?? "" }) : null,
  };
});

vi.mock("react-qr-code", async () => {
  const React = await import("react");
  return {
    default: ({ value }: { value: string }) =>
      React.createElement("div", { "data-qr": value }),
  };
});

vi.mock("@/lib/i18n", async () => {
  const locales = await import("@/lib/i18n/locales");
  return {
    useI18n: () => ({
      locale: "en",
      t: (key: string, params?: Record<string, string | number>) =>
        locales.translate("en", key as never, params),
      setLocale: vi.fn(),
      locales: locales.LOCALES,
    }),
  };
});

vi.mock("@/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    code: string;
    kind: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
      this.kind =
        status === 423
          ? "locked"
          : status === 409
            ? "conflict"
            : status === 502
              ? "bridge_unavailable"
              : "unknown";
    }
  },
  api: {
    whatsappStatus: vi.fn(),
    logoutWhatsApp: vi.fn(),
  },
}));

import { WhatsAppPanel } from "@/components/whatsapp-panel";

const T0 = Date.parse("2026-12-14T10:36:00.000Z");
const EXPIRES = new Date(T0 + 60_000).toISOString();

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

function pairingState(overrides: Record<string, unknown> = {}) {
  return parseWhatsAppPairingPayload(
    {
      phase: "code_ready",
      code: "ABCD2345",
      phone_number: "+420792266256",
      expires_at: EXPIRES,
      updated_at: "2026-12-14T10:35:05.000Z",
      ...overrides,
    },
    { now: T0 },
  )!;
}

function setRealtime(overrides: Record<string, unknown> = {}) {
  state.realtime = {
    readyCount: 1,
    bridgeStatus: status(),
    setBridgeStatus: vi.fn(),
    qr: null,
    clearQr: vi.fn(),
    pairingCode: null,
    pairingState: null,
    setPairingState: vi.fn(),
    clearPairingCode: vi.fn(),
    ...overrides,
  };
}

function renderPanel() {
  return renderToStaticMarkup(
    createElement(WhatsAppPanel, { open: true, onClose: () => undefined }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  setRealtime();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("WhatsAppPanel pairing UX", () => {
  it("renders a stable valid code, countdown progress and explicit actions", () => {
    const pairing = pairingState();
    setRealtime({
      bridgeStatus: status({ state: "pairing" }),
      pairingState: pairing,
      pairingCode: {
        code: "ABCD2345",
        phone_number: "+420792266256",
        expires_at: EXPIRES,
      },
    });
    const html = renderPanel();
    expect(html).toContain("ABCD-2345");
    expect(html).toContain("Waiting for approval on your phone…");
    expect(html).toContain("Expires in 1:00");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Pairing code expiry"');
    expect(html).toContain('aria-valuenow="100"');
    expect(html).toContain('aria-live="off"');
    expect(html).toContain("motion-reduce:transition-none");
    expect(html).toContain("Get new code");
    expect(html).toContain("Stop pairing");
    expect(html).toContain("Use another number");
    expect(html).toContain('aria-live="polite"');
    expect(state.realtime).toBeTruthy();
  });

  it("renders the friendly expired state with a new-code button after the TTL", () => {
    setRealtime({
      bridgeStatus: status({ state: "pairing" }),
      pairingState: pairingState({
        phase: "code_ready",
        expires_at: new Date(T0 - 1_000).toISOString(),
      }),
      pairingCode: {
        code: "ABCD2345",
        phone_number: "+420792266256",
        expires_at: new Date(T0 - 1_000).toISOString(),
      },
    });
    const html = renderPanel();
    expect(html).not.toContain("ABCD-2345");
    expect(html).toContain("That code expired");
    expect(html).toContain("Code expired — get a new code.");
    expect(html).toContain("Get a new code");
    expect(html).toContain("Scan a QR code instead");
    expect(html).toContain("Use another number");
  });

  it("renders requesting, stopped and failed phases", () => {
    setRealtime({
      bridgeStatus: status({ state: "pairing" }),
      pairingState: parseWhatsAppPairingPayload(
        { phase: "starting", active: true, updated_at: new Date(T0).toISOString() },
        { now: T0 },
      ),
    });
    let html = renderPanel();
    expect(html).toContain("Requesting a code from WhatsApp…");
    expect(html).toContain("Stop pairing");

    setRealtime({
      pairingState: parseWhatsAppPairingPayload(
        {
          phase: "abandoned",
          phone_number: "+420792266256",
          updated_at: new Date(T0 + 1_000).toISOString(),
        },
        { now: T0 },
      ),
    });
    html = renderPanel();
    expect(html).toContain("Pairing stopped");
    expect(html).toContain("No code is active.");
    expect(html).toContain("Get a new code");

    setRealtime({
      pairingState: parseWhatsAppPairingPayload(
        {
          phase: "failed",
          error_code: "already_linked",
          error: "This WhatsApp account is already linked.",
          updated_at: new Date(T0 + 2_000).toISOString(),
        },
        { now: T0 },
      ),
    });
    html = renderPanel();
    expect(html).toContain("WhatsApp is already linked");
    expect(html).toContain("Unlink it first to pair a different phone.");
    expect(html).toContain("Unlink WhatsApp");
    expect(html).toContain("Use another number");
  });

  it("shows the real linked device label and never invents Android", () => {
    setRealtime({
      bridgeStatus: status({
        state: "connected",
        connected: true,
        phone_number: "+420792266256",
        linked_device_name: "Android (ppipac)",
      }),
    });
    let html = renderPanel();
    expect(html).toContain("Linked device");
    expect(html).toContain("Linked as Android (ppipac)");
    expect(html).toContain("Unlink WhatsApp");

    setRealtime({
      bridgeStatus: status({
        state: "connected",
        connected: true,
        phone_number: "+420792266256",
      }),
    });
    html = renderPanel();
    expect(html).toContain("Linked as ppipac");
    expect(html).not.toContain("Android");
  });

  it("renders the phone-number entry surface with localized device note and QR action", () => {
    setRealtime({
      bridgeStatus: status(),
      pairingState: null,
    });
    const html = renderPanel();
    expect(html).toContain('id="whatsapp-phone"');
    expect(html).toContain("Scan a QR code instead");
    expect(html).toContain("Show code");
    expect(html).toContain("WhatsApp lists this server as ppipac.");
    expect(html).toContain('aria-live="polite"');
  });

  it("wires REST/WS recovery, explicit refresh, stop and no silent rotation", () => {
    const source = readFileSync(
      fileURLToPath(new URL("../components/whatsapp-panel.tsx", import.meta.url)),
      "utf8",
    );
    expect(source).toContain("subscribeWhatsAppPairing");
    expect(source).toContain("refreshWhatsAppPairing");
    expect(source).toContain("stopWhatsAppSessionWithPairing");
    expect(source).toContain("whatsappActionErrorMessage");
    expect(source).toContain("visibilitychange");
    expect(source).toContain('"focus"');
    expect(source).toContain("readyCount");
    expect(source).toContain("aria-live=\"off\"");
    expect(source).toContain("role=\"progressbar\"");
    expect(source).toContain("motion-reduce:transition-none");
    expect(source).not.toContain("shouldRefreshPairing");
    expect(source).not.toContain("refreshedKey");
  });
});
