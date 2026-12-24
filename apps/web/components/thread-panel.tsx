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
      className="m3-sheet-right fixed inset-y-0 right-0 z-40 flex w-[min(24rem,100vw)] flex-col border-l border-outline-variant bg-surface-container-low max-xl:rounded-l-lg xl:static xl:z-auto xl:w-auto xl:rounded-none xl:bg-surface"
    >
      <div className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-outline-variant px-4">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-title-large text-on-surface">
            <ThreadIcon className="h-5 w-5" />
            Thread
          </h2>
          <p className="truncate text-label-small text-on-surface-variant">
            <SourceBadge source={source} className="mr-1.5" />
            {displayMessages.length} {displayMessages.length === 1 ? "reply" : "replies"}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-on-surface-variant hover:text-on-surface max-md:h-12 max-md:w-12"
          aria-label="Close thread"
        >
          <CloseIcon className="h-4 w-4" />
        </button>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="rounded-md border-l-2 border-primary bg-surface-container-high px-3 py-2">
          <p className="text-label-medium text-on-surface-variant">
            {parent.direction === "outgoing" ? "You started this thread" : "Started by someone else"}
          </p>
          <p className="mt-0.5 text-body-medium text-on-surface">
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
            <p className="text-title-small text-on-surface">Thread replies could not load.</p>
            <p className="mt-1 text-body-small text-on-surface-variant">{error.message}</p>
            <p className="mt-1 text-label-small text-on-surface-variant">
              Replies already received in this tab remain below.
            </p>
          </div>
        ) : displayMessages.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-title-medium text-on-surface">No replies yet.</p>
            <p className="mt-1 text-body-small text-on-surface-variant">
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
                  replyMessage={null}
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
