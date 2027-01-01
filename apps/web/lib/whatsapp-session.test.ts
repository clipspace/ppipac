import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getWhatsAppPairing,
  parseWhatsAppPairingSnapshot,
  refreshWhatsAppPairing,
  startWhatsAppSession,
  startWhatsAppSessionWithPairing,
  stopWhatsAppSession,
  stopWhatsAppSessionWithPairing,
  subscribeWhatsAppPairing,
} from "@/components/whatsapp-session";

const T0 = Date.parse("2026-12-14T10:36:00.000Z");
const EXPIRES = new Date(T0 + 60_000).toISOString();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const pairingBody = {
  phase: "code_ready",
  active: true,
  code: "ABCD2345",
  phone_number: "+420792266256",
  expires_at: EXPIRES,
  retryable: false,
  error: null,
  error_code: null,
  device_name: "ppipac",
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

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    Promise.resolve(handler(String(input), init)),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("WhatsApp session pairing API", () => {
  it("reads and parses GET /whatsapp/pairing snapshots", async () => {
    const fetchMock = stubFetch((url) => {
      expect(url).toContain("/whatsapp/pairing");
      expect(url).not.toContain("/refresh");
      return jsonResponse({ pairing: pairingBody, status: statusBody });
    });
    const snapshot = await getWhatsAppPairing("tok");
    expect(snapshot?.pairing).toMatchObject({
      phase: "waiting",
      code: "ABCD2345",
      phoneNumber: "+420792266256",
      expiresAt: EXPIRES,
    });
    expect(snapshot?.status?.state).toBe("pairing");
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.method).toBe("GET");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok");
    expect(String(init.body ?? "")).toBe("");
  });

  it("subscribes for WS replay and falls back to GET pairing on older servers", async () => {
    const subscribeFetch = stubFetch((url, init) => {
      expect(url).toContain("/whatsapp/pairing/subscribe");
      expect(init?.method).toBe("POST");
      return jsonResponse({ pairing: pairingBody });
    });
    const snapshot = await subscribeWhatsAppPairing("tok");
    expect(snapshot?.pairing).toMatchObject({
      phase: "waiting",
      code: "ABCD2345",
    });
    expect(subscribeFetch).toHaveBeenCalledTimes(1);

    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "not_found", message: "no route" } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(jsonResponse(pairingBody));
    vi.stubGlobal("fetch", fallbackFetch);
    const fallback = await subscribeWhatsAppPairing("tok");
    expect(fallback?.pairing?.code).toBe("ABCD2345");
    expect(String(fallbackFetch.mock.calls[0]![0])).toContain(
      "/whatsapp/pairing/subscribe",
    );
    expect(String(fallbackFetch.mock.calls[1]![0])).toContain("/whatsapp/pairing");
    expect(fallbackFetch.mock.calls[1]![1]!.method).toBe("GET");
  });

  it("treats a missing pairing route on older servers as unsupported, not an error", async () => {
    for (const code of ["not_found", "unsupported_capability"]) {
      stubFetch(
        () =>
          new Response(
            JSON.stringify({ error: { code, message: "missing" } }),
            { status: code === "not_found" ? 404 : 501, headers: { "content-type": "application/json" } },
          ),
      );
      await expect(getWhatsAppPairing("tok")).resolves.toBeNull();
    }
  });

  it("surfaces non-unsupported pairing read errors as ApiError", async () => {
    stubFetch(
      () =>
        new Response(
          JSON.stringify({ error: { code: "locked", message: "locked" } }),
          { status: 423, headers: { "content-type": "application/json" } },
        ),
    );
    await expect(getWhatsAppPairing("tok")).rejects.toMatchObject({
      status: 423,
      code: "locked",
      kind: "locked",
    });
  });

  it("parses bare, nested and extended status payloads", () => {
    expect(parseWhatsAppPairingSnapshot(pairingBody).pairing?.code).toBe("ABCD2345");
    expect(
      parseWhatsAppPairingSnapshot({ data: { pairing: pairingBody } }).pairing?.code,
    ).toBe("ABCD2345");
    expect(parseWhatsAppPairingSnapshot(statusBody).pairing?.phase).toBe("requesting");
    expect(
      parseWhatsAppPairingSnapshot({
        status: { ...statusBody, state: "connected", connected: true, linked_device_name: "Android (ppipac)" },
      }).pairing?.deviceName,
    ).toBe("Android (ppipac)");
  });

  it("starts a phone session with digits and returns status plus pairing snapshot", async () => {
    const fetchMock = stubFetch((url, init) => {
      expect(url).toContain("/whatsapp/session");
      const body = JSON.parse(String(init?.body));
      expect(body).toEqual({ phone_number: "420792266256" });
      return jsonResponse({ status: statusBody, pairing: pairingBody }, 202);
    });
    const snapshot = await startWhatsAppSessionWithPairing("tok", {
      phoneNumber: "+420 792 266 256",
    });
    expect(snapshot.status?.state).toBe("pairing");
    expect(snapshot.pairing?.code).toBe("ABCD2345");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    stubFetch(() => jsonResponse({ status: statusBody }, 202));
    const plain = await startWhatsAppSession("tok", { phoneNumber: "420792266256" });
    expect(plain.state).toBe("pairing");
  });

  it("uses the explicit refresh endpoint and falls back to session start only when absent", async () => {
    const refreshFetch = stubFetch((url, init) => {
      expect(url).toContain("/whatsapp/pairing/refresh");
      expect(init?.method).toBe("POST");
      expect(JSON.parse(String(init?.body))).toEqual({
        phone_number: "420792266256",
      });
      return jsonResponse({
        pairing: {
          ...pairingBody,
          code: "EFGH9876",
          expires_at: new Date(T0 + 120_000).toISOString(),
        },
        status: statusBody,
      });
    });
    const refreshed = await refreshWhatsAppPairing("tok", {
      phoneNumber: "420792266256",
    });
    expect(refreshed.pairing?.code).toBe("EFGH9876");
    expect(refreshFetch).toHaveBeenCalledTimes(1);

    const replaceFetch = stubFetch((url, init) => {
      expect(url).toContain("/whatsapp/pairing/refresh");
      expect(JSON.parse(String(init?.body))).toEqual({
        phone_number: "420792266256",
        replace: true,
      });
      return jsonResponse({ pairing: pairingBody, status: statusBody }, 202);
    });
    await refreshWhatsAppPairing("tok", {
      phoneNumber: "420792266256",
      replace: true,
    });
    expect(replaceFetch).toHaveBeenCalledTimes(1);

    const fallbackFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: "not_found", message: "no route" } }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ status: statusBody }, 202));
    vi.stubGlobal("fetch", fallbackFetch);
    const fallback = await refreshWhatsAppPairing("tok", {
      phoneNumber: "420 792 266 256",
    });
    expect(fallbackFetch).toHaveBeenCalledTimes(2);
    expect(String(fallbackFetch.mock.calls[0]![0])).toContain(
      "/whatsapp/pairing/refresh",
    );
    expect(String(fallbackFetch.mock.calls[1]![0])).toContain("/whatsapp/session");
    expect(JSON.parse(String(fallbackFetch.mock.calls[1]![1]!.body))).toEqual({
      phone_number: "420792266256",
      restart: true,
    });
    expect(fallback.status?.state).toBe("pairing");
  });

  it("does not retry or hide 409 already_linked, rate limits or locked failures", async () => {
    for (const [status, code] of [
      [409, "already_linked"],
      [429, "rate_limited"],
      [423, "locked"],
    ] as const) {
      const fetchMock = stubFetch(
        () =>
          new Response(
            JSON.stringify({ error: { code, message: "server sentence" } }),
            { status, headers: { "content-type": "application/json" } },
          ),
      );
      await expect(
        refreshWhatsAppPairing("tok", { phoneNumber: "420792266256" }),
      ).rejects.toMatchObject({ status, code });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("stops/abandons an unfinished pairing attempt", async () => {
    const fetchMock = stubFetch((url, init) => {
      expect(url).toContain("/whatsapp/stop");
      expect(init?.method).toBe("POST");
      expect(init?.body).toBeUndefined();
      return jsonResponse(
        {
          status: {
            ...statusBody,
            state: "disconnected",
            connected: false,
            updated_at: new Date(T0 + 5_000).toISOString(),
          },
        },
        202,
      );
    });
    const snapshot = await stopWhatsAppSessionWithPairing("tok");
    expect(snapshot.status?.state).toBe("disconnected");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    stubFetch(() =>
      jsonResponse(
        { status: { ...statusBody, state: "disconnected", connected: false } },
        202,
      ),
    );
    await expect(stopWhatsAppSession("tok")).resolves.toMatchObject({
      state: "disconnected",
    });
  });
});
