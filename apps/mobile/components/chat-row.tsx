import { memo, useCallback } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { ChatRow } from "@/lib/types";
import { sourceLabel } from "@/lib/beta";
import { chatPreview, formatRelativeTime, initials, truncate } from "@/lib/format";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";

interface ChatRowItemProps {
  row: ChatRow;
  onOpen: (id: string) => void;
  onLongPress?: (row: ChatRow) => void;
  accountName?: string | null;
  starred?: boolean;
  pinned?: boolean;
  draft?: string;
  labels?: string[];
}

export const ChatRowItem = memo(function ChatRowItem({
  row,
  onOpen,
  onLongPress,
  accountName,
  starred = false,
  pinned = false,
  draft = "",
  labels = [],
}: ChatRowItemProps) {
  const { chat, last_message } = row;
  const unread = chat.unread_count > 0;
  const snoozed = isSnoozed(chat, Date.now());
  const preview = draft
    ? truncate(`Draft: ${draft}`, 90)
    : truncate(chatPreview(chat.last_message_preview, last_message), 90);
  const time = formatRelativeTime(chat.last_message_at ?? last_message?.timestamp ?? "");
  const source = sourceLabel(chat.source);
  const context = [
    source,
    accountName ?? (chat.account_id ? "Account" : null),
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
    <Pressable
      onPress={open}
      onLongPress={onLongPress ? () => onLongPress(row) : undefined}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={`${chat.title}. ${context}. ${preview}.${time ? ` ${time}.` : ""}${
        unread ? ` ${chat.unread_count} unread.` : ""
      }${starred ? " Starred." : ""}`}
      accessibilityHint={onLongPress ? "Opens this conversation. Long press for actions." : "Opens this conversation"}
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
          {pinned ? <Icon name="pin" size={12} color={colors.moss} /> : null}
          {starred ? <Icon name="star" size={12} color={colors.signal} /> : null}
          {time ? (
            <AppText variant="micro" style={styles.time} numberOfLines={1}>
              {time}
            </AppText>
          ) : null}
        </View>

        <View style={styles.bottom}>
          <View style={styles.previewWrap}>
            <AppText
              variant="meta"
              numberOfLines={1}
              style={[styles.preview, draft ? styles.draft : null]}
            >
              {preview}
            </AppText>
            <View style={styles.badges}>
              <View style={styles.sourceBadge}>
                <AppText variant="micro" color={colors.ink} style={styles.sourceText}>
                  {source}
                </AppText>
              </View>
              {accountName ? (
                <AppText variant="micro" style={styles.badgeText} numberOfLines={1}>
                  {accountName}
                </AppText>
              ) : null}
              {chat.kind === "channel" ? (
                <AppText variant="micro" style={styles.badgeText}>
                  Channel
                </AppText>
              ) : null}
              {chat.archived ? (
                <AppText variant="micro" style={styles.badgeText}>
                  Archived
                </AppText>
              ) : null}
              {chat.muted ? (
                <AppText variant="micro" style={styles.badgeText}>
                  Muted
                </AppText>
              ) : null}
              {snoozed && chat.snoozed_until ? (
                <AppText variant="micro" color={colors.signal} style={styles.badgeText}>
                  Snoozed
                </AppText>
              ) : null}
              {labels.slice(0, 3).map((label) => (
                <AppText
                  key={label}
                  variant="micro"
                  color={colors.signal}
                  style={styles.badgeText}
                >
                  {label}
                </AppText>
              ))}
            </View>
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
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  title: { flex: 1, fontFamily: fonts.ui, fontSize: 15, lineHeight: 20 },
  titleUnread: { fontFamily: fonts.uiSemibold },
  time: { flexShrink: 0 },
  bottom: { flexDirection: "row", alignItems: "center", gap: 10 },
  previewWrap: { flex: 1, minWidth: 0, gap: 2 },
  preview: { fontSize: 13, lineHeight: 18 },
  draft: { color: colors.signal },
  badges: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  sourceBadge: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.rule,
    paddingHorizontal: 4,
    paddingVertical: 0,
  },
  sourceText: { fontSize: 10, lineHeight: 14 },
  badgeText: { fontSize: 10.5, lineHeight: 14 },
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
