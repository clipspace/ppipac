import { memo, useCallback } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import type { ChatRow } from "@/lib/types";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { displayChatTitle } from "@/lib/sms-display";
import { sourceBrandName, sourceMonogram } from "@/lib/source-brand";
import { previewSemantics } from "@/lib/chat-preview";
import { chatPreview, formatRelativeTime, truncate } from "@/lib/format";
import { senderLabel, UNKNOWN_MEMBER } from "@/lib/sender-label";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";
import { effectiveNotificationLevel } from "@/lib/notification-level";
import { useI18n } from "@/lib/i18n";
import { m3Media, m3Colors, withAlpha, createStyles, useThemeVersion, chromeTokens, colors, fonts, radius, variant } from "@/lib/theme";
import { rowFrame, tickInk } from "@/lib/bubble-style";
import { AppText } from "./ui/app-text";
import { BrandMark } from "./brand-icons";
import { ChatAvatar } from "./chat-avatar";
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

/** The WhatsApp mark reads better than a "WA" monogram at badge size. */
const WHATSAPP_GLYPH =
  "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z";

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
  useThemeVersion();
  const { t } = useI18n();
  const { chat, last_message } = row;
  const level = effectiveNotificationLevel(chat);
  const muted = level === "none";
  const mentionsOnly = level === "mentions";
  // A muted chat reveals nothing missed: no unread styling, badge, dot, count
  // or preview text. Its row reads as a quiet "Muted". Mentions-only chats
  // keep unread/previews and show an honest "Mentions" chip.
  const unread = !muted && chat.unread_count > 0;
  const unreadPlacement = variant["row.unreadPlacement"];
  const dotUnderTime = unread && unreadPlacement === "under-time";
  const unreadDot = unread && !dotUnderTime;
  const entranceEnabled = Boolean(entrance) && variant["row.entrance"];
  const entranceStyle = useAnimatedStyle(() => {
    if (!entrance || !entranceEnabled) return {};
    // Eight rows is roughly one phone screen; beyond that the stagger would
    // only make the bottom of the list arrive late.
    const stagger = Math.min(entranceIndex, 8) * 0.025;
    const progress = Math.max(
      0,
      Math.min(1, (entrance.value - stagger) / (1 - stagger)),
    );
    return {
      opacity: progress,
      transform: [{ translateY: (1 - progress) * 8 }],
    };
  });
  const snoozed = isSnoozed(chat, Date.now());
  // In a group the preview names the last writer — but never the group itself.
  // A row the bridge could not attribute has no name to show, so the prefix is
  // dropped instead of repeating the title or saying "Unknown member".
  const lastSender =
    !muted && chat.kind === "group" && last_message?.direction === "incoming"
      ? senderLabel(last_message, { chatTitle: chat.title, direct: false })
      : "";
  const senderPrefix =
    variant["row.senderPrefix"] && lastSender !== "" && lastSender !== UNKNOWN_MEMBER
      ? `${lastSender}: `
      : "";
  // A draft is the row's subject; a sender prefix would read "You: Draft:".
  const textPrefix = draft ? "" : senderPrefix;
  const previewBody = draft
    ? truncate(t("chat.draftPrefix", { draft }), 90)
    : muted
      ? t("chat.muted")
      : truncate(chatPreview(chat.last_message_preview, last_message), 90);
  const preview = `${textPrefix}${previewBody}`;
  const time = formatRelativeTime(chat.last_message_at ?? last_message?.timestamp ?? "");
  const semantics =
    draft || muted
      ? { glyph: null, receipt: null }
      : previewSemantics(last_message);
  const receiptInk =
    semantics.receipt === "read" ? tickInk(variant, colors.accent) : colors.muted;
  const context = [
    accountName ?? null,
    chat.kind === "channel" ? t("chat.channel") : null,
    chat.archived ? t("chat.archived") : null,
    muted ? t("chat.muted") : mentionsOnly ? t("chat.mentions") : null,
    snoozed && chat.snoozed_until
      ? t("chat.snoozedUntil", { time: formatDueTime(chat.snoozed_until) })
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // The phone's address book is the freshest name for an SMS number; every
  // other source keeps the server title exactly as delivered.
  const title = displayChatTitle(chat, cachedDeviceContacts()) ?? chat.title;

  const open = useCallback(() => onOpen(chat.id), [chat.id, onOpen]);

  return (
    <Animated.View style={entranceStyle}>
      <PressableScale
        onPress={open}
        onLongPress={onLongPress ? () => onLongPress(row) : undefined}
        delayLongPress={350}
        accessibilityRole="button"
        accessibilityLabel={
          muted
            ? `${title}.${context ? ` ${context}.` : ""}${
                draft ? ` ${preview}.` : ""
              }${time ? ` ${time}.` : ""}${starred ? t("chat.starredSuffix") : ""}`
            : `${title}.${context ? ` ${context}.` : ""} ${preview}.${time ? ` ${time}.` : ""}${
                unread ? t("chat.unreadSuffix") : ""
              }${starred ? t("chat.starredSuffix") : ""}`
        }
        accessibilityHint={
          onLongPress
            ? t("chat.a11yOpensConversationLongPress")
            : t("chat.a11yOpensConversation")
        }
        containerStyle={styles.rowWrap}
        style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
      >
        {/* Not `accessibilityElementsHidden`: the photo is its own button now. */}
        <View style={styles.avatarWrap}>
          <ChatAvatar
            chatId={chat.id}
            title={title}
            size={frame.avatar}
            enabled={sourceHasProfilePhotos(chat.source)}
            enlarge
          />
          {showSource ? (
            <View
              // The badge sits on the photo; without this it would swallow the
              // tap instead of opening the photo.
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[
                styles.sourceTag,
                chat.source === "whatsapp" ? styles.sourceTagWhatsapp : null,
              ]}
            >
              {chat.source === "whatsapp" ? (
                <Svg width={12} height={12} viewBox="0 0 24 24">
                  <Path d={WHATSAPP_GLYPH} fill={m3Media.ink} />
                </Svg>
              ) : sourceBrandName(chat.source) ? (
                <BrandMark name={sourceBrandName(chat.source)!} size={12} />
              ) : (
                <AppText style={styles.sourceTagText}>
                  {sourceMonogram(chat.source)}
                </AppText>
              )}
            </View>
          ) : null}
        </View>

        <View style={styles.body}>
          <View style={styles.top}>
            <AppText
              variant="titleMedium"
              color={colors.onSurface}
              numberOfLines={1}
              style={[styles.title, unread ? styles.titleUnread : null]}
            >
              {title}
            </AppText>
            {pinned ? <Icon name="pin" size={12} color={colors.muted} /> : null}
            {mentionsOnly ? (
              <View style={styles.mentionsChip}>
                <AppText variant="labelSmall" color={colors.onSurfaceVariant}>
                  {t("chat.mentions")}
                </AppText>
              </View>
            ) : null}
            {snoozed ? <Icon name="clock" size={12} color={colors.accent} /> : null}
            {starred ? <Icon name="star" size={12} color={colors.accent} /> : null}
            {time || dotUnderTime ? (
              <View style={styles.topTrailing}>
                {time ? (
                  <AppText
                    variant="labelSmall"
                    color={colors.onSurfaceVariant}
                    numberOfLines={1}
                    style={styles.time}
                  >
                    {time}
                  </AppText>
                ) : null}
                {dotUnderTime ? (
                  <View
                    style={[
                      styles.unreadDot,
                      styles.unreadUnderTime,
                      {
                        top:
                          (time ? frame.timeLineHeight : frame.nameLineHeight) +
                          2,
                        width: dotSize,
                        height: dotSize,
                        borderRadius: dotSize / 2,
                      },
                    ]}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                ) : null}
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.bottom,
              dotUnderTime ? styles.bottomUnderTime : null,
            ]}
          >
            {textPrefix ? (
              <AppText
                variant="bodyMedium"
                color={colors.onSurfaceVariant}
                numberOfLines={1}
                style={[styles.previewPrefix, styles.previewSender]}
              >
                {textPrefix}
              </AppText>
            ) : null}
            {semantics.glyph ? (
              <Icon name={semantics.glyph} size={12} color={colors.muted} />
            ) : null}
            {semantics.receipt ? (
              <Icon
                name={semantics.receipt === "sent" ? "check" : "checks"}
                size={12}
                color={receiptInk}
              />
            ) : null}
            <AppText
              variant="bodyMedium"
              color={draft ? colors.onSurface : colors.onSurfaceVariant}
              numberOfLines={1}
              style={styles.preview}
            >
              {previewBody}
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
            {unreadDot ? (
              <View
                style={[
                  styles.unreadDot,
                  {
                    width: dotSize,
                    height: dotSize,
                    borderRadius: dotSize / 2,
                  },
                ]}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
            ) : null}
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
});

const frame = rowFrame(variant);
/** Unread marker size: a clear dot that never grows into a badge. */
const dotSize = Math.min(frame.badge, 10);

const styles = createStyles(() => ({
  rowWrap: { alignSelf: "stretch" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingHorizontal: 16,
    paddingVertical: 12,
    minHeight: 72,
    backgroundColor: colors.surface,
  },
  pressed: { backgroundColor: colors.surfaceContainerHigh },
  avatarWrap: {
    width: frame.avatar,
    height: frame.avatar,
  },
  sourceTag: {
    position: "absolute",
    right: -2,
    bottom: -2,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 3,
    borderRadius: radius.small,
    borderWidth: 2,
    borderColor: chromeTokens.listColor,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
  },
  sourceTagWhatsapp: {
    minWidth: 18,
    paddingHorizontal: 0,
    borderRadius: radius.pill,
    backgroundColor: colors.primary,
  },
  sourceTagText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 9,
    lineHeight: 11,
    letterSpacing: 0.2,
    color: colors.text,
  },
  body: { flex: 1, gap: 2, minWidth: 0 },
  top: { flexDirection: "row", alignItems: "center", gap: 6 },
  topTrailing: { alignItems: "center", flexShrink: 0, zIndex: 2 },
  title: {
    flex: 1,
  },
  titleUnread: { fontWeight: "500" },
  time: {
    flexShrink: 0,
    marginLeft: 2,
  },
  timeUnread: { color: colors.primary },
  bottom: { flexDirection: "row", alignItems: "center", gap: 6 },
  /** Room for the under-time dot overhanging from the row above. */
  bottomUnderTime: { paddingRight: dotSize + 12 },
  preview: {
    flex: 1,
    minWidth: 0,
  },
  /** "You: " / "Sender: " before the snippet; the text keeps the remaining width. */
  previewPrefix: {
    flexShrink: 1,
  },
  /** WhatsApp bolds the group sender, not "You:". */
  previewSender: { fontFamily: fonts.uiSemibold },
  label: { flexShrink: 0 },
  mentionsChip: {
    flexShrink: 0,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.small,
    backgroundColor: colors.surfaceContainerHigh,
    borderWidth: 1,
    borderColor: colors.outlineVariant,
  },
  unreadDot: { backgroundColor: colors.primary, flexShrink: 0 },
  unreadUnderTime: { position: "absolute", right: 0 },
}));
