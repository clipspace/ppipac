import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  api,
  configureApi,
  setApiToken,
} from "@/lib/api";
import { classifySendFailure } from "@/lib/outbox";

function jsonError(status: number, code: string, message: string): Response {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  configureApi({
    getToken: () => null,
    onUnauthorized: null,
    onLocked: null,
  });
  setApiToken(null);
  vi.unstubAllGlobals();
});

describe("api response handling", () => {
  it("parses a successful JSON response", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ chats: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(api.listChats()).resolves.toEqual({ chats: [] });
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/chats");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer token");
  });

  it("clears the session on 401", async () => {
    const onUnauthorized = vi.fn();
    const onLocked = vi.fn();
    configureApi({ onUnauthorized, onLocked });
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(401, "unauthorized", "expired")),
    );

    await expect(api.listChats()).rejects.toMatchObject({
      kind: "unauthorized",
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onLocked).not.toHaveBeenCalled();
  });

  it("reports a locked vault on 423", async () => {
    const onLocked = vi.fn();
    configureApi({ onLocked });
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(423, "locked", "unlock first")),
    );

    const error = await api.listMessages("chat").catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).kind).toBe("locked");
    expect(onLocked).toHaveBeenCalledTimes(1);
  });

  it("maps 502 to a bridge failure", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(502, "bad_gateway", "bridge down")),
    );

    await expect(api.whatsappStatus()).rejects.toMatchObject({
      kind: "bridge_unavailable",
    });
  });

  it("refuses legacy plain-storage responses with migration guidance", async () => {
    setApiToken("legacy-token");
    for (const payload of [
      {
        user: {
          id: "u1",
          username: "alice",
          storage_mode: "plain",
          created_at: "2026-01-01T00:00:00Z",
        },
        token: "legacy-token",
        vault: { version: 1, mode: "plain" },
      },
      {
        user: {
          id: "u1",
          username: "alice",
          storage_mode: "encrypted",
          created_at: "2026-01-01T00:00:00Z",
        },
        token: "legacy-token",
        vault: { version: 1, mode: "plain" },
      },
    ]) {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          new Response(JSON.stringify(payload), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        ),
      );
      const error = await api.session().catch((cause: unknown) => cause);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).code).toBe("encrypted_storage_required");
      expect((error as ApiError).displayMessage).toContain(
        "Encrypted storage is required",
      );
    }
  });

  it("maps the server's encrypted_required error to friendly copy", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(400, "encrypted_required", "encrypted required")),
    );
    const error = await api.listChats().catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe("encrypted_required");
    expect((error as ApiError).displayMessage).toContain(
      "Encrypted storage is required",
    );
  });

  it("surfaces 410 from a media download", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonError(410, "gone", "already viewed")),
    );

    await expect(api.mediaBlob("media-id")).rejects.toMatchObject({
      kind: "gone",
    });
  });

  it("wires the interactive login endpoints and bodies", async () => {
    setApiToken("token");
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ state: "code_sent", detail: "Code sent" }),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.startAccountLogin("acc-1")).resolves.toEqual({
      state: "code_sent",
      detail: "Code sent",
    });
    const calls = fetchMock.mock.calls as unknown as Array<
      [string, RequestInit]
    >;
    const [startUrl, startInit] = calls[0]!;
    expect(startUrl).toContain("/api/v1/accounts/acc-1/login/start");
    expect(startInit.method).toBe("POST");
    expect(startInit.body).toBe("{}");

    fetchMock.mockClear();
    await expect(
      api.verifyAccountLogin("acc-1", { code: "12345" }),
    ).resolves.toMatchObject({ state: "code_sent" });
    const [verifyUrl, verifyInit] = (fetchMock.mock.calls as unknown as Array<
      [string, RequestInit]
    >)[0]!;
    expect(verifyUrl).toContain("/api/v1/accounts/acc-1/login/verify");
    expect(JSON.parse(String(verifyInit.body))).toEqual({ code: "12345" });
  });

  it("parses the Snapchat browser_required login start response", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            state: "browser_required",
            detail: "Sign in to Snapchat in the browser.",
            login_url: "https://accounts.snapchat.com/v2/login",
            user_agent: "Mozilla/5.0 SnapWeb",
            cookie_domains: ["accounts.snapchat.com", ".snapchat.com"],
          }),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        ),
      ),
    );

    await expect(api.startAccountLogin("acc-1")).resolves.toEqual({
      state: "browser_required",
      detail: "Sign in to Snapchat in the browser.",
      login_url: "https://accounts.snapchat.com/v2/login",
      user_agent: "Mozilla/5.0 SnapWeb",
      cookie_domains: ["accounts.snapchat.com", ".snapchat.com"],
    });
  });

  it("rejects a login response without a state", async () => {
    setApiToken("token");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ detail: "nope" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(api.startAccountLogin("acc-1")).rejects.toMatchObject({
      code: "invalid_response",
    });
  });
});

describe("sending to a server that never answers", () => {
  it("gives up after a minute with an error that is retried", async () => {
    vi.useFakeTimers();
    try {
      setApiToken("token");
      let aborted = false;
      vi.stubGlobal(
        "fetch",
        vi.fn(
          (_url: string, init: RequestInit) =>
            new Promise((_, reject) => {
              init.signal?.addEventListener("abort", () => {
                aborted = true;
                reject(new DOMException("aborted", "AbortError"));
              });
            }),
        ),
      );
      const failure = api
        .sendMessage("chat", { client_id: "c1", text: "hi" })
        .catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(59_000);
      expect(aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      const error = await failure;
      expect(error).toMatchObject({ status: 0, code: "timeout" });
      expect(classifySendFailure(error)).toBe("network");
      expect(aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
