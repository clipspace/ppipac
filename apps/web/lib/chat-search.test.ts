import { describe, expect, it, vi } from "vitest";
import type { Chat, Message, SearchQuery, SearchResponse } from "@ppipac/contracts";

import {
  SEARCH_PAGE_SIZE,
  SNIPPET_MARK_END,
  SNIPPET_MARK_START,
  buildMessageSearchHit,
  buildSearchSnippet,
  chatMatchesInboxQuery,
  fetchAllSearchPages,
  filterSearchMessages,
  findSearchMatchRanges,
  foldSearchText,
  highlightSearchText,
  mergeSearchMessages,
  mergeSearchPage,
  messageMatchesDateRange,
  messageMatchesQuery,
  nextSearchPageQuery,
  orderSearchMessages,
  paginateSearchResults,
  parseMarkedSnippet,
  scoreSearchMatch,
  searchMessages,
  searchTimestamp,
  sortMessagesNewestFirst,
  splitSearchHighlights,
} from "@/lib/chat-search";

function chat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: "10000000-0000-4000-8000-000000000001",
    title: "Alice",
    kind: "direct",
    avatar_url: null,
    last_message_at: "2026-12-02T12:00:00.000Z",
    unread_count: 0,
    archived: false,
    muted: false,
    source: "whatsapp",
    account_id: null,
    last_message_preview: null,
    ...overrides,
  } as Chat;
}

function message(
  id: string,
  timestamp = "2026-01-01T10:00:00.000Z",
  overrides: Partial<Message> = {},
): Message {
  return {
    id,
    chat_id: "chat-1",
    sender_id: "sender-1",
    sender_name: "Alice",
    direction: "incoming",
    kind: "text",
    text: "hello world",
    media: null,
    timestamp,
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: false,
    viewed_at: null,
    reply_to: null,
    reactions: [],
    status: "delivered",
    raw_metadata: null,
    ...overrides,
  } as Message;
}

function searchResponse(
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

describe("foldSearchText", () => {
  it("folds case and Czech/Slavic diacritics", () => {
    expect(foldSearchText("Jáchym Šolta")).toBe("jachym solta");
    expect(foldSearchText("Český Krumlov")).toBe("cesky krumlov");
    expect(foldSearchText("Řeřicha, Žluťoučký kůň")).toBe(
      "rericha, zlutoucky kun",
    );
    expect(foldSearchText("Łódź")).toBe("lodz");
    expect(foldSearchText("Đorđe")).toBe("dorde");
    expect(foldSearchText("Straße Ægir Øyvind")).toBe(
      "strasse aegir oyvind",
    );
  });
});

describe("inbox chat search", () => {
  it("matches titles and previews case- and diacritic-insensitively", () => {
    const target = chat({
      title: "Jáchym Šolta",
      last_message_preview: "Zítra na Černém mostě",
    });
    expect(chatMatchesInboxQuery(target, "Jachym Solta")).toBe(true);
    expect(chatMatchesInboxQuery(target, "  jachym  ")).toBe(true);
    expect(chatMatchesInboxQuery(target, "cernem moste")).toBe(true);
    expect(chatMatchesInboxQuery(target, "zzz")).toBe(false);
    expect(chatMatchesInboxQuery(target, "   ")).toBe(true);
  });

  it("does not match account display names or source labels", () => {
    const igChat = chat({
      title: "Some Person",
      source: "instagram",
      account_id: "account-ig",
      last_message_preview: "Hello there",
    });
    expect(chatMatchesInboxQuery(igChat, "Jáchym Šolta")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "Jachym Solta")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "instagram")).toBe(false);
    expect(chatMatchesInboxQuery(igChat, "Some Person")).toBe(true);
    expect(chatMatchesInboxQuery(igChat, "hello there")).toBe(true);
  });
});

describe("messageMatchesQuery", () => {
  it("matches text, sender, transcript, caption/media and snippet fields", () => {
    const target = message("m1", undefined, {
      text: "Budget for Friday",
      sender_name: "Marie Nováková",
      raw_metadata: { transcript: "voice note about lunch" },
      media: {
        id: "media-1",
        kind: "image",
        mime_type: "image/jpeg",
        file_name: "invoice-2026.pdf",
        size_bytes: 1,
        width: null,
        height: null,
        duration_ms: null,
        thumbnail_available: false,
      },
    });
    expect(messageMatchesQuery(target, "BUDGET")).toBe(true);
    expect(messageMatchesQuery(target, "novakova")).toBe(true);
    expect(messageMatchesQuery(target, "MARIE NOVAKOVA")).toBe(true);
    expect(messageMatchesQuery(target, "lunch")).toBe(true);
    expect(messageMatchesQuery(target, "photo")).toBe(true);
    expect(messageMatchesQuery(target, "image/jpeg")).toBe(true);
    expect(messageMatchesQuery(target, "invoice-2026")).toBe(true);
    expect(messageMatchesQuery(target, "snippet only", "snippet only")).toBe(
      true,
    );
    expect(messageMatchesQuery(target, "zzz")).toBe(false);
    expect(messageMatchesQuery(target, "   ")).toBe(true);
  });

  it("folds diacritics and matches media transcription, poll and CAPTION text", () => {
    const voice = message("v1", undefined, {
      text: "Caption: Příliš žluťoučký kůň",
      sender_name: "Jiří",
      kind: "audio",
      media: {
        id: "media-voice",
        kind: "audio",
        mime_type: "audio/ogg",
        file_name: null,
        size_bytes: 1,
        width: null,
        height: null,
        duration_ms: 1200,
        thumbnail_available: false,
        transcription: "Meeting at noon",
      },
    });
    expect(messageMatchesQuery(voice, "prilis zlutoucky kun")).toBe(true);
    expect(messageMatchesQuery(voice, "jiri")).toBe(true);
    expect(messageMatchesQuery(voice, "meeting at noon")).toBe(true);
    expect(messageMatchesQuery(voice, "voice message")).toBe(true);

    const poll = message("p1", undefined, {
      text: null,
      kind: "poll",
      poll: {
        id: "poll-1",
        question: "Kde pojedeme na výlet?",
        options: [],
        multiple: false,
        anonymous: false,
        expires_at: null,
        closed: false,
        native: false,
        votes: [],
        totals: [],
      },
    });
    expect(messageMatchesQuery(poll, "kde pojedeme")).toBe(true);
    expect(messageMatchesQuery(poll, "vylet")).toBe(true);
  });

  it("never exposes view-once text in local search", () => {
    const secret = message("v1", undefined, {
      text: "top secret code",
      view_once: true,
      media: {
        id: "media-1",
        kind: "image",
        mime_type: "image/jpeg",
        file_name: "secret.jpg",
        size_bytes: 1,
        width: null,
        height: null,
        duration_ms: null,
        thumbnail_available: false,
      },
    });
    expect(messageMatchesQuery(secret, "secret code")).toBe(false);
    expect(messageMatchesQuery(secret, "secret.jpg")).toBe(false);
    expect(messageMatchesQuery(secret, "view once")).toBe(true);
    expect(messageMatchesQuery(secret, "photo")).toBe(true);
  });
});

describe("match ranges and highlights", () => {
  it("maps folded matches back to original UTF-16 offsets", () => {
    const text = "Příliš žluťoučký kůň";
    const ranges = findSearchMatchRanges(text, "zlutoucky");
    expect(ranges).toHaveLength(1);
    const range = ranges[0]!;
    expect(text.slice(range.start, range.end)).toBe("žluťoučký");
    expect(findSearchMatchRanges(text, "prilis zlutoucky kun")).toHaveLength(1);
  });

  it("handles length-changing folds and elided combining marks", () => {
    const strasse = "Die Straße ist lang";
    const ranges = findSearchMatchRanges(strasse, "strasse");
    expect(ranges).toHaveLength(1);
    expect(strasse.slice(ranges[0]!.start, ranges[0]!.end)).toBe("Straße");

    const decomposed = "Cafe\u0301 noir";
    const decomposedRange = findSearchMatchRanges(decomposed, "cafe")[0]!;
    expect(decomposed.slice(decomposedRange.start, decomposedRange.end)).toBe(
      "Cafe\u0301",
    );
  });

  it("returns all matches, merges adjacent spans and handles empty input", () => {
    const text = "Budget budget BUDGET";
    const ranges = findSearchMatchRanges(text, "budget");
    expect(ranges.map((range) => text.slice(range.start, range.end))).toEqual([
      "Budget",
      "budget",
      "BUDGET",
    ]);
    expect(findSearchMatchRanges("aaa", "aa")).toEqual([{ start: 0, end: 2 }]);
    expect(findSearchMatchRanges("abab", "ab")).toEqual([{ start: 0, end: 4 }]);
    expect(findSearchMatchRanges(text, "   ")).toEqual([]);
    expect(findSearchMatchRanges(text, "missing")).toEqual([]);
    expect(findSearchMatchRanges("", "x")).toEqual([]);
  });

  it("splits highlights into plain and marked parts", () => {
    const text = "The quarterly budget is ready";
    const parts = highlightSearchText(text, "budget");
    expect(parts).toEqual([
      { text: "The quarterly ", highlighted: false },
      { text: "budget", highlighted: true },
      { text: " is ready", highlighted: false },
    ]);
    expect(highlightSearchText(text, "zzz")).toEqual([
      { text, highlighted: false },
    ]);
    expect(highlightSearchText("", "x")).toEqual([]);
  });

  it("normalizes unsorted, overlapping and out-of-bounds ranges", () => {
    expect(
      splitSearchHighlights("abcdef", [
        { start: 4, end: 99 },
        { start: 1, end: 3 },
        { start: 2, end: 4 },
        { start: -5, end: 0 },
      ]),
    ).toEqual([
      { text: "a", highlighted: false },
      { text: "bcdef", highlighted: true },
    ]);
  });
});

describe("marked server snippets", () => {
  it("parses sentinel markers into clean text and ranges", () => {
    const marked = `The quarterly ${SNIPPET_MARK_START}budget${SNIPPET_MARK_END} is ready`;
    const parsed = parseMarkedSnippet(marked);
    expect(parsed.text).toBe("The quarterly budget is ready");
    expect(parsed.ranges).toEqual([{ start: 14, end: 20 }]);
    expect(parsed.truncated).toBe(false);
    expect(splitSearchHighlights(parsed.text, parsed.ranges)).toEqual([
      { text: "The quarterly ", highlighted: false },
      { text: "budget", highlighted: true },
      { text: " is ready", highlighted: false },
    ]);
  });

  it("flags ellipsis truncation and drops malformed markers", () => {
    const parsed = parseMarkedSnippet(
      `…match ${SNIPPET_MARK_START}here${SNIPPET_MARK_END} ${SNIPPET_MARK_END}tail…`,
    );
    expect(parsed.text).toBe("…match here tail…");
    expect(parsed.truncated).toBe(true);
    expect(parsed.ranges).toEqual([{ start: 7, end: 11 }]);
    expect(parseMarkedSnippet(`${SNIPPET_MARK_START}open`).ranges).toEqual([
      { start: 0, end: 4 },
    ]);
    expect(parseMarkedSnippet("plain text")).toEqual({
      text: "plain text",
      ranges: [],
      truncated: false,
    });
  });
});

describe("buildSearchSnippet", () => {
  it("returns the full clean text with highlight ranges when short", () => {
    const snippet = buildSearchSnippet("  Hello\n\n  Jáchym  ", "jachym");
    expect(snippet.text).toBe("Hello Jáchym");
    expect(snippet.ranges).toEqual([{ start: 6, end: 12 }]);
    expect(snippet.truncated).toBe(false);
  });

  it("centers long text around the first match and keeps ranges valid", () => {
    const long = `${"a ".repeat(100)}BUDGET ${"b ".repeat(100)}`;
    const snippet = buildSearchSnippet(long, "budget", 60);
    expect(snippet.text.length).toBeLessThanOrEqual(60);
    expect(snippet.truncated).toBe(true);
    expect(snippet.text.startsWith("…")).toBe(true);
    expect(snippet.text.endsWith("…")).toBe(true);
    expect(
      snippet.ranges.map((range) =>
        snippet.text.slice(range.start, range.end),
      ),
    ).toContain("BUDGET");
  });

  it("truncates without matches, handles long queries and empty text", () => {
    const noMatch = buildSearchSnippet("x".repeat(200), "zzz", 40);
    expect(noMatch.text).toBe(`${"x".repeat(39)}…`);
    expect(noMatch.ranges).toEqual([]);
    expect(noMatch.truncated).toBe(true);

    const longQuery = buildSearchSnippet("x".repeat(80), "x".repeat(50), 20);
    expect(longQuery.text).toBe("x".repeat(20));
    expect(longQuery.truncated).toBe(true);

    expect(buildSearchSnippet("   \n ", "x")).toEqual({
      text: "",
      ranges: [],
      truncated: false,
    });
  });
});

describe("message date filters", () => {
  it("parses RFC 3339, epoch milliseconds and Date values", () => {
    expect(searchTimestamp("2026-01-01T10:00:00.000Z")).toBe(
      Date.UTC(2026, 0, 1, 10, 0, 0),
    );
    expect(searchTimestamp("1767261600000")).toBe(1767261600000);
    expect(searchTimestamp(1767261600000)).toBe(1767261600000);
    expect(searchTimestamp(new Date("2026-01-01T10:00:00.000Z"))).toBe(
      Date.UTC(2026, 0, 1, 10, 0, 0),
    );
    expect(searchTimestamp("bad")).toBeNull();
    expect(searchTimestamp("")).toBeNull();
    expect(searchTimestamp(null)).toBeNull();
    expect(searchTimestamp(Number.NaN)).toBeNull();
  });

  it("applies inclusive since/until bounds and ignores invalid bounds", () => {
    const target = message("m1", "2026-01-10T12:00:00.000Z");
    expect(
      messageMatchesDateRange(target, {
        since: "2026-01-10T12:00:00.000Z",
        until: "2026-01-10T12:00:00.000Z",
      }),
    ).toBe(true);
    expect(
      messageMatchesDateRange(target, { since: "2026-01-11T00:00:00.000Z" }),
    ).toBe(false);
    expect(
      messageMatchesDateRange(target, { until: "2026-01-09T00:00:00.000Z" }),
    ).toBe(false);
    expect(
      messageMatchesDateRange(target, {
        since: Date.UTC(2026, 0, 1),
        until: Date.UTC(2026, 0, 31),
      }),
    ).toBe(true);
    expect(messageMatchesDateRange(target, {})).toBe(true);
    expect(messageMatchesDateRange(target, { since: "not-a-date" })).toBe(true);
    expect(
      messageMatchesDateRange(message("bad", "nope"), {
        since: "2026-01-01T00:00:00.000Z",
      }),
    ).toBe(false);
  });
});

describe("hit building and qualitative ordering", () => {
  it("builds local snippets and sender ranges around the match", () => {
    const target = message("m1", undefined, {
      text: "The quarterly budget is ready",
      sender_name: "Marie Nováková",
    });
    const hit = buildMessageSearchHit(target, "budget");
    expect(hit.snippet.text).toBe("The quarterly budget is ready");
    expect(
      hit.snippet.ranges.map((range) =>
        hit.snippet.text.slice(range.start, range.end),
      ),
    ).toEqual(["budget"]);
    expect(hit.senderRanges).toEqual([]);
    expect(hit.score).toBeGreaterThan(0);

    const senderHit = buildMessageSearchHit(target, "novakova");
    expect(senderHit.senderRanges).toHaveLength(1);
    expect(
      target.sender_name!.slice(
        senderHit.senderRanges[0]!.start,
        senderHit.senderRanges[0]!.end,
      ),
    ).toBe("Nováková");
  });

  it("prefers server marked snippets and derives ranges when markers are absent", () => {
    const target = message("m1", undefined, { text: "budget ready" });
    const marked = buildMessageSearchHit(target, "budget", {
      serverSnippet: `${SNIPPET_MARK_START}budget${SNIPPET_MARK_END} ready`,
    });
    expect(marked.snippet.text).toBe("budget ready");
    expect(marked.snippet.ranges).toEqual([{ start: 0, end: 6 }]);

    const unmarked = buildMessageSearchHit(target, "budget", {
      serverSnippet: "budget ready",
    });
    expect(unmarked.snippet.ranges).toEqual([{ start: 0, end: 6 }]);
  });

  it("scores exact, prefix, word, substring, sender and transcript matches", () => {
    const exact = message("exact", undefined, { text: "budget" });
    const prefix = message("prefix", undefined, { text: "budgeting" });
    const word = message("word", undefined, { text: "the budget" });
    const substring = message("sub", undefined, { text: "rebudget" });
    const sender = message("sender", undefined, {
      text: "hello",
      sender_name: "budget bot",
    });
    const transcript = message("transcript", undefined, {
      text: "hello",
      media: {
        id: "media",
        kind: "audio",
        mime_type: "audio/ogg",
        file_name: null,
        size_bytes: 1,
        width: null,
        height: null,
        duration_ms: 1,
        thumbnail_available: false,
        transcription: "budget call",
      },
    });
    expect(scoreSearchMatch(exact, "budget")).toBeGreaterThan(
      scoreSearchMatch(prefix, "budget"),
    );
    expect(scoreSearchMatch(prefix, "budget")).toBeGreaterThan(
      scoreSearchMatch(word, "budget"),
    );
    expect(scoreSearchMatch(word, "budget")).toBeGreaterThan(
      scoreSearchMatch(substring, "budget"),
    );
    expect(scoreSearchMatch(substring, "budget")).toBeGreaterThan(
      scoreSearchMatch(sender, "budget"),
    );
    expect(scoreSearchMatch(sender, "budget")).toBeGreaterThan(
      scoreSearchMatch(transcript, "budget"),
    );
    expect(scoreSearchMatch(exact, "   ")).toBe(0);
  });

  it("orders by newest with id tie-break or by relevance", () => {
    const older = message("b", "2026-01-01T10:00:00.000Z", {
      text: "budget",
    });
    const sameA = message("a", "2026-01-01T11:00:00.000Z", {
      text: "hello budget",
    });
    const sameC = message("c", "2026-01-01T11:00:00.000Z", {
      text: "budget",
    });
    const newest = message("d", "2026-01-01T12:00:00.000Z", {
      text: "hello",
    });
    expect(
      sortMessagesNewestFirst([older, sameC, newest, sameA]).map(
        (item) => item.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);
    expect(
      orderSearchMessages([older, sameC, newest, sameA], "budget", "newest").map(
        (item) => item.id,
      ),
    ).toEqual(["d", "a", "c", "b"]);
    // Exact "budget" (c, then b by recency) beats "hello budget" (a) and (d).
    expect(
      orderSearchMessages(
        [older, sameC, newest, sameA],
        "budget",
        "relevance",
      ).map((item) => item.id),
    ).toEqual(["c", "b", "a", "d"]);
  });
});

describe("searchMessages and filtering", () => {
  const messages = [
    message("old", "2026-01-01T10:00:00.000Z", {
      text: "Budget review",
      sender_name: "Alice",
    }),
    message("middle", "2026-01-05T10:00:00.000Z", {
      text: "Lunch plans",
      sender_name: "Marie Nováková",
    }),
    message("new", "2026-01-10T10:00:00.000Z", {
      text: "Budget is ready",
      sender_name: "Alice",
    }),
    message("deleted", "2026-01-12T10:00:00.000Z", {
      text: "Budget deleted",
      deleted: true,
    }),
  ];

  it("filters loaded messages by query, date range and deleted flag", () => {
    expect(filterSearchMessages(messages, "budget").map((m) => m.id)).toEqual([
      "deleted",
      "new",
      "old",
    ]);
    expect(
      filterSearchMessages(messages, "budget", { includeDeleted: false }).map(
        (m) => m.id,
      ),
    ).toEqual(["new", "old"]);
    expect(
      filterSearchMessages(messages, "novakova", { order: "relevance" }).map(
        (m) => m.id,
      ),
    ).toEqual(["middle"]);
    expect(
      filterSearchMessages(messages, "budget", {
        since: "2026-01-02T00:00:00.000Z",
        until: "2026-01-11T00:00:00.000Z",
      }).map((m) => m.id),
    ).toEqual(["new"]);
    expect(
      filterSearchMessages(messages, "budget", {
        order: "relevance",
      }).map((m) => m.id),
    ).toEqual(["deleted", "new", "old"]);
  });

  it("preserves input order for empty queries", () => {
    expect(filterSearchMessages(messages, "   ").map((m) => m.id)).toEqual([
      "old",
      "middle",
      "new",
      "deleted",
    ]);
    expect(
      searchMessages(messages, "").map((hit) => hit.message.id),
    ).toEqual(["old", "middle", "new", "deleted"]);
  });

  it("returns render-ready hits with per-message snippets", () => {
    const hits = searchMessages(messages, "budget", {
      includeDeleted: false,
      snippetFor: (item) =>
        item.id === "new" ? "Budget is ready" : undefined,
    });
    expect(hits.map((hit) => hit.message.id)).toEqual(["new", "old"]);
    expect(hits[0]!.snippet.text).toBe("Budget is ready");
    expect(hits[0]!.snippet.ranges).toEqual([{ start: 0, end: 6 }]);
    expect(hits[1]!.snippet.ranges.map((r) => hits[1]!.snippet.text.slice(r.start, r.end))).toEqual([
      "Budget",
    ]);
  });
});

describe("merge helpers", () => {
  it("merges local and server message hits, dedupes and keeps local entries", () => {
    const local = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "local copy",
    });
    const serverDuplicate = message("m1", "2026-01-01T10:00:00.000Z", {
      text: "server copy",
    });
    const remote = message("m2", "2026-01-02T10:00:00.000Z", {
      text: "older remote",
    });
    const merged = mergeSearchMessages([local], [serverDuplicate, remote]);
    expect(merged.map((item) => item.id)).toEqual(["m2", "m1"]);
    expect(merged.find((item) => item.id === "m1")?.text).toBe("local copy");
  });

  it("supports relevance ordering when merging and dedupes duplicate ids", () => {
    const local = message("m1", "2026-01-03T10:00:00.000Z", {
      text: "budget budgeting budget",
    });
    const remote = message("m2", "2026-01-01T10:00:00.000Z", {
      text: "budget",
    });
    const merged = mergeSearchMessages([local], [remote], {
      query: "budget",
      order: "relevance",
    });
    expect(merged.map((item) => item.id)).toEqual(["m2", "m1"]);

    const first = message("dup", undefined, { text: "first" });
    const second = message("dup", undefined, { text: "second" });
    expect(mergeSearchMessages([first, second], [])[0]?.text).toBe("first");
  });

  it("merges search pages keeping first-page chats and deduping messages", () => {
    const first = searchResponse(["m1"], {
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
      chat_refs: {
        "chat-1": {
          id: "chat-1",
          title: "Alice",
          kind: "direct",
          source: "whatsapp",
          account_id: null,
        },
      },
      snippets: { m1: "first snippet" },
      has_more: true,
      next_offset: 1,
    });
    const page = searchResponse(["m1", "m2"], {
      chats: [],
      chat_refs: {
        "chat-2": {
          id: "chat-2",
          title: "Bob",
          kind: "direct",
          source: "whatsapp",
          account_id: null,
        },
      },
      snippets: { m2: "second snippet" },
      mode: "scan",
      indexed_messages: 42,
      has_more: false,
      next_offset: null,
    });
    const merged = mergeSearchPage(first, page);
    expect(merged.messages.map((item) => item.id)).toEqual(["m1", "m2"]);
    expect(merged.chats).toHaveLength(1);
    expect(Object.keys(merged.chat_refs).sort()).toEqual(["chat-1", "chat-2"]);
    expect(merged.snippets).toEqual({
      m1: "first snippet",
      m2: "second snippet",
    });
    expect(merged.mode).toBe("scan");
    expect(merged.indexed_messages).toBe(42);
    expect(merged.has_more).toBe(false);
    expect(merged.next_offset).toBeNull();
  });
});

describe("pagination helpers", () => {
  function query(overrides: Partial<SearchQuery> = {}): SearchQuery {
    return { q: "budget", ...overrides };
  }

  it("computes the next search query or null when done", () => {
    expect(
      nextSearchPageQuery(query({ offset: 0 }), {
        has_more: true,
        next_offset: 50,
      }),
    ).toEqual({
      q: "budget",
      offset: 50,
      limit: SEARCH_PAGE_SIZE,
    });
    expect(
      nextSearchPageQuery(query({ offset: 10, limit: 20, source: "whatsapp" }), {
        has_more: true,
        next_offset: 30,
      }),
    ).toEqual({
      q: "budget",
      offset: 30,
      limit: 20,
      source: "whatsapp",
    });
    expect(
      nextSearchPageQuery(query(), { has_more: false, next_offset: 50 }),
    ).toBeNull();
    expect(
      nextSearchPageQuery(query(), { has_more: true, next_offset: null }),
    ).toBeNull();
    expect(
      nextSearchPageQuery(query({ offset: 50 }), {
        has_more: true,
        next_offset: 50,
      }),
    ).toBeNull();
  });

  it("slices local results with server-compatible cursor metadata", () => {
    const items = [1, 2, 3, 4, 5];
    expect(paginateSearchResults(items, 0, 2)).toEqual({
      items: [1, 2],
      total: 5,
      has_more: true,
      next_offset: 2,
    });
    expect(paginateSearchResults(items, 4, 2)).toEqual({
      items: [5],
      total: 5,
      has_more: false,
      next_offset: null,
    });
    expect(paginateSearchResults(items, 99, 2)).toEqual({
      items: [],
      total: 5,
      has_more: false,
      next_offset: null,
    });
    expect(paginateSearchResults(items, -3, 0)).toEqual({
      items: [1],
      total: 5,
      has_more: true,
      next_offset: 1,
    });
  });
});

describe("fetchAllSearchPages", () => {
  it("follows offsets, merges snippets/chats and dedupes message ids", async () => {
    const requests: SearchQuery[] = [];
    const first = searchResponse(["m1"], {
      snippets: { m1: "one" },
      chat_refs: {
        "chat-1": {
          id: "chat-1",
          title: "Alice",
          kind: "direct",
          source: "whatsapp",
          account_id: null,
        },
      },
      has_more: true,
      next_offset: 2,
    });
    const second = searchResponse(["m1", "m2", "m3"], {
      snippets: { m2: "two", m3: "three" },
      has_more: true,
      next_offset: 4,
    });
    const third = searchResponse(["m4"], {
      snippets: { m4: "four" },
      has_more: false,
      next_offset: null,
    });
    const pages = [first, second, third];
    const fetchPage = vi.fn(async (request: SearchQuery) => {
      requests.push(request);
      return pages[requests.length - 1]!;
    });

    const result = await fetchAllSearchPages({
      query: { q: "budget", chat_id: "chat-1", limit: 2 },
      fetchPage,
    });

    expect(requests).toEqual([
      { q: "budget", chat_id: "chat-1", limit: 2, offset: 0 },
      { q: "budget", chat_id: "chat-1", limit: 2, offset: 2 },
      { q: "budget", chat_id: "chat-1", limit: 2, offset: 4 },
    ]);
    expect(result.messages.map((item) => item.id)).toEqual([
      "m1",
      "m2",
      "m3",
      "m4",
    ]);
    expect(result.snippets).toEqual({
      m1: "one",
      m2: "two",
      m3: "three",
      m4: "four",
    });
    expect(result.chat_refs["chat-1"]?.title).toBe("Alice");
    expect(result.has_more).toBe(false);
    expect(result.next_offset).toBeNull();
  });

  it("stops at maxPages, stops when the cursor stalls, and aborts", async () => {
    const fetchMany = vi.fn(async (request: SearchQuery) => {
      const offset = request.offset ?? 0;
      return searchResponse([`m${offset}`], {
        has_more: true,
        next_offset: offset + 10,
      });
    });
    const limited = await fetchAllSearchPages({
      query: { q: "x" },
      fetchPage: fetchMany,
      maxPages: 2,
    });
    expect(fetchMany).toHaveBeenCalledTimes(2);
    expect(limited.messages).toHaveLength(2);
    expect(limited.has_more).toBe(true);

    const stalledFetcher = vi.fn(async () =>
      searchResponse(["m1"], { has_more: true, next_offset: 0 }),
    );
    const stalled = await fetchAllSearchPages({
      query: { q: "x" },
      fetchPage: stalledFetcher,
    });
    expect(stalledFetcher).toHaveBeenCalledTimes(1);
    expect(stalled.messages).toHaveLength(1);

    const controller = new AbortController();
    controller.abort();
    await expect(
      fetchAllSearchPages({
        query: { q: "x" },
        fetchPage: fetchMany,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
