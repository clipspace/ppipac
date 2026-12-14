//Co-created by ai DeepSeek V4.1 Flash 1017
/**
 * One appearance mode, previewed as a miniature of the real inbox and chat.
 *
 * Honest by construction: `lib/appearance-preview.ts` maps every colour to the
 * place the app really reads it, so a mode that only differs in paint renders
 * as a mode that only differs in paint. There is no fake tail, no fake unread
 * badge shape and no second bubble shape — the miniature would need a `Variant`
 * layer to show those, and it does not pretend to have one.
 *
 * Static by design: no animation, no images, no new dependency. The type sizes
 * are a fixed preview scale (appearance tokens carry no type scale and no mode
 * changes font family); every colour, radius and weight comes from the tokens.
 */

import { Pressable, StyleSheet, View } from "react-native";

import type { AppearancePreviewTokens } from "@/lib/appearance-preview";
import { colors, fonts } from "@/lib/theme";
import { AppText } from "./ui/app-text";
import { Icon } from "./ui/icons";

/** The miniature: one inbox row, two bubbles, a composer strip. */
export function AppearancePreview({
  tokens,
}: {
  tokens: AppearancePreviewTokens;
}) {
  return (
    <View
      style={[styles.wall, { backgroundColor: tokens.wallColor }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[styles.row, { backgroundColor: tokens.rowColor }]}>
        <View style={[styles.avatar, { backgroundColor: tokens.avatarColor }]} />
        <View style={styles.rowBody}>
          <View style={styles.rowTop}>
            <AppText
              numberOfLines={1}
              style={[styles.rowTitle, { color: tokens.rowTitle }]}
            >
              Nina
            </AppText>
            <AppText style={[styles.rowTime, { color: tokens.rowTime }]}>
              12:40
            </AppText>
          </View>
          <View style={styles.rowBottom}>
            <AppText
              numberOfLines={1}
              style={[styles.rowSnippet, { color: tokens.rowSnippet }]}
            >
              Jsi už na cestě?
            </AppText>
            <View
              style={[
                styles.unread,
                { backgroundColor: tokens.unreadBadge },
              ]}
            >
              <AppText
                style={[styles.unreadText, { color: tokens.unreadBadgeText }]}
              >
                2
              </AppText>
            </View>
          </View>
        </View>
      </View>

      <View
        style={[styles.divider, { backgroundColor: tokens.dividerColor }]}
      />

      <View style={styles.chat}>
        <View
          style={[
            styles.bubble,
            styles.in,
            {
              backgroundColor: tokens.incomingColor,
              borderRadius: tokens.bubbleRadius,
              maxWidth: `${tokens.bubbleMaxWidthPct}%`,
              /*
               * The real component sets only the tail corner (`tailIn`), even
               * when the mode's tailRadius is 0 — so imitations square it off
               * instead of drawing a WhatsApp tail. The preview shows that.
               */
              borderBottomLeftRadius: tokens.tailRadius,
              paddingHorizontal: tokens.bubblePadX,
              paddingTop: tokens.bubblePadTop,
              paddingBottom: tokens.bubblePadBottom,
            },
          ]}
        >
          <AppText
            style={[
              styles.bubbleText,
              { color: tokens.incomingText, lineHeight: tokens.bubbleLineHeight },
            ]}
          >
            Ahoj, jsi na cestě?
          </AppText>
          <View style={styles.metaRow}>
            <AppText style={[styles.meta, { color: tokens.incomingMeta }]}>
              12:38
            </AppText>
          </View>
        </View>

        <View
          style={[
            styles.bubble,
            styles.out,
            {
              backgroundColor: tokens.outgoingColor,
              borderRadius: tokens.bubbleRadius,
              maxWidth: `${tokens.bubbleMaxWidthPct}%`,
              borderBottomRightRadius: tokens.tailRadius,
              paddingHorizontal: tokens.bubblePadX,
              paddingTop: tokens.bubblePadTop,
              paddingBottom: tokens.bubblePadBottom,
            },
          ]}
        >
          <AppText
            style={[
              styles.bubbleText,
              { color: tokens.outgoingText, lineHeight: tokens.bubbleLineHeight },
            ]}
          >
            Na nádraží, za pět
          </AppText>
          <View style={styles.metaRow}>
            <AppText style={[styles.meta, { color: tokens.outgoingMeta }]}>
              12:39
            </AppText>
            <Icon name="checks" size={9} color={tokens.outgoingMeta} />
          </View>
        </View>
      </View>

      <View
        style={[styles.composer, { backgroundColor: tokens.composerBarColor }]}
      >
        <View
          style={[
            styles.composerPill,
            {
              backgroundColor: tokens.composerColor,
              borderRadius: tokens.composerRadius,
            },
          ]}
        >
          <AppText
            numberOfLines={1}
            style={[styles.composerText, { color: tokens.composerInk }]}
          >
            Message
          </AppText>
        </View>
        <View
          style={[styles.send, { backgroundColor: tokens.sendColor }]}
        >
          <Icon name="send" size={11} color={tokens.sendInk} />
        </View>
      </View>
    </View>
  );
}

/**
 * A gallery card: the mode's name and note above its miniature. Tap = select.
 *
 * Selected is marked three ways so it cannot be missed: a 2 pt ink border, a
 * signal-filled chip with a check glyph and the word "Selected", plus
 * `accessibilityState.selected` for a screen reader. The border is ink rather
 * than the mode accent because WhatsApp's light green is 1.66:1 on paper.
 *
 * `tag` is the short chip the first-run picker uses to say "Original" on
 * ppipac; Settings passes nothing and the head looks exactly as before.
 */
export function AppearanceCard({
  name,
  note,
  tag,
  tokens,
  active,
  onPress,
}: {
  name: string;
  note: string;
  tag?: string;
  tokens: AppearancePreviewTokens;
  active: boolean;
  onPress: () => void;
}) {
  const label = [name, note, tag, active ? "Selected" : null]
    .filter(Boolean)
    .join(". ");
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected: active, checked: active }}
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [
        styles.card,
        active ? styles.cardActive : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <View style={styles.cardHead}>
        <View style={styles.cardCopy}>
          <View style={styles.cardNameRow}>
            <AppText style={styles.cardName}>{name}</AppText>
            {tag ? (
              <View style={styles.tag}>
                <AppText variant="micro" style={styles.tagText}>
                  {tag}
                </AppText>
              </View>
            ) : null}
          </View>
          <AppText variant="micro" color={colors.moss}>
            {note}
          </AppText>
        </View>
        {active ? (
          <View style={[styles.selected, { backgroundColor: colors.signal }]}>
            <Icon name="check" size={11} color={colors.accentInk} />
            <AppText variant="micro" color={colors.accentInk}>
              Selected
            </AppText>
          </View>
        ) : null}
      </View>
      <AppearancePreview tokens={tokens} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wall: {
    borderRadius: 2,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.ruleStrong,
  },
  /* Inbox row: spacing scaled from the 68 pt / 44 pt row chat-row.tsx draws. */
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 52,
  },
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
  },
  rowBody: { flex: 1, gap: 3, minWidth: 0 },
  rowTop: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowTitle: {
    flex: 1,
    /* The row shows an unread count, so the real title uses `titleUnread`. */
    fontFamily: fonts.uiSemibold,
    fontSize: 12.5,
    lineHeight: 16,
  },
  rowTime: {
    fontFamily: fonts.ui,
    fontSize: 8.5,
    lineHeight: 11,
  },
  rowBottom: { flexDirection: "row", alignItems: "center", gap: 6 },
  rowSnippet: {
    flex: 1,
    minWidth: 0,
    fontFamily: fonts.ui,
    fontSize: 10.5,
    lineHeight: 14,
  },
  unread: {
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  unreadText: {
    fontFamily: fonts.uiSemibold,
    fontSize: 8.5,
    lineHeight: 11,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 53,
  },
  chat: { paddingHorizontal: 10, paddingTop: 8, gap: 6 },
  bubble: {
    minWidth: 56,
    /* A single-line message puts the time on the same line, like message-row. */
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 5,
  },
  in: { alignSelf: "flex-start" },
  out: { alignSelf: "flex-end" },
  bubbleText: {
    fontFamily: fonts.ui,
    /* The width is per mode (`bubbleMaxWidthPct`); only the size is preview. */
    fontSize: 10.5,
    flexShrink: 1,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    alignSelf: "flex-end",
  },
  meta: {
    fontFamily: fonts.ui,
    fontSize: 8.5,
    lineHeight: 11,
  },
  /* Composer: the mode's capsule radius and fill, no border — composer.tsx. */
  composer: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 8,
    marginTop: 8,
  },
  composerPill: {
    flex: 1,
    minHeight: 30,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  composerText: {
    fontFamily: fonts.ui,
    fontSize: 10,
    lineHeight: 13,
  },
  send: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  card: {
    borderWidth: 1,
    borderColor: colors.rule,
    borderRadius: 2,
    padding: 10,
    gap: 8,
  },
  cardActive: {
    borderWidth: 2,
    /* Ink, not the mode accent: WhatsApp Light's green is 1.66:1 on paper. */
    borderColor: colors.text,
    padding: 9,
  },
  pressed: { opacity: 0.75 },
  cardHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  cardCopy: { flex: 1, gap: 2 },
  cardNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  cardName: {
    fontFamily: fonts.uiMedium,
    fontSize: 15,
    lineHeight: 20,
    color: colors.ink,
  },
  tag: {
    borderWidth: 1,
    borderColor: colors.edge,
    borderRadius: 2,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tagText: { color: colors.ink },
  selected: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 2,
  },
});
