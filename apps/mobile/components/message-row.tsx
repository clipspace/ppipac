//Co-created by ai DeepSeek V4.1 Flash 1017
import { memo, useEffect, useRef } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  FadeIn,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import type { BetaMessage, Capabilities, ChatSource } from "@/lib/types";
import { ephemeralLabel, groupReactions, supports } from "@/lib/beta";
import { createDoubleTapDetector } from "@/lib/double-tap";
import {
  deliveryLabel,
  colorForKey,
  formatTime,
  isReactionOnlyText,
  linkify,
  messageSnippet,
} from "@/lib/format";
import { tapLight } from "@/lib/haptics";
import { bubble, bubbleTint, colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { TextButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { MediaView } from "./media-view";
import { PollCard } from "./poll-card";

interface MessageRowProps {
  message: BetaMessage;
  chatTitle: string;
  /** Oldest message of a group: sender name goes here. */
  showMeta: boolean;
  /** Newest message of a group: time, ticks and the tail corner go here. */
  showTime: boolean;
  /** 1:1 chats never repeat a name; only groups label the sender. */
  direct?: boolean;
  /** Token (`880…`) to display name, so group mentions read `@Anna`. */
  mentionNames?: ReadonlyMap<string, string>;
  replyMessage: BetaMessage | null;
  capabilities: Capabilities;
  source: ChatSource;
  userId: string;
  threadCount?: number;
  pollBusy?: boolean;
  /** Search jump target, drawn with a temporary highlight. */
  highlighted?: boolean;
  onReply: (message: BetaMessage) => void;
  onActions: (message: BetaMessage) => void;
  onRetry: (message: BetaMessage) => void;
  onViewed: (message: BetaMessage) => void;
  onReveal: (message: BetaMessage) => void;
  onOpenThread?: (message: BetaMessage) => void;
  onVotePoll?: (
    message: BetaMessage,
    optionIds: string[],
  ) => void | Promise<void>;
  onClosePoll?: (message: BetaMessage) => void;
  onToggleReaction?: (message: BetaMessage, emoji: string) => void;
}

const QUICK_REACTION_EMOJI = "❤️";

/** One builder for every fresh bubble: a new one per render is a new prop identity. */
const FRESH_BUBBLE_ENTRANCE = FadeIn.duration(180);

function ReplyAction({ progress }: { progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, progress.value)),
    transform: [{ translateX: (1 - Math.min(1, progress.value)) * 10 }],
  }));
  return (
    <Animated.View
      style={[styles.swipeAction, style]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Icon name="reply" size={20} color={colors.text} />
      <AppText variant="micro" color={colors.text}>
        Reply
      </AppText>
    </Animated.View>
  );
}

export const MessageRow = memo(function MessageRow({
  message,
  chatTitle,
  showMeta,
  showTime,
  direct = false,
  mentionNames,
  replyMessage,
  capabilities,
  source,
  userId,
  threadCount = 0,
  pollBusy = false,
  highlighted = false,
  onReply,
  onActions,
  onRetry,
  onViewed,
  onReveal,
  onOpenThread,
  onVotePoll,
  onClosePoll,
  onToggleReaction,
}: MessageRowProps) {
  const reduced = useReducedMotion();
  const swipeRef = useRef<SwipeableMethods>(null);
  const outgoing = message.direction === "outgoing";
  const hidden = message.deleted && !message.text && !message.media;
  const canReply = supports(capabilities, "replies") && Boolean(onReply);
  const canQuickReact =
    supports(capabilities, "reactions") &&
    Boolean(onToggleReaction) &&
    !message.deleted;
  /** WhatsApp's quick tap adds a heart and never removes one on a re-tap. */
  const hearted = message.reactions.some(
    (reaction) =>
      reaction.sender_id === userId && reaction.emoji === QUICK_REACTION_EMOJI,
  );
  const doubleTapRef = useRef(createDoubleTapDetector());
  const showPoll = Boolean(message.poll) && !message.deleted;
  const fresh = Date.now() - new Date(message.timestamp).getTime() < 4_000;
  const appear = useSharedValue(fresh && !reduced ? 0 : 1);
  const hasMedia = Boolean(message.media);
  // A sticker is not a photo: WhatsApp draws it on the chat background with no
  // bubble, so the row drops the frame entirely.
  const bareSticker = message.kind === "sticker" && hasMedia && !message.text;
  // History imports deliberately skip media downloads, and a live download can
  // fail. Say so instead of leaving an empty bubble that reads as a grey bar.
  const missingMedia =
    !message.media &&
    !message.deleted &&
    message.status !== "pending" &&
    ["image", "sticker", "video", "audio", "document"].includes(message.kind);

  useEffect(() => {
    if (!fresh || reduced) return;
    appear.value = withTiming(1, { duration: 180 });
  }, [appear, fresh, reduced]);

  const appearStyle = useAnimatedStyle(() => ({
    opacity: appear.value,
    transform: [{ scale: 0.99 + appear.value * 0.01 }],
  }));

  if (message.kind === "system") {
    // Old bridge builds stored encrypted add-ons as empty system rows, and
    // WhatsApp's duplicate reaction copies as an emoji in a system row. Both
    // are noise; skip them (new rows are no longer stored at all).
    if (!message.text || isReactionOnlyText(message.text)) return null;
    return (
      <View style={styles.systemRow}>
        <View style={styles.systemRule} />
        <AppText variant="micro" style={styles.systemText}>
          {message.text ?? "System notice"} · {formatTime(message.timestamp)}
        </AppText>
        <View style={styles.systemRule} />
      </View>
    );
  }

  // In a group the quoted message is someone else, so the chat title would just
  // repeat the group name (or a raw JID before the subject syncs). Use the
  // quoted message's own sender name, the way WhatsApp labels a reply.
  const replyAuthor = replyMessage
    ? replyMessage.direction === "outgoing"
      ? "You"
      : direct
        ? chatTitle
        : replyMessage.sender_name?.trim() || chatTitle
    : "Earlier message";

  // Groups report each sender's name; fall back to the chat title when the
  // bridge did not (older WhatsApp rows, direct chats).
  const senderName = outgoing
    ? "You"
    : message.sender_name?.trim() || chatTitle;

  const composedLabel = [
    senderName,
    formatTime(message.timestamp),
    message.text ??
      (message.media || message.poll ? messageSnippet(message) : "Message deleted"),
    message.edited_at ? "edited" : "",
    deliveryLabel(message.status),
  ]
    .filter(Boolean)
    .join(". ");

  // The last bubble of a group carries the tail corner; the others stay round
  // so a stack reads as one block.
  const tail = showTime;
  const timeInside = showTime || message.status === "failed";
  // Reaction chips hang over the bubble's bottom edge. A text bubble reserves a
  // band for them so the last line and the time keep their distance; media and
  // stickers without a time row let the chip sit on their own art instead.
  const reserveChipBand =
    message.reactions.length > 0 && (!hasMedia || timeInside);

  const body = (
    <Pressable
      onLongPress={() => onActions(message)}
      delayLongPress={350}
      accessibilityRole="text"
      accessibilityLabel={composedLabel}
      accessibilityHint={
        canQuickReact
          ? canReply
            ? "Use the React action to add a heart. Swipe right to reply. Long press for message actions."
            : "Use the React action to add a heart. Long press for message actions."
          : canReply
            ? "Swipe right to reply. Long press for message actions."
            : "Long press for message actions."
      }
      accessibilityActions={[
        ...(canReply ? [{ name: "activate", label: "Reply" }] : []),
        ...(canQuickReact
          ? [
              {
                name: "react",
                label: hearted
                  ? "Remove heart"
                  : `React with ${QUICK_REACTION_EMOJI}`,
              },
            ]
          : []),
        { name: "actions", label: "Message actions" },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate" && canReply) onReply(message);
        if (event.nativeEvent.actionName === "react" && canQuickReact) {
          tapLight();
          onToggleReaction?.(message, QUICK_REACTION_EMOJI);
        }
        if (event.nativeEvent.actionName === "actions") onActions(message);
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
            {showMeta ? (
              <SenderAvatar
                chatId={message.chat_id}
                senderId={message.sender_id}
                title={senderName}
                size={28}
                enabled={source === "whatsapp"}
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
            color={colorForKey(message.sender_id || senderName)}
            style={styles.sender}
          >
            {senderName}
          </AppText>
        ) : null}

        <Pressable
          accessible={false}
          // Arm on touch-down: release-to-release timing missed the 300 ms
          // window for slower taps. The detector then needs a second press.
          onPressIn={
            canQuickReact && !hearted
              ? () => {
                  if (!doubleTapRef.current.register(Date.now())) return;
                  tapLight();
                  onToggleReaction?.(message, QUICK_REACTION_EMOJI);
                }
              : undefined
          }
          onLongPress={() => {
            // A long press must not leave a stale first tap armed.
            doubleTapRef.current.reset();
            onActions(message);
          }}
          delayLongPress={350}
        >
          <View
            style={[
              styles.bubble,
              outgoing ? styles.bubbleOut : styles.bubbleIn,
              tail ? (outgoing ? styles.tailOut : styles.tailIn) : null,
              hasMedia ? styles.bubbleMedia : null,
              bareSticker ? styles.bubbleSticker : null,
              // Chips hang over the bottom edge, so the time needs breathing
              // room above them to never share that band.
              reserveChipBand ? styles.bubbleWithReactions : null,
            ]}
          >
          {message.reply_to ? (
            <View style={styles.replyQuote}>
              <AppText variant="micro" color={colors.accent} style={styles.replyAuthor}>
                {replyAuthor}
              </AppText>
              <AppText variant="micro" numberOfLines={2}>
                {replyMessage
                  ? messageSnippet(replyMessage)
                  : "This reply points to a message outside the loaded history."}
              </AppText>
            </View>
          ) : null}

          {message.media ? (
            <MediaView
              message={message}
              senderLabel={senderName}
              onViewed={onViewed}
            />
          ) : null}

          {missingMedia ? (
            <View style={styles.missingMedia}>
              <View style={styles.missingMediaIcon}>
                <Icon
                  name={
                    message.kind === "video"
                      ? "video"
                      : message.kind === "audio"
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
                  {message.kind === "video"
                    ? "Video"
                    : message.kind === "audio"
                      ? "Audio"
                      : message.kind === "document"
                        ? "Document"
                        : message.kind === "sticker"
                          ? "Sticker"
                          : "Photo"}{" "}
                  unavailable
                </AppText>
                <AppText variant="micro">
                  This attachment was not archived.
                </AppText>
              </View>
            </View>
          ) : null}

          {hidden ? (
            <View style={styles.deleted}>
              <AppText variant="body" color={colors.muted}>
                Message deleted
              </AppText>
              <AppText variant="micro">
                {message.deleted_reason === "deleted_for_everyone"
                  ? "Deleted for everyone. A copy stays encrypted on your server."
                  : "Hidden here. A copy stays encrypted on your server."}
              </AppText>
              <TextButton
                onPress={() => onReveal(message)}
                color={colors.muted}
                accessibilityLabel="Reveal archived copy"
              >
                Reveal archived copy
              </TextButton>
            </View>
          ) : !message.text && !message.media && message.status === "pending" ? (
            <AppText variant="reading" color={colors.muted} style={styles.text}>
              Sending attachment…
            </AppText>
          ) : message.text && !showPoll ? (
            <AppText variant="reading" style={styles.text}>
              {linkify(message.text, mentionNames).map((part, index) =>
                part.type === "link" ? (
                  <AppText
                    key={`${part.value}-${index}`}
                    variant="reading"
                    color={colors.accent}
                    style={styles.link}
                    onPress={() => {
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
                    color={colors.accent}
                    style={styles.mention}
                  >
                    {part.value}
                  </AppText>
                ) : (
                  <AppText key={`text-${index}`} variant="reading" style={styles.text}>
                    {part.value}
                  </AppText>
                ),
              )}
            </AppText>
          ) : null}

          {showPoll && message.poll ? (
            <PollCard
              poll={message.poll}
              userId={userId}
              capabilities={capabilities}
              source={source}
              isMine={outgoing}
              busy={pollBusy}
              onVote={(optionIds) => onVotePoll?.(message, optionIds)}
              onClose={() => onClosePoll?.(message)}
            />
          ) : null}

          {!supports(capabilities, "reactions") ? (
            <AppText variant="micro" color={colors.muted}>
              Reactions are not available on this server.
            </AppText>
          ) : null}

          {supports(capabilities, "threads") && Boolean(message.thread_id) ? (
            <TextButton
              onPress={() => onOpenThread?.(message)}
              color={colors.muted}
              style={styles.threadLink}
              accessibilityLabel={
                threadCount > 0
                  ? `Open thread, ${threadCount} replies`
                  : "Open thread"
              }
            >
              {threadCount > 0
                ? `${threadCount} ${threadCount === 1 ? "reply" : "replies"}`
                : "Open thread"}
            </TextButton>
          ) : null}

          {ephemeralLabel(message) && !message.media ? (
            <AppText variant="micro" color={colors.accent}>
              {ephemeralLabel(message)}
            </AppText>
          ) : null}

          {timeInside ? (
            <View style={styles.timeRow}>
              {message.edited_at ? (
                <AppText variant="micro" color={colors.muted}>
                  edited
                </AppText>
              ) : null}
              {message.deleted && (message.text || message.media) ? (
                <AppText variant="micro" color={colors.accent}>
                  archived
                </AppText>
              ) : null}
              {message.status === "failed" ? (
                <>
                  <View style={styles.failedDot} />
                  <AppText variant="micro" color={colors.danger}>
                    Not sent
                  </AppText>
                  {message.id.startsWith("local:") ? (
                    <TextButton onPress={() => onRetry(message)} color={colors.danger}>
                      Try again
                    </TextButton>
                  ) : null}
                </>
              ) : (
                <>
                  <AppText variant="micro" color={colors.muted} style={styles.time}>
                    {formatTime(message.timestamp)}
                  </AppText>
                  {outgoing ? (
                    <View
                      style={styles.delivery}
                      accessibilityElementsHidden
                      importantForAccessibility="no-hide-descendants"
                    >
                      {message.status === "read" ? (
                        <Icon name="checks" size={12} color={colors.accent} />
                      ) : message.status === "delivered" ? (
                        <Icon name="checks" size={12} color={colors.muted} />
                      ) : message.status === "sent" ? (
                        <Icon name="check" size={12} color={colors.muted} />
                      ) : (
                        <Icon name="clock" size={11} color={colors.muted} />
                      )}
                    </View>
                  ) : null}
                </>
              )}
            </View>
          ) : null}
        </View>
        </Pressable>

        {message.reactions.length > 0 ? (
          <View style={styles.reactions}>
            {groupReactions(message.reactions, userId).map((group) => {
              const interactive =
                supports(capabilities, "reactions") && Boolean(onToggleReaction);
              return (
                <Pressable
                  key={group.emoji}
                  disabled={!interactive}
                  onPress={() => onToggleReaction?.(message, group.emoji)}
                  accessibilityRole={interactive ? "button" : "text"}
                  accessibilityLabel={`${group.emoji} ${group.count}${
                    group.names.length > 0 ? ` from ${group.names.join(", ")}` : ""
                  }`}
                  accessibilityHint={
                    interactive ? "Adds or removes your reaction" : undefined
                  }
                  style={({ pressed }) => [
                    styles.reaction,
                    group.mine ? styles.reactionMine : null,
                    pressed && interactive ? { opacity: 0.7 } : null,
                  ]}
                >
                  <AppText style={styles.reactionEmoji}>{group.emoji}</AppText>
                  <AppText variant="micro" color={colors.mutedStrong}>
                    {group.count}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        </View>
      </View>
    </Pressable>
  );

  return (
    <Animated.View
      entering={fresh && !reduced ? FRESH_BUBBLE_ENTRANCE : undefined}
    >
      <Animated.View style={appearStyle}>
        <ReanimatedSwipeable
          ref={swipeRef}
          friction={2.2}
          leftThreshold={56}
          // A reply is a deliberate gesture: require ~24 px of horizontal
          // travel before the swipe arms at all, so scrolling a long thread
          // (or a slightly diagonal tap) no longer opens a reply.
          dragOffsetFromLeft={24}
          dragOffsetFromRight={-24}
          overshootLeft={false}
          enabled={canReply}
          renderLeftActions={(progress) =>
            canReply ? <ReplyAction progress={progress} /> : null
          }
          onSwipeableOpenStartDrag={() => {
            // A horizontal drag is not a tap; drop any armed first tap so a
            // drag followed by a tap cannot count as a double tap.
            doubleTapRef.current.reset();
          }}
          onSwipeableWillOpen={() => {
            if (!canReply) return;
            tapLight();
            onReply(message);
            setTimeout(() => swipeRef.current?.close(), 120);
          }}
          containerStyle={styles.swipeContainer}
        >
          {body}
        </ReanimatedSwipeable>
      </Animated.View>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  row: { paddingHorizontal: 12, paddingVertical: 1 },
  rowOut: { alignItems: "flex-end" },
  rowIn: { alignItems: "flex-start" },
  groupStart: { marginTop: 10 },
  messageLine: {
    flexDirection: "row",
    alignItems: "flex-start",
    maxWidth: "82%",
  },
  lineGroup: { maxWidth: "92%" },
  avatarGutter: { width: 28, marginRight: 8, marginTop: 1 },
  column: { flexShrink: 1 },
  columnOut: { alignItems: "flex-end" },
  columnIn: { alignItems: "flex-start" },
  highlighted: {
    backgroundColor: colors.highlight,
    borderRadius: bubble.radius,
  },
  bubble: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: bubble.radius,
    minWidth: 56,
    gap: 3,
  },
  bubbleIn: { backgroundColor: colors.raised },
  bubbleOut: { backgroundColor: bubbleTint },
  // A chip hangs 12 pt over the bottom edge; lifting the time out of that band
  // keeps the two from ever touching, however narrow the bubble is.
  bubbleWithReactions: { paddingBottom: 16 },
  bubbleMedia: { padding: 4, overflow: "hidden" },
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
  tailIn: { borderBottomLeftRadius: bubble.tail },
  tailOut: { borderBottomRightRadius: bubble.tail },
  sender: {
    fontFamily: fonts.uiSemibold,
    marginLeft: 11,
    marginBottom: 2,
  },
  /** Message body reads on a tighter line box than the default reading style. */
  text: { color: colors.text, lineHeight: 22 },
  link: { textDecorationLine: "underline", lineHeight: 22 },
  mention: { fontFamily: fonts.readingMedium, lineHeight: 22 },
  timeRow: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-end",
    gap: 4,
    marginTop: 1,
    paddingHorizontal: 2,
  },
  time: { fontVariant: ["tabular-nums"] },
  delivery: { marginLeft: 1 },
  failedDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.danger,
  },
  replyQuote: {
    borderLeftWidth: 2,
    borderLeftColor: colors.accent,
    paddingLeft: 8,
    gap: 1,
    marginBottom: 2,
    maxWidth: "92%",
  },
  replyAuthor: { fontFamily: fonts.uiSemibold },
  deleted: { gap: 6, paddingVertical: 2 },
  // The chip hangs below the bubble, over its bottom edge like WhatsApp, so it
  // lands in the same place for incoming and outgoing rows (the column already
  // aligns its children to the bubble's leading edge).
  reactions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: -12,
  },
  reaction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    height: 24,
    paddingHorizontal: 7,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
    backgroundColor: colors.ground,
  },
  reactionMine: {
    backgroundColor: "#D9A44114",
    borderColor: "#D9A44166",
  },
  reactionEmoji: { fontSize: 12 },
  threadLink: { alignSelf: "flex-start", marginTop: 2 },
  systemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 24,
    paddingVertical: 10,
  },
  systemRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  systemText: { textAlign: "center", color: colors.muted },
  swipeContainer: { backgroundColor: colors.ground },
  swipeAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 20,
  },
});
