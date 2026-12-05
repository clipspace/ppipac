import { memo, useEffect, useRef } from "react";
import {
  Linking,
  Pressable,
  StyleSheet,
  View,
} from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  FadeIn,
  LinearTransition,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import type { BetaMessage, Capabilities, ChatSource } from "@/lib/types";
import { ephemeralLabel, groupReactions, supports } from "@/lib/beta";
import { deliveryLabel, formatTime, linkify, messageSnippet } from "@/lib/format";
import { tapLight } from "@/lib/haptics";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { TextButton } from "./ui/button";
import { MediaView } from "./media-view";
import { PollCard } from "./poll-card";

interface MessageRowProps {
  message: BetaMessage;
  chatTitle: string;
  showMeta: boolean;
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
  onVotePoll?: (message: BetaMessage, optionIds: string[]) => void;
  onClosePoll?: (message: BetaMessage) => void;
  onToggleReaction?: (message: BetaMessage, emoji: string) => void;
}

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
      <Icon name="reply" size={20} color={colors.ink} />
      <AppText variant="micro" color={colors.ink}>
        Reply
      </AppText>
    </Animated.View>
  );
}

export const MessageRow = memo(function MessageRow({
  message,
  chatTitle,
  showMeta,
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
  const showPoll = Boolean(message.poll) && !message.deleted;
  const fresh = Date.now() - new Date(message.timestamp).getTime() < 4_000;
  const appear = useSharedValue(fresh && !reduced ? 0 : 1);

  useEffect(() => {
    if (!fresh || reduced) return;
    appear.value = withTiming(1, { duration: 200 });
  }, [appear, fresh, reduced]);

  const appearStyle = useAnimatedStyle(() => ({
    opacity: appear.value,
    transform: [{ scale: 0.99 + appear.value * 0.01 }],
  }));

  if (message.kind === "system") {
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

  const replyAuthor = replyMessage
    ? replyMessage.direction === "outgoing"
      ? "You"
      : chatTitle
    : "Earlier message";

  const composedLabel = [
    outgoing ? "You" : chatTitle,
    formatTime(message.timestamp),
    message.text ??
      (message.media || message.poll ? messageSnippet(message) : "Message deleted"),
    message.edited_at ? "edited" : "",
    message.status === "failed" ? "Not sent" : "",
  ]
    .filter(Boolean)
    .join(". ");

  const body = (
    <Pressable
      onLongPress={() => onActions(message)}
      delayLongPress={350}
      accessibilityRole="text"
      accessibilityLabel={composedLabel}
      accessibilityHint={
        canReply
          ? "Swipe right to reply. Long press for message actions."
          : "Long press for message actions."
      }
      accessibilityActions={[
        ...(canReply ? [{ name: "activate", label: "Reply" }] : []),
        { name: "actions", label: "Message actions" },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate" && canReply) onReply(message);
        if (event.nativeEvent.actionName === "actions") onActions(message);
      }}
      style={({ pressed }) => [
        styles.row,
        showMeta ? styles.groupStart : null,
        highlighted ? styles.highlighted : null,
        pressed ? { opacity: 0.96 } : null,
      ]}
    >
      <View
        style={[
          styles.plane,
          outgoing ? styles.outgoing : null,
          hidden ? styles.hiddenPlane : null,
        ]}
      >
        {showMeta ? (
          <View style={styles.meta}>
            <AppText
              variant="micro"
              color={outgoing ? colors.ink : colors.moss}
              style={styles.sender}
              numberOfLines={1}
            >
              {outgoing ? "You" : chatTitle}
            </AppText>
            <AppText variant="micro">{formatTime(message.timestamp)}</AppText>
            {message.edited_at ? <AppText variant="micro">· edited</AppText> : null}
            {message.deleted && (message.text || message.media) ? (
              <AppText variant="micro" color={colors.signal}>
                · archived copy
              </AppText>
            ) : null}
            {outgoing ? (
              <View style={styles.delivery}>
                {message.status === "read" ? (
                  <Icon name="checks" size={13} color={colors.ink} />
                ) : message.status === "delivered" ? (
                  <Icon name="checks" size={13} color={colors.moss} />
                ) : message.status === "sent" ? (
                  <Icon name="check" size={13} color={colors.moss} />
                ) : null}
                <AppText
                  variant="micro"
                  color={message.status === "failed" ? colors.danger : colors.moss}
                >
                  {deliveryLabel(message.status)}
                </AppText>
              </View>
            ) : null}
          </View>
        ) : null}

        {message.reply_to ? (
          <View style={styles.replyQuote}>
            <AppText variant="micro" color={colors.ink} style={styles.replyAuthor}>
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
            senderLabel={outgoing ? "You" : chatTitle}
            onViewed={onViewed}
          />
        ) : null}

        {hidden ? (
          <View style={styles.deleted}>
            <AppText variant="body" color={colors.moss}>
              Message deleted
            </AppText>
            <AppText variant="micro">
              {message.deleted_reason === "deleted_for_everyone"
                ? "Deleted for everyone. A copy stays encrypted on your server."
                : "Hidden here. A copy stays encrypted on your server."}
            </AppText>
            <TextButton
              onPress={() => onReveal(message)}
              color={colors.moss}
              accessibilityLabel="Reveal archived copy"
            >
              Reveal archived copy
            </TextButton>
          </View>
        ) : !message.text && !message.media && message.status === "pending" ? (
          <AppText variant="reading" color={colors.moss} style={styles.text}>
            Sending attachment…
          </AppText>
        ) : message.text && !showPoll ? (
          <AppText variant="reading" style={styles.text} selectable>
            {linkify(message.text).map((part, index) =>
              part.type === "link" ? (
                <AppText
                  key={`${part.value}-${index}`}
                  variant="reading"
                  color={colors.signal}
                  style={styles.link}
                  onPress={() => {
                    if (part.href) void Linking.openURL(part.href);
                  }}
                  accessibilityRole="link"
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

        {message.reactions.length > 0 ? (
          <View style={styles.reactions}>
            {groupReactions(message.reactions, userId).map((group) => {
              const interactive = supports(capabilities, "reactions") && Boolean(onToggleReaction);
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
                  <AppText variant="micro" color={colors.ink}>
                    {group.count}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {!supports(capabilities, "reactions") ? (
          <AppText variant="micro" color={colors.moss}>
            Reactions are not available on this server.
          </AppText>
        ) : null}

        {supports(capabilities, "threads") && Boolean(message.thread_id) ? (
          <TextButton
            onPress={() => onOpenThread?.(message)}
            color={colors.moss}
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
          <AppText variant="micro" color={colors.signal}>
            {ephemeralLabel(message)}
          </AppText>
        ) : null}

        {message.status === "failed" ? (
          <View style={styles.failed}>
            <AppText variant="micro" color={colors.danger}>
              Not sent
            </AppText>
            {message.id.startsWith("local:") ? (
              <TextButton onPress={() => onRetry(message)} color={colors.danger}>
                Try again
              </TextButton>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );

  return (
    <Animated.View
      entering={fresh && !reduced ? FadeIn.duration(200) : undefined}
      layout={reduced ? undefined : LinearTransition.duration(160)}
    >
      <Animated.View style={appearStyle}>
        <ReanimatedSwipeable
          ref={swipeRef}
          friction={2}
          leftThreshold={44}
          overshootLeft={false}
          enabled={canReply}
          renderLeftActions={(progress) =>
            canReply ? <ReplyAction progress={progress} /> : null
          }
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
  row: { paddingHorizontal: 16, paddingVertical: 2 },
  groupStart: { marginTop: 10 },
  highlighted: {
    backgroundColor: colors.wash,
    borderLeftWidth: 2,
    borderLeftColor: colors.signal,
  },
  swipeContainer: { backgroundColor: colors.paper },
  swipeAction: {
    width: 76,
    justifyContent: "center",
    alignItems: "center",
    gap: 2,
    paddingLeft: 8,
  },
  plane: {
    paddingVertical: 2,
    gap: 3,
    maxWidth: 640,
  },
  outgoing: {
    backgroundColor: colors.wash,
    borderLeftWidth: 2,
    borderLeftColor: colors.edge,
    paddingLeft: 11,
    paddingRight: 10,
    paddingVertical: 7,
  },
  hiddenPlane: { borderLeftWidth: 2, borderLeftColor: colors.rule, paddingLeft: 11 },
  meta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
    marginBottom: 1,
  },
  sender: { fontFamily: fonts.uiMedium },
  delivery: { flexDirection: "row", alignItems: "center", gap: 3, marginLeft: 2 },
  replyQuote: {
    borderLeftWidth: 2,
    borderLeftColor: colors.rule,
    paddingLeft: 8,
    paddingVertical: 1,
    gap: 1,
    marginBottom: 2,
    maxWidth: 320,
  },
  replyAuthor: { fontFamily: fonts.uiMedium },
  text: { fontSize: 17, lineHeight: 27 },
  link: { textDecorationLine: "underline" },
  deleted: { gap: 4, paddingVertical: 3 },
  reactions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 3 },
  reaction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 2,
  },
  reactionEmoji: { fontSize: 13, lineHeight: 18 },
  reactionMine: { borderColor: colors.edge, backgroundColor: colors.wash },
  threadLink: { minHeight: 34, alignSelf: "flex-start" },
  failed: { flexDirection: "row", alignItems: "center", gap: 8 },
  systemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  systemRule: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.rule },
  systemText: { maxWidth: 260, textAlign: "center" },
});
