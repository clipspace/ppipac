"use client";

import { useRouter } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Chat, MessageKind, SearchResponse } from "@ppipac/contracts";

import { SearchIcon, StarIcon } from "@/components/ui/icons";
import { api, isApiError } from "@/lib/api";
import { chatSourceId, type SourceId } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { messageSnippet } from "@/lib/format";
import { inertSiblings } from "@/lib/inert";
import { M3_MOTION } from "@/lib/m3";

interface CommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  chats: Chat[];
}

interface Filters {
  source: SourceId | "all";
  kind: MessageKind | "all";
  starred: boolean;
}

const RECENT_KEY = "ppipac.search.recent";
const SOURCES: (SourceId | "all")[] = [
  "all",
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "sms",
];
const KINDS: (MessageKind | "all")[] = [
  "all",
  "text",
  "image",
  "video",
  "audio",
  "voice",
  "document",
  "sticker",
  "poll",
];

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is string => typeof value === "string").slice(0, 5);
  } catch {
    return [];
  }
}

function writeRecent(value: string, current: string[]): string[] {
  const next = [value, ...current.filter((entry) => entry !== value)].slice(0, 5);
  try {
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Recent searches are a convenience; private mode may reject writes.
  }
  return next;
}

function splitHighlight(value: string): { text: string; marked: boolean }[] {
  return value.split(/([\u0001\u0002])/).reduce<{ text: string; marked: boolean }[]>(
    (parts, part) => {
      if (part === "\u0001") {
        parts.push({ text: "", marked: true });
        return parts;
      }
      if (part === "\u0002") {
        parts.push({ text: "", marked: false });
        return parts;
      }
      const marked = parts.at(-1)?.marked ?? false;
      if (part) parts.push({ text: part, marked });
      return parts;
    },
    [],
  );
}

function Snippet({ value }: { value: string }) {
  const parts = splitHighlight(value);
  return (
    <>
      {parts.map((part, index) => {
        if (!part.text) return null;
        if (part.marked) {
          return (
            <mark
              key={index}
              className="rounded-xs bg-primary/20 px-0.5 text-on-surface"
            >
              {part.text}
            </mark>
          );
        }
        return <span key={index}>{part.text}</span>;
      })}
    </>
  );
}

type PaletteItem =
  | { kind: "chat"; key: string; chat: Chat }
  | { kind: "search"; key: string; query: string }
  | {
      kind: "message";
      key: string;
      chatId: string;
      messageId: string;
      title: string;
      snippet: string;
      starred: boolean;
    };

export function CommandPalette({ open, onOpenChange, chats }: CommandPaletteProps) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const retryRef = useRef<number | null>(null);
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [results, setResults] = useState<SearchResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [filters, setFilters] = useState<Filters>({
    source: "all",
    kind: "all",
    starred: false,
  });

  const clearRetry = useCallback(() => {
    if (retryRef.current !== null) {
      window.clearTimeout(retryRef.current);
      retryRef.current = null;
    }
  }, []);

  const runSearch = useCallback(
    async (term: string, nextFilters: Filters = filters) => {
      const needle = term.trim();
      if (!needle) return;
      clearRetry();
      setLoading(true);
      setError(null);
      try {
        const response = await api.search({
          q: needle,
          limit: 30,
          ...(nextFilters.source !== "all" ? { source: nextFilters.source } : {}),
          ...(nextFilters.kind !== "all" ? { kind: nextFilters.kind } : {}),
          ...(nextFilters.starred ? { starred: true } : {}),
        });
        setResults(response);
        setActiveIndex(0);
        setRecent((current) => writeRecent(needle, current));
      } catch (cause) {
        if (isApiError(cause) && cause.code === "index_building") {
          retryRef.current = window.setTimeout(() => {
            retryRef.current = null;
            void runSearch(needle, nextFilters);
          }, 400);
          setError("Building the search index…");
        } else {
          setError(
            isApiError(cause)
              ? cause.displayMessage
              : cause instanceof Error
                ? cause.message
                : "Search failed.",
          );
        }
      } finally {
        setLoading(false);
      }
    },
    [clearRetry, filters],
  );

  // Global Ctrl/Cmd+K shortcut and Escape while open.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
        return;
      }
      if (open && event.key === "Escape") {
        event.preventDefault();
        onOpenChange(false);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) {
      clearRetry();
      restoreFocusRef.current?.focus();
      restoreFocusRef.current = null;
      return;
    }
    restoreFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    setRecent(readRecent());
    setQuery("");
    setResults(null);
    setError(null);
    setActiveIndex(0);
    const handle = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(handle);
  }, [clearRetry, open]);

  useEffect(() => clearRetry, [clearRetry]);

  const localChats = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return chats.slice(0, 8);
    return chats
      .filter((chat) => chat.title.toLocaleLowerCase().includes(needle))
      .slice(0, 10);
  }, [chats, query]);

  const items = useMemo<PaletteItem[]>(() => {
    if (results) {
      return results.messages.map((message) => ({
        kind: "message" as const,
        key: `message:${message.id}`,
        chatId: message.chat_id,
        messageId: message.id,
        title: results.chat_refs[message.chat_id]?.title ?? "Conversation",
        snippet:
          results.snippets[message.id] ??
          (message.deleted ? "Deleted message" : messageSnippet(message)),
        starred: Boolean(message.starred),
      }));
    }
    if (!query.trim()) {
      if (recent.length > 0) {
        return recent.map((entry) => ({
          kind: "search" as const,
          key: `recent:${entry}`,
          query: entry,
        }));
      }
      return localChats.map((chat) => ({
        kind: "chat" as const,
        key: `chat:${chat.id}`,
        chat,
      }));
    }
    const next: PaletteItem[] = localChats.map((chat) => ({
      kind: "chat" as const,
      key: `chat:${chat.id}`,
      chat,
    }));
    next.push({
      kind: "search",
      key: "search:all",
      query: query.trim(),
    });
    return next;
  }, [localChats, query, recent, results]);

  useEffect(() => {
    setActiveIndex((current) => Math.min(current, Math.max(0, items.length - 1)));
  }, [items.length]);

  const activate = useCallback(
    (item: PaletteItem | undefined) => {
      if (!item) return;
      if (item.kind === "chat") {
        router.push(`/app/chat/${item.chat.id}`);
        onOpenChange(false);
        return;
      }
      if (item.kind === "search") {
        setQuery(item.query);
        void runSearch(item.query);
        return;
      }
      router.push(
        `/app/chat/${item.chatId}?message=${encodeURIComponent(item.messageId)}`,
      );
      onOpenChange(false);
    },
    [onOpenChange, router, runSearch],
  );

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((current) => (items.length ? (current + 1) % items.length : 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) =>
        items.length ? (current - 1 + items.length) % items.length : 0,
      );
    } else if (event.key === "Enter") {
      event.preventDefault();
      activate(items[activeIndex]);
    }
  };

  const [rendered, setRendered] = useState(open);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (open) {
      setRendered(true);
      setLeaving(false);
      return;
    }
    if (!rendered) return;
    setLeaving(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setLeaving(false);
    }, M3_MOTION.duration.short4);
    return () => window.clearTimeout(timer);
  }, [open, rendered]);

  // While the palette is open, keep the rest of the workspace out of the
  // focus/accessibility tree without covering the palette itself.
  useEffect(() => {
    if (!open) return;
    const node = paletteRef.current;
    if (!node) return;
    return inertSiblings(node);
  }, [open]);

  if (!open && !rendered) return null;

  const showFilters = Boolean(results) || loading;

  return (
    <div
      ref={paletteRef}
      className={`m3-dialog-scrim fixed inset-0 z-50 flex items-start justify-center px-3 pt-[10vh] sm:px-6 ${
        leaving ? "m3-leaving" : ""
      }`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && open) onOpenChange(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search messages and conversations"
        className={`m3-search-view flex w-full max-w-[42rem] flex-col overflow-hidden rounded-xl border border-outline-variant bg-surface-container-high shadow-[var(--md-sys-elevation-level3)] ${
          leaving ? "m3-leaving pointer-events-none" : ""
        }`}
        aria-hidden={leaving || undefined}
      >
        <div className="flex items-center gap-3 border-b border-outline-variant px-4 py-2">
          <SearchIcon className="h-5 w-5 shrink-0 text-on-surface-variant" />
          <input
            ref={inputRef}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={
              items.length > 0 ? `${listId}-${activeIndex}` : undefined
            }
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setResults(null);
              setError(null);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search messages or jump to a conversation"
            aria-label="Search messages or conversations"
            className="min-h-12 w-full border-0 bg-transparent text-body-large text-on-surface placeholder:text-on-surface-variant focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
          />
          {loading ? (
            <span className="shrink-0 text-label-small text-on-surface-variant">Searching…</span>
          ) : (
            <kbd className="shrink-0 rounded-xs border border-outline-variant px-1.5 py-0.5 text-label-small text-on-surface-variant">
              Esc
            </kbd>
          )}
        </div>

        {showFilters ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-outline-variant bg-surface-container-low px-4 py-2">
            {SOURCES.map((source) => (
              <button
                key={source}
                type="button"
                aria-pressed={filters.source === source}
                onClick={() => {
                  const next = { ...filters, source };
                  setFilters(next);
                  if (results && query.trim()) void runSearch(query, next);
                }}
                className={`m3-state min-h-8 rounded-sm border px-3 text-label-large capitalize max-md:min-h-12 ${
                  filters.source === source
                    ? "border-transparent bg-secondary-container text-on-secondary-container"
                    : "border-outline bg-surface text-on-surface-variant"
                }`}
              >
                {source === "all" ? "All sources" : source}
              </button>
            ))}
            <span className="mx-1 h-4 w-px bg-outline-variant" aria-hidden="true" />
            {KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                aria-pressed={filters.kind === kind}
                onClick={() => {
                  const next = { ...filters, kind };
                  setFilters(next);
                  if (results && query.trim()) void runSearch(query, next);
                }}
                className={`m3-state min-h-8 rounded-sm border px-3 text-label-large capitalize max-md:min-h-12 ${
                  filters.kind === kind
                    ? "border-transparent bg-secondary-container text-on-secondary-container"
                    : "border-outline bg-surface text-on-surface-variant"
                }`}
              >
                {kind === "all" ? "All kinds" : kind}
              </button>
            ))}
            <button
              type="button"
              aria-pressed={filters.starred}
              onClick={() => {
                const next = { ...filters, starred: !filters.starred };
                setFilters(next);
                if (results && query.trim()) void runSearch(query, next);
              }}
              className={`m3-state inline-flex min-h-8 items-center gap-1 rounded-sm border px-3 text-label-large max-md:min-h-12 ${
                filters.starred
                  ? "border-transparent bg-secondary-container text-on-secondary-container"
                  : "border-outline bg-surface text-on-surface-variant"
              }`}
            >
              <StarIcon className="h-4 w-4" />
              Saved
            </button>
          </div>
        ) : null}

        {error ? (
          <p className="border-b border-outline-variant px-4 py-2 text-body-small text-on-surface-variant" role="status">
            {error}
          </p>
        ) : null}

        <ul
          id={listId}
          role="listbox"
          aria-label={results ? "Message results" : "Conversations and search actions"}
          className="max-h-[min(58vh,26rem)] overflow-y-auto py-2"
        >
          {query.trim() && !results && !loading ? (
            <li className="px-4 pt-2 pb-1 text-label-medium text-on-surface-variant">
              Conversations matching “{query.trim()}”
            </li>
          ) : null}
          {items.length === 0 ? (
            <li className="px-4 py-6 text-center text-body-medium text-on-surface-variant">
              {loading ? "Searching…" : "No results yet."}
            </li>
          ) : null}
          {items.map((item, index) => {
            const active = index === activeIndex;
            let body: React.ReactNode;
            if (item.kind === "chat") {
              body = (
                <>
                  <span className="truncate text-title-medium text-on-surface">{item.chat.title}</span>
                  <span className="shrink-0 text-label-small text-on-surface-variant">
                    {SOURCE_LABELS[chatSourceId(item.chat)]}
                  </span>
                </>
              );
            } else if (item.kind === "search") {
              body = (
                <span className="inline-flex items-center gap-2 text-body-large text-on-surface">
                  <SearchIcon className="h-4 w-4 text-on-surface-variant" />
                  Search all messages for “{item.query}”
                </span>
              );
            } else {
              body = (
                <>
                  <span className="flex items-baseline gap-2">
                    <span className="truncate text-title-small text-on-surface">
                      {item.title}
                    </span>
                    {item.starred ? (
                      <StarIcon className="h-4 w-4 shrink-0 text-primary" />
                    ) : null}
                  </span>
                  <span className="line-clamp-2 text-body-small text-on-surface-variant">
                    <Snippet value={item.snippet} />
                  </span>
                </>
              );
            }
            return (
              <li
                key={item.key}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={active}
              >
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => activate(item)}
                  className={`m3-state flex min-h-12 w-full flex-col justify-center gap-0.5 rounded-md px-4 py-2 text-left ${
                    active ? "bg-secondary-container text-on-secondary-container" : "text-on-surface"
                  }`}
                >
                  {body}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center justify-between gap-3 border-t border-outline-variant px-4 py-2 text-label-small text-on-surface-variant">
          <span>↑↓ navigate · Enter open · Esc close</span>
          <span className="inline-flex items-center gap-1">
            <kbd className="rounded-xs border border-outline-variant px-1">⌘</kbd>
            <kbd className="rounded-xs border border-outline-variant px-1">K</kbd>
          </span>
        </div>
      </div>
    </div>
  );
}
