"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  formatTime,
  groupMessages,
} from "@/lib/format";
import { messageSenderName } from "@/lib/display-name";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { isPlainEmojiOnlyMessage } from "@/lib/appearance-choices";
import { isApiError, api } from "@/lib/api";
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
  typing: boolean;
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
  onVotePoll: (message: Message, optionIds: string[]) => Promise<void>;
  onClosePoll: (message: Message) => Promise<void>;
  onOpenThread: (message: Message) => void;
  onCreatePoll: (request: PollCreateRequest) => Promise<void>;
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
  typing,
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
  onVotePoll,
  onClosePoll,
  onOpenThread,
  onCreatePoll,
}: ConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousChatRef = useRef<string | null>(null);
  const previousCountRef = useRef(0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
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
    setPinIndex(0);
    setPinError(null);
  }, [chatId]);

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
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const visibleMessages = useMemo(
    () =>
      normalizedQuery
        ? messages.filter((message) => {
            const text = message.text?.toLocaleLowerCase() ?? "";
            return text.includes(normalizedQuery);
          })
        : messages,
    [messages, normalizedQuery],
  );
  const visibleDays = useMemo(
    () => (normalizedQuery ? groupMessages(visibleMessages) : days),
    [days, normalizedQuery, visibleMessages],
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
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center border-rule bg-paper px-6 py-12 text-center md:border-r xl:border-r-0">
        <p className="max-w-sm font-serif text-xl leading-relaxed text-ink">
          Choose a conversation to read and reply.
        </p>
        <p className="mt-3 max-w-sm text-sm leading-6 text-moss">
          Unread counts and source labels stay in the list. The reading column
          opens here.
        </p>
        <Button variant="secondary" size="sm" className="mt-5" onClick={onOpenSources}>
          Connect a source
        </Button>
      </section>
    );
  }

  if (chatsLoading && !chat) {
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col bg-paper" aria-busy="true">
        <div className="h-16 shrink-0 border-b border-rule" />
        <div className="flex-1 space-y-5 px-5 py-8">
          <div className="skeleton h-3 w-24" />
          <div className="skeleton h-5 w-3/5" />
          <div className="skeleton h-5 w-2/3" />
          <div className="skeleton h-5 w-1/2" />
        </div>
      </section>
    );
  }

  if (!chat) {
    if (catalogError) {
      const unreachable =
        isApiError(catalogError) && catalogError.kind === "server_unreachable";
      return (
        <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-paper px-6 py-12 text-center">
          <p className="text-xl font-semibold text-ink">
            {unreachable ? "The server cannot be reached" : "This conversation could not load"}
          </p>
          <p className="mt-2 max-w-sm text-sm leading-6 text-moss">
            {unreachable
              ? "This conversation needs the chat list and its messages from the server. Check that ppipac is running, then try again."
              : catalogError.message}
          </p>
          <Button variant="secondary" size="sm" className="mt-5" onClick={onRetry}>
            <RetryIcon className="h-4 w-4" />
            Try again
          </Button>
        </section>
      );
    }
    return (
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-paper px-6 py-12 text-center">
        <p className="text-xl font-semibold text-ink">Conversation not found</p>
        <p className="mt-2 max-w-sm text-sm leading-6 text-moss">
          It may have been removed, or it belongs to a different account. Go
          back to the list and choose another conversation.
        </p>
        <Link
          href="/app"
          className="mt-5 inline-flex min-h-11 items-center rounded-control border border-edge px-3.5 text-sm font-medium text-ink hover:bg-paper-sunk"
        >
          Back to conversations
        </Link>
      </section>
    );
  }

  return (
    <section className="flex h-full min-h-0 flex-1 flex-col bg-paper" aria-label="Conversation">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-rule px-3 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink md:hidden"
          aria-label="Back to conversations"
        >
          <ChevronLeftIcon className="h-5 w-5" />
        </button>

        <Avatar
          name={chat.title}
          chatId={chat.id}
          enabled={sourceHasProfilePhotos(source) || Boolean(chat.avatar_url)}
          size={36}
          eager
          viewable
        />

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-md font-semibold text-ink" title={chat.title}>
            {chat.title}
          </h2>
          <p className="truncate text-2xs text-moss" aria-live="polite">
            {typing ? (
              <span className="text-signal">typing…</span>
            ) : (
              <>
                <SourceBadge source={source} className="mr-1.5 align-middle" />
                {account ? account.display_name : SOURCE_LABELS[source]}
                {online ? " · online" : ""}
              </>
            )}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setSearchOpen((value) => !value)}
          aria-expanded={searchOpen}
          aria-label="Search this conversation"
          className="grid h-11 w-11 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
        >
          <SearchIcon className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onToggleDetails}
          aria-expanded={detailsOpen}
          aria-controls="conversation-details"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-control px-2.5 text-xs font-medium text-moss hover:bg-paper-sunk hover:text-ink"
        >
          <span className="hidden sm:inline">Details</span>
          <ChevronRightIcon className="h-4 w-4" />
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
            <div className="shrink-0 border-b border-rule bg-paper-sunk px-3 py-1.5 text-xs sm:px-4">
              <div className="flex items-center gap-1.5">
                <PinIcon className="h-3.5 w-3.5 shrink-0 text-signal" />
                {pinnedMessages.length > 1 ? (
                  <>
                    <span className="shrink-0 text-2xs tabular-nums text-moss">
                      {Math.min(pinIndex, pinnedMessages.length - 1) + 1}/
                      {pinnedMessages.length}
                    </span>
                    <button
                      type="button"
                      aria-label="Previous pinned message"
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper hover:text-ink"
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
                      className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper hover:text-ink"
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
                  className="flex min-h-8 min-w-0 flex-1 items-center gap-1.5 rounded-control px-1.5 text-left hover:bg-paper"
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
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-control text-moss hover:bg-paper hover:text-ink"
                    onClick={() => {
                      setPinError(null);
                      void onUnpinMessage(activePin.id).catch((cause: unknown) => {
                        setPinError(
                          cause instanceof Error
                            ? cause.message
                            : "The message could not be unpinned.",
                        );
                      });
                    }}
                  >
                    <CloseIcon className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              {pinError ? (
                <p role="alert" className="mt-1 pl-5 text-2xs text-danger">
                  {pinError}
                </p>
              ) : null}
            </div>
          );
        })()
      ) : null}

      {source === "local" ? (
        <div className="shrink-0 border-b border-rule bg-paper-sunk px-4 py-2 text-2xs leading-5 text-moss">
          <p>
            <span className="font-semibold text-ink">Server-local room.</span>{" "}
            Messages here never leave this server. Every account on this
            instance can read them.
          </p>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="shrink-0 border-b border-rule bg-paper-sunk px-3 py-2 sm:px-4">
          <div className="mx-auto flex w-full max-w-[72ch] items-center gap-2">
            <SearchIcon className="h-4 w-4 shrink-0 text-moss" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search loaded messages"
              aria-label="Search loaded messages"
              className="min-h-9 w-full border-0 bg-transparent text-sm text-ink placeholder:text-moss/80 focus-visible:outline-none"
            />
            <span className="shrink-0 text-2xs text-moss">
              {normalizedQuery
                ? `${visibleMessages.length} ${visibleMessages.length === 1 ? "match" : "matches"}`
                : "Loaded messages only"}
            </span>
            <button
              type="button"
              onClick={() => {
                setQuery("");
                setSearchOpen(false);
              }}
              className="min-h-9 shrink-0 rounded-control px-2 text-2xs text-moss hover:bg-paper hover:text-ink"
            >
              Close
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
        className="chat-wallpaper-surface min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
      >
        <div className="mx-auto w-full max-w-[72ch]">
          {loading ? (
            <div className="space-y-6 py-6" aria-busy="true">
              <div className="skeleton h-3 w-24" />
              <div className="space-y-2">
                <div className="skeleton h-3 w-28" />
                <div className="skeleton h-5 w-3/4" />
                <div className="skeleton h-5 w-2/3" />
              </div>
              <div className="space-y-2">
                <div className="skeleton h-3 w-20" />
                <div className="skeleton h-5 w-1/2" />
              </div>
            </div>
          ) : error ? (
            <div className="py-8">
              <p className="text-sm font-medium text-ink">
                This conversation could not load.
              </p>
              <p className="mt-1 text-xs leading-5 text-moss">{error.message}</p>
              <Button variant="secondary" size="sm" className="mt-3" onClick={onRetry}>
                <RetryIcon className="h-4 w-4" />
                Try again
              </Button>
            </div>
          ) : (
            <>
              {hasMore ? (
                <div className="mb-5 flex justify-center">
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
                <p className="mb-5 text-center text-2xs text-moss">
                  Beginning of the archived conversation
                </p>
              ) : null}

              {messages.length === 0 && !hasMore ? (
                <div className="py-10 text-center">
                  <p className="font-serif text-lg text-ink">
                    {source === "local"
                      ? "The ppipac lobby is quiet."
                      : "No messages yet."}
                  </p>
                  <p className="mt-2 text-sm text-moss">
                    {source === "local"
                      ? "Write the first message below. Every account on this instance can read it, and it never leaves this server."
                      : `Write the first message below. Replies from ${SOURCE_LABELS[source]} appear here when the bridge is connected.`}
                  </p>
                </div>
              ) : null}

              {normalizedQuery && visibleMessages.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-sm font-medium text-ink">No loaded messages match.</p>
                  <p className="mt-1 text-xs leading-5 text-moss">
                    Search covers the messages loaded in this conversation. Load older
                    messages, then search again.
                  </p>
                </div>
              ) : null}

              {visibleDays.map((day) => (
                <div key={day.key}>
                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-rule" aria-hidden="true" />
                    <span className="text-2xs font-medium text-moss">{day.label}</span>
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
                    const emojiOnlyGroup =
                      groupMessages.length > 0 &&
                      groupMessages.every((message) =>
                        isPlainEmojiOnlyMessage(message),
                      );
                    const showSenderAvatar =
                      !outgoing &&
                      (chat.kind === "group" || chat.kind === "channel") &&
                      Boolean(firstMessage.sender_id);
                    return (
                      <div
                        key={group.key}
                        className={`${
                          outgoing
                            ? "msg-group msg-group-out my-2 border-l-2 border-edge bg-wash px-3 py-1.5"
                            : "msg-group msg-group-in my-2 px-0.5 py-1.5"
                        }${emojiOnlyGroup ? " msg-emoji-only" : ""}`}
                      >
                        <div className="msg-meta mb-0.5 flex items-baseline gap-2 text-2xs text-moss">
                          {showSenderAvatar ? (
                            <Avatar
                              name={sender}
                              chatId={chat.id}
                              senderId={firstMessage.sender_id}
                              enabled={sourceHasProfilePhotos(source)}
                              size={20}
                              className="self-center"
                              viewable
                            />
                          ) : null}
                          <span className="msg-sender font-medium text-ink">
                            {sender}
                          </span>
                          <time dateTime={group.timestamp}>
                            {formatTime(group.timestamp)}
                          </time>
                        </div>
                        <ul className="space-y-0.5">
                          {groupMessages.map((message, index) => {
                            const caption =
                              mediaPairs.pairs.get(message.id)?.caption ?? null;
                            const displayMessage = caption
                              ? groupedMediaForDisplay(message, caption)
                              : message;
                            return (
                              <MessageItem
                                key={message.id}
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
                                showDelivery={
                                  outgoing &&
                                  (index === lastIndex ||
                                    displayMessage.status === "failed" ||
                                    caption?.status === "failed")
                                }
                                capabilities={capabilities}
                                source={source}
                                currentUserId={currentUserId}
                                accountBacked={Boolean(account?.id)}
                                threadReplies={
                                  threadCounts[messageThreadId(message) ?? ""] ?? 0
                                }
                                onReply={setReplyTo}
                                onEdit={(target) => {
                                  setEditing(target);
                                  setReplyTo(null);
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
                                highlighted={highlightMessageId === message.id}
                              />
                            );
                          })}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              ))}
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
        editing={editing}
        draftKey={chat.id}
        uploadProgress={uploadProgress}
        onCancelReply={() => setReplyTo(null)}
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
