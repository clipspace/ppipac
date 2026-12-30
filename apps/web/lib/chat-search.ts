import type {
  Chat,
  Message,
  SearchQuery,
  SearchResponse,
} from "@ppipac/contracts";

import { chatPreview, mediaKindLabel, messageSnippet } from "./format";
import { foldSearchText } from "./text-fold";

export { foldSearchText } from "./text-fold";

/** Page size used by the mobile search controller; kept for web parity. */
export const SEARCH_PAGE_SIZE = 30;

/**
 * Server search snippets wrap matched spans in these sentinels (never HTML).
 * Mirrors `apps/server/src/search/mod.rs` and the mobile search screen.
 */
export const SNIPPET_MARK_START = "\u0001";
export const SNIPPET_MARK_END = "\u0002";

export interface SearchMatchRange {
  start: number;
  end: number;
}

export interface SearchSnippet {
  /** Clean display text without sentinel markers. */
  text: string;
  /** Highlight ranges in UTF-16 offsets into {@link text}. */
  ranges: SearchMatchRange[];
  /** True when the text was cut from a longer message/snippet. */
  truncated: boolean;
}

export interface SearchHighlightPart {
  text: string;
  highlighted: boolean;
}

export type SearchResultOrder = "newest" | "relevance";

export interface SearchDateRange {
  /** Inclusive lower bound: RFC 3339, epoch milliseconds, Date, or null. */
  since?: string | number | Date | null;
  /** Inclusive upper bound: RFC 3339, epoch milliseconds, Date, or null. */
  until?: string | number | Date | null;
}

export interface MessageSearchOptions extends SearchDateRange {
  /** Optional per-message snippet (server snippet or rendered fallback). */
  snippetFor?: (message: Message) => string | null | undefined;
  /** Default true, matching the mobile local-hit filter. */
  includeDeleted?: boolean;
  /** Default `"newest"`, matching mobile's newest-first merge. */
  order?: SearchResultOrder;
  /** Display length cap for locally built snippets. Default 140. */
  maxSnippetLength?: number;
}

export interface BuildMessageSearchHitOptions {
  /** Server snippet with `\u0001`/`\u0002` highlight markers, when available. */
  serverSnippet?: string | null;
  maxLength?: number;
}

export interface MessageSearchHit {
  message: Message;
  snippet: SearchSnippet;
  senderRanges: SearchMatchRange[];
  score: number;
}

export interface MergeSearchMessagesOptions {
  query?: string;
  order?: SearchResultOrder;
}

export interface SearchPageSlice<T> {
  items: T[];
  total: number;
  has_more: boolean;
  next_offset: number | null;
}

export interface FetchAllSearchPagesOptions {
  query: SearchQuery;
  fetchPage: (
    query: SearchQuery,
    signal?: AbortSignal,
  ) => Promise<SearchResponse>;
  /** Safety cap on fetched pages. Default 20. */
  maxPages?: number;
  signal?: AbortSignal;
}

/**
 * Free-text match for the inbox chat list: only the chat's own title and
 * displayed preview match. Connected account display names and source labels
 * are deliberately excluded so typing your own profile name does not list
 * every chat on that account; account and source keep their filter chips.
 */
export function chatMatchesInboxQuery(
  chat: Chat,
  query: string,
  preview?: string | null,
): boolean {
  const needle = foldSearchText(query.trim());
  if (!needle) return true;
  if (foldSearchText(chat.title ?? "").includes(needle)) return true;
  return foldSearchText(chatPreview(chat, preview)).includes(needle);
}

function rawTranscriptText(message: Message): string {
  const pieces: string[] = [];
  const top = (message as Message & { transcript?: unknown }).transcript;
  if (typeof top === "string" && top.trim()) pieces.push(top);
  const raw = message.raw_metadata?.transcript;
  if (typeof raw === "string" && raw.trim()) pieces.push(raw);
  const media = message.media?.transcription;
  if (typeof media === "string" && media.trim()) pieces.push(media);
  return pieces.join(" ");
}

function mediaSearchText(message: Message): string {
  const media = message.media;
  const parts: string[] = [];
  if (media) {
    parts.push(media.kind, mediaKindLabel(media.kind));
    if (media.file_name) parts.push(media.file_name);
    if (media.mime_type) parts.push(media.mime_type);
    if (media.transcription) parts.push(media.transcription);
  }
  if (message.poll?.question) parts.push(message.poll.question);
  return parts.join(" ");
}

/**
 * Case- and diacritic-insensitive match against message text/caption, sender
 * name, transcript (top-level, raw metadata, or media transcription), media
 * kind/file name/MIME type, poll question, and the rendered snippet. An empty
 * query matches every message.
 *
 * View-once text is deliberately excluded from the haystack, matching the
 * server index/scan, which never searches or snippets view-once content.
 */
export function messageMatchesQuery(
  message: Message,
  query: string,
  snippet = "",
): boolean {
  const needle = foldSearchText(query.trim());
  if (!needle) return true;
  const externalSnippet = snippet.trim();
  const displaySnippet = externalSnippet || messageSnippet(message);
  const parts: string[] = [message.sender_name ?? "", displaySnippet];
  if (message.view_once) {
    if (message.media) {
      parts.push(message.media.kind, mediaKindLabel(message.media.kind));
    }
  } else {
    if (message.text) parts.push(message.text);
    const transcript = rawTranscriptText(message);
    if (transcript) parts.push(transcript);
    const media = message.media;
    if (media) {
      parts.push(media.kind, mediaKindLabel(media.kind));
      if (media.file_name) parts.push(media.file_name);
      if (media.mime_type) parts.push(media.mime_type);
      if (media.transcription) parts.push(media.transcription);
    }
    if (message.poll?.question) parts.push(message.poll.question);
  }
  return foldSearchText(parts.join(" ")).includes(needle);
}

/** Parse an RFC 3339 string, epoch-millisecond number/string, or Date. */
export function searchTimestamp(
  value: string | number | Date | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    const time = value.getTime();
    return Number.isNaN(time) ? null : time;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^-?\d+$/.test(trimmed)) {
    const numeric = Number(trimmed);
    return Number.isFinite(numeric) ? numeric : null;
  }
  const parsed = Date.parse(trimmed);
  return Number.isNaN(parsed) ? null : parsed;
}

/**
 * Inclusive date-range check mirroring the server's `since`/`until` filters
 * (`timestamp >= since` and `timestamp <= until`). Unparseable bounds are
 * ignored; a message with an unparseable timestamp fails an active bound.
 */
export function messageMatchesDateRange(
  message: Pick<Message, "timestamp">,
  range: SearchDateRange = {},
): boolean {
  const since = searchTimestamp(range.since);
  const until = searchTimestamp(range.until);
  if (since === null && until === null) return true;
  const timestamp = searchTimestamp(message.timestamp);
  if (timestamp === null) return false;
  if (since !== null && timestamp < since) return false;
  if (until !== null && timestamp > until) return false;
  return true;
}

interface FoldedTextMap {
  folded: string;
  starts: number[];
  ends: number[];
}

/**
 * Fold per original code point so every folded UTF-16 unit maps back to an
 * original source span even when folding changes length (ß -> ss, æ -> ae).
 * Trailing combining marks without their own folded output attach to the
 * preceding span so highlights include the whole accented grapheme.
 */
function foldWithMap(text: string): FoldedTextMap {
  const chunks: { start: number; end: number; folded: string }[] = [];
  let index = 0;
  for (const char of text) {
    const end = index + char.length;
    const foldedChar = foldSearchText(char);
    if (!foldedChar && chunks.length > 0) {
      const previous = chunks[chunks.length - 1]!;
      previous.end = end;
    } else if (foldedChar) {
      chunks.push({ start: index, end, folded: foldedChar });
    }
    index = end;
  }
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.folded.length; i += 1) {
      starts.push(chunk.start);
      ends.push(chunk.end);
    }
    folded += chunk.folded;
  }
  return { folded, starts, ends };
}

function normalizeRanges(
  ranges: readonly SearchMatchRange[],
  length: number,
): SearchMatchRange[] {
  const clipped = ranges
    .map((range) => ({
      start: Math.max(0, Math.min(length, Math.trunc(range.start))),
      end: Math.max(0, Math.min(length, Math.trunc(range.end))),
    }))
    .filter((range) => range.end > range.start)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const merged: SearchMatchRange[] = [];
  for (const range of clipped) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ ...range });
    }
  }
  return merged;
}

/**
 * All non-overlapping matches of `query` in `text`, mapped to original UTF-16
 * offsets. Case and diacritics are folded ("cernem moste" finds "Černém
 * mostě"), adjacent/overlapping spans are merged, and an empty query yields no
 * ranges.
 */
export function findSearchMatchRanges(
  text: string,
  query: string,
): SearchMatchRange[] {
  const needle = foldSearchText(query.trim());
  if (!text || !needle) return [];
  const { folded, starts, ends } = foldWithMap(text);
  if (needle.length > folded.length) return [];
  const ranges: SearchMatchRange[] = [];
  let from = 0;
  while (from <= folded.length - needle.length) {
    const at = folded.indexOf(needle, from);
    if (at === -1) break;
    const start = starts[at] ?? 0;
    const end = ends[at + needle.length - 1] ?? text.length;
    const last = ranges[ranges.length - 1];
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
    } else {
      ranges.push({ start, end });
    }
    from = at + needle.length;
  }
  return ranges;
}

/** Split text into alternating plain/highlighted parts usable by any UI. */
export function splitSearchHighlights(
  text: string,
  ranges: readonly SearchMatchRange[],
): SearchHighlightPart[] {
  if (!text) return [];
  const normalized = normalizeRanges(ranges, text.length);
  if (normalized.length === 0) {
    return [{ text, highlighted: false }];
  }
  const parts: SearchHighlightPart[] = [];
  let cursor = 0;
  for (const range of normalized) {
    if (range.start > cursor) {
      parts.push({
        text: text.slice(cursor, range.start),
        highlighted: false,
      });
    }
    parts.push({
      text: text.slice(range.start, range.end),
      highlighted: true,
    });
    cursor = range.end;
  }
  if (cursor < text.length) {
    parts.push({ text: text.slice(cursor), highlighted: false });
  }
  return parts;
}

/** Compute folded match ranges and split text in one call. */
export function highlightSearchText(
  text: string,
  query: string,
): SearchHighlightPart[] {
  return splitSearchHighlights(text, findSearchMatchRanges(text, query));
}

/**
 * Decode a server-produced snippet (`\u0001match\u0002`) into clean text plus
 * highlight ranges. Stray/unbalanced markers are dropped rather than leaked
 * into the UI.
 */
export function parseMarkedSnippet(marked: string): SearchSnippet {
  let text = "";
  const ranges: SearchMatchRange[] = [];
  let highlightStart: number | null = null;
  for (const char of marked) {
    if (char === SNIPPET_MARK_START) {
      if (highlightStart === null) highlightStart = text.length;
      continue;
    }
    if (char === SNIPPET_MARK_END) {
      if (highlightStart !== null) {
        if (text.length > highlightStart) {
          ranges.push({ start: highlightStart, end: text.length });
        }
        highlightStart = null;
      }
      continue;
    }
    text += char;
  }
  if (highlightStart !== null && text.length > highlightStart) {
    ranges.push({ start: highlightStart, end: text.length });
  }
  const truncated =
    text.startsWith("…") ||
    text.endsWith("…") ||
    text.startsWith("...") ||
    text.endsWith("...");
  return { text, ranges, truncated };
}

/**
 * Build a one-line snippet around the first match, capped to `maxLength`
 * (default 140). Whitespace is collapsed, match ranges refer to the returned
 * text, and leading/trailing ellipses mark truncation.
 */
export function buildSearchSnippet(
  text: string,
  query: string,
  maxLength = 140,
): SearchSnippet {
  const limit = Number.isFinite(maxLength)
    ? Math.max(4, Math.trunc(maxLength))
    : 140;
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return { text: "", ranges: [], truncated: false };
  const ranges = findSearchMatchRanges(clean, query);
  if (clean.length <= limit) {
    return { text: clean, ranges, truncated: false };
  }
  const anchor = ranges[0];
  if (anchor && anchor.end - anchor.start >= limit) {
    const slice = clean.slice(anchor.start, anchor.start + limit);
    return {
      text: slice,
      ranges: findSearchMatchRanges(slice, query),
      truncated: true,
    };
  }
  let start = 0;
  if (anchor) {
    const anchorLength = anchor.end - anchor.start;
    const context = Math.max(0, Math.floor((limit - anchorLength) / 2));
    start = Math.max(0, anchor.start - context);
  }
  const lead = start > 0 ? 1 : 0;
  let end = Math.min(clean.length, start + (limit - lead));
  if (end < clean.length) {
    end = Math.max(start, Math.min(clean.length, start + (limit - lead - 1)));
  }
  const prefix = start > 0 ? "…" : "";
  const suffix = end < clean.length ? "…" : "";
  const display = `${prefix}${clean.slice(start, end)}${suffix}`;
  return {
    text: display,
    ranges: findSearchMatchRanges(display, query),
    truncated: true,
  };
}

function messageDisplayText(message: Message): string {
  if (message.deleted || message.view_once) return messageSnippet(message);
  const text = message.text?.trim();
  if (text) return message.text ?? text;
  const transcript = rawTranscriptText(message).trim();
  if (transcript) return transcript;
  return messageSnippet(message);
}

/**
 * Relevance score for a local hit: exact/prefix/word/substring in text ranks
 * above sender name, which ranks above transcript/media/poll and snippet-only
 * matches. Zero for an empty query.
 */
export function scoreSearchMatch(
  message: Message,
  query: string,
  snippet = "",
): number {
  const needle = foldSearchText(query.trim());
  if (!needle) return 0;
  const text = foldSearchText(message.view_once ? "" : (message.text ?? ""));
  const sender = foldSearchText(message.sender_name ?? "");
  const transcript = foldSearchText(
    message.view_once ? "" : rawTranscriptText(message),
  );
  const media = foldSearchText(
    message.view_once
      ? message.media
        ? [message.media.kind, mediaKindLabel(message.media.kind)].join(" ")
        : ""
      : mediaSearchText(message),
  );
  const snippetText = foldSearchText(snippet || messageSnippet(message));
  let score = 0;
  if (text) {
    if (text === needle) score += 1000;
    else if (text.startsWith(needle)) score += 600;
    else if (` ${text}`.includes(` ${needle}`)) score += 500;
    else if (text.includes(needle)) score += 400;
  }
  if (sender) {
    if (sender === needle) score += 350;
    else if (sender.startsWith(needle)) score += 260;
    else if (sender.includes(needle)) score += 200;
  }
  if (transcript.includes(needle)) score += 120;
  if (media.includes(needle)) score += 100;
  if (score === 0 && snippetText.includes(needle)) score += 40;
  return score;
}

/**
 * Single hit ready to render: message, clean snippet with highlight ranges,
 * sender highlight ranges, and relevance score.
 */
export function buildMessageSearchHit(
  message: Message,
  query: string,
  options: BuildMessageSearchHitOptions = {},
): MessageSearchHit {
  let snippet: SearchSnippet;
  const marked =
    options.serverSnippet && options.serverSnippet.trim()
      ? options.serverSnippet
      : "";
  if (marked) {
    snippet = parseMarkedSnippet(marked);
    if (snippet.ranges.length === 0 && foldSearchText(query.trim())) {
      snippet = {
        ...snippet,
        ranges: findSearchMatchRanges(snippet.text, query),
      };
    }
  } else {
    snippet = buildSearchSnippet(
      messageDisplayText(message),
      query,
      options.maxLength ?? 140,
    );
  }
  return {
    message,
    snippet,
    senderRanges: findSearchMatchRanges(message.sender_name ?? "", query),
    score: scoreSearchMatch(message, query, snippet.text),
  };
}

/**
 * Newest-first message order (timestamp desc, id asc tie-break), matching the
 * mobile merge. Returns a copy; invalid timestamps sort as 0.
 */
export function sortMessagesNewestFirst(
  messages: readonly Message[],
): Message[] {
  return [...messages].sort((left, right) => {
    const leftTime = searchTimestamp(left.timestamp) ?? 0;
    const rightTime = searchTimestamp(right.timestamp) ?? 0;
    if (leftTime !== rightTime) return rightTime - leftTime;
    return left.id.localeCompare(right.id);
  });
}

/** Order messages newest-first or by relevance to `query` (ties newest). */
export function orderSearchMessages(
  messages: readonly Message[],
  query: string,
  order: SearchResultOrder = "newest",
): Message[] {
  if (order === "newest") return sortMessagesNewestFirst(messages);
  const scored = messages.map((message, index) => ({
    message,
    index,
    score: scoreSearchMatch(message, query),
  }));
  scored.sort((left, right) => {
    if (left.score !== right.score) return right.score - left.score;
    const leftTime = searchTimestamp(left.message.timestamp) ?? 0;
    const rightTime = searchTimestamp(right.message.timestamp) ?? 0;
    if (leftTime !== rightTime) return rightTime - leftTime;
    return (
      left.message.id.localeCompare(right.message.id) || left.index - right.index
    );
  });
  return scored.map((entry) => entry.message);
}

/**
 * Filter loaded messages for full-history search with optional date bounds,
 * deleted-message handling, and ordering. Empty queries match every message
 * (after date/deleted filters) and preserve the input order so callers can
 * fall back safely to the normal chat log.
 */
export function filterSearchMessages(
  messages: readonly Message[],
  query: string,
  options: MessageSearchOptions = {},
): Message[] {
  const range: SearchDateRange = {
    since: options.since,
    until: options.until,
  };
  const matched = messages.filter((message) => {
    if (options.includeDeleted === false && message.deleted) return false;
    if (!messageMatchesDateRange(message, range)) return false;
    return messageMatchesQuery(
      message,
      query,
      options.snippetFor?.(message) ?? "",
    );
  });
  if (!foldSearchText(query.trim())) return matched;
  return orderSearchMessages(matched, query, options.order ?? "newest");
}

/** Filter loaded messages and return render-ready hits with snippets. */
export function searchMessages(
  messages: readonly Message[],
  query: string,
  options: MessageSearchOptions = {},
): MessageSearchHit[] {
  return filterSearchMessages(messages, query, options).map((message) =>
    buildMessageSearchHit(message, query, {
      serverSnippet: options.snippetFor?.(message) ?? undefined,
      maxLength: options.maxSnippetLength,
    }),
  );
}

/**
 * Merge local loaded hits and server chat hits, keeping one copy per message
 * id and preferring local rows (they may carry optimistic state). Defaults to
 * mobile's newest-first ordering; pass `{ query, order: "relevance" }` for
 * relevance ordering.
 */
export function mergeSearchMessages(
  local: readonly Message[],
  server: readonly Message[],
  options: MergeSearchMessagesOptions = {},
): Message[] {
  const byId = new Map<string, Message>();
  for (const message of local) {
    if (!byId.has(message.id)) byId.set(message.id, message);
  }
  for (const message of server) {
    if (!byId.has(message.id)) byId.set(message.id, message);
  }
  const merged = [...byId.values()];
  if (options.order === "relevance") {
    return orderSearchMessages(merged, options.query ?? "", "relevance");
  }
  return sortMessagesNewestFirst(merged);
}

/**
 * Append a later search page while keeping the first page's chat hits and
 * de-duplicating messages by id (first copy wins). Mirrors mobile
 * `mergeSearchPage`.
 */
export function mergeSearchPage(
  current: SearchResponse,
  page: SearchResponse,
): SearchResponse {
  const seen = new Set(current.messages.map((message) => message.id));
  const messages = [...current.messages];
  for (const message of page.messages) {
    if (seen.has(message.id)) continue;
    seen.add(message.id);
    messages.push(message);
  }
  return {
    ...page,
    chats: current.chats,
    chat_refs: { ...current.chat_refs, ...page.chat_refs },
    snippets: { ...current.snippets, ...page.snippets },
    messages,
  };
}

/**
 * Next offset/limit query for `api.search`, or null when the server says there
 * is no further page. Guards against a non-advancing `next_offset` so callers
 * cannot loop forever.
 */
export function nextSearchPageQuery(
  query: SearchQuery,
  response: Pick<SearchResponse, "has_more" | "next_offset">,
): SearchQuery | null {
  if (
    !response.has_more ||
    response.next_offset === null ||
    response.next_offset === undefined
  ) {
    return null;
  }
  const currentOffset = query.offset ?? 0;
  if (response.next_offset <= currentOffset) return null;
  return {
    ...query,
    offset: response.next_offset,
    limit: query.limit ?? SEARCH_PAGE_SIZE,
  };
}

/** Pure slice pagination with the same has_more/next_offset shape as search. */
export function paginateSearchResults<T>(
  items: readonly T[],
  offset = 0,
  limit = SEARCH_PAGE_SIZE,
): SearchPageSlice<T> {
  const safeOffset = Number.isFinite(offset)
    ? Math.max(0, Math.trunc(offset))
    : 0;
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.trunc(limit))
    : SEARCH_PAGE_SIZE;
  const page = items.slice(safeOffset, safeOffset + safeLimit);
  const hasMore = safeOffset + page.length < items.length;
  return {
    items: page,
    total: items.length,
    has_more: hasMore,
    next_offset: hasMore ? safeOffset + page.length : null,
  };
}

function createAbortError(): Error {
  const error = new Error("Search aborted");
  error.name = "AbortError";
  return error;
}

/**
 * Fetch and merge every search page through a caller-provided page fetcher
 * (e.g. `(query, signal) => api.search(query, signal)`), following
 * `next_offset` until `has_more` is false, the cursor stops advancing, or
 * `maxPages` is reached. Aborts with an `AbortError` when the signal fires.
 */
export async function fetchAllSearchPages(
  options: FetchAllSearchPagesOptions,
): Promise<SearchResponse> {
  const maxPages = Number.isFinite(options.maxPages)
    ? Math.max(1, Math.trunc(options.maxPages ?? 20))
    : 20;
  let query: SearchQuery = {
    ...options.query,
    offset: options.query.offset ?? 0,
    limit: options.query.limit ?? SEARCH_PAGE_SIZE,
  };
  let merged: SearchResponse | null = null;
  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    if (options.signal?.aborted) throw createAbortError();
    const page = await options.fetchPage(query, options.signal);
    if (options.signal?.aborted) throw createAbortError();
    merged = merged ? mergeSearchPage(merged, page) : page;
    if (pageIndex + 1 >= maxPages) break;
    const next = nextSearchPageQuery(query, page);
    if (!next) break;
    query = next;
  }
  return (
    merged ?? {
      messages: [],
      snippets: {},
      chats: [],
      chat_refs: {},
      mode: "scan",
      indexed_messages: 0,
      has_more: false,
      next_offset: null,
    }
  );
}
