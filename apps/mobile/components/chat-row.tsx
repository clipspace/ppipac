import { memo, useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { ChatRow } from "@/lib/types";
import { chatPreview, formatRelativeTime, initials, truncate } from "@/lib/format";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";

interface ChatRowItemProps {
  row: ChatRow;
  onOpen: (id: string) => void;
}

export const ChatRowItem = memo(function ChatRowItem({ row, onOpen }: ChatRowItemProps) {
  const { chat, last_message } = row;
  const unread = chat.unread_count > 0;
  const preview = truncate(chatPreview(chat.last_message_preview, last_message), 90);
  const time = formatRelativeTime(chat.last_message_at ?? last_message?.timestamp ?? "");
  const source = chat.source === "whatsapp" ? "WhatsApp" : "Local";

  const open = useCallback(() => onOpen(chat.id), [chat.id, onOpen]);

  return (
    <Pressable
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={`${chat.title}. ${source}. ${preview}.${time ? ` ${time}.` : ""}${
        unread ? ` ${chat.unread_count} unread.` : ""
      }`}
      accessibilityHint="Opens this conversation"
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <View style={styles.avatar} accessibilityElementsHidden importantForAccessibility="no">
        <AppText style={styles.initials}>{initials(chat.title)}</AppText>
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
          {time ? (
            <AppText variant="micro" style={styles.time} numberOfLines={1}>
              {time}
            </AppText>
          ) : null}
        </View>

        <View style={styles.bottom}>
          <View style={styles.previewWrap}>
            <AppText variant="meta" numberOfLines={1} style={styles.preview}>
              {preview}
            </AppText>
            <AppText variant="micro" style={styles.source} numberOfLines={1}>
              {source}
              {chat.muted ? " · Muted" : ""}
            </AppText>
          </View>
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
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
    paddingHorizontal: 20,
    paddingVertical: 13,
    minHeight: 76,
    backgroundColor: colors.paperSunk,
  },
  pressed: { backgroundColor: colors.wash },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    borderColor: colors.rule,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.paper,
  },
  initials: {
    fontFamily: fonts.uiMedium,
    fontSize: 13,
    lineHeight: 16,
    color: colors.moss,
  },
  body: { flex: 1, gap: 3, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  title: { flex: 1, fontFamily: fonts.ui, fontSize: 15, lineHeight: 20 },
  titleUnread: { fontFamily: fonts.uiSemibold },
  time: { flexShrink: 0 },
  bottom: { flexDirection: "row", alignItems: "center", gap: 10 },
  previewWrap: { flex: 1, minWidth: 0, gap: 1 },
  preview: { fontSize: 13, lineHeight: 18 },
  source: { fontSize: 10.5, lineHeight: 14 },
  unread: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    backgroundColor: colors.signal,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 2,
  },
  unreadText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 11,
    lineHeight: 14,
    color: colors.paper,
  },
});
