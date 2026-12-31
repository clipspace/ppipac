import { memo } from "react";
import { StyleSheet, View } from "react-native";

import type { ChatSource } from "@/lib/types";
import type { TypingPerson } from "@/lib/typing-label";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { senderColor } from "@/lib/sender-color";
import { bubbleTokens, fonts, scheme, variant } from "@/lib/theme";
import { bubbleFrame } from "@/lib/variant-style";
import { SenderAvatar } from "./chat-avatar";
import { AppText } from "./ui/app-text";
import { TypingDots } from "./typing-dots";

/** The active mode's bubble box, resolved once for the style table below. */
const frame = bubbleFrame(bubbleTokens, variant);

export interface TypingIndicatorProps {
  chatId: string;
  /** Active typers in typing-start order (oldest first). */
  users: readonly TypingPerson[];
  /** Localized accessibility/visible group label. */
  label: string;
  /** 1:1 chats show only the compact dots bubble. */
  direct: boolean;
  source: ChatSource;
  /** Display name for the group avatar initials fallback. */
  avatarTitle: string;
}

/**
 * WhatsApp-style typing bubble pinned to the visual bottom of the message list
 * (FlashList's header in this inverted list), directly above the composer.
 *
 * Only the three dots animate (on the UI thread via `TypingDots`), so the
 * conversation rows never re-render per frame. 1:1 chats draw only the compact
 * incoming bubble; group chats add the sender avatar and a named label such as
 * "Anna and Ben are typing…". Reduced motion is handled inside `TypingDots`.
 */
export const TypingIndicator = memo(function TypingIndicator({
  chatId,
  users,
  label,
  direct,
  source,
  avatarTitle,
}: TypingIndicatorProps) {
  const first = users[0];
  const firstId = first?.id ?? "";
  const nameInk = senderColor(
    direct ? "" : firstId,
    scheme,
    bubbleTokens.senderNameColor,
  );

  const bubble = (
    <View style={styles.bubble}>
      <TypingDots label={label} color={bubbleTokens.incomingMeta} />
    </View>
  );

  if (direct) {
    return <View style={styles.row}>{bubble}</View>;
  }

  return (
    <View style={styles.row}>
      <View style={styles.groupLine}>
        <View
          style={styles.avatarGutter}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <SenderAvatar
            chatId={chatId}
            senderId={firstId}
            title={avatarTitle}
            size={28}
            enabled={sourceHasProfilePhotos(source)}
            enlarge={false}
          />
        </View>
        <View style={styles.column}>
          <AppText
            variant="micro"
            color={nameInk}
            numberOfLines={1}
            style={styles.label}
            accessible={false}
            accessibilityElementsHidden
            importantForAccessibility="no"
          >
            {label}
          </AppText>
          {bubble}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  row: {
    alignSelf: "stretch",
    alignItems: "flex-start",
    paddingHorizontal: 12,
    paddingVertical: 2,
    marginTop: 2,
  },
  groupLine: {
    flexDirection: "row",
    alignItems: "flex-start",
    maxWidth: "92%",
  },
  avatarGutter: {
    width: 28,
    marginEnd: 8,
    marginTop: 1,
  },
  column: {
    flexShrink: 1,
    alignItems: "flex-start",
  },
  label: {
    fontFamily: fonts.uiSemibold,
    marginStart: frame.paddingHorizontal,
    marginBottom: 2,
  },
  bubble: {
    alignSelf: "flex-start",
    minWidth: 56,
    minHeight: 36,
    paddingHorizontal: frame.paddingHorizontal,
    paddingVertical: frame.paddingTop,
    borderRadius: frame.borderRadius,
    backgroundColor: bubbleTokens.incomingColor,
    alignItems: "center",
    justifyContent: "center",
  },
});
