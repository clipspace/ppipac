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
  RetryIcon,
  SearchIcon,
} from "@/components/ui/icons";
import {
  formatTime,
  groupMessages,
} from "@/lib/format";
import { sourceHasProfilePhotos } from "@/lib/avatars";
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
  onVotePoll: (message: Message, optionIds: string[]) => Promise<void>;
  onClosePoll: (message: Message) => Promise<void>;
  onOpenThread: (message: Message) => void;
  onCreatePoll: (request: PollCreateRequest) => Promise<void>;
}

function senderName(message: Message, chat: Chat): string {
  if (message.direction === "outgoing") return "You";
  const metadata = message.raw_metadata;
  if (metadata && typeof metadata.sender_name === "string" && metadata.sender_name.trim()) {
    return metadata.sender_name.trim();
  }
  if (chat.kind === "group" || chat.kind === "channel") return "Someone";
  return chat.title;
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

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
    setSearchOpen(false);
    setQuery("");
  }, [chatId]);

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
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center border-outline-variant bg-surface px-6 py-12 text-center md:border-r xl:border-r-0">
        <p className="max-w-sm text-title-large leading-relaxed text-on-surface">
          Choose a conversation to read and reply.
        </p>
        <p className="mt-3 max-w-sm text-body-medium text-on-surface-variant">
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
      <section className="flex h-full min-h-0 flex-1 flex-col bg-surface" aria-busy="true">
        <div className="h-16 shrink-0 border-b border-outline-variant" />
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
        <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-surface px-6 py-12 text-center">
          <p className="text-headline-small text-on-surface">
            {unreachable ? "The server cannot be reached" : "This conversation could not load"}
          </p>
          <p className="mt-2 max-w-sm text-body-medium text-on-surface-variant">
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
      <section className="flex h-full min-h-0 flex-1 flex-col items-center justify-center bg-surface px-6 py-12 text-center">
        <p className="text-headline-small text-on-surface">Conversation not found</p>
        <p className="mt-2 max-w-sm text-body-medium text-on-surface-variant">
          It may have been removed, or it belongs to a different account. Go
          back to the list and choose another conversation.
        </p>
        <Link
          href="/app"
          className="m3-state mt-5 inline-flex min-h-10 items-center rounded-full border border-outline px-6 text-label-large text-primary"
        >
          Back to conversations
        </Link>
      </section>
    );
  }

  return (
    <section className="m3-page flex h-full min-h-0 flex-1 flex-col bg-surface" aria-label="Conversation">
      <header className="flex h-16 shrink-0 items-center gap-3 border-b border-outline-variant bg-surface px-3 sm:px-4">
        <button
          type="button"
          onClick={onBack}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface md:hidden"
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
        />

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-title-large text-on-surface" title={chat.title}>
            {chat.title}
          </h2>
          <p className="truncate text-label-small text-on-surface-variant" aria-live="polite">
            {typing ? (
              <span className="text-primary">typing…</span>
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
          className="grid h-12 w-12 place-items-center rounded-full text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface"
        >
          <SearchIcon className="h-4 w-4" />
        </button>

        <button
          type="button"
          onClick={onToggleDetails}
          aria-expanded={detailsOpen}
          aria-controls="conversation-details"
          className="m3-state inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-label-large text-on-surface-variant hover:text-on-surface"
        >
          <span className="hidden sm:inline">Details</span>
          <ChevronRightIcon className="h-4 w-4" />
        </button>
      </header>

      {source === "local" ? (
        <div className="shrink-0 border-b border-outline-variant bg-surface-container-low px-4 py-2 text-label-small text-on-surface-variant">
          <p>
            <span className="font-medium text-on-surface">Server-local room.</span>{" "}
            Messages here never leave this server. Every account on this
            instance can read them.
          </p>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="shrink-0 border-b border-outline-variant bg-surface-container-low px-3 py-2 sm:px-4">
          <div className="mx-auto flex w-full max-w-[72ch] items-center gap-2">
            <SearchIcon className="h-4 w-4 shrink-0 text-on-surface-variant" />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search loaded messages"
              aria-label="Search loaded messages"
              className="min-h-12 w-full rounded-xs border-0 bg-transparent text-body-medium text-on-surface placeholder:text-on-surface-variant focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset focus-visible:outline-none"
            />
            <span className="shrink-0 text-label-small text-on-surface-variant">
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
              className="min-h-10 shrink-0 rounded-full px-3 text-label-large text-primary max-md:min-h-12"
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
        className="min-h-0 flex-1 overflow-y-auto bg-surface px-4 py-4 sm:px-6"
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
              <p className="text-title-small text-on-surface">
                This conversation could not load.
              </p>
              <p className="mt-1 text-body-small text-on-surface-variant">{error.message}</p>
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
                <p className="mb-5 text-center text-label-small text-on-surface-variant">
                  Beginning of the archived conversation
                </p>
              ) : null}

              {messages.length === 0 && !hasMore ? (
                <div className="py-10 text-center">
                  <p className="text-title-large text-on-surface">
                    {source === "local"
                      ? "The ppipac lobby is quiet."
                      : "No messages yet."}
                  </p>
                  <p className="mt-2 text-body-medium text-on-surface-variant">
                    {source === "local"
                      ? "Write the first message below. Every account on this instance can read it, and it never leaves this server."
                      : `Write the first message below. Replies from ${SOURCE_LABELS[source]} appear here when the bridge is connected.`}
                  </p>
                </div>
              ) : null}

              {normalizedQuery && visibleMessages.length === 0 ? (
                <div className="py-8 text-center">
                  <p className="text-title-small text-on-surface">No loaded messages match.</p>
                  <p className="mt-1 text-body-small text-on-surface-variant">
                    Search covers the messages loaded in this conversation. Load older
                    messages, then search again.
                  </p>
                </div>
              ) : null}

              {visibleDays.map((day) => (
                <div key={day.key}>
                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-outline-variant" aria-hidden="true" />
                    <span className="text-label-medium text-on-surface-variant">{day.label}</span>
                    <span className="h-px flex-1 bg-outline-variant" aria-hidden="true" />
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
                    const sender = senderName(firstMessage, chat);
                    const showSenderAvatar =
                      !outgoing &&
                      (chat.kind === "group" || chat.kind === "channel") &&
                      Boolean(firstMessage.sender_id);
                    return (
                      <div
                        key={group.key}
                        className={`msg-group ${
                          outgoing ? "msg-group-out" : "msg-group-in"
                        }`}
                      >
                        <div className="msg-meta mb-0.5 flex items-baseline gap-2 text-label-small">
                          {showSenderAvatar ? (
                            <Avatar
                              name={sender}
                              chatId={chat.id}
                              senderId={firstMessage.sender_id}
                              enabled={sourceHasProfilePhotos(source)}
                              size={20}
                              className="self-center"
                            />
                          ) : null}
                          <span className="msg-sender text-title-small">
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
                                senderLabel={senderName(message, chat)}
                                replyMessage={
                                  message.reply_to
                                    ? messageById.get(message.reply_to) ?? null
                                    : null
                                }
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
