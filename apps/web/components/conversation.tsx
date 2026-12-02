"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { Composer, type ComposerSendInput } from "@/components/composer";
import { MessageItem } from "@/components/message-item";
import { Button } from "@/components/ui/button";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  RetryIcon,
} from "@/components/ui/icons";
import {
  chatSource,
  formatTime,
  groupMessages,
  initials,
} from "@/lib/format";
import { isApiError } from "@/lib/api";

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
  onBack: () => void;
  onLoadOlder: () => Promise<void>;
  onRetry: () => void;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  onSaveEdit: (text: string, message: Message) => Promise<boolean>;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
  onRetryMessage: (message: Message) => void;
  onUpdated: (message: Message) => void;
  onTyping: () => void;
  onToggleDetails: () => void;
  detailsOpen: boolean;
  onOpenWhatsApp: () => void;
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
  onBack,
  onLoadOlder,
  onRetry,
  onSend,
  onSaveEdit,
  onDelete,
  onReveal,
  onRetryMessage,
  onUpdated,
  onTyping,
  onToggleDetails,
  detailsOpen,
  onOpenWhatsApp,
}: ConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const previousChatRef = useRef<string | null>(null);
  const previousCountRef = useRef(0);
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
  }, [chatId]);

  const days = useMemo(() => groupMessages(messages), [messages]);
  const messageById = useMemo(() => {
    const map = new Map<string, Message>();
    for (const message of messages) map.set(message.id, message);
    return map;
  }, [messages]);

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
  }, [messages.length, loading, chatId]);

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
        <Button variant="secondary" size="sm" className="mt-5" onClick={onOpenWhatsApp}>
          Connect WhatsApp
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

  const source = chatSource(chat);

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

        <span
          aria-hidden="true"
          className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-rule bg-paper-sunk text-2xs font-semibold text-moss"
        >
          {initials(chat.title)}
        </span>

        <div className="min-w-0 flex-1">
          <h2 className="truncate text-md font-semibold text-ink" title={chat.title}>
            {chat.title}
          </h2>
          <p className="truncate text-2xs text-moss" aria-live="polite">
            {typing ? (
              <span className="text-signal">typing…</span>
            ) : (
              <>
                {source}
                {online ? " · online" : ""}
              </>
            )}
          </p>
        </div>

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

      <div
        ref={scrollRef}
        role="log"
        aria-live={loading ? "off" : "polite"}
        aria-relevant="additions"
        aria-label={`Messages with ${chat.title}`}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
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
                  <p className="font-serif text-lg text-ink">No messages yet.</p>
                  <p className="mt-2 text-sm text-moss">
                    Write the first message below. Replies from WhatsApp appear
                    here when the bridge is connected.
                  </p>
                </div>
              ) : null}

              {days.map((day) => (
                <div key={day.key}>
                  <div className="my-5 flex items-center gap-3">
                    <span className="h-px flex-1 bg-rule" aria-hidden="true" />
                    <span className="text-2xs font-medium text-moss">{day.label}</span>
                    <span className="h-px flex-1 bg-rule" aria-hidden="true" />
                  </div>

                  {day.groups.map((group) => {
                    const outgoing = group.direction === "outgoing";
                    const lastIndex = group.messages.length - 1;
                    return (
                      <div
                        key={group.key}
                        className={
                          outgoing
                            ? "my-2 border-l-2 border-edge bg-wash px-3 py-1.5"
                            : "my-2 px-0.5 py-1.5"
                        }
                      >
                        <div className="mb-0.5 flex items-baseline gap-2 text-2xs text-moss">
                          <span className="font-medium text-ink">
                            {senderName(group.messages[0] ?? group.messages[lastIndex]!, chat)}
                          </span>
                          <time dateTime={group.timestamp}>
                            {formatTime(group.timestamp)}
                          </time>
                        </div>
                        <ul className="space-y-0.5">
                          {group.messages.map((message, index) => (
                            <MessageItem
                              key={message.id}
                              message={message}
                              chatTitle={chat.title}
                              senderLabel={senderName(message, chat)}
                              replyMessage={
                                message.reply_to
                                  ? messageById.get(message.reply_to) ?? null
                                  : null
                              }
                              showDelivery={
                                outgoing && (index === lastIndex || message.status === "failed")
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
                            />
                          ))}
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
        key={chat.id}
        locked={false}
        chatTitle={chat.title}
        replyTo={replyTo}
        editing={editing}
        onCancelReply={() => setReplyTo(null)}
        onCancelEdit={() => setEditing(null)}
        onSend={onSend}
        onSaveEdit={async (text) => {
          if (!editing) return false;
          const saved = await onSaveEdit(text, editing);
          if (saved) setEditing(null);
          return saved;
        }}
        onTyping={onTyping}
      />
    </section>
  );
}
