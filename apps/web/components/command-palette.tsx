"use client";

import { useRouter } from "next/navigation";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  Chat,
  MessageKind,
  SearchChatHit,
  SearchResponse,
} from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import { IconButton } from "@/components/ui/icon-button";
import {
  ChevronRightIcon,
  ClockIcon,
  CloseIcon,
  FileIcon,
  ImageIcon,
  MicIcon,
  PlayIcon,
  PollIcon,
  SearchIcon,
  StarIcon,
  StickerIcon,
} from "@/components/ui/icons";
import { api, isApiError } from "@/lib/api";
import { chatSourceId, type ChatSource, type SourceId } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { messageSnippet } from "@/lib/format";
import { inertSiblings } from "@/lib/inert";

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
  "snapchat",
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

const SOURCE_MONOGRAMS: Record<string, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  snapchat: "SC",
  sms: "SMS",
  local: "PP",
};

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function sourceLabelFor(source: string): string {
  return SOURCE_LABELS[source as ChatSource] ?? source;
}

function sourceMonogramFor(source: string): string {
  return SOURCE_MONOGRAMS[source] ?? "PP";
}

function chipClass(active: boolean): string {
  return [
    "yord-chip min-h-11 shrink-0 px-3.5 text-meta transition-colors active:scale-[0.98]",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper",
    "sm:min-h-8",
    active
      ? "yord-chip-active"
      : "border border-rule bg-paper text-moss hover:border-edge hover:text-ink",
  ].join(" ");
}

function readRecent(): string[] {
  try {
    const parsed: unknown = JSON.parse(
      window.localStorage.getItem(RECENT_KEY) ?? "[]",
    );
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((value): value is string => typeof value === "string")
      .slice(0, 5);
  } catch {
    return [];
  }
}

function writeRecent(value: string, current: string[]): string[] {
  const next = [value, ...current.filter((entry) => entry !== value)].slice(
    0,
    5,
  );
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
              className="rounded-[var(--radius-compact)] bg-wash px-0.5 font-medium text-ink"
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

function KindIcon({ kind }: { kind: MessageKind }) {
  const className = "h-3.5 w-3.5 shrink-0 text-moss";
  switch (kind) {
    case "image":
      return <ImageIcon className={className} />;
    case "video":
      return <PlayIcon className={className} />;
    case "audio":
    case "voice":
      return <MicIcon className={className} />;
    case "document":
      return <FileIcon className={className} />;
    case "sticker":
      return <StickerIcon className={className} />;
    case "poll":
      return <PollIcon className={className} />;
    default:
      return null;
  }
}

function ChatGlyph({
  chatId,
  title,
  source,
}: {
  chatId?: string;
  title: string;
  source?: string | null;
}) {
  return (
    <span className="relative shrink-0">
      <Avatar name={title} size={40} chatId={chatId} />
      {source ? (
        <span
          aria-hidden="true"
          className="absolute -right-0.5 -bottom-0.5 grid h-[18px] w-[18px] place-items-center rounded-[var(--radius-compact)] border-2 border-sheet bg-paper-raised text-[9px] leading-none font-semibold text-moss"
        >
          {sourceMonogramFor(source)}
        </span>
      ) : null}
    </span>
  );
}

function ActionGlyph({ children }: { children: React.ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="grid h-10 w-10 shrink-0 place-items-center rounded-control border border-rule bg-paper-raised text-moss"
    >
      {children}
    </span>
  );
}

type PaletteItem = (
  | { kind: "chat"; key: string; chat: Chat }
  | { kind: "hit"; key: string; hit: SearchChatHit }
  | { kind: "search"; key: string; query: string; recent: boolean }
  | {
      kind: "message";
      key: string;
      chatId: string;
      messageId: string;
      title: string;
      snippet: string;
      starred: boolean;
      messageKind: MessageKind;
      source: string | null;
    }
) & { group: string };

export function CommandPalette({ open, onOpenChange, chats }: CommandPaletteProps) {
  const router = useRouter();
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const paletteRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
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

  // Global Ctrl/Cmd+K shortcut, Escape and focus trap while open.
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
        return;
      }
      if (open && event.key === "Tab") {
        const panel = dialogRef.current;
        if (!panel) return;
        const nodes = Array.from(
          panel.querySelectorAll<HTMLElement>(FOCUSABLE),
        ).filter((node) => node.offsetParent !== null);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes.at(-1);
        if (!first || !last) return;
        const inside = panel.contains(document.activeElement);
        if (event.shiftKey && (!inside || document.activeElement === first)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (!inside || document.activeElement === last)) {
          event.preventDefault();
          first.focus();
        }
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
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handle = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => {
      window.clearTimeout(handle);
      document.body.style.overflow = previousOverflow;
    };
  }, [clearRetry, open]);

  useEffect(() => clearRetry, [clearRetry]);

  // Keep the active option visible as the keyboard moves through the list.
  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const node = document.getElementById(`${listId}-${activeIndex}`);
    if (node && typeof node.scrollIntoView === "function") {
      node.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, listId, open]);

  // While the palette is open, keep the rest of the workspace out of the
  // focus/accessibility tree without covering the palette itself.
  useEffect(() => {
    if (!open) return;
    const node = paletteRef.current;
    if (!node) return;
    return inertSiblings(node);
  }, [open]);

  const localChats = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return chats.slice(0, 8);
    return chats
      .filter((chat) => chat.title.toLocaleLowerCase().includes(needle))
      .slice(0, 10);
  }, [chats, query]);

  const items = useMemo<PaletteItem[]>(() => {
    if (results) {
      const next: PaletteItem[] = [];
      for (const hit of results.chats ?? []) {
        next.push({
          kind: "hit",
          key: `hit:${hit.chat_id}`,
          hit,
          group: "Conversations",
        });
      }
      for (const message of results.messages) {
        const ref = results.chat_refs[message.chat_id];
        next.push({
          kind: "message",
          key: `message:${message.id}`,
          chatId: message.chat_id,
          messageId: message.id,
          title: ref?.title ?? "Conversation",
          snippet:
            results.snippets[message.id] ??
            (message.deleted ? "Deleted message" : messageSnippet(message)),
          starred: Boolean(message.starred),
          messageKind: message.kind,
          source: ref?.source ?? null,
          group: "Messages",
        });
      }
      return next;
    }
    const trimmed = query.trim();
    if (!trimmed) {
      if (recent.length > 0) {
        return recent.map((entry) => ({
          kind: "search" as const,
          key: `recent:${entry}`,
          query: entry,
          recent: true,
          group: "Recent searches",
        }));
      }
      return localChats.map((chat) => ({
        kind: "chat" as const,
        key: `chat:${chat.id}`,
        chat,
        group: "Conversations",
      }));
    }
    const next: PaletteItem[] = localChats.map((chat) => ({
      kind: "chat" as const,
      key: `chat:${chat.id}`,
      chat,
      group: `Conversations matching “${trimmed}”`,
    }));
    next.push({
      kind: "search",
      key: "search:all",
      query: trimmed,
      recent: false,
      group: "Search all messages",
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
      if (item.kind === "hit") {
        router.push(`/app/chat/${item.hit.chat_id}`);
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
      setActiveIndex((current) =>
        items.length ? (current + 1) % items.length : 0,
      );
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((current) =>
        items.length ? (current - 1 + items.length) % items.length : 0,
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(Math.max(0, items.length - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      activate(items[activeIndex]);
    }
  };

  if (!open) return null;

  const showFilters = Boolean(results) || loading;

  return (
    <div
      ref={paletteRef}
      className="fixed inset-0 z-50 flex items-end justify-center bg-overlay sm:items-start sm:px-6 sm:pt-[10vh]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onOpenChange(false);
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search messages and conversations"
        className="flex max-h-[92dvh] w-full max-w-full flex-col overflow-hidden border-t border-rule bg-sheet shadow-[var(--shadow-sheet)] max-sm:rounded-t-sheet max-sm:pb-safe sm:max-h-[min(72dvh,40rem)] sm:max-w-[42rem] sm:rounded-sheet sm:border sm:shadow-[var(--shadow-card)]"
      >
        <div aria-hidden="true" className="yord-sheet-grip sm:hidden" />
        <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-rule px-3 sm:px-4">
          <SearchIcon className="h-4 w-4 shrink-0 text-moss" />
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
              setActiveIndex(0);
            }}
            onKeyDown={onKeyDown}
            placeholder="Search messages or jump to a conversation"
            aria-label="Search messages or conversations"
            className="min-h-11 min-w-0 flex-1 border-0 bg-transparent py-2 text-md text-ink placeholder:text-moss focus-visible:outline-none"
          />
          {loading ? (
            <span
              className="shrink-0 text-micro text-moss"
              role="status"
            >
              Searching…
            </span>
          ) : (
            <kbd className="hidden shrink-0 rounded-[var(--radius-compact)] border border-rule px-1.5 py-0.5 text-micro text-moss sm:inline">
              Esc
            </kbd>
          )}
          <IconButton
            label="Close"
            icon={<CloseIcon className="h-[18px] w-[18px]" />}
            onClick={() => onOpenChange(false)}
            className="-mr-2 sm:-mr-3"
          />
        </div>

        {loading ? (
          <div
            aria-hidden="true"
            className="h-0.5 shrink-0 overflow-hidden bg-rule"
          >
            <div className="h-full w-[45%] animate-pulse rounded-full bg-signal" />
          </div>
        ) : null}

        {showFilters ? (
          <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-rule bg-paper-sunk px-3 py-2 [scrollbar-width:none] sm:flex-wrap sm:px-4">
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
                className={`${chipClass(filters.source === source)} capitalize`}
              >
                {source === "all" ? "All sources" : source}
              </button>
            ))}
            <span
              className="mx-0.5 h-5 w-px shrink-0 bg-rule"
              aria-hidden="true"
            />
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
                className={`${chipClass(filters.kind === kind)} capitalize`}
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
              className={`${chipClass(filters.starred)} inline-flex items-center gap-1.5`}
            >
              <StarIcon className="h-3.5 w-3.5" />
              Saved
            </button>
          </div>
        ) : null}

        {error ? (
          <div className="shrink-0 border-b border-rule bg-paper px-4 py-2">
            <p
              role="status"
              className={`yord-notice ${
                error.startsWith("Building")
                  ? "yord-notice-plain"
                  : "yord-notice-danger"
              }`}
            >
              {error}
            </p>
          </div>
        ) : null}

        <ul
          id={listId}
          role="listbox"
          aria-label={
            results ? "Message results" : "Conversations and search actions"
          }
          className="min-h-0 flex-1 overflow-y-auto py-1"
        >
          {items.length === 0 ? (
            <li role="presentation" className="px-4 py-7">
              <span
                aria-hidden="true"
                className="block h-0.5 w-[26px] rounded-full bg-signal"
              />
              <p className="mt-2.5 font-display text-[1.4375rem] leading-8 font-bold tracking-tight text-ink">
                {loading ? "Searching…" : "No results yet."}
              </p>
              {!loading ? (
                <p className="mt-1 max-w-[330px] text-md leading-[1.45] text-moss">
                  Try a different word or clear the filters.
                </p>
              ) : null}
            </li>
          ) : null}
          {items.map((item, index) => {
            const active = index === activeIndex;
            const showGroup =
              index === 0 || items[index - 1]?.group !== item.group;
            let leading: React.ReactNode;
            let body: React.ReactNode;

            if (item.kind === "chat") {
              const source = chatSourceId(item.chat);
              leading = (
                <ChatGlyph
                  chatId={item.chat.id}
                  title={item.chat.title}
                  source={source}
                />
              );
              body = (
                <>
                  <span className="block truncate text-ui font-medium text-ink">
                    {item.chat.title}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {sourceLabelFor(source)}
                  </span>
                </>
              );
            } else if (item.kind === "hit") {
              const source = String(item.hit.source);
              leading = (
                <ChatGlyph
                  chatId={item.hit.chat_id}
                  title={item.hit.title}
                  source={source}
                />
              );
              body = (
                <>
                  <span className="block truncate text-ui font-medium text-ink">
                    {item.hit.title}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {item.hit.subtitle
                      ? `${sourceLabelFor(source)} · ${item.hit.subtitle}`
                      : sourceLabelFor(source)}
                  </span>
                </>
              );
            } else if (item.kind === "search") {
              leading = (
                <ActionGlyph>
                  {item.recent ? (
                    <ClockIcon className="h-[18px] w-[18px]" />
                  ) : (
                    <SearchIcon className="h-[18px] w-[18px]" />
                  )}
                </ActionGlyph>
              );
              body = (
                <>
                  <span className="block truncate text-ui font-medium text-ink">
                    {item.recent
                      ? item.query
                      : `Search all messages for “${item.query}”`}
                  </span>
                  <span className="block truncate text-meta text-moss">
                    {item.recent ? "Recent search" : "Search every conversation"}
                  </span>
                </>
              );
            } else {
              leading = (
                <ChatGlyph
                  chatId={item.chatId}
                  title={item.title}
                  source={item.source}
                />
              );
              body = (
                <>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-ui font-medium text-ink">
                      {item.title}
                    </span>
                    <KindIcon kind={item.messageKind} />
                    {item.starred ? (
                      <StarIcon
                        className="h-3.5 w-3.5 shrink-0 text-signal"
                        aria-hidden="true"
                      />
                    ) : null}
                  </span>
                  <span className="line-clamp-2 text-meta leading-[1.35] text-moss">
                    <Snippet value={item.snippet} />
                  </span>
                </>
              );
            }

            return (
              <Fragment key={item.key}>
                {showGroup ? (
                  <li
                    role="presentation"
                    className="px-4 pt-3 pb-1 text-micro font-medium text-moss first:pt-1"
                  >
                    {item.group}
                  </li>
                ) : null}
                <li
                  id={`${listId}-${index}`}
                  role="option"
                  aria-selected={active}
                >
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => activate(item)}
                    className={`flex min-h-16 w-full items-center gap-3 px-3.5 py-2 text-left transition-colors active:opacity-80 sm:px-4 ${
                      active ? "bg-paper-raised" : "hover:bg-paper-raised"
                    }`}
                  >
                    {leading}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      {body}
                    </span>
                    <ChevronRightIcon className="h-4 w-4 shrink-0 text-faint" />
                  </button>
                </li>
              </Fragment>
            );
          })}
        </ul>

        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-rule bg-paper px-3 py-2 text-micro text-moss sm:px-4">
          <span className="min-w-0 truncate">
            ↑↓ navigate · Enter open · Esc close
          </span>
          <span className="inline-flex shrink-0 items-center gap-1">
            <kbd className="rounded-[var(--radius-compact)] border border-rule px-1.5 py-0.5">
              ⌘
            </kbd>
            <kbd className="rounded-[var(--radius-compact)] border border-rule px-1.5 py-0.5">
              K
            </kbd>
          </span>
        </div>
      </div>
    </div>
  );
}
