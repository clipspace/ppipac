import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./api", () => ({
  getApiBaseUrl: () => "https://ppipac.test",
  getApiToken: () => "secret-token",
}));

import type { LinkPreview } from "./link-preview";
import {
  LINK_PREVIEW_TIMEOUT_MS,
  clearLinkPreviewCache,
  clearLinkPreviewCaches,
  fetchLinkPreview,
  getCachedLinkPreview,
  linkPreviewFailureRemaining,
  linkPreviewImageSource,
} from "./link-preview-client";

interface FetchCall {
  url: string;
  init: RequestInit | undefined;
  resolve: (response: Response) => void;
  reject: (reason?: unknown) => void;
}

function previewFor(url: string, title = "Example title"): LinkPreview {
  return {
    url,
    final_url: url,
    title,
    description: "Description",
    site_name: "Example",
    image_url: "https://cdn.example.com/card.jpg",
    favicon_url: "https://cdn.example.com/favicon.ico",
    kind: "website",
  };
}

function responseFor(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function deferredFetch(): { mock: ReturnType<typeof vi.fn>; calls: FetchCall[] } {
  const calls: FetchCall[] = [];
  const mock = vi.fn((input: unknown, init?: RequestInit) => {
    return new Promise<Response>((resolve, reject) => {
      const signal = init?.signal;
      signal?.addEventListener(
        "abort",
        () => {
          const error = new Error("Aborted");
          error.name = "AbortError";
          reject(error);
        },
        { once: true },
      );
      calls.push({ url: String(input), init, resolve, reject });
    });
  });
  return { mock, calls };
}

async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  clearLinkPreviewCache();
  vi.stubGlobal("fetch", vi.fn());
});

afterEach(() => {
  clearLinkPreviewCache();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("linkPreviewImageSource", () => {
  it("builds an authenticated server-proxy URI and never a third-party URL", () => {
    const source = linkPreviewImageSource("https://cdn.example.com/pic.jpg#frag");
    expect(source).toEqual({
      uri:
        "https://ppipac.test/api/v1/link-preview/image?url=" +
        encodeURIComponent("https://cdn.example.com/pic.jpg"),
      headers: { Authorization: "Bearer secret-token" },
    });
    expect(source?.uri.startsWith("https://ppipac.test/")).toBe(true);
  });

  it("rejects non-http(s) and credentialed URLs", () => {
    expect(linkPreviewImageSource(null)).toBeNull();
    expect(linkPreviewImageSource("data:image/png;base64,AAAA")).toBeNull();
    expect(linkPreviewImageSource("file:///tmp/x.png")).toBeNull();
    expect(linkPreviewImageSource("https://user:pass@example.com/x.png")).toBeNull();
  });
});

describe("fetchLinkPreview request state machine", () => {
  it("normalizes a bare domain to an absolute https URL before requesting", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const expected = "https://clipspace.djt-group.com/";
    const pending = fetchLinkPreview("clipspace.djt-group.com");
    expect(calls[0]?.url).toBe(
      "https://ppipac.test/api/v1/link-preview?url=" +
        encodeURIComponent(expected),
    );
    calls[0]?.resolve(responseFor(previewFor(expected)));
    await expect(pending).resolves.toEqual(previewFor(expected));
    expect(getCachedLinkPreview("clipspace.djt-group.com")).toEqual(
      previewFor(expected),
    );
  });

  it("dedupes in-flight requests and sends auth, returning the cached preview", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const url = "https://example.com/story";
    const first = fetchLinkPreview(url);
    const second = fetchLinkPreview(url);

    expect(mock).toHaveBeenCalledTimes(1);
    expect(calls[0]?.url).toBe(
      "https://ppipac.test/api/v1/link-preview?url=" +
        encodeURIComponent(url),
    );
    const headers = calls[0]?.init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer secret-token");
    expect(headers.Accept).toBe("application/json");

    const preview = previewFor(url);
    calls[0]?.resolve(responseFor(preview));
    await expect(first).resolves.toEqual(preview);
    await expect(second).resolves.toEqual(preview);
    expect(getCachedLinkPreview(url)).toEqual(preview);
  });

  it("runs at most three concurrent requests and drains the queue", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const urls = ["a", "b", "c", "d", "e"].map(
      (name) => `https://example.com/${name}`,
    );
    const promises = urls.map((url) => fetchLinkPreview(url));
    expect(mock).toHaveBeenCalledTimes(3);

    calls[0]?.resolve(responseFor(previewFor(urls[0]!)));
    await flush();
    expect(mock).toHaveBeenCalledTimes(4);

    calls[1]?.resolve(responseFor(previewFor(urls[1]!)));
    await flush();
    expect(mock).toHaveBeenCalledTimes(5);

    calls[2]?.resolve(responseFor(previewFor(urls[2]!)));
    calls[3]?.resolve(responseFor(previewFor(urls[3]!)));
    calls[4]?.resolve(responseFor(previewFor(urls[4]!)));
    const results = await Promise.all(promises);
    expect(results.map((preview) => preview.url)).toEqual(urls);
    expect(mock).toHaveBeenCalledTimes(5);
  });

  it("aborts the fetch when the only subscriber scrolls away and allows a retry", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const url = "https://example.com/away";
    const controller = new AbortController();
    const first = fetchLinkPreview(url, controller.signal);
    expect(mock).toHaveBeenCalledTimes(1);

    controller.abort();
    await expect(first).rejects.toMatchObject({ name: "AbortError" });
    const signal = calls[0]?.init?.signal as AbortSignal | undefined;
    expect(signal?.aborted).toBe(true);

    const second = fetchLinkPreview(url);
    expect(mock).toHaveBeenCalledTimes(2);
    const preview = previewFor(url);
    calls[1]?.resolve(responseFor(preview));
    await expect(second).resolves.toEqual(preview);
  });

  it("keeps a shared fetch alive while another subscriber is still waiting", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const url = "https://example.com/shared";
    const controller = new AbortController();
    const aborted = fetchLinkPreview(url, controller.signal);
    const kept = fetchLinkPreview(url);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    expect(calls[0]?.init?.signal?.aborted).toBe(false);
    const preview = previewFor(url);
    calls[0]?.resolve(responseFor(preview));
    await expect(kept).resolves.toEqual(preview);
  });

  it("times out a blackholed request without external signal and caches the failure", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const url = "https://example.com/slow";
    const pending = fetchLinkPreview(url);
    const assertion = expect(pending).rejects.toMatchObject({
      name: "TimeoutError",
    });

    await vi.advanceTimersByTimeAsync(LINK_PREVIEW_TIMEOUT_MS - 1);
    expect(calls[0]?.init?.signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await assertion;
    expect(calls[0]?.init?.signal?.aborted).toBe(true);
    expect(linkPreviewFailureRemaining(url)).toBeGreaterThan(0);
    // The queued/timed-out URL cools down instead of immediately retrying.
    await expect(fetchLinkPreview(url)).rejects.toThrow("Preview unavailable");
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it("cools down failed URLs, prunes on read, and retries after cooldown", async () => {
    const mock = vi.fn(async () => responseFor({}, 502));
    vi.stubGlobal("fetch", mock);
    const url = "https://example.com/dead";
    await expect(fetchLinkPreview(url)).rejects.toThrow("HTTP 502");
    expect(mock).toHaveBeenCalledTimes(1);
    expect(linkPreviewFailureRemaining(url)).toBeGreaterThan(0);

    await expect(fetchLinkPreview(url)).rejects.toThrow("Preview unavailable");
    expect(mock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(2 * 60 * 1000 + 1);
    expect(linkPreviewFailureRemaining(url)).toBe(0);
    mock.mockResolvedValueOnce(responseFor(previewFor(url)));
    await expect(fetchLinkPreview(url)).resolves.toEqual(previewFor(url));
    expect(mock).toHaveBeenCalledTimes(2);
  });

  it("caps the failure cache and evicts the oldest entry", async () => {
    const mock = vi.fn(async () => responseFor({}, 502));
    vi.stubGlobal("fetch", mock);
    const urls = Array.from(
      { length: 101 },
      (_, index) => `https://example.com/fail-${index}`,
    );
    for (const url of urls) {
      await expect(fetchLinkPreview(url)).rejects.toThrow("HTTP 502");
    }
    expect(linkPreviewFailureRemaining(urls[0]!)).toBe(0);
    expect(linkPreviewFailureRemaining(urls[1]!)).toBeGreaterThan(0);
    expect(linkPreviewFailureRemaining(urls[100]!)).toBeGreaterThan(0);
  });

  it("caches an LRU of 80 previews with a 30 minute TTL", async () => {
    const mock = vi.fn(async (input: unknown) => {
      const url = new URL(String(input)).searchParams.get("url") ?? "";
      return responseFor(previewFor(url));
    });
    vi.stubGlobal("fetch", mock);
    const urls = Array.from(
      { length: 80 },
      (_, index) => `https://example.com/lru-${index}`,
    );
    for (const url of urls) {
      await fetchLinkPreview(url);
    }
    // Refresh the oldest entry so the second one is the LRU victim.
    expect(getCachedLinkPreview(urls[0]!)).not.toBeNull();
    await fetchLinkPreview("https://example.com/lru-new");

    expect(getCachedLinkPreview(urls[0]!)).not.toBeNull();
    expect(getCachedLinkPreview(urls[1]!)).toBeNull();
    expect(getCachedLinkPreview("https://example.com/lru-new")).not.toBeNull();

    await vi.advanceTimersByTimeAsync(30 * 60 * 1000 + 1);
    expect(getCachedLinkPreview(urls[0]!)).toBeNull();
    const callsBefore = mock.mock.calls.length;
    await fetchLinkPreview(urls[0]!);
    expect(mock.mock.calls.length).toBe(callsBefore + 1);
  });

  it("clears previews, failures and pending requests on logout/account switch", async () => {
    const { mock, calls } = deferredFetch();
    vi.stubGlobal("fetch", mock);
    const cachedUrl = "https://example.com/private-chat";
    const cached = fetchLinkPreview(cachedUrl);
    calls[0]?.resolve(responseFor(previewFor(cachedUrl)));
    await expect(cached).resolves.toEqual(previewFor(cachedUrl));
    expect(getCachedLinkPreview(cachedUrl)).not.toBeNull();

    const deadUrl = "https://example.com/dead";
    const dead = fetchLinkPreview(deadUrl);
    calls[1]?.resolve(responseFor({}, 502));
    await expect(dead).rejects.toThrow("HTTP 502");
    expect(linkPreviewFailureRemaining(deadUrl)).toBeGreaterThan(0);

    const pendingUrl = "https://example.com/pending";
    const pending = fetchLinkPreview(pendingUrl);
    const aborted = expect(pending).rejects.toMatchObject({ name: "AbortError" });
    clearLinkPreviewCaches();
    await aborted;
    expect(calls[2]?.init?.signal?.aborted).toBe(true);
    expect(getCachedLinkPreview(cachedUrl)).toBeNull();
    expect(linkPreviewFailureRemaining(deadUrl)).toBe(0);

    const fresh = vi.fn(async () => responseFor(previewFor(deadUrl)));
    vi.stubGlobal("fetch", fresh);
    await expect(fetchLinkPreview(deadUrl)).resolves.toEqual(previewFor(deadUrl));
    expect(fresh).toHaveBeenCalledTimes(1);
  });
});
