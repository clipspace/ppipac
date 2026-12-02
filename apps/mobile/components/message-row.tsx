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
import type { Message } from "@ppipac/contracts";

import { deliveryLabel, formatTime, linkify, messageSnippet } from "@/lib/format";
import { tapLight } from "@/lib/haptics";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { TextButton } from "./ui/button";
import { MediaView } from "./media-view";

interface MessageRowProps {
  message: Message;
  chatTitle: string;
  showMeta: boolean;
  replyMessage: Message | null;
  onReply: (message: Message) => void;
  onActions: (message: Message) => void;
  onRetry: (message: Message) => void;
  onViewed: (message: Message) => void;
  onReveal: (message: Message) => void;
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
  onReply,
  onActions,
  onRetry,
  onViewed,
  onReveal,
}: MessageRowProps) {
  const reduced = useReducedMotion();
  const swipeRef = useRef<SwipeableMethods>(null);
  const outgoing = message.direction === "outgoing";
  const hidden = message.deleted && !message.text && !message.media;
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
    message.text ?? (message.media ? messageSnippet(message) : "Message deleted"),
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
      accessibilityHint="Swipe right to reply. Long press for message actions."
      accessibilityActions={[
        { name: "activate", label: "Reply" },
        { name: "actions", label: "Message actions" },
      ]}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "activate") onReply(message);
        if (event.nativeEvent.actionName === "actions") onActions(message);
      }}
      style={({ pressed }) => [
        styles.row,
        showMeta ? styles.groupStart : null,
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
        ) : message.text ? (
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

        {message.reactions.length > 0 ? (
          <View style={styles.reactions}>
            {Object.entries(
              message.reactions.reduce<Record<string, number>>((groups, reaction) => {
                groups[reaction.emoji] = (groups[reaction.emoji] ?? 0) + 1;
                return groups;
              }, {}),
            ).map(([emoji, count]) => (
              <View key={emoji} style={styles.reaction} accessibilityLabel={`${emoji} ${count}`}>
                <AppText style={styles.reactionEmoji}>{emoji}</AppText>
                <AppText variant="micro" color={colors.ink}>
                  {count}
                </AppText>
              </View>
            ))}
          </View>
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
          renderLeftActions={(progress) => <ReplyAction progress={progress} />}
          onSwipeableWillOpen={() => {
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
