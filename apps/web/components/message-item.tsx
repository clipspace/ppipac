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
  DoubleCheckIcon,
  EyeIcon,
  MoreIcon,
  PencilIcon,
  ReplyIcon,
  RetryIcon,
  StarIcon,
  ThreadIcon,
  TrashIcon,
} from "@/components/ui/icons";
import type { Capabilities, ChatSource } from "@/lib/beta";
import { messagePoll, messageThreadId, type BetaMessage } from "@/lib/beta";
import { SOURCE_LABELS } from "@/lib/capabilities";
import { formatFullTimestamp, formatTime, linkify, messageSnippet, splitMentions } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { captionRetryTarget } from "@/lib/media-group";
import { isOptimisticId } from "@/lib/message-store";
import { canRetryMessage } from "@/lib/send-resilience";
import { sendErrorTranslationKey } from "@/lib/send-error";
import { M3_MOTION } from "@/lib/m3";
import { usePreferences } from "@/lib/use-preferences";
import { usePresence } from "@/lib/use-presence";

interface MessageItemProps {
  message: Message;
  /** Linked caption half of a split media+caption send, when present. */
  captionMessage?: BetaMessage | null;
  chatTitle: string;
  senderLabel: string;
  replyMessage: Message | null;
  showDelivery: boolean;
  capabilities: Capabilities;
  source: ChatSource;
  currentUserId: string;
  accountBacked?: boolean;
  threadReplies?: number;
  onReply: (message: Message) => void;
  onEdit: (message: Message) => void;
  onDelete: (message: Message, forEveryone: boolean) => Promise<void>;
  onReveal: (message: Message) => Promise<void>;
  onRetry: (message: Message) => void;
  onUpdated: (message: Message) => void;
  onReact?: (message: Message, emoji: string) => Promise<void>;
  onStar?: (message: Message, starred: boolean) => Promise<void>;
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
  showDelivery,
  capabilities,
  source,
  currentUserId,
  accountBacked = false,
  threadReplies = 0,
  onReply,
  onEdit,
  onDelete,
  onReveal,
  onRetry,
  onUpdated,
  onReact,
  onStar,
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
  const menuPresence = usePresence(menuOpen, M3_MOTION.duration.short2);
  const [remindOpen, setRemindOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [revealConfirmOpen, setRevealConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState<"me" | "everyone" | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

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
      <li className="my-3 flex items-center gap-3 text-center text-label-small text-on-surface-variant">
        <span className="h-px flex-1 bg-outline-variant" aria-hidden="true" />
        <span className="max-w-[48ch]">
          {message.text ?? "System notice"}
          <span className="ml-2 text-on-surface-variant">{formatTime(message.timestamp)}</span>
        </span>
        <span className="h-px flex-1 bg-outline-variant" aria-hidden="true" />
      </li>
    );
  }

  const outgoing = message.direction === "outgoing";
  const hidden = message.deleted && !message.text && !message.media;
  const failed = message.status === "failed";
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
          ? "-mx-2 rounded-md bg-secondary-container px-2 ring-2 ring-primary transition-colors"
          : ""
      }`}
    >
      {message.reply_to ? (
        <div className="msg-quote mb-1 pl-2.5 text-label-small leading-5">
          <span className="font-medium text-on-surface">
            {replyMessage
              ? replyMessage.direction === "outgoing"
                ? "You"
                : chatTitle
              : "Earlier message"}
          </span>
          <span className="mx-1.5" aria-hidden="true">
            /
          </span>
          <span>
            {replyMessage
              ? messageSnippet(replyMessage)
              : "This reply points to a message outside the loaded history."}
          </span>
        </div>
      ) : null}

      {hidden ? (
        <div className="rounded-md bg-surface-container-low px-4 py-3">
          <p className="text-body-small text-on-surface-variant">Message deleted</p>
          <p className="mt-0.5 text-label-small text-on-surface-variant">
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
            <p className="my-1 border-l-2 border-outline-variant pl-2.5 text-body-medium text-on-surface-variant">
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
            const className = `reaction-chip m3-reaction-pop inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-label-medium ${
              canToggle ? "m3-state" : ""
            }${mine ? " ring-1 ring-current" : ""}`;
            const label = `${count} ${count === 1 ? "reaction" : "reactions"}${mine ? ", including you" : ""}`;
            const content = (
              <>
                <span aria-hidden="true">{emoji}</span>
                <span className="text-label-small">{count}</span>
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

      <div className="msg-foot mt-1 flex min-h-6 items-center gap-2 text-label-small">
        {message.deleted && !hidden ? (
          <span className="text-error">Deleted · revealed</span>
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
            <span className="inline-flex items-center gap-1 text-error">
              <AlertIcon className="h-3 w-3" />
              {STATUS_COPY.failed}
            </span>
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
            className="inline-flex min-h-6 items-center gap-1 text-error underline decoration-danger/50 underline-offset-2 hover:decoration-danger"
          >
            <RetryIcon className="h-3 w-3" />
            Retry
          </button>
        ) : null}

        {captionPending ? (
          <span className="inline-flex items-center gap-1 text-on-surface-variant">
            Caption {STATUS_COPY.pending.toLowerCase()}
          </span>
        ) : null}

        {captionFailed ? (
          <>
            <span className="inline-flex items-center gap-1 text-error">
              <AlertIcon className="h-3 w-3" />
              Caption {STATUS_COPY.failed.toLowerCase()}
            </span>
            {captionRetryable ? (
              <button
                type="button"
                onClick={() => caption && onRetry(caption)}
                className="inline-flex min-h-6 items-center gap-1 text-error underline decoration-danger/50 underline-offset-2 hover:decoration-danger"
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
            className="msg-inline-link inline-flex min-h-6 items-center gap-1 text-on-surface underline decoration-outline-variant underline-offset-2 hover:decoration-primary"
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
              className="grid h-10 w-10 place-items-center rounded-full text-on-surface-variant opacity-0 transition-opacity hover:text-on-surface focus-visible:opacity-100 group-hover/message:opacity-100 max-md:h-12 max-md:w-12 max-md:opacity-100"
              aria-label="Message actions"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <MoreIcon className="h-4 w-4" />
            </button>

            {menuPresence.mounted ? (
              <div
                role="menu"
                className={`m3-menu absolute right-0 top-full z-20 mt-1 w-52 py-2 ${
                  menuPresence.leaving ? "m3-leaving" : ""
                }`}
              >
                {canReply ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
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
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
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
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
                    onClick={() => {
                      setMenuOpen(false);
                      void onStar(message, !message.starred);
                    }}
                  >
                    <StarIcon
                      className={`h-3.5 w-3.5${message.starred ? " text-primary" : ""}`}
                    />
                    {message.starred ? "Remove from saved" : "Save message"}
                  </button>
                ) : null}
                {onRemind && !message.deleted ? (
                  <div className="relative">
                    <button
                      type="button"
                      role="menuitem"
                      className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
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
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
                    onClick={copyText}
                  >
                    Copy text
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    role="menuitem"
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-on-surface"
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
                    className="m3-state flex min-h-12 w-full items-center gap-3 px-3 text-left text-body-large text-error"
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
        <p role="alert" className="mt-1 text-label-small text-error">
          {error}
        </p>
      ) : null}
      {failed ? (
        <p className="mt-0.5 text-label-small text-error">
          {t(failedDetailKey ?? "message.sendError.generic")}
        </p>
      ) : null}
      {captionFailed ? (
        <p className="mt-0.5 text-label-small text-error">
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
            className="m3-state w-full rounded-md border border-outline-variant bg-surface px-4 py-3 text-left disabled:opacity-38"
          >
            <span className="block text-title-small text-on-surface">
              {deleting === "me" ? "Deleting…" : "Delete for me"}
            </span>
            <span className="mt-0.5 block text-body-small text-on-surface-variant">
              Hides it in ppipac. A copy stays on your server.
            </span>
          </button>

          {outgoing && capabilities.deletes ? (
            <button
              type="button"
              onClick={() => void handleDelete(true)}
              disabled={deleting !== null}
              className="m3-state w-full rounded-md border border-error bg-surface px-4 py-3 text-left disabled:opacity-38"
            >
              <span className="block text-title-small text-error">
                {deleting === "everyone"
                  ? "Deleting for everyone…"
                  : "Delete for everyone"}
              </span>
              <span className="mt-0.5 block text-body-small text-on-surface-variant">
                Also asks {SOURCE_LABELS[source]} to revoke it for other people. A
                copy stays on your server.
              </span>
            </button>
          ) : null}

          {error ? (
            <p role="alert" className="text-body-small text-error">
              {error}
            </p>
          ) : null}
        </div>
      </Modal>
    </li>
  );
}
