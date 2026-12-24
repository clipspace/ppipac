"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, NotificationLevel } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import { useConnections } from "@/components/connections-provider";
import { NewChatDialog } from "@/components/new-chat-dialog";
import { NotificationLevelPicker } from "@/components/notification-level-picker";
import { SourceBadge } from "@/components/source-badge";
import { Button } from "@/components/ui/button";
import { CheckIcon, MoreIcon, SearchIcon } from "@/components/ui/icons";
import { useToast } from "@/components/ui/toast";
import {
  chatSourceId,
  chatAccountId,
  isMockAccount,
  type BetaChat,
  type ChatSource,
} from "@/lib/beta";
import { effectiveNotificationLevel } from "@/lib/notification-level";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { sourceOrder } from "@/lib/sources";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { formatRelativeTime, chatPreview } from "@/lib/format";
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
  /** Opens or creates a direct chat from the unified directory search. */
  onChatStarted?: (chat: BetaChat) => void;
  onOpenChat?: (chatId: string) => void;
  onSetNotificationLevel?: (
    chat: Chat,
    level: NotificationLevel,
  ) => Promise<void>;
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
  onChatStarted,
  onOpenChat,
  onSetNotificationLevel,
  onUnsnooze,
  onOpenScheduled,
  className = "",
}: ChatListProps) {
  const { accounts } = useConnections();
  const { t } = useI18n();
  const { pushToast } = useToast();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [accountFilter, setAccountFilter] = useState<AccountFilter>("all");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [menuChatId, setMenuChatId] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuChatId) return;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuChatId(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuChatId(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuChatId]);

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
      className={`flex h-full min-h-0 flex-col border-outline-variant bg-surface md:border-r ${className}`}
      aria-label={t("nav.conversations")}
    >
      <div className="shrink-0 border-b border-outline-variant px-4 pt-4 pb-2">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="text-title-large text-on-surface">
            {t("nav.conversations")}
          </h2>
          <div className="flex items-center gap-2">
            {unreadTotal > 0 ? (
              <span className="text-label-medium text-on-surface-variant" aria-live="polite">
                {t("chat.unread", { count: unreadTotal })}
              </span>
            ) : null}
            <Link
              href="/app/sources"
              className="m3-state inline-flex min-h-8 items-center rounded-full px-2 text-label-medium text-primary underline underline-offset-4"
            >
              {t("nav.sources")}
            </Link>
            {onOpenScheduled ? (
              <button
                type="button"
                onClick={onOpenScheduled}
                className="m3-state inline-flex min-h-8 items-center rounded-full px-2 text-label-medium text-primary underline underline-offset-4"
              >
                {t("nav.later")}
              </button>
            ) : null}
          </div>
        </div>

        <div className="relative mt-3">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-4 h-5 w-5 -translate-y-1/2 text-on-surface-variant" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("chat.searchPlaceholder")}
            aria-label={t("chat.searchPlaceholder")}
            className="block min-h-14 w-full rounded-full border border-transparent bg-surface-container-high py-3 pr-4 pl-12 text-body-large text-on-surface placeholder:text-on-surface-variant focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
          />
        </div>

        {onOpenSearch ? (
          <button
            type="button"
            onClick={onOpenSearch}
            className="m3-state mt-2 flex min-h-10 w-full items-center justify-between gap-2 rounded-full border border-outline bg-surface px-4 text-label-large text-primary"
          >
            <span className="inline-flex items-center gap-1.5">
              <SearchIcon className="h-4 w-4" />
              {t("chat.searchAllMessages")}
            </span>
            <kbd className="rounded-xs border border-outline-variant px-1.5 py-0.5 text-label-small text-on-surface-variant">
              ⌘K
            </kbd>
          </button>
        ) : null}

        <button
          type="button"
          onClick={() => setNewChatOpen(true)}
          className="m3-state mt-2 flex min-h-10 w-full items-center justify-center gap-2 rounded-full border border-transparent bg-secondary-container px-4 text-label-large text-on-secondary-container"
        >
          <span aria-hidden="true">＋</span>
          {t("newChat.title")}
        </button>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {(["all", "unread", "snoozed", "archived"] as const).map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
              className={`m3-state inline-flex min-h-8 shrink-0 items-center gap-1 rounded-sm border px-3 text-label-large transition-[color,background-color,border-color] duration-[var(--md-sys-motion-duration-short3)] ease-[var(--md-sys-motion-easing-emphasized)] max-md:min-h-12 ${
                filter === value
                  ? "border-transparent bg-secondary-container text-on-secondary-container"
                  : "border-outline bg-surface text-on-surface-variant"
              }`}
            >
              {filter === value ? <CheckIcon className="h-4 w-4" /> : null}
              {t(FILTER_LABELS[value])}
              {value === "unread" && unreadTotal > 0 ? (
                <span className="ml-0.5 text-label-medium">{unreadTotal}</span>
              ) : null}
              {value === "snoozed" && snoozedTotal > 0 ? (
                <span className="ml-0.5 text-label-medium">{snoozedTotal}</span>
              ) : null}
              {value === "archived" && archivedTotal > 0 ? (
                <span className="ml-0.5 text-label-medium">{archivedTotal}</span>
              ) : null}
            </button>
          ))}
          {accountOptions.length > 0 ? (
            <label className="ml-auto flex min-w-0 items-center gap-1.5 text-label-medium text-on-surface-variant">
              <span className="sr-only">{t("chat.filterByAccount")}</span>
              <select
                value={accountFilter}
                onChange={(event) => setAccountFilter(event.target.value)}
                className="max-w-[9.5rem] min-h-8 rounded-xs border border-outline bg-surface px-2 text-label-medium text-on-surface focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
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
            className="mt-2 flex gap-2 overflow-x-auto pb-1"
          >
            <button
              type="button"
              onClick={() => setSourceFilter("all")}
              aria-pressed={sourceFilter === "all"}
              className={`m3-state inline-flex min-h-8 shrink-0 items-center gap-1 rounded-sm border px-3 text-label-large transition-[color,background-color,border-color] duration-[var(--md-sys-motion-duration-short3)] ease-[var(--md-sys-motion-easing-emphasized)] ${
                sourceFilter === "all"
                  ? "border-transparent bg-secondary-container text-on-secondary-container"
                  : "border-outline bg-surface text-on-surface-variant"
              } max-md:min-h-12`}
            >
              {sourceFilter === "all" ? <CheckIcon className="h-4 w-4" /> : null}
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
                  className={`m3-state inline-flex min-h-8 shrink-0 items-center gap-1 rounded-sm border px-3 text-label-large transition-[color,background-color,border-color] duration-[var(--md-sys-motion-duration-short3)] ease-[var(--md-sys-motion-easing-emphasized)] ${
                    sourceFilter === source
                      ? "border-transparent bg-secondary-container text-on-secondary-container"
                      : "border-outline bg-surface text-on-surface-variant"
                  } max-md:min-h-12`}
                >
                  {sourceFilter === source ? <CheckIcon className="h-4 w-4" /> : null}
                  {SOURCE_LABELS[source]}
                  <span className="ml-0.5 text-label-medium">{count}</span>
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
              <li key={row} className="flex gap-3 border-b border-outline-variant px-4 py-3.5">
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
            <p className="text-title-small text-on-surface">
              {serverUnreachable
                ? t("chat.serverUnreachableTitle")
                : t("chat.loadFailedTitle")}
            </p>
            <p className="mt-1 text-body-small text-on-surface-variant">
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
            <p className="text-title-small text-on-surface">
              {t("chat.noChatsTitle")}
            </p>
            <p className="mt-1 text-body-small text-on-surface-variant">
              {t("chat.noChatsBody")}
            </p>
            <Link
              href="/app/sources"
              className="m3-state mt-3 inline-flex min-h-10 items-center rounded-full border border-outline px-4 text-label-large text-primary"
            >
              {t("chat.connectSource")}
            </Link>
          </div>
        ) : visible.length === 0 ? (
          <div className="px-4 py-6">
            <p className="text-title-small text-on-surface">
              {filter === "unread"
                ? t("chat.nothingUnread")
                : filter === "archived"
                  ? t("chat.nothingArchived")
                  : filter === "snoozed"
                    ? t("chat.nothingSnoozed")
                    : t("chat.noMatches")}
            </p>
            <p className="mt-1 text-body-small text-on-surface-variant">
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
            {visible.map((chat, index) => {
              const source = chatSourceId(chat);
              const account = accounts.find(
                (entry) => entry.id === chatAccountId(chat),
              );
              const level = effectiveNotificationLevel(chat, nowMs);
              const menuOpen = menuChatId === chat.id;
              const selected = activeId === chat.id;
              return (
                <li
                  key={chat.id}
                  className="m3-list-item border-b border-outline-variant"
                  style={{ "--m3-list-index": Math.min(index, 7) } as React.CSSProperties}
                >
                  <div className="flex items-stretch">
                  <Link
                    href={`/app/chat/${chat.id}`}
                    aria-current={selected ? "page" : undefined}
                    className={`chat-row m3-state flex min-w-0 flex-1 items-center gap-4 px-4 py-3 transition-colors ${
                      selected
                        ? "bg-secondary-container text-on-secondary-container"
                        : "bg-surface"
                    }`}
                  >
                    <Avatar
                      name={chat.title}
                      chatId={chat.id}
                      enabled={sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)}
                      size={36}
                      tone={chat.unread_count > 0 ? "unread" : "default"}
                      className="mt-0.5"
                    />

                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span
                          className={`truncate text-title-medium ${
                            selected ? "text-on-secondary-container" : "text-on-surface"
                          } ${chat.unread_count > 0 ? "font-medium" : ""}`}
                        >
                          {chat.title}
                        </span>
                        <span
                          className={`shrink-0 text-label-small ${
                            selected ? "text-on-secondary-container" : "text-on-surface-variant"
                          }`}
                        >
                          {chat.last_message_at
                            ? formatRelativeTime(chat.last_message_at)
                            : ""}
                        </span>
                      </span>

                      <span className="mt-0.5 flex items-center gap-1.5">
                        <SourceBadge source={source} />
                        {account ? (
                          <span className="min-w-0 truncate text-label-small text-on-surface-variant">
                            {account.display_name}
                            {isMockAccount(account) ? " · mock" : ""}
                          </span>
                        ) : null}
                        {chat.archived ? (
                          <span className="text-label-small text-on-surface-variant">
                            · {t("chat.archived")}
                          </span>
                        ) : null}
                        {level === "none" ? (
                          <span className="text-label-small text-on-surface-variant">
                            · {t("chat.muted")}
                          </span>
                        ) : level === "mentions" ? (
                          <span className="text-label-small text-on-surface-variant">
                            · {t("chat.mentionsOnly")}
                          </span>
                        ) : null}
                        {chat.snoozed_until && isSnoozed(chat, nowMs) ? (
                          <span className="min-w-0 truncate text-label-small text-on-surface-variant">
                            ·{" "}
                            {t("chat.snoozedUntil", {
                              time: formatDueTime(chat.snoozed_until),
                            })}
                          </span>
                        ) : null}
                        {chat.unread_count > 0 ? (
                          <span
                            className={`ml-auto inline-flex min-h-5 min-w-5 items-center justify-center rounded-full px-1.5 text-label-small ${
                              selected
                                ? "bg-primary text-on-primary"
                                : "bg-secondary-container text-on-secondary-container"
                            }`}
                            aria-label={t("chat.unread", {
                              count: chat.unread_count,
                            })}
                          >
                            {chat.unread_count > 99 ? "99+" : chat.unread_count}
                          </span>
                        ) : null}
                      </span>

                      <span
                        className={`mt-0.5 block truncate text-body-medium ${
                          selected ? "text-on-secondary-container" : "text-on-surface-variant"
                        } ${chat.unread_count > 0 && !selected ? "text-on-surface" : ""}`}
                      >
                        {chatPreview(chat, previews[chat.id])}
                      </span>
                    </span>
                  </Link>
                  {onSetNotificationLevel ? (
                    <div
                      ref={menuOpen ? menuRef : undefined}
                      className="relative flex shrink-0 items-start pr-1 pt-2.5"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setMenuChatId((current) =>
                            current === chat.id ? null : chat.id,
                          )
                        }
                        aria-label={t("notifications.title")}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
                      >
                        <MoreIcon className="h-5 w-5" />
                      </button>
                      {menuOpen ? (
                        <div
                          role="menu"
                          aria-label={t("notifications.title")}
                          className="m3-menu absolute top-10 right-0 z-30 w-56 py-2"
                        >
                          <p className="px-3 py-2 text-title-small text-on-surface">
                            {t("notifications.title")}
                          </p>
                          <NotificationLevelPicker
                            compact
                            chat={chat}
                            onSelect={(next) => {
                              setMenuChatId(null);
                              void onSetNotificationLevel(chat, next).catch(
                                (cause: unknown) => {
                                  pushToast({
                                    message:
                                      cause instanceof Error
                                        ? cause.message
                                        : t("newChat.errGeneric"),
                                    tone: "error",
                                  });
                                },
                              );
                            }}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  </div>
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

      <NewChatDialog
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onOpenChat={(id) => onOpenChat?.(id)}
        onChatStarted={(chat) => onChatStarted?.(chat)}
      />
    </section>
  );
}
