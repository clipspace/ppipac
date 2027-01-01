"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { Composer, type ComposerSendInput } from "@/components/composer";
import { MessageItem } from "@/components/message-item";
import { SourceBadge } from "@/components/source-badge";
import { IconButton } from "@/components/ui/icon-button";
import { CloseIcon, ThreadIcon } from "@/components/ui/icons";
import { messageThreadId, type Capabilities, type ChatSource } from "@/lib/beta";
import { messageSenderName } from "@/lib/display-name";
import { formatTime, messageSnippet } from "@/lib/format";
import { chatAllowsLinkPreviews } from "@/lib/link-preview";
import { useI18n } from "@/lib/i18n";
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
  onVotePoll?: (message: Message, optionIds: string[]) => Promise<void>;
  onClosePoll?: (message: Message) => Promise<void>;
  onReplyPrivately?: (message: Message, sender: string) => Promise<void> | void;
  onOpenQuotedMessage?: (
    chatId: string | null,
    messageId: string | null,
  ) => void;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Mark the siblings of the sheet surface inert while it is modal, matching
 * `lib/inert.ts`. The workspace scrim is an `aria-hidden` clickable sibling;
 * leave it out of the inert set so tapping it still dismisses the sheet.
 */
function inertSheetBackground(element: HTMLElement): () => void {
  const changed: HTMLElement[] = [];
  let current: HTMLElement | null = element;
  while (current) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent || parent === document.body) break;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement)) continue;
      if (child.tagName === "SCRIPT" || child.tagName === "STYLE") continue;
      if (child.getAttribute("aria-label") === "Notifications") continue;
      if (child.getAttribute("aria-hidden") === "true") continue;
      if (child.hasAttribute("inert")) continue;
      child.setAttribute("inert", "");
      changed.push(child);
    }
    current = parent;
  }
  return () => {
    for (const node of changed) node.removeAttribute("inert");
  };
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
  onVotePoll,
  onClosePoll,
  onReplyPrivately,
  onOpenQuotedMessage,
}: ThreadPanelProps) {
  const { t } = useI18n();
  const [replyTo, setReplyTo] = useState<Message | null>(null);
  const [editing, setEditing] = useState<Message | null>(null);
  const [isDesktop, setIsDesktop] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const scrollRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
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
  const directory = useMemo(() => {
    const names = new Map<string, string>();
    if (chat.remote_id && chat.title.trim()) {
      names.set(chat.remote_id, chat.title.trim());
    }
    for (const message of [parent, ...messages]) {
      const name = message.sender_name?.trim() ?? "";
      if (message.sender_id && name) names.set(message.sender_id, name);
    }
    return { nameFor: (id: string) => names.get(id) ?? null };
  }, [chat.remote_id, chat.title, messages, parent]);
  const linkPreviewsDisabled = !chatAllowsLinkPreviews(chat, nowMs);

  useEffect(() => {
    if (!chat.snoozed_until) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [chat.snoozed_until]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(min-width: 1280px)");
    const update = () => setIsDesktop(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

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

  // The drawer becomes a modal sheet below xl; remember what opened it so
  // closing returns focus to the message/trigger instead of dropping to body.
  useEffect(() => {
    restoreRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    return () => {
      if (restoreRef.current?.isConnected) restoreRef.current.focus();
    };
  }, []);

  useEffect(() => {
    const aside = asideRef.current;
    const onKeyDown = (event: KeyboardEvent) => {
      const otherModal = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[role="dialog"][aria-modal="true"]',
        ),
      ).find((node) => node !== aside);
      if (event.key === "Escape") {
        // A nested modal confirmation, picker or lightbox owns Escape.
        if (otherModal) return;
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || isDesktop || !aside || otherModal) return;
      const nodes = Array.from(
        aside.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((node) => node.offsetParent !== null);
      if (nodes.length === 0) {
        event.preventDefault();
        aside.focus();
        return;
      }
      const firstNode = nodes[0];
      const lastNode = nodes.at(-1);
      if (!firstNode || !lastNode) return;
      const active = document.activeElement;
      if (
        event.shiftKey &&
        (active === firstNode || !aside.contains(active))
      ) {
        event.preventDefault();
        lastNode.focus();
      } else if (!event.shiftKey && (active === lastNode || !aside.contains(active))) {
        event.preventDefault();
        firstNode.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    let releaseInert: (() => void) | null = null;
    if (!isDesktop && aside) {
      aside.focus();
      releaseInert = inertSheetBackground(aside);
    }
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      releaseInert?.();
    };
  }, [isDesktop]);

  return (
    <aside
      ref={asideRef}
      role={isDesktop ? "complementary" : "dialog"}
      aria-modal={isDesktop ? undefined : true}
      tabIndex={isDesktop ? undefined : -1}
      aria-label={`Thread from ${messageSnippet(parent)}`}
      className="fixed inset-x-0 bottom-0 z-40 flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[var(--radius-sheet)] border-t border-rule bg-sheet text-ink shadow-[var(--shadow-sheet)] outline-none md:inset-x-auto md:inset-y-0 md:right-0 md:bottom-auto md:left-auto md:max-h-none md:w-[min(22rem,100vw)] md:rounded-none md:rounded-l-[var(--radius-sheet)] md:border-t-0 md:border-l md:bg-paper-raised md:shadow-none xl:static xl:z-auto xl:h-full xl:max-h-none xl:w-full xl:rounded-none xl:border-l-0 xl:bg-paper xl:shadow-none"
    >
      <div className="yord-sheet-grip md:hidden" aria-hidden="true" />

      <div className="flex shrink-0 items-center gap-1 border-b border-rule px-2 py-1.5">
        <IconButton
          label="Close thread"
          icon={<CloseIcon className="h-[18px] w-[18px]" />}
          onClick={onClose}
          className="focus-visible:ring-offset-[var(--color-sheet)] md:focus-visible:ring-offset-[var(--color-paper-raised)] xl:focus-visible:ring-offset-paper"
        />
        <div className="min-w-0 flex-1">
          <h2 className="yord-section flex min-w-0 items-center gap-2 text-[20px] leading-[25px]">
            <ThreadIcon className="h-[18px] w-[18px] shrink-0 text-signal" />
            <span className="truncate">{t("thread.title")}</span>
          </h2>
          <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-micro leading-[0.95rem] text-moss">
            <SourceBadge source={source} className="shrink-0" />
            <span className="truncate">
              {displayMessages.length === 1
                ? t("thread.replyCountOne", {
                    count: displayMessages.length,
                    chatTitle: chat.title,
                  })
                : t("thread.replyCountOther", {
                    count: displayMessages.length,
                    chatTitle: chat.title,
                  })}
            </span>
          </p>
        </div>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-4"
      >
        <div className="rounded-[var(--radius-card)] border border-l-2 border-rule border-l-signal bg-paper-raised px-3 py-2.5">
          <p className="text-micro leading-[0.95rem] text-moss">
            {parent.direction === "outgoing"
              ? "You started this thread"
              : "Started by someone else"}
          </p>
          <p className="mt-1 text-[15px] leading-[1.45] text-ink">
            {messageSnippet(parent)}
          </p>
        </div>

        {loading ? (
          <div className="space-y-2.5 py-5" aria-busy="true">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton ml-auto h-9 w-4/5 rounded-[var(--radius-bubble)]" />
            <div className="skeleton h-9 w-3/5 rounded-[var(--radius-bubble)]" />
          </div>
        ) : error ? (
          <div
            role="alert"
            className="my-4 border-l-2 border-danger py-0.5 pl-3"
          >
            <p className="text-ui font-medium text-ink">
              Thread replies could not load.
            </p>
            <p className="mt-1 text-meta leading-[1.4] text-danger">
              {t("chat.messagesLoadFailed")}
            </p>
            <p className="mt-1 text-micro leading-[0.95rem] text-moss">
              Replies already received in this tab remain below.
            </p>
          </div>
        ) : displayMessages.length === 0 ? (
          <div className="px-1 py-8">
            <span
              aria-hidden="true"
              className="mb-2.5 block h-0.5 w-[26px] rounded-full bg-signal"
            />
            <p className="font-display text-[23px] leading-[32px] font-bold tracking-tight text-ink">
              No replies yet.
            </p>
            <p className="mt-1 max-w-[330px] text-[15px] leading-[1.45] text-moss">
              Write the first reply. It stays in this thread instead of the main
              conversation.
            </p>
          </div>
        ) : (
          <div className="mt-1">
            {displayMessages.map((message) => {
              const caption = mediaPairs.get(message.id)?.caption ?? null;
              const displayMessage = caption
                ? groupedMediaForDisplay(message, caption)
                : message;
              const outgoing = message.direction === "outgoing";
              const senderLabel = messageSenderName(message, chat);
              return (
                <div key={message.id} className="mb-1">
                  <div className="msg-meta mb-0.5 flex items-baseline gap-2 px-1 text-micro text-moss">
                    <span className="msg-sender font-medium">{senderLabel}</span>
                    <time
                      dateTime={message.timestamp}
                      className="tabular-nums"
                    >
                      {formatTime(message.timestamp)}
                    </time>
                  </div>
                  <ul>
                    <MessageItem
                      message={displayMessage}
                      captionMessage={caption}
                      chatTitle={chat.title}
                      senderLabel={senderLabel}
                      replyMessage={
                        message.reply_to
                          ? messageById.get(message.reply_to) ?? null
                          : null
                      }
                      showDelivery={outgoing}
                      capabilities={capabilities}
                      source={source}
                      currentUserId={currentUserId}
                      chatId={chat.id}
                      directory={directory}
                      chatKind={chat.kind}
                      linkPreviewsDisabled={linkPreviewsDisabled}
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
                      onVotePoll={onVotePoll}
                      onClosePoll={onClosePoll}
                      onReplyPrivately={onReplyPrivately}
                      onOpenQuotedMessage={onOpenQuotedMessage}
                    />
                  </ul>
                </div>
              );
            })}
          </div>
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
