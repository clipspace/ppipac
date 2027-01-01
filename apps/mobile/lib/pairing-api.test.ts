import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("expo-file-system/legacy", () => ({}));
vi.mock("expo-file-system", () => ({}));
vi.mock("expo-secure-store", () => ({}));
vi.mock("expo-sqlite/kv-store", () => ({ default: {} }));

import { ApiError } from "@ppipac/client-core";

import { api, setApiBaseUrl, setApiToken } from "./api";

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  setApiBaseUrl("http://server.test");
  setApiToken("token");
  return fetchMock;
}

function answerInOrder(items: Array<{ body: unknown; status?: number }>) {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
    const item = items.shift();
    if (!item) throw new Error("unexpected fetch call");
    return new Response(JSON.stringify(item.body), {
      status: item.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  setApiBaseUrl("http://server.test");
  setApiToken("token");
  return fetchMock;
}

function lastCall(fetchMock: ReturnType<typeof answer>) {
  const [url, init] = fetchMock.mock.calls.at(-1)!;
  return {
    path: new URL(url).pathname,
    method: init?.method ?? "GET",
    body: init?.body ? JSON.parse(String(init.body)) : null,
  };
}

const T0 = Date.parse("2026-12-14T10:36:00.000Z");
const EXPIRES = new Date(T0 + 60_000).toISOString();
const pairingBody = {
  phase: "code_ready",
  active: true,
  code: "ABCD2345",
  phone_number: "+420792266256",
  expires_at: EXPIRES,
  retryable: false,
  error: null,
  error_code: null,
  device_name: "Android (ppipac)",
  linked_device_name: null,
  updated_at: new Date(T0).toISOString(),
};
const statusBody = {
  state: "pairing",
  connected: false,
  phone_number: null,
  last_error: null,
  updated_at: new Date(T0).toISOString(),
};

afterEach(() => {
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("WhatsApp pairing API client", () => {
  it("GETs /whatsapp/pairing and parses the recoverable code/state", async () => {
    const fetchMock = answer(pairingBody);
    const snapshot = await api.whatsappPairing();
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/whatsapp/pairing",
      method: "GET",
      body: null,
    });
    expect(snapshot?.pairingCode?.code).toBe("ABCD2345");
    expect(snapshot?.pairingCode?.phone_number).toBe("+420792266256");
    expect(snapshot?.status?.state).toBe("pairing");
    expect(snapshot?.phase).toBe("code_ready");
    expect(snapshot?.deviceLabel).toBe("Android (ppipac)");
  });

  it("treats a missing pairing route on older servers as null", async () => {
    answer({ error: { code: "not_found", message: "missing" } }, 404);
    await expect(api.whatsappPairing()).resolves.toBeNull();
  });

  it("surfaces non-missing pairing read errors", async () => {
    answer({ error: { code: "locked", message: "locked" } }, 423);
    await expect(api.whatsappPairing()).rejects.toMatchObject({
      status: 423,
      code: "locked",
    });
  });

  it("POSTs /whatsapp/pairing/refresh with normalized digits", async () => {
    const fetchMock = answerInOrder([
      {
        body: {
          pairing: {
            ...pairingBody,
            code: "EFGH9876",
            expires_at: new Date(T0 + 120_000).toISOString(),
          },
          status: statusBody,
        },
        status: 202,
      },
    ]);
    const snapshot = await api.refreshWhatsAppPairing({
      phoneNumber: "+420 792 266 256",
    });
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/whatsapp/pairing/refresh",
      method: "POST",
      body: { phone_number: "420792266256" },
    });
    expect(snapshot.pairingCode?.code).toBe("EFGH9876");
    expect(snapshot.status?.state).toBe("pairing");
  });

  it("falls back to /whatsapp/session only when the refresh route is absent", async () => {
    const fetchMock = answerInOrder([
      { body: { error: { code: "not_found", message: "no route" } }, status: 404 },
      { body: { status: statusBody }, status: 202 },
    ]);
    const snapshot = await api.refreshWhatsAppPairing({
      phoneNumber: "420792266256",
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = fetchMock.mock.calls[0]!;
    expect(new URL(String(first[0])).pathname).toBe(
      "/api/v1/whatsapp/pairing/refresh",
    );
    const second = fetchMock.mock.calls[1]!;
    expect(new URL(String(second[0])).pathname).toBe(
      "/api/v1/whatsapp/session",
    );
    expect(JSON.parse(String(second[1]?.body))).toEqual({
      phone_number: "420792266256",
      restart: true,
    });
    expect(snapshot.status?.state).toBe("pairing");
  });

  it("does not hide already_linked or rate-limit errors", async () => {
    for (const [status, code] of [
      [409, "already_linked"],
      [429, "rate_limited"],
      [502, "pairing_timeout"],
    ] as const) {
      const fetchMock = answer(
        { error: { code, message: "server sentence" } },
        status,
      );
      await expect(
        api.refreshWhatsAppPairing({ phoneNumber: "420792266256" }),
      ).rejects.toBeInstanceOf(ApiError);
      await expect(
        api.refreshWhatsAppPairing({ phoneNumber: "420792266256" }),
      ).rejects.toMatchObject({ status, code });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it("subscribes/replays pairing over POST /whatsapp/pairing/subscribe", async () => {
    const fetchMock = answer({ pairing: pairingBody });
    const snapshot = await api.subscribeWhatsAppPairing();
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/whatsapp/pairing/subscribe",
      method: "POST",
      body: {},
    });
    expect(snapshot?.pairingCode?.code).toBe("ABCD2345");
  });

  it("normalizes logout's pairing-only answer into a disconnected snapshot", async () => {
    const fetchMock = answer({
      ok: true,
      pairing: {
        ...pairingBody,
        phase: "idle",
        active: false,
        code: null,
        expires_at: null,
      },
    });
    const snapshot = await api.logoutWhatsApp();
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/whatsapp/logout",
      method: "POST",
      body: null,
    });
    expect(snapshot.status?.state).toBe("disconnected");
    expect(snapshot.status?.connected).toBe(false);
    expect(snapshot.phase).toBe("idle");
  });

  it("abandons with POST /whatsapp/stop and returns the status", async () => {
    const fetchMock = answerInOrder([
      {
        body: {
          status: {
            ...statusBody,
            state: "disconnected",
            updated_at: new Date(T0 + 5_000).toISOString(),
          },
          pairing: {
            ...pairingBody,
            phase: "abandoned",
            active: false,
            code: null,
            expires_at: null,
          },
        },
        status: 202,
      },
    ]);
    const status = await api.stopWhatsApp();
    expect(lastCall(fetchMock)).toEqual({
      path: "/api/v1/whatsapp/stop",
      method: "POST",
      body: null,
    });
    expect(status.state).toBe("disconnected");
  });
});
