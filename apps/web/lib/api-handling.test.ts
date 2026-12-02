import { afterEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  api,
  configureApi,
  setApiToken,
} from "@/lib/api";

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
});
