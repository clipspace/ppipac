import { useRef } from "react";
import { StyleSheet, Text, View } from "react-native";

import { useI18n } from "@/lib/i18n";
import { reactionEmojiKey } from "@/lib/reaction-emoji";
import { reactionPeople } from "@/lib/reaction-people";
import { colors } from "@/lib/theme";
import type { BetaMessage } from "@/lib/types";
import { AppText } from "./ui/app-text";
import { IconButton } from "./ui/button";
import { SenderAvatar } from "./chat-avatar";
import { Rule } from "./ui/rule";
import { Sheet } from "./ui/sheet";

/**
 * Who reacted with which emoji: one section per emoji chip with its people
 * (avatar, resolved name; the signed-in account reads "You"). Opened by
 * long-pressing a reaction chip and shaped like SeenBySheet.
 */
export function ReactionsSheet({
  message,
  initialEmojiKey,
  onClose,
  userId,
  names,
  phones,
}: {
  message: BetaMessage | null;
  /** Long-pressed chip's emoji key; highlighted when present. */
  initialEmojiKey?: string | null;
  onClose: () => void;
  /** Local user id; their reaction is labelled "You" and listed first. */
  userId?: string | null;
  /** Participant/contact lookup for reactors without a server name. */
  names?: ReadonlyMap<string, string>;
  phones?: ReadonlyMap<string, string>;
}) {
  const { t } = useI18n();
  // The Sheet animates out after `message` is cleared, so the last list stays
  // on screen for that frame instead of flashing an empty sheet.
  const last = useRef<{
    message: BetaMessage;
    emojiKey: string | null;
  } | null>(null);
  if (message) {
    last.current = { message, emojiKey: initialEmojiKey ?? null };
  }
  const active = message ?? last.current?.message ?? null;
  const activeKey =
    message !== null
      ? (initialEmojiKey ?? null)
      : (last.current?.emojiKey ?? null);
  if (!active) return null;

  const groups = reactionPeople(active.reactions, {
    userId,
    names,
    phones,
    youLabel: t("chat.you"),
  });
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const highlightedKey =
    activeKey !== null && activeKey !== ""
      ? reactionEmojiKey(activeKey)
      : null;
  return (
    <Sheet visible={message !== null} onClose={onClose} maxHeightRatio={0.72}>
      <View style={styles.topBar}>
        <View style={styles.titleBlock}>
          <AppText variant="title">{t("reaction.sheetTitle")}</AppText>
          <AppText variant="micro" color={colors.mutedStrong}>
            {total === 1
              ? t("seen.countOne")
              : t("seen.countOther", { count: total })}
          </AppText>
        </View>
        <IconButton
          icon="close"
          label={t("common.close")}
          color={colors.mutedStrong}
          onPress={onClose}
        />
      </View>
      {groups.length === 0 ? (
        <AppText variant="body" color={colors.mutedStrong} style={styles.empty}>
          {t("reaction.sheetEmpty")}
        </AppText>
      ) : null}
      {groups.map((group) => (
        <View key={group.key} style={styles.group}>
          <View
            style={[
              styles.groupHeader,
              group.key === highlightedKey ? styles.groupHeaderSelected : null,
            ]}
            accessibilityRole="header"
            accessibilityLabel={t("message.reactionLabel", {
              emoji: group.emoji,
              count: group.count,
            })}
          >
            <Text allowFontScaling={false} style={styles.groupEmoji}>
              {group.emoji}
            </Text>
            <AppText variant="micro" color={colors.mutedStrong}>
              {group.count}
            </AppText>
          </View>
          {group.reactors.map((reactor) => (
            <View key={reactor.id}>
              <View style={styles.row}>
                <SenderAvatar
                  chatId={active.chat_id}
                  senderId={reactor.id}
                  title={reactor.label}
                  size={38}
                  enlarge={false}
                />
                <View style={styles.body}>
                  <AppText variant="body" numberOfLines={1}>
                    {reactor.label}
                  </AppText>
                </View>
              </View>
              <Rule />
            </View>
          ))}
        </View>
      ))}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  group: {
    gap: 16,
  },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 10,
  },
  groupHeaderSelected: {
    backgroundColor: colors.highlight,
  },
  groupEmoji: {
    fontSize: 21,
    lineHeight: 30,
    includeFontPadding: false,
    textAlignVertical: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  empty: {
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
});
