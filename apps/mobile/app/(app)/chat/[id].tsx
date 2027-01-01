import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import {
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
  useRouter,
} from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  FlashList,
  type FlashListRef,
  type ViewToken,
} from "@shopify/flash-list";
import Animated, {
  FadeIn,
  FadeInDown,
  FadeOutDown,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type {
  ChatParticipant,
  Contact,
  MessagePage,
  PinnedMessageSummary,
} from "@ppipac/contracts";
import * as Clipboard from "expo-clipboard";

import { Composer, type ComposerLocalMedia } from "@/components/composer";
import { ChatWallpaper } from "@/components/chat-wallpaper";
import { ContactProfileSheet } from "@/components/contact-profile-sheet";
import { DetailsSheet } from "@/components/details-sheet";
import { ChatAvatar } from "@/components/chat-avatar";
import { MessageActionsSheet } from "@/components/message-actions-sheet";
import { PinDurationSheet } from "@/components/pin-duration-sheet";
import { AlbumRow, MessageRow } from "@/components/message-row";
import { PollComposer } from "@/components/poll-composer";
import { ScheduleSheet } from "@/components/schedule-sheet";
import { SeenBySheet } from "@/components/seen-by-sheet";
import { ReactionsSheet } from "@/components/reactions-sheet";
import { latestSeenByMessageId } from "@/lib/seen-by";
import { chatAllowsLinkPreviews } from "@/lib/link-preview";
import { TabSwipe } from "@/components/tab-swipe";
import { openChat } from "@/lib/chat-nav";
import {
  buildChatDeepLink,
  buildMessageSharePayload,
  buildPollSharePayload,
  shareMediaWithFallback,
  shareText,
} from "@/lib/share";
import { ThreadSheet } from "@/components/thread-sheet";
import { OfflineBanner } from "@/components/offline-banner";
import { TypingIndicator } from "@/components/typing-indicator";
import { VideoVisibilityProvider } from "@/components/video-visibility";
import { Icon } from "@/components/ui/icons";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError, isUnsupported } from "@/lib/api";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import {
  buildContactDirectory,
  resolveChatTitle,
  validPhoneNumber,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { mergeReactionEcho, rollbackOwnReaction } from "@/lib/reaction-feedback";
import {
  activePins,
  clampPinIndex,
  isMessagePinned,
  isPinActive,
  pinAuthorName,
  pinErrorMessage,
  pinSnippet,
  pinnedSummaryForMessage,
  removePinnedSummary,
  stepPinIndex,
  upsertPinnedSummary,
} from "@/lib/pinned-message";
import { ReactionToggleMachine, type ReactionStep } from "@/lib/reaction-toggle";
import {
  DOCK_CAPSULE,
  dockCapsuleBottomOffset,
  isClipPalChat,
} from "@/lib/app-dock";
import { useAuth } from "@/lib/auth";
import {
  accountForChat,
  applyPollVote,
  canCreateNativePoll,
  canCreatePollInChat,
  capabilitiesForChat,
  groupSelfIds,
  normalizeChat,
  sourceLabel,
  supports,
  threadReplies,
} from "@/lib/beta";
import {
  anchorDisabledAtTail,
  listBottomInset,
  nextTailPin,
  planQuoteJump,
  quoteHighlightTiming,
  REPLY_BANNER_HEIGHT,
  shouldFollowTail,
  tailPinActive,
  type TailPinEvent,
} from "@/lib/chat-scroll";
import {
  buildConversationItems,
  isNearInvertedTop,
  messageMap,
  planOlderPageLoad,
  type ConversationItem,
} from "@/lib/conversation";
import {
  captionRetryTarget,
  findMediaForCaption,
  groupedMediaForDisplay,
  isLinkedCaptionMessage,
  isReservedClientId,
} from "@/lib/media-group";
import { tapLight, tapMedium } from "@/lib/haptics";
import { motion } from "@/lib/motion";
import {
  applyMessageToChats,
  canonicalHealSignature,
  canRetryMessage,
  createClientId,
  dedupeMessages,
  insertMessage,
  isHeadStale,
  mergeMessages,
  messageClientId,
  messageKey,
  patchMessage,
  patchMessageInPlace,
  preserveOptimisticOnPage,
  readMessagePages,
  replaceOptimistic,
  sortChats,
  sortNewestFirst,
  tombstoneFailedMessage,
  type MessagePages,
} from "@/lib/message-cache";
import { RetryLatch, retryLatchKey, runLatchedRetry } from "@/lib/retry-latch";
import { findDuplicateOutgoingSend } from "@/lib/send-dedupe";
import {
  optimisticMessageKind,
  type OptimisticMediaHint,
} from "@/lib/optimistic-message";
import {
  invalidateChatMedia,
  queryClient,
  queryKeys,
  useCachedData,
} from "@/lib/query";
import {
  createEntranceState,
  MESSAGE_ENTRANCE_CLEAR_MS,
  planMessageEntrance,
  type MessageEntranceState,
} from "@/lib/message-entrance";
import { setActiveChatForNotifications } from "@/lib/push";
import {
  appendSentNotificationForMessage,
  clearChatNotification,
} from "@/lib/notification-thread";
import { useAccounts, useSources } from "@/lib/use-beta";
import { useOffline } from "@/lib/use-offline";
import { offlineCopy, isOfflineNotice } from "@/lib/offline";
import { sendErrorDetail } from "@/lib/send-error";
import {
  decodeOutboxLocalMediaMarker,
  encodeOutboxLocalMediaMarker,
  isOutboxLocalMediaMarker,
  type OutboxEntry,
  type OutboxMediaInput,
} from "@/lib/outbox";
import { requiresJpegImageUpload } from "@/lib/media";
import { outboxLocalMediaInput } from "@/lib/outbox-upload";
import {
  cancelOutboxMessage,
  enqueueOutboxMessage,
  getOutboxEntryByClientId,
  processOutboxServerMessages,
  retryOutboxMessage,
  subscribeOutboxResult,
} from "@/lib/outbox-runtime";
import { useOutbox } from "@/lib/use-outbox";
import { messageSendState } from "@/lib/message-send-state";
import { rollbackPollVote } from "@/lib/poll-error";
import { buildPollDirectory } from "@/lib/poll-directory";
import { useRealtime, useTypingUsers, removeCachedMessage } from "@/lib/realtime";
import { typingLabelSpec } from "@/lib/typing-label";
import { updateChat } from "@/lib/sync";
import { chatKeyboardPadding } from "@/lib/keyboard-inset";
import { useKeyboardCoveredInset } from "@/lib/use-keyboard";
import { bubbleTokens, appearanceMode, colors, fonts, scheme, variant } from "@/lib/theme";
import { modeChromeOverrides } from "@/lib/variant-style";
import type {
  BetaChat,
  BetaMessage,
  BetaMessageCreate,
  BetaMessagePage,
  ChatRow,
  Poll,
  PollCreate,
} from "@/lib/types";
import { formatFullTimestamp, messageSnippet } from "@/lib/format";
import { mergeSearchMessages, messageMatchesQuery } from "@/lib/message-search";
import { buildViewerQueue } from "@/lib/media-viewer-queue";
import { MediaViewerQueueProvider } from "@/lib/media-viewer-queue-context";
import {
  buildMentionIndex,
  sameMentionIndex,
  type MentionSource,
} from "@/lib/mentions";
import { senderKey, senderLabel } from "@/lib/sender-label";
import { formatDueTime } from "@/lib/scheduling";
import { useDraft } from "@/lib/local-prefs";
import { shownName } from "@/lib/profile-name";
import { useI18n } from "@/lib/i18n";
import {
  createPrivateReplySnapshot,
  planPrivateReplyJump,
  privateReplyErrorKey,
  privateReplyFallbackBodyText,
  privateReplyPreviewFromSnapshot,
  privateReplyRawMetadata,
  privateReplySnapshotForTarget,
  privateReplySnapshotFromMessage,
  privateReplyTargetMessage,
  stashPendingPrivateReply,
  subscribePendingPrivateReply,
  takePendingPrivateReply,
  type PrivateReplyJumpTarget,
} from "@/lib/private-reply";
// `privateReplySnapshotForTarget` is also used for optimistic/retry bodies.
import { usePreferences } from "@/lib/use-preferences";
import { openWhatsAppCall, whatsappCallPhone } from "@/lib/whatsapp-call";
import {
  collectMissingReplyTargets,
  ReplyContextResolver,
} from "@/lib/reply-quote";

/**
 * Shared lazy reply-context lookup cache for the chat surface. Targets live in
 * this side cache (never in the paged message list) and hydrate quotes whose
 * target is older than the loaded page.
 */
const replyContextResolver = new ReplyContextResolver(async (messageId) => {
  const context = await api.messageContext(messageId, 0, 0);
  return context.message ?? null;
});

function optimisticMessage(
  chatId: string,
  body: BetaMessageCreate,
  userId: string,
  chat?: BetaChat | null,
  clientId: string = createClientId(),
  mediaHint?: OptimisticMediaHint | null,
): BetaMessage {
  const timestamp = new Date().toISOString();
  const effectiveClientId = body.client_id ?? clientId;
  const privateSnapshot = privateReplySnapshotForTarget({
    pending_private_reply: body.private_reply_snapshot ?? null,
  });
  return {
    id: `local:${Date.now()}:${Math.round(Math.random() * 1_000_000)}`,
    chat_id: chatId,
    client_id: effectiveClientId,
    // Local-only, so the media placeholder is only drawn for a real staged
    // attachment and never for an empty ghost bubble. Offline media has no
    // server id yet; the marker keeps the attachment pending state visible.
    pending_media_id:
      body.media_ids?.[0] ??
      (mediaHint && !body.media_ids?.length
        ? `outbox:${effectiveClientId}`
        : null),
    sender_id: userId,
    direction: "outgoing",
    kind: optimisticMessageKind(body, mediaHint),
    text: body.text ?? null,
    media: null,
    timestamp,
    edited_at: null,
    deleted: false,
    deleted_at: null,
    deleted_reason: null,
    view_once: Boolean(body.view_once),
    viewed_at: null,
    reply_to:
      privateSnapshot?.source_message_id ?? body.reply_to ?? null,
    ...(privateSnapshot
      ? {
          reply: privateReplyPreviewFromSnapshot(privateSnapshot),
          pending_private_reply: privateSnapshot,
        }
      : {}),
    reactions: [],
    status: "pending",
    raw_metadata: privateSnapshot
      ? privateReplyRawMetadata(privateSnapshot)
      : null,
    poll: null,
    thread_id: body.thread_id ?? null,
    source: chat?.source,
    account_id: chat?.account_id ?? null,
    transcript: null,
    ...(body.mentions && body.mentions.length > 0
      ? { pending_mentions: [...body.mentions] }
      : {}),
    ...(body.mention_all ? { pending_mention_all: true } : {}),
  };
}

function DaySeparator({ label }: { label: string }) {
  const reducedMotion = useReducedMotion();
  // A separator mounts once per day boundary; a short fade is all it needs.
  const entering = reducedMotion
    ? undefined
    : FadeIn.duration(motion.duration.quick);
  // One variant key, three honest shapes: ppipac rules, WhatsApp's centred
  // chip, Instagram's plain centred text. No uppercase, no tracking.
  if (variant["separator.style"] === "chip") {
    return (
      <Animated.View entering={entering} style={styles.dayChipWrap}>
        <View style={styles.dayChip}>
          <AppText variant="micro" style={styles.dayChipLabel}>
            {label}
          </AppText>
        </View>
      </Animated.View>
    );
  }
  if (variant["separator.style"] === "text") {
    return (
      <Animated.View entering={entering} style={styles.dayTextWrap}>
        <AppText variant="micro" style={styles.dayTextLabel}>
          {label}
        </AppText>
      </Animated.View>
    );
  }
  return (
    <Animated.View entering={entering} style={styles.day}>
      <View style={styles.dayRule} />
      <AppText variant="micro" style={styles.dayLabel}>
        {label}
      </AppText>
      <View style={styles.dayRule} />
    </Animated.View>
  );
}

function MessageSkeleton() {
  const { t } = useI18n();
  return (
    <View style={styles.skeletonWrap} accessibilityLabel={t("chat.loadingMessages")}>
      {[0.8, 0.55, 0.7, 0.45, 0.62].map((width, index) => (
        <View key={index} style={styles.skeletonRow}>
          <View style={[styles.skeletonLine, { width: `${width * 100}%` }]} />
          <View style={[styles.skeletonLine, styles.skeletonThin, { width: "30%" }]} />
        </View>
      ))}
    </View>
  );
}

/**
 * Points from the newest message that still count as "sitting at the bottom".
 * About one bubble: a reader who nudged up a little is still following the chat,
 * a reader up the history is not.
 */
const PIN_SLACK = 48;

/**
 * Distance up the history where the "Latest" pill appears. Much closer than a
 * phone screen: a reply below the fold must announce itself even when the
 * reader only nudged a couple of bubbles up.
 */
const LATEST_PILL_THRESHOLD = 96;

/**
 * `inverted` puts the newest message at offset 0, so FlashList's default anchor
 * — "keep the previously visible row where it was" — is wrong for the one case
 * that matters: a reader sitting at the newest message. Sending then anchors the
 * *previous* row and scrolls the new bubble off-screen below the fold, which is
 * the "it is shifted after I send" report.
 *
 * Only `disabled` is honoured by FlashList v2's own offset correction
 * (`applyOffsetCorrection` pins `firstVisibleItemKey`, never a threshold), so
 * the threshold below only reaches the native scroll view (iOS). The screen
 * therefore disables the anchor at the tail (`anchorDisabledAtTail`), owns the
 * pin itself with `scrollToOffset(0)`, and `onContentGrow` is the belt when the
 * pause does not hold.
 *
 * A module constant, not a literal in JSX: a fresh object would re-configure the
 * native anchor on every render and drop it mid-fling.
 */
const LIST_ANCHOR = { autoscrollToTopThreshold: PIN_SLACK };

/**
 * Stable identities for `FlashList`. A fresh arrow (or a fresh object) on every
 * render makes the library treat the cell props as changed and re-render every
 * mounted row, which lands in the middle of a fling.
 */
const itemKey = (item: ConversationItem) => item.key;
const itemType = (item: ConversationItem) => item.kind;

/**
 * A bubble counts as on screen once a quarter of it is visible, so a clip
 * pauses when the reader scrolls it out of the viewport instead of playing on
 * inside FlashList's pre-render window.
 */
const VIDEO_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 25 };

/** Shared empty member list: `?? []` would hand the composer a new array each render. */
const NO_PARTICIPANTS: ChatParticipant[] = [];

/** Shared empty entrance plan: never allocate a fresh Set for a quiet render. */
const EMPTY_ENTRANCE_IDS: ReadonlySet<string> = new Set();

interface EntrancePlanState {
  chatId: string;
  state: MessageEntranceState;
  /** The exact mergedMessages snapshot this plan was computed from. */
  source: BetaMessage[] | null;
  ids: ReadonlySet<string>;
  revision: number;
}

export default function ConversationScreen() {
  const { id, message: jumpId } = useLocalSearchParams<{
    id: string;
    message?: string;
  }>();
  const chatId = typeof id === "string" ? id : "";
  const jumpToMessageId = typeof jumpId === "string" ? jumpId : null;
  const router = useRouter();
  /**
   * Screen-scoped params, so clearing the jump request can never land on
   * whatever route happens to be focused (the router's global `setParams`
   * does). `setParams` merges: id and tabSwipe survive.
   */
  const navigation = useNavigation<{
    setParams: (params: { message?: undefined }) => void;
  }>();
  const auth = useAuth();
  const realtime = useRealtime();
  const setRealtimeActiveChat = realtime.setActiveChat;
  const clearRealtimeTyping = realtime.clearTyping;
  const { offline } = useOffline();
  const { accounts } = useAccounts();
  const { sources } = useSources();
  const { t } = useI18n();
  const { entries: outboxEntries } = useOutbox();
  const outboxByClientId = useMemo(() => {
    const map = new Map<string, OutboxEntry>();
    for (const entry of outboxEntries) {
      const key = entry.client_id.trim();
      if (key) map.set(key, entry);
    }
    return map;
  }, [outboxEntries]);
  const { draft, setDraft } = useDraft(chatId);
  const preferences = usePreferences();
  const confirmReveal = preferences["archive.confirm_reveal"] !== false;
  const listRef = useRef<FlashListRef<ConversationItem>>(null);
  /** Serialised/coalesced reaction toggles, keyed per message id. */
  const reactionMachineRef = useRef<ReactionToggleMachine | null>(null);
  if (!reactionMachineRef.current) {
    reactionMachineRef.current = new ReactionToggleMachine();
  }
  /**
   * Serialize local outbox handoffs so a photo batch keeps its picked order
   * even though the composer unlocks immediately for the next message. The
   * network send/retry itself runs in the async outbox runner.
   */
  const sendQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  /** Synchronous per-message retry latch (rapid double-taps start one send). */
  const retryingRef = useRef<RetryLatch | null>(null);
  if (!retryingRef.current) retryingRef.current = new RetryLatch();
  // `inverted` puts the newest message at offset 0, so a positive offset means
  // the reader is up the history and the "back to the newest" pill is useful.
  const [showJump, setShowJump] = useState(false);
  const jumpShown = useRef(false);
  /** Message ids currently viewable, so inline video can pause off-screen. */
  const [visibleVideoIds, setVisibleVideoIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  /** Newest incoming message we have reacted to, so older pages/edits don't trigger. */
  const lastIncomingRef = useRef<{ id: string; timestamp: string } | null>(null);
  /**
   * Whether the reader sits within `PIN_SLACK` of the newest message. Drives
   * `maintainVisibleContentPosition.disabled`: at the tail the anchor must be
   * off, up the history it must be on. Kept in a ref as well so the scroll
   * handler only re-renders when the answer flips, not every frame.
   */
  const [atTail, setAtTail] = useState(true);
  const atTailRef = useRef(true);
  /**
   * A fresh object per `atTail` flip, not per render: the native anchor is
   * re-configured whenever this prop's identity changes, and dropping it
   * mid-fling would be exactly the teleport this fixes. At the tail it is
   * disabled; up the history it keeps the reader's row in place.
   */
  const listAnchor = useMemo(
    () => ({ ...LIST_ANCHOR, disabled: atTail }),
    [atTail],
  );
  const reducedMotion = useReducedMotion();
  const dialog = useDialog();
  // Android needs the IME covered height by hand; see `useKeyboardCoveredInset`.
  const insets = useSafeAreaInsets();
  const keyboardInset = useKeyboardCoveredInset(insets.bottom);
  /**
   * Height of the composer dock (`onLayout`), the single owner of the gap
   * between the newest bubble and the input. It is measured rather than
   * assumed because the composer is not a fixed bar: a reply banner or a staged
   * photo strip inside it makes it taller, and both live inside this box, so
   * they are in the number for free.
   */
  const [composerHeight, setComposerHeight] = useState(0);
  /**
   * Deadline (epoch ms) of the tail pin, 0 when idle. A send from the bottom
   * arms it, and every content change or 50 ms tick re-asserts offset 0 until
   * it expires, so two overlapping sends cannot lose the newest bubble under
   * the composer. Only a finger past the slack clears it early: FlashList's
   * own offset correction scrolls the list by the new row's height, and
   * reading that programmatic scroll as "the reader moved up" was how the old
   * one-shot pin disarmed itself exactly when it was needed.
   */
  const pinUntil = useRef(0);
  const pinTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTailPin = useCallback(() => {
    pinUntil.current = 0;
    if (pinTimer.current) {
      clearInterval(pinTimer.current);
      pinTimer.current = null;
    }
  }, []);

  const reassertTailPin = useCallback(() => {
    if (!tailPinActive(Date.now(), pinUntil.current)) {
      stopTailPin();
      return;
    }
    void listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [stopTailPin]);

  const holdTailPin = useCallback(
    (event: TailPinEvent) => {
      const until = nextTailPin(pinUntil.current, event);
      pinUntil.current = until;
      if (until === 0) {
        stopTailPin();
        return;
      }
      if (!pinTimer.current) {
        pinTimer.current = setInterval(reassertTailPin, 50);
      }
    },
    [reassertTailPin, stopTailPin],
  );

  const [replyTo, setReplyTo] = useState<BetaMessage | null>(null);
  const [editing, setEditing] = useState<BetaMessage | null>(null);
  /**
   * Consume a private-reply seed stashed by the group action. Works both when
   * this screen mounts fresh and when the existing DM screen is reused.
   */
  useEffect(() => {
    if (!chatId) return;
    const applyPending = (targetChatId: string) => {
      if (targetChatId !== chatId) return;
      const snapshot = takePendingPrivateReply(chatId);
      if (!snapshot) return;
      setEditing(null);
      setReplyTo(privateReplyTargetMessage(snapshot));
    };
    applyPending(chatId);
    return subscribePendingPrivateReply(applyPending);
  }, [chatId]);
  const [actionMessage, setActionMessage] = useState<BetaMessage | null>(null);
  /** The group sender whose profile sheet is open, if any. */
  const [profileSender, setProfileSender] = useState<BetaMessage | null>(null);
  const [seenByMessage, setSeenByMessage] = useState<BetaMessage | null>(null);
  const [reactionsMessage, setReactionsMessage] = useState<BetaMessage | null>(
    null,
  );
  const [reactionsEmojiKey, setReactionsEmojiKey] = useState<string | null>(
    null,
  );
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pollOpen, setPollOpen] = useState(false);
  const [pollBusyId, setPollBusyId] = useState<string | null>(null);
  const [threadRoot, setThreadRoot] = useState<BetaMessage | null>(null);
  const [threadList, setThreadList] = useState<BetaMessage[]>([]);
  const [threadSending, setThreadSending] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const searchRef = useRef(search);
  searchRef.current = search;
  const [serverSearch, setServerSearch] = useState<{
    query: string;
    messages: BetaMessage[];
  } | null>(null);
  const searchRequestRef = useRef(0);
  const searchAbortRef = useRef<AbortController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jumpMessages, setJumpMessages] = useState<BetaMessage[]>([]);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  /** Re-triggers the highlight scroll/timer when the same bubble is focused. */
  const [highlightTick, setHighlightTick] = useState(0);
  /** Retry keys whose request is currently in flight (UI disabled/Retrying…). */
  const [retryingKeys, setRetryingKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const jumpAttempt = useRef<string | null>(null);
  /** Latest `message` param, so a late clear never wipes a newer request. */
  const jumpRequest = useRef<string | null>(jumpToMessageId);
  jumpRequest.current = jumpToMessageId;
  /** A quote jump waiting for its row: scrolled when the row exists. */
  const [quoteJumpId, setQuoteJumpId] = useState<string | null>(null);
  /** The row the jump landed on, tinted briefly by `MessageRow`. */
  const [quoteFlashId, setQuoteFlashId] = useState<string | null>(null);
  const [quoteNotice, setQuoteNotice] = useState<string | null>(null);
  /** One context fetch per quoted target; a second tap says "further up". */
  const quoteAttempt = useRef<string | null>(null);
  /** True between the tap and the scroll, so the tail pin cannot take over. */
  const quoteJumping = useRef(false);
  const quoteNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [scheduledFor, setScheduledFor] = useState<string | null>(null);
  const [remindTarget, setRemindTarget] = useState<BetaMessage | null>(null);
  const [pinTarget, setPinTarget] = useState<BetaMessage | null>(null);
  const [pinIndex, setPinIndex] = useState(0);
  const [pinClock, setPinClock] = useState(() => Date.now());
  /** One in-flight pin/unpin per message, so a double tap cannot race. */
  const pinBusyRef = useRef<Set<string>>(new Set());
  const pinJumpAttempt = useRef<string | null>(null);
  /** Guards the "Reply privately" request against a double tap. */
  const privateReplyPending = useRef(false);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const typingSent = useRef(false);
  const readSent = useRef(false);
  const focusedRef = useRef(false);
  /**
   * Paging state for the older page loader. `onEndReached` runs on the JS
   * thread while a finger is moving, so it reads this ref instead of closing
   * over the query result — a stable identity keeps FlashList from treating
   * every cell as changed.
   */
  const olderQuery = useRef({ hasMore: false, fetching: false, fetch: () => {} });
  /** When the last page load was accepted, and a pending cooldown retry. */
  const olderCallAt = useRef(0);
  const olderRetry = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Last measured scroll geometry, used to confirm the reader is at the top. */
  const listMetrics = useRef({ offset: 0, contentHeight: 0, visibleLength: 0 });

  /**
   * Measure the composer dock. The list cannot derive this from a constant: the
   * composer renders a reply/edit banner and a staged-attachment strip above the
   * field, and its height also changes with the keyboard (its own tail replaces
   * the navigation-bar padding). Sub-half-point churn is ignored so a rounding
   * difference cannot loop through `onLayout`.
   */
  const onComposerLayout = useCallback((event: LayoutChangeEvent) => {
    const height = event.nativeEvent.layout.height;
    setComposerHeight((previous) =>
      Math.abs(previous - height) < 0.5 ? previous : height,
    );
  }, []);

  /**
   * Padding at the visual bottom of the reversed list, i.e. how much room the
   * content leaves for the composer dock. In an `inverted` list the content is
   * flipped, so the visual bottom edge is the content's *start* — `paddingTop`
   * in `contentContainerStyle`, the same slot the old 8pt constant used. The
   * typed field is what keeps the newest bubble exactly one tail above the
   * composer's top edge, keyboard open or closed.
   */
  const listPadding = listBottomInset({
    composerHeight,
    replyHeight: replyTo || editing ? REPLY_BANNER_HEIGHT : 0,
    safeArea: insets.bottom,
    keyboardCovered: keyboardInset > 0,
  });
  /** A fresh object per render would re-configure the scroll view; memo it. */
  const listContentStyle = useMemo(
    () => ({ paddingTop: listPadding }),
    [listPadding],
  );

  const rows = useCachedData<ChatRow[]>(queryKeys.chats);
  const row = rows?.find((item) => item.chat.id === chatId);
  const contacts = useCachedData<Contact[]>(queryKeys.contacts) ?? [];

  const chatQuery = useQuery({
    queryKey: queryKeys.chat(chatId),
    queryFn: () => api.chat(chatId),
    enabled: Boolean(chatId) && !row,
    staleTime: 60_000,
  });

  const chat: BetaChat | null = row?.chat ?? chatQuery.data ?? null;
  // Only the clip pal room is a primary destination: other chats must keep
  // their own reply-swipe gestures and never page between tabs.
  const clipPalRoom = isClipPalChat(chat);
  /**
   * The workspace dock is a flow sibling below the stack and stays visible in
   * clip pal even with the keyboard open (the IME covers it). That band is part
   * of the screen-to-keyboard covered height, so the chat column must subtract
   * it or the composer ends up exactly dock-height above the keys. Regular
   * chats have no dock below the stack; their reserved band is zero.
   */
  const dockReservedHeight = clipPalRoom
    ? DOCK_CAPSULE.height + dockCapsuleBottomOffset(insets.bottom)
    : 0;
  /**
   * The chat column owns the keyboard offset exactly once: an animated bottom
   * padding, computed by `chatKeyboardPadding`. There is deliberately no
   * `KeyboardAvoidingView` around the stage — pairing the two applied the IME
   * height twice and left a hole between the composer and the keys.
   */
  const keyboardPadding = chatKeyboardPadding({
    coveredHeight: keyboardInset,
    bottomInset: insets.bottom,
    // `Screen edges={["top"]}`: the column reaches the bottom of the stack, so
    // the covered height already includes the system bar band.
    containerExcludesBottomInset: false,
    reservedBottom: dockReservedHeight,
  });
  const keyboardPad = useAnimatedStyle(
    () => ({
      paddingBottom: reducedMotion
        ? keyboardPadding
        : withTiming(keyboardPadding, { duration: motion.duration.base }),
    }),
    [keyboardPadding, reducedMotion],
  );
  // Mirror the server's single-connected-account adoption for legacy chats:
  // one unambiguous connected account of the same source owns an account-less
  // chat's capabilities (including Instagram user-session vote/JPEG gates).
  const account = useMemo(() => {
    const attached = accountForChat(chat, accounts);
    if (attached) return attached;
    if (
      !chat ||
      chat.account_id != null ||
      chat.source === "local" ||
      chat.source === "sms"
    ) {
      return null;
    }
    const candidates = accounts.filter(
      (candidate) =>
        candidate.source === chat.source && candidate.status === "connected",
    );
    return candidates.length === 1 ? candidates[0]! : null;
  }, [chat?.source, chat?.account_id, accounts]);
  // `capabilitiesForChat` reads only the chat's source, kind and account — and
  // it builds a fresh object for a local 1:1 room. Keying the memo on those
  // fields instead of the chat object keeps the identity stable when a message
  // arrives, so `renderItem` (and therefore `MessageRow`'s `memo`) survives the
  // update and only the new bubble renders.
  const chatShape = `${chat?.source ?? ""}|${chat?.kind ?? ""}|${chat?.account_id ?? ""}|${account?.id ?? ""}`;
  const capabilities = useMemo(
    () =>
      chat?.account_id == null && account
        ? account.capabilities
        : capabilitiesForChat(chat, accounts, sources),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [chatShape, accounts, sources],
  );
  const pollVotingAccount = Boolean(account);
  // Members power the composer's `@` list, turn mention tokens into names, and
  // fill the sender profile sheet with the numbers the group has shared. The
  // sheet needs them even on a build without mentions, so the gate is the chat
  // kind alone.
  const participantsQuery = useQuery({
    queryKey: ["chat-participants", chatId],
    queryFn: () => api.chatParticipants(chatId),
    enabled: Boolean(chatId),
    staleTime: 5 * 60_000,
  });
  // The server resolves native vs local (it can adopt the single connected
  // account of a legacy chat); fall back to the local check on older servers.
  const nativePoll = chat?.native_polls ?? canCreateNativePoll(capabilities, account);
  // Instagram user sessions advertise native_polls without native_poll_create
  // and with local_polls off, so they can vote but cannot create a poll.
  const canCreatePollNow = canCreatePollInChat(
    capabilities,
    account,
    chat?.native_polls,
    chat?.source,
  );
  const typingUsers = useTypingUsers(chatId);
  const online = capabilities.presence ? (realtime.presence[chatId] ?? false) : false;
  const participants = participantsQuery.data ?? NO_PARTICIPANTS;
  const directChat = (chat?.kind ?? "direct") === "direct";
  const contactDirectory = useMemo(
    () => buildContactDirectory(contacts, participants),
    [contacts, participants],
  );
  const resolvedChatTitle = resolveChatTitle(
    chat,
    contactDirectory,
    cachedDeviceContacts(),
  );
  const chatTitle = resolvedChatTitle ?? t("chat.conversationFallback");
  const displayParticipants = useMemo(
    () =>
      participants.map((participant) => ({
        ...participant,
        name: contactDirectory.nameFor(participant.id),
      })),
    [participants, contactDirectory],
  );
  // Muted, archived, left and snoozed chats stay quiet: no link-preview fetch.
  // Until chat metadata loads, stay conservative so a deep link into a muted
  // chat cannot fire requests from the first visible page.
  const linkPreviewsDisabled = !chat || !chatAllowsLinkPreviews(chat);
  // The header says who this is, like the real clients: members in a group,
  // presence in a 1:1. The owning account is a tag only when there is more
  // than one to choose from; the source label is the fallback when nothing
  // better is known.
  const multiAccount = accounts.length > 1;
  const headerSubtitle = !directChat
    ? participants.length > 0
      ? participants.length === 1
        ? t("chat.memberOne")
        : t("chat.memberOther", { count: participants.length })
      : sourceLabel(chat?.source ?? "local")
    : chat?.source === "sms"
      ? // The title may be a saved contact name; keep the number visible.
        [
          sourceLabel("sms"),
          validPhoneNumber(chat.remote_id ?? chat.title),
        ]
          .filter(Boolean)
          .join(" · ")
      : capabilities.presence
        ? online
          ? t("chat.online")
          : t("chat.offline")
        : sourceLabel(chat?.source ?? "local");
  const participantNames = contactDirectory.names;
  const participantPhoneLabels = contactDirectory.phones;
  // Never list the signed-in account as a reader of its own group message.
  // The server filters it too, but cached/older receipts can still carry it.
  const selfIds = useMemo(
    () =>
      groupSelfIds(
        account?.remote_account_id ?? realtime.whatsapp?.phone_number ?? null,
      ),
    [account?.remote_account_id, realtime.whatsapp?.phone_number],
  );
  // Reader labels come from the same merged contact/participant directory:
  // saved contacts and LID aliases win over older receipt rows without names.
  const readerLookup = useMemo(
    () => ({ names: contactDirectory.names, phones: contactDirectory.phones }),
    [contactDirectory],
  );
  // Active pinned messages for the banner, filtered locally so an expiry hides
  // immediately even if the server's expiry broadcast is still on its way.
  const pinAuthorContext = useMemo(
    () => ({
      chatTitle,
      direct: directChat,
      selfId: auth.user?.id ?? null,
      names: readerLookup.names,
      phones: readerLookup.phones,
    }),
    [auth.user?.id, chatTitle, directChat, readerLookup],
  );
  const activePinned = useMemo(
    () => activePins(chat?.pinned_messages, pinClock),
    [chat?.pinned_messages, pinClock],
  );
  const safePinIndex = clampPinIndex(pinIndex, activePinned.length);
  const currentPin = activePinned[safePinIndex] ?? null;
  useEffect(() => {
    const upcoming = (chat?.pinned_messages ?? [])
      .map((pin) =>
        pin.pinned_until ? Date.parse(pin.pinned_until) : Number.NaN,
      )
      .filter((at) => Number.isFinite(at) && at > Date.now());
    if (upcoming.length === 0) return;
    const next = Math.min(...upcoming);
    const handle = setTimeout(
      () => setPinClock(Date.now()),
      Math.min(Math.max(0, next - Date.now()) + 100, 2_147_483_647),
    );
    return () => clearTimeout(handle);
  }, [chat?.pinned_messages, pinClock]);
  /**
   * One author identity per bubble. In a group it is the resolved name, because
   * rows written by the older bridge carry the group JID as their sender and
   * the id alone would stack unrelated people into one block.
   */
  const authorKey = useCallback(
    (message: BetaMessage) =>
      senderKey(message, {
        chatTitle,
        direct: directChat,
        names: participantNames,
        phones: participantPhoneLabels,
      }),
    [chatTitle, directChat, participantNames, participantPhoneLabels],
  );

  const messagesQuery = useInfiniteQuery<
    BetaMessagePage,
    Error,
    { pages: BetaMessagePage[]; pageParams: (string | null)[] },
    readonly unknown[],
    string | null
  >({
    queryKey: queryKeys.messages(chatId),
    queryFn: async ({ pageParam }) => {
      const page = await api.messages(chatId, { before: pageParam, limit: 50 });
      const normalizedPage = {
        ...page,
        messages: dedupeMessages(page.messages),
      };
      if (pageParam !== null) return normalizedPage;
      // A send may have inserted an optimistic row, or reconciled it onto a
      // server id, while the first page was in flight; keep any unmatched
      // placeholder or recent/pending row in the returned page so the resolve
      // cannot wipe a bubble just before its saved row arrives.
      return preserveOptimisticOnPage(
        normalizedPage,
        readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId))),
      );
    },
    initialPageParam: null,
    getNextPageParam: (last) =>
      last.has_more && last.next_cursor ? last.next_cursor : undefined,
    enabled: Boolean(chatId) && auth.status === "unlocked",
    staleTime: Infinity,
    refetchOnMount: false,
    retry: (count, cause) => {
      if (cause instanceof Error && count < 1) return true;
      return false;
    },
  });

  // Keep the loader's snapshot of the paging state current without making the
  // loader itself unstable. Assigning a ref during render is safe here: nothing
  // reads it during this render.
  olderQuery.current.hasMore = Boolean(messagesQuery.hasNextPage);
  olderQuery.current.fetching = messagesQuery.isFetchingNextPage;
  olderQuery.current.fetch = () => void messagesQuery.fetchNextPage();

  /**
   * The cached log is never refetched wholesale. When the inbox knows about a
   * newer message than the cache (a cold start, or a bridge that was offline),
   * pull just the newest page and merge it in, so the thread catches up without
   * losing the older pages the user can still scroll back to.
   *
   * Checks the cache/row at call time so focus, foreground and the stale-head
   * effect share one de-duplicated request instead of each fetching the same
   * newest page. The initial load is handled by the paged query above.
   */
  const headFetchRef = useRef<string | null>(null);
  const staleHead = isHeadStale(messagesQuery.data, row);
  const staleHeadKey = staleHead
    ? `${chatId}:${row?.last_message?.timestamp ?? ""}:${
        row?.chat.last_message_at ?? ""
      }:${canonicalHealSignature(messagesQuery.data)}`
    : null;
  const refreshNewestPage = useCallback(() => {
    if (!chatId || auth.status !== "unlocked") return;
    const data = queryClient.getQueryData<MessagePages>(
      queryKeys.messages(chatId),
    );
    if (!data) return;
    const currentRow = queryClient
      .getQueryData<ChatRow[]>(queryKeys.chats)
      ?.find((item) => item.chat.id === chatId);
    if (!isHeadStale(data, currentRow)) return;
    if (
      queryClient.getQueryState(queryKeys.messages(chatId))?.fetchStatus ===
      "fetching"
    ) {
      return;
    }
    const key = `${chatId}:${currentRow?.last_message?.timestamp ?? ""}:${
      currentRow?.chat.last_message_at ?? ""
    }:${canonicalHealSignature(data)}`;
    if (headFetchRef.current === key) return;
    headFetchRef.current = key;
    void api
      .messages(chatId, { limit: 50 })
      .then((page) => {
        queryClient.setQueryData<MessagePages>(
          queryKeys.messages(chatId),
          (current) =>
            current ? mergeMessages(current, page.messages) : current,
        );
      })
      .catch(() => {
        // Try again on the next focus/row move; no error banner for a head
        // refresh that the websocket will usually cover anyway.
        if (headFetchRef.current === key) headFetchRef.current = null;
      });
  }, [auth.status, chatId]);

  const messagesFetching = messagesQuery.isFetching;
  useEffect(() => {
    if (!staleHeadKey) return;
    refreshNewestPage();
  }, [staleHeadKey, refreshNewestPage, messagesFetching]);

  const flatMessages = useMemo(
    () =>
      dedupeMessages(
        messagesQuery.data?.pages.flatMap((page) => page.messages) ?? [],
      ),
    [messagesQuery.data],
  );

  // A search jump can land outside the newest page. Merge the context window
  // without disturbing the paging cache so older pages still load normally.
  const mergedMessages = useMemo(() => {
    if (jumpMessages.length === 0) return flatMessages;
    const combined = dedupeMessages([...jumpMessages, ...flatMessages]);
    return [...combined].sort((left, right) => {
      const leftTime = new Date(left.timestamp).getTime();
      const rightTime = new Date(right.timestamp).getTime();
      return rightTime - leftTime;
    });
  }, [flatMessages, jumpMessages]);
  // The quote handler reads the latest list through refs so its identity stays
  // stable when a message arrives and `MessageRow`'s memo survives.
  const mergedMessagesRef = useRef(mergedMessages);
  mergedMessagesRef.current = mergedMessages;

  // Cache refresh boundary: any failed outgoing row with a retryable server
  // error (e.g. unconfirmed expiry after an outage) goes back into the outbox
  // under its original client_id, and canonical sent rows release entries.
  useEffect(() => {
    const outgoing = mergedMessages.filter(
      (message) => message.direction === "outgoing",
    );
    if (outgoing.length === 0) return;
    void processOutboxServerMessages(outgoing).catch(() => undefined);
  }, [mergedMessages]);

  // A direct WhatsApp chat gets a call action only when the peer's number can
  // honestly be resolved; groups, channels and other sources never do.
  const callPhone = useMemo(
    () =>
      whatsappCallPhone({
        chat,
        participants,
        contacts,
        messages: mergedMessages,
      }),
    [chat, participants, contacts, mergedMessages],
  );
  const callPeer = useCallback(() => {
    if (callPhone) void openWhatsAppCall(callPhone);
  }, [callPhone]);

  // In-chat search queries the full history on the server (debounced, one
  // in-flight request at a time) and keeps the local loaded hits immediately.
  useEffect(() => {
    const needle = search.trim();
    const generation = ++searchRequestRef.current;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    if (!needle || !chatId) {
      setServerSearch(null);
      return;
    }
    const handle = setTimeout(() => {
      if (generation !== searchRequestRef.current) return;
      const controller = new AbortController();
      searchAbortRef.current = controller;
      void api
        .search({
          q: needle,
          chat_id: chatId,
          limit: 30,
          signal: controller.signal,
        })
        .then((result) => {
          if (
            generation !== searchRequestRef.current ||
            controller.signal.aborted
          ) {
            return;
          }
          setServerSearch({ query: needle, messages: result.messages });
        })
        .catch(() => {
          // Local hits remain visible when the server search fails.
        });
    }, 250);
    return () => clearTimeout(handle);
  }, [chatId, search]);

  useEffect(
    () => () => {
      searchRequestRef.current += 1;
      searchAbortRef.current?.abort();
    },
    [],
  );

  const visibleMessages = useMemo(() => {
    const needle = search.trim();
    if (!needle) return mergedMessages;
    const local = mergedMessages.filter((message) =>
      messageMatchesQuery(message, needle, messageSnippet(message)),
    );
    const remote =
      serverSearch && serverSearch.query === needle
        ? serverSearch.messages
        : [];
    return mergeSearchMessages(local, remote);
  }, [mergedMessages, search, serverSearch]);
  const visibleMessagesRef = useRef(visibleMessages);
  visibleMessagesRef.current = visibleMessages;
  /** Failed linked captions whose companion media is in the rendered list. */
  const retryableCaptionIds = useMemo(() => {
    const ids = new Set<string>();
    for (const message of visibleMessages) {
      if (!isLinkedCaptionMessage(message) || message.status !== "failed") {
        continue;
      }
      if (
        captionRetryTarget(
          message,
          findMediaForCaption(message, visibleMessages),
        )
      ) {
        ids.add(message.id);
      }
    }
    return ids;
  }, [visibleMessages]);
  const retryableCaptionIdsRef = useRef(retryableCaptionIds);
  retryableCaptionIdsRef.current = retryableCaptionIds;
  const replies = useMemo(() => messageMap(mergedMessages), [mergedMessages]);
  const repliesRef = useRef(replies);
  repliesRef.current = replies;
  const [replyContextRevision, setReplyContextRevision] = useState(0);
  useEffect(() => {
    if (!chatId) return;
    return replyContextResolver.subscribe((changedChatId) => {
      if (changedChatId === chatId) {
        setReplyContextRevision((value) => value + 1);
      }
    });
  }, [chatId]);
  const replyContextEntries = replyContextResolver.getChatEntries(chatId);
  const replyContextEntriesRef = useRef(replyContextEntries);
  replyContextEntriesRef.current = replyContextEntries;
  const missingReplyTargets = useMemo(
    () => collectMissingReplyTargets(mergedMessages, replies),
    [mergedMessages, replies],
  );
  useEffect(() => {
    if (!chatId || missingReplyTargets.length === 0) return;
    replyContextResolver.request(chatId, missingReplyTargets);
  }, [chatId, missingReplyTargets]);
  /**
   * Which genuinely new message ids should play the bubble entrance. The plan
   * lives at list level so FlashList recycling and scroll mounts never replay
   * it; the ids are cleared once the short entrance has finished.
   */
  const [entrance, setEntrance] = useState<EntrancePlanState>(() => {
    const plan = planMessageEntrance(
      createEntranceState(),
      mergedMessages,
      Date.now(),
    );
    return {
      chatId,
      state: plan.state,
      source: mergedMessages,
      ids: EMPTY_ENTRANCE_IDS,
      revision: 0,
    };
  });
  // Advance the entrance plan in an effect instead of calling setState during
  // render. The second commit carries the fresh ids for the newly added rows;
  // existing memoized rows never re-render.
  useEffect(() => {
    setEntrance((current) => {
      if (current.chatId === chatId && current.source === mergedMessages) {
        return current;
      }
      const base =
        current.chatId === chatId ? current.state : createEntranceState();
      const plan = planMessageEntrance(base, mergedMessages, Date.now());
      return {
        chatId,
        state: plan.state,
        source: mergedMessages,
        ids: current.chatId === chatId ? plan.animate : EMPTY_ENTRANCE_IDS,
        revision: current.revision + 1,
      };
    });
  }, [chatId, mergedMessages]);
  const entranceIds =
    entrance.chatId === chatId ? entrance.ids : EMPTY_ENTRANCE_IDS;
  const entranceIdsRef = useRef(entranceIds);
  entranceIdsRef.current = entranceIds;
  const entranceRevision = entrance.revision;
  useEffect(() => {
    if (entranceIds.size === 0) return;
    const handle = setTimeout(() => {
      setEntrance((current) =>
        current.ids.size === 0
          ? current
          : { ...current, ids: EMPTY_ENTRANCE_IDS },
      );
    }, MESSAGE_ENTRANCE_CLEAR_MS);
    return () => clearTimeout(handle);
  }, [entranceIds, entranceRevision]);
  // Beeper semantics: compute once per thread from the full loaded log, not
  // from the rendered window, so the line never jumps while scrolling.
  const latestSeenById = useMemo(
    () =>
      latestSeenByMessageId(mergedMessages, { direct: directChat, selfIds }),
    [directChat, mergedMessages, selfIds],
  );
  const latestSeenByIdRef = useRef(latestSeenById);
  latestSeenByIdRef.current = latestSeenById;
  // WhatsApp writes a raw JID into the text (`@420776…`). Resolve it to a name
  // from the member list, from the names the server stored with each message,
  // and from whoever wrote in this chat, because older group metadata often
  // arrives without names.
  const nextMentionNames = useMemo(() => {
    const sources: MentionSource[] = [];
    for (const contact of contacts) {
      sources.push({
        id: contact.id,
        phone: contact.phone_number,
        name: contactDirectory.nameFor(contact.id) ?? contact.nickname,
      });
    }
    for (const participant of participants) {
      sources.push({
        id: participant.id,
        phone: participant.phone_number,
        name: contactDirectory.nameFor(participant.id) ?? participant.name,
      });
    }
    for (const message of mergedMessages) {
      for (const mention of message.mentions ?? []) {
        sources.push({
          id: mention.token,
          name: contactDirectory.nameFor(mention.token) ?? mention.name,
        });
      }
      if (message.sender_id) {
        sources.push({
          id: message.sender_id,
          name:
            contactDirectory.nameFor(message.sender_id) ??
            message.sender_name,
        });
      }
    }
    return buildMentionIndex(sources);
  }, [contactDirectory, contacts, mergedMessages, participants]);
  // Keep the previous Map when the resolved names are unchanged; a fresh Map
  // identity on every sync defeats MessageRow's memo for every mounted row.
  const stableMentionNamesRef = useRef(nextMentionNames);
  if (!sameMentionIndex(stableMentionNamesRef.current, nextMentionNames)) {
    stableMentionNamesRef.current = nextMentionNames;
  }
  const mentionNames = stableMentionNamesRef.current;
  // The typing bubble lives at the visual bottom of the list (an inverted
  // FlashList header), directly above the composer, like WhatsApp. Resolve the
  // group names from the same contact/participant/sender lookup the bubbles use.
  const typingPeople = useMemo(
    () =>
      typingUsers.map((entry) => ({
        id: entry.user_id,
        name:
          contactDirectory.nameFor(entry.user_id) ??
          mentionNames.get(entry.user_id) ??
          null,
      })),
    [contactDirectory, mentionNames, typingUsers],
  );
  const typingLabel = useMemo(() => {
    const spec = typingLabelSpec(typingPeople, {
      direct: directChat,
      fallbackName: t("seen.someone"),
    });
    return t(spec.key, spec.params);
  }, [directChat, t, typingPeople]);
  const typingIndicator = useMemo(
    () =>
      capabilities.typing && typingPeople.length > 0 ? (
        <TypingIndicator
          chatId={chatId}
          users={typingPeople}
          label={typingLabel}
          direct={directChat}
          source={chat?.source ?? "local"}
          avatarTitle={typingPeople[0]?.name ?? t("seen.someone")}
        />
      ) : null,
    [
      capabilities.typing,
      chat?.source,
      chatId,
      directChat,
      t,
      typingLabel,
      typingPeople,
    ],
  );
  // One stable lookup for poll cards: saved contact names win, then chat,
  // participant and sender names. Memoized so MessageRow's memo survives
  // message syncs that did not change any resolved name.
  const pollDirectory = useMemo(
    () =>
      buildPollDirectory({
        chat: { remote_id: chat?.remote_id, title: resolvedChatTitle },
        participants,
        senderNames: mentionNames,
        directory: contactDirectory,
      }),
    [
      chat?.remote_id,
      contactDirectory,
      mentionNames,
      participants,
      resolvedChatTitle,
    ],
  );
  const items = useMemo(
    () => buildConversationItems(visibleMessages, authorKey),
    [authorKey, visibleMessages],
  );
  const itemsRef = useRef(items);
  itemsRef.current = items;
  /**
   * The full-screen viewer's swipe order: every viewable photo/clip from the
   * loaded history, oldest first, album items individually and unopened
   * view-once media excluded so a swipe can never spend a single view.
   */
  const viewerQueue = useMemo(
    () =>
      buildViewerQueue(mergedMessages, (message) =>
        senderLabel(message, {
          chatTitle,
          direct: directChat,
          names: participantNames,
          phones: participantPhoneLabels,
        }),
      ),
    [
      mergedMessages,
      chatTitle,
      directChat,
      participantNames,
      participantPhoneLabels,
    ],
  );

  /**
   * A new incoming message: follow the tail when the reader is sitting at the
   * bottom, otherwise announce it with the "Latest" pill right away (the old
   * 480 px scroll threshold left a reply silently off-screen).
   */
  const newestIncoming = useMemo(
    () => mergedMessages.find((message) => message.direction === "incoming") ?? null,
    [mergedMessages],
  );
  useEffect(() => {
    if (!newestIncoming) return;
    const previous = lastIncomingRef.current;
    const stamp = new Date(newestIncoming.timestamp).getTime();
    const previousStamp = previous ? new Date(previous.timestamp).getTime() : -1;
    if (previous?.id === newestIncoming.id) return;
    lastIncomingRef.current = {
      id: newestIncoming.id,
      timestamp: newestIncoming.timestamp,
    };
    // First load and older-page merges are not arrivals.
    if (!previous || stamp < previousStamp) return;
    if (!focusedRef.current) return;
    if (quoteJumping.current) {
      if (!jumpShown.current) {
        jumpShown.current = true;
        setShowJump(true);
      }
      return;
    }
    if (atTailRef.current) {
      holdTailPin({
        type: "content",
        now: Date.now(),
        offsetFromBottom: listMetrics.current.offset,
        threshold: PIN_SLACK,
      });
      void listRef.current?.scrollToOffset({
        offset: 0,
        animated: !reducedMotion,
      });
    } else if (!jumpShown.current) {
      jumpShown.current = true;
      setShowJump(true);
    }
  }, [holdTailPin, newestIncoming, reducedMotion]);
  /** One entry per list row with every message id it draws, albums included. */
  const quoteRows = useMemo(
    () =>
      items.map((item) => ({
        ids:
          item.kind === "message"
            ? [item.message.id]
            : item.kind === "album"
              ? item.messages.map((message) => message.id)
              : [],
      })),
    [items],
  );
  const quoteRowsRef = useRef(quoteRows);
  quoteRowsRef.current = quoteRows;

  // Open at a search result: load a context window when the target is not in
  // the newest page, then highlight it briefly. The request is one-shot: once
  // handled, the `message` param is cleared so re-opening the same message from
  // search/saved/details works again when this screen is reused.
  const flatMessagesRef = useRef(flatMessages);
  flatMessagesRef.current = flatMessages;
  const jumpMessagesRef = useRef(jumpMessages);
  jumpMessagesRef.current = jumpMessages;
  useEffect(() => {
    if (!chatId || !jumpToMessageId) return;
    const target = jumpToMessageId;
    const clearRequest = () => {
      // A newer jump may have replaced this one while the request was in
      // flight; clearing then would swallow the new message param.
      if (jumpRequest.current === target) {
        navigation.setParams({ message: undefined });
      }
    };
    // Read the loaded pages from refs, not deps: a message arriving while the
    // context request is in flight must not cancel and restart it.
    if (
      jumpMessagesRef.current.some((message) => message.id === target) ||
      flatMessagesRef.current.some((message) => message.id === target)
    ) {
      setHighlightId(target);
      clearRequest();
      return;
    }
    if (jumpAttempt.current === target) return;
    jumpAttempt.current = target;
    let cancelled = false;
    api
      .messageContext(target, 25, 25)
      .then((context) => {
        if (cancelled) return;
        setJumpMessages([...context.before, context.message, ...context.after]);
        setHighlightId(target);
        clearRequest();
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        // A failed request keeps no claim on the target: a later tap retries.
        jumpAttempt.current = null;
        clearRequest();
        setError(describeError(cause));
      });
    return () => {
      cancelled = true;
      if (jumpAttempt.current === target) jumpAttempt.current = null;
    };
  }, [chatId, jumpToMessageId, navigation]);

  useEffect(() => {
    if (!highlightId) return;
    const index = items.findIndex(
      (item) => item.kind === "message" && item.message.id === highlightId,
    );
    if (index < 0) return;
    const handle = setTimeout(() => {
      listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
    }, 80);
    return () => clearTimeout(handle);
  }, [highlightId, highlightTick, items]);

  useEffect(() => {
    if (!highlightId) return;
    const handle = setTimeout(() => setHighlightId(null), 3200);
    return () => clearTimeout(handle);
  }, [highlightId, highlightTick]);

  /**
   * A quote jump owns the list until it lands: scroll the target row to the
   * middle and tint it. The deadline pin is stopped first, otherwise a recent
   * send keeps re-asserting offset 0 and drags the list back to the tail.
   */
  useEffect(() => {
    if (!quoteJumpId) return;
    const index = quoteRows.findIndex((row) => row.ids.includes(quoteJumpId));
    if (index < 0) return;
    stopTailPin();
    const handle = setTimeout(() => {
      listRef.current?.scrollToIndex({ index, animated: false, viewPosition: 0.5 });
      setQuoteFlashId(quoteJumpId);
      setQuoteJumpId(null);
    }, 80);
    return () => clearTimeout(handle);
  }, [quoteJumpId, quoteRows, stopTailPin]);

  /** The tint outlives its animation by a beat so the fade is never cut. */
  useEffect(() => {
    if (!quoteFlashId) return;
    const handle = setTimeout(() => {
      // The jump is over; the tail pin may follow new messages again.
      quoteJumping.current = false;
      setQuoteFlashId(null);
    }, quoteHighlightTiming(Boolean(reducedMotion)).holdMs + 100);
    return () => clearTimeout(handle);
  }, [quoteFlashId, reducedMotion]);

  const showQuoteNotice = useCallback((text: string) => {
    setQuoteNotice(text);
    if (quoteNoticeTimer.current) clearTimeout(quoteNoticeTimer.current);
    quoteNoticeTimer.current = setTimeout(() => setQuoteNotice(null), 3200);
  }, []);

  /** Resolve the freshest cached copy of a message by id or client_id. */
  const findLatestMessage = useCallback(
    (message: BetaMessage): BetaMessage => {
      const data = readMessagePages(
        queryClient.getQueryData(queryKeys.messages(chatId)),
      );
      const clientId = messageClientId(message);
      let byClient: BetaMessage | null = null;
      if (data) {
        for (const page of data.pages) {
          for (const item of page.messages) {
            if (item.id === message.id) return item;
            if (
              byClient === null &&
              clientId !== null &&
              messageClientId(item) === clientId
            ) {
              byClient = item;
            }
          }
        }
      }
      if (byClient) return byClient;
      const jumped = jumpMessagesRef.current.find(
        (item) =>
          item.id === message.id ||
          (clientId !== null && messageClientId(item) === clientId),
      );
      return jumped ?? message;
    },
    [chatId],
  );

  const findRowIndex = useCallback((id: string): number => {
    return itemsRef.current.findIndex((item) => {
      if (item.kind === "message") return item.message.id === id;
      if (item.kind === "album") {
        return item.messages.some((message) => message.id === id);
      }
      if (item.kind === "mediaGroup") {
        return item.media.id === id || item.caption.id === id;
      }
      return false;
    });
  }, []);

  /**
   * Scroll to an existing bubble and tint it briefly. Duplicate send/retry
   * taps use this instead of creating another optimistic row or request.
   */
  const focusExistingMessage = useCallback(
    (message: BetaMessage) => {
      tapMedium();
      const latest = findLatestMessage(message);
      let targetId = latest.id;
      let index = findRowIndex(targetId);
      if (index < 0) {
        const clientId = messageClientId(latest);
        const listed = visibleMessagesRef.current.find(
          (item) =>
            item.id === targetId ||
            (clientId !== null && messageClientId(item) === clientId),
        );
        if (listed) {
          targetId = listed.id;
          index = findRowIndex(targetId);
        }
      }
      if (index >= 0) {
        stopTailPin();
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.5,
        });
      }
      setHighlightId(targetId);
      setHighlightTick((tick) => tick + 1);
    },
    [findLatestMessage, findRowIndex, stopTailPin],
  );

  useEffect(
    () => () => {
      if (quoteNoticeTimer.current) clearTimeout(quoteNoticeTimer.current);
    },
    [],
  );

  const openReactions = useCallback(
    (message: BetaMessage, emojiKey: string) => {
      setReactionsEmojiKey(emojiKey);
      setReactionsMessage(message);
    },
    [],
  );
  const closeReactions = useCallback(() => {
    setReactionsMessage(null);
    setReactionsEmojiKey(null);
  }, []);

  /**
   * Tapping a quote: jump when the original is loaded, fetch its context once
   * when it is older than the page, and say so when it cannot be reached.
   * Never a silent no-op.
   */
  const onQuotePress = useCallback(
    (messageId: string) => {
      tapLight();
      setQuoteNotice(null);
      // A filtered list may hide the original even though it is loaded: clear
      // the filter, and jump straight when that was the only thing in the way.
      if (searchRef.current.trim()) {
        setSearch("");
        if (
          mergedMessagesRef.current.some((message) => message.id === messageId)
        ) {
          quoteJumping.current = true;
          stopTailPin();
          setQuoteJumpId(messageId);
          return;
        }
      }
      const plan = planQuoteJump({
        targetId: messageId,
        rows: quoteRowsRef.current,
        canFetch: Boolean(chatId),
        fetchTried: quoteAttempt.current === messageId,
      });
      if (plan.kind === "jump") {
        quoteJumping.current = true;
        stopTailPin();
        setQuoteJumpId(messageId);
        return;
      }
      if (plan.kind === "unreachable") {
        showQuoteNotice(t("chat.messageFurtherUp"));
        return;
      }
      quoteAttempt.current = messageId;
      quoteJumping.current = true;
      stopTailPin();
      // The row does not exist yet; the scroll effect picks it up once the
      // fetched context has been merged into the list.
      setQuoteJumpId(messageId);
      api
        .messageContext(messageId, 25, 25)
        .then((context) => {
          setJumpMessages((current) => {
            const merged = new Map<string, BetaMessage>();
            for (const message of [
              ...current,
              ...context.before,
              context.message,
              ...context.after,
            ]) {
              merged.set(message.id, message);
            }
            return [...merged.values()];
          });
        })
        .catch(() => {
          // A newer jump owns the list now; its failure is its own to report.
          if (quoteAttempt.current !== messageId) return;
          quoteJumping.current = false;
          setQuoteJumpId(null);
          showQuoteNotice(t("chat.messageFurtherUp"));
        });
    },
    [chatId, showQuoteNotice, stopTailPin, t],
  );

  /**
   * Tapping the pinned banner: reuse the search-jump pipeline. A loaded row is
   * scrolled into the middle and highlighted; an older row pulls its context
   * window once, then highlights. A missing/deleted target says so instead of
   * failing silently.
   */
  const jumpToPinnedMessage = useCallback(
    (messageId: string) => {
      if (!messageId) return;
      tapLight();
      setQuoteNotice(null);
      if (search.trim()) setSearch("");
      if (
        mergedMessagesRef.current.some((message) => message.id === messageId)
      ) {
        stopTailPin();
        setHighlightId(messageId);
        setHighlightTick((tick) => tick + 1);
        return;
      }
      if (pinJumpAttempt.current === messageId) return;
      pinJumpAttempt.current = messageId;
      stopTailPin();
      api
        .messageContext(messageId, 25, 25)
        .then((context) => {
          pinJumpAttempt.current = null;
          setJumpMessages((current) => {
            const merged = new Map<string, BetaMessage>();
            for (const message of [
              ...current,
              ...context.before,
              context.message,
              ...context.after,
            ]) {
              merged.set(message.id, message);
            }
            return [...merged.values()];
          });
          setHighlightId(messageId);
          setHighlightTick((tick) => tick + 1);
        })
        .catch(() => {
          pinJumpAttempt.current = null;
          setHighlightId(null);
          showQuoteNotice(t("chat.pinGone"));
        });
    },
    [search, showQuoteNotice, stopTailPin, t],
  );

  /**
   * Open or reuse a 1:1 chat with the sender of a group message. The source
   * message becomes a native cross-chat quoted reply: the DM composer gets a
   * snapshot banner and the send carries `private_reply_message_id`, so the
   * server stores a real quoted reply instead of a plain-text `>` prefix.
   */
  const replyPrivately = useCallback(
    async (message: BetaMessage) => {
      setActionMessage(null);
      if (privateReplyPending.current) return;
      privateReplyPending.current = true;
      setError(null);
      try {
        if (offline) {
          setError(offlineCopy("create-chat"));
          return;
        }
        showQuoteNotice(t("chat.directStarting"));
        const opened = normalizeChat(
          await api.openDirectChatFromMessage(message.id),
        );
        if (!opened) {
          setQuoteNotice(null);
          setError(t("chat.replyPrivatelyFailed"));
          return;
        }
        await queryClient.invalidateQueries({ queryKey: queryKeys.chats });
        const snapshot = createPrivateReplySnapshot(message, {
          chatId,
          chatTitle,
          senderName: senderLabel(message, {
            chatTitle,
            direct: false,
            names: participantNames,
            phones: participantPhoneLabels,
          }),
        });
        setQuoteNotice(null);
        stashPendingPrivateReply(opened.id, snapshot);
        openChat(router, opened.id);
      } catch (cause) {
        setQuoteNotice(null);
        setError(t(privateReplyErrorKey(cause)));
      } finally {
        privateReplyPending.current = false;
      }
    },
    [
      chatId,
      chatTitle,
      offline,
      participantNames,
      participantPhoneLabels,
      router,
      showQuoteNotice,
      t,
    ],
  );

  /**
   * Tapping a private-reply quote card in the DM opens the source group chat
   * at the original message. If that chat is gone/hidden or not cached and
   * unreachable, keep the quote card visible and say so instead of a no-op.
   */
  const onPrivateQuotePress = useCallback(
    async (target: PrivateReplyJumpTarget) => {
      tapLight();
      setQuoteNotice(null);
      const plan = planPrivateReplyJump(target, chatId);
      if (plan.kind === "same_chat") {
        onQuotePress(plan.messageId);
        return;
      }
      if (plan.kind === "unavailable") {
        showQuoteNotice(t("chat.privateReplySourceUnavailable"));
        return;
      }
      const cached = rows?.some((entry) => entry.chat.id === plan.chatId);
      if (!cached) {
        if (offline) {
          showQuoteNotice(t("chat.privateReplySourceUnavailable"));
          return;
        }
        try {
          await api.chat(plan.chatId);
        } catch {
          showQuoteNotice(t("chat.privateReplySourceUnavailable"));
          return;
        }
      }
      openChat(router, plan.chatId, { message: plan.messageId });
    },
    [chatId, offline, onQuotePress, router, rows, showQuoteNotice, t],
  );

  const threadCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const message of flatMessages) {
      if (!message.thread_id) continue;
      counts.set(message.thread_id, (counts.get(message.thread_id) ?? 0) + 1);
    }
    return counts;
  }, [flatMessages]);

  const sendRead = useCallback(() => {
    // SMS has no read reports, but the unread badge is ours: opening an SMS
    // chat must clear it (the server's read call never touches the network).
    if (!capabilities.read_receipts && chat?.source !== "sms") return;
    /*
     * Mark-read fails quietly on purpose: it is a background nicety, not an
     * action anyone pressed. The offline banner already explains why the
     * unread badge is not clearing, and `offlineCopy("mark-read")` is empty so
     * there is no per-action sentence to print.
     */
    void api
      .markRead(chatId)
      .then(() => {
        const list = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
        if (list) {
          queryClient.setQueryData(
            queryKeys.chats,
            list.map((item) =>
              item.chat.id === chatId
                ? { ...item, chat: { ...item.chat, unread_count: 0 } }
                : item,
            ),
          );
        }
        const cachedChat = queryClient.getQueryData<BetaChat>(queryKeys.chat(chatId));
        if (cachedChat) {
          queryClient.setQueryData(queryKeys.chat(chatId), {
            ...cachedChat,
            unread_count: 0,
          });
        }
        void clearChatNotification(chatId);
      })
      .catch(() => {});
  }, [capabilities.read_receipts, chat?.source, chatId]);

  /*
   * The mark-read guard is once per focus, but the focus callback below
   * changes identity whenever realtime updates (typing, presence) re-render
   * this screen. Reset on a real blur only, in a stable effect, so a typing
   * indicator cannot re-send markRead.
   */
  useFocusEffect(
    useCallback(() => {
      return () => {
        readSent.current = false;
      };
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      setRealtimeActiveChat(chatId);
      setActiveChatForNotifications(chatId);
      if (chatId) void clearChatNotification(chatId);
      refreshNewestPage();
      // Once per focus, not once per mount: a notification tap or a promote
      // can reuse this screen, and the unread badge must clear on every visit.
      if (!readSent.current) {
        readSent.current = true;
        sendRead();
      }
      return () => {
        focusedRef.current = false;
        setRealtimeActiveChat(null);
        setActiveChatForNotifications(null);
      };
    }, [chatId, refreshNewestPage, sendRead, setRealtimeActiveChat]),
  );

  useEffect(() => {
    let backgrounded = false;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background" || next === "inactive") {
        backgrounded = true;
        return;
      }
      if (next === "active" && backgrounded) {
        backgrounded = false;
        if (focusedRef.current) {
          if (chatId) void clearChatNotification(chatId);
          sendRead();
          refreshNewestPage();
        }
      }
    });
    return () => subscription.remove();
  }, [chatId, refreshNewestPage, sendRead]);

  const stopTyping = useCallback(() => {
    if (typingTimer.current) {
      clearTimeout(typingTimer.current);
      typingTimer.current = null;
    }
    if (typingSent.current) {
      typingSent.current = false;
      void api.sendTyping(chatId, false).catch(() => {});
    }
  }, [chatId]);

  useEffect(() => {
    return () => {
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (typingSent.current) void api.sendTyping(chatId, false).catch(() => {});
      typingSent.current = false;
    };
  }, [chatId]);

  // The pin timer outlives a send by design; never past the screen.
  useEffect(() => () => stopTailPin(), [stopTailPin]);

  const onTyping = useCallback(
    (active = true) => {
      if (!capabilities.typing) return;
      if (!active) {
        stopTyping();
        return;
      }
      if (!typingSent.current) {
        typingSent.current = true;
        void api.sendTyping(chatId, true).catch(() => {});
      }
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(stopTyping, 1_500);
    },
    [capabilities.typing, chatId, stopTyping],
  );

  useEffect(() => {
    if (!capabilities.typing) stopTyping();
  }, [capabilities.typing, stopTyping]);

  // Leaving the conversation drops any local typing indicators it was showing;
  // the next typing event refreshes them if the peer is still at it.
  useEffect(
    () => () => {
      clearRealtimeTyping(chatId);
    },
    [chatId, clearRealtimeTyping],
  );

  const rememberChatMessage = useCallback(
    (message: BetaMessage) => {
      const current = queryClient.getQueryData<ChatRow[]>(queryKeys.chats) ?? [];
      queryClient.setQueryData(
        queryKeys.chats,
        applyMessageToChats(current, message, chatId),
      );
    },
    [chatId],
  );

  useEffect(() => {
    return subscribeOutboxResult((event) => {
      if (event.entry.chat_id !== chatId) return;
      if (event.kind === "downgraded") {
        showQuoteNotice(t("privateReply.fallbackNotice"));
        return;
      }
      if (event.kind === "sent") {
        const saved = event.message;
        const matches = (message: BetaMessage) =>
          message.id === event.entry.optimistic_id ||
          messageClientId(message) === event.entry.client_id ||
          (saved.client_id !== undefined &&
            message.client_id === saved.client_id);
        setThreadList((current) =>
          current.some(matches)
            ? current.map((message) => (matches(message) ? saved : message))
            : current,
        );
        // A linked caption retry is queued under the media row's client id; the
        // server returns the refreshed media row. Resolve the caption row by id
        // so it does not stay pending after the media send succeeded.
        const captionId = event.entry.optimistic_id;
        if (captionId) {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          const row = data?.pages
            .flatMap((page) => page.messages)
            .find((message) => message.id === captionId);
          if (
            row &&
            (isLinkedCaptionMessage(row) || isReservedClientId(row.client_id))
          ) {
            const finishCaption = (caption: BetaMessage) => {
              const current = readMessagePages(
                queryClient.getQueryData(queryKeys.messages(chatId)),
              );
              if (current) {
                queryClient.setQueryData(
                  queryKeys.messages(chatId),
                  replaceOptimistic(current, captionId, caption),
                );
              }
              setJumpMessages((existing) =>
                existing.some((entry) => entry.id === captionId)
                  ? existing.map((entry) =>
                      entry.id === captionId ? caption : entry,
                    )
                  : existing,
              );
              rememberChatMessage(caption);
            };
            void api
              .messageContext(captionId)
              .then((context) => finishCaption(context.message))
              .catch(() => {
                const current = readMessagePages(
                  queryClient.getQueryData(queryKeys.messages(chatId)),
                );
                if (current) {
                  queryClient.setQueryData(
                    queryKeys.messages(chatId),
                    patchMessageInPlace(
                      current,
                      { id: captionId, client_id: row.client_id },
                      { status: "sent" },
                    ),
                  );
                }
                setJumpMessages((existing) =>
                  existing.some((entry) => entry.id === captionId)
                    ? existing.map((entry) =>
                        entry.id === captionId
                          ? { ...entry, status: "sent" }
                          : entry,
                      )
                    : existing,
                );
                refreshNewestPage();
              });
          }
        }
      } else if (event.kind === "retrying" && event.serverMessage) {
        const saved = event.serverMessage;
        setThreadList((current) =>
          current.some(
            (message) =>
              message.id === event.entry.optimistic_id ||
              messageClientId(message) === event.entry.client_id,
          )
            ? current.map((message) =>
                message.id === event.entry.optimistic_id ||
                messageClientId(message) === event.entry.client_id
                  ? saved
                  : message,
              )
            : current,
        );
      } else if (event.kind === "failed") {
        setThreadList((current) =>
          current.map((message) =>
            message.id === event.entry.optimistic_id ||
            messageClientId(message) === event.entry.client_id
              ? {
                  ...message,
                  status: "failed",
                  raw_metadata: event.metadata,
                }
              : message,
          ),
        );
        if (event.entry.body.thread_id) {
          // Never show the raw provider/server send_error message; map the
          // code to the same friendly localized copy as the main chat bubble.
          setThreadError(
            sendErrorDetail({ raw_metadata: event.metadata, status: "failed" }) ??
              t("message.sendError.generic"),
          );
        }
      }
    });
  }, [chatId, rememberChatMessage, refreshNewestPage, showQuoteNotice, t]);

  const outboxMediaFor = useCallback(
    (
      body: BetaMessageCreate,
      mediaHint: OptimisticMediaHint | undefined,
      localMedia: ComposerLocalMedia | undefined,
    ): OutboxMediaInput[] => {
      if (localMedia) {
        const asset = localMedia.asset;
        return [
          {
            asset,
            kind: localMedia.kind,
            file_name: asset.name,
            mime: asset.type,
            ...(body.view_once ? { view_once: true } : {}),
            ...(localMedia.voiceNote
              ? { voice_note: true, kind: "voice" as const }
              : {}),
            ...(typeof (localMedia.width ?? asset.width) === "number"
              ? { width: localMedia.width ?? asset.width }
              : {}),
            ...(typeof (localMedia.height ?? asset.height) === "number"
              ? { height: localMedia.height ?? asset.height }
              : {}),
            ...(typeof (localMedia.durationMs ?? asset.durationMs) === "number"
              ? { duration_ms: localMedia.durationMs ?? asset.durationMs }
              : {}),
            ...(typeof asset.size === "number" ? { size_bytes: asset.size } : {}),
          },
        ];
      }
      const mediaIds = body.media_ids ?? [];
      return mediaIds.map((id) => ({
        uploaded_media_id: id,
        kind:
          mediaHint?.kind === "voice"
            ? ("voice" as const)
            : (mediaHint?.kind ?? ("image" as const)),
        ...(mediaHint?.voiceNote ? { voice_note: true } : {}),
        ...(body.view_once ? { view_once: true } : {}),
      }));
    },
    [],
  );

  const enqueueSendToOutbox = useCallback(
    async (
      body: BetaMessageCreate,
      temp: BetaMessage,
      mediaHint: OptimisticMediaHint | undefined,
      localMedia: ComposerLocalMedia | undefined,
    ) => {
      const userId = auth.user?.id;
      if (!userId) throw new Error(t("err.noSessionToken"));
      const result = await enqueueOutboxMessage({
        userId,
        chatId,
        body,
        media: outboxMediaFor(body, mediaHint, localMedia),
        optimisticId: temp.id,
        convertImagesToJpeg: requiresJpegImageUpload(chat?.source, capabilities),
      });
      return result.entry ?? temp;
    },
    [auth.user?.id, capabilities, chat?.source, chatId, outboxMediaFor, t],
  );

  const send = useCallback(
    (
      body: BetaMessageCreate,
      mediaHint?: OptimisticMediaHint,
      localMedia?: ComposerLocalMedia,
      queue = false,
    ) => {
      setError(null);
      setScheduledFor(null);
      const clientId = body.client_id ?? createClientId();
      const outgoing: BetaMessageCreate = { ...body, client_id: clientId };
      const cache = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      const existingMessages = [
        ...(cache
          ? dedupeMessages(cache.pages.flatMap((page) => page.messages))
          : []),
        ...jumpMessagesRef.current,
      ];
      const localMediaMarker = localMedia
        ? encodeOutboxLocalMediaMarker({
            uri: localMedia.asset.uri,
            name: localMedia.asset.name,
            mime: localMedia.asset.type,
            kind: localMedia.kind,
            ...(localMedia.voiceNote ? { voiceNote: true } : {}),
            ...((localMedia.viewOnce ?? outgoing.view_once)
              ? { viewOnce: true }
              : {}),
            ...(typeof (localMedia.width ?? localMedia.asset.width) === "number"
              ? { width: localMedia.width ?? localMedia.asset.width }
              : {}),
            ...(typeof (localMedia.height ?? localMedia.asset.height) === "number"
              ? { height: localMedia.height ?? localMedia.asset.height }
              : {}),
            ...(typeof (localMedia.durationMs ?? localMedia.asset.durationMs) ===
            "number"
              ? { durationMs: localMedia.durationMs ?? localMedia.asset.durationMs }
              : {}),
            ...(typeof localMedia.asset.size === "number"
              ? { size: localMedia.asset.size }
              : {}),
          })
        : null;
      const duplicateProbe =
        localMediaMarker && !outgoing.media_ids?.length
          ? { ...outgoing, media_ids: [localMediaMarker] }
          : outgoing;
      const duplicate = findDuplicateOutgoingSend(existingMessages, duplicateProbe);
      const retryableFailedDraft =
        duplicate?.reason === "client_id" &&
        duplicate.message.status === "failed" &&
        duplicate.message.id.startsWith("local:");
      if (duplicate && !retryableFailedDraft) {
        // Same staged media/caption (or idempotency key) is already in the
        // chat as a failed or in-flight outgoing row: focus the original
        // bubble instead of inserting a second optimistic row.
        focusExistingMessage(duplicate.message);
        showQuoteNotice(t("message.sendAlreadyPending"));
        return Promise.resolve(duplicate.message);
      }
      const temp = optimisticMessage(
        chatId,
        outgoing,
        auth.user?.id ?? "",
        chat,
        clientId,
        mediaHint,
      );
      // Sending a message ends the peer typing indicator immediately.
      clearRealtimeTyping(chatId);
      if (localMediaMarker && !outgoing.media_ids?.length) {
        temp.pending_media_id = localMediaMarker;
      }
      if (cache) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(cache, temp));
      } else {
        queryClient.setQueryData(queryKeys.messages(chatId), {
          pages: [{ messages: [temp], has_more: false, next_cursor: null }],
          pageParams: [null],
        });
      }
      rememberChatMessage(temp);
      tapLight();
      if (
        shouldFollowTail({
          offsetFromBottom: listMetrics.current.offset,
          threshold: PIN_SLACK,
        })
      ) {
        /*
         * The reader is on the newest message: hold the tail for the next
         * 600 ms. The anchor is disabled at the tail (`listAnchor`), so the
         * cache insert cannot re-anchor the *previous* row, and offset 0 is
         * the newest bubble itself — in an inverted list `index: 0` resolves
         * to the top padding (the composer's height), which is how the new
         * bubble used to land under the bar. The deadline pin re-asserts
         * offset 0 on every content change and tick, so a second send inside
         * the window cannot lose it.
         */
        holdTailPin({
          type: "content",
          now: Date.now(),
          offsetFromBottom: listMetrics.current.offset,
          threshold: PIN_SLACK,
        });
        void listRef.current?.scrollToOffset({ offset: 0, animated: false });
      } else {
        // Sending from up the history: the new bubble is out of view, so go to
        // it the way every chat app does. An explicit offset, because index 0
        // is the composer padding, not the newest message.
        stopTailPin();
        void listRef.current?.scrollToOffset({ offset: 0, animated: true });
      }

      const markFailed = (cause: unknown) => {
        const data = readMessagePages(
          queryClient.getQueryData(queryKeys.messages(chatId)),
        );
        if (data) {
          queryClient.setQueryData(
            queryKeys.messages(chatId),
            patchMessage(data, temp.id, { status: "failed" }),
          );
        }
        setError(describeError(cause));
      };

      // Queue-first: every send (online or offline, text or media) is persisted
      // in the outbox before the composer clears its draft. The optimistic
      // bubble is already on screen; the runner sends it immediately when
      // online and retries with the same client_id on network/server outages.
      const request = sendQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            return await enqueueSendToOutbox(
              outgoing,
              temp,
              mediaHint,
              localMedia,
            );
          } catch (cause) {
            markFailed(cause);
            // Composer keeps the draft/staged media until the outbox entry
            // is persisted; a rejected promise tells it to keep it.
            throw cause;
          }
        });
      sendQueueRef.current = request;
      return request;
    },
    [
      auth.user?.id,
      chat,
      chatId,
      clearRealtimeTyping,
      describeError,
      enqueueSendToOutbox,
      focusExistingMessage,
      holdTailPin,
      rememberChatMessage,
      showQuoteNotice,
      stopTailPin,
      t,
    ],
  );

  const schedule = useCallback(
    (body: BetaMessageCreate, at: Date) => {
      if (offline) {
        setError(offlineCopy("send-message"));
        return;
      }
      setError(null);
      setScheduledFor(null);
      const privateSnapshot = privateReplySnapshotForTarget({
        pending_private_reply: body.private_reply_snapshot ?? null,
      });
      // Scheduled sends do not carry native private-reply fields on this
      // contract, so preserve the quote as clean fallback text instead of
      // losing it or sending an empty prefix.
      const scheduledText = privateSnapshot
        ? privateReplyFallbackBodyText(privateSnapshot, body.text)
        : body.text;
      // A photo batch is queued one row per photo, so return the request and
      // let the composer await it in pick order.
      return api
        .scheduleMessage({
          chat_id: chatId,
          ...(scheduledText ? { text: scheduledText } : {}),
          ...(body.media_ids ? { media_ids: body.media_ids } : {}),
          ...(!privateSnapshot && body.reply_to
            ? { reply_to: body.reply_to }
            : {}),
          ...(body.thread_id ? { thread_id: body.thread_id } : {}),
          send_at: at.toISOString(),
          // Scopes the queued row to this compose action.
          idempotency_key: `${chatId}:${Date.now()}:${Math.random()
            .toString(36)
            .slice(2)}`,
        })
        .then((scheduled) => {
          tapLight();
          setScheduledFor(scheduled.send_at);
          setReplyTo(null);
        })
        .catch((cause: unknown) => {
          setError(
            isUnsupported(cause)
              ? t("chat.scheduleUnsupported")
              : describeError(cause),
          );
        });
    },
    [chatId, offline, t],
  );

  const remindMessageFor = useCallback(
    async (message: BetaMessage, at: Date) => {
      try {
        await api.remindMessage(message.id, at.toISOString());
        tapLight();
      } catch (cause) {
        throw new Error(
          isUnsupported(cause)
            ? t("chat.remindUnsupported")
            : describeError(cause),
        );
      }
    },
    [t],
  );

  const retry = useCallback(
    (message: BetaMessage) => {
      // Always read the freshest cached row: a stale button snapshot can be
      // one render behind a reconciliation or an in-flight retry.
      const latest = findLatestMessage(message);
      // A failed linked caption cannot be posted with its own reserved
      // `ppipac:caption:<uuid>` client id (the server rejects it). Retry the
      // linked media send instead: its original client id + media id + caption
      // text resumes the same pair and resends only the failed caption.
      const captionTarget =
        isLinkedCaptionMessage(latest) || isReservedClientId(latest.client_id)
          ? captionRetryTarget(
              latest,
              findMediaForCaption(latest, visibleMessagesRef.current),
            )
          : null;
      // Any saved failed outgoing row with its idempotency key can be retried,
      // regardless of source: the server claims the failed row by client_id
      // and resends the same body. An optimistic local row is retried by its
      // local id and gets a fresh key when it lacks one.
      if (!canRetryMessage(latest) && !captionTarget) {
        if (latest.status !== "failed") {
          // The row already settled (for example an echo reconciled it while
          // the stale failed button was tapped). Show it instead of resending.
          focusExistingMessage(latest);
          return;
        }
        focusExistingMessage(latest);
        showQuoteNotice(t("message.retryUnavailable"));
        return;
      }
      setError(null);
      const latch = retryingRef.current;
      if (!latch) return;
      // A linked caption posts with the media row's idempotency key, so latch
      // on that request identity while the UI keys stay on the caption row.
      const latchKey = captionTarget
        ? captionTarget.clientId
        : retryLatchKey(latest);
      const uiKeys = captionTarget
        ? [retryLatchKey(latest), latest.id]
        : [latchKey, latest.id];
      const markRetrying = (active: boolean) => {
        setRetryingKeys((current) => {
          const next = new Set(current);
          if (active) {
            for (const uiKey of uiKeys) next.add(uiKey);
          } else {
            for (const uiKey of uiKeys) next.delete(uiKey);
          }
          return next;
        });
      };

      // An outbox-owned bubble (queued offline or permanently failed after a
      // flush) retries through the queue with the same stored client_id, media
      // ids and local files — even while offline it simply requeues.
      const outboxEntry =
        !captionTarget && latest.client_id
          ? getOutboxEntryByClientId(latest.client_id)
          : null;
      if (outboxEntry) {
        setError(null);
        void runLatchedRetry(
          latch,
          latchKey,
          async () => {
            markRetrying(true);
            setJumpMessages((current) =>
              current.some(
                (entry) =>
                  entry.id === latest.id ||
                  messageClientId(entry) === outboxEntry.client_id,
              )
                ? current.map((entry) =>
                    entry.id === latest.id ||
                    messageClientId(entry) === outboxEntry.client_id
                      ? { ...entry, status: "pending", raw_metadata: null }
                      : entry,
                  )
                : current,
            );
            setThreadList((current) =>
              current.some(
                (entry) =>
                  entry.id === latest.id ||
                  messageClientId(entry) === outboxEntry.client_id,
              )
                ? current.map((entry) =>
                    entry.id === latest.id ||
                    messageClientId(entry) === outboxEntry.client_id
                      ? { ...entry, status: "pending", raw_metadata: null }
                      : entry,
                  )
                : current,
            );
            try {
              const ok = await retryOutboxMessage(outboxEntry.client_id);
              if (!ok) {
                focusExistingMessage(latest);
                showQuoteNotice(t("message.retryUnavailable"));
              }
            } finally {
              markRetrying(false);
            }
          },
          () => {
            focusExistingMessage(latest);
            showQuoteNotice(t("message.retrying"));
          },
        );
        return;
      }

      // A failed bubble whose media never reached the outbox (copy/quota/
      // storage error when sending offline) still carries its local asset
      // marker. Retry by re-enqueueing that local file — never by posting the
      // marker as a server media_id.
      const localMarker = !captionTarget
        ? decodeOutboxLocalMediaMarker(latest.pending_media_id, {
            kind:
              latest.kind === "voice"
                ? "audio"
                : latest.kind === "image" ||
                    latest.kind === "video" ||
                    latest.kind === "audio" ||
                    latest.kind === "document" ||
                    latest.kind === "sticker"
                  ? latest.kind
                  : "image",
            viewOnce: latest.view_once,
            voiceNote: latest.kind === "voice",
          })
        : null;
      if (localMarker) {
        setError(null);
        void runLatchedRetry(
          latch,
          latchKey,
          async () => {
            markRetrying(true);
            const patchPending = <T extends BetaMessage>(entry: T): T => ({
              ...entry,
              status: "pending" as const,
              raw_metadata: null,
            });
            try {
              const data = readMessagePages(
                queryClient.getQueryData(queryKeys.messages(chatId)),
              );
              if (data) {
                queryClient.setQueryData(
                  queryKeys.messages(chatId),
                  patchMessageInPlace(
                    data,
                    { id: latest.id, client_id: latest.client_id },
                    { status: "pending", raw_metadata: null },
                    ["failed", "pending"],
                  ),
                );
              }
              setJumpMessages((current) =>
                current.map((entry) =>
                  entry.id === latest.id ? patchPending(entry) : entry,
                ),
              );
              setThreadList((current) =>
                current.map((entry) =>
                  entry.id === latest.id ||
                  (latest.client_id &&
                    messageClientId(entry) === latest.client_id)
                    ? patchPending(entry)
                    : entry,
                ),
              );
              const userId = auth.user?.id;
              if (!userId) throw new Error(t("err.noSessionToken"));
              const clientId = latest.client_id ?? createClientId();
              const privateSnapshot = privateReplySnapshotFromMessage(latest);
              const privateReplyFields = privateSnapshot?.source_message_id
                ? {
                    private_reply_message_id:
                      privateSnapshot.source_message_id,
                    private_reply_snapshot: privateSnapshot,
                  }
                : null;
              const retryText =
                privateSnapshot && !privateSnapshot.source_message_id
                  ? privateReplyFallbackBodyText(privateSnapshot, latest.text)
                  : latest.text;
              const body = {
                client_id: clientId,
                ...(retryText ? { text: retryText } : {}),
                ...(privateReplyFields
                  ? privateReplyFields
                  : latest.reply_to
                    ? { reply_to: latest.reply_to }
                    : {}),
                ...(latest.thread_id ? { thread_id: latest.thread_id } : {}),
                ...(latest.view_once || localMarker.viewOnce
                  ? { view_once: true }
                  : {}),
                ...(latest.pending_mentions &&
                latest.pending_mentions.length > 0
                  ? { mentions: latest.pending_mentions }
                  : {}),
                ...(latest.pending_mention_all ? { mention_all: true } : {}),
              } as BetaMessageCreate;
              const result = await enqueueOutboxMessage({
                userId,
                chatId,
                body,
                optimisticId: latest.id,
                convertImagesToJpeg: requiresJpegImageUpload(
                  chat?.source,
                  capabilities,
                ),
                media: [outboxLocalMediaInput(localMarker, latest.view_once)],
              });
              if (
                result.duplicate === "message" &&
                result.duplicateMessage
              ) {
                focusExistingMessage(result.duplicateMessage);
                showQuoteNotice(t("message.sendAlreadyPending"));
              }
            } catch (cause) {
              const data = readMessagePages(
                queryClient.getQueryData(queryKeys.messages(chatId)),
              );
              if (data) {
                queryClient.setQueryData(
                  queryKeys.messages(chatId),
                  patchMessageInPlace(
                    data,
                    { id: latest.id, client_id: latest.client_id },
                    { status: "failed" },
                    ["pending", "failed"],
                  ),
                );
              }
              setError(describeError(cause));
            } finally {
              markRetrying(false);
            }
          },
          () => {
            focusExistingMessage(latest);
            showQuoteNotice(t("message.retrying"));
          },
        );
        return;
      }

      void runLatchedRetry(
        latch,
        latchKey,
        async () => {
          markRetrying(true);
          try {
            // Retry carries the original row id and idempotency key, so if
            // the first attempt actually reached the server the reply
            // reconciles that row instead of creating a duplicate.
            const clientId = captionTarget
              ? captionTarget.clientId
              : (latest.client_id ?? createClientId());
            // For caption retries the posted client_id belongs to the media
            // row; the caption row is identified by its own id/client_id.
            const retryIdentityClientId = captionTarget
              ? latest.client_id
              : (latest.client_id ?? clientId);
            const retryIdentity = {
              id: latest.id,
              client_id: retryIdentityClientId,
            };
            const data = readMessagePages(
              queryClient.getQueryData(queryKeys.messages(chatId)),
            );
            const pendingPatch = {
              status: "pending" as const,
              ...(latest.client_id ? {} : { client_id: clientId }),
            };
            if (data) {
              queryClient.setQueryData(
                queryKeys.messages(chatId),
                patchMessageInPlace(data, retryIdentity, pendingPatch, [
                  "failed",
                  "pending",
                ]),
              );
            }
            setJumpMessages((current) =>
              current.some(
                (entry) =>
                  entry.id === latest.id &&
                  (entry.status === "failed" || entry.status === "pending"),
              )
                ? current.map((entry) =>
                    entry.id === latest.id &&
                    (entry.status === "failed" || entry.status === "pending")
                      ? { ...entry, ...pendingPatch }
                      : entry,
                  )
                : current,
            );
            // Mentions: an optimistic row still carries the original
            // participant ids. A saved failed row from the server has only the
            // localized `@Name` text (the server stores no mentions metadata
            // on outgoing rows), so map the persisted mention tokens first and
            // fall back to the names still in the text against the current
            // chat participants.
            const mappedMentions =
              latest.pending_mentions && latest.pending_mentions.length > 0
                ? latest.pending_mentions
                : (latest.mentions ?? [])
                    .map(
                      (mention) =>
                        displayParticipants.find(
                          (participant) =>
                            participant.id === mention.token ||
                            participant.id.startsWith(`${mention.token}@`),
                        )?.id ?? null,
                    )
                    .filter((id): id is string => id !== null);
            const mentionIds =
              mappedMentions.length > 0
                ? mappedMentions
                : displayParticipants
                    .filter((participant) => {
                      const name = participant.name?.trim();
                      return Boolean(name && latest.text?.includes(`@${name}`));
                    })
                    .map((participant) => participant.id);
            const privateSnapshot = privateReplySnapshotFromMessage(latest);
            const privateReplyFields = privateSnapshot?.source_message_id
              ? {
                  private_reply_message_id:
                    privateSnapshot.source_message_id,
                  private_reply_snapshot: privateSnapshot,
                }
              : null;
            const retryText =
              privateSnapshot && !privateSnapshot.source_message_id
                ? privateReplyFallbackBodyText(privateSnapshot, latest.text)
                : latest.text;
            const body = captionTarget
              ? ({
                  client_id: captionTarget.clientId,
                  ...(latest.text ? { text: latest.text } : {}),
                  media_ids: [captionTarget.mediaId],
                  ...(captionTarget.replyTo
                    ? { reply_to: captionTarget.replyTo }
                    : {}),
                  ...(captionTarget.threadId
                    ? { thread_id: captionTarget.threadId }
                    : {}),
                  ...(captionTarget.viewOnce ? { view_once: true } : {}),
                  ...(mentionIds.length > 0 ? { mentions: mentionIds } : {}),
                  ...(latest.pending_mention_all ? { mention_all: true } : {}),
                } as BetaMessageCreate)
              : ({
                  client_id: clientId,
                  ...(retryText ? { text: retryText } : {}),
                  ...(latest.media
                    ? { media_ids: [latest.media.id] }
                    : latest.pending_media_id
                      ? { media_ids: [latest.pending_media_id] }
                      : {}),
                  ...(privateReplyFields
                    ? privateReplyFields
                    : latest.reply_to
                      ? { reply_to: latest.reply_to }
                      : {}),
                  ...(latest.thread_id
                    ? { thread_id: latest.thread_id }
                    : {}),
                  ...(latest.view_once ? { view_once: true } : {}),
                  ...(mentionIds.length > 0 ? { mentions: mentionIds } : {}),
                  ...(latest.pending_mention_all
                    ? { mention_all: true }
                    : {}),
                } as BetaMessageCreate);

            try {
              const userId = auth.user?.id;
              if (!userId) throw new Error(t("err.noSessionToken"));
              const result = await enqueueOutboxMessage({
                userId,
                chatId,
                body,
                optimisticId: latest.id,
                convertImagesToJpeg: requiresJpegImageUpload(
                  chat?.source,
                  capabilities,
                ),
              });
              if (
                result.duplicate === "message" &&
                result.duplicateMessage
              ) {
                focusExistingMessage(result.duplicateMessage);
                showQuoteNotice(t("message.sendAlreadyPending"));
              }
            } catch (cause: unknown) {
              const current = readMessagePages(
                queryClient.getQueryData(queryKeys.messages(chatId)),
              );
              let reconciled = false;
              if (current) {
                // An echo may have swapped the row onto a new server id while
                // the request was failing. Only mark a still-pending row
                // failed; never downgrade an already sent/delivered row.
                const matching = current.pages
                  .flatMap((page) => page.messages)
                  .filter(
                    (item) =>
                      item.id === latest.id ||
                      (retryIdentityClientId !== null &&
                        messageClientId(item) === retryIdentityClientId),
                  );
                const pendingRow = matching.find(
                  (item) => item.status === "pending",
                );
                if (pendingRow) {
                  queryClient.setQueryData(
                    queryKeys.messages(chatId),
                    patchMessageInPlace(current, pendingRow, {
                      status: "failed",
                    }),
                  );
                } else if (
                  matching.some(
                    (item) =>
                      item.status === "sent" ||
                      item.status === "delivered" ||
                      item.status === "read",
                  )
                ) {
                  reconciled = true;
                }
              }
              setJumpMessages((existing) =>
                existing.some(
                  (entry) =>
                    entry.id === latest.id &&
                    (entry.status === "pending" ||
                      entry.status === "failed"),
                )
                  ? existing.map((entry) =>
                      entry.id === latest.id &&
                      (entry.status === "pending" ||
                        entry.status === "failed")
                        ? { ...entry, status: "failed" }
                        : entry,
                    )
                  : existing,
              );
              if (!reconciled) setError(describeError(cause));
            }
          } finally {
            markRetrying(false);
          }
        },
        () => {
          // A second tap while the first retry is in flight focuses the
          // existing bubble and never fires another request.
          focusExistingMessage(latest);
          showQuoteNotice(t("message.retrying"));
        },
      );
    },
    [
      auth.user?.id,
      capabilities,
      chat?.source,
      chatId,
      findLatestMessage,
      focusExistingMessage,
      offline,
      displayParticipants,
      rememberChatMessage,
      refreshNewestPage,
      showQuoteNotice,
      t,
    ],
  );

  const submitEdit = useCallback(
    (text: string) => {
      if (!editing) return;
      const target = editing;
      setEditing(null);
      setError(null);
      void api
        .editMessage(target.id, { text })
        .then((saved) => {
          const data = readMessagePages(
            queryClient.getQueryData(queryKeys.messages(chatId)),
          );
          if (data) {
            queryClient.setQueryData(
              queryKeys.messages(chatId),
              patchMessage(data, target.id, saved),
            );
          }
        })
        .catch((cause: unknown) => setError(describeError(cause)));
    },
    [chatId, editing],
  );

  const deleteMessage = useCallback(
    async (message: BetaMessage, forEveryone: boolean) => {
      if (
        message.id.startsWith("local:") &&
        (message.status === "failed" || message.status === "pending")
      ) {
        // A local optimistic bubble has no server UUID to pass to the delete
        // endpoint. A timeout-after-accept may still have left a server row
        // keyed by this client_id, so tombstone it briefly to stop sync/HTTP
        // from resurrecting a row the user already dismissed.
        tombstoneFailedMessage(message);
        if (message.client_id) {
          await cancelOutboxMessage(message.client_id);
        }
        removeCachedMessage(chatId, message.id);
        const remaining = readMessagePages(
          queryClient.getQueryData(queryKeys.messages(chatId)),
        );
        const newest = remaining
          ? (sortNewestFirst(remaining.pages.flatMap((page) => page.messages))[0] ?? null)
          : null;
        const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
        if (rows) {
          queryClient.setQueryData(
            queryKeys.chats,
            sortChats(
              rows.map((row) => {
                if (row.chat.id !== chatId) return row;
                if (newest) {
                  return {
                    ...row,
                    last_message: newest,
                    chat: {
                      ...row.chat,
                      last_message_at: newest.timestamp,
                      last_message_preview: messageSnippet(newest),
                    },
                  };
                }
                if (row.last_message?.id !== message.id) return row;
                return {
                  ...row,
                  last_message: null,
                  chat: { ...row.chat, last_message_preview: "" },
                };
              }),
            ),
          );
        }
        // Recover the true inbox row when no older message is cached locally.
        void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
        void queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId) });
        return;
      }
      // The action sheet catches this and shows it beside the delete buttons.
      if (offline) throw new Error(offlineCopy("delete"));
      const saved = await api.deleteMessage(message.id, forEveryone);
      invalidateChatMedia(chatId);
      if (!forEveryone && message.deleted) {
        // A tombstone deleted for me is hidden, not re-tombstoned: drop it
        // from the log and let the chat row come from the server's update.
        removeCachedMessage(chatId, message.id);
        return;
      }
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, saved),
        );
      }
      rememberChatMessage(saved);
    },
    [chatId, offline, rememberChatMessage],
  );

  /** Call off a message that still waits for its upload. */
  const cancelSending = useCallback(
    (message: BetaMessage) => {
      // The upload may have ended between the drawing and the tap; a message
      // already on the wire must stay visible.
      if (getOutboxEntryByClientId(message.client_id)?.status === "sending") {
        return;
      }
      void deleteMessage(message, false).catch((cause: unknown) =>
        setError(describeError(cause)),
      );
    },
    [deleteMessage],
  );

  const revealMessage = useCallback(
    async (message: BetaMessage) => {
      const saved = await api.revealMessage(message.id);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, saved),
        );
      }
      rememberChatMessage(saved);
    },
    [chatId, rememberChatMessage],
  );

  const markViewed = useCallback(
    (message: BetaMessage) => {
      /*
       * A view-once receipt is a background nicety like mark-read: offline it
       * is simply not sent. The local `viewed_at` patch still happens so the
       * bubble turns into Already viewed and stays that way after a remount.
       */
      const stamp = new Date().toISOString();
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, { viewed_at: stamp }),
        );
      }
      if (offline) return;
      void api.markViewed(message.id).catch((cause: unknown) => {
        setError(describeError(cause));
      });
    },
    [chatId, offline],
  );

  const openChatDetails = useCallback(() => setDetailsOpen(true), []);

  // Separate one-argument callbacks for the composer and the sheets: an inline
  // arrow here would defeat `Composer`'s `memo` on every screen render.
  const cancelReply = useCallback(() => setReplyTo(null), []);
  const cancelEdit = useCallback(() => setEditing(null), []);
  const closeDetails = useCallback(() => setDetailsOpen(false), []);
  /**
   * The Media tab sits in the chat's own info sheet, so a tap closes the sheet
   * and reuses the quote-jump path to load the context window, scroll the
   * message to the middle and tint it. The shared full-screen viewer opens
   * from the message row once it is on screen.
   */
  const openMessageFromMedia = useCallback(
    (messageId: string) => {
      setDetailsOpen(false);
      onQuotePress(messageId);
    },
    [onQuotePress],
  );
  const openPollComposer = useCallback(() => {
    if (canCreatePollNow) setPollOpen(true);
  }, [canCreatePollNow]);

  const patchInCache = useCallback(
    (message: BetaMessage) => {
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(
          queryKeys.messages(chatId),
          patchMessage(data, message.id, message),
        );
      }
      rememberChatMessage(message);
    },
    [chatId, rememberChatMessage],
  );

  const findCachedMessage = useCallback(
    (messageId: string): BetaMessage | null => {
      const data = readMessagePages(
        queryClient.getQueryData(queryKeys.messages(chatId)),
      );
      if (!data) return null;
      for (const page of data.pages) {
        const found = page.messages.find((message) => message.id === messageId);
        if (found) return found;
      }
      return null;
    },
    [chatId],
  );

  const readChatPinned = useCallback((): PinnedMessageSummary[] => {
    const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
    const rowPins = rows?.find((item) => item.chat.id === chatId)?.chat
      .pinned_messages;
    if (Array.isArray(rowPins)) return rowPins;
    const cached = queryClient.getQueryData<BetaChat>(queryKeys.chat(chatId));
    return Array.isArray(cached?.pinned_messages) ? cached.pinned_messages : [];
  }, [chatId]);

  const setChatPins = useCallback(
    (
      updater: (pins: PinnedMessageSummary[]) => PinnedMessageSummary[],
    ) => {
      const rows = queryClient.getQueryData<ChatRow[]>(queryKeys.chats);
      if (rows) {
        let changed = false;
        const nextRows = rows.map((row) => {
          if (row.chat.id !== chatId) return row;
          const previous = Array.isArray(row.chat.pinned_messages)
            ? row.chat.pinned_messages
            : [];
          const next = updater(previous);
          if (next === previous) return row;
          changed = true;
          return {
            ...row,
            chat: { ...row.chat, pinned_messages: next },
          };
        });
        if (changed) queryClient.setQueryData(queryKeys.chats, nextRows);
      }
      const cachedChat = queryClient.getQueryData<BetaChat>(
        queryKeys.chat(chatId),
      );
      if (cachedChat) {
        const previous = Array.isArray(cachedChat.pinned_messages)
          ? cachedChat.pinned_messages
          : [];
        const next = updater(previous);
        if (next !== previous) {
          queryClient.setQueryData(queryKeys.chat(chatId), {
            ...cachedChat,
            pinned_messages: next,
          });
        }
      }
    },
    [chatId],
  );

  const patchPinFieldsLocal = useCallback(
    (
      messageId: string,
      fields: Pick<BetaMessage, "pinned_at" | "pinned_until" | "pinned_by">,
      replacement?: BetaMessage,
    ) => {
      const cached = findCachedMessage(messageId);
      if (replacement) {
        patchInCache(replacement);
      } else if (cached) {
        patchInCache({ ...cached, ...fields });
      }
      setJumpMessages((current) => {
        let changed = false;
        const next = current.map((item) => {
          if (item.id !== messageId) return item;
          changed = true;
          return replacement ?? { ...item, ...fields };
        });
        return changed ? next : current;
      });
    },
    [findCachedMessage, patchInCache],
  );

  const createPoll = useCallback(
    async (poll: PollCreate) => {
      const saved = await api.createPoll(chatId, poll);
      const data = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (data) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(data, saved));
      }
      rememberChatMessage(saved);
      appendSentNotificationForMessage(saved, { chatId });
      tapLight();
    },
    [chatId, rememberChatMessage],
  );

  const voteOnPoll = useCallback(
    async (message: BetaMessage, optionIds: string[]) => {
      if (!message.poll || !auth.user) return;
      // Thrown before the optimistic ballot, so the card rolls back cleanly and
      // prints the reason inline where the vote was tapped.
      if (offline) throw new Error(offlineCopy("vote"));
      setPollBusyId(message.id);
      const optimistic = applyPollVote(message.poll, optionIds, {
        id: auth.user.id,
        name: shownName(auth.user),
      });
      patchInCache({ ...message, poll: optimistic });
      try {
        const updated = await api.votePoll(message.id, optionIds);
        patchInCache({ ...message, poll: updated });
      } catch (cause) {
        // Put the pre-vote ballot back first, independent of the network: a
        // refresh that also fails (offline) must not leave the refused vote in
        // the cache. The card rolls its selection back from the same truth.
        patchInCache(message);
        // A fresh read can still add the server's real ballot and totals; it
        // improves the rollback, but is never what performs it.
        const fresh = await api.poll(message.id).catch(() => null);
        const restored = rollbackPollVote(message.poll, fresh);
        if (restored !== message.poll) patchInCache({ ...message, poll: restored });
        // The card maps the code itself (`voteErrorMessage`) so a raw server
        // string never becomes the line printed inside the poll.
        throw cause;
      } finally {
        setPollBusyId(null);
      }
    },
    [auth.user, offline, patchInCache],
  );

  const closePoll = useCallback(
    async (message: BetaMessage) => {
      if (!message.poll) return;
      setPollBusyId(message.id);
      setError(null);
      try {
        const updated = await api.closePoll(message.id);
        patchInCache({ ...message, poll: updated });
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setPollBusyId(null);
      }
    },
    [patchInCache],
  );

  const openThread = useCallback(
    (message: BetaMessage) => {
      const threadId = message.thread_id;
      // Threads only exist where a bridge already assigned a thread id; there
      // is no thread-creation endpoint and no bridge that mints thread ids.
      if (!threadId) return;
      const loaded = flatMessagesRef.current;
      const root = loaded.find((candidate) => candidate.id === threadId) ?? message;
      setThreadRoot(root);
      setThreadError(null);
      setThreadList(threadReplies(loaded, threadId));
      // Thread history rides the regular message list, filtered by thread_id.
      void api
        .messages(chatId, { thread_id: threadId, limit: 100 })
        .then((page) => {
          setThreadList(
            threadReplies([...flatMessagesRef.current, ...page.messages], threadId),
          );
        })
        .catch((cause: unknown) => {
          // Surface failures honestly: a 404/409 from the server is real feedback
          // about the thread, not something to swallow quietly.
          setThreadError(describeError(cause));
        });
    },
    [chatId],
  );

  const closeThread = useCallback(() => {
    setThreadRoot(null);
    setThreadList([]);
    setThreadError(null);
  }, []);

  const sendThreadReply = useCallback(
    (text: string) => {
      const root = threadRoot;
      const threadId = root?.thread_id;
      // Only messages that already belong to a thread can be replied to; there
      // is no thread-creation path, so never invent a thread id. Sending is
      // also gated on the source capability, not just the UI affordance.
      if (!root || !threadId || !capabilities.threads) {
        if (!threadId) setThreadError(null);
        return;
      }
      setThreadSending(true);
      setThreadError(null);
      const clientId = createClientId();
      const body: BetaMessageCreate = {
        client_id: clientId,
        text,
        reply_to: root.id,
        thread_id: threadId,
      };
      const temp = optimisticMessage(
        chatId,
        body,
        auth.user?.id ?? "",
        chat,
        clientId,
      );
      const cache = readMessagePages(queryClient.getQueryData(queryKeys.messages(chatId)));
      if (cache) {
        queryClient.setQueryData(queryKeys.messages(chatId), insertMessage(cache, temp));
      } else {
        queryClient.setQueryData(queryKeys.messages(chatId), {
          pages: [{ messages: [temp], has_more: false, next_cursor: null }],
          pageParams: [null],
        });
      }
      setThreadList((current) => [...current, temp]);

      const markThreadFailed = (cause: unknown) => {
        const data = readMessagePages(
          queryClient.getQueryData(queryKeys.messages(chatId)),
        );
        if (data) {
          queryClient.setQueryData(
            queryKeys.messages(chatId),
            patchMessage(data, temp.id, { status: "failed" }),
          );
        }
        setThreadList((current) =>
          current.map((message) =>
            message.id === temp.id ? { ...message, status: "failed" } : message,
          ),
        );
        setThreadError(describeError(cause));
      };
      const enqueueThreadReply = async () => {
        const userId = auth.user?.id;
        if (!userId) throw new Error(t("err.noSessionToken"));
        return enqueueOutboxMessage({
          userId,
          chatId,
          body,
          media: [],
          optimisticId: temp.id,
        });
      };

      // Queue-first like the main composer: persist locally, show the
      // optimistic reply immediately, and let the outbox runner send/retry.
      const request = sendQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          try {
            return await enqueueThreadReply();
          } catch (cause) {
            markThreadFailed(cause);
            return undefined;
          } finally {
            setThreadSending(false);
          }
        });
      sendQueueRef.current = request;
    },
    [
      auth.user?.id,
      capabilities,
      chat,
      chatId,
      t,
      threadRoot,
    ],
  );

  const toggleReactionFor = useCallback(
    (message: BetaMessage, emoji: string): boolean | Promise<boolean> => {
      if (!auth.user) return false;
      if (!capabilities.reactions) {
        setError(t("chat.reactionsUnavailable"));
        return false;
      }
      // Before the optimistic chip: a reaction that visibly lands and then
      // rolls back is worse than one line saying it needs a connection.
      if (offline) {
        setError(offlineCopy("react"));
        return false;
      }
      const userId = auth.user.id;
      const machine = reactionMachineRef.current!;
      // Read the newest cached row (not the row's render prop) so two rapid
      // taps toggle from the reaction that is actually on screen.
      const latest = findCachedMessage(message.id) ?? message;
      const plan = machine.begin({
        messageId: message.id,
        userId,
        reactions: latest.reactions,
        emoji,
      });
      patchInCache({ ...latest, reactions: plan.optimistic });
      // The chip is a small visual change; announce it for screen readers.
      AccessibilityInfo.announceForAccessibility(
        plan.removing
          ? t("chat.reactionRemoved")
          : t("chat.reactionAdded", { emoji }),
      );

      const runStep = async (step: ReactionStep): Promise<boolean> => {
        try {
          const saved =
            step.kind === "react"
              ? await api.react(message.id, step.emoji)
              : await api.unreact(message.id, step.emoji);
          const savedReactions = Array.isArray(saved.reactions)
            ? saved.reactions
            : latest.reactions;
          const result = machine.settle(message.id, {
            ok: true,
            reactions: savedReactions,
          });
          if (result.applyEcho) {
            const local = findCachedMessage(message.id);
            patchInCache({
              ...saved,
              reactions: mergeReactionEcho(
                local?.reactions ?? savedReactions,
                savedReactions,
              ),
            });
            return true;
          }
          if (result.next) return runStep(result.next);
          return true;
        } catch (cause) {
          const result = machine.settle(message.id, { ok: false });
          if (result.next) return runStep(result.next);
          if (result.rollback) {
            const local = findCachedMessage(message.id);
            if (local) {
              patchInCache({
                ...local,
                reactions: rollbackOwnReaction(
                  local.reactions,
                  userId,
                  result.rollbackOwn,
                ),
              });
            }
          }
          if (result.failed) {
            setError(
              isUnsupported(cause)
                ? t("chat.reactionsUnsupported")
                : describeError(cause),
            );
            return false;
          }
          return true;
        }
      };

      return plan.step ? runStep(plan.step) : Promise.resolve(true);
    },
    [
      auth.user,
      capabilities,
      offline,
      patchInCache,
      findCachedMessage,
      t,
    ],
  );

  const starMessageFor = useCallback(
    async (message: BetaMessage, starred: boolean) => {
      patchInCache({ ...message, starred });
      try {
        const saved = await api.setStarred(message.id, starred);
        patchInCache(saved);
      } catch (cause) {
        patchInCache({ ...message, starred: !starred });
        throw new Error(
          isUnsupported(cause)
            ? t("chat.savedUnsupported")
            : describeError(cause),
        );
      }
    },
    [patchInCache, t],
  );

  /**
   * Pin or unpin one message with an optimistic cache + banner update. A
   * refused request reverts both, then rethrows friendly copy for the action
   * sheet or the screen notice. The server's chat.updated/message.updated
   * broadcasts reconcile the same caches for other devices.
   */
  const applyPinChange = useCallback(
    async (
      messageId: string,
      durationSeconds: number | null,
      knownMessage?: BetaMessage | null,
      knownSummary?: PinnedMessageSummary | null,
    ) => {
      if (pinBusyRef.current.has(messageId)) return;
      pinBusyRef.current.add(messageId);
      const pinning = durationSeconds !== null;
      setError(null);
      try {
        if (offline) throw new Error(offlineCopy("pin"));
        const base = knownMessage ?? findCachedMessage(messageId);
        const cachedBase = base
          ? findCachedMessage(messageId) ?? base
          : null;
        const previousSummary =
          readChatPinned().find((pin) => pin.id === messageId) ??
          knownSummary ??
          null;
        const previousFields = {
          pinned_at: cachedBase?.pinned_at ?? null,
          pinned_until: cachedBase?.pinned_until ?? null,
          pinned_by: cachedBase?.pinned_by ?? null,
        };
        const now = Date.now();
        let optimisticFields: Pick<
          BetaMessage,
          "pinned_at" | "pinned_until" | "pinned_by"
        >;
        let optimisticSummary: PinnedMessageSummary | null = null;
        if (pinning) {
          if (!cachedBase) throw new Error(t("chat.pinBadRequest"));
          const pinnedAt = new Date(now).toISOString();
          const pinnedUntil = new Date(
            now + durationSeconds * 1000,
          ).toISOString();
          const pinnedBy = auth.user?.id ?? null;
          optimisticFields = {
            pinned_at: pinnedAt,
            pinned_until: pinnedUntil,
            pinned_by: pinnedBy,
          };
          optimisticSummary = pinnedSummaryForMessage(
            { ...cachedBase, ...optimisticFields },
            now,
          );
        } else {
          optimisticFields = {
            pinned_at: null,
            pinned_until: null,
            pinned_by: null,
          };
        }
        if (cachedBase) patchPinFieldsLocal(messageId, optimisticFields);
        if (pinning && optimisticSummary) {
          const summary = optimisticSummary;
          setChatPins((pins) => upsertPinnedSummary(pins, summary, now));
        } else {
          setChatPins((pins) => removePinnedSummary(pins, messageId));
        }
        try {
          const saved =
            pinning && durationSeconds !== null
              ? await api.pinMessage(messageId, { durationSeconds })
              : await api.unpinMessage(messageId);
          patchPinFieldsLocal(messageId, {}, saved);
          const savedAt = Date.now();
          const savedSummary = isMessagePinned(saved, savedAt)
            ? pinnedSummaryForMessage(saved, savedAt)
            : null;
          setChatPins((pins) => {
            const cleaned = removePinnedSummary(pins, messageId);
            return savedSummary
              ? upsertPinnedSummary(cleaned, savedSummary, savedAt)
              : cleaned;
          });
        } catch (cause) {
          if (cachedBase) patchPinFieldsLocal(messageId, previousFields);
          const createdAt = Date.now();
          setChatPins((pins) => {
            const cleaned = removePinnedSummary(pins, messageId);
            if (previousSummary && isPinActive(previousSummary.pinned_until, createdAt)) {
              return upsertPinnedSummary(cleaned, previousSummary, createdAt);
            }
            return cleaned;
          });
          throw new Error(
            pinErrorMessage(
              cause,
              pinning ? "chat.pinFailed" : "chat.pinUnpinFailed",
            ),
          );
        }
      } finally {
        pinBusyRef.current.delete(messageId);
      }
    },
    [
      auth.user?.id,
      findCachedMessage,
      offline,
      patchPinFieldsLocal,
      readChatPinned,
      setChatPins,
      t,
    ],
  );

  const pinMessageFor = useCallback(
    async (message: BetaMessage, durationSeconds?: number | null) => {
      if (durationSeconds === undefined) {
        setPinTarget(message);
        return;
      }
      await applyPinChange(message.id, durationSeconds, message);
    },
    [applyPinChange],
  );

  const unpinPinned = useCallback(
    (pin: PinnedMessageSummary) => {
      void applyPinChange(pin.id, null, null, pin).catch((cause: unknown) => {
        setError(
          cause instanceof Error ? cause.message : t("chat.pinUnpinFailed"),
        );
      });
    },
    [applyPinChange, t],
  );

  const exportConversation = useCallback(async () => {
    const lines = [...flatMessages].reverse().map((message) => {
      const author = senderLabel(message, {
        chatTitle,
        direct: directChat,
        names: participantNames,
        phones: participantPhoneLabels,
      });
      const archived = message.deleted ? `${t("chat.exportArchived")} ` : "";
      return `${formatFullTimestamp(message.timestamp)} · ${author}: ${archived}${messageSnippet(message)}`;
    });
    const body = `${chatTitle}\n${sourceLabel(chat?.source ?? "local")}\n\n${lines.join("\n")}`;
    try {
      const outcome = await shareText({ title: chatTitle, message: body });
      if (outcome === "dismissed") return;
    } catch {
      await Clipboard.setStringAsync(body);
      setError(t("chat.exportCopied"));
    }
  }, [
    chat?.source,
    chatTitle,
    directChat,
    flatMessages,
    participantNames,
    participantPhoneLabels,
    t,
  ]);

  const shareMessageFor = useCallback(
    async (message: BetaMessage) => {
      const sender = senderLabel(message, {
        chatTitle,
        direct: directChat,
        names: participantNames,
        phones: participantPhoneLabels,
      });
      const context =
        directChat || sender === chatTitle
          ? chatTitle
          : t("share.fromChat", { sender, chat: chatTitle });
      const url = buildChatDeepLink(chatId, message.id) ?? undefined;
      const kindLabel = message.media
        ? message.media.kind === "video"
          ? t("media.kind.video")
          : message.media.kind === "audio"
            ? t("media.kind.audio")
            : message.media.kind === "document"
              ? t("media.kind.document")
              : message.media.kind === "sticker"
                ? t("media.kind.sticker")
                : message.media.kind === "image"
                  ? t("media.kind.photo")
                  : t("media.kind.media")
        : null;
      const poll = message.poll ?? null;
      let payload;
      if (poll) {
        const totals = new Map(
          (poll.totals ?? []).map((total) => [total.option_id, total.count]),
        );
        payload = buildPollSharePayload({
          question: poll.question,
          options: poll.options.map((option) => ({
            text: option.text,
            count: poll.counts_partial ? null : (totals.get(option.id) ?? null),
          })),
          context,
          title: t("chat.shareMessage"),
          url,
        });
      } else {
        payload = buildMessageSharePayload({
          text: message.text ?? message.transcript ?? null,
          kindLabel,
          context,
          title: t("chat.shareMessage"),
          url,
        });
      }
      try {
        if (message.media) {
          await shareMediaWithFallback({
            media: message.media,
            reveal: Boolean(message.deleted),
            dialogTitle: t("media.shareKind", {
              kind: (kindLabel ?? t("media.kind.media")).toLowerCase(),
            }),
            mimeType: message.media.mime_type,
            fallback: payload,
          });
        } else if (payload) {
          await shareText(payload);
        } else {
          throw new Error(t("share.nothingToShare"));
        }
      } catch {
        throw new Error(t("chat.shareMessageFailed"));
      }
    },
    [
      chatId,
      chatTitle,
      directChat,
      participantNames,
      participantPhoneLabels,
      t,
    ],
  );

  const revealForRow = useCallback(
    (message: BetaMessage) => {
      const reveal = () => {
        void revealMessage(message).catch((cause: unknown) =>
          setError(describeError(cause)),
        );
      };
      if (!confirmReveal) {
        reveal();
        return;
      }
      dialog.show({
        title: t("chat.revealTitle"),
        message: t("chat.revealBody"),
        actions: [
          { label: t("common.cancel"), cancel: true },
          { label: t("chat.reveal"), onPress: reveal },
        ],
      });
    },
    [confirmReveal, dialog, revealMessage, t],
  );

  const renderItem = useCallback(
    ({ item }: { item: ConversationItem }) => {
      if (item.kind === "day") return <DaySeparator label={item.label} />;
      if (item.kind === "album") {
        const oldest = item.messages[0]!;
        return (
          <AlbumRow
            messages={item.messages}
            showMeta={item.showMeta}
            showTime={item.showTime}
            direct={directChat}
            senderName={senderLabel(oldest, {
              chatTitle,
              direct: directChat,
              names: participantNames,
              phones: participantPhoneLabels,
            })}
            source={chat?.source ?? "local"}
            quoteHighlighted={
              item.messages.some((message) => message.id === quoteFlashId) ||
              item.messages.some((message) => message.id === highlightId)
            }
            onViewed={markViewed}
            onActions={setActionMessage}
            onSenderPress={setProfileSender}
          />
        );
      }
      // An Instagram split send arrives as two linked rows; the visual item
      // draws the caption inside the media bubble and keeps the raw arrays for
      // replies, unread counts and the viewer queue untouched.
      const primary = item.kind === "mediaGroup" ? item.media : item.message;
      const captionMessage =
        item.kind === "mediaGroup" ? item.caption : null;
      const message = captionMessage
        ? groupedMediaForDisplay(primary, captionMessage)
        : primary;
      const itemMessages = captionMessage
        ? [primary, captionMessage]
        : [primary];
      const replyTargetId = primary.reply_to ?? primary.reply?.id ?? null;
      const loadedReplyTarget = replyTargetId
        ? (repliesRef.current.get(replyTargetId) ?? null)
        : null;
      const replyContextEntry =
        replyTargetId && !loadedReplyTarget
          ? replyContextEntriesRef.current.get(replyTargetId)
          : undefined;
      const replyTarget =
        loadedReplyTarget ??
        (replyContextEntry?.status === "ready"
          ? replyContextEntry.target
          : null);
      const replyUnavailable = Boolean(
        replyTargetId &&
          !replyTarget &&
          replyContextEntry?.status === "unavailable",
      );
      const primaryEntry = primary.client_id
        ? outboxByClientId.get(primary.client_id.trim())
        : undefined;
      const primarySendState = messageSendState(
        primary,
        primaryEntry,
        retryingKeys.has(retryLatchKey(primary)) ||
          retryingKeys.has(primary.id),
      );
      const captionEntry = captionMessage?.client_id
        ? outboxByClientId.get(captionMessage.client_id.trim())
        : undefined;
      const captionSendState = captionMessage
        ? messageSendState(
            captionMessage,
            captionEntry,
            retryingKeys.has(retryLatchKey(captionMessage)) ||
              retryingKeys.has(captionMessage.id),
          )
        : { queued: false, retrying: false };
      return (
        <MessageRow
          message={message}
          captionMessage={captionMessage}
          chatTitle={chatTitle}
          showMeta={item.showMeta}
          showTime={item.showTime}
          direct={directChat}
          mentionNames={mentionNames}
          participantNames={participantNames}
          participantPhones={participantPhoneLabels}
          selfIds={selfIds}
          readerNames={readerLookup.names}
          readerPhones={readerLookup.phones}
          highlighted={itemMessages.some((entry) => entry.id === highlightId)}
          quoteHighlighted={itemMessages.some(
            (entry) => entry.id === quoteFlashId,
          )}
          animateEntrance={
            entranceIdsRef.current.has(messageKey(primary)) ||
            (captionMessage !== null &&
              entranceIdsRef.current.has(messageKey(captionMessage)))
          }
          showSeenBy={itemMessages.some(
            (entry) => entry.id === latestSeenByIdRef.current,
          )}
          accountBacked={pollVotingAccount}
          directory={pollDirectory}
          captionRetryable={
            captionMessage
              ? retryableCaptionIdsRef.current.has(captionMessage.id)
              : item.kind === "message" &&
                retryableCaptionIdsRef.current.has(primary.id)
          }
          queued={primarySendState.queued}
          retrying={primarySendState.retrying}
          captionQueued={captionSendState.queued}
          captionRetrying={captionSendState.retrying}
          onQuotePress={onQuotePress}
          onPrivateQuotePress={onPrivateQuotePress}
          replyMessage={replyTarget}
          replyUnavailable={replyUnavailable}
          capabilities={capabilities}
          source={chat?.source ?? "local"}
          userId={auth.user?.id ?? ""}
          threadCount={
            primary.thread_id
              ? Math.max(
                  0,
                  (threadCounts.get(primary.thread_id) ?? 0) -
                    (primary.id === primary.thread_id ? 0 : 1),
                )
              : 0
          }
          pollBusy={pollBusyId === primary.id}
          linkPreviewsDisabled={linkPreviewsDisabled}
          onReply={setReplyTo}
          onActions={setActionMessage}
          onOpenSeenBy={setSeenByMessage}
          onOpenReactions={openReactions}
          onSenderPress={setProfileSender}
          onRetry={retry}
          onCancelSending={cancelSending}
          onViewed={markViewed}
          onReveal={revealForRow}
          onOpenThread={openThread}
          onVotePoll={voteOnPoll}
          onClosePoll={closePoll}
          onToggleReaction={toggleReactionFor}
        />
      );
    },
    [
      auth.user?.id,
      capabilities,
      chat?.source,
      chatTitle,
      closePoll,
      directChat,
      highlightId,
      linkPreviewsDisabled,
      markViewed,
      mentionNames,
      onPrivateQuotePress,
      onQuotePress,
      openReactions,
      openThread,
      outboxByClientId,
      participantNames,
      participantPhoneLabels,
      readerLookup.names,
      readerLookup.phones,
      selfIds,
      pollBusyId,
      pollDirectory,
      pollVotingAccount,
      quoteFlashId,
      replyContextRevision,
      retry,
      retryingKeys,
      revealForRow,
      threadCounts,
      toggleReactionFor,
      voteOnPoll,
    ],
  );

  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: { viewableItems: ViewToken<ConversationItem>[] }) => {
      const next = new Set<string>();
      for (const token of viewableItems) {
        if (!token.isViewable) continue;
        const item = token.item;
        if (item.kind === "message") next.add(item.message.id);
        else if (item.kind === "album") {
          for (const message of item.messages) next.add(message.id);
        }
      }
      setVisibleVideoIds((previous) => {
        if (
          previous.size === next.size &&
          [...next].every((id) => previous.has(id))
        ) {
          return previous;
        }
        return next;
      });
    },
    [],
  );

  const onListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      // Record the geometry the page loader needs. Plain number writes into a
      // ref, no allocation and no state, so this stays out of the frame budget.
      listMetrics.current.offset = contentOffset.y;
      listMetrics.current.contentHeight = contentSize.height;
      listMetrics.current.visibleLength = layoutMeasurement.height;
      // The anchor's answer: off at the tail (an insert must not re-anchor the
      // old newest row), on up the history (keep the reader's row in place).
      // Only a flip touches React state; the scroll handler stays allocation-free.
      const nextAtTail = anchorDisabledAtTail({
        offsetFromBottom: contentOffset.y,
        threshold: PIN_SLACK,
      });
      if (nextAtTail !== atTailRef.current) {
        atTailRef.current = nextAtTail;
        setAtTail(nextAtTail);
      }
      const next = contentOffset.y > LATEST_PILL_THRESHOLD;
      // Only touch React state when the pill actually has to appear or go; a
      // setState per scroll frame is what makes a reversal stutter.
      if (next !== jumpShown.current) {
        jumpShown.current = next;
        setShowJump(next);
      }
    },
    [],
  );

  /**
   * The only thing that may clear the send pin early: a finger that leaves the
   * slack. Inside it the deadline stands, because FlashList's offset
   * correction scrolls the list by the new row's height right after a send and
   * treating that programmatic scroll as "the reader moved up" is how the old
   * belt disarmed itself in the exact frame it was armed for.
   */
  const onScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      holdTailPin({
        type: "drag",
        now: Date.now(),
        offsetFromBottom: event.nativeEvent.contentOffset.y,
        threshold: PIN_SLACK,
      });
    },
    [holdTailPin],
  );

  /**
   * Keeps the tail pinned while the deadline runs, and arms a fresh window
   * when content grows under a reader who is already at the tail (an incoming
   * message). The send path pauses FlashList's offset correction; this is the
   * belt for a build where the pause is missed or the native anchor
   * re-evaluates anyway.
   */
  const onContentGrow = useCallback(() => {
    // A quote jump is moving the list away from the tail; a pin armed now
    // would re-assert offset 0 and fight the scroll.
    if (quoteJumping.current) return;
    holdTailPin({
      type: "content",
      now: Date.now(),
      offsetFromBottom: listMetrics.current.offset,
      threshold: PIN_SLACK,
    });
    reassertTailPin();
  }, [holdTailPin, reassertTailPin]);

  const jumpToLatest = useCallback(() => {
    jumpShown.current = false;
    setShowJump(false);
    tapLight();
    void listRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, []);

  /**
   * The inverted list reports its end at the visual top, so this is the history
   * page loader. Three guards, all of them for the same failure: FlashList
   * re-arms `onEndReached` whenever the data array is replaced, which happens on
   * every incoming message, reaction or receipt, so a reader sitting at the top
   * could start a page load mid-flick, which re-renders the list under the
   * finger. A rejected request caused only by the cooldown is retried once
   * instead of being dropped.
   */
  const loadOlder = useCallback(() => {
    const query = olderQuery.current;
    const plan = planOlderPageLoad({
      hasMore: query.hasMore,
      fetching: query.fetching,
      nearTop: isNearInvertedTop({
        ...listMetrics.current,
        // Our metrics are one frame behind FlashList's: its `checkBounds` runs
        // before the user `onScroll` handler that records them. Staying a
        // little more permissive than the list's own 0.5 threshold means a
        // genuine load at the top is never blocked, while a reversal thousands
        // of pixels down the history still is.
        threshold: 0.75,
      }),
      lastCallAt: olderCallAt.current,
      now: Date.now(),
    });
    if (plan.load) {
      olderCallAt.current = Date.now();
      query.fetch();
      return;
    }
    if (plan.retryInMs > 0 && !olderRetry.current) {
      olderRetry.current = setTimeout(() => {
        olderRetry.current = null;
        loadOlder();
      }, plan.retryInMs);
    }
  }, []);

  useEffect(
    () => () => {
      if (olderRetry.current) clearTimeout(olderRetry.current);
    },
    [],
  );

  const empty = () => {
    if (messagesQuery.isPending) return <MessageSkeleton />;
    if (messagesQuery.isError) {
      return (
        <EmptyState
          title={t("chat.messagesLoadFailed")}
          body={describeError(messagesQuery.error)}
          action={
            <Pressable
              accessibilityRole="button"
              onPress={() => void messagesQuery.refetch()}
              style={styles.retry}
            >
              <AppText variant="body" color={colors.ink}>
                {t("common.tryAgain")}
              </AppText>
            </Pressable>
          }
        />
      );
    }
    if (search.trim()) {
      return (
        <EmptyState
          title={t("chat.searchNoMatches")}
          body={t("search.noMatchBody")}
        />
      );
    }
    // A 1:1 ppipac room is private between two accounts; only the shared lobby
    // chat is readable by the whole instance, so say which one this is.
    return chat?.source === "local" && (chat?.kind ?? "direct") !== "direct" ? (
      <EmptyState
        title={t("chat.lobbyQuietTitle")}
        body={t("chat.lobbyQuietBody")}
      />
    ) : (
      <EmptyState
        title={t("chat.noMessagesTitle")}
        body={
          chat?.source === "local"
            ? t("chat.noMessagesLocalBody")
            : t("chat.noMessagesBody")
        }
      />
    );
  };

  const footer = messagesQuery.isFetchingNextPage ? (
    <View style={styles.older}>
      <ActivityIndicator size="small" color={colors.moss} />
      <AppText variant="micro">{t("chat.loadingOlder")}</AppText>
    </View>
  ) : !messagesQuery.hasNextPage && flatMessages.length > 0 ? (
    <View style={styles.older}>
      <Rule style={{ width: 40 }} />
      <AppText variant="micro">{t("chat.beginning")}</AppText>
      <Rule style={{ width: 40 }} />
    </View>
  ) : (
    <View style={{ height: 12 }} />
  );

  return (
    <TabSwipe current={clipPalRoom ? "clipPal" : null}>
    <Screen edges={["top"]}>
      {/* The doodle only exists in WhatsApp mode, but a wallpaper image is a
          user choice and shows in every chat. The component returns null when
          there is nothing to paint. */}
      <ChatWallpaper chatId={chatId} />
      <View style={styles.header}>
        <IconButton
          icon="back"
          label={t("chat.backToConversations")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <Pressable
          onPress={openChatDetails}
          style={styles.headerBody}
          accessibilityRole="button"
          accessibilityLabel={t("chat.openDetails", { title: chatTitle })}
        >
          <ChatAvatar
            chatId={chatId}
            title={chatTitle}
            size={appearanceMode.id === "whatsapp" ? 40 : 32}
            enabled={sourceHasProfilePhotos(chat?.source)}
            enlarge
          />
          <View style={styles.headerText}>
            <AppText style={styles.headerTitle} numberOfLines={1}>
              {chatTitle}
            </AppText>
            <View style={styles.headerMeta}>
              <AppText variant="micro" numberOfLines={1}>
                {headerSubtitle}
                {multiAccount && account ? ` · ${account.display_name}` : ""}
                {chat?.kind === "channel" ? ` · ${t("chat.channel")}` : ""}
              </AppText>
            </View>
          </View>
        </Pressable>
        {callPhone ? (
          <IconButton
            icon="phone"
            label={t("call.button")}
            onPress={callPeer}
          />
        ) : null}
        <IconButton
          icon="search"
          label={t("chat.searchAllMessages")}
          onPress={() => {
            setSearchOpen((value) => !value);
            if (searchOpen) setSearch("");
          }}
        />
        {/* No "more": it opened the same sheet as the title. The title tap is
            the one door to details. */}
      </View>
      <Rule />

      <OfflineBanner style={styles.errorWrap} />

      {chat?.source === "local" ? (
        <View style={styles.localBanner}>
          <AppText variant="micro">
            <AppText variant="micro" color={colors.ink} style={styles.localBannerTitle}>
              {t("chat.serverLocalTitle")}
            </AppText>{" "}
            {t("chat.serverLocalBody")}
          </AppText>
        </View>
      ) : null}

      {searchOpen ? (
        <View style={styles.searchRow}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder={t("chat.searchAllMessages")}
            placeholderTextColor={colors.moss}
            accessibilityLabel={t("chat.searchAllMessages")}
            autoCapitalize="none"
            autoCorrect={false}
            selectionColor={colors.signal}
            style={styles.searchInput}
          />
          {search.trim().length > 0 ? (
            <AppText variant="micro">
              {visibleMessages.length === 1
                ? t("chat.matchOne")
                : t("chat.matchOther", { count: visibleMessages.length })}
            </AppText>
          ) : null}
          <IconButton
            icon="close"
            label={t("chat.closeSearch")}
            size={16}
            color={colors.moss}
            onPress={() => {
              setSearch("");
              setSearchOpen(false);
            }}
          />
        </View>
      ) : null}

      {scheduledFor ? (
        <View style={styles.errorWrap}>
          <Notice
            tone="signal"
            action={
              <TextButton onPress={() => router.push("/(app)/scheduled")} color={colors.ink}>
                {t("chat.view")}
              </TextButton>
            }
          >
            {t("chat.scheduledFor", { time: formatDueTime(scheduledFor) })}
          </Notice>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorWrap}>
          <Notice tone={isOfflineNotice(error) ? "offline" : "danger"}>{error}</Notice>
        </View>
      ) : null}

      {quoteNotice ? (
        <View style={styles.errorWrap}>
          <Notice tone="plain">{quoteNotice}</Notice>
        </View>
      ) : null}

      {currentPin ? (
        <View style={styles.pinnedBanner}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("chat.pinnedJumpA11y", {
              snippet: pinSnippet(currentPin),
            })}
            onPress={() => jumpToPinnedMessage(currentPin.id)}
            style={({ pressed }) => [
              styles.pinnedMain,
              pressed ? { opacity: 0.72 } : null,
            ]}
          >
            <Icon name="pin" size={16} color={colors.moss} />
            <View style={styles.pinnedText}>
              <AppText
                variant="micro"
                color={colors.moss}
                numberOfLines={1}
              >
                {t("chat.pinnedBy", {
                  name: pinAuthorName(currentPin, pinAuthorContext),
                })}
              </AppText>
              <AppText variant="body" numberOfLines={1}>
                {pinSnippet(currentPin)}
              </AppText>
            </View>
          </Pressable>
          {activePinned.length > 1 ? (
            <View style={styles.pinnedNav}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("chat.pinnedPrev")}
                hitSlop={6}
                onPress={() =>
                  setPinIndex(
                    stepPinIndex(safePinIndex, activePinned.length, -1),
                  )
                }
                style={({ pressed }) => [
                  styles.pinnedNavButton,
                  pressed ? { opacity: 0.6 } : null,
                ]}
              >
                <AppText variant="body" color={colors.moss}>
                  ‹
                </AppText>
              </Pressable>
              <AppText
                variant="micro"
                color={colors.moss}
                style={styles.pinnedCounter}
                accessibilityLabel={t("chat.pinnedCounterA11y", {
                  index: safePinIndex + 1,
                  count: activePinned.length,
                })}
              >
                {`${safePinIndex + 1}/${activePinned.length}`}
              </AppText>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("chat.pinnedNext")}
                hitSlop={6}
                onPress={() =>
                  setPinIndex(
                    stepPinIndex(safePinIndex, activePinned.length, 1),
                  )
                }
                style={({ pressed }) => [
                  styles.pinnedNavButton,
                  pressed ? { opacity: 0.6 } : null,
                ]}
              >
                <AppText variant="body" color={colors.moss}>
                  ›
                </AppText>
              </Pressable>
            </View>
          ) : null}
          <IconButton
            icon="close"
            label={t("chat.pinnedUnpin")}
            size={16}
            color={colors.moss}
            onPress={() => unpinPinned(currentPin)}
          />
        </View>
      ) : null}

      <Animated.View style={[styles.flex, keyboardPad]}>
        {/*
         * One stage for the list and the dock. The stage is what the keyboard
         * inset shrinks; the dock is placed in the stage's own box rather than
         * in the padded one, so no platform rule about absolute children and
         * their parent's padding decides where the input ends up.
         */}
        <View style={styles.flex}>
          <MediaViewerQueueProvider items={viewerQueue}>
          <VideoVisibilityProvider visibleIds={visibleVideoIds}>
            <FlashList
              ref={listRef}
              data={items}
              inverted
              keyExtractor={itemKey}
              getItemType={itemType}
              extraData={replyContextRevision}
              renderItem={renderItem}
              ListHeaderComponent={typingIndicator}
              ListEmptyComponent={empty}
              ListFooterComponent={footer}
              onEndReached={loadOlder}
              onEndReachedThreshold={0.5}
              onScroll={onListScroll}
              onScrollBeginDrag={onScrollBeginDrag}
              onContentSizeChange={onContentGrow}
              scrollEventThrottle={32}
              onViewableItemsChanged={onViewableItemsChanged}
              viewabilityConfig={VIDEO_VIEWABILITY_CONFIG}
            // Keep the reader's place while they are up the history; at the
            // tail it is disabled so an insert cannot push the newest bubble
            // under the composer (see `listAnchor` and `LIST_ANCHOR`).
            maintainVisibleContentPosition={listAnchor}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            showsVerticalScrollIndicator={false}
            // A direction change flips the pre-render window: FlashList keeps
            // 70% of `drawDistance * 2` ahead of the finger and 30% behind, so
            // every reversal mounts the rows on the other side in one commit
            // (360→840 px at 600). At 400 the flip adds ~320 px of bubbles
            // instead of ~480 px and still keeps 560 px preloaded ahead of the
            // finger; the platform default is 250 (350/700).
            drawDistance={400}
            // Reversed list: this padding is the *visual bottom* edge, the one
            // the newest bubble sits on, so it is where the composer's measured
            // height goes. See `listPadding`.
            contentContainerStyle={listContentStyle}
            accessibilityLabel={t("chat.messagesWith", { title: chatTitle })}
            />
          </VideoVisibilityProvider>
          </MediaViewerQueueProvider>
          {showJump ? (
            <Animated.View
              entering={reducedMotion ? undefined : FadeInDown.duration(motion.duration.quick)}
              exiting={reducedMotion ? undefined : FadeOutDown.duration(motion.duration.press)}
              // The list now runs under the dock, so the pill needs the dock's
              // own height plus its old 10pt to stay just above the input.
              style={[styles.jumpWrap, { bottom: composerHeight + 10 }]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("chat.jumpToNewest")}
                onPress={jumpToLatest}
                style={({ pressed }) => [
                  styles.jumpPill,
                  pressed ? { opacity: 0.86 } : null,
                ]}
                hitSlop={8}
              >
                <Icon name="chevronDown" size={16} color={colors.accentInk} />
                <AppText variant="micro" color={colors.accentInk}>
                  {t("chat.latest")}
                </AppText>
              </Pressable>
            </Animated.View>
          ) : null}

          {/*
           * Docked over the bottom of the list, not a flex sibling of it: the
           * list keeps the stage's full height and leaves room through its own
           * padding, so a reply banner or a staged strip growing the composer
           * can never reflow the scroll view. The dock's `onLayout` is the one
           * owner of that padding.
           */}
          <View
            style={styles.composerDock}
            onLayout={onComposerLayout}
            // The dock covers the bottom of the list; claim touches in its own
            // blank padding so a drag there cannot scroll the list under the
            // input. Children (field, buttons) still win the responder.
            onStartShouldSetResponder={() => true}
          >
            <Composer
              key={chatId}
              replyTo={replyTo}
              editing={editing}
              chatTitle={chatTitle}
              capabilities={capabilities}
              participants={displayParticipants}
              mentionAllAllowed={
                chat?.kind === "group" && chat?.source === "whatsapp"
              }
              viewOnceAllowed={chat?.source === "whatsapp"}
              serverLocal={chat?.source === "local"}
              onCancelReply={cancelReply}
              onCancelEdit={cancelEdit}
              onSend={send}
              onSchedule={schedule}
              onEditSubmit={submitEdit}
              onTyping={onTyping}
              onCreatePoll={openPollComposer}
              pollCreationAllowed={canCreatePollNow}
              chatSource={chat?.source ?? "local"}
              initialText={draft}
              draftKey={chatId}
              onTextChange={setDraft}
            />
          </View>
        </View>
      </Animated.View>

      <DetailsSheet
        open={detailsOpen}
        chat={chat}
        participants={displayParticipants}
        onClose={closeDetails}
        onSearch={() => {
          setDetailsOpen(false);
          router.push("/(app)/search");
        }}
        onMarkRead={sendRead}
        onExport={() => void exportConversation()}
        onOpenMessage={openMessageFromMedia}
      />
      <SeenBySheet
        message={seenByMessage}
        onClose={() => setSeenByMessage(null)}
        selfIds={selfIds}
        names={readerLookup.names}
        phones={readerLookup.phones}
      />
      <ReactionsSheet
        message={reactionsMessage}
        initialEmojiKey={reactionsEmojiKey}
        onClose={closeReactions}
        userId={auth.user?.id ?? null}
        names={readerLookup.names}
        phones={readerLookup.phones}
      />
      <ContactProfileSheet
        chatId={chatId}
        chatTitle={chatTitle}
        source={chat?.source ?? "local"}
        sender={profileSender}
        participants={displayParticipants}
        contacts={contacts}
        onClose={() => setProfileSender(null)}
      />
      <MessageActionsSheet
        message={actionMessage}
        capabilities={capabilities}
        chatKind={chat?.kind}
        source={chat?.source ?? "local"}
        userId={auth.user?.id}
        onClose={() => setActionMessage(null)}
        onReply={setReplyTo}
        onReplyPrivately={replyPrivately}
        onRetry={retry}
        retryable={
          actionMessage ? retryableCaptionIds.has(actionMessage.id) : false
        }
        onEdit={setEditing}
        onShare={shareMessageFor}
        onDelete={deleteMessage}
        onReveal={revealMessage}
        onThread={openThread}
        onReact={toggleReactionFor}
        onStar={starMessageFor}
        onPin={pinMessageFor}
        onRemind={setRemindTarget}
      />
      <PinDurationSheet
        visible={Boolean(pinTarget)}
        onClose={() => setPinTarget(null)}
        subtitle={pinTarget ? messageSnippet(pinTarget) : undefined}
        onPick={(seconds) => {
          const target = pinTarget;
          if (!target) return;
          void applyPinChange(target.id, seconds, target).catch(
            (cause: unknown) => {
              setError(
                cause instanceof Error ? cause.message : t("chat.pinFailed"),
              );
            },
          );
        }}
      />
      <ScheduleSheet
        visible={Boolean(remindTarget)}
        onClose={() => setRemindTarget(null)}
        title={t("chat.remindMe")}
        subtitle={remindTarget ? messageSnippet(remindTarget) : undefined}
        onPick={(at) => {
          const target = remindTarget;
          if (!target) return;
          void remindMessageFor(target, at).catch((cause: unknown) => {
            setError(
              cause instanceof Error
                ? cause.message
                : t("chat.reminderFailed"),
            );
          });
        }}
      />
      <PollComposer
        visible={pollOpen}
        source={chat?.source ?? "local"}
        nativePolls={nativePoll}
        onClose={() => setPollOpen(false)}
        onSubmit={createPoll}
      />
      <ThreadSheet
        open={Boolean(threadRoot)}
        root={threadRoot}
        replies={threadList}
        chatTitle={chatTitle}
        direct={directChat}
        names={participantNames}
        phones={participantPhoneLabels}
        sending={threadSending}
        error={threadError}
        onClose={closeThread}
        onSend={sendThreadReply}
      />
    </Screen>
    </TabSwipe>
  );
}

/** WhatsApp's own header ink/surface; empty in every other mode. */
const modeChrome = modeChromeOverrides(appearanceMode.id, scheme);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  /**
   * The composer sits over the bottom of the list. `styles.flex` on the list
   * keeps the full column, and the content's own bottom padding (the composer's
   * measured height) is what stops the newest bubble above it.
   */
  composerDock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  jumpWrap: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 10,
    alignItems: "center",
    zIndex: 5,
  },
  jumpPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingLeft: 10,
    paddingRight: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: colors.signal,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 4,
    paddingRight: 6,
    minHeight: modeChrome.headerSurface ? 56 : 52,
    gap: 2,
    backgroundColor: modeChrome.headerSurface ?? colors.surface,
  },
  headerBody: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingVertical: 6,
  },
  headerText: { flex: 1, gap: 1 },
  headerTitle: {
    fontFamily: fonts.uiSemibold,
    fontSize: 16,
    lineHeight: 21,
    color: modeChrome.headerInk ?? colors.text,
  },
  headerMeta: { flexDirection: "row", alignItems: "center", gap: 4 },
  localBanner: {
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
    backgroundColor: colors.paperSunk,
  },
  localBannerTitle: { fontFamily: fonts.uiMedium },
  pinnedBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingLeft: 14,
    paddingRight: 6,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
    backgroundColor: colors.paperSunk,
  },
  pinnedMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 38,
    paddingVertical: 2,
  },
  pinnedText: { flex: 1, gap: 1 },
  pinnedNav: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  pinnedNavButton: {
    minWidth: 26,
    minHeight: 34,
    alignItems: "center",
    justifyContent: "center",
  },
  pinnedCounter: { minWidth: 26, textAlign: "center" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  searchInput: {
    flex: 1,
    minHeight: 42,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  errorWrap: { paddingHorizontal: 20, paddingVertical: 8 },
  day: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    paddingVertical: 14,
  },
  dayRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  dayLabel: {
    textAlign: "center",
    fontFamily: fonts.uiSemibold,
    color: colors.muted,
  },
  // WhatsApp: one centred pill, the same surface as its reaction chip.
  dayChipWrap: { alignItems: "center", paddingVertical: 10 },
  dayChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: modeChrome.chipColor ?? bubbleTokens.chipColor,
  },
  dayChipLabel: {
    textAlign: "center",
    fontFamily: fonts.uiMedium,
    fontSize: 12,
    lineHeight: 15,
    color: colors.text,
  },
  // Instagram: plain centred 12 sp grey text, no chip and no rules.
  dayTextWrap: { alignItems: "center", paddingVertical: 10, paddingHorizontal: 24 },
  // Instagram measures its separator at 12 sp; `micro` is 11.
  dayTextLabel: { textAlign: "center", color: colors.muted, fontSize: 12 },
  older: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingVertical: 18,
  },
  skeletonWrap: { padding: 20, gap: 18 },
  skeletonRow: { gap: 6, maxWidth: 300 },
  skeletonLine: { height: 12, backgroundColor: colors.rule, opacity: 0.45, borderRadius: 1 },
  skeletonThin: { height: 8, opacity: 0.3 },
  retry: { minHeight: 44, justifyContent: "center" },
});
