import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  ZoomIn,
} from "react-native-reanimated";
import type { BetaMessage, Capabilities, ChatSource } from "@/lib/types";
import { supports } from "@/lib/beta";
import { canRetryMessage, messageKey } from "@/lib/message-cache";
import { useGenZMode } from "@/lib/gen-z";
import { useCustomEmojiPalette } from "@/lib/custom-emoji-palette-store";
import { useI18n } from "@/lib/i18n";
import { canReplyPrivately } from "@/lib/private-reply";
import { canPinMessage, isMessagePinned } from "@/lib/pinned-message";
import {
  canEditMessage,
  canShareMessage,
  primaryMessageActions,
} from "@/lib/message-actions";
import {
  canReactToMessage,
  ownReactionEmoji,
  quickReactionsFor,
  reactionChoice,
  reactionEmojiKey,
  sameReactionEmoji,
} from "@/lib/reaction-emoji";
import { shouldDropPendingBurst } from "@/lib/reaction-feedback";
import {
  anchorFromRect,
  isBurstRectVisible,
  reactionBubbleRect,
  type BurstRect,
  type ReactionSide,
} from "@/lib/reaction-burst";
import {
  centerOfFlyingLikeRect,
  fireFlyingLike,
  flyingLikeDistance,
  FLYING_LIKE_MIN_DISTANCE,
  pulseReactionChip,
  reactionChipRect,
} from "@/lib/flying-like";

import { motion } from "@/lib/motion";
import { colors, radius } from "@/lib/theme";
import { tapLight } from "@/lib/haptics";
import { messageSnippet } from "@/lib/format";
import { isOfflineNotice } from "@/lib/offline";
import { AppText } from "./ui/app-text";
import { useDialog } from "./ui/dialog";
import { Icon, type IconName } from "./ui/icons";
import { Notice } from "./ui/notice";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";
import { ReactionGallery } from "./reaction-gallery";

/** Rows arrive in reading order, 20 ms apart, and the stagger stops at six. */
const ROW_STAGGER_MS = 20;
const MAX_STAGGERED_ROWS = 6;

/**
 * The reaction strip is the one thing that pops: it is a row of finger targets,
 * not list content, so the bouncy spring is allowed here. Action rows only
 * fade down.
 */
const REACTION_POP = ZoomIn.springify()
  .damping(motion.spring.bouncy.damping)
  .stiffness(motion.spring.bouncy.stiffness)
  .mass(motion.spring.bouncy.mass);

function ActionRow({
  icon,
  label,
  danger,
  busy,
  onPress,
  index = 0,
}: {
  icon: IconName;
  label: string;
  danger?: boolean;
  /** Shows a spinner in the icon slot while an async action is running. */
  busy?: boolean;
  onPress: () => void;
  /** Position in the sheet; drives the entrance stagger. */
  index?: number;
}) {
  const reduced = useReducedMotion();
  const delay = Math.min(index, MAX_STAGGERED_ROWS - 1) * ROW_STAGGER_MS;
  return (
    <Animated.View
      entering={
        reduced
          ? undefined
          : FadeInDown.duration(motion.duration.quick).delay(delay)
      }
    >
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={onPress}
          style={({ pressed }) => [
            styles.action,
            pressed ? { backgroundColor: colors.wash } : null,
          ]}
        >
          {busy ? (
            <ActivityIndicator size="small" color={danger ? colors.danger : colors.ink} />
          ) : (
            <Icon name={icon} size={19} color={danger ? colors.danger : colors.ink} />
          )}
          <AppText variant="body" color={danger ? colors.danger : colors.ink}>
            {label}
          </AppText>
        </Pressable>
        <Rule />
      </View>
    </Animated.View>
  );
}

/**
 * A reaction button that acknowledges the tap immediately with a small press
 * scale; the reaction itself is fired non-blocking by the sheet handler.
 */
function ReactionButton({
  glyph,
  selected,
  disabled,
  onPress,
  accessibilityLabel,
  accessibilityState,
}: {
  glyph: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
  accessibilityLabel: string;
  accessibilityState?: { selected?: boolean; expanded?: boolean };
}) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  const setPressed = (pressed: boolean) => {
    const target = pressed ? 0.9 : 1;
    if (reduced) {
      scale.value = target;
      return;
    }
    scale.value = withTiming(target, {
      duration: motion.duration.press,
      easing: motion.easing.out,
    });
  };
  return (
    <Animated.View style={animatedStyle}>
      <Pressable
        onPress={onPress}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={accessibilityState}
        accessibilityLabel={accessibilityLabel}
        style={({ pressed }) => [
          styles.reactionButton,
          selected ? styles.reactionSelected : null,
          pressed ? { backgroundColor: colors.wash } : null,
        ]}
      >
        <Text allowFontScaling={false} style={styles.reactionEmoji}>
          {glyph}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

export function MessageActionsSheet({
  message,
  capabilities,
  chatKind,
  source,
  userId,
  onClose,
  onReply,
  onReplyPrivately,
  onRetry,
  retryable = false,
  onEdit,
  onShare,
  onDelete,
  onReveal,
  onThread,
  onReact,
  onStar,
  onPin,
  onRemind,
}: {
  message: BetaMessage | null;
  capabilities: Capabilities;
  /** Kind of the open chat; private replies are only offered in groups. */
  chatKind?: string | null;
  /** Source of the chat; Messenger gets its smaller reaction set. */
  source?: ChatSource | null;
  /** Current user id, used to highlight and remove their own reaction. */
  userId?: string | null;
  onClose: () => void;
  onReply: (message: BetaMessage) => void;
  /** Opens or reuses a 1:1 chat with a group message's sender. */
  onReplyPrivately?: (message: BetaMessage) => void | Promise<void>;
  /** Resends a failed outgoing message with its original idempotency key. */
  onRetry?: (message: BetaMessage) => void | Promise<void>;
  /** The parent can resume this failed row (for example a linked caption). */
  retryable?: boolean;
  onEdit: (message: BetaMessage) => void;
  /** Shares/opens the native share sheet; the caller owns context and media. */
  onShare?: (message: BetaMessage) => void | Promise<void>;
  onDelete: (message: BetaMessage, forEveryone: boolean) => Promise<void>;
  onReveal: (message: BetaMessage) => Promise<void>;
  onThread?: (message: BetaMessage) => void;
  onReact?: (
    message: BetaMessage,
    emoji: string,
  ) => Promise<boolean> | boolean | void;
  onStar?: (message: BetaMessage, starred: boolean) => Promise<void>;
  /**
   * Pin action. With no duration the caller opens the duration picker; with
   * `null` it unpins the message directly (and may reject with copy to show).
   */
  onPin?: (
    message: BetaMessage,
    durationSeconds?: number | null,
  ) => Promise<void> | void;
  /** Opens the time picker; the caller owns reminder creation. */
  onRemind?: (message: BetaMessage) => void;
}) {
  const lastMessage = useRef<BetaMessage | null>(null);
  if (message) lastMessage.current = message;
  const active = message ?? lastMessage.current;
  const dialog = useDialog();
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [galleryOpen, setGalleryOpen] = useState(false);
  const genZ = useGenZMode();
  const customPalette = useCustomEmojiPalette();
  const { t } = useI18n();
  /** Flight scheduled when the reaction was accepted; fires after Sheet.onClosed. */
  const pendingBurst = useRef<{
    messageId: string;
    anchor: BurstRect;
    emoji: string;
    side: ReactionSide;
  } | null>(null);
  const previousMessageId = useRef<string | null>(message?.id ?? null);

  // A different message should not inherit the previous sheet state, and an
  // open/reopen must drop a burst left armed by an interrupted close so it
  // cannot fire stale when the sheet later closes for a different reason.
  useEffect(() => {
    setGalleryOpen(false);
    const nextId = message?.id ?? null;
    if (shouldDropPendingBurst(previousMessageId.current, nextId)) {
      pendingBurst.current = null;
    }
    previousMessageId.current = nextId;
  }, [message?.id]);

  useEffect(
    () => () => {
      pendingBurst.current = null;
    },
    [],
  );

  if (!active) return null;

  const canReply = supports(capabilities, "replies");
  const canPrivateReply =
    Boolean(onReplyPrivately) &&
    canReplyPrivately({
      chatKind,
      direction: active.direction,
      senderId: active.sender_id,
      selfId: userId,
      source,
      capabilities,
      deleted: active.deleted,
      viewOnce: active.view_once,
    });
  const canRetry =
    Boolean(onRetry) &&
    !active.deleted &&
    active.direction === "outgoing" &&
    active.status === "failed" &&
    (canRetryMessage(active) || retryable);
  const canEdit = canEditMessage(capabilities, active);
  const canShare = canShareMessage(active, { hasHandler: Boolean(onShare) });
  const canReveal = active.deleted && !active.text && !active.media;
  const canDelete = supports(capabilities, "deletes");
  // A tombstone can still be hidden for me; deleting it for everyone again
  // would re-delete something the network already buried.
  const canDeleteForEveryone = canDelete && !active.deleted;
  const canReact = canReactToMessage(capabilities, {
    deleted: active.deleted,
    hasHandler: Boolean(onReact),
  });
  const quickReactions = quickReactionsFor(source, genZ, customPalette);
  const ownReaction = ownReactionEmoji(active.reactions, userId);
  const canThread = supports(capabilities, "threads") && Boolean(onThread) && Boolean(active.thread_id);
  const canRemind = Boolean(onRemind) && !active.deleted;
  const canPin = Boolean(onPin) && canPinMessage(capabilities, active);
  const pinned = isMessagePinned(active);

  async function copy() {
    if (active?.text) {
      await Clipboard.setStringAsync(active.text);
      tapLight();
    }
    onClose();
  }

  async function share() {
    if (!active || !onShare || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onShare(active);
      onClose();
    } catch {
      setError(t("chat.shareMessageFailed"));
    } finally {
      setBusy(false);
    }
  }

  function askDelete(forEveryone: boolean) {
    if (!active) return;
    const target = active;
    dialog.show({
      title: forEveryone
        ? t("chat.action.deleteForEveryoneTitle")
        : t("chat.action.deleteForMeTitle"),
      message: forEveryone
        ? t("chat.action.deleteForEveryoneBody")
        : t("chat.action.deleteForMeBody"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: forEveryone
            ? t("chat.action.deleteForEveryone")
            : t("chat.action.deleteForMe"),
          destructive: true,
          onPress: () => {
            void (async () => {
              setBusy(true);
              setError(null);
              try {
                await onDelete(target, forEveryone);
                onClose();
              } catch (cause) {
                setError(
                  cause instanceof Error
                    ? cause.message
                    : t("chat.action.deleteFailed"),
                );
              } finally {
                setBusy(false);
              }
            })();
          },
        },
      ],
    });
  }

  async function reveal() {
    if (!active) return;
    setBusy(true);
    setError(null);
    try {
      await onReveal(active);
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("chat.action.revealFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function star() {
    if (!active || !onStar) return;
    setBusy(true);
    setError(null);
    try {
      await onStar(active, !active.starred);
      tapLight();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : t("chat.action.saveFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  async function unpin() {
    if (!active || !onPin) return;
    setBusy(true);
    setError(null);
    try {
      await onPin(active, null);
      tapLight();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("chat.pinUnpinFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  function react(emoji: string) {
    if (!active || !onReact) return;
    const target = active;
    const removing = sameReactionEmoji(
      ownReactionEmoji(target.reactions, userId),
      emoji,
    );
    // Snapshot the bubble rect captured when the long press opened the sheet;
    // the Modal window goes away and the root overlay shows the burst after
    // Sheet.onClosed reports the close animation actually finished.
    const anchor = reactionBubbleRect(target.id);
    const side: ReactionSide = target.direction === "outgoing" ? "out" : "in";
    // Optimistic toggle runs in the parent; do not block the close on HTTP.
    // The parent owns rollback + the error notice if the request fails. A
    // synchronous false (offline, unsupported, missing auth) is an immediate
    // rejection and must not buzz or celebrate.
    let accepted = false;
    try {
      accepted = onReact(target, emoji) !== false;
    } catch {
      accepted = false;
    }
    onClose();
    if (!accepted) return;
    tapLight();
    if (removing || reduced || !anchor) return;
    const bounds = { width: window.width, height: window.height };
    if (!isBurstRectVisible(anchor, bounds)) return;
    pendingBurst.current = {
      messageId: messageKey(target),
      anchor,
      emoji,
      side,
    };
  }

  const actions = primaryMessageActions({
    retry: canRetry,
    reply: canReply,
    privateReply: canPrivateReply,
    copy: Boolean(active.text),
    share: canShare,
    edit: canEdit,
    star: Boolean(onStar),
    pin: canPin,
    thread: canThread,
    remind: canRemind,
    reveal: canReveal,
  });

  return (
    <Sheet
      visible={Boolean(message)}
      onClose={onClose}
      onClosed={() => {
        const pending = pendingBurst.current;
        pendingBurst.current = null;
        if (!pending || reduced) return;
        const bounds = { width: window.width, height: window.height };
        if (!isBurstRectVisible(pending.anchor, bounds)) return;
        // Fly from the bubble's remembered corner to the freshly added chip;
        // if the chip has not reported a rect (row off-screen), fall back to
        // landing on the remembered bubble corner itself.
        const emojiKey = reactionEmojiKey(pending.emoji);
        const chip = reactionChipRect(pending.messageId, emojiKey);
        const corner = anchorFromRect(pending.anchor, pending.side);
        const to = chip ? centerOfFlyingLikeRect(chip) : corner;
        const origin = chip ? corner : centerOfFlyingLikeRect(pending.anchor);
        if (flyingLikeDistance(origin, to) < FLYING_LIKE_MIN_DISTANCE) {
          pulseReactionChip(pending.messageId, emojiKey);
          return;
        }
        const reached = fireFlyingLike({
          from: origin,
          to,
          emoji: pending.emoji,
          onArrive: () => pulseReactionChip(pending.messageId, emojiKey),
        });
        if (!reached) pulseReactionChip(pending.messageId, emojiKey);
      }}
      dragFromHandleOnly={galleryOpen}
      header={
        <View style={styles.header}>
          <AppText variant="micro" numberOfLines={2}>
            {active.deleted
              ? t("chat.action.deletedMessage")
              : messageSnippet(active)}
          </AppText>
        </View>
      }
    >
      <View style={styles.content}>
        <Rule />

        {canReact ? (
          <>
            <Animated.View
              entering={reduced ? undefined : REACTION_POP}
              style={styles.reactionRow}
              accessibilityLabel={t("chat.action.quickReactions")}
            >
              {quickReactions.map((emoji) => {
                const choice = reactionChoice(active.reactions, userId, emoji);
                return (
                  <ReactionButton
                    key={emoji}
                    glyph={emoji}
                    selected={choice.selected}
                    disabled={busy}
                    onPress={() =>
                      react(choice.selected && ownReaction ? ownReaction : emoji)
                    }
                    accessibilityState={{ selected: choice.selected }}
                    accessibilityLabel={
                      choice.selected
                        ? t("chat.action.removeReaction", { emoji })
                        : t("chat.action.reactWith", { emoji })
                    }
                  />
                );
              })}
              <ReactionButton
                glyph={galleryOpen ? "×" : "＋"}
                selected={galleryOpen}
                disabled={busy}
                onPress={() => setGalleryOpen((open) => !open)}
                accessibilityState={{ expanded: galleryOpen }}
                accessibilityLabel={
                  galleryOpen
                    ? t("chat.action.closeGallery")
                    : t("chat.action.chooseEmoji")
                }
              />
            </Animated.View>
            {galleryOpen ? (
              <ReactionGallery
                reactions={active.reactions}
                userId={userId}
                source={source}
                customPalette={customPalette}
                busy={busy}
                onPick={(emoji) => react(emoji)}
              />
            ) : null}
          </>
        ) : null}

        {actions.map((action, index) => {
          switch (action) {
            case "retry":
              return (
                <ActionRow
                  key={action}
                  icon="retry"
                  label={t("common.tryAgain")}
                  index={index}
                  onPress={() => {
                    if (busy) return;
                    void onRetry?.(active);
                    onClose();
                  }}
                />
              );
            case "reply":
              return (
                <ActionRow
                  key={action}
                  icon="reply"
                  label={t("chat.action.reply")}
                  index={index}
                  onPress={() => {
                    onReply(active);
                    onClose();
                  }}
                />
              );
            case "privateReply":
              return (
                <ActionRow
                  key={action}
                  icon="chat"
                  label={t("chat.replyPrivately")}
                  index={index}
                  onPress={() => {
                    if (busy) return;
                    void onReplyPrivately?.(active);
                    onClose();
                  }}
                />
              );
            case "copy":
              return (
                <ActionRow
                  key={action}
                  icon="copy"
                  label={t("chat.action.copy")}
                  index={index}
                  onPress={() => void copy()}
                />
              );
            case "share":
              return (
                <ActionRow
                  key={action}
                  icon="share"
                  label={busy ? t("share.preparing") : t("chat.action.share")}
                  busy={busy}
                  index={index}
                  onPress={() => void share()}
                />
              );
            case "edit":
              return (
                <ActionRow
                  key={action}
                  icon="edit"
                  label={t("chat.action.edit")}
                  index={index}
                  onPress={() => {
                    onEdit(active);
                    onClose();
                  }}
                />
              );
            case "star":
              return (
                <ActionRow
                  key={action}
                  icon="star"
                  label={
                    active.starred
                      ? t("chat.action.saved")
                      : t("chat.action.save")
                  }
                  index={index}
                  onPress={() => void star()}
                />
              );
            case "pin":
              return (
                <ActionRow
                  key={action}
                  icon={pinned ? "pinOff" : "pin"}
                  label={
                    pinned ? t("chat.action.unpin") : t("chat.action.pin")
                  }
                  index={index}
                  onPress={() => {
                    if (busy) return;
                    if (pinned) {
                      void unpin();
                      return;
                    }
                    onPin?.(active);
                    onClose();
                  }}
                />
              );
            case "thread":
              return (
                <ActionRow
                  key={action}
                  icon="thread"
                  label={t("chat.action.thread")}
                  index={index}
                  onPress={() => {
                    onThread?.(active);
                    onClose();
                  }}
                />
              );
            case "remind":
              return (
                <ActionRow
                  key={action}
                  icon="bell"
                  label={t("chat.action.remind")}
                  index={index}
                  onPress={() => {
                    onRemind?.(active);
                    onClose();
                  }}
                />
              );
            case "reveal":
              return (
                <ActionRow
                  key={action}
                  icon="eye"
                  label={busy ? t("chat.action.revealing") : t("chat.reveal")}
                  index={index}
                  onPress={() => void reveal()}
                />
              );
            default:
              return null;
          }
        })}

        {canDelete ? (
          <ActionRow
            icon="trash"
            label={t("chat.action.deleteForMe")}
            index={actions.length}
            onPress={() => askDelete(false)}
          />
        ) : null}
        {canDeleteForEveryone && active.direction === "outgoing" ? (
          <ActionRow
            icon="trash"
            label={t("chat.action.deleteForEveryone")}
            danger
            index={actions.length + 1}
            onPress={() => askDelete(true)}
          />
        ) : null}

        {error ? (
          <View style={{ paddingTop: 10 }}>
            <Notice tone={isOfflineNotice(error) ? "offline" : "danger"}>{error}</Notice>
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 0 },
  header: { paddingBottom: 6, paddingTop: 2 },
  reactionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 6,
  },
  reactionButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  reactionSelected: {
    backgroundColor: colors.wash,
    borderColor: colors.accent,
  },
  reactionEmoji: { fontSize: 21, lineHeight: 28, color: colors.ink },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
    minHeight: 54,
    paddingVertical: 8,
  },
  actionBody: { flex: 1, gap: 2 },
});
