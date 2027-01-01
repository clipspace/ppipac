"use client";

import Link from "next/link";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import type { Chat, ChatParticipant, Message } from "@ppipac/contracts";

import { Avatar } from "@/components/avatar";
import { Composer, type ComposerSendInput } from "@/components/composer";
import { MessageItem } from "@/components/message-item";
import { SourceBadge } from "@/components/source-badge";
import { ConnectionState } from "@/components/connection-state";
import { Button } from "@/components/ui/button";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CloseIcon,
  PinIcon,
  RetryIcon,
  SearchIcon,
} from "@/components/ui/icons";
import { latestSeenByMessageId } from "@/components/message-readers-sheet";
import type { PollNameLookup } from "@/components/poll-voters";
import { groupMessages } from "@/lib/format";
import { messageSenderName } from "@/lib/display-name";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { isApiError, api } from "@/lib/api";
import {
  filterSearchMessages,
  mergeSearchMessages,
  searchTimestamp,
} from "@/lib/chat-search";
import { chatAllowsLinkPreviews } from "@/lib/link-preview";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import {
  groupedMediaForDisplay,
  pairMediaCaptions,
} from "@/lib/media-group";
import type {
  BridgeAccount,
  Capabilities,
  ChatSource,
  PollCreateRequest,
} from "@/lib/beta";
import { messageThreadId } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { activePinnedMessages, cyclePinIndex } from "@/lib/pinned";
import {
  collectMissingReplyTargets,
} from "@/lib/reply-quote";
import type { PrivateReplyDraft } from "@/lib/private-reply";
import { typingLabel, type TypingUser } from "@/lib/typing";

function conversationErrorKey(
  cause: unknown,
  fallback: TranslationKey,
): TranslationKey {
  if (isApiError(cause)) {
    if (cause.kind === "locked") return "err.vaultLocked";
    if (cause.status === 401) return "err.sessionEnded";
    if (cause.kind === "server_unreachable") return "err.unreachable";
    if (cause.kind === "unsupported") return "err.unsupportedCapability";
  }
  return fallback;
}

interface ConversationProps {
  chat: Chat | null;
  chatId: string | null;
  chatsLoading: boolean;
  messages: Message[];
  loading: boolean;
  loadingOlder: boolean;
  hasMore: boolean;
  error: Error | null;
  catalogError?: Error | null;
  /** Legacy boolean indicator; prefer `typingUsers` when available. */
  typing?: boolean;
  typingUsers?: TypingUser[];
  online: boolean;
  source: ChatSource;
  account: BridgeAccount | null;
  capabilities: Capabilities;
  currentUserId: string;
  threadCounts: Record<string, number>;
  /** Message to scroll to after a search jump. */
  highlightMessageId?: string | null;
  onBack: () => void;
  onLoadOlder: () => Promise<void>;
  onRetry: () => void;
  /** Percent of the running attachment upload in this chat. */
  uploadProgress?: number | null;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  onSchedule?: (input: ComposerSendInput, at: Date) => Promise<boolean>;
  onSaveEdit: (text: string, message: Message) => Promise<boolean>;
  onRemind?: (message: Message, at: Date) => Promise<void>;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
  onRetryMessage: (message: Message) => void;
  onUpdated: (message: Message) => void;
  onTyping: () => void;
  onToggleDetails: () => void;
  detailsOpen: boolean;
  onOpenSources: () => void;
  onReact: (message: Message, emoji: string) => Promise<void>;
  onStar: (message: Message, starred: boolean) => Promise<void>;
  onPinMessage?: (message: Message, durationSeconds: number) => Promise<void>;
  onUnpinMessage?: (messageId: string) => Promise<void>;
  onJumpToMessage?: (messageId: string) => void;
  onOpenQuotedMessage?: (
    chatId: string | null,
    messageId: string | null,
  ) => void;
  /** Seed from Reply privately: real composer quote instead of > text. */
  privateReplyDraft?: PrivateReplyDraft | null;
  onCancelPrivateReply?: () => void;
  onVotePoll: (message: Message, optionIds: string[]) => Promise<void>;
  onClosePoll: (message: Message) => Promise<void>;
  onOpenThread: (message: Message) => void;
  onCreatePoll: (request: PollCreateRequest) => Promise<void>;
  onReplyPrivately?: (message: Message, sender: string) => Promise<void> | void;
}

export function Conversation({
  chat,
  chatId,
  chatsLoading,
  messages,
  loading,
  loadingOlder,
  hasMore,
  error,
  catalogError,
  typing = false,
  typingUsers,
  online,
  source,
  account,
  capabilities,
  uploadProgress = null,
  currentUserId,
  threadCounts,
  highlightMessageId = null,
  onBack,
  onLoadOlder,
  onRetry,
  onSend,
  onSchedule,
  onSaveEdit,
  onRemind,
  onDelete,
  onReveal,
  onRetryMessage,
  onUpdated,
  onTyping,
  onToggleDetails,
  detailsOpen,
  onOpenSources,
  onReact,
  onStar,
  onPinMessage,
  onUnpinMessage,
  onJumpToMessage,
  onOpenQuotedMessage,
  privateReplyDraft = null,
  onCancelPrivateReply,
  onVotePoll,
  onClosePoll,
  onOpenThread,
  onCreatePoll,
  onReplyPrivately,
}: ConversationProps) {
  const { t } = useI18n();
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousChatRef = useRef<string | null>(null);
  const previousCountRef = useRef(0);
  const unreadSnapshotRef = useRef<{ chatId: string | null; count: number }>({
    chatId: null,
    count: 0,
  });
  if (unreadSnapshotRef.current.chatId !== chatId) {
    unreadSnapshotRef.current = {
      chatId,
      count: chat?.unread_count ?? 0,
    };
  }
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [serverSearch, setServerSearch] = useState<{
    query: string;
    messages: Message[];
  } | null>(null);
  const [searchPending, setSearchPending] = useState(false);
  const searchRequestRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const [participants, setParticipants] = useState<ChatParticipant[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pinIndex, setPinIndex] = useState(0);
  const [pinError, setPinError] = useState<string | null>(null);
  const [replyContextById, setReplyContextById] = useState<
    Record<string, Message>
  >({});
  const replyRequestedRef = useRef<Set<string>>(new Set());
  const replyChatRef = useRef<string | null>(null);
  const replyGenerationRef = useRef(0);

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
    setSearchOpen(false);
    setQuery("");
    setServerSearch(null);
    setSearchPending(false);
    setPinIndex(0);
    setPinError(null);
  }, [chatId]);

  useEffect(
    () => () => {
      searchRequestRef.current += 1;
      searchAbortRef.current?.abort();
    },
    [],
  );

  useEffect(() => {
    const needle = query.trim();
    const generation = ++searchRequestRef.current;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    if (!needle || !chatId) {
      setServerSearch(null);
      setSearchPending(false);
      return;
    }
    setSearchPending(true);
    const handle = window.setTimeout(() => {
      if (generation !== searchRequestRef.current) return;
      const controller = new AbortController();
      searchAbortRef.current = controller;
      void api
        .search(
          { q: needle, chat_id: chatId, limit: 30 },
          controller.signal,
        )
        .then((result) => {
          if (
            generation !== searchRequestRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          setServerSearch({ query: needle, messages: result.messages });
          setSearchPending(false);
        })
        .catch(() => {
          if (
            generation !== searchRequestRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          // Local loaded matches stay searchable when server search fails.
          setSearchPending(false);
        });
    }, 250);
    return () => window.clearTimeout(handle);
  }, [chatId, query]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const pinnedMessages = useMemo(
    () => activePinnedMessages(chat?.pinned_messages, nowMs),
    [chat?.pinned_messages, nowMs],
  );
  useEffect(() => {
    setPinIndex((current) => {
      if (pinnedMessages.length === 0) return 0;
      return Math.min(current, pinnedMessages.length - 1);
    });
  }, [pinnedMessages.length]);

  useEffect(() => {
    let active = true;
    setParticipants([]);
    if (
      !chatId ||
      !capabilities.mentions ||
      !chat ||
      !(
        chat.kind === "group" ||
        chat.kind === "channel" ||
        (chat.kind === "direct" && source === "local")
      )
    ) {
      return;
    }
    api
      .listChatParticipants(chatId)
      .then((list) => {
        if (active) setParticipants(list);
      })
      .catch(() => {
        // Mentions still work by typing @name; suggestions are optional.
      });
    return () => {
      active = false;
    };
  }, [chatId, capabilities.mentions, chat, source]);

  const mediaPairs = useMemo(() => pairMediaCaptions(messages), [messages]);

  const directChat = chat?.kind === "direct";
  const isGroupChat = chat?.kind === "group" || chat?.kind === "channel";
  const directory = useMemo<PollNameLookup>(() => {
    const names = new Map<string, string>();
    if (chat?.remote_id && chat.title.trim()) {
      names.set(chat.remote_id, chat.title.trim());
    }
    for (const participant of participants) {
      const name =
        participant.name?.trim() || participant.phone_number?.trim() || "";
      if (participant.id && name) names.set(participant.id, name);
    }
    for (const message of messages) {
      const name = message.sender_name?.trim() ?? "";
      if (message.sender_id && name) names.set(message.sender_id, name);
    }
    return { nameFor: (id: string) => names.get(id) ?? null };
  }, [chat, participants, messages]);

  const activeTypingUsers = useMemo<TypingUser[]>(() => {
    if (typingUsers && typingUsers.length > 0) return typingUsers;
    return typing ? [{ id: "typing", name: null }] : [];
  }, [typing, typingUsers]);
  const typingDisplayUsers = useMemo(
    () =>
      activeTypingUsers.map((user) => {
        const provided = user.name?.trim() ?? "";
        const fromDirectory = directory.nameFor(user.id)?.trim() ?? "";
        const directFallback =
          directChat && chat ? chat.title.trim() : "";
        return {
          id: user.id,
          name: provided || fromDirectory || directFallback || null,
        };
      }),
    [activeTypingUsers, directory, directChat, chat],
  );
  const typingCopy = useMemo(() => {
    const label = typingLabel(typingDisplayUsers);
    return label ? t(label.key, label.params) : "";
  }, [typingDisplayUsers, t]);
  const typingSignature = typingDisplayUsers
    .map((user) => user.id)
    .join("|");
  const previousTypingCountRef = useRef(0);

  const latestSeenById = useMemo(
    () =>
      latestSeenByMessageId(messages, {
        direct: directChat,
        leaveIds: [currentUserId],
      }),
    [messages, directChat, currentUserId],
  );

  const newDividerBeforeId = useMemo(() => {
    const snapshot = unreadSnapshotRef.current;
    if (snapshot.chatId !== chatId || snapshot.count <= 0 || loading) {
      return null;
    }
    const index = Math.max(0, messages.length - snapshot.count);
    for (let cursor = index; cursor < messages.length; cursor += 1) {
      const candidate = messages[cursor];
      if (candidate?.direction === "incoming") return candidate.id;
    }
    return messages[index]?.id ?? null;
  }, [chatId, loading, messages]);

  const days = useMemo(() => groupMessages(messages), [messages]);
  const messageById = useMemo(() => {
    const map = new Map<string, Message>();
    for (const message of messages) map.set(message.id, message);
    return map;
  }, [messages]);

  // Reset the separate reply-target lookup whenever the conversation changes.
  useEffect(() => {
    if (replyChatRef.current === chatId) return;
    replyChatRef.current = chatId;
    replyGenerationRef.current += 1;
    replyRequestedRef.current = new Set();
    setReplyContextById({});
  }, [chatId]);

  // Older servers (or messages hydrated before previews landed) may omit
  // `message.reply`. Fetch at most a few missing targets at a time through the
  // context endpoint, deduped per conversation, without touching list order.
  useEffect(() => {
    if (!chatId) return;
    const loadedIds = new Set(messageById.keys());
    for (const id of Object.keys(replyContextById)) loadedIds.add(id);
    const missing = collectMissingReplyTargets(
      messages,
      loadedIds,
      replyRequestedRef.current,
      8,
    );
    if (missing.length === 0) return;
    const requestedChat = chatId;
    const generation = replyGenerationRef.current;
    for (const targetId of missing) {
      replyRequestedRef.current.add(targetId);
      api
        .messageContext(targetId, 0, 0)
        .then((context) => {
          if (
            replyGenerationRef.current !== generation ||
            replyChatRef.current !== requestedChat
          ) {
            return;
          }
          setReplyContextById((current) => ({
            ...current,
            [targetId]: context.message,
          }));
        })
        .catch(() => {
          // The honest "Earlier message" placeholder stays when the target is
          // unavailable; a failed lookup is not retried for every render.
        });
    }
  }, [chatId, messages, messageById, replyContextById]);
  const searchNeedle = query.trim();
  const linkPreviewsDisabled = !chatAllowsLinkPreviews(chat, nowMs);
  const visibleMessages = useMemo(() => {
    if (!searchNeedle) return messages;
    const local = filterSearchMessages(messages, searchNeedle, {
      order: "newest",
    });
    const remote =
      serverSearch && serverSearch.query === searchNeedle
        ? serverSearch.messages
        : [];
    const merged = mergeSearchMessages(local, remote, { query: searchNeedle });
    return [...merged].sort(
      (left, right) =>
        (searchTimestamp(left.timestamp) ?? 0) -
          (searchTimestamp(right.timestamp) ?? 0) ||
        left.id.localeCompare(right.id),
    );
  }, [messages, searchNeedle, serverSearch]);
  const visibleDays = useMemo(
    () => (searchNeedle ? groupMessages(visibleMessages) : days),
    [days, searchNeedle, visibleMessages],
  );

  // Reset to the newest message when the conversation changes.
  useEffect(() => {
    if (!chatId) return;
    if (previousChatRef.current === chatId) return;
    previousChatRef.current = chatId;
    previousCountRef.current = 0;
  }, [chatId]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (loading) return;
    if (highlightMessageId) {
      const target = document.getElementById(`message-${highlightMessageId}`);
      if (target) {
        requestAnimationFrame(() => {
          target.scrollIntoView({ block: "center" });
        });
      }
      previousCountRef.current = messages.length;
      return;
    }
    const chatChanged = previousChatRef.current === chatId;
    const grew = messages.length > previousCountRef.current;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 220;
    if ((chatChanged && previousCountRef.current === 0) || (grew && nearBottom)) {
      requestAnimationFrame(() => {
        element.scrollTop = element.scrollHeight;
      });
    }
    previousCountRef.current = messages.length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages.length, loading, chatId, highlightMessageId]);

  // Show the typing bubble only when the reader is already at the live edge.
  useEffect(() => {
    const previousCount = previousTypingCountRef.current;
    previousTypingCountRef.current = typingDisplayUsers.length;
    if (typingDisplayUsers.length === 0 || previousCount > 0) return;
    const element = scrollRef.current;
    if (!element || loading || highlightMessageId) return;
    const nearBottom =
      element.scrollHeight - element.scrollTop - element.clientHeight < 220;
    if (!nearBottom) return;
    requestAnimationFrame(() => {
      element.scrollTop = element.scrollHeight;
    });
  }, [
    typingSignature,
    typingDisplayUsers.length,
    loading,
    highlightMessageId,
  ]);

  async function loadOlder() {
    const element = scrollRef.current;
    if (!element || loadingOlder) return;
    const before = element.scrollHeight;
    await onLoadOlder();
    requestAnimationFrame(() => {
      const after = element.scrollHeight;
      element.scrollTop += after - before;
    });
  }

  if (!chatId) {
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center border-rule bg-paper px-7 py-12 md:border-r xl:border-r-0">
        <div className="w-full max-w-[330px] text-left">
          <span
            aria-hidden="true"
            className="mb-2.5 block h-[2px] w-[26px] rounded-[1px] bg-signal"
          />
          <p className="font-display text-[23px] font-bold leading-8 tracking-title text-ink">
            Choose a conversation to read and reply.
          </p>
          <p className="mt-2 text-message leading-[21.75px] text-moss">
            Unread counts and source labels stay in the list. The reading column
            opens here.
          </p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-4"
            onClick={onOpenSources}
          >
            Connect a source
          </Button>
        </div>
      </section>
    );
  }

  if (chatsLoading && !chat) {
    return (
      <section
        className="flex h-full min-h-0 flex-1 flex-col bg-paper"
        aria-busy="true"
      >
        <div className="min-h-[var(--header-height)] max-md:min-h-[calc(52px_+_var(--safe-top))] shrink-0 border-b border-rule bg-paper-raised pt-safe" />
        <div className="flex-1 space-y-3 px-3 py-4">
          <div className="flex items-start gap-2">
            <div className="skeleton h-7 w-7 shrink-0 rounded-full" />
            <div className="skeleton h-16 w-[62%] rounded-[16px]" />
          </div>
          <div className="flex justify-end">
            <div className="skeleton h-11 w-[48%] rounded-[16px]" />
          </div>
          <div className="flex items-start gap-2">
            <div className="skeleton h-7 w-7 shrink-0 rounded-full" />
            <div className="skeleton h-24 w-[70%] rounded-[16px]" />
          </div>
        </div>
      </section>
    );
  }

  if (!chat) {
    if (catalogError) {
      const unreachable =
        isApiError(catalogError) && catalogError.kind === "server_unreachable";
      return (
        <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-paper px-7 py-12">
          <div className="w-full max-w-[330px] text-left">
            <span
              aria-hidden="true"
              className="mb-2.5 block h-[2px] w-[26px] rounded-[1px] bg-signal"
            />
            <p className="font-display text-[23px] font-bold leading-8 tracking-title text-ink">
              {unreachable
                ? "The server cannot be reached"
                : "This conversation could not load"}
            </p>
            <p className="mt-2 text-message leading-[21.75px] text-moss">
              {unreachable
                ? "This conversation needs the chat list and its messages from the server. Check that ppipac is running, then try again."
                : t("chat.messagesLoadFailed")}
            </p>
            <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
              <RetryIcon className="h-4 w-4" />
              Try again
            </Button>
          </div>
        </section>
      );
    }
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-paper px-7 py-12">
        <div className="w-full max-w-[330px] text-left">
          <span
            aria-hidden="true"
            className="mb-2.5 block h-[2px] w-[26px] rounded-[1px] bg-signal"
          />
          <p className="font-display text-[23px] font-bold leading-8 tracking-title text-ink">
            Conversation not found
          </p>
          <p className="mt-2 text-message leading-[21.75px] text-moss">
            It may have been removed, or it belongs to a different account. Go
            back to the list and choose another conversation.
          </p>
          <Link
            href="/app"
            className="mt-4 inline-flex min-h-11 items-center rounded-[12px] border border-edge px-3.5 text-meta font-medium text-ink transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          >
            Back to conversations
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section
      className="relative flex h-full min-h-0 flex-1 flex-col bg-paper"
      aria-label="Conversation"
    >
      <header className="msg-header flex min-h-[var(--header-height)] max-md:min-h-[calc(52px_+_var(--safe-top))] shrink-0 items-center gap-2 border-b border-rule bg-paper-raised pl-1 pr-1.5 pt-safe max-md:gap-0.5 sm:pl-2 sm:pr-2">
        <button
          type="button"
          onClick={onBack}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal md:hidden"
          aria-label="Back to conversations"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </button>

        {/* Mobile title/avatar opens details, matching the native header. */}
        <button
          type="button"
          onClick={onToggleDetails}
          aria-label={t("chat.openDetails", { title: chat.title })}
          aria-expanded={detailsOpen}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-[9px] rounded-[12px] py-1.5 pr-1 text-left transition-colors hover:bg-paper-sunk focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal md:hidden"
        >
          <Avatar
            name={chat.title}
            chatId={chat.id}
            enabled={sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)}
            size={32}
            eager
          />
          <span className="min-w-0 flex-1">
            <span
              className="block truncate text-[16px] font-semibold leading-[21px] text-ink"
              title={chat.title}
            >
              {chat.title}
            </span>
            <span
              className="flex min-w-0 items-center truncate text-micro leading-[15.4px] text-moss"
              aria-live="polite"
            >
              <SourceBadge source={source} className="mr-1.5 shrink-0" />
              <span className="truncate">
                {account ? account.display_name : SOURCE_LABELS[source]}
                {online ? " · online" : ""}
              </span>
            </span>
          </span>
        </button>

        <div className="hidden min-w-0 flex-1 items-center gap-2 md:flex">
          <Avatar
            name={chat.title}
            chatId={chat.id}
            enabled={sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)}
            size={32}
            eager
            viewable
          />

          <div className="min-w-0 flex-1">
            <h2
              className="truncate text-message font-semibold leading-[21px] text-ink"
              title={chat.title}
            >
              {chat.title}
            </h2>
            <p
              className="truncate text-micro leading-[15.4px] text-moss"
              aria-live="polite"
            >
              <SourceBadge source={source} className="mr-1.5 align-middle" />
              {account ? account.display_name : SOURCE_LABELS[source]}
              {online ? " · online" : ""}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen((value) => !value)}
          aria-expanded={searchOpen}
          aria-label="Search this conversation"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
        >
          <SearchIcon className="h-[18px] w-[18px]" />
        </button>

        <button
          type="button"
          onClick={onToggleDetails}
          aria-expanded={detailsOpen}
          aria-controls={detailsOpen ? "conversation-details" : undefined}
          aria-label="Details"
          className="hidden min-h-11 shrink-0 items-center gap-1 rounded-[12px] px-2.5 text-meta font-medium text-moss transition-colors hover:bg-paper-sunk hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal md:inline-flex"
        >
          <span className="hidden sm:inline">Details</span>
          <ChevronRightIcon className="h-[18px] w-[18px]" />
        </button>
      </header>

      {pinnedMessages.length > 0 && chat ? (
        (() => {
          const activePin =
            pinnedMessages[Math.min(pinIndex, pinnedMessages.length - 1)];
          if (!activePin) return null;
          const sender =
            activePin.sender_id && activePin.sender_id === currentUserId
              ? "You"
              : activePin.sender_name?.trim() ||
                (chat.kind === "group" || chat.kind === "channel"
                  ? "Someone"
                  : chat.title);
          const snippet = activePin.snippet?.trim() || activePin.kind;
          return (
            <div className="shrink-0 border-b border-rule bg-paper-sunk px-3 py-1 text-micro leading-[15.4px] sm:px-4">
              <div className="flex items-center gap-1">
                <PinIcon className="h-3.5 w-3.5 shrink-0 text-signal" />
                {pinnedMessages.length > 1 ? (
                  <>
                    <span className="shrink-0 tabular-nums text-moss">
                      {Math.min(pinIndex, pinnedMessages.length - 1) + 1}/
                      {pinnedMessages.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Previous pinned message"
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-moss transition-colors hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                      onClick={() =>
                        setPinIndex((current) =>
                          cyclePinIndex(current, pinnedMessages.length, -1),
                        )
                      }
                    >
                      <ChevronLeftIcon className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next pinned message"
                      className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-moss transition-colors hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                      onClick={() =>
                        setPinIndex((current) =>
                          cyclePinIndex(current, pinnedMessages.length, 1),
                        )
                      }
                    >
                      <ChevronRightIcon className="h-3.5 w-3.5" />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  onClick={() => onJumpToMessage?.(activePin.id)}
                  className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-[12px] px-1.5 text-left transition-colors hover:bg-paper focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                  title={`Jump to pinned message from ${sender}`}
                >
                  <span className="shrink-0 font-medium text-ink">{sender}</span>
                  <span className="truncate text-moss">{snippet}</span>
                </button>
                {onUnpinMessage ? (
                  <button
                    type="button"
                    aria-label="Unpin message"
                    title="Unpin message"
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] text-moss transition-colors hover:bg-paper hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
                    onClick={() => {
                      setPinError(null);
                      void onUnpinMessage(activePin.id).catch((cause: unknown) => {
                        setPinError(
                          t(conversationErrorKey(cause, "chat.pinUnpinFailed")),
                        );
                      });
                    }}
                  >
                    <CloseIcon className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              {pinError ? (
                <p role="alert" className="mt-1 pl-5 text-micro text-danger">
                  {pinError}
                </p>
              ) : null}
            </div>
          );
        })()
      ) : null}

      {source === "local" ? (
        <div className="shrink-0 border-b border-rule bg-paper-sunk px-4 py-2 text-micro leading-[15.4px] text-moss">
          <p>
            <span className="font-semibold text-ink">Server-local room.</span>{" "}
            Messages here never leave this server. Every account on this
            instance can read them.
          </p>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="shrink-0 border-b border-rule bg-paper-sunk px-3 py-2 sm:px-4">
          <div className="mx-auto flex w-full max-w-[72ch] items-center gap-2 rounded-[22px] border border-rule bg-paper px-3 transition-colors focus-within:border-signal focus-within:ring-2 focus-within:ring-signal focus-within:ring-offset-2 focus-within:ring-offset-paper">
            <SearchIcon className="h-[18px] w-[18px] shrink-0 text-moss" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("chat.searchAllMessages")}
              aria-label={t("chat.searchAllMessages")}
              className="min-h-11 min-w-0 flex-1 border-0 bg-transparent text-message text-ink placeholder:text-moss focus-visible:outline-none"
            />
            <span
              className="hidden shrink-0 text-micro text-moss sm:inline"
              aria-live="polite"
            >
              {searchNeedle
                ? searchPending
                  ? t("search.searching")
                  : visibleMessages.length === 1
                    ? t("chat.matchOne")
                    : t("chat.matchOther", { count: visibleMessages.length })
                : t("chat.searchHint")}
            </span>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              className="min-h-11 shrink-0 rounded-[12px] px-2 text-meta font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              {t("chat.closeSearch")}
            </button>
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        role="log"
        aria-live={loading ? "off" : "polite"}
        aria-relevant="additions"
        aria-label={`Messages with ${chat.title}`}
        className="chat-wallpaper-surface min-h-0 flex-1 overflow-y-auto py-3"
      >
        <div className="mx-auto w-full max-w-[72ch]">
          {loading ? (
            <div className="space-y-3 px-3 py-3" aria-busy="true">
              <div className="skeleton mx-auto h-3 w-20" />
              <div className="flex items-start gap-2">
                <div className="skeleton h-7 w-7 shrink-0 rounded-full" />
                <div className="skeleton h-20 w-[62%] rounded-[16px]" />
              </div>
              <div className="flex justify-end">
                <div className="skeleton h-11 w-[46%] rounded-[16px]" />
              </div>
              <div className="flex items-start gap-2">
                <div className="skeleton h-7 w-7 shrink-0 rounded-full" />
                <div className="skeleton h-28 w-[70%] rounded-[16px]" />
              </div>
            </div>
          ) : error ? (
            <div className="px-7 py-12">
              <span
                aria-hidden="true"
                className="mb-2.5 block h-[2px] w-[26px] rounded-[1px] bg-signal"
              />
              <p className="font-display text-[23px] font-bold leading-8 tracking-title text-ink">
                This conversation could not load.
              </p>
              <p className="mt-2 text-message leading-[21.75px] text-moss">
                {t("chat.messagesLoadFailed")}
              </p>
              <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}>
                <RetryIcon className="h-4 w-4" />
                Try again
              </Button>
            </div>
          ) : (
            <>
              {hasMore ? (
                <div className="mb-3 flex justify-center px-3">
                  <Button
                    variant="quiet"
                    size="sm"
                    onClick={() => void loadOlder()}
                    disabled={loadingOlder}
                  >
                    {loadingOlder ? "Loading older messages…" : "Load older messages"}
                  </Button>
                </div>
              ) : messages.length > 0 ? (
                <p className="mb-2 text-center text-micro text-moss">
                  Beginning of the archived conversation
                </p>
              ) : null}

              {messages.length === 0 && !hasMore ? (
                <div className="px-7 py-12">
                  <span
                    aria-hidden="true"
                    className="mb-2.5 block h-[2px] w-[26px] rounded-[1px] bg-signal"
                  />
                  <p className="font-display text-[23px] font-bold leading-8 tracking-title text-ink">
                    {source === "local"
                      ? "The ppipac lobby is quiet."
                      : "No messages yet."}
                  </p>
                  <p className="mt-2 max-w-[330px] text-message leading-[21.75px] text-moss">
                    {source === "local"
                      ? "Write the first message below. Every account on this instance can read it, and it never leaves this server."
                      : `Write the first message below. Replies from ${SOURCE_LABELS[source]} appear here when the bridge is connected.`}
                  </p>
                </div>
              ) : null}

              {searchNeedle && visibleMessages.length === 0 ? (
                <div className="px-7 py-10">
                  <p className="text-message font-medium leading-[21px] text-ink">
                    {t("chat.searchNoMatches")}
                  </p>
                  <p className="mt-1 text-meta leading-[18px] text-moss">
                    {t("search.noMatchBody")}
                  </p>
                </div>
              ) : null}

              {visibleDays.map((day) => (
                <div key={day.key}>
                  <div className="day-separator my-1 flex items-center gap-3 px-6 py-2.5">
                    <span className="h-px flex-1 bg-rule" aria-hidden="true" />
                    <span className="day-separator-label text-micro leading-[15.4px] text-moss">
                      {day.label}
                    </span>
                    <span className="h-px flex-1 bg-rule" aria-hidden="true" />
                  </div>

                  {day.groups.map((group) => {
                    const groupMessages = group.messages.filter(
                      (message) => !mediaPairs.hiddenCaptionIds.has(message.id),
                    );
                    if (groupMessages.length === 0) return null;
                    const outgoing = group.direction === "outgoing";
                    const lastIndex = groupMessages.length - 1;
                    const firstMessage =
                      groupMessages[0] ?? groupMessages[lastIndex]!;
                    const sender = messageSenderName(firstMessage, chat);
                    const showSenderAvatar =
                      !outgoing &&
                      isGroupChat &&
                      Boolean(firstMessage.sender_id);
                    const showSenderName = !outgoing && isGroupChat;
                    return (
                      <div
                        key={group.key}
                        className={`msg-row-group mt-2.5 flex items-start gap-2 px-3 first:mt-1 ${
                          outgoing ? "justify-end" : "justify-start"
                        }`}
                      >
                        {!outgoing && isGroupChat ? (
                          <div className="msg-avatar-gutter mt-px w-7 shrink-0">
                            {showSenderAvatar ? (
                              <Avatar
                                name={sender}
                                chatId={chat.id}
                                senderId={firstMessage.sender_id}
                                enabled={sourceHasProfilePhotos(source)}
                                size={28}
                                viewable
                              />
                            ) : null}
                          </div>
                        ) : null}
                        <div
                          className={`min-w-0 flex-1 ${
                            outgoing
                              ? "flex flex-col items-end"
                              : "flex flex-col items-start"
                          }`}
                        >
                          {showSenderName ? (
                            <span className="msg-sender mb-0.5 px-[var(--bubble-pad-x,9px)] text-micro font-semibold leading-[15.4px] text-signal">
                              {sender}
                            </span>
                          ) : null}
                          <ul className="w-full">
                            {groupMessages.map((message, index) => {
                              const caption =
                                mediaPairs.pairs.get(message.id)?.caption ?? null;
                              const displayMessage = caption
                                ? groupedMediaForDisplay(message, caption)
                                : message;
                              const messageFailed =
                                displayMessage.status === "failed" ||
                                caption?.status === "failed";
                              return (
                                <Fragment key={message.id}>
                                  {newDividerBeforeId === message.id ? (
                                    <li
                                      role="separator"
                                      className="new-message-divider my-2 flex list-none items-center gap-2 px-1"
                                    >
                                      <span
                                        className="h-px flex-1 bg-rule"
                                        aria-hidden="true"
                                      />
                                      <span className="rounded-full border border-signal/40 bg-signal/10 px-2.5 py-0.5 text-micro font-medium leading-[15.4px] text-signal">
                                        {t("chat.newMessage")}
                                      </span>
                                      <span
                                        className="h-px flex-1 bg-rule"
                                        aria-hidden="true"
                                      />
                                    </li>
                                  ) : null}
                                  <MessageItem
                                    message={displayMessage}
                                    captionMessage={caption}
                                    chatTitle={chat.title}
                                    senderLabel={messageSenderName(message, chat)}
                                    replyMessage={
                                      message.reply_to
                                        ? messageById.get(message.reply_to) ?? null
                                        : null
                                    }
                                    replyContextMessage={
                                      message.reply_to
                                        ? replyContextById[message.reply_to] ?? null
                                        : null
                                    }
                                    onJumpToMessage={onJumpToMessage}
                                    onOpenQuotedMessage={onOpenQuotedMessage}
                                    showDelivery={
                                      outgoing &&
                                      (index === lastIndex || messageFailed)
                                    }
                                    showTimestamp={
                                      index === lastIndex || messageFailed
                                    }
                                    capabilities={capabilities}
                                    source={source}
                                    currentUserId={currentUserId}
                                    accountBacked={Boolean(account?.id)}
                                    chatId={chat.id}
                                    directory={directory}
                                    directChat={directChat}
                                    chatKind={chat.kind}
                                    linkPreviewsDisabled={linkPreviewsDisabled}
                                    showSeenBy={latestSeenById === message.id}
                                    threadReplies={
                                      threadCounts[messageThreadId(message) ?? ""] ?? 0
                                    }
                                    onReply={(message) => {
                                      setReplyTo(message);
                                      onCancelPrivateReply?.();
                                    }}
                                    onEdit={(target) => {
                                      setEditing(target);
                                      setReplyTo(null);
                                      onCancelPrivateReply?.();
                                    }}
                                    onDelete={onDelete}
                                    onReveal={onReveal}
                                    onRetry={onRetryMessage}
                                    onUpdated={onUpdated}
                                    onReact={onReact}
                                    onStar={onStar}
                                    onPin={onPinMessage}
                                    onUnpin={
                                      onUnpinMessage
                                        ? (target) => onUnpinMessage(target.id)
                                        : undefined
                                    }
                                    onRemind={onRemind}
                                    onVotePoll={onVotePoll}
                                    onClosePoll={onClosePoll}
                                    onOpenThread={onOpenThread}
                                    onReplyPrivately={onReplyPrivately}
                                    highlighted={highlightMessageId === message.id}
                                  />
                                </Fragment>
                              );
                            })}
                          </ul>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              {!loading && !error && typingDisplayUsers.length > 0 ? (
                <div
                  role="status"
                  aria-live="polite"
                  className="typing-row mt-2.5 flex items-start gap-2 px-3"
                >
                  {isGroupChat ? (
                    <div className="msg-avatar-gutter mt-px w-7 shrink-0">
                      {typingDisplayUsers.length === 1 &&
                      typingDisplayUsers[0]?.name ? (
                        <Avatar
                          name={typingDisplayUsers[0].name}
                          chatId={chat.id}
                          senderId={typingDisplayUsers[0].id}
                          enabled={sourceHasProfilePhotos(source)}
                          size={28}
                        />
                      ) : null}
                    </div>
                  ) : null}
                  <div className="flex min-w-0 flex-col items-start">
                    <span
                      className={
                        isGroupChat
                          ? "msg-sender mb-0.5 px-[var(--bubble-pad-x,9px)] text-micro font-semibold leading-[15.4px] text-signal"
                          : "sr-only"
                      }
                    >
                      {typingCopy}
                    </span>
                    <div className="typing-bubble inline-flex items-center gap-1 rounded-[16px] border border-rule bg-paper-raised px-3.5 py-2.5">
                      <span className="typing-dot" aria-hidden="true" />
                      <span className="typing-dot" aria-hidden="true" />
                      <span className="typing-dot" aria-hidden="true" />
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      <Composer
        key={`${chat.id}:${currentUserId}`}
        locked={false}
        chatTitle={chat.title}
        capabilities={capabilities}
        source={source}
        nativePolls={chat.native_polls ?? null}
        participants={participants}
        mentionAll={source === "whatsapp" && chat.kind === "group"}
        replyTo={replyTo}
        privateReplyDraft={privateReplyDraft}
        editing={editing}
        draftKey={chat.id}
        uploadProgress={uploadProgress}
        onCancelReply={() => {
          setReplyTo(null);
          onCancelPrivateReply?.();
        }}
        onCancelPrivateReply={onCancelPrivateReply}
        onCancelEdit={() => setEditing(null)}
        onSend={onSend}
        onSchedule={onSchedule}
        onSaveEdit={async (text) => {
          if (!editing) return false;
          const saved = await onSaveEdit(text, editing);
          if (saved) setEditing(null);
          return saved;
        }}
        onCreatePoll={onCreatePoll}
        onTyping={onTyping}
      />
    </section>
  );
}
