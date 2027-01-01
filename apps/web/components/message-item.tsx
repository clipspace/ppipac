"use client";

import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import type { Chat, Message } from "@ppipac/contracts";

import { LinkPreviewCard } from "@/components/link-preview-card";
import { MediaView } from "@/components/media-view";
import {
  MessageReadersSheet,
  canShowSeenBy,
  normalizeMessageReaders,
  seenBySummary,
} from "@/components/message-readers-sheet";
import { PollCard } from "@/components/poll-card";
import type { PollNameLookup } from "@/components/poll-voters";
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
  ImageIcon,
  LockIcon,
  MoreIcon,
  PencilIcon,
  PhoneIcon,
  PinIcon,
  ReplyIcon,
  RetryIcon,
  SettingsIcon,
  ShareIcon,
  StarIcon,
  ThreadIcon,
  TrashIcon,
  UsersIcon,
} from "@/components/ui/icons";
import { isApiError } from "@/lib/api";
import type { Capabilities, ChatSource } from "@/lib/beta";
import {
  isDispatchUncertain,
  isUnavailableViewOnceStub,
  mediaUnavailableText,
  messageMissingMedia,
  messagePoll,
  messageThreadId,
  type BetaMessage,
} from "@/lib/beta";
import { SOURCE_LABELS, supports } from "@/lib/capabilities";
import { isPlainEmojiOnlyMessage } from "@/lib/appearance-choices";
import {
  formatFullTimestamp,
  formatTime,
  linkify,
  messageKindLabel,
  splitMentions,
} from "@/lib/format";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { captionRetryTarget } from "@/lib/media-group";
import { isOptimisticId } from "@/lib/message-store";
import { previewUrlForCaption, previewUrlForMessage } from "@/lib/link-preview";
import {
  parseLegacyBlockquote,
  privateReplySnippetDisplay,
  viewOncePlaceholderKey,
} from "@/lib/private-reply";
import { ReplyKindIcon } from "@/components/reply-quote-bits";
import { resolveReplyQuote, type ReplyQuote } from "@/lib/reply-quote";
import { isOutboxPausedMessage, outboxWaitReason } from "@/lib/outbox";
import { isMessagePinnedAt, PIN_DURATIONS } from "@/lib/pinned";
import { canRetryMessage } from "@/lib/send-resilience";
import { sendErrorTranslationKey } from "@/lib/send-error";
import {
  resolveSystemMessage,
  type SystemNoticeIcon,
} from "@/lib/system-message";
import {
  buildMessageSharePayload,
  shareOrCopy,
  shareToastKey,
} from "@/lib/share";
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
  /** Show this bubble's timestamp (defaults to every bubble; groups stamp the last). */
  showTimestamp?: boolean;
  capabilities: Capabilities;
  source: ChatSource;
  currentUserId: string;
  accountBacked?: boolean;
  /** Chat the message lives in (poll voter avatars, reader sheet). */
  chatId?: string;
  /** Display-name lookup for poll voters and read receipts. */
  directory?: PollNameLookup | null;
  /** Direct chats never repeat sender names or a "Seen by" line. */
  directChat?: boolean;
  /** True only on the newest outgoing message that carries readers. */
  showSeenBy?: boolean;
  /** Chat-level muted/archived/snoozed/preview privacy gate. */
  linkPreviewsDisabled?: boolean;
  /** Chat kind enables the group-only private reply action. */
  chatKind?: Chat["kind"] | null;
  threadReplies?: number;
  onJumpToMessage?: (messageId: string) => void;
  /** Open a hydrated cross-chat quote in its source chat with ?message=. */
  onOpenQuotedMessage?: (
    chatId: string | null,
    messageId: string | null,
  ) => void;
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
  onReplyPrivately?: (message: Message, sender: string) => Promise<void> | void;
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

function quoteSnippetLabel(
  quote: ReplyQuote,
  t: (key: TranslationKey, params?: Record<string, string | number>) => string,
): string {
  if (quote.state === "unavailable") return t("message.replyOutsideHistory");
  if (quote.state === "loading") return "…";
  if (quote.snippetKind === "deleted") return t("message.messageDeleted");
  if (quote.snippetKind === "view_once") {
    return t(viewOncePlaceholderKey(quote.kind));
  }
  if (quote.snippetKind === "not_arrived") return t("reply.notArrived");
  if (quote.snippetKind === "text") return quote.snippet;
  const display = privateReplySnippetDisplay({
    deleted: quote.deleted,
    viewOnce: quote.viewOnce,
    kind: quote.kind,
    mediaKind: quote.mediaKind,
  });
  return "key" in display ? t(display.key, display.params) : display.text;
}

function SystemActivityGlyph({ icon }: { icon: SystemNoticeIcon }) {
  const className = "h-[14px] w-[14px] shrink-0";
  switch (icon) {
    case "users":
      return <UsersIcon className={className} />;
    case "edit":
      return <PencilIcon className={className} />;
    case "image":
      return <ImageIcon className={className} />;
    case "clock":
      return <ClockIcon className={className} />;
    case "pin":
      return <PinIcon className={className} />;
    case "sliders":
      return <SettingsIcon className={className} />;
    case "chat":
      return <ThreadIcon className={className} />;
    case "phone":
      return <PhoneIcon className={className} />;
  }
}

const MENU_ITEM_CLASS =
  "msg-menu-item flex min-h-11 w-full items-center gap-2.5 px-3 text-left text-meta leading-[18px] text-ink transition-colors hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none disabled:opacity-50";

function messageActionErrorKey(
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

function pinActionErrorKey(
  cause: unknown,
  fallback: TranslationKey,
): TranslationKey {
  if (isApiError(cause)) {
    if (cause.code === "pin_limit") return "chat.pinLimit";
    if (cause.kind === "gone") return "chat.pinGone";
    if (cause.code === "pin_forbidden") return "chat.pinForbidden";
    if (cause.kind === "forbidden") return "chat.pinForbidden";
    if (cause.kind === "unsupported") return "chat.pinUnsupported";
    if (cause.kind === "bad_request") return "chat.pinBadRequest";
  }
  return messageActionErrorKey(cause, fallback);
}

export function MessageItem({
  message,
  captionMessage = null,
  chatTitle,
  senderLabel,
  replyMessage,
  replyContextMessage = null,
  showDelivery,
  showTimestamp = true,
  capabilities,
  source,
  currentUserId,
  accountBacked = false,
  chatId,
  directory = null,
  directChat = false,
  showSeenBy = false,
  linkPreviewsDisabled = false,
  chatKind = null,
  threadReplies = 0,
  onJumpToMessage,
  onOpenQuotedMessage,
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
  onReplyPrivately,
  highlighted = false,
}: MessageItemProps) {
  const { pushToast } = useToast();
  const { t, locale } = useI18n();
  const preferences = usePreferences();
  const confirmReveal = preferences["archive.confirm_reveal"] !== false;
  const [menuOpen, setMenuOpen] = useState(false);
  const [remindOpen, setRemindOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [pinBusy, setPinBusy] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [revealConfirmOpen, setRevealConfirmOpen] = useState(false);
  const [readersOpen, setReadersOpen] = useState(false);
  const [deleting, setDeleting] = useState<"me" | "everyone" | null>(null);
  const [revealing, setRevealing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressOriginRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  function cancelLongPress() {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressOriginRef.current = null;
  }

  function beginLongPress(event: ReactPointerEvent<HTMLLIElement>) {
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        "a, input, textarea, select, [role='menu'], [role='dialog'], .msg-foot",
      )
    ) {
      return;
    }
    cancelLongPress();
    longPressFiredRef.current = false;
    longPressOriginRef.current = { x: event.clientX, y: event.clientY };
    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      longPressOriginRef.current = null;
      longPressFiredRef.current = true;
      setMenuOpen(true);
      if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(10);
      }
    }, 450);
  }

  function moveLongPress(event: ReactPointerEvent<HTMLLIElement>) {
    const origin = longPressOriginRef.current;
    if (!origin) return;
    if (Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) {
      cancelLongPress();
    }
  }

  useEffect(() => {
    if (!menuOpen) setPinOpen(false);
  }, [menuOpen]);

  useEffect(
    () => () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    },
    [],
  );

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
    const notice = resolveSystemMessage(message, t);
    if (notice.hidden) return null;
    return (
      <li
        id={`message-${message.id}`}
        data-message-id={message.id}
        role="status"
        aria-label={`${t("message.systemNotice")}: ${notice.text}`}
        className="msg-system-row my-0 flex min-w-0 items-center gap-2.5 px-6 py-2.5 text-center text-micro leading-[15.4px] text-moss"
      >
        <span className="h-px flex-1 bg-rule" aria-hidden="true" />
        <span
          dir="auto"
          className="inline-flex min-w-0 max-w-[48ch] items-center justify-center gap-1.5"
        >
          {notice.icon ? (
            <span className="inline-flex shrink-0" aria-hidden="true">
              <SystemActivityGlyph icon={notice.icon} />
            </span>
          ) : null}
          <span className="min-w-0 break-words [overflow-wrap:anywhere]">
            {notice.text}
            <span className="ms-2 whitespace-nowrap text-moss/80">
              {formatTime(message.timestamp)}
            </span>
          </span>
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
  const dispatchUncertain = isDispatchUncertain(message);
  const caption = captionMessage;
  const captionFailed = caption?.status === "failed";
  const captionPending = caption?.status === "pending";
  const failedDetailKey = sendErrorTranslationKey(message);
  const captionDetailKey = caption
    ? sendErrorTranslationKey(caption)
    : null;
  const displayText = caption ? caption.text : message.text;
  const legacyBlockquote =
    message.deleted || message.view_once
      ? null
      : parseLegacyBlockquote(displayText);
  const renderedText = legacyBlockquote
    ? legacyBlockquote.body || null
    : displayText;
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
  const privateReplySender = message.sender_id?.trim() ?? "";
  const canPrivateReply =
    Boolean(onReplyPrivately) &&
    chatKind === "group" &&
    supports(capabilities, "private_reply") &&
    source === "whatsapp" &&
    !message.deleted &&
    message.direction === "incoming" &&
    privateReplySender !== "" &&
    privateReplySender !== currentUserId &&
    /@(s\.whatsapp\.net|lid|hosted\.lid|hosted|c\.us)$/i.test(
      privateReplySender,
    );
  const canPin =
    supports(capabilities, "pin") &&
    !message.deleted &&
    !isOptimisticId(message.id);
  const pinned = isMessagePinnedAt(message);
  const betaMessage = message as BetaMessage;
  const readers = normalizeMessageReaders(betaMessage.reads, [
    currentUserId,
    message.sender_id,
  ]);
  const seenByLine =
    outgoing && !directChat && canShowSeenBy(message.status)
      ? seenBySummary(betaMessage.reads, {
          directory,
          selfIds: [currentUserId, message.sender_id],
          t,
        })
      : null;
  const disappearing = Boolean(
    message.raw_metadata &&
      (message.raw_metadata.expires_at ||
        message.raw_metadata.disappearing === true ||
        message.raw_metadata.ephemeral === true),
  );
  const bareEmoji =
    !message.deleted &&
    !message.media &&
    !poll &&
    isPlainEmojiOnlyMessage(message);
  const missingMedia = messageMissingMedia(message);
  const viewOnceStub = isUnavailableViewOnceStub(message);
  const unavailableCopy =
    (missingMedia || viewOnceStub) && !message.media
      ? mediaUnavailableText(
          message.kind,
          message.raw_metadata as Record<string, unknown> | null,
          {
            viewOnce: Boolean(message.view_once) || viewOnceStub,
            locale,
          },
        )
      : null;
  const previewUrl =
    previewUrlForMessage(message, {
      disabled: linkPreviewsDisabled,
      hidden,
    }) ??
    previewUrlForCaption(message, caption, {
      disabled: linkPreviewsDisabled,
      hidden,
    });
  const sharePayload = buildMessageSharePayload({
    messageId: message.id,
    chatId: chatId ?? message.chat_id,
    chatTitle,
    senderLabel,
    text: displayText,
    kind: message.kind,
    mediaKind: message.media?.kind ?? null,
    mediaLabel: message.media ? messageKindLabel(message.kind) : null,
    poll,
  });
  const canShare =
    !hidden &&
    !isOptimisticId(message.id) &&
    Boolean(sharePayload.text || sharePayload.url);

  async function pinFor(durationSeconds: number) {
    if (!onPin || pinBusy) return;
    setPinBusy(true);
    setError(null);
    setPinOpen(false);
    setMenuOpen(false);
    try {
      await onPin(message, durationSeconds);
    } catch (cause) {
      setError(t(pinActionErrorKey(cause, "chat.pinFailed")));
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
      setError(t(pinActionErrorKey(cause, "chat.pinUnpinFailed")));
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

  async function shareMessage() {
    setMenuOpen(false);
    const result = await shareOrCopy(sharePayload);
    const key = shareToastKey(result);
    if (key) {
      pushToast({
        message: t(key),
        tone: result === "copied" ? "success" : "error",
      });
    }
  }

  async function handleDelete(forEveryone: boolean) {
    setDeleting(forEveryone ? "everyone" : "me");
    setError(null);
    try {
      await onDelete(message, forEveryone);
      setDeleteOpen(false);
    } catch (cause) {
      setError(t(messageActionErrorKey(cause, "chat.action.deleteFailed")));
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
      setError(t(messageActionErrorKey(cause, "chat.action.revealFailed")));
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

  function requestReveal() {
    if (confirmReveal) {
      setRevealConfirmOpen(true);
      return;
    }
    void handleReveal();
  }

  const quoteBackground = outgoing
    ? "color-mix(in srgb, var(--color-bubble-out) 90%, var(--color-bubble-out-ink))"
    : "color-mix(in srgb, var(--color-bubble-in) 90%, var(--color-bubble-in-ink))";

  const quoteAuthor = replyQuote
    ? replyQuote.author === "Earlier message"
      ? t("message.earlierMessage")
      : replyQuote.author === "You"
        ? t("chat.you")
        : replyQuote.author ||
          (replyQuote.privateReply
            ? t("privateReply.unknownSender")
            : "")
    : "";
  const quoteHeading = replyQuote
    ? replyQuote.groupTitle
      ? t("privateReply.senderGroup", {
          sender: quoteAuthor || t("privateReply.unknownSender"),
          group: replyQuote.groupTitle,
        })
      : quoteAuthor
    : "";
  const quoteSnippetText = replyQuote
    ? quoteSnippetLabel(replyQuote, t)
    : "";
  const quoteTargetMessageId = replyQuote
    ? replyQuote.sourceMessageId ?? replyQuote.targetId ?? null
    : null;
  const quoteOnClick = replyQuote
    ? replyQuote.crossChat
      ? onOpenQuotedMessage
        ? () =>
            onOpenQuotedMessage(
              replyQuote.sourceChatId ?? replyQuote.targetChatId ?? null,
              quoteTargetMessageId,
            )
        : null
      : replyQuote.targetId && onJumpToMessage
        ? () => {
            if (replyQuote.targetId) onJumpToMessage(replyQuote.targetId);
          }
        : null
    : null;
  const quoteAria = replyQuote
    ? replyQuote.privateReply && replyQuote.groupTitle
      ? t("privateReply.jumpA11y", { group: replyQuote.groupTitle })
      : `${t("message.jumpToReplied")}: ${quoteSnippetText}`
    : "";
  const quoteContent = replyQuote ? (
    <>
      <span className="flex min-w-0 items-center gap-1.5 text-micro leading-[15.4px]">
        {replyQuote.privateReply ? (
          <LockIcon
            className="h-3 w-3 shrink-0 opacity-80"
            aria-hidden="true"
          />
        ) : null}
        {quoteHeading ? (
          <span className="truncate font-semibold" dir="auto">
            {quoteHeading}
          </span>
        ) : null}
        {replyQuote.timestamp ? (
          <time className="shrink-0 opacity-70" dateTime={replyQuote.timestamp}>
            {formatTime(replyQuote.timestamp)}
          </time>
        ) : null}
      </span>
      <span className="flex min-w-0 items-start gap-1 text-micro leading-[15.4px] opacity-85">
        <ReplyKindIcon
          kind={replyQuote.kind}
          mediaKind={replyQuote.mediaKind}
          viewOnce={replyQuote.viewOnce}
          className="mt-[2px] h-3 w-3 shrink-0"
        />
        <span className="line-clamp-2 block min-w-0 break-words" dir="auto">
          {quoteSnippetText}
        </span>
      </span>
    </>
  ) : null;

  const quoteClass =
    "msg-quote mb-0.5 block w-full max-w-full rounded-[8px] border-s-2 border-signal ps-2 pe-2 py-1 text-start text-inherit";

  const quoteNode = replyQuote ? (
    quoteOnClick ? (
      <button
        type="button"
        onClick={quoteOnClick}
        style={{ backgroundColor: quoteBackground }}
        className={`${quoteClass} transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-paper)]`}
        aria-label={quoteAria}
      >
        {quoteContent}
      </button>
    ) : (
      <div
        style={{ backgroundColor: quoteBackground }}
        className={quoteClass}
      >
        {quoteContent}
      </div>
    )
  ) : null;

  const legacyQuoteNode = legacyBlockquote ? (
    <blockquote
      dir="auto"
      style={{ backgroundColor: quoteBackground }}
      className="msg-quote msg-blockquote mb-0.5 block w-full max-w-full rounded-[8px] border-s-2 border-signal ps-2 pe-2 py-1 text-inherit"
    >
      {legacyBlockquote.sender ? (
        <span className="flex min-w-0 items-center gap-1.5 text-micro leading-[15.4px]">
          <span className="truncate font-semibold">
            {legacyBlockquote.sender}
          </span>
        </span>
      ) : null}
      <span className="block whitespace-pre-wrap break-words text-micro leading-[15.4px] opacity-85">
        {legacyBlockquote.lines.join("\n")}
      </span>
    </blockquote>
  ) : null;

  const hasReactions = message.reactions.length > 0;
  const bubbleStyle: CSSProperties = {
    borderRadius: "var(--bubble-radius, 16px)",
    marginBlock: 0,
  };
  if (message.media && !displayText && !poll && !hidden) {
    bubbleStyle.padding = "4px";
  }
  if (hasReactions) {
    const basePadding =
      message.media && !displayText && !poll && !hidden
        ? "4px"
        : "var(--bubble-pad-bottom, 8px)";
    bubbleStyle.paddingBottom = `calc(${basePadding} + 12px)`;
  }

  const hasMetaContent =
    pinned ||
    Boolean(message.edited_at || caption?.edited_at) ||
    Boolean(message.deleted && !hidden) ||
    disappearing ||
    (outgoing && showDelivery) ||
    captionPending ||
    captionFailed ||
    showTimestamp;

  const deliveryStatusNode =
    outgoing && showDelivery ? (
      failed ? (
        <span className="inline-flex items-center gap-1 text-danger">
          <span className="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true" />
          {t("message.notSent")}
        </span>
      ) : pausedOutbox ? (
        <span
          className="inline-flex items-center"
          title="Unlock the vault or sign in again to send"
          aria-label="Paused · unlock or sign in"
        >
          <ClockIcon className="h-3 w-3" />
        </span>
      ) : waitReason ? (
        <span className="inline-flex items-center gap-0.5">
          <span
            className="inline-flex items-center"
            title={
              waitReason === "connection"
                ? t("outbox.sendsOnlineHint")
                : t("outbox.willRetryHint")
            }
            aria-label={
              waitReason === "connection"
                ? t("outbox.sendsOnline")
                : t("outbox.willRetry")
            }
          >
            <ClockIcon className="h-3 w-3" />
          </span>
          <button
            type="button"
            onClick={() => onRetry(message)}
            title="Send now"
            aria-label="Send now"
            className="-mx-2 -my-2 inline-grid h-11 w-11 place-items-center rounded-[8px] text-inherit transition-opacity hover:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          >
            <RetryIcon className="h-3.5 w-3.5" />
          </button>
        </span>
      ) : (
        (() => {
          const settled = message.status === "sent" || message.status === "delivered" || message.status === "read";
          const tick = (
            <span className="inline-flex items-center" title={formatFullTimestamp(message.timestamp)}>
              {message.status === "read" || message.status === "delivered" ? (
                <DoubleCheckIcon className="h-3.5 w-3.5" />
              ) : (
                <CheckIcon className="h-3.5 w-3.5" />
              )}
              <span className="sr-only">
                {STATUS_COPY[message.status]}
                {dispatchUncertain && message.status === "pending"
                  ? ` · ${t("message.sendError.unconfirmed")}`
                  : ""}
              </span>
            </span>
          );
          if (!settled) {
            return (
              <span
                className="inline-flex items-center"
                title={
                  dispatchUncertain
                    ? t("message.sendError.unconfirmed")
                    : undefined
                }
              >
                <ClockIcon className="h-3 w-3" />
                <span className="sr-only">
                  {STATUS_COPY[message.status]}
                  {dispatchUncertain
                    ? ` · ${t("message.sendError.unconfirmed")}`
                    : ""}
                </span>
              </span>
            );
          }
          return readers.length > 0 ? (
            <button
              type="button"
              onClick={() => setReadersOpen(true)}
              aria-label={seenByLine ?? STATUS_COPY[message.status]}
              className="-mx-1 -my-2 inline-grid h-11 min-w-6 place-items-center rounded-[8px] px-1 text-inherit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
            >
              {tick}
            </button>
          ) : (
            tick
          );
        })()
      )
    ) : null;

  const metaNode = hasMetaContent ? (
    <div className="msg-meta ml-auto flex max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-0.5 text-micro leading-[15.4px] tabular-nums text-moss">
      {pinned ? (
        <PinIcon
          className="h-3 w-3 shrink-0"
          aria-label={t("chat.pinnedIndicator")}
        />
      ) : null}
      {message.deleted && !hidden ? (
        <span className="text-danger">Deleted · revealed</span>
      ) : null}
      {message.edited_at || caption?.edited_at ? (
        <span>{t("message.edited")}</span>
      ) : null}
      {disappearing ? (
        <span title="The bridge reports a disappearing-message timer">
          Disappearing
        </span>
      ) : null}
      {captionPending ? (
        <span
          className="inline-flex items-center"
          title="Caption Sending"
          aria-label="Caption Sending"
        >
          <ClockIcon className="h-3 w-3" />
        </span>
      ) : null}
      {captionFailed ? (
        <>
          <span className="inline-flex items-center gap-1 text-danger">
            <span className="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true" />
            Caption {STATUS_COPY.failed.toLowerCase()}
          </span>
          {captionRetryable ? (
            <button
              type="button"
              onClick={() => caption && onRetry(caption)}
              className="-my-2 inline-flex min-h-11 items-center gap-1 px-1 text-danger underline decoration-danger/50 underline-offset-2 hover:decoration-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              {t("common.tryAgain")}
            </button>
          ) : null}
        </>
      ) : null}
      {showTimestamp ? (
        <time dateTime={message.timestamp}>{formatTime(message.timestamp)}</time>
      ) : null}
      {deliveryStatusNode}
    </div>
  ) : null;

  const textBody = renderedText ? (
    <div
      className="message-body min-w-0 max-w-full text-inherit"
      style={{ lineHeight: "20px" }}
    >
      {linkify(renderedText).map((part, index) =>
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
              <span key={`mention-${index}-${pieceIndex}`} className="mention">
                {piece.value}
              </span>
            ) : (
              <span key={`text-${index}-${pieceIndex}`}>{piece.value}</span>
            ),
          )
        ),
      )}
    </div>
  ) : null;

  const threadLink =
    supports(capabilities, "threads") &&
    Boolean(threadId) &&
    onOpenThread &&
    !message.deleted ? (
      <button
        type="button"
        onClick={() => onOpenThread(message)}
        className="msg-inline-link -my-1.5 inline-flex min-h-11 items-center gap-1 text-left text-micro font-medium leading-[15.4px] underline decoration-current/40 underline-offset-2 opacity-80 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
      >
        <ThreadIcon className="h-3.5 w-3.5 shrink-0" />
        {threadReplies > 0
          ? threadReplies === 1
            ? t("message.replyCountOne", { count: threadReplies })
            : t("message.replyCountOther", { count: threadReplies })
          : t("message.openThread")}
      </button>
    ) : null;

  const canInlineMeta =
    Boolean(displayText) &&
    Boolean(metaNode) &&
    !message.media &&
    !missingMedia &&
    !poll &&
    !hidden &&
    !previewUrl &&
    !quoteNode &&
    !legacyQuoteNode &&
    !threadLink &&
    !bareEmoji &&
    message.status !== "failed" &&
    !message.deleted;

  const bubbleClasses = [
    "msg-group relative flex min-w-14 max-w-full flex-col gap-[3px] px-3 py-1.5",
    outgoing
      ? "msg-group-out ml-auto border-l-2 border-edge bg-wash"
      : "msg-group-in mr-auto",
    poll ? "w-full" : "w-fit",
    bareEmoji ? "msg-emoji-only" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <li
      id={`message-${message.id}`}
      data-message-id={message.id}
      onContextMenu={(event) => {
        event.preventDefault();
        cancelLongPress();
        setMenuOpen(true);
      }}
      onClickCapture={(event) => {
        if (!longPressFiredRef.current) return;
        longPressFiredRef.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}
      onPointerDown={beginLongPress}
      onPointerMove={moveLongPress}
      onPointerUp={cancelLongPress}
      onPointerCancel={cancelLongPress}
      onPointerLeave={cancelLongPress}
      className={`msg-group-row group/message relative w-full scroll-mt-24 py-[1px] ${
        highlighted
          ? "rounded-[var(--bubble-radius)] bg-signal/10 px-1 ring-1 ring-signal/40 transition-colors"
          : ""
      }`}
    >
      <div className={bubbleClasses} style={bubbleStyle}>
        {quoteNode}
        {legacyQuoteNode}

        {hidden ? (
          <div className="flex flex-col gap-1.5 py-0.5">
            <p className="text-meta leading-[18px] text-inherit opacity-80">
              Message deleted
            </p>
            <p className="text-micro leading-[15.4px] text-inherit opacity-70">
              {message.deleted_reason === "deleted_for_everyone"
                ? "Deleted for everyone. A copy stays on your server."
                : "Hidden here. A copy stays on your server."}
            </p>
            <button
              type="button"
              onClick={requestReveal}
              disabled={revealing}
              className="-mx-1 -my-1 inline-flex min-h-11 items-center gap-1.5 self-start rounded-[12px] px-1 text-meta font-medium text-inherit transition-opacity hover:opacity-75 disabled:opacity-45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
            >
              <EyeIcon className="h-3.5 w-3.5" />
              {revealing ? "Revealing…" : "Reveal archived message"}
            </button>
          </div>
        ) : (
          <>
            {message.media ? (
              <div className="min-w-0 max-w-full">
                <MediaView
                  message={message}
                  senderLabel={senderLabel}
                  onUpdated={onUpdated}
                />
              </div>
            ) : isOptimisticId(message.id) &&
              ["image", "video", "audio", "document", "sticker"].includes(
                message.kind,
              ) ? (
              <p className="text-meta text-inherit opacity-75">
                {messageKindLabel(message.kind)}
              </p>
            ) : unavailableCopy ? (
              <div className="flex min-w-[190px] max-w-full items-center gap-2.5 px-0.5 py-1">
                <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[9px] bg-[color-mix(in_srgb,currentColor_10%,transparent)]">
                  <AlertIcon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-meta font-medium leading-[18px]">
                    {unavailableCopy.title}
                  </span>
                  <span className="block text-micro leading-[15.4px] opacity-75">
                    {unavailableCopy.detail}
                  </span>
                </span>
              </div>
            ) : null}

            {poll ? (
              <PollCard
                poll={poll}
                message={message}
                chatTitle={chatTitle}
                senderLabel={senderLabel}
                source={source}
                capabilities={capabilities}
                currentUserId={currentUserId}
                accountBacked={accountBacked}
                canClose={outgoing && Boolean(onClosePoll)}
                disabled={message.status === "pending" || !onVotePoll || !onClosePoll}
                directory={directory}
                chatId={chatId ?? message.chat_id}
                onVote={(optionIds) =>
                  onVotePoll
                    ? onVotePoll(message, optionIds)
                    : Promise.resolve()
                }
                onClosePoll={() =>
                  onClosePoll ? onClosePoll(message) : Promise.resolve()
                }
              />
            ) : null}

            {!poll && (message.kind as string) === "poll" ? (
              <p className="my-1 border-l-2 border-signal px-2 py-0.5 text-meta leading-[18px] text-inherit opacity-80">
                Poll details are not available in this message payload.
              </p>
            ) : null}

            {canInlineMeta ? (
              <div className="flex min-w-0 max-w-full flex-wrap items-end gap-x-1.5 gap-y-0.5">
                {textBody}
                {metaNode}
              </div>
            ) : (
              <>
                {textBody}
                {previewUrl ? (
                  <LinkPreviewCard url={previewUrl} disabled={linkPreviewsDisabled} />
                ) : null}
                {threadLink}
              </>
            )}
          </>
        )}

        {!canInlineMeta ? metaNode : null}

        {failed ? (
          <p className="mt-0.5 text-right text-micro leading-[15.4px] text-danger">
            {t(failedDetailKey ?? "message.sendError.generic")}
          </p>
        ) : null}
        {captionFailed ? (
          <p className="mt-0.5 text-right text-micro leading-[15.4px] text-danger">
            {t(captionDetailKey ?? "message.sendError.generic")}
          </p>
        ) : null}
      </div>

      {hasReactions ? (
        <div
          className={`relative z-[1] -mt-3 flex flex-wrap gap-1 pb-1 ${
            outgoing ? "justify-end" : "justify-start"
          }`}
        >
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
            const className = [
              "reaction-chip relative inline-flex min-h-[26px] items-center gap-[3px] rounded-[12px] border px-[7px] py-[3px] text-[13px] leading-none transition-[opacity,transform] duration-150",
              "after:absolute after:-inset-y-2 after:inset-x-0 after:content-['']",
              mine
                ? "border-signal bg-chip text-chip-ink"
                : "border-transparent bg-chip text-chip-ink",
              canToggle
                ? "hover:opacity-80 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                : "",
            ]
              .filter(Boolean)
              .join(" ");
            const label = `${count} ${count === 1 ? "reaction" : "reactions"}${mine ? ", including you" : ""}`;
            const content = (
              <>
                <span aria-hidden="true">{emoji}</span>
                <span className="text-micro tabular-nums">{count}</span>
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
                      message: t(
                        messageActionErrorKey(cause, "chat.action.reactFailed"),
                      ),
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

      {outgoing && showSeenBy && seenByLine ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setReadersOpen(true)}
            disabled={readers.length === 0}
            aria-label={seenByLine}
            className="-mt-1 inline-flex min-h-11 items-center gap-1 px-1 text-micro leading-[15.4px] text-moss transition-opacity hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal"
          >
            {seenByLine}
          </button>
        </div>
      ) : null}

      <div
        className={`msg-foot absolute right-1 top-0 z-20 flex items-center justify-end gap-0.5 text-moss transition-opacity focus-within:pointer-events-auto focus-within:opacity-100 group-hover/message:pointer-events-auto group-hover/message:opacity-100 ${
          menuOpen
            ? "is-open pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0"
        }`}
      >
        <div className="ml-auto flex items-center gap-0.5 rounded-full border border-rule/60 bg-paper/90 px-0.5 shadow-[var(--shadow-card)] backdrop-blur-sm">
          {capabilities.reactions && onReact && !message.deleted ? (
            <ReactionPicker onReact={(emoji) => onReact(message, emoji)} />
          ) : null}

          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              className={`grid h-8 w-8 place-items-center rounded-[12px] text-moss transition-[opacity,background-color,color] hover:bg-paper-sunk hover:text-ink focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal group-hover/message:opacity-100 max-md:h-11 max-md:w-11 ${
                menuOpen ? "opacity-100" : "opacity-0"
              }`}
              aria-label="Message actions"
              aria-expanded={menuOpen}
              aria-haspopup="menu"
            >
              <MoreIcon className="h-4 w-4" />
            </button>

            {menuOpen ? (
              <div
                role="menu"
                className="msg-action-menu absolute right-0 top-full z-30 mt-1 w-52 overflow-hidden rounded-[12px] border border-edge bg-paper-raised py-1 shadow-[var(--shadow-card)]"
              >
                {canReply ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      onReply(message);
                      setMenuOpen(false);
                    }}
                  >
                    <ReplyIcon className="h-4 w-4 shrink-0" />
                    Reply
                  </button>
                ) : null}
                {canPrivateReply ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      setMenuOpen(false);
                      void onReplyPrivately?.(message, senderLabel);
                    }}
                  >
                    <ReplyIcon className="h-4 w-4 shrink-0" />
                    {t("chat.replyPrivately")}
                  </button>
                ) : null}
                {canThread && onOpenThread ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      onOpenThread(message);
                      setMenuOpen(false);
                    }}
                  >
                    <ThreadIcon className="h-4 w-4 shrink-0" />
                    Reply in thread
                  </button>
                ) : null}
                {onStar ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      setMenuOpen(false);
                      void onStar(message, !message.starred);
                    }}
                  >
                    <StarIcon
                      className={`h-4 w-4 shrink-0${message.starred ? " text-signal" : ""}`}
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
                      className={MENU_ITEM_CLASS}
                      onClick={() => void unpin()}
                    >
                      <PinIcon className="h-4 w-4 shrink-0 text-signal" />
                      Unpin
                    </button>
                  ) : onPin ? (
                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        disabled={pinBusy}
                        className={MENU_ITEM_CLASS}
                        onClick={() => setPinOpen((value) => !value)}
                        aria-expanded={pinOpen}
                      >
                        <PinIcon className="h-4 w-4 shrink-0" />
                        Pin to chat
                      </button>
                      {pinOpen ? (
                        <div
                          role="menu"
                          aria-label="Pin duration"
                          className="border-t border-rule bg-paper-sunk/50 py-1"
                        >
                          <p className="px-3 py-1 text-micro font-medium text-moss">
                            Pin for
                          </p>
                          {PIN_DURATIONS.map((option) => (
                            <button
                              key={option.seconds}
                              type="button"
                              role="menuitem"
                              disabled={pinBusy}
                              className="flex min-h-10 w-full items-center justify-between gap-2 px-3 text-left text-meta text-ink transition-colors hover:bg-paper-sunk focus-visible:bg-paper-sunk focus-visible:outline-none disabled:opacity-50 max-md:min-h-11"
                              onClick={() => void pinFor(option.seconds)}
                            >
                              <span>{option.label}</span>
                              {"isDefault" in option && option.isDefault ? (
                                <span className="text-micro text-moss">default</span>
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
                      className={MENU_ITEM_CLASS}
                      onClick={() => setRemindOpen((value) => !value)}
                      aria-expanded={remindOpen}
                    >
                      <BellIcon className="h-4 w-4 shrink-0" />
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
                            message: t(
                              messageActionErrorKey(cause, "chat.reminderFailed"),
                            ),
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
                    className={MENU_ITEM_CLASS}
                    onClick={copyText}
                  >
                    Copy text
                  </button>
                ) : null}
                {canShare ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => void shareMessage()}
                    aria-label={t("share.message")}
                    title={t("share.message")}
                  >
                    <ShareIcon className="h-4 w-4 shrink-0" />
                    {t("share.message")}
                  </button>
                ) : null}
                {canEdit ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={MENU_ITEM_CLASS}
                    onClick={() => {
                      onEdit(message);
                      setMenuOpen(false);
                    }}
                  >
                    <PencilIcon className="h-4 w-4 shrink-0" />
                    Edit
                  </button>
                ) : null}
                {canDelete ? (
                  <button
                    type="button"
                    role="menuitem"
                    className={`${MENU_ITEM_CLASS} text-danger`}
                    onClick={() => {
                      setDeleteOpen(true);
                      setMenuOpen(false);
                    }}
                  >
                    <TrashIcon className="h-4 w-4 shrink-0" />
                    Delete
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {error ? (
        <p role="alert" className="mt-1 px-1 text-micro leading-[15.4px] text-danger">
          {error}
        </p>
      ) : null}

      <MessageReadersSheet
        open={readersOpen}
        onClose={() => setReadersOpen(false)}
        message={message}
        chatId={chatId ?? message.chat_id}
        source={source}
        directory={directory}
        selfIds={[currentUserId]}
      />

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
            className="w-full rounded-[12px] border border-edge bg-transparent px-3 py-3 text-left transition-colors hover:bg-paper-sunk disabled:opacity-50"
          >
            <span className="block text-message font-medium leading-[21px] text-ink">
              {deleting === "me" ? "Deleting…" : "Delete for me"}
            </span>
            <span className="mt-0.5 block text-meta leading-[18px] text-moss">
              Hides it in ppipac. A copy stays on your server.
            </span>
          </button>

          {outgoing && capabilities.deletes ? (
            <button
              type="button"
              onClick={() => void handleDelete(true)}
              disabled={deleting !== null}
              className="w-full rounded-[12px] border border-danger/60 bg-transparent px-3 py-3 text-left transition-colors hover:bg-[var(--color-danger-bg)] disabled:opacity-50"
            >
              <span className="block text-message font-medium leading-[21px] text-danger">
                {deleting === "everyone"
                  ? "Deleting for everyone…"
                  : "Delete for everyone"}
              </span>
              <span className="mt-0.5 block text-meta leading-[18px] text-moss">
                Also asks {SOURCE_LABELS[source]} to revoke it for other people. A
                copy stays on your server.
              </span>
            </button>
          ) : null}

          {error ? (
            <p role="alert" className="text-meta leading-[18px] text-danger">
              {error}
            </p>
          ) : null}
        </div>
      </Modal>
    </li>
  );
}
