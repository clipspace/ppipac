import { memo, useCallback } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  useAnimatedStyle,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import type { ChatRow } from "@/lib/types";
import { sourceHasProfilePhotos } from "@/lib/avatars";
import {
  EMPTY_CONTACT_DIRECTORY,
  resolveChatTitle,
  type ContactDirectory,
} from "@/lib/contact-names";
import { cachedDeviceContacts } from "@/lib/device-contacts";
import { sourceBrandName, sourceMonogram } from "@/lib/source-brand";
import { previewSemantics } from "@/lib/chat-preview";
import { chatPreview, formatRelativeTime, truncate } from "@/lib/format";
import { senderLabel, UNKNOWN_MEMBER } from "@/lib/sender-label";
import { formatDueTime, isSnoozed } from "@/lib/scheduling";
import { effectiveNotificationLevel } from "@/lib/notification-level";
import { useI18n } from "@/lib/i18n";
import { appearanceMode, chromeTokens, colors, fonts, radius, scheme, variant } from "@/lib/theme";
import { modeChromeOverrides, rowFrame, showsSourceBadge, tickInk, WHATSAPP_GREEN } from "@/lib/variant-style";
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
  /** Merged API contact lookup for saved names/titles and sender labels. */
  contactDirectory?: ContactDirectory;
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
  contactDirectory = EMPTY_CONTACT_DIRECTORY,
  showSource = false,
  entrance,
  entranceIndex = 0,
}: ChatRowItemProps) {
  const { t } = useI18n();
  const { chat, last_message } = row;
  // The phone's address book is the freshest name for an SMS number; API
  // contacts beat push names/placeholders for every other source.
  const title =
    resolveChatTitle(chat, contactDirectory, cachedDeviceContacts()) ??
    t("chat.conversationFallback");
  const level = effectiveNotificationLevel(chat);
  const muted = level === "none";
  const mentionsOnly = level === "mentions";
  // A muted chat reveals nothing missed: no unread styling, badge, dot, count
  // or preview text. Its row reads as a quiet "Muted". Mentions-only chats
  // keep unread/previews and show an honest "Mentions" chip.
  const unread = !muted && chat.unread_count > 0;
  const whatsapp = appearanceMode.id === "whatsapp";
  const unreadPlacement = variant["row.unreadPlacement"];
  const dotUnderTime = unread && unreadPlacement === "under-time";
  const unreadDot = unread && !dotUnderTime;
  const entranceEnabled = Boolean(entrance) && variant["row.entrance"];
  const entranceStyle = useAnimatedStyle(() => {
    if (!entrance || !entranceEnabled) return {};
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
  // In a group the preview names the last writer — but never the group itself.
  // A row the bridge could not attribute has no name to show, so the prefix is
  // dropped instead of repeating the title or saying "Unknown member".
  const lastSender =
    !muted && chat.kind === "group" && last_message?.direction === "incoming"
      ? senderLabel(last_message, {
          chatTitle: title,
          direct: false,
          names: contactDirectory.names,
          phones: contactDirectory.phones,
        })
      : "";
  const senderPrefix =
    variant["row.senderPrefix"] && lastSender !== "" && lastSender !== UNKNOWN_MEMBER
      ? `${lastSender}: `
      : "";
  // WhatsApp prefixes your own last message too, so the row reads tick,
  // "You:", glyph, text. The sender prefix only exists on incoming groups.
  const youPrefix =
    !muted && whatsapp && last_message?.direction === "outgoing"
      ? t("chat.youPrefix")
      : "";
  // A draft is the row's subject; a sender prefix would read "You: Draft:".
  const textPrefix = draft ? "" : youPrefix || senderPrefix;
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
  /** WhatsApp's read receipt is blue; every other mode keeps its accent. */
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
          {showsSourceBadge(appearanceMode.id, chat.source, showSource) ? (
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
                  <Path d={WHATSAPP_GLYPH} fill="#FFFFFF" />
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
              variant="body"
              numberOfLines={1}
              style={[styles.title, unread ? styles.titleUnread : null]}
            >
              {title}
            </AppText>
            {pinned ? <Icon name="pin" size={12} color={colors.muted} /> : null}
            {mentionsOnly ? (
              <View style={styles.mentionsChip}>
                <AppText variant="micro" style={styles.mentionsChipText}>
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
                    variant="micro"
                    numberOfLines={1}
                    style={[
                      styles.time,
                      unread && variant["row.unreadTime"]
                        ? styles.timeUnread
                        : null,
                    ]}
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
            {/* WhatsApp order: tick, prefix, glyph, text. Other modes keep
                their glyph-then-tick order. */}
            {whatsapp && semantics.receipt ? (
              <Icon
                name={semantics.receipt === "sent" ? "check" : "checks"}
                size={12}
                color={receiptInk}
              />
            ) : null}
            {textPrefix ? (
              <AppText
                variant="meta"
                numberOfLines={1}
                style={[
                  styles.previewPrefix,
                  youPrefix ? null : styles.previewSender,
                ]}
              >
                {textPrefix}
              </AppText>
            ) : null}
            {!whatsapp && semantics.glyph ? (
              <Icon name={semantics.glyph} size={12} color={colors.muted} />
            ) : null}
            {!whatsapp && semantics.receipt ? (
              <Icon
                name={semantics.receipt === "sent" ? "check" : "checks"}
                size={12}
                color={receiptInk}
              />
            ) : null}
            {whatsapp && semantics.glyph ? (
              <Icon name={semantics.glyph} size={12} color={colors.muted} />
            ) : null}
            <AppText
              variant="meta"
              numberOfLines={1}
              style={[styles.preview, draft ? styles.draft : null]}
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
/** Mode chrome on top of the measured tokens; empty for every other mode. */
const chrome = modeChromeOverrides(appearanceMode.id, scheme);
const badgeColor = chrome.unreadBadge ?? chromeTokens.unreadBadge;

const styles = StyleSheet.create({
  rowWrap: { alignSelf: "stretch" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: frame.inset,
    paddingVertical: frame.paddingVertical,
    minHeight: frame.minHeight,
    backgroundColor: chromeTokens.listColor,
  },
  pressed: { backgroundColor: chromeTokens.listPressed },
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
    borderRadius: 6,
    borderWidth: 2,
    borderColor: chromeTokens.listColor,
    backgroundColor: colors.raised,
    alignItems: "center",
    justifyContent: "center",
  },
  /** WhatsApp keeps its brand mark on a green circle, by owner request. */
  sourceTagWhatsapp: {
    minWidth: 18,
    paddingHorizontal: 0,
    borderRadius: radius.pill,
    backgroundColor: WHATSAPP_GREEN,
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
  topTrailing: { alignItems: "flex-end", flexShrink: 0, zIndex: 2 },
  title: {
    flex: 1,
    fontFamily: fonts.ui,
    fontSize: frame.nameSize,
    lineHeight: frame.nameLineHeight,
    color: colors.text,
  },
  titleUnread: { fontFamily: fonts.uiSemibold },
  time: {
    flexShrink: 0,
    marginLeft: 2,
    fontSize: frame.timeSize,
    lineHeight: frame.timeLineHeight,
  },
  /** WhatsApp paints the time with the brand green while the row is unread. */
  timeUnread: { color: badgeColor },
  bottom: { flexDirection: "row", alignItems: "center", gap: 6 },
  /** Room for the under-time dot overhanging from the row above. */
  bottomUnderTime: { paddingRight: dotSize + 12 },
  preview: {
    flex: 1,
    minWidth: 0,
    fontSize: frame.previewSize,
    lineHeight: frame.previewLineHeight,
    color: colors.muted,
  },
  /** "You: " / "Sender: " before the snippet; the text keeps the remaining width. */
  previewPrefix: {
    flexShrink: 1,
    fontSize: frame.previewSize,
    lineHeight: frame.previewLineHeight,
    color: colors.muted,
  },
  /** WhatsApp bolds the group sender, not "You:". */
  previewSender: { fontFamily: fonts.uiSemibold },
  draft: { color: colors.accent },
  label: { flexShrink: 0, fontSize: 10.5, lineHeight: 14 },
  mentionsChip: {
    flexShrink: 0,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.raised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  mentionsChipText: { fontSize: 10, lineHeight: 13, color: colors.muted },
  unreadDot: { backgroundColor: badgeColor, flexShrink: 0 },
  unreadUnderTime: { position: "absolute", right: 0 },
});
