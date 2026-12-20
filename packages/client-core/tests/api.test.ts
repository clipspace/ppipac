import { describe, expect, it, vi } from "vitest";

import {
  ApiClient,
  ApiError,
  isApiError,
  serializeQuery,
} from "../src/api.js";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function makeClient(
  fetchImpl: typeof fetch,
  overrides: { timeoutMs?: number; retries?: number } = {},
): ApiClient {
  return new ApiClient({
    baseUrl: "https://chat.test/",
    getToken: () => "secret-token",
    fetchImpl,
    ...overrides,
  });
}

describe("serializeQuery", () => {
  it("serializes strings, numbers and booleans and skips nullish values", () => {
    expect(
      serializeQuery({
        b: true,
        a: "hello world",
        n: 42,
        skipNull: null,
        skipUndefined: undefined,
      }),
    ).toBe("a=hello+world&b=true&n=42");
    expect(serializeQuery(undefined)).toBe("");
  });
});

describe("ApiClient", () => {
  it("trims trailing slashes from the base URL", () => {
    const api = makeClient(async () => jsonResponse(200, {}));
    expect(api.getBaseUrl()).toBe("https://chat.test");
    api.setBaseUrl("https://other.test///");
    expect(api.getBaseUrl()).toBe("https://other.test");
  });

  it("dedupes concurrent identical GETs and clears after settle", async () => {
    let calls = 0;
    let release!: (response: Response) => void;
    const fetchImpl = (async () => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((resolve) => {
          release = resolve;
        });
      }
      return jsonResponse(200, { ok: true });
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl);
    const first = api.get<{ ok: boolean }>("/api/v1/me", { query: { a: 1 } });
    const second = api.get<{ ok: boolean }>("/api/v1/me", { query: { a: 1 } });

    expect(calls).toBe(1);
    release(jsonResponse(200, { ok: true }));

    await expect(Promise.all([first, second])).resolves.toEqual([
      { ok: true },
      { ok: true },
    ]);

    await api.get("/api/v1/me", { query: { a: 1 } });
    expect(calls).toBe(2);
  });

  it("sends the query string, bearer token and JSON body", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seenUrl = String(input);
      seenInit = init;
      return jsonResponse(200, { id: "m1" });
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl);
    await api.post("/api/v1/messages", { text: "hi" }, { query: { limit: 2 } });

    expect(seenUrl).toBe("https://chat.test/api/v1/messages?limit=2");
    expect(seenInit?.method).toBe("POST");
    expect(seenInit?.body).toBe(JSON.stringify({ text: "hi" }));
    const headers = seenInit?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer secret-token");
    expect(headers["Content-Type"]).toBe("application/json");
  });

  it("parses the server error envelope", async () => {
    const api = makeClient(async () =>
      jsonResponse(400, {
        error: { code: "bad_request", message: "Nope" },
      }),
    );

    expect.assertions(4);
    try {
      await api.get("/api/v1/me");
    } catch (error) {
      expect(isApiError(error)).toBe(true);
      expect((error as ApiError).status).toBe(400);
      expect((error as ApiError).code).toBe("bad_request");
      expect((error as ApiError).message).toBe("Nope");
    }
  });

  it("retries GET on 5xx and then succeeds", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return calls === 1
        ? jsonResponse(500, { error: { code: "internal_error", message: "boom" } })
        : jsonResponse(200, { ok: true });
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl, { retries: 1 });
    await expect(api.get("/api/v1/me")).resolves.toEqual({ ok: true });
    expect(calls).toBe(2);
  });

  it("does not retry a 401", async () => {
    let calls = 0;
    const fetchImpl = (async () => {
      calls += 1;
      return jsonResponse(401, {
        error: { code: "unauthorized", message: "no" },
      });
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl, { retries: 2 });
    await expect(api.get("/api/v1/me")).rejects.toMatchObject({
      status: 401,
      code: "unauthorized",
    });
    expect(calls).toBe(1);
  });

  it("maps network failures to status 0", async () => {
    const fetchImpl = (async () => {
      throw new TypeError("offline");
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl, { retries: 0 });
    await expect(api.get("/api/v1/me")).rejects.toMatchObject({
      status: 0,
      code: "network_error",
    });
  });

  it("aborts on timeout", async () => {
    const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    }) as unknown as typeof fetch;

    const api = makeClient(fetchImpl, { timeoutMs: 20, retries: 0 });
    await expect(api.get("/api/v1/me")).rejects.toMatchObject({
      status: 0,
      code: "timeout",
    });
  });

  it("applies a per-request timeoutMs override on post", async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = ((_input: RequestInfo | URL, init?: RequestInit) => {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new Error("aborted"));
          });
        });
      }) as unknown as typeof fetch;

      const api = makeClient(fetchImpl, { timeoutMs: 60_000, retries: 0 });
      let settled = false;
      const request = api
        .post("/api/v1/accounts/acc1/login/start", {}, { timeoutMs: 90 })
        .then(
          () => {
            throw new Error("request should not resolve");
          },
          (error: unknown) => {
            settled = true;
            return error;
          },
        );

      await vi.advanceTimersByTimeAsync(89);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await request).toMatchObject({ status: 0, code: "timeout" });
    } finally {
      vi.useRealTimers();
    }
  });
});
