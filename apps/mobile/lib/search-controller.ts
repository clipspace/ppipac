import type { SearchResponse } from "./types";

export const SEARCH_DEBOUNCE_MS = 280;
export const SEARCH_PAGE_SIZE = 30;

export interface SearchRequest {
  q: string;
  offset: number;
  limit: number;
}

export interface SearchState {
  /** Current trimmed search term, or "" before the first query. */
  term: string;
  response: SearchResponse | null;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
}

export interface SearchControllerOptions {
  search: (
    request: SearchRequest,
    signal: AbortSignal,
  ) => Promise<SearchResponse>;
  describeError: (error: unknown) => string;
  debounceMs?: number;
  limit?: number;
}

const INITIAL_STATE: SearchState = {
  term: "",
  response: null,
  loading: false,
  loadingMore: false,
  error: null,
};

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === "AbortError" || code === "aborted" || code === "abort";
}

/**
 * Append a later search page while keeping the first page's chats and
 * de-duplicating messages by id (first copy wins).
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
 * Owns the debounced global-search lifecycle: every query change (including
 * clearing) bumps the request generation and aborts any in-flight request, so
 * a late response can never repopulate results for an older or empty query.
 */
export class SearchController {
  private state: SearchState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private query = "";
  private seq = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private abort: AbortController | null = null;

  constructor(private readonly options: SearchControllerOptions) {}

  getSnapshot = (): SearchState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  setQuery(query: string): void {
    if (query === this.query) return;
    this.query = query;
    this.invalidate();
    const epoch = this.seq;
    const term = query.trim();
    if (!term) {
      this.update({
        term: "",
        response: null,
        loading: false,
        loadingMore: false,
        error: null,
      });
      return;
    }
    this.update({
      term,
      response: null,
      loading: true,
      loadingMore: false,
      error: null,
    });
    this.timer = setTimeout(() => {
      this.timer = null;
      if (epoch !== this.seq) return;
      void this.dispatch(term, 0, false);
    }, this.options.debounceMs ?? SEARCH_DEBOUNCE_MS);
  }

  loadMore(): void {
    const { term, response, loading, loadingMore } = this.state;
    if (!response?.has_more || loading || loadingMore) return;
    if (response.next_offset === null) return;
    if (!term) return;
    void this.dispatch(term, response.next_offset, true);
  }

  /**
   * Abort any pending debounce/in-flight request. Called when the screen
   * unmounts; also resets the query marker so a remounted screen can search
   * for the same term again.
   */
  cancel(): void {
    this.invalidate();
    this.query = "";
    if (this.state.loading || this.state.loadingMore) {
      this.update({ loading: false, loadingMore: false });
    }
  }

  private invalidate(): void {
    this.seq += 1;
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.abort?.abort();
    this.abort = null;
  }

  private async dispatch(
    term: string,
    offset: number,
    append: boolean,
  ): Promise<void> {
    this.seq += 1;
    const request = this.seq;
    this.abort?.abort();
    const controller = new AbortController();
    this.abort = controller;
    this.update(
      append
        ? { loadingMore: true, error: null }
        : { loading: true, loadingMore: false, error: null },
    );
    try {
      const page = await this.options.search(
        {
          q: term,
          offset,
          limit: this.options.limit ?? SEARCH_PAGE_SIZE,
        },
        controller.signal,
      );
      if (request !== this.seq || controller.signal.aborted) return;
      const current = this.state.response;
      this.update({
        response: append && current ? mergeSearchPage(current, page) : page,
        loading: false,
        loadingMore: false,
      });
    } catch (cause) {
      if (request !== this.seq || controller.signal.aborted) return;
      if (isAbortError(cause)) {
        this.update({ loading: false, loadingMore: false });
        return;
      }
      this.update({
        error: this.options.describeError(cause),
        loading: false,
        loadingMore: false,
      });
    } finally {
      if (this.abort === controller) this.abort = null;
    }
  }

  private update(patch: Partial<SearchState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
