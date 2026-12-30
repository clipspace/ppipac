"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { Composer, type ComposerSendInput } from "@/components/composer";
import { MessageItem } from "@/components/message-item";
import { SourceBadge } from "@/components/source-badge";
import { Button } from "@/components/ui/button";
import { CloseIcon, ThreadIcon } from "@/components/ui/icons";
import { messageThreadId, type Capabilities, type ChatSource } from "@/lib/beta";
import { messageSnippet } from "@/lib/format";
import {
  groupedMediaForDisplay,
  pairMediaCaptions,
} from "@/lib/media-group";

interface ThreadPanelProps {
  chat: Chat;
  parent: Message;
  messages: Message[];
  loading: boolean;
  error: Error | null;
  capabilities: Capabilities;
  source: ChatSource;
  currentUserId: string;
  /** Percent of the running attachment upload in this thread. */
  uploadProgress?: number | null;
  onClose: () => void;
  onSend: (input: ComposerSendInput) => Promise<boolean>;
  onSchedule?: (input: ComposerSendInput, at: Date) => Promise<boolean>;
  onSaveEdit: (text: string, message: Message) => Promise<boolean>;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
  onRetry: (message: Message) => void;
  onUpdated: (message: Message) => void;
  onReact: (message: Message, emoji: string) => Promise<void>;
  onTyping: () => void;
}

export function ThreadPanel({
  chat,
  parent,
  messages,
  loading,
  error,
  capabilities,
  source,
  currentUserId,
  uploadProgress = null,
  onClose,
  onSend,
  onSchedule,
  onSaveEdit,
  onDelete,
  onReveal,
  onRetry,
  onUpdated,
  onReact,
  onTyping,
}: ThreadPanelProps) {
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const threadId = messageThreadId(parent);
  const { pairs: mediaPairs, hiddenCaptionIds } = useMemo(
    () => pairMediaCaptions(messages),
    [messages],
  );
  const displayMessages = useMemo(
    () => messages.filter((message) => !hiddenCaptionIds.has(message.id)),
    [messages, hiddenCaptionIds],
  );
  const messageById = useMemo(() => {
    const map = new Map<string, Message>();
    for (const message of messages) map.set(message.id, message);
    return map;
  }, [messages]);

  useEffect(() => {
    setReplyTo(null);
    setEditing(null);
  }, [parent.id]);

  useEffect(() => {
    if (!capabilities.replies) setReplyTo(null);
  }, [capabilities.replies]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
  }, [messages.length, loading]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <aside
      aria-label={`Thread from ${messageSnippet(parent)}`}
      className="fixed inset-y-0 right-0 z-40 flex w-[min(24rem,100vw)] flex-col border-l border-rule bg-paper-raised xl:static xl:z-auto xl:w-auto xl:bg-paper"
    >
      <div className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-rule px-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
            <ThreadIcon className="h-4 w-4" />
            Thread
          </h2>
          <p className="truncate text-2xs text-moss">
            <SourceBadge source={source} className="mr-1.5" />
            {displayMessages.length} {displayMessages.length === 1 ? "reply" : "replies"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-control text-moss hover:bg-paper-sunk hover:text-ink"
          aria-label="Close thread"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="border-l-2 border-edge bg-wash px-3 py-2">
          <p className="text-2xs font-semibold text-moss">
            {parent.direction === "outgoing" ? "You started this thread" : "Started by someone else"}
          </p>
          <p className="mt-0.5 font-serif text-sm leading-6 text-ink">
            {messageSnippet(parent)}
          </p>
        </div>

        {loading ? (
          <div className="space-y-3 py-5" aria-busy="true">
            <div className="skeleton h-3 w-20" />
            <div className="skeleton h-4 w-4/5" />
            <div className="skeleton h-4 w-3/5" />
          </div>
        ) : error ? (
          <div className="py-5">
            <p className="text-sm font-medium text-ink">Thread replies could not load.</p>
            <p className="mt-1 text-xs leading-5 text-moss">{error.message}</p>
            <p className="mt-1 text-2xs leading-5 text-moss">
              Replies already received in this tab remain below.
            </p>
          </div>
        ) : displayMessages.length === 0 ? (
          <div className="py-8 text-center">
            <p className="font-serif text-md text-ink">No replies yet.</p>
            <p className="mt-1 text-xs leading-5 text-moss">
              Write the first reply. It stays in this thread instead of the main
              conversation.
            </p>
          </div>
        ) : (
          <ul className="mt-3 space-y-1">
            {displayMessages.map((message) => {
              const caption = mediaPairs.get(message.id)?.caption ?? null;
              const displayMessage = caption
                ? groupedMediaForDisplay(message, caption)
                : message;
              return (
                <MessageItem
                  key={message.id}
                  message={displayMessage}
                  captionMessage={caption}
                  chatTitle={chat.title}
                  senderLabel={
                    message.direction === "outgoing" ? "You" : chat.title
                  }
                  replyMessage={
                    message.reply_to
                      ? messageById.get(message.reply_to) ?? null
                      : null
                  }
                  showDelivery={message.direction === "outgoing"}
                  capabilities={capabilities}
                  source={source}
                  currentUserId={currentUserId}
                  onReply={setReplyTo}
                  onEdit={(target) => {
                    setEditing(target);
                    setReplyTo(null);
                  }}
                  onDelete={onDelete}
                  onReveal={onReveal}
                  onRetry={onRetry}
                  onUpdated={onUpdated}
                  onReact={onReact}
                />
              );
            })}
          </ul>
        )}
      </div>

      <Composer
        key={`${chat.id}:thread:${threadId ?? parent.id}`}
        locked={false}
        chatTitle={chat.title}
        capabilities={capabilities}
        source={source}
        replyTo={replyTo}
        editing={editing}
        threadId={threadId ?? undefined}
        draftKey={`${chat.id}:thread:${threadId ?? parent.id}`}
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
        onTyping={onTyping}
      />
    </aside>
  );
}
