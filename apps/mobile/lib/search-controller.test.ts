import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  SearchController,
  mergeSearchPage,
  type SearchRequest,
  type SearchState,
} from "./search-controller";
import type { BetaMessage, SearchResponse } from "./types";

function message(id: string, text = id): BetaMessage {
  return {
    id,
    chat_id: "chat-1",
    sender_id: "sender-1",
    sender_name: "Alice",
    direction: "incoming",
    kind: "text",
    text,
    timestamp: "2026-01-01T10:00:00.000Z",
  } as unknown as BetaMessage;
}

function page(
  ids: string[],
  overrides: Partial<SearchResponse> = {},
): SearchResponse {
  return {
    messages: ids.map((id) => message(id)),
    snippets: {},
    chats: [],
    chat_refs: {},
    mode: "index",
    indexed_messages: 0,
    has_more: false,
    next_offset: null,
    ...overrides,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
}

function setup(
  search: (
    request: SearchRequest,
    signal: AbortSignal,
  ) => Promise<SearchResponse>,
  options: { debounceMs?: number; describeError?: (error: unknown) => string } = {},
) {
  const describeError =
    options.describeError ??
    ((error: unknown) =>
      error instanceof Error ? error.message : String(error));
  const controller = new SearchController({
    search,
    describeError,
    ...(options.debounceMs !== undefined ? { debounceMs: options.debounceMs } : {}),
  });
  const states: SearchState[] = [];
  controller.subscribe(() => states.push(controller.getSnapshot()));
  return { controller, states };
}

describe("SearchController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces rapid typing into one request for the latest term", async () => {
    const calls: { request: SearchRequest; signal: AbortSignal }[] = [];
    const pending = deferred<SearchResponse>();
    const { controller } = setup((request, signal) => {
      calls.push({ request, signal });
      return pending.promise;
    });

    controller.setQuery("a");
    await vi.advanceTimersByTimeAsync(279);
    expect(calls).toHaveLength(0);
    controller.setQuery("ab");
    await vi.advanceTimersByTimeAsync(279);
    expect(calls).toHaveLength(0);
    expect(controller.getSnapshot().loading).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.request).toEqual({ q: "ab", offset: 0, limit: 30 });

    pending.resolve(page(["m1"]));
    await settle();
    expect(controller.getSnapshot().response?.messages.map((m) => m.id)).toEqual([
      "m1",
    ]);
    expect(controller.getSnapshot().loading).toBe(false);
  });

  it("aborts an in-flight request and ignores it when the query is cleared", async () => {
    const pending = deferred<SearchResponse>();
    const signals: AbortSignal[] = [];
    const { controller, states } = setup((_request, nextSignal) => {
      signals.push(nextSignal);
      return pending.promise;
    });

    controller.setQuery("hello");
    await vi.advanceTimersByTimeAsync(280);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    controller.setQuery("");
    expect(signals[0]?.aborted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({
      response: null,
      loading: false,
      loadingMore: false,
      error: null,
    });

    // A late response from the cancelled request must not repopulate results.
    pending.resolve(page(["late"]));
    await settle();
    expect(controller.getSnapshot().response).toBeNull();
    expect(controller.getSnapshot().error).toBeNull();
    expect(states.every((state) => state.response === null)).toBe(true);
  });

  it("aborts the previous request on a rapid query change and ignores its late response", async () => {
    const first = deferred<SearchResponse>();
    const second = deferred<SearchResponse>();
    const calls: { request: SearchRequest; signal: AbortSignal }[] = [];
    const { controller } = setup((request, signal) => {
      calls.push({ request, signal });
      return calls.length === 1 ? first.promise : second.promise;
    });

    controller.setQuery("first");
    await vi.advanceTimersByTimeAsync(280);
    expect(calls).toHaveLength(1);
    const firstSignal = calls[0]!.signal;

    controller.setQuery("second");
    expect(firstSignal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync(280);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.request.q).toBe("second");
    expect(controller.getSnapshot().loading).toBe(true);

    first.resolve(page(["old"]));
    await settle();
    expect(controller.getSnapshot().response).toBeNull();

    second.resolve(page(["new"]));
    await settle();
    expect(controller.getSnapshot().response?.messages.map((m) => m.id)).toEqual([
      "new",
    ]);
    expect(controller.getSnapshot().loading).toBe(false);
  });

  it("cancels pending work on unmount and ignores the late response", async () => {
    const pending = deferred<SearchResponse>();
    const signals: AbortSignal[] = [];
    const { controller } = setup((_request, nextSignal) => {
      signals.push(nextSignal);
      return pending.promise;
    });

    controller.setQuery("unmount");
    await vi.advanceTimersByTimeAsync(280);
    expect(signals[0]?.aborted).toBe(false);

    const unsubscribe = controller.subscribe(() => undefined);
    controller.cancel();
    unsubscribe();
    expect(signals[0]?.aborted).toBe(true);
    expect(controller.getSnapshot().loading).toBe(false);

    let notifications = 0;
    controller.subscribe(() => {
      notifications += 1;
    });
    pending.resolve(page(["late"]));
    await settle();
    expect(controller.getSnapshot().response).toBeNull();
    expect(notifications).toBe(0);
  });

  it("ignores a cancelled debounce timer after clearing", async () => {
    const search = vi.fn(async (request: SearchRequest) => page([request.q]));
    const { controller } = setup(search);

    controller.setQuery("pending");
    controller.setQuery("");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(search).not.toHaveBeenCalled();
    expect(controller.getSnapshot().response).toBeNull();
  });

  it("appends load-more pages, de-duplicates messages and aborts on query change", async () => {
    const first = deferred<SearchResponse>();
    const more = deferred<SearchResponse>();
    const calls: { request: SearchRequest; signal: AbortSignal }[] = [];
    const { controller } = setup((request, signal) => {
      calls.push({ request, signal });
      return calls.length === 1 ? first.promise : more.promise;
    });

    controller.setQuery("hello");
    await vi.advanceTimersByTimeAsync(280);
    first.resolve(
      page(["m2"], {
        has_more: true,
        next_offset: 2,
        chats: [
          {
            chat_id: "chat-1",
            title: "Alice",
            source: "whatsapp",
            account_id: null,
            matched_field: "title",
            subtitle: null,
          },
        ],
      }),
    );
    await settle();

    controller.loadMore();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.request).toEqual({ q: "hello", offset: 2, limit: 30 });
    expect(controller.getSnapshot().loadingMore).toBe(true);

    // Changing the query must abort the in-flight load-more request.
    controller.setQuery("other");
    expect(calls[1]?.signal.aborted).toBe(true);
    more.resolve(
      page(["m3", "m2"], {
        chat_refs: {
          "chat-1": {
            id: "chat-1",
            title: "Alice",
            kind: "direct",
            source: "whatsapp",
            account_id: null,
          },
        },
      }),
    );
    await settle();
    expect(controller.getSnapshot().response).toBeNull();
  });

  it("merges appended pages and de-duplicates messages", async () => {
    const first = deferred<SearchResponse>();
    const more = deferred<SearchResponse>();
    let call = 0;
    const { controller } = setup(() => {
      call += 1;
      return call === 1 ? first.promise : more.promise;
    });

    controller.setQuery("hello");
    await vi.advanceTimersByTimeAsync(280);
    first.resolve(
      page(["m2"], {
        has_more: true,
        next_offset: 2,
        snippets: { m2: "old snippet" },
      }),
    );
    await settle();

    controller.loadMore();
    more.resolve(
      page(["m3", "m2"], {
        snippets: { m3: "new snippet" },
        chat_refs: {},
      }),
    );
    await settle();
    const merged = controller.getSnapshot().response;
    expect(merged?.messages.map((m) => m.id)).toEqual(["m2", "m3"]);
    expect(merged?.snippets).toEqual({ m2: "old snippet", m3: "new snippet" });
    expect(controller.getSnapshot().loadingMore).toBe(false);
  });

  it("reports errors from the active request and ignores stale rejections", async () => {
    const first = deferred<SearchResponse>();
    const second = deferred<SearchResponse>();
    let call = 0;
    const { controller } = setup(
      () => {
        call += 1;
        return call === 1 ? first.promise : second.promise;
      },
      { describeError: () => "mapped failure" },
    );

    controller.setQuery("one");
    await vi.advanceTimersByTimeAsync(280);
    controller.setQuery("two");
    first.reject(new Error("stale failure"));
    await settle();
    expect(controller.getSnapshot().error).toBeNull();

    await vi.advanceTimersByTimeAsync(280);
    second.reject(new Error("real failure"));
    await settle();
    expect(controller.getSnapshot().error).toBe("mapped failure");
    expect(controller.getSnapshot().loading).toBe(false);
  });

  it("mergeSearchPage keeps the first page chats and de-duplicates in order", () => {
    const hit = {
      chat_id: "c1",
      title: "Alice",
      source: "whatsapp" as const,
      account_id: null,
      matched_field: "title" as const,
      subtitle: null,
    };
    const merged = mergeSearchPage(
      page(["a"], { chats: [hit] }),
      page(["b", "a"], { chats: [] }),
    );
    expect(merged.chats).toEqual([hit]);
    expect(merged.messages.map((m) => m.id)).toEqual(["a", "b"]);
  });
});
