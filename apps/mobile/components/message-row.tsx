//Co-created by ai DeepSeek V4.1 Flash 1017
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from "react";
import {
  I18nManager,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type TextLayoutEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  LayoutAnimationConfig,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  cancelAnimation,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  ZoomOut,
  type SharedValue,
} from "react-native-reanimated";
import type { BetaMessage, Capabilities, ChatSource } from "@/lib/types";
import { classifyEmoji, EMOJI_SIZE, type EmojiSizeTier } from "@/lib/emoji-size";
import { emojiMeme as lookupEmojiMeme, type EmojiMeme } from "@/lib/emoji-memes";
import { useGenZState } from "@/lib/gen-z";
import { singleEmojiMemesActive } from "@/lib/gen-z-mode";
import { useChatWallpaper, useEmojiOnlyBackground } from "@/lib/appearance-extras";
import { useVideoInViewport } from "@/components/video-visibility";
import {
  callMessageInfo,
  callMessageLabelKey,
  isCallUnanswered,
} from "@/lib/call-message";
import {
  ephemeralLabel,
  groupReactions,
  isUnavailableViewOnceStub,
  mediaUnavailableText,
  messageMissingMedia,
  supports,
} from "@/lib/beta";
import {
  canRetryMessage,
  messageKey,
  shouldPulseStatusChange,
} from "@/lib/message-cache";
import { reactionEmojiKey, sameReactionEmoji } from "@/lib/reaction-emoji";
import {
  newReactionKeys,
  REACTION_CHIP_OVERLAP,
  shouldPulseOwnHeart,
} from "@/lib/reaction-feedback";
import {
  REACTION_BAND_MARGIN_BOTTOM,
  REACTION_BAND_PADDING_BOTTOM,
  REACTION_CHIP_EMOJI_FONT_SIZE,
  REACTION_CHIP_EMOJI_LINE_HEIGHT,
  REACTION_CHIP_MIN_HEIGHT,
  REACTION_CHIP_PADDING_VERTICAL,
  REACTION_CHIP_POP_PEAK,
} from "@/lib/reaction-chip";
import {
  anchorFromRect,
  forgetReactionBubbleRect,
  rememberReactionBubbleRect,
  type ReactionSide,
} from "@/lib/reaction-burst";
import {
  centerOfFlyingLikeRect,
  fireFlyingLike,
  flyingLikeDistance,
  FLYING_LIKE_MIN_DISTANCE,
  forgetReactionChipRect,
  isValidFlyingLikePoint,
  pulseReactionChip,
  rememberReactionChipRect,
  subscribeReactionChipPulse,
  subscribeReactionChipRects,
  type FlyingLikePoint,
} from "@/lib/flying-like";
import { measureViewInWindow } from "@/lib/measure-view";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import {
  createMeasureCache,
  GROUP_GUTTER,
  mediaBoxWidth,
  MESSAGE_ROW_INSET,
  metaReserve,
  nextTimeRowDecision,
  replyQuoteLayout,
  timePlacementFor,
  type BubbleTimePlacement,
  type CachedBubbleMeasure,
} from "@/lib/bubble-meta";
import { quoteHighlightTiming } from "@/lib/chat-scroll";
import { createDoubleTapDetector } from "@/lib/double-tap";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import {
  REPLY_SWIPE_GIVE,
  REPLY_SWIPE_SLOP,
  REPLY_SWIPE_THRESHOLD,
  REPLY_SWIPE_VERTICAL_SLOP,
  replySide,
  replySwipeDecision,
  replySwipeOffset,
  type TextDirection,
} from "@/lib/swipe";
import {
  deliveryLabel,
  formatTime,
  isWhatsAppPlaceholder,
  linkify,
  messageSnippet,
} from "@/lib/format";
import { isMessagePinned } from "@/lib/pinned-message";
import { resolveReplyQuote, type ReplyQuoteView } from "@/lib/reply-quote";
import {
  splitLegacyQuotedText,
  type PrivateReplyJumpTarget,
} from "@/lib/private-reply";
import { resolveSystemMessage } from "@/lib/system-message";
import {
  isLocalSend,
  MESSAGE_ENTRANCE_MS,
  MESSAGE_SEND_ENTRANCE_MS,
} from "@/lib/message-entrance";
import {
  canShowSeenBy,
  seenBySummary,
  type ReaderLookup,
} from "@/lib/seen-by";
import { hasSenderIdentity, senderLabel, type SenderContext } from "@/lib/sender-label";
import { tapLight, tapMedium } from "@/lib/haptics";
import { senderColor } from "@/lib/sender-color";
import { bubbleTokens, colors, fonts, scheme, variant } from "@/lib/theme";
import { bubbleFrame, bubbleMetaInk, bubbleTextInk, tickInk } from "@/lib/variant-style";
import { AppText } from "./ui/app-text";
import { Icon, type IconName } from "./ui/icons";
import { TextButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { MediaView } from "./media-view";
import { type ReactionBurstViewHandle } from "@/components/reaction-burst";
import { PollCard } from "./poll-card";
import type { PollNameLookup } from "@/lib/poll-text";
import { LinkPreviewCard } from "./link-preview-card";
import { InstagramPostViewer } from "./instagram-post-viewer";
import { previewUrlForMessage } from "@/lib/link-preview";
import { isInstagramReelUrl } from "@/lib/instagram-reel-link";
import { sendErrorDetail } from "@/lib/send-error";
import { isOutboxLocalMediaMarker } from "@/lib/outbox";
import { captionRetryTarget } from "@/lib/media-group";
import { QueuedAttachment } from "./queued-attachment";

interface MessageRowProps {
  message: BetaMessage;
  /**
   * Linked caption row of an Instagram split media+caption send. Drawn inside
   * the same bubble directly beneath the media; actions/reply swipe stay on the
   * media row (primary) while long-pressing the caption targets the caption's
   * own row (edit/delete/retry).
   */
  captionMessage?: BetaMessage | null;
  chatTitle: string;
  /** Oldest message of a group: sender name goes here. */
  showMeta: boolean;
  /** Newest message of a group: time, ticks and the tail corner go here. */
  showTime: boolean;
  /** 1:1 chats never repeat a name; only groups label the sender. */
  direct?: boolean;
  /** Token (`880…`) to display name, so group mentions read `@Anna`. */
  mentionNames?: ReadonlyMap<string, string>;
  /** Participant id to label, so a group bubble can name its sender. */
  participantNames?: ReadonlyMap<string, string>;
  /** Participant id to readable phone, the last label before "unknown". */
  participantPhones?: ReadonlyMap<string, string>;
  /** Own account ids; never listed in "Seen by". */
  selfIds?: readonly string[];
  /** Contact/participant lookup for reader names and phone fallbacks. */
  readerNames?: ReadonlyMap<string, string>;
  readerPhones?: ReadonlyMap<string, string>;
  replyMessage: BetaMessage | null;
  /** True only after lazy context lookup for the quoted target terminally failed. */
  replyUnavailable?: boolean;
  capabilities: Capabilities;
  source: ChatSource;
  userId: string;
  threadCount?: number;
  pollBusy?: boolean;
  /** Muted or hidden chats keep link previews quiet (no external fetches). */
  linkPreviewsDisabled?: boolean;
  /** Search jump target, drawn with a temporary highlight. */
  highlighted?: boolean;
  /** Quote jump target: a short tint pulse instead of the steady search one. */
  quoteHighlighted?: boolean;
  /**
   * True only for an id the chat screen just admitted as genuinely new. A
   * recycled row never replays its entrance for an old message because the
   * screen's id plan is empty on scroll renders.
   */
  animateEntrance?: boolean;
  onReply: (message: BetaMessage) => void;
  /** Tapping the quoted block jumps to the message it replies to. */
  onQuotePress?: (messageId: string) => void;
  /** Tapping a cross-chat private-reply quote opens its source group chat. */
  onPrivateQuotePress?: (target: PrivateReplyJumpTarget) => void;
  onActions: (message: BetaMessage) => void;
  /** True only for the newest outgoing message with receipts in the thread. */
  showSeenBy?: boolean;
  /** The chat has an account that can cast a native poll ballot. */
  accountBacked?: boolean;
  /** Optional contact/participant lookup for poll voter names and initials. */
  directory?: PollNameLookup | null;
  /** A failed linked caption whose companion media can resume its retry. */
  captionRetryable?: boolean;
  /** A retry request for this bubble is in flight; show pending and disable. */
  retrying?: boolean;
  /** The bubble is persisted in the outbox and waiting for its turn/network. */
  queued?: boolean;
  /** A retry request for the linked caption is in flight. */
  captionRetrying?: boolean;
  /** The linked caption is queued in the outbox. */
  captionQueued?: boolean;
  /** Tapping the ticks or the "Seen by" line opens the reader list. */
  onOpenSeenBy?: (message: BetaMessage) => void;
  /** Long-pressing a reaction chip opens who reacted with that emoji. */
  onOpenReactions?: (message: BetaMessage, emojiKey: string) => void;
  /** Tapping a group sender's avatar opens that person's profile. */
  onSenderPress?: (message: BetaMessage) => void;
  onRetry: (message: BetaMessage) => void;
  /** Withdraw a message that still waits for its attachment to upload. */
  onCancelSending?: (message: BetaMessage) => void;
  onViewed: (message: BetaMessage) => void;
  onReveal: (message: BetaMessage) => void;
  onOpenThread?: (message: BetaMessage) => void;
  onVotePoll?: (
    message: BetaMessage,
    optionIds: string[],
  ) => void | Promise<void>;
  onClosePoll?: (message: BetaMessage) => void;
  onToggleReaction?: (
    message: BetaMessage,
    emoji: string,
  ) => boolean | Promise<boolean> | void;
}

function replyQuoteIcon(view: ReplyQuoteView): IconName | null {
  if (view.deleted || view.sourceDeleted) return null;
  if (view.sourceViewOnce) return "eye";
  const kind = view.sourceKind ?? view.kind ?? null;
  if (kind === "poll") return "poll";
  if (kind === "call") return "phone";
  if (kind === "voice") return "mic";
  const mediaKind = view.sourceMediaKind ?? view.mediaKind ?? null;
  switch (mediaKind) {
    case "image":
      return "image";
    case "video":
      return "video";
    case "audio":
      return "audio";
    case "document":
      return "document";
    case "sticker":
      return "sticker";
    default:
      return null;
  }
}

const QUICK_REACTION_EMOJI = "❤️";

/** Bubble pulse when the user's own heart lands: a quick nudge, then settle. */
const BUBBLE_PULSE_SCALE = 1.035;
const BUBBLE_PULSE_OUT_MS = 90;
const BUBBLE_PULSE_SPRING = { damping: 18, stiffness: 320, mass: 0.6 };
/** New chip pop: 0.85 out to an 1.08 peak, then spring back to 1. */
const CHIP_POP_SCALE = 0.85;
const CHIP_POP_OUT_MS = 90;
const CHIP_POP_SPRING = { damping: 14, stiffness: 320, mass: 0.6 };
/** A removed chip shrinks and fades out instead of vanishing in one frame. */
const REACTION_EXIT = ZoomOut.duration(motion.duration.press);
/** Shared empty set, so mount/recycle renders allocate nothing. */
const NO_NEW_REACTION_KEYS: ReadonlySet<string> = new Set();
/** Extra bottom padding a text bubble reserves for the overlapping chip band. */
const REACTION_BUBBLE_PADDING = 16;
/** How long a pending flight waits for its chip to report a rect. */
const CHIP_FLIGHT_FALLBACK_MS = 100;

interface PendingLikeFlight {
  messageId: string;
  emojiKey: string;
  emoji: string;
  from: FlyingLikePoint | null;
  timer: ReturnType<typeof setTimeout> | null;
}

function pointFromPressEvent(
  event?: GestureResponderEvent,
): FlyingLikePoint | null {
  const native = event?.nativeEvent;
  if (!native) return null;
  const point = { x: native.pageX, y: native.pageY };
  return isValidFlyingLikePoint(point) ? point : null;
}

/** Where the time/tick row sits relative to the text. */
type TimePlacement = BubbleTimePlacement;

/** Last-line and meta geometry for one message; see `lib/bubble-meta.ts`. */
interface BubbleMeasure {
  messageId: string;
  lastLine: { count: number; width: number; x: number } | null;
  textBoxWidth: number;
  metaWidth: number;
  /** Latched: a bubble with a single text line widens for the time. */
  timeJoinsLine: boolean;
  /** The meta reserve wrapped the line once; stay stacked at this width. */
  timeRowWrapped: boolean;
}

/** Nothing measured yet: the safe stacked bubble. */
const EMPTY_MEASURE: Omit<BubbleMeasure, "messageId"> = {
  lastLine: null,
  textBoxWidth: 0,
  metaWidth: 0,
  timeJoinsLine: false,
  timeRowWrapped: false,
};

/**
 * Survives cell recycling: a row scrolled away and back starts from the last
 * measurement instead of drawing stacked and jumping inline again.
 */
const measureCache = createMeasureCache();

/** The active mode's separator shape, resolved once for the notice below. */
const separatorStyle = variant["separator.style"];

/** A day/system notice in the mode's own shape: rules, chip or plain text. */
function SystemNotice({
  text,
  icon = null,
  accessibilityLabel,
}: {
  text: string;
  icon?: IconName | null;
  accessibilityLabel?: string;
}) {
  const glyph = icon ? (
    <Icon name={icon} size={13} color={colors.muted} />
  ) : null;
  if (separatorStyle === "text") {
    return (
      <View
        style={styles.systemTextRow}
        accessible
        accessibilityRole="text"
        accessibilityLabel={accessibilityLabel ?? text}
      >
        <View style={styles.systemLabel}>
          {glyph}
          <AppText variant="micro" style={styles.systemPlainText}>
            {text}
          </AppText>
        </View>
      </View>
    );
  }
  if (separatorStyle === "chip") {
    return (
      <View
        style={styles.systemChipRow}
        accessible
        accessibilityRole="text"
        accessibilityLabel={accessibilityLabel ?? text}
      >
        <View style={styles.systemChip}>
          <View style={styles.systemLabel}>
            {glyph}
            <AppText variant="micro" style={styles.systemChipText}>
              {text}
            </AppText>
          </View>
        </View>
      </View>
    );
  }
  return (
    <View
      style={styles.systemRow}
      accessible
      accessibilityRole="text"
      accessibilityLabel={accessibilityLabel ?? text}
    >
      <View style={styles.systemRule} />
      <View style={styles.systemLabel}>
        {glyph}
        <AppText variant="micro" style={styles.systemText}>
          {text}
        </AppText>
      </View>
      <View style={styles.systemRule} />
    </View>
  );
}

/** A call event in the timeline: icon, caller (when known), label and time. */
function CallNotice({
  text,
  video,
  unanswered,
}: {
  text: string;
  video: boolean;
  unanswered: boolean;
}) {
  const tint = unanswered ? colors.signal : colors.muted;
  const content = (
    <View style={styles.callLabel}>
      <Icon name={video ? "video" : "phone"} size={14} color={tint} />
      <AppText
        variant="micro"
        style={[styles.callText, unanswered ? styles.callUnansweredText : null]}
      >
        {text}
      </AppText>
    </View>
  );
  if (separatorStyle === "text") {
    return <View style={styles.systemTextRow}>{content}</View>;
  }
  if (separatorStyle === "chip") {
    return (
      <View style={styles.systemChipRow}>
        <View style={styles.systemChip}>{content}</View>
      </View>
    );
  }
  return (
    <View style={styles.systemRow}>
      <View style={styles.systemRule} />
      {content}
      <View style={styles.systemRule} />
    </View>
  );
}

function ReplyAction({
  offset,
  side,
}: {
  offset: SharedValue<number>;
  side: 1 | -1;
}) {
  const { t } = useI18n();
  const style = useAnimatedStyle(() => {
    // `offset` is already clamped to the reply side, so the arrow can never
    // fade in for a drag in the other direction.
    const progress = Math.min(
      1,
      Math.max(0, (offset.value * side) / REPLY_SWIPE_THRESHOLD),
    );
    return {
      opacity: progress,
      transform: [{ translateX: side * (1 - progress) * 10 }],
    };
  });
  return (
    <Animated.View
      style={[
        styles.swipeAction,
        side === -1 ? styles.swipeActionRtl : null,
        style,
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="reply" size={20} color={colors.text} />
      <AppText variant="micro" color={colors.text}>
        {t("chat.action.reply")}
      </AppText>
    </Animated.View>
  );
}

/**
 * The short tint a quote jump leaves on its target. Reduced motion keeps the
 * tint (it is the answer to "where did I land") but drops the fade.
 */
function QuoteFlash({ active }: { active: boolean }) {
  const reduced = useReducedMotion();
  const timing = quoteHighlightTiming(Boolean(reduced));
  const opacity = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  useEffect(() => {
    if (!active) {
      opacity.value = 0;
      return;
    }
    if (timing.fadeMs === 0) {
      opacity.value = 1;
      const handle = setTimeout(() => {
        opacity.value = 0;
      }, timing.holdMs);
      return () => clearTimeout(handle);
    }
    opacity.value = withSequence(
      withTiming(1, { duration: timing.fadeMs }),
      withDelay(
        Math.max(0, timing.holdMs - timing.fadeMs * 2),
        withTiming(0, { duration: timing.fadeMs }),
      ),
    );
  }, [active, opacity, timing.fadeMs, timing.holdMs]);

  if (!active) return null;
  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.quoteFlash, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}

interface StatusTickProps {
  messageId: string;
  /** Which delivery glyph is drawn; the parent already checked `outgoing`. */
  status: BetaMessage["status"];
  metaInk: string;
  readInk: string;
}

/**
 * The tick swaps pending → sent → delivered → read in place. Routine delivery
 * upgrades do not replay the old fade/scale pulse (that made a fresh send
 * visibly blink through clock → check → checks as receipts arrived); only a
 * non-routine transition pulses. Mounting and a recycled row switching to
 * another message stay still.
 */
function StatusTick({ messageId, status, metaInk, readInk }: StatusTickProps) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(1);
  const previousId = useRef(messageId);
  const previousStatus = useRef(status);

  useEffect(() => {
    const sameMessage = previousId.current === messageId;
    const previous = previousStatus.current;
    const sameStatus = previous === status;
    previousId.current = messageId;
    previousStatus.current = status;
    if (!sameMessage) {
      // FlashList handed this cell another message: land at rest, never pulse.
      progress.value = 1;
      return;
    }
    if (sameStatus) return;
    if (reduced || !shouldPulseStatusChange(previous, status)) {
      progress.value = 1;
      return;
    }
    progress.value = 0;
    progress.value = withTiming(1, {
      duration: 140,
      easing: Easing.out(Easing.cubic),
    });
  }, [messageId, progress, reduced, status]);

  const style = useAnimatedStyle(() => ({
    opacity: 0.45 + progress.value * 0.55,
    transform: [{ scale: 0.9 + progress.value * 0.1 }],
  }));

  return (
    <Animated.View style={style}>
      {status === "read" ? (
        <Icon name="checks" size={12} color={readInk} />
      ) : status === "delivered" ? (
        <Icon name="checks" size={12} color={metaInk} />
      ) : status === "sent" ? (
        <Icon name="check" size={12} color={metaInk} />
      ) : (
        <Icon name="clock" size={11} color={metaInk} />
      )}
    </Animated.View>
  );
}

/**
 * Playful UI-thread pop for a single emoji: bounce in on arrival, then a
 * gentle idle pulse. Only mounted by the single-emoji components, so 2+ emoji
 * rows never start a repeat animation. Only shared values are read in the
 * animated style; every timing constant is a literal or passed from the JS
 * call (see 13cfb5a). Reduced motion and off-screen rows stay static; leaving
 * reduced motion or scrolling back into view restarts the pulse.
 */
function useEmojiPopStyle(
  messageId: string,
  pop: boolean,
  reduced: boolean,
  visible: boolean,
  restRotate = 0,
) {
  const scale = useSharedValue(1);
  const rotate = useSharedValue(restRotate);
  const playedId = useRef<string | null>(null);

  useEffect(() => {
    if (!visible || reduced) {
      cancelAnimation(scale);
      cancelAnimation(rotate);
      scale.value = 1;
      rotate.value = restRotate;
      // Clear the played marker so toggling reduced motion off (or scrolling
      // back into view) starts the gentle pulse again.
      playedId.current = null;
      return;
    }
    // A fresh entrance can arrive on a row that already showed its idle pulse:
    // key by pop mode so the bounce replaces the pulse instead of being skipped.
    const playKey = pop ? `${messageId}:pop` : messageId;
    if (playedId.current === playKey) return;
    playedId.current = playKey;
    if (pop) {
      scale.value = 0.35;
      rotate.value = restRotate - 0.12;
      scale.value = withSequence(
        withSpring(1.18, { damping: 8, stiffness: 260, mass: 0.7 }),
        withSpring(0.94, { damping: 9, stiffness: 220 }),
        withSpring(1, { damping: 11, stiffness: 210 }),
        withRepeat(
          withSequence(
            withTiming(1.06, {
              duration: 900,
              easing: Easing.inOut(Easing.sin),
            }),
            withTiming(1, {
              duration: 900,
              easing: Easing.inOut(Easing.sin),
            }),
          ),
          -1,
          true,
        ),
      );
      rotate.value = withSequence(
        withSpring(restRotate + 0.09, { damping: 7, stiffness: 200 }),
        withSpring(restRotate - 0.05, { damping: 8, stiffness: 200 }),
        withSpring(restRotate, { damping: 10, stiffness: 180 }),
      );
    } else {
      rotate.value = restRotate;
      scale.value = withRepeat(
        withSequence(
          withTiming(1.05, { duration: 1000, easing: Easing.inOut(Easing.sin) }),
          withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.sin) }),
        ),
        -1,
        true,
      );
    }
    return () => {
      cancelAnimation(scale);
      cancelAnimation(rotate);
    };
  }, [messageId, pop, reduced, restRotate, rotate, scale, visible]);

  return useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }, { rotate: `${rotate.value}rad` }],
  }));
}

function SingleEmojiGlyph({
  text,
  messageId,
  pop,
  reduced,
  color,
  alignEnd,
}: {
  text: string;
  messageId: string;
  pop: boolean;
  reduced: boolean;
  color: string;
  alignEnd: boolean;
}) {
  const size = EMOJI_SIZE.single;
  // Subscribe at the leaf, not in MessageRow: viewability changes must not
  // re-render every mounted row and link preview.
  const visible = useVideoInViewport(messageId);
  const popStyle = useEmojiPopStyle(messageId, pop, reduced, visible);
  return (
    <View style={[styles.jumboEmoji, alignEnd ? styles.jumboEnd : null]}>
      <Animated.View style={popStyle}>
        <AppText
          variant="reading"
          color={color}
          maxFontSizeMultiplier={1}
          style={{
            fontSize: size.fontSize,
            lineHeight: size.lineHeight,
            textAlign: alignEnd ? "right" : "left",
          }}
        >
          {text.trim()}
        </AppText>
      </Animated.View>
    </View>
  );
}

function JumboEmoji({
  text,
  tier,
  messageId,
  pop,
  reduced,
  color,
  alignEnd,
}: {
  text: string;
  tier: EmojiSizeTier;
  messageId: string;
  pop: boolean;
  reduced: boolean;
  color: string;
  alignEnd: boolean;
}) {
  if (tier === "single") {
    return (
      <SingleEmojiGlyph
        text={text}
        messageId={messageId}
        pop={pop}
        reduced={reduced}
        color={color}
        alignEnd={alignEnd}
      />
    );
  }
  const size = EMOJI_SIZE[tier];
  return (
    <View style={[styles.jumboEmoji, alignEnd ? styles.jumboEnd : null]}>
      {/* Decorative tier glyphs must stay on the 24/40 pt rail, not scale
          with the system font multiplier to twice the intended size. */}
      <AppText
        variant="reading"
        color={color}
        maxFontSizeMultiplier={1}
        style={{
          fontSize: size.fontSize,
          lineHeight: size.lineHeight,
          textAlign: alignEnd ? "right" : "left",
        }}
      >
        {text.trim()}
      </AppText>
    </View>
  );
}

/** Gen Z mode's single-emoji treatment: a large animated glyph + caption. */
function GenZEmojiMemeSticker({
  meme,
  messageId,
  pop,
  reduced,
  color,
}: {
  meme: EmojiMeme;
  messageId: string;
  pop: boolean;
  reduced: boolean;
  color: string;
}) {
  const visible = useVideoInViewport(messageId);
  const popStyle = useEmojiPopStyle(messageId, pop, reduced, visible, -0.07);
  return (
    <View style={styles.memeWrap}>
      <Animated.View style={[styles.memeGlyphWrap, popStyle]}>
        <AppText
          color={color}
          maxFontSizeMultiplier={1}
          style={styles.memeGlyph}
        >
          {meme.glyph}
        </AppText>
      </Animated.View>
      <View style={styles.memeCaption}>
        <AppText
          variant="micro"
          color={bubbleTokens.chipText}
          maxFontSizeMultiplier={1.3}
          style={styles.memeCaptionText}
        >
          {meme.caption}
        </AppText>
      </View>
    </View>
  );
}

/** One reaction chip with its own mount-only pop, keyed by emoji in the row. */
function ReactionChip({
  glyph,
  count,
  mine,
  interactive,
  label,
  hint,
  pop,
  reduced,
  messageId,
  emojiKey,
  onPress,
  onLongPress,
  peopleLabel,
}: {
  glyph: string;
  count: number;
  mine: boolean;
  interactive: boolean;
  label: string;
  hint?: string;
  pop: boolean;
  reduced: boolean;
  messageId: string;
  emojiKey: string;
  onPress: (event: GestureResponderEvent) => void;
  /** Long-press opens the reaction people sheet when the chat wires it. */
  onLongPress?: () => void;
  /** Accessibility action label for opening the reaction people sheet. */
  peopleLabel?: string;
}) {
  const scale = useSharedValue(pop ? CHIP_POP_SCALE : 1);
  const chipRef = useRef<ComponentRef<typeof View>>(null);
  const ownerRef = useRef({ messageId, emojiKey });
  ownerRef.current = { messageId, emojiKey };
  /** Identifies this chip instance in the shared rect registry. */
  const rectOwner = useRef<object>({}).current;
  const aliveRef = useRef(true);
  const measureGenerationRef = useRef(0);
  const measureChip = useCallback(() => {
    if (!messageId || !emojiKey) return;
    const ownerId = messageId;
    const ownerKey = emojiKey;
    measureGenerationRef.current += 1;
    const generation = measureGenerationRef.current;
    measureViewInWindow(chipRef.current, (rect) => {
      if (!rect) return;
      if (!aliveRef.current || measureGenerationRef.current !== generation) {
        return;
      }
      // Ignore a late measure from a recycled row's previous message.
      if (
        ownerRef.current.messageId !== ownerId ||
        ownerRef.current.emojiKey !== ownerKey
      ) {
        return;
      }
      rememberReactionChipRect(ownerId, ownerKey, rect, rectOwner);
    });
  }, [emojiKey, messageId, rectOwner]);
  useEffect(() => {
    if (!pop || reduced) {
      scale.value = 1;
      return;
    }
    scale.value = withSequence(
      withTiming(REACTION_CHIP_POP_PEAK, {
        duration: CHIP_POP_OUT_MS,
        easing: Easing.out(Easing.cubic),
      }),
      withSpring(1, CHIP_POP_SPRING),
    );
    // Mount-only: a server echo or re-render keeps the settled chip still.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!reduced) return;
    cancelAnimation(scale);
    scale.value = 1;
  }, [reduced, scale]);
  // Report the chip's window rect whenever it mounts or its contents change
  // (count/mine), so a flying heart aimed at this chip can land on it.
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      measureGenerationRef.current += 1;
      if (messageId && emojiKey) {
        forgetReactionChipRect(messageId, emojiKey, rectOwner);
      }
    };
  }, [emojiKey, messageId, rectOwner]);
  useEffect(() => {
    measureChip();
  }, [count, glyph, measureChip, mine]);
  // The overlay calls this when a flying heart reaches the chip.
  useEffect(() => {
    if (!messageId || !emojiKey) return;
    return subscribeReactionChipPulse(messageId, emojiKey, () => {
      if (reduced) {
        cancelAnimation(scale);
        scale.value = 1;
        return;
      }
      cancelAnimation(scale);
      scale.value = withSequence(
        withTiming(REACTION_CHIP_POP_PEAK, {
          duration: CHIP_POP_OUT_MS,
          easing: Easing.out(Easing.cubic),
        }),
        withSpring(1, CHIP_POP_SPRING),
      );
    });
  }, [emojiKey, messageId, reduced, scale]);
  const popStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  const canOpenPeople = onLongPress !== undefined;
  /**
   * RN Pressability cancels onPress when onLongPress fires, but keep a guard
   * so a long press can never toggle the reaction even on a platform that
   * delivers both callbacks. `onPressIn` clears it for the next gesture.
   */
  const longPressGuard = useRef(false);
  return (
    <Animated.View
      ref={chipRef}
      collapsable={false}
      onLayout={measureChip}
      exiting={reduced ? undefined : REACTION_EXIT}
      style={popStyle}
    >
      <Pressable
        // A chip without reaction toggling still opens the people sheet on
        // long-press, so only disable it when neither gesture is available.
        disabled={!interactive && !canOpenPeople}
        onPressIn={() => {
          longPressGuard.current = false;
        }}
        onPress={(event) => {
          if (longPressGuard.current || !interactive) return;
          onPress(event);
        }}
        onLongPress={
          canOpenPeople
            ? () => {
                longPressGuard.current = true;
                onLongPress?.();
              }
            : undefined
        }
        delayLongPress={350}
        hitSlop={4}
        accessibilityRole={interactive || canOpenPeople ? "button" : "text"}
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityActions={
          canOpenPeople && peopleLabel
            ? [{ name: "people", label: peopleLabel }]
            : undefined
        }
        onAccessibilityAction={
          canOpenPeople
            ? (event) => {
                if (event.nativeEvent.actionName === "people") {
                  onLongPress?.();
                }
              }
            : undefined
        }
        style={({ pressed }) => [
          styles.reaction,
          mine ? styles.reactionMine : null,
          pressed && (interactive || canOpenPeople) ? { opacity: 0.7 } : null,
        ]}
      >
        <Text allowFontScaling={false} style={styles.reactionEmoji}>
          {glyph}
        </Text>
        <AppText variant="micro" color={bubbleTokens.chipText}>
          {count}
        </AppText>
      </Pressable>
    </Animated.View>
  );
}

export const MessageRow = memo(function MessageRow({
  message,
  captionMessage = null,
  chatTitle,
  showMeta,
  showTime,
  direct = false,
  mentionNames,
  participantNames,
  participantPhones,
  selfIds,
  readerNames,
  readerPhones,
  replyMessage,
  replyUnavailable = false,
  capabilities,
  source,
  userId,
  threadCount = 0,
  pollBusy = false,
  linkPreviewsDisabled = false,
  highlighted = false,
  quoteHighlighted = false,
  animateEntrance = false,
  showSeenBy = false,
  accountBacked = false,
  directory,
  captionRetryable = false,
  retrying = false,
  queued = false,
  captionRetrying = false,
  captionQueued = false,
  onCancelSending,
  onReply,
  onQuotePress,
  onPrivateQuotePress,
  onActions,
  onOpenSeenBy,
  onOpenReactions,
  onSenderPress,
  onRetry,
  onViewed,
  onReveal,
  onOpenThread,
  onVotePoll,
  onClosePoll,
  onToggleReaction,
}: MessageRowProps) {
  const reduced = useReducedMotion();
  const { t } = useI18n();
  const { width: screenWidth } = useWindowDimensions();
  /** Appearance extras are live: a toggle repaints without a bundle reload. */
  const emojiOnlyEnabled = useEmojiOnlyBackground();
  const { state: genZState, loaded: genZLoaded } = useGenZState();
  const wallpaper = useChatWallpaper(message.chat_id);
  const [instagramLink, setInstagramLink] = useState<string | null>(null);
  const outgoing = message.direction === "outgoing";
  const senderContext: SenderContext = {
    chatTitle,
    direct,
    names: participantNames,
    phones: participantPhones,
  };
  /**
   * Quoted-message preview: hydrated `Message.reply` / bridge snapshot first,
   * then the loaded or lazily resolved target, then a subtle loading state.
   */
  const replyQuote = resolveReplyQuote({
    message,
    target: replyMessage,
    targetUnavailable: replyUnavailable,
    senderContext,
    mentionNames,
    selfIds,
    userId,
  });
  const hasReplyQuote = replyQuote !== null;
  const replyAuthor = replyQuote?.author ?? "";
  const replySnippet = replyQuote?.snippet ?? "";
  const quoteLayout = replyQuote
    ? replyQuoteLayout({
        author: replyAuthor,
        snippet: replySnippet,
        quotedHasMedia: replyQuote.quotedHasMedia,
      })
    : null;
  const quoteJumpId =
    message.reply_to ?? message.reply?.id ?? null;
  const privateQuoteTarget: PrivateReplyJumpTarget | null =
    replyQuote?.privateReply === true
      ? {
          sourceChatId: replyQuote.sourceChatId ?? null,
          sourceMessageId: replyQuote.sourceMessageId ?? null,
          sourceChatTitle: replyQuote.sourceChatTitle ?? null,
          sourceSenderName: replyQuote.sourceSenderName ?? null,
        }
      : null;
  const quoteA11yLabel = privateQuoteTarget
    ? privateQuoteTarget.sourceChatTitle
      ? t("message.privateReplyJump", {
          sender:
            privateQuoteTarget.sourceSenderName ?? t("beta.unknownMember"),
          group: privateQuoteTarget.sourceChatTitle,
        })
      : t("message.privateReplyJumpNoGroup", {
          sender:
            privateQuoteTarget.sourceSenderName ?? t("beta.unknownMember"),
        })
    : t("message.jumpToReplied");
  const quoteIcon = replyQuote ? replyQuoteIcon(replyQuote) : null;
  const legacyQuote = message.text
    ? splitLegacyQuotedText(message.text)
    : null;
  /** Linked caption half of a split media+caption send, when present. */
  const caption = captionMessage ?? null;
  const captionId = caption?.id ?? null;
  const captionFailed = caption?.status === "failed";
  const captionPending = caption?.status === "pending";
  const captionCanRetry =
    caption !== null &&
    (captionRetryable || captionRetryTarget(caption, message) !== null);
  const captionErrorDetail = caption ? sendErrorDetail(caption) : null;
  const failedDetail = sendErrorDetail(message);
  const hidden = message.deleted && !message.text && !message.media;
  const canReply = supports(capabilities, "replies") && Boolean(onReply);
  const canQuickReact =
    supports(capabilities, "reactions") &&
    Boolean(onToggleReaction) &&
    !message.deleted;
  /** WhatsApp's quick tap adds a heart and never removes one on a re-tap. */
  const hearted = message.reactions.some(
    (reaction) =>
      reaction.sender_id === userId &&
      sameReactionEmoji(reaction.emoji, QUICK_REACTION_EMOJI),
  );
  const doubleTapRef = useRef(createDoubleTapDetector());
  const bubbleRef = useRef<ReactionBurstViewHandle>(null);
  const pendingLikeRef = useRef<PendingLikeFlight | null>(null);
  const cancelPendingLikeFlight = useCallback(() => {
    const pending = pendingLikeRef.current;
    if (pending?.timer) clearTimeout(pending.timer);
    pendingLikeRef.current = null;
  }, []);
  /** The reply side mirrors with the layout; nothing below hard-codes "right". */
  const direction: TextDirection = I18nManager.isRTL ? "rtl" : "ltr";
  const side = replySide(direction);
  /** Stable across the optimistic `local:*` → saved UUID reconcile. */
  const measureKey = messageKey(message);
  /** The bottom corner nearest the chip: outgoing right, incoming left. */
  const burstSide: ReactionSide = outgoing ? "out" : "in";
  useLayoutEffect(() => {
    // A recycled cell must not inherit an armed first tap from its old message.
    doubleTapRef.current.reset();
    cancelPendingLikeFlight();
  }, [cancelPendingLikeFlight, measureKey]);
  useEffect(() => cancelPendingLikeFlight, [cancelPendingLikeFlight]);
  /** Physical px the row is drawn to the side of rest; always 0 off the reply side. */
  const replyOffset = useSharedValue(0);
  /** One buzz per gesture: crossing the threshold back and forth must not hum twice. */
  const armedBuzzed = useSharedValue(false);
  const clearDoubleTap = useCallback(() => doubleTapRef.current.reset(), []);
  /**
   * Swipe-reply always targets the media row (the primary message, which
   * carries reply/thread metadata). Replying to the caption text itself is
   * available from the caption's long-press action sheet, which targets the
   * linked caption row.
   */
  const fireReply = useCallback(() => onReply(message), [onReply, message]);
  /**
   * Where the time row goes. `stacked` keeps a line of its own under the text,
   * `row` shares the single text line, `float` hangs in the empty corner right
   * of the last line of a wrapped message. See `lib/bubble-meta.ts`.
   *
   * The numbers come from `onTextLayout`/`onLayout`, which run after the first
   * layout, so a bubble starts stacked and settles once. They are kept for one
   * stable message key (`client_id ?? id`) because a virtualised list hands
   * the same component a different message when it recycles a cell, and the
   * optimistic row's local id swaps to the server UUID on send.
   */
  const [measured, setMeasured] = useState<BubbleMeasure>(() => ({
    messageId: measureKey,
    ...(measureCache.get(measureKey) ?? EMPTY_MEASURE),
  }));
  // A recycled cell may already have measured this message on an earlier pass.
  const cached = measured.messageId === measureKey ? null : measureCache.get(measureKey);
  const measure =
    measured.messageId === measureKey ? measured : (cached ?? EMPTY_MEASURE);

  // Write through only once the row has real geometry: the first render's
  // empty measure must not overwrite a good cached entry.
  useEffect(() => {
    if (measured.messageId !== measureKey || measured.textBoxWidth <= 0) return;
    measureCache.set(measureKey, {
      lastLine: measured.lastLine,
      textBoxWidth: measured.textBoxWidth,
      metaWidth: measured.metaWidth,
      timeJoinsLine: measured.timeJoinsLine,
      timeRowWrapped: measured.timeRowWrapped,
    } satisfies CachedBubbleMeasure);
  }, [measured, measureKey]);

  const measureText = useCallback(
    (event: TextLayoutEvent) => {
      const lines = event.nativeEvent.lines;
      const last = lines[lines.length - 1];
      if (!last) return;
      setMeasured((previous) => {
        // A recycled cell keeps the old message's numbers; start clean.
        const recycled = previous.messageId !== measureKey;
        const base = recycled
          ? (measureCache.get(measureKey) ?? EMPTY_MEASURE)
          : previous;
        const sameLine =
          base.lastLine !== null &&
          base.lastLine.count === lines.length &&
          Math.abs(base.lastLine.width - last.width) < 0.5 &&
          Math.abs(base.lastLine.x - last.x) < 0.5;
        // Latch only when the measurement was taken with the meta reserve
        // applied: a pre-reserve one-line measurement is just a trial. If the
        // reserve wraps the line, reject the row and keep the text readable.
        const decision = nextTimeRowDecision({
          lineCount: lines.length,
          previousJoinsLine: base.timeJoinsLine,
          previouslyWrapped: base.timeRowWrapped,
          metaWidth: base.metaWidth,
        });
        if (
          !recycled &&
          sameLine &&
          decision.timeJoinsLine === base.timeJoinsLine &&
          decision.timeRowWrapped === base.timeRowWrapped
        ) {
          return previous;
        }
        const rejected = decision.timeRowWrapped && !decision.timeJoinsLine;
        return {
          messageId: measureKey,
          lastLine: rejected
            ? null
            : sameLine
              ? base.lastLine
              : { count: lines.length, width: last.width, x: last.x },
          textBoxWidth: base.textBoxWidth,
          metaWidth: base.metaWidth,
          ...decision,
        };
      });
    },
    [measureKey],
  );

  const measureTextBox = useCallback(
    (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      setMeasured((previous) => {
        const recycled = previous.messageId !== measureKey;
        const base = recycled
          ? (measureCache.get(measureKey) ?? EMPTY_MEASURE)
          : previous;
        if (!recycled && base.textBoxWidth === width) return previous;
        // A cached measurement from another width (rotation, split screen) is
        // not valid here: drop the line and the latch, keep the message key.
        const resized = base.textBoxWidth > 0 && base.textBoxWidth !== width;
        return {
          ...(resized ? EMPTY_MEASURE : base),
          messageId: measureKey,
          textBoxWidth: width,
        };
      });
    },
    [measureKey],
  );

  const measureMeta = useCallback(
    (event: LayoutChangeEvent) => {
      const width = event.nativeEvent.layout.width;
      setMeasured((previous) => {
        const recycled = previous.messageId !== measureKey;
        const base = recycled
          ? (measureCache.get(measureKey) ?? EMPTY_MEASURE)
          : previous;
        if (!recycled && Math.abs(base.metaWidth - width) < 0.5) return previous;
        return { ...base, messageId: measureKey, metaWidth: width };
      });
    },
    [measureKey],
  );

  const showPoll = Boolean(message.poll) && !message.deleted;
  // Shared Instagram metadata on the media row stays eligible; a linked
  // caption row is preferred so its own links work too. Privacy-gated messages
  // (deleted/view-once/ephemeral/poll) never get a preview from either source.
  const mediaLinkPreviewUrl = previewUrlForMessage(message, {
    disabled: linkPreviewsDisabled,
  });
  const captionLinkPreviewUrl = caption
    ? previewUrlForMessage(caption, { disabled: linkPreviewsDisabled })
    : null;
  const linkPreviewUrl = captionLinkPreviewUrl ?? mediaLinkPreviewUrl;
  const linkPreviewIsCaption = captionLinkPreviewUrl !== null;
  /**
   * A poll is a card, not a line of text: WhatsApp gives it the whole bubble
   * column. Same width as a media/text bubble gets from the mode's max-width
   * share, after the group avatar gutter, and with no content-sized shrink.
   */
  const pollGutter = !direct && !outgoing ? GROUP_GUTTER : 0;
  const pollBubbleWidth = Math.max(
    0,
    Math.floor(
      ((screenWidth - MESSAGE_ROW_INSET * 2 - pollGutter) *
        variant["bubble.maxWidthPct"]) /
        100,
    ),
  );
  /** A preview card fills the bubble column minus the bubble's inner padding. */
  const previewCardMaxWidth = Math.max(
    80,
    pollBubbleWidth - frame.paddingHorizontal * 2,
  );
  /**
   * Bubble entrance. Incoming bubbles slide 10 pt, settle 0.96 → 1 over
   * 200 ms. Local outgoing sends (outgoing with a `client_id`) grow out of
   * the composer area: they start scaled 0.86, 72 pt down toward the
   * composer, fully transparent, then rise and settle over 300 ms. Echoes of
   * sends from another device have no `client_id` and keep the quieter
   * arrival entrance. The stable key (`client_id ?? id`) means the bubble
   * stays mounted when the optimistic row becomes the saved one, so the
   * animation plays once and is never replayed (FlashList recycling also
   * remembers played keys). Reduced motion jumps straight to the end state.
   */
  const entranceKey = message.client_id || message.id;
  const sendEntrance = isLocalSend(message);
  const entranceProgress = useSharedValue(
    animateEntrance && !reduced ? 0 : 1,
  );
  const entranceSeen = useRef<Set<string>>(new Set());
  /** Key currently owning a running entrance, so recycling can reset it. */
  const entranceOwner = useRef<string | null>(null);
  // Bookkeeping lives in a layout effect, never during render: a discarded
  // concurrent render must not leave a committed row stuck at opacity 0.
  useLayoutEffect(() => {
    if (reduced) {
      cancelAnimation(entranceProgress);
      entranceProgress.value = 1;
      entranceOwner.current = null;
      return;
    }
    if (!animateEntrance) {
      // The screen clears its planned ids as soon as the saved row replaces
      // the optimistic one. Let an in-flight animation finish instead of
      // cutting it off; only reset when FlashList recycles the cell to a
      // different message.
      if (
        entranceOwner.current !== null &&
        entranceOwner.current !== entranceKey
      ) {
        cancelAnimation(entranceProgress);
        entranceProgress.value = 1;
        entranceOwner.current = null;
      }
      return;
    }
    if (entranceSeen.current.has(entranceKey)) return;
    if (entranceSeen.current.size > 64) entranceSeen.current.clear();
    entranceSeen.current.add(entranceKey);
    entranceOwner.current = entranceKey;
    // Duration/easing are set on the JS call; the animated style worklet below
    // only reads shared values, never a module-scope constant.
    cancelAnimation(entranceProgress);
    entranceProgress.value = 0;
    entranceProgress.value = withTiming(1, {
      duration: sendEntrance ? MESSAGE_SEND_ENTRANCE_MS : MESSAGE_ENTRANCE_MS,
      easing: Easing.out(Easing.cubic),
    });
  }, [animateEntrance, entranceKey, entranceProgress, reduced, sendEntrance]);
  const entranceStyle = useAnimatedStyle(() => {
    const progress = entranceProgress.value;
    return {
      opacity: progress,
      transform: [
        { translateY: (1 - progress) * (sendEntrance ? 72 : 10) },
        {
          scale: sendEntrance
            ? 0.86 + progress * 0.14
            : 0.96 + progress * 0.04,
        },
      ],
    };
  });
  const hasMedia = Boolean(message.media);
  // A sticker is not a photo: WhatsApp draws it on the chat background with no
  // bubble, so the row drops the frame entirely.
  const bareSticker = message.kind === "sticker" && hasMedia && !message.text;
  /**
   * Emoji-only messages render jumbo, WhatsApp-style: a measured tier for the
   * glyph size and, with the appearance toggle on (the default), no bubble
   * behind them. A quote keeps its bubble so the quoted block stays legible.
   */
  const emojiInfo = useMemo(() => classifyEmoji(message.text), [message.text]);
  const jumboTier =
    emojiInfo.kind === "emoji-only" &&
    !hasMedia &&
    !showPoll &&
    !message.deleted
      ? emojiInfo.tier
      : null;
  const jumboEmoji = jumboTier !== null;
  // The background switch only controls the bubble paint; the emoji-only
  // parse already happened above, so the row does not re-parse the text.
  const bareEmoji = jumboEmoji && !hasReplyQuote && emojiOnlyEnabled;
  /**
   * Gen Z memes follow the Gen Z store preference (mode + single-emoji memes),
   * not the bubble-background switch. They also render inside the bubble for
   * a replied single emoji, where the quote still needs its own bubble. Wait
   * for the kv read so cold start cannot paint plain jumbo and then swap.
   */
  const genZMemesActive = genZLoaded && singleEmojiMemesActive(genZState);
  const bundledMeme =
    jumboTier === "single" ? lookupEmojiMeme(message.text) : null;
  const emojiMeme = bundledMeme && genZMemesActive ? bundledMeme : null;
  // Only glyphs with a bundled meme can change treatment after the kv read;
  // a plain single emoji (🦄) renders immediately instead of reserving a box.
  const emojiAwaitingGenZ = bundledMeme !== null && !genZLoaded;
  // History imports deliberately skip media downloads, and a live download can
  // fail. Say so instead of leaving an empty bubble that reads as a grey bar.
  // A view-once stub can also arrive with no media at all, regardless of kind.
  const missingMedia = messageMissingMedia(message);
  // The bridge stores a neutral synthetic view-once line on an unavailable
  // stub; the placeholder card below already says what it was, so do not draw
  // that line again as a duplicate caption.
  const unavailableViewOnce = missingMedia && Boolean(message.view_once);
  const unavailableViewOnceStub = isUnavailableViewOnceStub(message);
  // The bridge stores why the file is missing; show that instead of a generic
  // "not archived" for every case.
  const unavailableMedia = missingMedia
    ? mediaUnavailableText(message.kind, message.raw_metadata, {
        viewOnce: message.view_once,
      })
    : null;

  // Reaction chips hang over the bubble's bottom edge. A text bubble reserves a
  // band for them so the last line and the time keep their distance; media and
  // stickers without a time row let the chip sit on their own art instead.
  const timeInside =
    showTime ||
    variant["meta.everyBubble"] ||
    message.status === "failed" ||
    captionFailed ||
    retrying ||
    queued ||
    captionRetrying ||
    captionQueued;
  const reserveChipBand =
    message.reactions.length > 0 && (!hasMedia || timeInside);
  /** The bubble's bottom padding before any reaction band is reserved. */
  const baseBubblePaddingBottom = bareEmoji || bareSticker
    ? 0
    : hasMedia
      ? 4
      : frame.paddingBottom;
  const reactionPadTarget = Math.max(
    baseBubblePaddingBottom,
    REACTION_BUBBLE_PADDING,
  );

  /**
   * The reaction band animates only for newly added/removed emojis. The first
   * render of a message (mount, scroll-in, recycle) has no previous keys, so
   * existing chips never replay their pop.
   */
  const reactionGroups = useMemo(
    () =>
      message.reactions.length > 0
        ? groupReactions(message.reactions, userId)
        : [],
    [message.reactions, userId],
  );
  const reactionChipKeys = useMemo(
    () => reactionGroups.map((group) => reactionEmojiKey(group.emoji)),
    [reactionGroups],
  );
  const committedReactionKeys = useRef<{
    owner: string;
    keys: readonly string[];
  } | null>(null);
  const previousReactionEntry = committedReactionKeys.current;
  const addedReactionKeys =
    previousReactionEntry !== null && previousReactionEntry.owner === measureKey
      ? newReactionKeys(previousReactionEntry.keys, reactionChipKeys)
      : NO_NEW_REACTION_KEYS;
  useLayoutEffect(() => {
    committedReactionKeys.current = {
      owner: measureKey,
      keys: reactionChipKeys,
    };
  }, [measureKey, reactionChipKeys]);

  // Chips hang over the bubble's bottom edge. The band and the bubble padding
  // are fixed layout values (no UI-thread height/padding timing): adding the
  // first reaction is one FlashList reflow, with no double motion or overlap.
  const bubblePadBottom = reserveChipBand
    ? reactionPadTarget
    : baseBubblePaddingBottom;

  // Pulse the bubble when the user's own heart goes absent → present. The
  // committed snapshot is keyed by measureKey, so mount/recycle/echo never
  // replays it; reduced motion skips it entirely.
  const bubblePulseScale = useSharedValue(1);
  const committedHeart = useRef<{ owner: string; hearted: boolean } | null>(null);
  useLayoutEffect(() => {
    const previous = committedHeart.current;
    const pulse =
      !reduced && shouldPulseOwnHeart(previous, measureKey, hearted);
    committedHeart.current = { owner: measureKey, hearted };
    if (previous && previous.owner !== measureKey) {
      cancelAnimation(bubblePulseScale);
      bubblePulseScale.value = 1;
    }
    if (!pulse) return;
    cancelAnimation(bubblePulseScale);
    bubblePulseScale.value = withSequence(
      withTiming(BUBBLE_PULSE_SCALE, {
        duration: BUBBLE_PULSE_OUT_MS,
        easing: Easing.out(Easing.cubic),
      }),
      withSpring(1, BUBBLE_PULSE_SPRING),
    );
  }, [bubblePulseScale, hearted, measureKey, reduced]);
  const bubblePulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: bubblePulseScale.value }],
  }));

  const messageIdRef = useRef(message.id);
  messageIdRef.current = message.id;
  /** Stable across the optimistic local:* → saved UUID reconcile. */
  const flightKeyRef = useRef(measureKey);
  flightKeyRef.current = measureKey;
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;

  /** Fly from `from` (or the bubble centre) to `to`, pulsing the chip on arrival. */
  const firePendingLike = useCallback((pending: PendingLikeFlight, to: FlyingLikePoint) => {
    if (reducedRef.current) return;
    if (flightKeyRef.current !== pending.messageId) return;
    if (!isValidFlyingLikePoint(to)) return;
    const launch = (from: FlyingLikePoint | null) => {
      if (reducedRef.current) return;
      if (flightKeyRef.current !== pending.messageId) return;
      if (!from || flyingLikeDistance(from, to) < FLYING_LIKE_MIN_DISTANCE) {
        pulseReactionChip(pending.messageId, pending.emojiKey);
        return;
      }
      const reached = fireFlyingLike({
        from,
        to,
        emoji: pending.emoji,
        onArrive: () => pulseReactionChip(pending.messageId, pending.emojiKey),
      });
      if (!reached) pulseReactionChip(pending.messageId, pending.emojiKey);
    };
    if (pending.from) {
      launch(pending.from);
      return;
    }
    measureViewInWindow(bubbleRef.current, (rect) => {
      launch(rect ? centerOfFlyingLikeRect(rect) : null);
    });
  }, []);

  /** Arm a chip-targeted flight on an accepted own-reaction add. */
  const scheduleLikeFlight = useCallback(
    (emoji: string, from: FlyingLikePoint | null) => {
      if (reducedRef.current) return;
      const messageId = flightKeyRef.current;
      if (!messageId) return;
      cancelPendingLikeFlight();
      const pending: PendingLikeFlight = {
        messageId,
        emojiKey: reactionEmojiKey(emoji),
        emoji,
        from: from && isValidFlyingLikePoint(from) ? from : null,
        timer: null,
      };
      pending.timer = setTimeout(() => {
        if (pendingLikeRef.current !== pending) return;
        pendingLikeRef.current = null;
        // The chip never reported a rect: land on the bubble's bottom corner.
        measureViewInWindow(bubbleRef.current, (rect) => {
          if (flightKeyRef.current !== pending.messageId) return;
          if (!rect) {
            pulseReactionChip(pending.messageId, pending.emojiKey);
            return;
          }
          firePendingLike(pending, anchorFromRect(rect, burstSide));
        });
      }, CHIP_FLIGHT_FALLBACK_MS);
      pendingLikeRef.current = pending;
    },
    [burstSide, cancelPendingLikeFlight, firePendingLike],
  );

  useEffect(
    () =>
      subscribeReactionChipRects((messageId, emojiKey, rect) => {
        const pending = pendingLikeRef.current;
        if (!pending) return;
        if (
          pending.messageId !== messageId ||
          pending.emojiKey !== emojiKey ||
          flightKeyRef.current !== messageId
        ) {
          return;
        }
        if (pending.timer) clearTimeout(pending.timer);
        pendingLikeRef.current = null;
        firePendingLike(pending, centerOfFlyingLikeRect(rect));
      }),
    [firePendingLike],
  );

  const rememberBubbleRect = useCallback(() => {
    const view = bubbleRef.current;
    const id = message.id;
    if (!view || !id) return;
    view.measureInWindow((x, y, width, height) => {
      if (messageIdRef.current !== id) return;
      if (width <= 0 || height <= 0) return;
      rememberReactionBubbleRect(id, { x, y, width, height });
    });
  }, [message.id]);
  useEffect(() => {
    const id = message.id;
    if (!id) return;
    return () => {
      forgetReactionBubbleRect(id);
    };
  }, [message.id]);
  useEffect(() => {
    if (!captionId) return;
    return () => {
      forgetReactionBubbleRect(captionId);
    };
  }, [captionId]);
  const openActions = useCallback(() => {
    rememberBubbleRect();
    onActions(message);
  }, [message, onActions, rememberBubbleRect]);
  const openCaptionActions = useCallback(() => {
    if (!caption) return;
    const id = caption.id;
    const view = bubbleRef.current;
    if (view && id) {
      view.measureInWindow((x, y, width, height) => {
        if (width <= 0 || height <= 0) return;
        rememberReactionBubbleRect(id, { x, y, width, height });
      });
    }
    onActions(caption);
  }, [caption, onActions]);

  /**
   * Run the toggle once and fire haptic/flight only when it was accepted. A
   * synchronous `false` (offline, unsupported, signed out) means the parent
   * never applied the optimistic reaction, so nothing celebrates. A Promise is
   * the accepted optimistic path; a later network rollback restores the chip.
   */
  const applyReaction = useCallback(
    (emoji: string, celebrate: boolean, from?: FlyingLikePoint | null): boolean => {
      if (!onToggleReaction) return false;
      let outcome: boolean | Promise<boolean> | void;
      try {
        outcome = onToggleReaction(message, emoji);
      } catch {
        return false;
      }
      if (outcome === false) return false;
      if (
        outcome &&
        typeof outcome === "object" &&
        typeof (outcome as Promise<boolean>).catch === "function"
      ) {
        void (outcome as Promise<boolean>).catch(() => {});
      }
      tapLight();
      if (celebrate) {
        scheduleLikeFlight(emoji, from ?? null);
      } else {
        cancelPendingLikeFlight();
      }
      return true;
    },
    [cancelPendingLikeFlight, message, onToggleReaction, scheduleLikeFlight],
  );

  // Must run unconditionally: a system/placeholder row below returns early, and
  // FlashList recycles the same MessageRow instance into a normal bubble.
  const rowStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: replyOffset.value }],
  }));

  if (message.kind === "call") {
    const info = callMessageInfo(message);
    const label = t(callMessageLabelKey(info));
    const caller = outgoing ? "" : senderLabel(message, senderContext);
    const head = caller !== "" ? `${caller} · ${label}` : label;
    return (
      <CallNotice
        text={`${head} · ${formatTime(message.timestamp)}`}
        video={info.isVideo}
        unanswered={isCallUnanswered(info)}
      />
    );
  }

  if (message.kind === "system" && !(unavailableViewOnceStub && unavailableMedia)) {
    // Old bridge builds stored encrypted add-ons as empty system rows, WhatsApp
    // duplicate reaction copies as emoji, and Instagram action_log items
    // without a description as the generic "Chat updated." fallback. They are
    // noise and render nothing; new rows are no longer stored at all. An
    // unavailable view-once stub is stored as kind "system" too, but it falls
    // through to the media card instead of becoming a generic notice.
    const notice = resolveSystemMessage(message, t, { names: participantNames });
    if (notice.hidden) return null;
    return (
      <SystemNotice
        text={`${notice.text} · ${formatTime(message.timestamp)}`}
        icon={notice.icon}
        accessibilityLabel={`${t("message.systemNotice")}: ${notice.text}`}
      />
    );
  }

  // WhatsApp's "Waiting for this message" stand-in was stored as a text row by
  // older bridge builds. It is a wait, not a message: a full bubble (and a
  // quote of it) misrepresents someone as having said it.
  if (!message.media && isWhatsAppPlaceholder(message.text)) {
    return (
      <SystemNotice
        text={`${t("message.whatsappWaitingNotice")} · ${formatTime(message.timestamp)}`}
      />
    );
  }

  // A group names each sender; a 1:1 chat never repeats a name. A group title
  // is never an author, so a row the bridge could not attribute reads as an
  // unknown member instead of labelling every bubble with the group's name.
  const senderName = outgoing
    ? t("chat.you")
    : senderLabel(message, senderContext);
  /**
   * One colour per person, so a group reads as several authors instead of one
   * yellow wall. A 1:1 chat keeps the mode's single token: it never repeats a
   * name anyway.
   */
  const senderInk = senderColor(
    direct ? "" : message.sender_id,
    scheme,
    bubbleTokens.senderNameColor,
  );

  // Our own group bubbles show a reader line whenever the readers are real:
  // a full `read` or a partial delivered/sent group read. A 1:1 keeps the
  // ticks, an incoming bubble has nobody we could list, and failed/pending
  // sends never claim readers. With no visible readers the whole line
  // disappears rather than claiming "Seen by 0".
  const readerLookup: ReaderLookup = {
    names: readerNames ?? participantNames,
    phones: readerPhones ?? participantPhones,
  };
  const selfReaderIds = message.sender_id
    ? [...(selfIds ?? []), message.sender_id]
    : selfIds;
  const seenBy =
    outgoing && !direct && canShowSeenBy(message.status)
      ? seenBySummary(message.reads, {
          ...readerLookup,
          selfIds: selfReaderIds,
        })
      : null;
  // The line itself belongs only to the latest own message with receipts;
  // every bubble keeps its ticks, and the ticks still open the reader list.
  const seenByLine = showSeenBy ? seenBy : null;
  const openSeenBy =
    seenBy !== null && onOpenSeenBy !== undefined
      ? () => onOpenSeenBy?.(message)
      : undefined;

  const composedLabel = [
    senderName,
    formatTime(message.timestamp),
    legacyQuote !== null
      ? [legacyQuote.quote, legacyQuote.body].filter(Boolean).join(". ")
      : message.text ??
        caption?.text ??
        (message.media || message.poll || message.view_once
          ? messageSnippet(message)
          : t("message.messageDeleted")),
    message.edited_at || caption?.edited_at ? t("message.edited") : "",
    isMessagePinned(message) ? t("chat.pinnedIndicator") : "",
    deliveryLabel(message.status),
    captionFailed ? t("message.notSent") : "",
    seenByLine ?? "",
  ]
    .filter(Boolean)
    .join(". ");

  // The last bubble of a group carries the tail corner; the others stay round
  // so a stack reads as one block.
  const tail = showTime;

  const threadLink =
    supports(capabilities, "threads") && Boolean(message.thread_id);
  const ephemeral = Boolean(ephemeralLabel(message)) && !message.media;
  // The time can only hug the text when the text is the last thing in the
  // bubble: a media caption, poll card, thread link or retry button needs the
  // row below it, and a failed send brings a button instead of a timestamp.
  const timeCanHugText =
    Boolean(message.text) &&
    legacyQuote === null &&
    !showPoll &&
    !hasMedia &&
    !missingMedia &&
    !hidden &&
    !message.deleted &&
    message.status !== "failed" &&
    !threadLink &&
    !ephemeral &&
    !jumboEmoji &&
    !linkPreviewUrl;

  const timePlacement: TimePlacement = timePlacementFor({
    metaInline: variant["meta.inline"],
    timeInside,
    timeCanHugText,
    // A quote header changes the bubble width, so the reply's meta always
    // stays on its own footer row under the text.
    hasQuote: hasReplyQuote,
    timeJoinsLine: measure.timeJoinsLine,
    lastLine: measure.lastLine,
    textBoxWidth: measure.textBoxWidth,
    metaWidth: measure.metaWidth,
    gutter: variant["meta.gutter"],
  });

  /** Body, link and timestamp ink for this side of the conversation. */
  const ink = bubbleTextInk(bubbleTokens, outgoing);
  const linkInk = outgoing
    ? bubbleTokens.outgoingLink
    : bubbleTokens.incomingLink;
  // Bare emoji sits on the wallpaper, not on a bubble fill, so its meta uses
  // the wall-safe muted ink instead of the bubble-side colour.
  const metaInk = bareEmoji
    ? colors.mutedStrong
    : bubbleMetaInk(bubbleTokens, outgoing);
  const readTick = tickInk(variant, colors.accent);
  const pinnedActive = isMessagePinned(message);
  /** Shared link/mention renderer for plain and legacy-quote body text. */
  const renderLinkedText = (value: string) =>
    linkify(value, mentionNames).map((part, index) =>
      part.type === "link" ? (
        <AppText
          key={`${part.value}-${index}`}
          variant="reading"
          color={linkInk}
          style={styles.link}
          onPress={() => {
            if (part.href && isInstagramReelUrl(part.href)) {
              setInstagramLink(part.href);
              return;
            }
            if (part.href) void Linking.openURL(part.href);
          }}
          accessibilityRole="link"
        >
          {part.value}
        </AppText>
      ) : part.type === "mention" ? (
        <AppText
          key={`${part.value}-${index}`}
          variant="reading"
          color={linkInk}
          style={styles.mention}
        >
          {part.value}
        </AppText>
      ) : (
        <AppText
          key={`text-${index}`}
          variant="reading"
          color={ink}
          style={styles.text}
        >
          {part.value}
        </AppText>
      ),
    );
  // A latched single line reserves the meta box before it joins the line, so
  // the text is not laid out twice.
  const reservedMeta =
    timePlacement === "row" ? metaReserve(measure, variant["meta.gutter"]) : 0;

  const delivery = outgoing ? (
    <View
      style={styles.delivery}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <StatusTick
        messageId={measureKey}
        status={message.status}
        metaInk={metaInk}
        readInk={readTick}
      />
    </View>
  ) : null;
  // The ticks are the compact entry point to the same reader list; with no
  // readers they stay a plain status glyph.
  const deliveryNode =
    delivery !== null && openSeenBy !== undefined ? (
      <Pressable
        onPress={openSeenBy}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={seenBy ?? t("message.deliveryStatus")}
        accessibilityHint={t("message.openReadersHint")}
      >
        {delivery}
      </Pressable>
    ) : (
      delivery
    );

  // The time, "edited", the ticks and the retry button. One node, three homes:
  // its own row, the right of a single text line, or the empty corner after a
  // wrapped last line.
  const meta = timeInside ? (
    <View
      style={[
        styles.timeRow,
        timePlacement === "row"
          ? reservedMeta > 0
            ? styles.timeRowFloating
            : styles.timeRowOnLine
          : timePlacement === "float"
            ? styles.timeRowFloating
            : null,
      ]}
      onLayout={measureMeta}
    >
      {pinnedActive ? <Icon name="pin" size={11} color={metaInk} /> : null}
      {message.edited_at || caption?.edited_at ? (
        <AppText variant="micro" color={metaInk}>
          {t("message.edited")}
        </AppText>
      ) : null}
      {message.deleted && (message.text || message.media) ? (
        <AppText variant="micro" color={colors.accent}>
          {t("message.archived")}
        </AppText>
      ) : null}
      {retrying || queued ? (
        <Icon name="clock" size={11} color={metaInk} />
      ) : message.status === "failed" ? (
        <>
          <View style={styles.failedDot} />
          <AppText variant="micro" color={colors.danger}>
            {t("message.notSent")}
          </AppText>
          {canRetryMessage(message) || captionRetryable ? (
            <TextButton onPress={() => onRetry(message)} color={colors.danger}>
              {t("common.tryAgain")}
            </TextButton>
          ) : null}
        </>
      ) : (
        <>
          <AppText variant="micro" color={metaInk} style={styles.time}>
            {formatTime(message.timestamp)}
          </AppText>
          {deliveryNode}
        </>
      )}
    </View>
  ) : null;

  const body = (
    <Pressable
      onLongPress={() => {
        tapMedium();
        openActions();
      }}
      delayLongPress={350}
      accessibilityRole="text"
      accessibilityLabel={composedLabel}
      accessibilityHint={
        canQuickReact
          ? canReply
            ? t("message.a11y.reactHeartWithReply", {
                direction:
                  side === 1
                    ? t("message.directionRight")
                    : t("message.directionLeft"),
              })
            : t("message.a11y.reactHeart")
          : canReply
            ? t("message.a11y.swipeToReply", {
                direction:
                  side === 1
                    ? t("message.directionRight")
                    : t("message.directionLeft"),
              })
            : t("message.a11y.longPressActions")
      }
      accessibilityActions={[
        ...(canReply
          ? [{ name: "activate", label: t("chat.action.reply") }]
          : []),
        ...(canQuickReact
          ? [
              {
                name: "react",
                label: hearted
                  ? t("message.removeHeart")
                  : t("chat.action.reactWith", { emoji: QUICK_REACTION_EMOJI }),
              },
            ]
          : []),
        { name: "actions", label: t("message.messageActions") },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate" && canReply) onReply(message);
        if (event.nativeEvent.actionName === "react" && canQuickReact) {
          const adding = !hearted;
          applyReaction(QUICK_REACTION_EMOJI, adding, null);
        }
        if (event.nativeEvent.actionName === "actions") openActions();
      }}
      style={({ pressed }) => [
        styles.row,
        outgoing ? styles.rowOut : styles.rowIn,
        showMeta ? styles.groupStart : null,
        pressed ? { opacity: 0.96 } : null,
      ]}
    >
      <View
        style={[
          styles.messageLine,
          !direct && !outgoing ? styles.lineGroup : null,
        ]}
      >
        {!direct && !outgoing ? (
          <View style={styles.avatarGutter}>
            {showMeta && hasSenderIdentity(message, source) ? (
              <SenderAvatar
                chatId={message.chat_id}
                senderId={message.sender_id}
                title={senderName}
                size={28}
                enabled={sourceHasProfilePhotos(source)}
                onPress={onSenderPress ? () => onSenderPress(message) : undefined}
              />
            ) : null}
          </View>
        ) : null}
        <View
          style={[
            styles.column,
            outgoing ? styles.columnOut : styles.columnIn,
            highlighted ? styles.highlighted : null,
          ]}
        >
        {showMeta && !direct && !outgoing ? (
          <AppText
            variant="micro"
            color={senderInk}
            style={styles.sender}
          >
            {senderName}
          </AppText>
        ) : null}

        <Pressable
          accessible={false}
          // Arm only on a completed tap (`onPress`): a vertical scroll that
          // starts on the bubble cancels the press and never arms the heart.
          onPress={
            canQuickReact && !hearted
              ? (event) => {
                  if (!doubleTapRef.current.register(Date.now())) return;
                  applyReaction(
                    QUICK_REACTION_EMOJI,
                    true,
                    pointFromPressEvent(event),
                  );
                }
              : undefined
          }
          onLongPress={() => {
            // A long press must not leave a stale first tap armed.
            doubleTapRef.current.reset();
            tapMedium();
            openActions();
          }}
          delayLongPress={350}
        >
          <Animated.View
            ref={bubbleRef}
            collapsable={false}
            style={[
              styles.bubble,
              outgoing ? styles.bubbleOut : styles.bubbleIn,
              tail && variant["bubble.tail"] === "corner"
                ? outgoing
                  ? styles.tailOut
                  : styles.tailIn
                : null,
              hasMedia ? styles.bubbleMedia : null,
              bareSticker ? styles.bubbleSticker : null,
              bareEmoji ? styles.bubbleEmojiBare : null,
              // A poll takes the full bubble column instead of hugging its
              // content: options, counts and the vote bar all get the width.
              showPoll ? { width: pollBubbleWidth } : null,
              // Chips hang over the bottom edge, so the time needs breathing
              // room above them. Plain padding (not UI-thread timing) makes the
              // first like a single FlashList reflow.
              { paddingBottom: bubblePadBottom },
              bubblePulseStyle,
            ]}
          >
          {replyQuote ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={quoteA11yLabel}
              accessibilityHint={t("message.jumpToRepliedHint")}
              onPress={() => {
                if (privateQuoteTarget && onPrivateQuotePress) {
                  onPrivateQuotePress(privateQuoteTarget);
                  return;
                }
                if (quoteJumpId) onQuotePress?.(quoteJumpId);
              }}
              onLongPress={() => {
                tapMedium();
                openActions();
              }}
              delayLongPress={350}
              style={({ pressed }) => [
                styles.replyQuote,
                outgoing ? styles.replyQuoteOut : styles.replyQuoteIn,
                quoteLayout?.maxWidthPercent != null
                  ? { maxWidth: `${quoteLayout.maxWidthPercent}%` }
                  : null,
                replyQuote.state === "loading" ? styles.replyQuoteLoading : null,
                pressed ? styles.replyQuotePressed : null,
              ]}
            >
              {quoteLayout?.showAuthor || quoteIcon ? (
                <View style={styles.replyAuthorRow}>
                  {quoteIcon ? (
                    <Icon name={quoteIcon} size={12} color={ink} />
                  ) : null}
                  {quoteLayout?.showAuthor ? (
                    <AppText
                      variant="micro"
                      // Both sides use the bubble's own body ink so the author and
                      // snippet stay readable on the quote's tinted shade.
                      color={ink}
                      style={[styles.replyAuthor, styles.replyAuthorText]}
                      numberOfLines={quoteLayout.authorNumberOfLines}
                    >
                      {replyAuthor}
                    </AppText>
                  ) : null}
                </View>
              ) : null}
              {quoteLayout?.showSnippet ? (
                <AppText
                  variant="micro"
                  color={ink}
                  numberOfLines={quoteLayout.snippetNumberOfLines}
                >
                  {replySnippet}
                </AppText>
              ) : null}
            </Pressable>
          ) : null}

          {message.media ? (
            <MediaView
              message={message}
              senderLabel={senderName}
              onViewed={onViewed}
              gutter={!direct && !outgoing ? GROUP_GUTTER : 0}
              onLongPress={() => {
                tapMedium();
                openActions();
              }}
            />
          ) : null}

          {unavailableMedia !== null ? (
            <View style={styles.missingMedia}>
              <View style={styles.missingMediaIcon}>
                <Icon
                  name={
                    unavailableMedia.genericViewOnce
                      ? "eye"
                      : message.kind === "video"
                        ? "video"
                        : message.kind === "audio" || message.kind === "voice"
                          ? "audio"
                          : message.kind === "document"
                            ? "document"
                            : "image"
                  }
                  size={18}
                  color={colors.muted}
                />
              </View>
              <View style={styles.missingMediaBody}>
                <AppText
                  variant="body"
                  color={colors.text}
                  style={styles.missingMediaTitle}
                >
                  {unavailableMedia.title}
                </AppText>
                <AppText variant="micro">{unavailableMedia.detail}</AppText>
              </View>
            </View>
          ) : null}

          {caption ? (
            <View style={styles.groupCaption}>
              <Pressable
                accessible={false}
                onLongPress={() => {
                  doubleTapRef.current.reset();
                  tapMedium();
                  openCaptionActions();
                }}
                delayLongPress={350}
              >
                <AppText
                  variant="reading"
                  color={ink}
                  style={styles.captionText}
                >
                  {linkify(caption.text ?? "", mentionNames).map((part, index) =>
                    part.type === "link" ? (
                      <AppText
                        key={`caption-link-${part.value}-${index}`}
                        variant="reading"
                        color={linkInk}
                        style={styles.link}
                        onPress={() => {
                          if (part.href && isInstagramReelUrl(part.href)) {
                            setInstagramLink(part.href);
                            return;
                          }
                          if (part.href) void Linking.openURL(part.href);
                        }}
                        accessibilityRole="link"
                      >
                        {part.value}
                      </AppText>
                    ) : part.type === "mention" ? (
                      <AppText
                        key={`caption-mention-${part.value}-${index}`}
                        variant="reading"
                        color={linkInk}
                        style={styles.mention}
                      >
                        {part.value}
                      </AppText>
                    ) : (
                      <AppText
                        key={`caption-text-${index}`}
                        variant="reading"
                        color={ink}
                        style={styles.captionText}
                      >
                        {part.value}
                      </AppText>
                    ),
                  )}
                </AppText>
              </Pressable>
              {captionRetrying || captionQueued || captionPending ? (
                <View style={styles.captionState}>
                  <Icon name="clock" size={11} color={metaInk} />
                </View>
              ) : null}
              {captionFailed && !captionRetrying ? (
                <View style={styles.captionFailedRow}>
                  <View style={styles.failedDot} />
                  <AppText variant="micro" color={colors.danger}>
                    {t("message.notSent")}
                  </AppText>
                  {captionCanRetry ? (
                    <TextButton
                      disabled={captionRetrying}
                      onPress={() => onRetry(caption)}
                      color={colors.danger}
                    >
                      {t("common.tryAgain")}
                    </TextButton>
                  ) : null}
                </View>
              ) : null}
              {captionFailed && !captionRetrying && captionErrorDetail ? (
                <AppText
                  variant="micro"
                  color={colors.danger}
                  style={styles.failedDetail}
                >
                  {captionErrorDetail}
                </AppText>
              ) : null}
              {captionFailed &&
              !captionRetrying &&
              !captionCanRetry &&
              caption?.direction === "outgoing" ? (
                <AppText
                  variant="micro"
                  color={metaInk}
                  style={styles.failedDetail}
                >
                  {t("message.retryUnavailable")}
                </AppText>
              ) : null}
            </View>
          ) : null}

          {!hidden && message.status === "pending" && !message.media ? (
            <QueuedAttachment
              message={message}
              color={metaInk}
              onCancel={onCancelSending}
            />
          ) : null}

          {hidden ? (
            <View style={styles.deleted}>
              <AppText variant="body" color={colors.muted}>
                {t("message.messageDeleted")}
              </AppText>
              <AppText variant="micro">
                {message.deleted_reason === "deleted_for_everyone"
                  ? t("message.deletedForEveryoneBody")
                  : t("message.deletedHereBody")}
              </AppText>
              <TextButton
                onPress={() => onReveal(message)}
                color={colors.muted}
                accessibilityLabel={t("message.revealArchivedCopy")}
              >
                {t("message.revealArchivedCopy")}
              </TextButton>
            </View>
          ) : !message.text &&
            !message.media &&
            message.status === "pending" &&
            Boolean(message.pending_media_id) &&
            !isOutboxLocalMediaMarker(message.pending_media_id) ? (
            <AppText variant="reading" color={colors.muted} style={styles.text}>
              {t("message.sendingAttachment")}
            </AppText>
          ) : unavailableViewOnce ? null : message.text && !showPoll && emojiAwaitingGenZ ? (
            // Gen Z preference read is in flight: reserve the single-emoji box
            // without painting a plain jumbo glyph that would swap to a meme.
            <View
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.jumboEmoji,
                outgoing ? styles.jumboEnd : null,
                {
                  width: EMOJI_SIZE.single.fontSize,
                  height: EMOJI_SIZE.single.lineHeight,
                },
              ]}
            />
          ) : message.text && !showPoll && emojiMeme ? (
            <GenZEmojiMemeSticker
              meme={emojiMeme}
              messageId={message.id}
              pop={animateEntrance}
              reduced={reduced}
              color={bareEmoji ? colors.text : ink}
            />
          ) : message.text && !showPoll && jumboTier ? (
            <JumboEmoji
              text={message.text}
              tier={jumboTier}
              messageId={message.id}
              pop={bareEmoji && animateEntrance}
              reduced={reduced}
              color={bareEmoji ? colors.text : ink}
              alignEnd={outgoing}
            />
          ) : message.text && !showPoll ? (
            legacyQuote ? (
              <View style={styles.legacyQuoteWrap}>
                <View style={styles.legacyQuoteBlock}>
                  <AppText
                    variant="micro"
                    color={metaInk}
                    style={styles.legacyQuoteText}
                  >
                    {legacyQuote.quote}
                  </AppText>
                </View>
                {legacyQuote.body ? (
                  <View style={styles.textBlock}>
                    <AppText
                      variant="reading"
                      color={ink}
                      style={styles.text}
                    >
                      {renderLinkedText(legacyQuote.body)}
                    </AppText>
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                style={[
                  styles.textBlock,
                  reservedMeta > 0 ? { paddingRight: reservedMeta } : null,
                ]}
              >
                <AppText
                  variant="reading"
                  color={ink}
                  style={styles.text}
                  onTextLayout={measureText}
                  onLayout={measureTextBox}
                >
                  {renderLinkedText(message.text)}
                </AppText>
                {timePlacement === "row" || timePlacement === "float" ? meta : null}
              </View>
            )
          ) : null}

          {linkPreviewUrl ? (
            <LinkPreviewCard
              url={linkPreviewUrl}
              messageId={
                linkPreviewIsCaption && caption ? caption.id : message.id
              }
              maxWidth={previewCardMaxWidth}
              onLongPress={() => {
                tapMedium();
                if (linkPreviewIsCaption) openCaptionActions();
                else openActions();
              }}
            />
          ) : null}

          {showPoll && message.poll ? (
            <PollCard
              poll={message.poll}
              userId={userId}
              capabilities={capabilities}
              source={source}
              accountBacked={accountBacked}
              isMine={outgoing}
              chatId={message.chat_id}
              directory={directory}
              busy={pollBusy}
              onVote={(optionIds) => onVotePoll?.(message, optionIds)}
              onClose={() => onClosePoll?.(message)}
            />
          ) : null}

          {threadLink ? (
            <TextButton
              onPress={() => onOpenThread?.(message)}
              color={colors.muted}
              style={styles.threadLink}
              accessibilityLabel={
                threadCount > 0
                  ? threadCount === 1
                    ? t("message.openThreadReplyOne", { count: threadCount })
                    : t("message.openThreadReplies", { count: threadCount })
                  : t("message.openThread")
              }
            >
              {threadCount > 0
                ? threadCount === 1
                  ? t("message.replyCountOne", { count: threadCount })
                  : t("message.replyCountOther", { count: threadCount })
                : t("message.openThread")}
            </TextButton>
          ) : null}

          {ephemeral ? (
            <AppText variant="micro" color={colors.accent}>
              {ephemeralLabel(message)}
            </AppText>
          ) : null}

          {timePlacement === "stacked" ? meta : null}
          {message.status === "failed" && failedDetail ? (
            <AppText
              variant="micro"
              color={colors.danger}
              style={styles.failedDetail}
            >
              {failedDetail}
            </AppText>
          ) : null}
          {message.status === "failed" &&
          !canRetryMessage(message) &&
          !captionRetryable &&
          message.direction === "outgoing" ? (
            <AppText
              variant="micro"
              color={metaInk}
              style={styles.failedDetail}
            >
              {t("message.retryUnavailable")}
            </AppText>
          ) : null}
          <QuoteFlash active={quoteHighlighted} />
        </Animated.View>
        </Pressable>

        <View
          style={[
            styles.reactionBand,
            reactionGroups.length > 0 ? styles.reactionBandOverlap : null,
          ]}
        >
          {/* Keyed by row identity so recycling a cell into another message
              skips the old chips' ZoomOut exits instead of ghosting them over
              the new message's chips. Same-message removals still animate. */}
          <LayoutAnimationConfig key={measureKey} skipExiting>
            <View style={styles.reactions}>
              {reactionGroups.map((group) => {
                const chipKey = reactionEmojiKey(group.emoji);
                const interactive =
                  supports(capabilities, "reactions") &&
                  Boolean(onToggleReaction);
                const canOpenPeople = Boolean(onOpenReactions);
                const reactionLabel =
                  group.names.length > 0
                    ? t("message.reactionLabelFrom", {
                        emoji: group.emoji,
                        count: group.count,
                        names: group.names.join(", "),
                      })
                    : t("message.reactionLabel", {
                        emoji: group.emoji,
                        count: group.count,
                      });
                return (
                  <ReactionChip
                    key={chipKey}
                    glyph={group.emoji}
                    count={group.count}
                    mine={group.mine}
                    interactive={interactive}
                    label={reactionLabel}
                    hint={
                      interactive
                        ? canOpenPeople
                          ? t("reaction.chipHint")
                          : t("message.addsOrRemovesReaction")
                        : canOpenPeople
                          ? t("reaction.longPressHint")
                          : undefined
                    }
                    pop={!reduced && addedReactionKeys.has(chipKey)}
                    reduced={reduced}
                    messageId={measureKey}
                    emojiKey={chipKey}
                    onPress={(event) => {
                      const anchor = pointFromPressEvent(event);
                      applyReaction(group.emoji, !group.mine, anchor);
                    }}
                    onLongPress={
                      onOpenReactions
                        ? () => onOpenReactions(message, chipKey)
                        : undefined
                    }
                    peopleLabel={t("reaction.showPeople")}
                  />
                );
              })}
            </View>
          </LayoutAnimationConfig>
        </View>

        {seenByLine ? (
          <Pressable
            onPress={openSeenBy}
            disabled={openSeenBy === undefined}
            hitSlop={6}
            accessibilityRole={openSeenBy ? "button" : "text"}
            accessibilityLabel={seenByLine}
            accessibilityHint={
              openSeenBy ? t("message.openReadersHint") : undefined
            }
            style={styles.seenBy}
          >
            <AppText
              variant="micro"
              color={colors.mutedStrong}
              numberOfLines={1}
            >
              {seenByLine}
            </AppText>
          </Pressable>
        ) : null}
        </View>
      </View>
    </Pressable>
  );

  /**
   * One gesture, one side.
   *
   * `activeOffsetX` only yields an activation offset on the reply side, so the
   * opposite direction never even starts the pan: the bubble cannot be dragged
   * the wrong way, cannot buzz and cannot reply. `failOffsetY` hands a mostly
   * vertical drag straight back to the thread.
   */
  const replyGesture = Gesture.Pan()
    .enabled(canReply)
    .activeOffsetX(
      side === 1
        ? [-10_000, REPLY_SWIPE_SLOP]
        : [-REPLY_SWIPE_SLOP, 10_000],
    )
    .failOffsetY([-REPLY_SWIPE_VERTICAL_SLOP, REPLY_SWIPE_VERTICAL_SLOP])
    .onStart(() => {
      // A horizontal drag is not a tap; drop any armed first tap so a drag
      // followed by a tap cannot count as a double tap.
      runOnJS(clearDoubleTap)();
    })
    .onUpdate((event) => {
      const decision = replySwipeDecision(
        event.translationX,
        event.translationY,
        REPLY_SWIPE_THRESHOLD,
        direction,
      );
      if (decision === "arm" && !armedBuzzed.value) {
        armedBuzzed.value = true;
        runOnJS(tapLight)();
      }
      replyOffset.value = replySwipeOffset(
        event.translationX,
        event.translationY,
        REPLY_SWIPE_THRESHOLD,
        direction,
      );
    })
    .onEnd((event) => {
      const decision = replySwipeDecision(
        event.translationX,
        event.translationY,
        REPLY_SWIPE_THRESHOLD,
        direction,
      );
      // Release decides; the row always returns to rest either way.
      if (decision === "arm") runOnJS(fireReply)();
      replyOffset.value = reduced
        ? 0
        : withSpring(0, motion.spring.settle);
    })
    .onFinalize((_event, success) => {
      // A cancelled pan never reached onEnd; put the row back either way.
      if (!success) {
        replyOffset.value = reduced ? 0 : withSpring(0, motion.spring.settle);
      }
      // Clear the arm latch so the next gesture can buzz again.
      armedBuzzed.value = false;
    });

  return (
    <Animated.View style={entranceStyle}>
      <GestureDetector gesture={replyGesture} touchAction="pan-y">
        <View
          style={[
            styles.swipeContainer,
            // A wallpaper image sits behind the whole thread; an opaque row
            // would hide it. Without one this is the same wall paint as before.
            wallpaper ? styles.swipeContainerBare : null,
          ]}
        >
          {canReply ? (
            <View
              style={[
                styles.swipeTrack,
                side === 1 ? styles.swipeTrackStart : styles.swipeTrackEnd,
              ]}
              pointerEvents="none"
            >
              <ReplyAction offset={replyOffset} side={side} />
            </View>
          ) : null}
          <Animated.View style={rowStyle}>{body}</Animated.View>
        </View>
      </GestureDetector>
      {instagramLink ? (
        <InstagramPostViewer
          visible
          url={instagramLink}
          onClose={() => setInstagramLink(null)}
        />
      ) : null}
    </Animated.View>
  );
});

/** Gap between album cells; the bubble's own 4 pt inset frames the grid. */
const ALBUM_GAP = 2;

/**
 * One grid bubble for a sender's consecutive photos/clips. `conversation.ts`
 * decides the run; this only draws it, so the composer keeps sending one body
 * per photo and each photo keeps its own viewer.
 */
interface AlbumRowProps {
  /** Oldest first. */
  messages: BetaMessage[];
  showMeta: boolean;
  showTime: boolean;
  direct?: boolean;
  senderName: string;
  source: ChatSource;
  /** A quote jump landed on one of these photos: tint the grid briefly. */
  quoteHighlighted?: boolean;
  onViewed: (message: BetaMessage) => void;
  onActions: (message: BetaMessage) => void;
  /** Tapping the sender's avatar opens that person's profile. */
  onSenderPress?: (message: BetaMessage) => void;
}

function sameAlbumMessages(
  previous: BetaMessage[],
  next: BetaMessage[],
): boolean {
  if (previous === next) return true;
  if (previous.length !== next.length) return false;
  for (let index = 0; index < previous.length; index += 1) {
    if (previous[index] !== next[index]) return false;
  }
  return true;
}

function albumRowPropsEqual(prev: AlbumRowProps, next: AlbumRowProps): boolean {
  return (
    prev.showMeta === next.showMeta &&
    prev.showTime === next.showTime &&
    prev.direct === next.direct &&
    prev.senderName === next.senderName &&
    prev.source === next.source &&
    prev.quoteHighlighted === next.quoteHighlighted &&
    prev.onViewed === next.onViewed &&
    prev.onActions === next.onActions &&
    prev.onSenderPress === next.onSenderPress &&
    sameAlbumMessages(prev.messages, next.messages)
  );
}

export const AlbumRow = memo(function AlbumRow({
  messages,
  showMeta,
  showTime,
  direct = false,
  senderName,
  source,
  quoteHighlighted = false,
  onViewed,
  onActions,
  onSenderPress,
}: AlbumRowProps) {
  const { width: screenWidth } = useWindowDimensions();
  const oldest = messages[0]!;
  const newest = messages[messages.length - 1]!;
  const bubbleRef = useRef<ReactionBurstViewHandle>(null);
  const openAlbumActions = useCallback(
    (target: BetaMessage) => {
      const view = bubbleRef.current;
      if (view) {
        view.measureInWindow((x, y, width, height) => {
          if (width <= 0 || height <= 0) return;
          rememberReactionBubbleRect(target.id, { x, y, width, height });
        });
      }
      onActions(target);
    },
    [onActions],
  );
  useEffect(
    () => () => {
      for (const item of messages) forgetReactionBubbleRect(item.id);
    },
    [messages],
  );
  const outgoing = oldest.direction === "outgoing";
  const gutter = !direct && !outgoing ? GROUP_GUTTER : 0;
  const boxWidth = mediaBoxWidth(
    screenWidth,
    variant["bubble.maxWidthPct"],
    gutter,
  );
  const cell = Math.max(0, Math.floor((boxWidth - ALBUM_GAP) / 2));
  // One tile height for every cell, so a mixed album still reads as a grid;
  // the thumbnail crops and the viewer shows the whole photo.
  const tileHeight = Math.max(64, Math.round(cell * 0.8));
  const metaInk = bubbleMetaInk(bubbleTokens, outgoing);
  const readTick = tickInk(variant, colors.accent);
  const stamp = showTime || variant["meta.everyBubble"];
  const albumPinned = messages.some((item) => isMessagePinned(item));

  return (
    <View
      style={[
        styles.row,
        outgoing ? styles.rowOut : styles.rowIn,
        showMeta ? styles.groupStart : null,
      ]}
    >
      <View
        style={[
          styles.messageLine,
          !direct && !outgoing ? styles.lineGroup : null,
        ]}
      >
        {!direct && !outgoing ? (
          <View style={styles.avatarGutter}>
            {showMeta && hasSenderIdentity(oldest, source) ? (
              <SenderAvatar
                chatId={oldest.chat_id}
                senderId={oldest.sender_id}
                title={senderName}
                size={28}
                enabled={sourceHasProfilePhotos(source)}
                onPress={
                  onSenderPress ? () => onSenderPress(oldest) : undefined
                }
              />
            ) : null}
          </View>
        ) : null}
        <View
          style={[
            styles.column,
            outgoing ? styles.columnOut : styles.columnIn,
          ]}
        >
          {showMeta && !direct && !outgoing ? (
            <AppText
              variant="micro"
              color={senderColor(
                oldest.sender_id,
                scheme,
                bubbleTokens.senderNameColor,
              )}
              style={styles.sender}
            >
              {senderName}
            </AppText>
          ) : null}
          <Pressable
            onLongPress={() => openAlbumActions(newest)}
            delayLongPress={350}
            // Each photo keeps its own viewer and label; the wrapper is only
            // the long-press target for actions.
            accessible={false}
          >
            <View
              ref={bubbleRef}
              collapsable={false}
              style={[
                styles.bubble,
                outgoing ? styles.bubbleOut : styles.bubbleIn,
                variant["bubble.tail"] === "corner"
                  ? outgoing
                    ? styles.tailOut
                    : styles.tailIn
                  : null,
                styles.bubbleMedia,
              ]}
            >
              <View style={styles.albumGrid}>
                {messages.map((item) => (
                  <View key={item.id} style={[styles.albumCell, { width: cell }]}>
                    <MediaView
                      message={item}
                      senderLabel={senderName}
                      onViewed={onViewed}
                      width={cell}
                      fixedHeight={tileHeight}
                      onLongPress={() => openAlbumActions(item)}
                    />
                  </View>
                ))}
              </View>
              {stamp ? (
                <View style={styles.albumMeta}>
                  {albumPinned ? (
                    <Icon name="pin" size={11} color={metaInk} />
                  ) : null}
                  <AppText
                    variant="micro"
                    color={metaInk}
                    style={styles.time}
                  >
                    {formatTime(newest.timestamp)}
                  </AppText>
                  {outgoing ? (
                    <View
                      style={styles.delivery}
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      {newest.status === "read" ? (
                        <Icon name="checks" size={12} color={readTick} />
                      ) : newest.status === "delivered" ? (
                        <Icon name="checks" size={12} color={metaInk} />
                      ) : newest.status === "sent" ? (
                        <Icon name="check" size={12} color={metaInk} />
                      ) : (
                        <Icon name="clock" size={11} color={metaInk} />
                      )}
                    </View>
                  ) : null}
                </View>
              ) : null}
              <QuoteFlash active={quoteHighlighted} />
            </View>
          </Pressable>
        </View>
      </View>
    </View>
  );
}, albumRowPropsEqual);

/** The active mode's bubble box, resolved once for the style table below. */
const frame = bubbleFrame(bubbleTokens, variant);

const styles = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingVertical: 1 },
  rowOut: { alignItems: "flex-end" },
  rowIn: { alignItems: "flex-start" },
  groupStart: { marginTop: 10 },
  messageLine: {
    flexDirection: "row",
    alignItems: "flex-start",
    maxWidth: `${frame.maxWidthPercent}%`,
  },
  lineGroup: { maxWidth: "92%" },
  avatarGutter: { width: 28, marginRight: 8, marginTop: 1 },
  column: { flexShrink: 1 },
  columnOut: { alignItems: "flex-end" },
  columnIn: { alignItems: "flex-start" },
  highlighted: {
    backgroundColor: colors.highlight,
    borderRadius: variant["bubble.radius"],
  },
  /** Quote jump tint, drawn over the bubble and faded by `QuoteFlash`. */
  quoteFlash: {
    ...StyleSheet.absoluteFill,
    borderRadius: frame.borderRadius,
    backgroundColor: colors.highlight,
  },
  /**
   * The measured box: padding and radius come from the mode's bubble tokens
   * (`padX/padY/padBottom`, `bubbleRadius`) through the variant, so a mode that
   * declares 10/6/6 actually draws 10/6/6. ppipac's defaults are byte-identical
   * to the literals this table used to hold.
   */
  bubble: {
    paddingHorizontal: frame.paddingHorizontal,
    paddingTop: frame.paddingTop,
    paddingBottom: frame.paddingBottom,
    borderRadius: frame.borderRadius,
    minWidth: 56,
    gap: 3,
  },
  bubbleIn: { backgroundColor: bubbleTokens.incomingColor },
  bubbleOut: { backgroundColor: bubbleTokens.outgoingColor },
  // A chip hangs 12 pt over the bottom edge; the fixed band margin pulls it up
  // and the bubble's padding reserve keeps the time clear of it.
  bubbleMedia: { padding: 4, overflow: "hidden" },
  // Emoji-only: the fill is gone and the jumbo glyph sits on the wall itself.
  bubbleEmojiBare: {
    backgroundColor: "transparent",
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    minWidth: 0,
    borderRadius: 0,
    gap: 0,
  },
  jumboEmoji: { flexShrink: 1, paddingVertical: 2 },
  jumboEnd: { alignItems: "flex-end" },
  memeWrap: { alignItems: "center", gap: 2, paddingVertical: 2, paddingHorizontal: 4 },
  memeGlyphWrap: { alignItems: "center", justifyContent: "center" },
  // Sticker glyph is a touch larger than the plain single-emoji tier.
  memeGlyph: {
    fontSize: EMOJI_SIZE.single.fontSize + 12,
    lineHeight: EMOJI_SIZE.single.lineHeight + 8,
    textAlign: "center",
  },
  memeCaption: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    backgroundColor: bubbleTokens.chipColor,
  },
  memeCaptionText: { fontFamily: fonts.uiSemibold, letterSpacing: 0.2 },
  // Stickers sit directly on the chat background, like WhatsApp.
  bubbleSticker: {
    backgroundColor: "transparent",
    padding: 0,
    minWidth: 0,
    borderRadius: 0,
  },
  missingMedia: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 5,
    paddingHorizontal: 1,
    minWidth: 190,
  },
  missingMediaIcon: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.06)",
  },
  missingMediaBody: { flexShrink: 1, gap: 1 },
  missingMediaTitle: { fontFamily: fonts.uiMedium },
  albumGrid: { flexDirection: "row", flexWrap: "wrap", gap: ALBUM_GAP },
  albumCell: { borderRadius: 10, overflow: "hidden" },
  albumMeta: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
    paddingTop: 2,
  },
  tailIn: { borderBottomLeftRadius: bubbleTokens.tailRadius },
  tailOut: { borderBottomRightRadius: bubbleTokens.tailRadius },
  sender: {
    fontFamily: fonts.uiSemibold,
    // Same gutter as the body, so the name sits on the text's left edge.
    marginLeft: frame.paddingHorizontal,
    marginBottom: 2,
  },
  /** Message body reads on a tighter line box than the default reading style. */
  text: { flexShrink: 1, lineHeight: frame.lineHeight },
  link: {
    textDecorationLine: "underline",
    lineHeight: frame.lineHeight,
  },
  mention: {
    fontFamily: fonts.readingMedium,
    lineHeight: frame.lineHeight,
  },
  /**
   * The text plus, when it fits, the time on the same line. `relative` is the
   * anchor for the floating time row; `alignItems: flex-end` puts a shared-row
   * time on the last line's baseline box.
   */
  textBlock: { position: "relative", flexDirection: "row", alignItems: "flex-end" },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
  },
  /** Single text line: the bubble widens for the time instead of stacking it. */
  timeRowOnLine: { marginStart: variant["meta.gutter"] },
  /** Wrapped text: drawn in the empty corner right of the last line. */
  timeRowFloating: { position: "absolute", right: 0, bottom: 0 },
  time: { fontVariant: ["tabular-nums"] },
  delivery: { marginLeft: 1 },
  seenBy: {
    alignSelf: "flex-end",
    paddingHorizontal: 4,
    paddingTop: 2,
    maxWidth: "100%",
  },
  failedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.danger,
  },
  failedDetail: {
    alignSelf: "flex-end",
    textAlign: "right",
    maxWidth: "100%",
    paddingHorizontal: 2,
  },
  groupCaption: {
    paddingHorizontal: 6,
    paddingBottom: 4,
    paddingTop: 2,
    gap: 3,
  },
  captionText: { flexShrink: 1, lineHeight: frame.lineHeight },
  captionState: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
  },
  captionFailedRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
  },
  replyQuote: {
    borderStartWidth: 2,
    borderStartColor: colors.accent,
    borderRadius: 8,
    paddingStart: 8,
    paddingEnd: 8,
    paddingVertical: 4,
    gap: 1,
    marginBottom: 2,
    // The real fix: the quote used to carry maxWidth: "92%", which Yoga
    // resolved against the row width (not the shrink-wrapped bubble) and
    // stretched a short reply ("tufff") under a media quote into a huge empty
    // bubble. There is no percentage cap now; the one-line author cap and
    // two-line snippet cap come from replyQuoteLayout in bubble-meta.ts.
    // flexShrink/minWidth only let a long quote wrap inside the measured
    // bubble width; they were not the cause of the stretch.
    flexShrink: 1,
    minWidth: 0,
  },
  replyQuoteIn: { backgroundColor: bubbleTokens.incomingQuoteColor },
  replyQuoteOut: { backgroundColor: bubbleTokens.outgoingQuoteColor },
  replyQuotePressed: { opacity: 0.6 },
  replyQuoteLoading: { opacity: 0.65 },
  replyAuthorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minWidth: 0,
  },
  replyAuthor: { fontFamily: fonts.uiSemibold },
  replyAuthorText: { flexShrink: 1 },
  legacyQuoteWrap: { flexShrink: 1, gap: 2, maxWidth: "100%" },
  legacyQuoteBlock: {
    borderStartWidth: 2,
    borderStartColor: colors.accent,
    paddingStart: 8,
    paddingVertical: 2,
  },
  legacyQuoteText: { lineHeight: frame.lineHeight },
  deleted: { gap: 6, paddingVertical: 2 },
  reactionBand: {
    overflow: "visible",
    paddingBottom: REACTION_BAND_PADDING_BOTTOM,
    marginBottom: REACTION_BAND_MARGIN_BOTTOM,
  },
  // The chip hangs below the bubble, over its bottom edge like WhatsApp, so it
  // lands in the same place for incoming and outgoing rows (the column already
  // aligns its children to the bubble's leading edge). The overlap is a fixed
  // margin, never an animated height, so FlashList sees one reflow.
  reactionBandOverlap: { marginTop: -REACTION_CHIP_OVERLAP },
  reactions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  reaction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minHeight: REACTION_CHIP_MIN_HEIGHT,
    paddingVertical: REACTION_CHIP_PADDING_VERTICAL,
    paddingHorizontal: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
    backgroundColor: bubbleTokens.chipColor,
    overflow: "visible",
  },
  // The mode accent marks your own reaction; no brass is hard-coded.
  reactionMine: {
    borderColor: colors.accent,
  },
  reactionEmoji: {
    fontSize: REACTION_CHIP_EMOJI_FONT_SIZE,
    lineHeight: REACTION_CHIP_EMOJI_LINE_HEIGHT,
    includeFontPadding: false,
    textAlign: "center",
    textAlignVertical: "center",
  },
  threadLink: { alignSelf: "flex-start", marginTop: 2 },
  systemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 10,
  },
  systemLabel: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    flexShrink: 1,
  },
  systemRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  systemText: { textAlign: "center", color: colors.muted },
  // Instagram: one centred line, no rules and no chip.
  systemTextRow: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 10 },
  systemPlainText: { textAlign: "center", color: colors.muted, fontSize: 12 },
  // WhatsApp: a tinted card, like its encryption notice.
  systemChipRow: { alignItems: "center", paddingHorizontal: 24, paddingVertical: 6 },
  systemChip: {
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    backgroundColor: bubbleTokens.chipColor,
  },
  systemChipText: { textAlign: "center", color: bubbleTokens.chipText },
  callLabel: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    flexShrink: 1,
  },
  callText: { textAlign: "center", color: colors.muted },
  callUnansweredText: { color: colors.signal },
  swipeContainer: { backgroundColor: bubbleTokens.wallColor, overflow: "hidden" },
  swipeContainerBare: { backgroundColor: "transparent" },
  // The cue sits under the bubble, aligned to the side the reply comes from.
  swipeTrack: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  swipeTrackStart: { justifyContent: "flex-start" },
  swipeTrackEnd: { justifyContent: "flex-end" },
  swipeAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 20,
  },
  swipeActionRtl: { paddingLeft: 0, paddingRight: 20 },
});
