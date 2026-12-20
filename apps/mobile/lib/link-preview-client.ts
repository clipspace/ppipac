/**
 * Client-side link-preview fetching, deduplication, LRU cache and request
 * queue. One module-level map survives FlashList recycling and chat switches,
 * so a URL is fetched once and shared by every message that contains it.
 */

import { getApiBaseUrl, getApiToken } from "./api";
import {
  normalizeLinkPreview,
  normalizeUrl,
  type LinkPreview,
} from "./link-preview";

const CACHE_TTL_MS = 30 * 60 * 1000;
const FAILURE_TTL_MS = 2 * 60 * 1000;
const MAX_CACHE_ENTRIES = 80;
const MAX_FAILURE_ENTRIES = 100;
const MAX_CONCURRENT_REQUESTS = 3;
/** Hard per-fetch timeout so a blackholed request cannot hold a queue slot. */
export const LINK_PREVIEW_TIMEOUT_MS = 10_000;

interface CacheEntry {
  preview: LinkPreview;
  expiresAt: number;
}

interface Waiter {
  resolve: (preview: LinkPreview) => void;
  reject: (error: unknown) => void;
  cleanup?: () => void;
}

interface PendingRequest {
  url: string;
  controller: AbortController;
  waiters: Set<Waiter>;
  started: boolean;
  timedOut: boolean;
  timeout: ReturnType<typeof setTimeout> | null;
}

const previewCache = new Map<string, CacheEntry>();
const failureCache = new Map<string, number>();
const pending = new Map<string, PendingRequest>();
const queue: string[] = [];
let activeRequests = 0;

function abortError(): Error {
  const error = new Error("Link preview request aborted");
  error.name = "AbortError";
  return error;
}

function timeoutError(): Error {
  const error = new Error("Link preview request timed out");
  error.name = "TimeoutError";
  return error;
}

function pruneFailureCache(now: number): void {
  for (const [url, until] of failureCache) {
    if (until <= now) failureCache.delete(url);
  }
}

/** Milliseconds until a failed URL may be retried; 0 when retry is allowed. */
export function linkPreviewFailureRemaining(
  rawUrl: string,
  now = Date.now(),
): number {
  const url = normalizeUrl(rawUrl);
  if (!url) return 0;
  pruneFailureCache(now);
  const until = failureCache.get(url);
  return until !== undefined && until > now ? until - now : 0;
}

/**
 * Authenticated server-proxy source for a preview image or favicon. The device
 * only talks to the ppipac server; the server fetches the third-party image
 * under the SSRF guard, so viewing a chat never leaks the phone's IP or UA.
 */
export function linkPreviewImageSource(
  rawUrl: string | null | undefined,
): { uri: string; headers: Record<string, string> } | null {
  if (!rawUrl) return null;
  const url = normalizeUrl(rawUrl);
  if (!url) return null;
  const token = getApiToken();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return {
    uri: `${getApiBaseUrl()}/api/v1/link-preview/image?url=${encodeURIComponent(url)}`,
    headers,
  };
}

function storeSuccess(url: string, preview: LinkPreview, now: number): void {
  if (previewCache.size >= MAX_CACHE_ENTRIES && !previewCache.has(url)) {
    const oldest = previewCache.keys().next().value;
    if (oldest !== undefined) previewCache.delete(oldest);
  }
  previewCache.set(url, { preview, expiresAt: now + CACHE_TTL_MS });
  failureCache.delete(url);
}

function storeFailure(url: string, now: number): void {
  pruneFailureCache(now);
  if (failureCache.size >= MAX_FAILURE_ENTRIES && !failureCache.has(url)) {
    const oldest = failureCache.keys().next().value;
    if (oldest !== undefined) failureCache.delete(oldest);
  }
  failureCache.set(url, now + FAILURE_TTL_MS);
}

/** Synchronous cache read for first render (avoids a skeleton flash). */
export function getCachedLinkPreview(rawUrl: string, now = Date.now()): LinkPreview | null {
  const url = normalizeUrl(rawUrl);
  if (!url) return null;
  const entry = previewCache.get(url);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    previewCache.delete(url);
    return null;
  }
  // Refresh LRU position.
  previewCache.delete(url);
  previewCache.set(url, entry);
  return entry.preview;
}

function cancelEntry(entry: PendingRequest): void {
  if (entry.timeout !== null) {
    clearTimeout(entry.timeout);
    entry.timeout = null;
  }
  if (pending.get(entry.url) === entry) pending.delete(entry.url);
  if (entry.started) {
    entry.controller.abort();
    return;
  }
  const index = queue.indexOf(entry.url);
  if (index >= 0) queue.splice(index, 1);
}

function finishEntry(
  entry: PendingRequest,
  settle: (waiter: Waiter) => void,
): void {
  for (const waiter of [...entry.waiters]) {
    entry.waiters.delete(waiter);
    waiter.cleanup?.();
    settle(waiter);
  }
}

async function runEntry(entry: PendingRequest): Promise<void> {
  try {
    const token = getApiToken();
    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const endpoint = `${getApiBaseUrl()}/api/v1/link-preview?url=${encodeURIComponent(
      entry.url,
    )}`;
    const response = await fetch(endpoint, {
      headers,
      signal: entry.controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Link preview failed with HTTP ${response.status}`);
    }
    const json: unknown = await response.json();
    const preview = normalizeLinkPreview(json);
    if (!preview) throw new Error("Link preview response was invalid");
    storeSuccess(entry.url, preview, Date.now());
    finishEntry(entry, (waiter) => waiter.resolve(preview));
  } catch (error) {
    let failure: unknown = error;
    if (entry.timedOut) {
      failure = timeoutError();
      storeFailure(entry.url, Date.now());
    } else if (!entry.controller.signal.aborted) {
      storeFailure(entry.url, Date.now());
    }
    finishEntry(entry, (waiter) => waiter.reject(failure));
  } finally {
    if (entry.timeout !== null) {
      clearTimeout(entry.timeout);
      entry.timeout = null;
    }
    if (pending.get(entry.url) === entry) pending.delete(entry.url);
  }
}

function pumpQueue(): void {
  while (activeRequests < MAX_CONCURRENT_REQUESTS && queue.length > 0) {
    const url = queue.shift();
    if (url === undefined) break;
    const entry = pending.get(url);
    if (!entry) continue;
    entry.started = true;
    entry.timedOut = false;
    activeRequests += 1;
    entry.timeout = setTimeout(() => {
      entry.timedOut = true;
      entry.controller.abort();
    }, LINK_PREVIEW_TIMEOUT_MS);
    void runEntry(entry).finally(() => {
      activeRequests -= 1;
      pumpQueue();
    });
  }
}

/**
 * Request one link preview. Identical URLs share one in-flight request, the
 * queue caps concurrency at three, and aborting every subscriber cancels the
 * fetch. Cached successes last 30 minutes; failures cool down for 2 minutes so
 * scrolling past a dead link does not hammer the server.
 */
export function fetchLinkPreview(
  rawUrl: string,
  signal?: AbortSignal,
): Promise<LinkPreview> {
  const url = normalizeUrl(rawUrl);
  if (!url) return Promise.reject(new Error("That is not a previewable link."));
  if (signal?.aborted) return Promise.reject(abortError());

  const now = Date.now();
  const cached = getCachedLinkPreview(url, now);
  if (cached) return Promise.resolve(cached);

  const failedUntil = failureCache.get(url);
  if (failedUntil !== undefined) {
    if (failedUntil > now) return Promise.reject(new Error("Preview unavailable"));
    failureCache.delete(url);
  }
  pruneFailureCache(now);

  let entry = pending.get(url);
  const isNew = !entry;
  if (!entry) {
    entry = {
      url,
      controller: new AbortController(),
      waiters: new Set(),
      started: false,
      timedOut: false,
      timeout: null,
    };
    pending.set(url, entry);
  }
  const current = entry;

  return new Promise<LinkPreview>((resolve, reject) => {
    const waiter: Waiter = { resolve, reject };
    current.waiters.add(waiter);
    if (signal) {
      const onAbort = () => {
        current.waiters.delete(waiter);
        waiter.cleanup?.();
        if (current.waiters.size === 0) cancelEntry(current);
        reject(abortError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      waiter.cleanup = () => signal.removeEventListener("abort", onAbort);
    }
    // Queue only after the waiter is attached, so a synchronous throw inside
    // the request setup can never settle an entry with nobody listening.
    if (isNew) {
      queue.push(url);
      pumpQueue();
    }
  });
}

/**
 * Drop all cached previews, failures and pending requests. Called on logout
 * and account/server change so one account's link previews (which can reveal
 * private chat URLs) never survive into another session.
 */
export function clearLinkPreviewCaches(): void {
  previewCache.clear();
  failureCache.clear();
  for (const entry of [...pending.values()]) {
    if (entry.timeout !== null) {
      clearTimeout(entry.timeout);
      entry.timeout = null;
    }
    if (entry.started) entry.controller.abort();
    finishEntry(entry, (waiter) => waiter.reject(abortError()));
  }
  pending.clear();
  queue.length = 0;
}

/** Backwards-compatible test/debug alias. */
export function clearLinkPreviewCache(): void {
  clearLinkPreviewCaches();
}
