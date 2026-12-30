"use client";

import { useEffect, useRef, useState } from "react";
import type { Message } from "@ppipac/contracts";

import { MediaView } from "@/components/media-view";
import { PollCard } from "@/components/poll-card";
import { ReactionPicker } from "@/components/reaction-picker";
import { ScheduleMenu } from "@/components/schedule-menu";
import { useToast } from "@/components/ui/toast";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import {
  AlertIcon,
  BellIcon,
  CheckIcon,
  ClockIcon,
  DoubleCheckIcon,
  EyeIcon,
  MoreIcon,
  PencilIcon,
  PinIcon,
  ReplyIcon,
  RetryIcon,
  StarIcon,
  ThreadIcon,
  TrashIcon,
} from "@/components/ui/icons";
import type { Capabilities, ChatSource } from "@/lib/beta";
import { messagePoll, messageThreadId, type BetaMessage } from "@/lib/beta";
import { SOURCE_LABELS, supports } from "@/lib/capabilities";
import { formatFullTimestamp, formatTime, linkify, messageKindLabel, messageSnippet, splitMentions } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { captionRetryTarget } from "@/lib/media-group";
import { isOptimisticId } from "@/lib/message-store";
import { resolveReplyQuote } from "@/lib/reply-quote";
import { isOutboxPausedMessage, outboxWaitReason } from "@/lib/outbox";
import { isMessagePinnedAt, PIN_DURATIONS } from "@/lib/pinned";
import { canRetryMessage } from "@/lib/send-resilience";
import { sendErrorTranslationKey } from "@/lib/send-error";
import { usePreferences } from "@/lib/use-preferences";

interface MessageItemProps {
  message: Message;
  /** Linked caption half of a split media+caption send, when present. */
  captionMessage?: BetaMessage | null;
  chatTitle: string;
  senderLabel: string;
  replyMessage: Message | null;
  /** Target loaded separately through the context endpoint, when available. */
  replyContextMessage?: Message | null;
  showDelivery: boolean;
  capabilities: Capabilities;
  source: ChatSource;
  currentUserId: string;
  accountBacked?: boolean;
  threadReplies?: number;
  onJumpToMessage?: (messageId: string) => void;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
  onRetry: (message: Message) => void;
  onUpdated: (message: Message) => void;
  onReact?: (message: Message, emoji: string) => Promise<void>;
  onStar?: (message: Message, starred: boolean) => Promise<void>;
  onPin?: (message: Message, durationSeconds: number) => Promise<void>;
  onUnpin?: (message: Message) => Promise<void>;
  onRemind?: (message: Message, at: Date) => Promise<void>;
  onVotePoll?: (message: Message, optionIds: string[]) => Promise<void>;
  onClosePoll?: (message: Message) => Promise<void>;
  onOpenThread?: (message: Message) => void;
  /** Search jump target; drawn with a temporary highlight. */
  highlighted?: boolean;
}

const STATUS_COPY = {
  pending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Not sent",
} as const;

export function MessageItem({
  message,
  captionMessage = null,
  chatTitle,
  senderLabel,
  replyMessage,
  replyContextMessage = null,
  showDelivery,
  capabilities,
  source,
  currentUserId,
  accountBacked = false,
  threadReplies = 0,
  onJumpToMessage,
  onReply,
  onEdit,
  onDelete,
  onReveal,
  onRetry,
  onUpdated,
  onReact,
  onStar,
  onPin,
  onUnpin,
  onRemind,
  onVotePoll,
  onClosePoll,
  onOpenThread,
  highlighted = false,
}: MessageItemProps) {
  const { pushToast } = useToast();
  const { t } = useI18n();
  const preferences = usePreferences();
  const confirmReveal = preferences["archive.confirm_reveal"] !== false;
  const [menuOpen, setMenuOpen] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [revealConfirmOpen, setRevealConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState<"me" | "everyone" | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) setPinOpen(false);
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  if (message.kind === "system") {
    return (
      <li className="my-3 flex items-center gap-3 text-center text-2xs text-moss">
        <span className="h-px flex-1 bg-rule" aria-hidden="true" />
        <span className="max-w-[48ch]">
          {message.text ?? "System notice"}
          <span className="ml-2 text-moss/80">{formatTime(message.timestamp)}</span>
        </span>
        <span className="h-px flex-1 bg-rule" aria-hidden="true" />
      </li>
    );
  }

  const outgoing = message.direction === "outgoing";
  const hidden = message.deleted && !message.text && !message.media;
  const failed = message.status === "failed";
  const waitReason = outboxWaitReason(
    message,
    typeof navigator === "undefined" || navigator.onLine,
  );
  const pausedOutbox = isOutboxPausedMessage(message);
  const caption = captionMessage;
  const captionFailed = caption?.status === "failed";
  const captionPending = caption?.status === "pending";
  const failedDetailKey = sendErrorTranslationKey(message);
  const captionDetailKey = caption
    ? sendErrorTranslationKey(caption)
    : null;
  const displayText = caption ? caption.text : message.text;
  const captionRetryable = Boolean(
    caption &&
      caption.status === "failed" &&
      caption.direction === "outgoing" &&
      captionRetryTarget(caption, message as BetaMessage),
  );
  const poll = messagePoll(message);
  const threadId = messageThreadId(message);
  const canEdit =
    capabilities.edits &&
    outgoing &&
    !message.deleted &&
    Boolean(displayText) &&
    message.kind === "text" &&
    !caption;
  const canDelete =
    !message.deleted &&
    (capabilities.deletes ||
      isOptimisticId(message.id) ||
      (outgoing && message.status === "failed"));
  const canReply = capabilities.replies && !message.deleted;
  // Thread actions require a real network thread id; do not offer thread
  // creation on arbitrary messages (bridges do not support it).
  const canThread =
    capabilities.threads && !message.deleted && Boolean(threadId);
  const canPin =
    supports(capabilities, "pin") &&
    !message.deleted &&
    !isOptimisticId(message.id);
  const pinned = isMessagePinnedAt(message);

  async function pinFor(durationSeconds: number) {
    if (!onPin || pinBusy) return;
    setPinBusy(true);
    setError(null);
    setPinOpen(false);
    setMenuOpen(false);
    try {
      await onPin(message, durationSeconds);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "The message could not be pinned.",
      );
    } finally {
      setPinBusy(false);
    }
  }

  async function unpin() {
    if (!onUnpin || pinBusy) return;
    setPinBusy(true);
    setError(null);
    setPinOpen(false);
    setMenuOpen(false);
    try {
      await onUnpin(message);
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "The message could not be unpinned.",
      );
    } finally {
      setPinBusy(false);
    }
  }

  async function copyText() {
    if (!displayText) return;
    try {
      await navigator.clipboard.writeText(displayText);
      pushToast({ message: "Message copied.", tone: "success" });
    } catch {
      pushToast({ message: "The browser did not allow copying.", tone: "error" });
    }
    setMenuOpen(false);
  }

  async function handleDelete(forEveryone: boolean) {
    setDeleting(forEveryone ? "everyone" : "me");
    setError(null);
    try {
      await onDelete(message, forEveryone);
      setDeleteOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message was not deleted.");
    } finally {
      setDeleting(null);
    }
  }

  async function handleReveal() {
    setRevealing(true);
    setError(null);
    try {
      await onReveal(message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The message could not be revealed.");
    } finally {
      setRevealing(false);
    }
  }

  const replyQuote = resolveReplyQuote(message, {
    chatTitle,
    currentUserId,
    loadedMessage: replyMessage,
    contextMessage: replyContextMessage,
  });
  const quoteBody = replyQuote ? (
    <>
      {replyQuote.author ? (
        <>
          <span className="font-medium text-ink">{replyQuote.author}</span>
          <span className="mx-1.5" aria-hidden="true">
            /
          </span>
        </>
      ) : null}
      <span>{replyQuote.snippet}</span>
      {replyQuote.timestamp ? (
        <time className="ml-1.5 text-moss" dateTime={replyQuote.timestamp}>
          {formatTime(replyQuote.timestamp)}
        </time>
      ) : null}
    </>
  ) : null;

  function requestReveal() {
    if (confirmReveal) {
      setRevealConfirmOpen(true);
      return;
    }
    void handleReveal();
  }

  return (
    <li
      id={`message-${message.id}`}
      data-message-id={message.id}
      className={`group/message relative scroll-mt-24 py-1 ${
        highlighted
          ? "-mx-2 rounded-control bg-signal/10 px-2 ring-1 ring-signal/40 transition-colors"
          : ""
      }`}
    >
      {replyQuote ? (
        replyQuote.targetId && onJumpToMessage ? (
          <button
            type="button"
            onClick={() => {
              if (replyQuote.targetId) onJumpToMessage(replyQuote.targetId);
            }}
            className="msg-quote mb-1 block w-full border-l-2 border-rule pl-2.5 text-left text-2xs leading-5 text-moss hover:text-ink"
            aria-label={`Jump to quoted message: ${replyQuote.snippet}`}
          >
            {quoteBody}
          </button>
        ) : (
          <div className="msg-quote mb-1 border-l-2 border-rule pl-2.5 text-2xs leading-5 text-moss">
            {quoteBody}
          </div>
        )
      ) : null}

      {hidden ? (
        <div className="border-l-2 border-rule py-1 pl-3">
          <p className="text-sm text-moss">Message deleted</p>
          <p className="mt-0.5 text-2xs leading-5 text-moss">
            {message.deleted_reason === "deleted_for_everyone"
              ? "Deleted for everyone. A copy stays on your server."
              : "Hidden here. A copy stays on your server."}
          </p>
          <Button
            variant="quiet"
            size="sm"
            className="mt-1 -ml-2"
            onClick={requestReveal}
            disabled={revealing}
          >
            <EyeIcon className="h-3.5 w-3.5" />
            {revealing ? "Revealing…" : "Reveal archived message"}
          </Button>
        </div>
      ) : (
        <>
          {message.media ? (
            <div className="max-w-[min(30rem,100%)]">
              <MediaView
                message={message}
                senderLabel={senderLabel}
                onUpdated={onUpdated}
              />
            </div>
          ) : isOptimisticId(message.id) &&
            ["image", "video", "audio", "document", "sticker"].includes(message.kind) ? (
            <p className="text-xs text-moss">{messageKindLabel(message.kind)}</p>
          ) : null}

          {poll && onVotePoll && onClosePoll ? (
            <PollCard
              poll={poll}
              message={message}
              source={source}
              capabilities={capabilities}
              currentUserId={currentUserId}
              accountBacked={accountBacked}
              canClose={outgoing}
              disabled={message.status === "pending"}
              onVote={(optionIds) => onVotePoll(message, optionIds)}
              onClosePoll={() => onClosePoll(message)}
            />
          ) : null}

          {!poll && (message.kind as string) === "poll" ? (
            <p className="my-1 border-l-2 border-rule pl-2.5 text-sm text-moss">
              Poll details are not available in this message payload.
            </p>
          ) : null}

          {displayText ? (
            <div className="message-body">
              {linkify(displayText).map((part, index) =>
                part.type === "link" ? (
                  <a
                    key={`${part.value}-${index}`}
                    href={part.href}
                    target="_blank"
                    rel="noreferrer noopener"
                  >
                    {part.value}
                  </a>
                ) : (
                  splitMentions(part.value).map((piece, pieceIndex) =>
                    piece.type === "mention" ? (
                      <span
                        key={`mention-${index}-${pieceIndex}`}
                        className="mention"
                      >
                        {piece.value}
                      </span>
                    ) : (
                      <span key={`text-${index}-${pieceIndex}`}>
                        {piece.value}
                      </span>
                    ),
                  )
                ),
              )}
            </div>
          ) : null}
        </>
      )}

      {message.reactions.length > 0 ? (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {Object.entries(
            message.reactions.reduce<Record<string, number>>((groups, reaction) => {
              groups[reaction.emoji] = (groups[reaction.emoji] ?? 0) + 1;
              return groups;
            }, {}),
          ).map(([emoji, count]) => {
            const mine = message.reactions.some(
              (reaction) =>
                reaction.emoji === emoji && reaction.sender_id === currentUserId,
            );
            const canToggle =
              Boolean(onReact) && capabilities.reactions && !message.deleted;
            const className = `reaction-chip inline-flex items-center gap-1 border px-1.5 py-0.5 text-xs ${
              mine ? "border-edge bg-paper-sunk" : "border-rule bg-paper"
            }${canToggle ? " hover:border-edge hover:bg-paper-sunk" : ""}`;
            const label = `${count} ${count === 1 ? "reaction" : "reactions"}${mine ? ", including you" : ""}`;
            const content = (
              <>
                <span aria-hidden="true">{emoji}</span>
                <span className="text-2xs text-moss">{count}</span>
                <span className="sr-only">
                  {label}
                  {mine ? ". Press to remove your reaction." : ""}
                </span>
              </>
            );
            return canToggle ? (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  void onReact?.(message, emoji).catch((cause) => {
                    pushToast({
                      message:
                        cause instanceof Error
                          ? cause.message
                          : "The reaction was not sent.",
                      tone: "error",
                    });
                  });
                }}
                className={className}
                title={`${label}. ${mine ? "Remove your reaction." : "React with this emoji."}`}
                aria-pressed={mine}
                aria-label={`${mine ? "Remove" : "Add"} ${emoji} reaction`}
              >
                {content}
              </button>
            ) : (
              <span key={emoji} className={className} title={label}>
                {content}
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="msg-foot mt-1 flex min-h-6 items-center gap-2 text-2xs text-moss">
        {message.deleted && !hidden ? (
          <span className="text-danger">Deleted · revealed</span>
        ) : null}
        {message.edited_at ? <span>Edited</span> : null}
        {message.raw_metadata &&
        (message.raw_metadata.expires_at ||
          message.raw_metadata.disappearing === true ||
          message.raw_metadata.ephemeral === true) ? (
          <span title="The bridge reports a disappearing-message timer">
            Disappearing
          </span>
        ) : null}

        {outgoing && showDelivery ? (
          failed ? (
            <span className="inline-flex items-center gap-1 text-danger">
              <AlertIcon className="h-3 w-3" />
              {STATUS_COPY.failed}
            </span>
          ) : pausedOutbox ? (
            <span
              className="inline-flex items-center gap-1 text-moss"
              title="Unlock the vault or sign in again to send"
            >
              <ClockIcon className="h-3 w-3" />
              Paused · unlock or sign in
            </span>
          ) : waitReason ? (
            <>
              <span
                className="inline-flex items-center gap-1 text-moss"
                title={
                  waitReason === "connection"
                    ? t("outbox.sendsOnlineHint")
                    : t("outbox.willRetryHint")
                }
              >
                <ClockIcon className="h-3 w-3" />
                {waitReason === "connection"
                  ? t("outbox.sendsOnline")
                  : t("outbox.willRetry")}
              </span>
              <button
                type="button"
                onClick={() => onRetry(message)}
                className="inline-flex min-h-6 items-center gap-1 text-moss underline decoration-edge underline-offset-2 hover:decoration-signal"
              >
                <RetryIcon className="h-3 w-3" />
                Send now
              </button>
            </>
          ) : (
            <span
              className="inline-flex items-center gap-1"
              title={formatFullTimestamp(message.timestamp)}
            >
              {message.status === "read" || message.status === "delivered" ? (
                <DoubleCheckIcon className="h-3.5 w-3.5" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5" />
              )}
              {STATUS_COPY[message.status]}
            </span>
          )
        ) : null}

        {failed && canRetryMessage(message) ? (
          <button
            type="button"
            onClick={() => onRetry(message)}
            className="inline-flex min-h-6 items-center gap-1 text-danger underline decoration-danger/50 underline-offset-2 hover:decoration-danger"
          >
            <RetryIcon className="h-3 w-3" />
            Retry
          </button>
        ) : null}

        {captionPending ? (
          <span className="inline-flex items-center gap-1 text-moss">
            Caption {STATUS_COPY.pending.toLowerCase()}
          </span>
        ) : null}

        {captionFailed ? (
          <>
            <span className="inline-flex items-center gap-1 text-danger">
              <AlertIcon className="h-3 w-3" />
              Caption {STATUS_COPY.failed.toLowerCase()}
            </span>
            {captionRetryable ? (
              <button
                type="button"
                onClick={() => caption && onRetry(caption)}
                className="inline-flex min-h-6 items-center gap-1 text-danger underline decoration-danger/50 underline-offset-2 hover:decoration-danger"
              >
                <RetryIcon className="h-3 w-3" />
                {t("common.tryAgain")}
              </button>
            ) : null}
          </>
        ) : null}

        {threadReplies > 0 && onOpenThread && threadId ? (
          <button
            type="button"
            onClick={() => onOpenThread(message)}
            className="msg-inline-link inline-flex min-h-6 items-center gap-1 text-ink underline decoration-rule underline-offset-2 hover:decoration-signal"
          >
            <ThreadIcon className="h-3.5 w-3.5" />
            {threadReplies} {threadReplies === 1 ? "reply" : "replies"}
          </button>
        ) : null}

        <div className="ml-auto flex items-center gap-0.5">
          {capabilities.reactions && onReact && !message.deleted ? (
            <ReactionPicker onReact={(emoji) => onReact(message, emoji)} />
          ) : null}

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              className="grid h-7 w-7 place-items-center rounded-control text-moss opacity-0 transition-opacity hover:bg-paper-sunk hover:text-ink focus-visible:opacity-100 group-hover/message:opacity-100 max-md:h-11 max-md:w-11 max-md:opacity-100"
              aria-label="Message actions"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <MoreIcon className="h-4 w-4" />
            </button>

            {menuOpen ? (
              <div
                role="menu"
                className="absolute right-0 top-full z-20 mt-1 w-48 border border-edge bg-paper-raised py-1 shadow-none"
              >
                {canReply ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                    onClick={() => {
                      onReply(message);
                      setMenuOpen(false);
                    }}
                  >
                    <ReplyIcon className="h-3.5 w-3.5" />
                    Reply
                  </button>
                ) : null}
                {canThread && onOpenThread ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                    onClick={() => {
                      onOpenThread(message);
                      setMenuOpen(false);
                    }}
                  >
                    <ThreadIcon className="h-3.5 w-3.5" />
                    Reply in thread
                  </button>
                ) : null}
                {onStar ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                    onClick={() => {
                      setMenuOpen(false);
                      void onStar(message, !message.starred);
                    }}
                  >
                    <StarIcon
                      className={`h-3.5 w-3.5${message.starred ? " text-signal" : ""}`}
                    />
                    {message.starred ? "Remove from saved" : "Save message"}
                  </button>
                ) : null}
                {canPin && (onPin || onUnpin) ? (
                  pinned ? (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={pinBusy}
                      className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk disabled:opacity-50 max-md:min-h-11"
                      onClick={() => void unpin()}
                    >
                      <PinIcon className="h-3.5 w-3.5 text-signal" />
                      Unpin
                    </button>
                  ) : onPin ? (
                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={pinBusy}
                        className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk disabled:opacity-50 max-md:min-h-11"
                        onClick={() => setPinOpen((value) => !value)}
                        aria-expanded={pinOpen}
                      >
                        <PinIcon className="h-3.5 w-3.5" />
                        Pin to chat
                      </button>
                      {pinOpen ? (
                        <div
                          role="menu"
                          aria-label="Pin duration"
                          className="border-t border-rule bg-paper-sunk/50 py-1"
                        >
                          <p className="px-3 py-1 text-2xs font-semibold tracking-wide text-moss uppercase">
                            Pin for
                          </p>
                          {PIN_DURATIONS.map((option) => (
                            <button
                              key={option.seconds}
                              type="button"
                              role="menuitem"
                              disabled={pinBusy}
                              className="flex min-h-8 w-full items-center justify-between gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk disabled:opacity-50 max-md:min-h-10"
                              onClick={() => void pinFor(option.seconds)}
                            >
                              <span>{option.label}</span>
                              {"isDefault" in option && option.isDefault ? (
                                <span className="text-2xs text-moss">default</span>
                              ) : null}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null
                ) : null}
                {onRemind && !message.deleted ? (
                  <div className="relative">
                    <button
                      type="button"
                      role="menuitem"
                      className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                      onClick={() => setRemindOpen((value) => !value)}
                      aria-expanded={remindOpen}
                    >
                      <BellIcon className="h-3.5 w-3.5" />
                      Remind me
                    </button>
                    <ScheduleMenu
                      open={remindOpen}
                      onClose={() => setRemindOpen(false)}
                      label="Remind me"
                      align="right"
                      onPick={(at) => {
                        setMenuOpen(false);
                        void onRemind(message, at).catch((cause: unknown) => {
                          pushToast({
                            message:
                              cause instanceof Error
                                ? cause.message
                                : "The reminder was not created.",
                            tone: "error",
                          });
                        });
                      }}
                    />
                  </div>
                ) : null}
                {displayText ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                    onClick={copyText}
                  >
                    Copy text
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-ink hover:bg-paper-sunk max-md:min-h-11"
                    onClick={() => {
                      onEdit(message);
                      setMenuOpen(false);
                    }}
                  >
                    <PencilIcon className="h-3.5 w-3.5" />
                    Edit
                  </button>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="flex min-h-9 w-full items-center gap-2 px-3 text-left text-xs text-danger hover:bg-paper-sunk max-md:min-h-11"
                    onClick={() => {
                      setDeleteOpen(true);
                      setMenuOpen(false);
                    }}
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                    Delete
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-1 text-2xs text-danger">
          {error}
        </p>
      ) : null}
      {failed ? (
        <p className="mt-0.5 text-2xs leading-5 text-danger">
          {t(failedDetailKey ?? "message.sendError.generic")}
        </p>
      ) : null}
      {captionFailed ? (
        <p className="mt-0.5 text-2xs leading-5 text-danger">
          {t(captionDetailKey ?? "message.sendError.generic")}
        </p>
      ) : null}

      <ConfirmDialog
        open={revealConfirmOpen}
        onClose={() => setRevealConfirmOpen(false)}
        title="Reveal archived content?"
        description="This message was deleted or meant to be viewed once. Revealing keeps it visible in this conversation."
        confirmLabel="Reveal"
        tone="default"
        onConfirm={handleReveal}
      />

      <Modal
        open={deleteOpen}
        onClose={() => (deleting ? undefined : setDeleteOpen(false))}
        title="Delete message?"
        description="Deleting hides the message here. A copy stays on your server and can be revealed by the owner."
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => void handleDelete(false)}
            disabled={deleting !== null}
            className="w-full border border-edge px-3 py-3 text-left hover:bg-paper disabled:opacity-50"
          >
            <span className="block text-sm font-medium text-ink">
              {deleting === "me" ? "Deleting…" : "Delete for me"}
            </span>
            <span className="mt-0.5 block text-xs leading-5 text-moss">
              Hides it in ppipac. A copy stays on your server.
            </span>
          </button>

          {outgoing && capabilities.deletes ? (
            <button
              type="button"
              onClick={() => void handleDelete(true)}
              disabled={deleting !== null}
              className="w-full border border-danger/60 px-3 py-3 text-left hover:bg-[color-mix(in_srgb,var(--color-danger)_8%,transparent)] disabled:opacity-50"
            >
              <span className="block text-sm font-medium text-danger">
                {deleting === "everyone"
                  ? "Deleting for everyone…"
                  : "Delete for everyone"}
              </span>
              <span className="mt-0.5 block text-xs leading-5 text-moss">
                Also asks {SOURCE_LABELS[source]} to revoke it for other people. A
                copy stays on your server.
              </span>
            </button>
          ) : null}

          {error ? (
            <p role="alert" className="text-xs leading-5 text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Modal>
    </li>
  );
}
