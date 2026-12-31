"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Chat, NotificationLevel } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import { DriveBackupCard } from "@/components/drive-backup-card";
import { useConnections } from "@/components/connections-provider";
import { NewChatDialog } from "@/components/new-chat-dialog";
import { NotificationLevelPicker } from "@/components/notification-level-picker";
import { SourceTag } from "@/components/source-badge";
import { Button, buttonClass } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import {
  AlertIcon,
  ArchiveIcon,
  BellOffIcon,
  BridgeIcon,
  ClockIcon,
  CloseIcon,
  MoreIcon,
  PencilIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  ShareIcon,
} from "@/components/ui/icons";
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
import { chatMatchesInboxQuery } from "@/lib/chat-search";
import {
  buildChatSharePayload,
  shareOrCopy,
  shareToastKey,
} from "@/lib/share";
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

export interface ChatOutboxCounts {
  queued: number;
  sending: number;
  failed: number;
  paused: number;
}

interface ChatListProps {
  chats: Chat[];
  loading: boolean;
  error: Error | null;
  activeId: string | null;
  previews: Record<string, string>;
  /** Per-chat local outbox counts (queued/sending/failed/paused). */
  outboxByChat?: Record<string, ChatOutboxCounts>;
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

function ListEmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-start gap-2.5 px-7 py-12">
      <span
        aria-hidden="true"
        className="mb-0.5 h-0.5 w-[26px] rounded-[1px] bg-signal"
      />
      <p className="font-display text-[23px] leading-[32px] font-bold text-ink">
        {title}
      </p>
      {body ? (
        <p className="max-w-[330px] font-sans text-[15px] leading-[21.75px] text-moss">
          {body}
        </p>
      ) : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export function ChatList({
  chats,
  loading,
  error,
  activeId,
  previews,
  outboxByChat = {},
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

  async function shareChat(chat: Chat, title: string) {
    const result = await shareOrCopy(
      buildChatSharePayload({
        chatId: chat.id,
        title,
        preview: chat.last_message_preview,
      }),
    );
    const key = shareToastKey(result);
    if (key) {
      pushToast({
        message: t(key),
        tone: result === "copied" ? "success" : "error",
      });
    }
  }

  const unreadTotal = chats.reduce(
    (sum, chat) =>
      sum +
      (!isSnoozed(chat, nowMs) &&
      effectiveNotificationLevel(chat, nowMs) !== "none" &&
      chat.unread_count > 0
        ? 1
        : 0),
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
    const needle = query.trim();
    return chats
      .filter((chat) => {
        const snoozed = isSnoozed(chat, nowMs);
        const muted = effectiveNotificationLevel(chat, nowMs) === "none";
        if (filter === "snoozed") {
          if (!snoozed) return false;
        } else if (snoozed) {
          // Snoozed chats leave the inbox; the Snoozed tab keeps them reachable.
          return false;
        }
        // Muted chats reveal nothing missed; the unread tab skips them.
        if (filter === "unread" && (muted || chat.unread_count === 0)) {
          return false;
        }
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
        return chatMatchesInboxQuery(chat, needle, previews[chat.id]);
      })
      .sort((a, b) => {
        const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
        if (pinDiff !== 0) return pinDiff;
        const at = a.last_message_at ? new Date(a.last_message_at).getTime() : 0;
        const bt = b.last_message_at ? new Date(b.last_message_at).getTime() : 0;
        return bt - at;
      });
  }, [accountFilter, chats, filter, nowMs, previews, query, sourceFilter]);

  return (
    <section
      className={`flex h-full min-h-0 flex-col border-rule bg-paper md:border-r ${className}`}
      aria-label={t("nav.conversations")}
    >
      <div className="shrink-0 border-b border-rule bg-paper pt-2 pb-1.5">
        <div className="flex min-h-10 items-center gap-1 pr-2 pl-4">
          <div className="flex min-w-0 flex-1 items-baseline gap-2">
            <h2 className="truncate font-sans text-[22px] leading-[27px] font-semibold tracking-[-0.2px] text-signal">
              {t("nav.conversations")}
            </h2>
            {unreadTotal > 0 ? (
              <span
                className="shrink-0 text-[11px] leading-[15.4px] text-moss"
                aria-live="polite"
              >
                {t("chat.unread", { count: unreadTotal })}
              </span>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {onOpenScheduled ? (
              <IconButton
                label={t("nav.scheduled")}
                tooltip={t("nav.later")}
                icon={<ClockIcon className="h-5 w-5" />}
                onClick={onOpenScheduled}
              />
            ) : null}
            <IconButton
              label={t("newChat.title")}
              icon={<PlusIcon className="h-5 w-5" />}
              onClick={() => setNewChatOpen(true)}
            />
          </div>
        </div>

        <div className="mx-4 mt-1.5 flex min-h-12 items-center gap-1 rounded-[24px] border border-rule bg-paper-sunk pr-0.5 pl-1 transition-colors focus-within:border-signal focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper">
          {onOpenSearch ? (
            <button
              type="button"
              onClick={onOpenSearch}
              aria-label={t("chat.searchAllMessages")}
              title={t("chat.searchHint")}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              <SearchIcon className="h-[18px] w-[18px]" />
            </button>
          ) : (
            <span
              aria-hidden="true"
              className="grid h-11 w-11 shrink-0 place-items-center text-moss"
            >
              <SearchIcon className="h-[18px] w-[18px]" />
            </span>
          )}
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("chat.searchPlaceholder")}
            aria-label={t("chat.searchPlaceholder")}
            className="h-11 min-w-0 flex-1 bg-transparent px-0 text-[15px] leading-[22px] text-ink outline-none placeholder:text-moss focus-visible:outline-none"
          />
          {query.length > 0 ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label={t("chat.clearSearch")}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              <CloseIcon className="h-[18px] w-[18px]" />
            </button>
          ) : null}
          <Link
            href="/app/sources"
            aria-label={t("nav.sources")}
            title={t("nav.sources")}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-moss transition-colors hover:bg-paper-raised hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          >
            <BridgeIcon className="h-[18px] w-[18px]" />
          </Link>
        </div>

        <div className="mt-1.5 flex items-center gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div
            role="group"
            aria-label={t("nav.conversations")}
            className="flex shrink-0 items-center gap-2"
          >
            {(["all", "unread", "snoozed", "archived"] as const).map((value) => {
              const active = filter === value;
              const count =
                value === "unread"
                  ? unreadTotal
                  : value === "snoozed"
                    ? snoozedTotal
                    : value === "archived"
                      ? archivedTotal
                      : 0;
              return (
                <button
                  key={value}
                  type="button"
                  onClick={() => setFilter(value)}
                  aria-pressed={active}
                  className={`yord-chip relative min-h-9 shrink-0 gap-1.5 px-3.5 text-[14px] leading-[18px] after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] ${
                    active ? "yord-chip-active" : ""
                  }`}
                >
                  {t(FILTER_LABELS[value])}
                  {count > 0 ? (
                    <span
                      className={`text-[11px] leading-[15.4px] ${
                        active ? "text-accent-ink" : "text-signal"
                      }`}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          {sourceOptions.length > 0 ? (
            <>
              <span
                aria-hidden="true"
                className="h-5 w-px shrink-0 bg-rule"
              />
              <div
                role="group"
                aria-label={t("chat.filterBySource")}
                className="flex shrink-0 items-center gap-2"
              >
                <button
                  type="button"
                  onClick={() => setSourceFilter("all")}
                  aria-pressed={sourceFilter === "all"}
                  className={`yord-chip relative min-h-9 shrink-0 px-3.5 text-[14px] leading-[18px] after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] ${
                    sourceFilter === "all" ? "yord-chip-active" : ""
                  }`}
                >
                  {t("chat.filterAll")}
                </button>
                {sourceOptions.map((source) => {
                  const count = chats.filter(
                    (chat) => chatSourceId(chat) === source,
                  ).length;
                  return (
                    <button
                      key={source}
                      type="button"
                      onClick={() => setSourceFilter(source)}
                      aria-pressed={sourceFilter === source}
                      className={`yord-chip relative min-h-9 shrink-0 gap-1.5 px-3.5 text-[14px] leading-[18px] after:absolute after:inset-x-0 after:-inset-y-1 after:content-[''] ${
                        sourceFilter === source ? "yord-chip-active" : ""
                      }`}
                    >
                      {SOURCE_LABELS[source]}
                      <span
                        className={`text-[11px] leading-[15.4px] ${
                          sourceFilter === source
                            ? "text-accent-ink"
                            : "text-signal"
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          ) : null}
        </div>

        {accountOptions.length > 1 ? (
          <div className="mt-1.5 px-4">
            <label className="flex min-w-0 items-center gap-2 text-meta text-moss">
              <span className="sr-only">{t("chat.filterByAccount")}</span>
              <select
                value={accountFilter}
                onChange={(event) => setAccountFilter(event.target.value)}
                className="h-11 w-full min-w-0 rounded-full border border-rule bg-paper-sunk px-3.5 text-ui text-ink focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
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
          </div>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <ul aria-label={t("chat.loading")} aria-busy="true">
            {[0, 1, 2, 3, 4, 5].map((row) => (
              <li
                key={row}
                className="flex min-h-[76px] items-center gap-[13px] border-b border-rule px-5 py-[13px] last:border-b-0"
              >
                <span className="skeleton h-[38px] w-[38px] shrink-0 rounded-full" />
                <span className="min-w-0 flex-1 space-y-2.5">
                  <span className="skeleton block h-2.5 w-[38%] rounded-[4px]" />
                  <span className="skeleton block h-2.5 w-[76%] rounded-[4px]" />
                </span>
              </li>
            ))}
          </ul>
        ) : error ? (
          <div role="alert">
            <ListEmptyState
              title={
                serverUnreachable
                  ? t("chat.serverUnreachableTitle")
                  : t("chat.loadFailedTitle")
              }
              body={
                serverUnreachable
                  ? t("chat.serverUnreachableBody")
                  : error.message
              }
              action={
                <Button variant="secondary" size="sm" onClick={onRetry}>
                  {t("common.tryAgain")}
                </Button>
              }
            />
          </div>
        ) : chats.length === 0 ? (
          <ListEmptyState
            title={t("chat.noChatsTitle")}
            body={t("chat.noChatsBody")}
            action={
              <Link
                href="/app/sources"
                className={buttonClass("secondary", "sm")}
              >
                {t("chat.connectSource")}
              </Link>
            }
          />
        ) : visible.length === 0 ? (
          <ListEmptyState
            title={
              filter === "unread"
                ? t("chat.nothingUnread")
                : filter === "archived"
                  ? t("chat.nothingArchived")
                  : filter === "snoozed"
                    ? t("chat.nothingSnoozed")
                    : t("chat.noMatches")
            }
            body={
              filter === "unread"
                ? t("chat.nothingUnreadBody")
                : filter === "archived"
                  ? t("chat.nothingArchivedBody")
                  : filter === "snoozed"
                    ? t("chat.nothingSnoozedBody")
                    : t("chat.noMatchesBody", { query: query.trim() })
            }
            action={
              <Button
                variant="quiet"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setFilter("all");
                  setSourceFilter("all");
                  setAccountFilter("all");
                }}
              >
                {t("chat.clearFilters")}
              </Button>
            }
          />
        ) : (
          <ul>
            {visible.map((chat) => {
              const source = chatSourceId(chat);
              const level = effectiveNotificationLevel(chat, nowMs);
              const muted = level === "none";
              const mentionsOnly = level === "mentions";
              const unread = !muted && chat.unread_count > 0;
              const snoozed = isSnoozed(chat, nowMs);
              const draft = chat.draft?.trim() ?? "";
              const labels = chat.labels ?? [];
              const menuOpen = menuChatId === chat.id;
              const active = activeId === chat.id;
              const title = chat.title.trim() || t("chat.conversationFallback");
              const time = chat.last_message_at
                ? formatRelativeTime(chat.last_message_at)
                : "";
              const snoozeLabel =
                snoozed && chat.snoozed_until
                  ? t("chat.snoozedUntil", {
                      time: formatDueTime(chat.snoozed_until),
                    })
                  : "";
              const previewText = draft
                ? t("chat.draftPrefix", { draft })
                : muted
                  ? t("chat.muted")
                  : chatPreview(chat, previews[chat.id]);
              const outbox = outboxByChat[chat.id];
              const outboxFailed = (outbox?.failed ?? 0) > 0;
              const outboxPending = outbox
                ? outbox.queued + outbox.sending + outbox.failed + outbox.paused
                : 0;
              const outboxLabel = outboxFailed
                ? t("outbox.willRetry")
                : outbox && outbox.paused > 0 && outbox.queued === 0
                  ? t("offline.outboxLockedOther", { count: outboxPending })
                  : t("offline.outboxQueuedOther", { count: outboxPending });

              return (
                <li
                  key={chat.id}
                  className="relative after:pointer-events-none after:absolute after:left-[71px] after:right-0 after:bottom-0 after:h-px after:bg-rule after:content-[''] last:after:hidden"
                >
                  <Link
                    href={`/app/chat/${chat.id}`}
                    aria-current={active ? "page" : undefined}
                    className={`chat-row group relative flex min-h-[72px] min-w-0 flex-1 items-center gap-3 px-4 pr-12 transition-colors duration-[120ms] ease-[var(--ease-out)] focus-visible:z-10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-inset active:scale-[0.995] ${
                      active ? "bg-paper-raised" : "bg-paper hover:bg-paper-raised"
                    }`}
                  >
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-3 bottom-3 left-0 w-0.5 rounded-full bg-signal"
                      />
                    ) : null}
                    <span className="relative shrink-0">
                      <Avatar
                        name={title}
                        src={chat.avatar_url}
                        chatId={chat.id}
                        enabled={sourceHasProfilePhotos(source)}
                        size={48}
                      />
                      <SourceTag source={source} />
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span
                          className={`min-w-0 flex-1 truncate font-sans text-[16px] leading-[21px] text-ink ${
                            unread ? "font-semibold" : "font-normal"
                          }`}
                        >
                          {title}
                        </span>
                        {chat.pinned ? (
                          <PinIcon className="h-3 w-3 shrink-0 text-moss" />
                        ) : null}
                        {mentionsOnly ? (
                          <span className="shrink-0 rounded-full border border-rule bg-paper-raised px-1.5 py-px text-[11px] leading-[15.4px] font-medium text-moss">
                            {t("chat.mentions")}
                          </span>
                        ) : null}
                        {snoozed ? (
                          <span
                            className="inline-flex shrink-0 items-center text-signal"
                            title={snoozeLabel}
                          >
                            <ClockIcon className="h-3 w-3" />
                            <span className="sr-only">{snoozeLabel}</span>
                          </span>
                        ) : null}
                        {chat.archived ? (
                          <span className="inline-flex shrink-0 items-center text-moss">
                            <ArchiveIcon className="h-3 w-3" />
                            <span className="sr-only">{t("chat.archived")}</span>
                          </span>
                        ) : null}
                        {time ? (
                          <span className="shrink-0 text-[11px] leading-[15.4px] tabular-nums text-moss">
                            {time}
                          </span>
                        ) : null}
                      </span>

                      <span className="mt-1 flex min-w-0 items-center gap-1.5">
                        {outboxPending > 0 ? (
                          <span
                            className={`inline-flex shrink-0 items-center gap-0.5 text-[11px] leading-[15.4px] tabular-nums ${
                              outboxFailed ? "text-danger" : "text-signal"
                            }`}
                            title={outboxLabel}
                            aria-label={outboxLabel}
                          >
                            {outboxFailed ? (
                              <AlertIcon className="h-3 w-3 shrink-0" />
                            ) : (
                              <ClockIcon className="h-3 w-3 shrink-0" />
                            )}
                            <span aria-hidden="true">{outboxPending}</span>
                          </span>
                        ) : null}
                        {draft ? (
                          <PencilIcon className="h-3 w-3 shrink-0 text-signal" />
                        ) : muted ? (
                          <BellOffIcon className="h-3 w-3 shrink-0 text-moss" />
                        ) : null}
                        <span
                          className={`min-w-0 flex-1 truncate font-sans text-[13.5px] leading-[18px] ${
                            draft ? "text-signal" : "text-moss"
                          }`}
                        >
                          {previewText}
                        </span>
                        {labels.slice(0, 2).map((label) => (
                          <span
                            key={label}
                            className="max-w-20 shrink-0 truncate text-[11px] leading-[15.4px] text-signal"
                            title={label}
                          >
                            {label}
                          </span>
                        ))}
                        {unread ? (
                          <span className="ml-auto inline-flex shrink-0 items-center">
                            <span
                              aria-hidden="true"
                              className="h-2.5 w-2.5 rounded-full bg-signal"
                            />
                            <span className="sr-only">
                              {t("chat.unread", {
                                count: chat.unread_count,
                              })}
                            </span>
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </Link>

                  {onSetNotificationLevel ? (
                    <div
                      ref={menuOpen ? menuRef : undefined}
                      className="absolute top-1/2 right-1 z-10 -translate-y-1/2"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setMenuChatId((current) =>
                            current === chat.id ? null : chat.id,
                          )
                        }
                        aria-label={t("chat.action.more")}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className="grid h-11 w-11 place-items-center rounded-full text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                      >
                        <MoreIcon className="h-[18px] w-[18px]" />
                      </button>
                      {menuOpen ? (
                        <div
                          role="menu"
                          aria-label={t("chat.action.more")}
                          className="absolute top-full right-0 z-30 mt-1 w-56 rounded-xl border border-rule bg-paper-raised p-1 shadow-[var(--shadow-card)] [&_button]:min-h-11"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuChatId(null);
                              void shareChat(chat, title);
                            }}
                            aria-label={t("share.chat")}
                            title={t("share.chat")}
                            className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-meta text-ink transition-colors hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
                          >
                            <ShareIcon className="h-4 w-4 shrink-0" />
                            {t("share.chat")}
                          </button>
                          <p className="px-2.5 py-1 text-[11px] leading-[15.4px] font-semibold text-ink">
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
                  ) : (
                    <div
                      ref={menuOpen ? menuRef : undefined}
                      className="absolute top-1/2 right-1 z-10 -translate-y-1/2"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setMenuChatId((current) =>
                            current === chat.id ? null : chat.id,
                          )
                        }
                        aria-label={t("chat.action.more")}
                        aria-haspopup="menu"
                        aria-expanded={menuOpen}
                        className="grid h-11 w-11 place-items-center rounded-full text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                      >
                        <MoreIcon className="h-[18px] w-[18px]" />
                      </button>
                      {menuOpen ? (
                        <div
                          role="menu"
                          aria-label={t("chat.action.more")}
                          className="absolute top-full right-0 z-30 mt-1 w-56 rounded-xl border border-rule bg-paper-raised p-1 shadow-[var(--shadow-card)] [&_button]:min-h-11"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMenuChatId(null);
                              void shareChat(chat, title);
                            }}
                            aria-label={t("share.chat")}
                            title={t("share.chat")}
                            className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-meta text-ink transition-colors hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none"
                          >
                            <ShareIcon className="h-4 w-4 shrink-0" />
                            {t("share.chat")}
                          </button>
                        </div>
                      ) : null}
                    </div>
                  )}

                  {snoozed && onUnsnooze ? (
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

      <DriveBackupCard empty={!loading && !error && chats.length === 0} />

      <NewChatDialog
        open={newChatOpen}
        onClose={() => setNewChatOpen(false)}
        onOpenChat={(id) => onOpenChat?.(id)}
        onChatStarted={(chat) => onChatStarted?.(chat)}
      />
    </section>
  );
}
