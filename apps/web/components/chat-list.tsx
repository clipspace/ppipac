"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Chat } from "@ppipac/contracts";

import { useConnections } from "@/components/connections-provider";
import { SourceBadge } from "@/components/source-badge";
import { Button } from "@/components/ui/button";
import { SearchIcon } from "@/components/ui/icons";
import {
  chatSourceId,
  chatAccountId,
  isMockAccount,
  type ChatSource,
} from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { sourceOrder } from "@/lib/sources";
import { formatRelativeTime, chatPreview, initials } from "@/lib/format";
import { isSnoozed, formatDueTime } from "@/lib/scheduling";
import { isApiError } from "@/lib/api";
import { useI18n, type TranslationKey } from "@/lib/i18n";

type Filter = "all" | "unread" | "archived" | "snoozed";
type SourceFilter = ChatSource | "all";
type AccountFilter = string | "all";

const FILTER_LABELS: Record<Filter, TranslationKey> = {
  all: "chat.filterAll",
  unread: "chat.filterUnread",
  snoozed: "chat.filterSnoozed",
  archived: "chat.filterArchived",
};

interface ChatListProps {
  chats: Chat[];
  loading: boolean;
  error: Error | null;
  activeId: string | null;
  previews: Record<string, string>;
  nowMs: number;
  onRetry: () => void;
  /** Opens the global search palette. */
  onOpenSearch?: () => void;
  /** Opens or creates a 1:1 ppipac room by username. */
  onNewDirect?: (username: string) => Promise<void>;
  onUnsnooze?: (chat: Chat) => Promise<void>;
  onOpenScheduled?: () => void;
  className?: string;
}

export function ChatList({
  chats,
  loading,
  error,
  activeId,
  previews,
  nowMs,
  onRetry,
  onOpenSearch,
  onNewDirect,
  onUnsnooze,
  onOpenScheduled,
  className = "",
}: ChatListProps) {
  const { accounts } = useConnections();
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [accountFilter, setAccountFilter] = useState<AccountFilter>("all");
  const [directOpen, setDirectOpen] = useState(false);
  const [directName, setDirectName] = useState("");
  const [directBusy, setDirectBusy] = useState(false);
  const [directError, setDirectError] = useState<string | null>(null);

  async function submitDirect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const username = directName.trim();
    if (!username || !onNewDirect || directBusy) return;
    setDirectBusy(true);
    setDirectError(null);
    try {
      await onNewDirect(username);
      setDirectName("");
      setDirectOpen(false);
    } catch (cause) {
      setDirectError(
        cause instanceof Error
          ? cause.message
          : t("chat.directFailed"),
      );
    } finally {
      setDirectBusy(false);
    }
  }

  const unreadTotal = chats.reduce(
    (sum, chat) =>
      sum + (!isSnoozed(chat, nowMs) && chat.unread_count > 0 ? 1 : 0),
    0,
  );
  const archivedTotal = chats.filter(
    (chat) => chat.archived && !isSnoozed(chat, nowMs),
  ).length;
  const snoozedTotal = chats.filter((chat) => isSnoozed(chat, nowMs)).length;
  const serverUnreachable =
    error !== null && isApiError(error) && error.kind === "server_unreachable";

  const sourceOptions = useMemo(() => {
    const present = new Set<ChatSource>();
    for (const chat of chats) present.add(chatSourceId(chat));
    for (const account of accounts) present.add(account.source);
    return [...present].sort((a, b) => sourceOrder(a) - sourceOrder(b));
  }, [accounts, chats]);

  useEffect(() => {
    if (sourceFilter !== "all" && !sourceOptions.includes(sourceFilter)) {
      setSourceFilter("all");
    }
  }, [sourceFilter, sourceOptions]);

  useEffect(() => {
    if (accountFilter === "all") return;
    const account = accounts.find((entry) => entry.id === accountFilter);
    if (!account) {
      setAccountFilter("all");
      return;
    }
    if (sourceFilter !== "all" && account.source !== sourceFilter) {
      setAccountFilter("all");
    }
  }, [accountFilter, accounts, sourceFilter]);

  const accountOptions = useMemo(
    () =>
      sourceFilter === "all"
        ? accounts
        : accounts.filter((account) => account.source === sourceFilter),
    [accounts, sourceFilter],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return chats
      .filter((chat) => {
        const snoozed = isSnoozed(chat, nowMs);
        if (filter === "snoozed") {
          if (!snoozed) return false;
        } else if (snoozed) {
          // Snoozed chats leave the inbox; the Snoozed tab keeps them reachable.
          return false;
        }
        if (filter === "unread" && chat.unread_count === 0) return false;
        if (filter === "archived") {
          if (!chat.archived) return false;
        } else if (filter !== "snoozed" && chat.archived) {
          return false;
        }
        if (sourceFilter !== "all" && chatSourceId(chat) !== sourceFilter) {
          return false;
        }
        if (accountFilter !== "all" && chatAccountId(chat) !== accountFilter) {
          return false;
        }
        if (!needle) return true;
        const source = SOURCE_LABELS[chatSourceId(chat)].toLowerCase();
        const preview = chatPreview(chat, previews[chat.id]).toLowerCase();
        const account = accounts.find(
          (entry) => entry.id === chatAccountId(chat),
        );
        const accountName = account?.display_name.toLowerCase() ?? "";
        return (
          chat.title.toLowerCase().includes(needle) ||
          source.includes(needle) ||
          accountName.includes(needle) ||
          preview.includes(needle)
        );
      })
      .sort((a, b) => {
        const at = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
        const bt = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
        return bt - at;
      });
  }, [accounts, accountFilter, chats, filter, nowMs, previews, query, sourceFilter]);

  return (
    <section
      className={`flex h-full min-h-0 flex-col border-rule bg-paper-sunk md:border-r ${className}`}
      aria-label={t("nav.conversations")}
    >
      <div className="shrink-0 border-b border-rule px-4 pt-4 pb-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight text-ink">
            {t("nav.conversations")}
          </h2>
          <div className="flex items-center gap-3">
            {unreadTotal > 0 ? (
              <span className="text-2xs text-moss" aria-live="polite">
                {t("chat.unread", { count: unreadTotal })}
              </span>
            ) : null}
            <Link
              href="/app/sources"
              className="text-2xs text-moss underline decoration-edge underline-offset-4 hover:text-ink"
            >
              {t("nav.sources")}
            </Link>
            {onOpenScheduled ? (
              <button
                type="button"
                onClick={onOpenScheduled}
                className="text-2xs text-moss underline decoration-edge underline-offset-4 hover:text-ink"
              >
                {t("nav.later")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="relative mt-3">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-moss" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("chat.searchPlaceholder")}
            aria-label={t("chat.searchPlaceholder")}
            className="block w-full rounded-control border border-rule bg-paper py-2 pr-2.5 pl-8 text-xs text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          />
        </div>

        {onOpenSearch ? (
          <button
            type="button"
            onClick={onOpenSearch}
            className="mt-2 flex min-h-8 w-full items-center justify-between gap-2 rounded-control border border-dashed border-rule px-2.5 text-2xs text-moss hover:border-edge hover:text-ink"
          >
            <span className="inline-flex items-center gap-1.5">
              <SearchIcon className="h-3.5 w-3.5" />
              {t("chat.searchAllMessages")}
            </span>
            <kbd className="rounded border border-rule px-1 py-0.5">⌘K</kbd>
          </button>
        ) : null}

        {onNewDirect ? (
          directOpen ? (
            <form onSubmit={submitDirect} className="mt-2 space-y-2 rounded-control border border-rule bg-paper p-2.5">
              <p className="text-2xs text-moss">{t("chat.directHint")}</p>
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  value={directName}
                  onChange={(event) => setDirectName(event.target.value)}
                  placeholder={t("chat.directPlaceholder")}
                  aria-label={t("chat.directPlaceholder")}
                  maxLength={64}
                  autoCapitalize="none"
                  autoCorrect="off"
                  className="block min-w-0 flex-1 rounded-control border border-rule bg-sunk px-2 py-1.5 text-xs text-ink placeholder:text-moss/80 focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                />
                <Button
                  type="submit"
                  disabled={directBusy || directName.trim().length === 0}
                  className="shrink-0 px-2.5 py-1.5 text-2xs"
                >
                  {directBusy ? t("chat.directStarting") : t("chat.directStart")}
                </Button>
                <button
                  type="button"
                  onClick={() => {
                    setDirectOpen(false);
                    setDirectError(null);
                  }}
                  className="shrink-0 text-2xs text-moss underline decoration-edge underline-offset-4 hover:text-ink"
                >
                  {t("common.cancel")}
                </button>
              </div>
              {directError ? (
                <p className="text-2xs text-danger" role="alert">
                  {directError}
                </p>
              ) : null}
            </form>
          ) : (
            <button
              type="button"
              onClick={() => {
                setDirectOpen(true);
                setDirectError(null);
              }}
              className="mt-2 flex min-h-8 w-full items-center gap-1.5 rounded-control border border-dashed border-rule px-2.5 text-2xs text-moss hover:border-edge hover:text-ink"
            >
              <span aria-hidden>✉</span>
              {t("chat.newDirect")}
            </button>
          )
        ) : null}

        <div className="mt-2 flex items-center gap-4 border-b border-rule/70">
          {(["all", "unread", "snoozed", "archived"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
              className={`relative -mb-px min-h-9 border-b-2 px-0.5 text-xs font-medium transition-colors max-md:min-h-11 ${
                filter === value
                  ? "border-ink text-ink"
                  : "border-transparent text-moss hover:text-ink"
              }`}
            >
              {t(FILTER_LABELS[value])}
              {value === "unread" && unreadTotal > 0 ? (
                <span className="ml-1.5 text-signal">{unreadTotal}</span>
              ) : null}
              {value === "snoozed" && snoozedTotal > 0 ? (
                <span className="ml-1.5 text-moss">{snoozedTotal}</span>
              ) : null}
              {value === "archived" && archivedTotal > 0 ? (
                <span className="ml-1.5 text-moss">{archivedTotal}</span>
              ) : null}
            </button>
          ))}
          {accountOptions.length > 0 ? (
            <label className="ml-auto flex min-w-0 items-center gap-1.5 text-2xs text-moss">
              <span className="sr-only">{t("chat.filterByAccount")}</span>
              <select
                value={accountFilter}
                onChange={(event) => setAccountFilter(event.target.value)}
                className="max-w-[9.5rem] rounded-control border border-rule bg-paper py-1 pl-1.5 pr-6 text-2xs text-ink focus-visible:border-signal focus-visible:outline-none"
                aria-label={t("chat.filterByAccount")}
              >
                <option value="all">{t("chat.allAccounts")}</option>
                {accountOptions.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.display_name}
                    {isMockAccount(account) ? " (mock)" : ""}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        {sourceOptions.length > 0 ? (
          <div
            role="group"
            aria-label={t("chat.filterBySource")}
            className="mt-2 flex gap-1 overflow-x-auto pb-1"
          >
            <button
              type="button"
              onClick={() => setSourceFilter("all")}
              aria-pressed={sourceFilter === "all"}
              className={`min-h-8 shrink-0 border px-2 text-2xs ${
                sourceFilter === "all"
                  ? "border-ink bg-ink text-paper"
                  : "border-rule text-moss hover:border-edge hover:text-ink"
              } max-md:min-h-11`}
            >
              {t("chat.filterAll")}
            </button>
            {sourceOptions.map((source) => {
              const count = chats.filter((chat) => chatSourceId(chat) === source).length;
              return (
                <button
                  key={source}
                  type="button"
                  onClick={() => setSourceFilter(source)}
                  aria-pressed={sourceFilter === source}
                  className={`min-h-8 shrink-0 border px-2 text-2xs ${
                    sourceFilter === source
                      ? "border-ink bg-ink text-paper"
                      : "border-rule text-moss hover:border-edge hover:text-ink"
                  } max-md:min-h-11`}
                >
                  {SOURCE_LABELS[source]}
                  <span className="ml-1 opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <ul aria-label={t("chat.loading")} aria-busy="true">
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
                ? t("chat.serverUnreachableTitle")
                : t("chat.loadFailedTitle")}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {serverUnreachable
                ? t("chat.serverUnreachableBody")
                : error.message}
            </p>
            <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
              {t("common.tryAgain")}
            </Button>
          </div>
        ) : chats.length === 0 ? (
          <div className="px-4 py-6">
            <p className="text-sm font-medium text-ink">
              {t("chat.noChatsTitle")}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {t("chat.noChatsBody")}
            </p>
            <Link
              href="/app/sources"
              className="mt-3 inline-flex min-h-9 items-center rounded-control border border-edge px-2.5 text-xs font-medium text-ink hover:bg-paper-sunk"
            >
              {t("chat.connectSource")}
            </Link>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-4 py-6">
            <p className="text-sm font-medium text-ink">
              {filter === "unread"
                ? t("chat.nothingUnread")
                : filter === "archived"
                  ? t("chat.nothingArchived")
                  : filter === "snoozed"
                    ? t("chat.nothingSnoozed")
                    : t("chat.noMatches")}
            </p>
            <p className="mt-1 text-xs leading-5 text-moss">
              {filter === "unread"
                ? t("chat.nothingUnreadBody")
                : filter === "archived"
                  ? t("chat.nothingArchivedBody")
                  : filter === "snoozed"
                    ? t("chat.nothingSnoozedBody")
                    : t("chat.noMatchesBody", { query: query.trim() })}
            </p>
            <Button
              variant="quiet"
              size="sm"
              className="mt-2 -ml-2"
              onClick={() => {
                setQuery("");
                setFilter("all");
                setSourceFilter("all");
                setAccountFilter("all");
              }}
            >
              {t("chat.clearFilters")}
            </Button>
          </div>
        ) : (
          <ul>
            {visible.map((chat) => {
              const source = chatSourceId(chat);
              const account = accounts.find(
                (entry) => entry.id === chatAccountId(chat),
              );
              return (
                <li key={chat.id} className="border-b border-rule/70">
                  <Link
                    href={`/app/chat/${chat.id}`}
                    aria-current={activeId === chat.id ? "page" : undefined}
                    className={`chat-row flex gap-3 px-4 py-3 transition-colors ${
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
                        <SourceBadge source={source} />
                        {account ? (
                          <span className="min-w-0 truncate text-2xs text-moss">
                            {account.display_name}
                            {isMockAccount(account) ? " · mock" : ""}
                          </span>
                        ) : null}
                        {chat.archived ? (
                          <span className="text-2xs text-moss">
                            · {t("chat.archived")}
                          </span>
                        ) : null}
                        {chat.muted ? (
                          <span className="text-2xs text-moss">
                            · {t("chat.muted")}
                          </span>
                        ) : null}
                        {chat.snoozed_until && isSnoozed(chat, nowMs) ? (
                          <span className="min-w-0 truncate text-2xs text-moss">
                            ·{" "}
                            {t("chat.snoozedUntil", {
                              time: formatDueTime(chat.snoozed_until),
                            })}
                          </span>
                        ) : null}
                        {chat.unread_count > 0 ? (
                          <span
                            className="ml-auto inline-flex min-h-4 min-w-4 items-center justify-center bg-signal px-1 text-2xs leading-4 font-semibold text-paper"
                            aria-label={t("chat.unread", {
                              count: chat.unread_count,
                            })}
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
                  {isSnoozed(chat, nowMs) && onUnsnooze ? (
                    <div className="flex justify-end px-4 pb-2">
                      <Button
                        variant="quiet"
                        size="sm"
                        onClick={() => void onUnsnooze(chat)}
                      >
                        {t("chat.unsnooze")}
                      </Button>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
