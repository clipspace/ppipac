import { memo, useCallback } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";

import type { ChatRow, ChatSource } from "@/lib/types";
import { chatPreview, formatRelativeTime, initials, truncate } from "@/lib/format";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";
import { PressableScale } from "./ui/pressable-scale";

interface ChatRowItemProps {
  row: ChatRow;
  onOpen: (id: string) => void;
  onLongPress?: (row: ChatRow) => void;
  accountName?: string | null;
  starred?: boolean;
  pinned?: boolean;
  draft?: string;
  labels?: string[];
  /** Show the network's corner tag; off when the inbox is filtered to one. */
  showSource?: boolean;
  /**
   * First-load entrance driver from the inbox screen. Rows read the same shared
   * value, so a row mounted later (after a scroll or a filter change) sees 1
   * and stays still instead of replaying the animation.
   */
  entrance?: SharedValue<number>;
  entranceIndex?: number;
}

/** Two letters stand in for a network logo without shipping brand assets. */
const SOURCE_TAG: Record<ChatSource, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  local: "PP",
};

export const ChatRowItem = memo(function ChatRowItem({
  row,
  onOpen,
  onLongPress,
  accountName,
  starred = false,
  pinned = false,
  draft = "",
  labels = [],
  showSource = false,
  entrance,
  entranceIndex = 0,
}: ChatRowItemProps) {
  const { chat, last_message } = row;
  const unread = chat.unread_count > 0;
  const entranceStyle = useAnimatedStyle(() => {
    if (!entrance) return {};
    // Eight rows is roughly one phone screen; beyond that the stagger would
    // only make the bottom of the list arrive late.
    const stagger = Math.min(entranceIndex, 8) * 0.055;
    const progress = Math.max(
      0,
      Math.min(1, (entrance.value - stagger) / (1 - stagger)),
    );
    return {
      opacity: progress,
      transform: [{ translateY: (1 - progress) * 10 }],
    };
  });
  const snoozed = isSnoozed(chat, Date.now());
  const preview = draft
    ? truncate(`Draft: ${draft}`, 90)
    : truncate(chatPreview(chat.last_message_preview, last_message), 90);
  const time = formatRelativeTime(chat.last_message_at ?? last_message?.timestamp ?? "");
  const context = [
    accountName ?? null,
    chat.kind === "channel" ? "Channel" : null,
    chat.archived ? "Archived" : null,
    chat.muted ? "Muted" : null,
    snoozed && chat.snoozed_until
      ? `Snoozed until ${formatDueTime(chat.snoozed_until)}`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  const open = useCallback(() => onOpen(chat.id), [chat.id, onOpen]);

  return (
    <Animated.View style={entranceStyle}>
      <PressableScale
        onPress={open}
        onLongPress={onLongPress ? () => onLongPress(row) : undefined}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={`${chat.title}.${context ? ` ${context}.` : ""} ${preview}.${time ? ` ${time}.` : ""}${
          unread ? ` ${chat.unread_count} unread.` : ""
        }${starred ? " Starred." : ""}`}
        accessibilityHint={onLongPress ? "Opens this conversation. Long press for actions." : "Opens this conversation"}
        containerStyle={styles.rowWrap}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      >
        <View style={styles.avatarWrap} accessibilityElementsHidden importantForAccessibility="no">
          <View style={styles.avatar}>
            <AppText style={styles.initials}>{initials(chat.title)}</AppText>
          </View>
          {showSource ? (
            <View style={styles.sourceTag}>
              <AppText style={styles.sourceTagText}>{SOURCE_TAG[chat.source]}</AppText>
            </View>
          ) : null}
        </View>

        <View style={styles.body}>
          <View style={styles.top}>
            <AppText
              variant="body"
              numberOfLines={1}
              style={[styles.title, unread ? styles.titleUnread : null]}
            >
              {chat.title}
            </AppText>
            {pinned ? <Icon name="pin" size={12} color={colors.muted} /> : null}
            {snoozed ? <Icon name="clock" size={12} color={colors.accent} /> : null}
            {starred ? <Icon name="star" size={12} color={colors.accent} /> : null}
            {time ? (
              <AppText variant="micro" style={styles.time} numberOfLines={1}>
                {time}
              </AppText>
            ) : null}
          </View>

          <View style={styles.bottom}>
            <AppText
              variant="meta"
              numberOfLines={1}
              style={[styles.preview, draft ? styles.draft : null]}
            >
              {preview}
            </AppText>
            {labels.slice(0, 2).map((label) => (
              <AppText
                key={label}
                variant="micro"
                color={colors.accent}
                numberOfLines={1}
                style={styles.label}
              >
                {label}
              </AppText>
            ))}
            {unread ? (
              <View
                style={styles.unread}
                accessibilityElementsHidden
                importantForAccessibility="no"
              >
                <AppText style={styles.unreadText}>
                  {chat.unread_count > 99 ? "99+" : chat.unread_count}
                </AppText>
              </View>
            ) : null}
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  rowWrap: { alignSelf: "stretch" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 11,
    minHeight: 68,
    backgroundColor: colors.ground,
  },
  pressed: { backgroundColor: colors.raised },
  avatarWrap: {
    width: 44,
    height: 44,
  },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.raised,
  },
  initials: {
    fontFamily: fonts.uiMedium,
    fontSize: 14,
    lineHeight: 18,
    color: colors.mutedStrong,
  },
  sourceTag: {
    position: "absolute",
    right: -2,
    bottom: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 3,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.ground,
    backgroundColor: colors.edge,
    alignItems: "center",
    justifyContent: "center",
  },
  sourceTagText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.2,
    color: colors.text,
  },
  body: { flex: 1, gap: 4, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "center", gap: 5 },
  title: { flex: 1, fontFamily: fonts.ui, fontSize: 16, lineHeight: 21, color: colors.text },
  titleUnread: { fontFamily: fonts.uiSemibold },
  time: { flexShrink: 0, marginLeft: 2 },
  bottom: { flexDirection: "row", alignItems: "center", gap: 8 },
  preview: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    lineHeight: 18,
    color: colors.muted,
  },
  draft: { color: colors.accent },
  label: { flexShrink: 0, fontSize: 10.5, lineHeight: 14 },
  unread: {
    minWidth: 21,
    height: 21,
    paddingHorizontal: 6,
    backgroundColor: colors.accent,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 11,
  },
  unreadText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 11,
    lineHeight: 15,
    color: colors.accentInk,
  },
});
