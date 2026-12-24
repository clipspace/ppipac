import { useReducedMotion } from "@/lib/reduced-motion";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Dimensions,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  FadeInDown,
} from "react-native-reanimated";;
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import type { Reaction } from "@ppipac/contracts";

import {
  EMOJI_GRID_GAP,
  EMOJI_GRID_MIN_CELL,
  gridMetrics,
} from "@/lib/emoji-grid";
import { emojiEntry, type EmojiEntry } from "@/lib/emoji-catalog";
import {
  groupedEmojiGridItems,
  hasEmojiQuery,
  searchEmoji,
  searchEmojiGridItems,
  type EmojiGridItem,
  type EmojiHeaderItem,
  type EmojiRowItem,
  type EmojiSection,
} from "@/lib/emoji-search";
import {
  isRestrictedReactionSource,
  ownReactionEmoji,
  reactionCatalogEntries,
  reactionEmojiGroups,
  sameReactionEmoji,
} from "@/lib/reaction-emoji";
import type { CustomEmojiPalette } from "@/lib/custom-emoji-palette";
import { useI18n } from "@/lib/i18n";
import { motion } from "@/lib/motion";
import { createStyles, useThemeVersion, colors, radius } from "@/lib/theme";
import type { ChatSource } from "@/lib/types";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { AppText } from "./ui/app-text";
import { Button } from "./ui/button";
import { SearchField } from "./ui/search-field";
import { SHEET_CONTENT_PADDING } from "./ui/sheet";

const EmojiCell = memo(function EmojiCell({
  entry,
  selected,
  busy,
  size,
  onPick,
}: {
  entry: EmojiEntry;
  selected: boolean;
  busy?: boolean;
  size: number;
  onPick: (emoji: string) => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  return (
    <Pressable
      onPress={() => onPick(entry.char)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={
        selected
          ? t("a11y.removeReaction", { name: entry.name })
          : t("a11y.reactWith", { name: entry.name })
      }
      accessibilityHint={
        selected ? t("a11y.removesReaction") : t("a11y.setsReaction")
      }
      style={({ pressed }) => [
        styles.cell,
        { width: size, height: Math.max(EMOJI_GRID_MIN_CELL, size) },
        selected ? styles.cellSelected : null,
        pressed ? { backgroundColor: colors.wash } : null,
      ]}
    >
      <Text allowFontScaling={false} style={styles.emoji}>
        {entry.char}
      </Text>
    </Pressable>
  );
});

const HeaderRow = memo(function HeaderRow({
  item,
}: {
  item: EmojiHeaderItem;
}) {
  useThemeVersion();
  return (
    <View style={styles.groupHeader}>
      <AppText variant="micro" color={colors.moss}>
        {item.label}
      </AppText>
      <AppText variant="micro" color={colors.moss}>
        {item.count}
      </AppText>
    </View>
  );
});

/**
 * The emoji gallery behind the "+" in the reaction strip: a searchable grid of
 * the full catalog with the Gen Z set pinned as its first section. Messenger
 * stays restricted to its seven mapped reactions (and says so); Instagram and
 * WhatsApp get search across all emoji.
 *
 * Rows are chunked into fixed-width strips and virtualized with FlashList, so
 * ~900 emoji scroll smoothly inside the sheet. While it is open the sheet drag
 * moves to the grip/header (`dragFromHandleOnly`), so the panel pan cannot
 * steal grid drags. Grid height follows the measured window/keyboard without
 * double-subtracting an adjustResize-shrunk window.
 */
export function ReactionGallery({
  reactions,
  userId,
  source,
  customPalette,
  busy,
  onPick,
}: {
  reactions: readonly Reaction[];
  userId?: string | null;
  source?: ChatSource | null;
  /** Saved custom palette; ignored for restricted (Messenger) sources. */
  customPalette?: CustomEmojiPalette | null;
  busy?: boolean;
  onPick: (emoji: string) => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const keyboardInset = useKeyboardInset();
  const [query, setQuery] = useState("");
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const listRef = useRef<FlashListRef<EmojiGridItem>>(null);

  const own = ownReactionEmoji(reactions, userId);
  const ownEntry = own ? emojiEntry(own) : null;
  const restricted = isRestrictedReactionSource(source);
  const entries = useMemo(() => reactionCatalogEntries(source), [source]);
  const activeQuery = hasEmojiQuery(query);

  const contentWidth =
    measuredWidth ??
    Math.max(240, window.width - SHEET_CONTENT_PADDING * 2);
  const { columns, cellSize, gridHeight } = gridMetrics({
    width: contentWidth,
    windowHeight: window.height,
    screenHeight: Dimensions.get("screen").height,
    keyboardInset,
  });

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (!Number.isFinite(next) || next <= 0) return;
    setMeasuredWidth((previous) =>
      previous !== null && Math.abs(previous - next) < 0.5 ? previous : next,
    );
  }, []);

  const results = useMemo(
    () => (activeQuery ? searchEmoji(query, entries) : null),
    [activeQuery, entries, query],
  );

  const items = useMemo<EmojiGridItem[]>(() => {
    if (results) return searchEmojiGridItems(results, columns);
    const sections: EmojiSection[] = reactionEmojiGroups(
      source,
      false,
      customPalette
        ? { palette: customPalette, label: t("reaction.customPalette") }
        : null,
    ).map((group) => ({
      id: group.id,
      label: group.label,
      entries: group.entries,
    }));
    return groupedEmojiGridItems(sections, columns);
  }, [columns, customPalette, results, source, t]);

  const trimmedQuery = query.trim();

  // A new query is a new list: start at the top instead of inheriting the
  // previous scroll offset through FlashList's recycled cells.
  useEffect(() => {
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [query]);

  const handlePick = useCallback(
    (emoji: string) => {
      onPick(emoji);
    },
    [onPick],
  );
  // A selected cell removes the stored reaction's exact string (it may lack
  // VS16 compared to the catalog cell, so picking the cell char would add).
  const handleRemove = useCallback(() => {
    if (own) onPick(own);
  }, [onPick, own]);

  const renderItem = useCallback(
    ({ item }: { item: EmojiGridItem }) => {
      if (item.kind === "header") return <HeaderRow item={item} />;
      const row = item as EmojiRowItem;
      return (
        <View style={styles.row}>
          {row.entries.map((entry) => {
            const selected = sameReactionEmoji(own, entry.char);
            return (
              <EmojiCell
                key={entry.char}
                entry={entry}
                selected={selected}
                busy={busy}
                size={cellSize}
                onPick={selected ? handleRemove : handlePick}
              />
            );
          })}
        </View>
      );
    },
    [busy, cellSize, handlePick, handleRemove, own],
  );

  const empty = activeQuery ? (
    <View style={styles.empty}>
      <AppText variant="meta" color={colors.moss}>
        {t("reaction.noMatch", { query: trimmedQuery })}
      </AppText>
      <Button
        variant="outline"
        size="sm"
        onPress={() => setQuery("")}
        accessibilityLabel={t("a11y.clearSearchNamed", { query: trimmedQuery })}
      >
        {t("reaction.clearSearch")}
      </Button>
    </View>
  ) : null;

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(motion.duration.quick)}
      accessibilityLabel={t("a11y.emojiGallery")}
      onLayout={onLayout}
      style={styles.root}
    >
      {own ? (
        <Pressable
          onPress={() => onPick(own)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={t("a11y.removeReaction", {
            name: ownEntry?.name ?? own,
          })}
          style={({ pressed }) => [
            styles.remove,
            pressed ? { backgroundColor: colors.wash } : null,
          ]}
        >
          <AppText variant="meta" color={colors.ink}>
            {t("reaction.remove")}
          </AppText>
          <Text allowFontScaling={false} style={styles.removeEmoji}>
            {own}
          </Text>
        </Pressable>
      ) : null}

      {restricted ? (
        <AppText variant="micro" color={colors.moss}>
          {t("reaction.restricted")}
        </AppText>
      ) : (
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder={t("a11y.searchEmoji")}
          accessibilityLabel={t("a11y.searchEmoji")}
          clearLabel={t("a11y.clearEmojiSearch")}
        />
      )}

      {activeQuery && results ? (
        <AppText
          variant="micro"
          color={colors.moss}
          accessibilityLiveRegion="polite"
        >
          {results.length === 0
            ? t("a11y.noResults")
            : t("reaction.emojiCount", { count: results.length })}
        </AppText>
      ) : null}

      <FlashList
        ref={listRef}
        data={items}
        keyExtractor={(item) => item.id}
        getItemType={(item) => item.kind}
        renderItem={renderItem}
        extraData={`${own ?? ""}:${busy ? 1 : 0}:${cellSize}`}
        style={{ height: gridHeight }}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        ListEmptyComponent={empty}
        accessibilityLabel={t("a11y.emojiGrid")}
      />
    </Animated.View>
  );
}

const styles = createStyles(() => ({
  root: { gap: 10, paddingBottom: 8 },
  remove: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  removeEmoji: { fontSize: 18, lineHeight: 24, color: colors.ink },
  listContent: { paddingBottom: 8 },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 6,
    paddingBottom: 4,
    minHeight: 22,
  },
  row: {
    flexDirection: "row",
    gap: EMOJI_GRID_GAP,
    marginBottom: EMOJI_GRID_GAP,
  },
  cell: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "transparent",
  },
  // The mode accent marks your current reaction, matching the bubble chip.
  cellSelected: {
    backgroundColor: colors.wash,
    borderColor: colors.accent,
  },
  emoji: { fontSize: 23, lineHeight: 30, color: colors.ink },
  empty: {
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 18,
  },
}));
