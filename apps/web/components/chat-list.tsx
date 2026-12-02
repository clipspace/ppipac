"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Chat } from "@ppipac/contracts";

import { Button } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import { formatRelativeTime, chatPreview, chatSource, initials } from "@/lib/format";
import { isApiError } from "@/lib/api";

type Filter = "all" | "unread";

interface ChatListProps {
  chats: Chat[];
  loading: boolean;
  error: Error | null;
  activeId: string | null;
  previews: Record<string, string>;
  onRetry: () => void;
  onOpenWhatsApp: () => void;
  className?: string;
}

export function ChatList({
  chats,
  loading,
  error,
  activeId,
  previews,
  onRetry,
  onOpenWhatsApp,
  className = "",
}: ChatListProps) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  const unreadTotal = chats.reduce((sum, chat) => sum + chat.unread_count, 0);
  const serverUnreachable =
    error !== null && isApiError(error) && error.kind === "server_unreachable";

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return chats.filter((chat) => {
      if (filter === "unread" && chat.unread_count === 0) return false;
      if (!needle) return true;
      const source = chatSource(chat).toLowerCase();
      const preview = chatPreview(chat, previews[chat.id]).toLowerCase();
      return (
        chat.title.toLowerCase().includes(needle) ||
        source.includes(needle) ||
        preview.includes(needle)
      );
    });
  }, [chats, filter, previews, query]);

  return (
    <section
      className={`flex h-full min-h-0 flex-col border-rule bg-paper-sunk md:border-r ${className}`}
      aria-label="Conversations"
    >
      <div className="shrink-0 border-b border-rule px-4 pt-4 pb-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            Conversations
          </h2>
          {unreadTotal > 0 ? (
            <span className="text-2xs text-moss" aria-live="polite">
              {unreadTotal} unread
            </span>
          ) : null}
        </div>

        <div className="relative mt-3">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-moss" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="block w-full rounded-control border border-rule bg-paper py-2 pr-2.5 pl-8 text-xs text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          />
        </div>

        <div className="mt-2 flex items-center gap-4 border-b border-rule/70">
          {(["all", "unread"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
              className={`relative -mb-px min-h-9 border-b-2 px-0.5 text-xs font-medium capitalize transition-colors max-md:min-h-11 ${
                filter === value
                  ? "border-ink text-ink"
                  : "border-transparent text-moss hover:text-ink"
              }`}
            >
              {value}
              {value === "unread" && unreadTotal > 0 ? (
                <span className="ml-1.5 text-signal">{unreadTotal}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <ul aria-label="Loading conversations" aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <li key={row} className="flex gap-3 border-b border-rule/70 px-4 py-3.5">
                <span className="skeleton h-9 w-9 shrink-0 rounded-full" />
                <span className="min-w-0 flex-1 space-y-2 pt-0.5">
                  <span className="skeleton block h-3 w-2/5" />
                  <span className="skeleton block h-2.5 w-4/5" />
                </span>
              </li>
            ))}
          </ul>
        ) : error ? (
          <div className="px-4 py-6">
            <p className="text-sm font-medium text-ink">
              {serverUnreachable
                ? "The server cannot be reached."
                : "Conversations could not load."}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {serverUnreachable
                ? "Check that the ppipac server is running, then try again."
                : error.message}
            </p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : chats.length === 0 ? (
          <div className="px-4 py-6">
            <p className="text-sm font-medium text-ink">No conversations yet.</p>
            <p className="mt-1 text-xs leading-5 text-moss">
              WhatsApp chats appear here after you connect a number. Messages
              already on the server load as soon as one exists.
            </p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={onOpenWhatsApp}>
              Connect WhatsApp
            </Button>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-4 py-6">
            <p className="text-sm font-medium text-ink">
              {filter === "unread" ? "Nothing unread." : "No conversations match."}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {filter === "unread"
                ? "Every conversation has been read."
                : `Nothing here matches “${query.trim()}”.`}
            </p>
            <Button
              variant="quiet"
              size="sm"
              className="mt-2 -ml-2"
              onClick={() => {
                setQuery("");
                setFilter("all");
              }}
            >
              Clear search and filter
            </Button>
          </div>
        ) : (
          <ul>
            {visible.map((chat) => (
              <li key={chat.id} className="border-b border-rule/70">
                <Link
                  href={`/app/chat/${chat.id}`}
                  aria-current={activeId === chat.id ? "page" : undefined}
                  className={`flex gap-3 px-4 py-3 transition-colors ${
                    activeId === chat.id
                      ? "bg-paper"
                      : "hover:bg-[color-mix(in_srgb,var(--color-paper)_55%,transparent)]"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border text-2xs font-semibold uppercase ${
                      chat.unread_count > 0
                        ? "border-ink bg-ink text-paper"
                        : "border-rule bg-paper text-moss"
                    }`}
                  >
                    {initials(chat.title)}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span
                        className={`truncate text-sm ${
                          chat.unread_count > 0
                            ? "font-semibold text-ink"
                            : "font-medium text-ink"
                        }`}
                      >
                        {chat.title}
                      </span>
                      <span className="shrink-0 text-2xs text-moss">
                        {chat.last_message_at
                          ? formatRelativeTime(chat.last_message_at)
                          : ""}
                      </span>
                    </span>

                    <span className="mt-0.5 flex items-center gap-1.5">
                      <span className="text-2xs text-moss">{chatSource(chat)}</span>
                      {chat.archived ? (
                        <span className="text-2xs text-moss">· Archived</span>
                      ) : null}
                      {chat.muted ? (
                        <span className="text-2xs text-moss">· Muted</span>
                      ) : null}
                      {chat.unread_count > 0 ? (
                        <span
                          className="ml-auto inline-flex min-h-4 min-w-4 items-center justify-center bg-signal px-1 text-2xs leading-4 font-semibold text-paper"
                          aria-label={`${chat.unread_count} unread`}
                        >
                          {chat.unread_count > 99 ? "99+" : chat.unread_count}
                        </span>
                      ) : null}
                    </span>

                    <span
                      className={`mt-0.5 block truncate text-xs ${
                        chat.unread_count > 0 ? "text-ink" : "text-moss"
                      }`}
                    >
                      {chatPreview(chat, previews[chat.id])}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
