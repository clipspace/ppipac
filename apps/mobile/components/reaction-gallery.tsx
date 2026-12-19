import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, { FadeInDown, useReducedMotion } from "react-native-reanimated";
import { FlashList, type FlashListRef } from "@shopify/flash-list";
import type { Reaction } from "@ppipac/contracts";

import type { EmojiEntry } from "@/lib/emoji-catalog";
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
import { motion } from "@/lib/motion";
import { colors, radius } from "@/lib/theme";
import type { ChatSource } from "@/lib/types";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { AppText } from "./ui/app-text";
import { Button } from "./ui/button";
import { SearchField } from "./ui/search-field";

const CELL_GAP = 4;
const MIN_CELL = 44;
const MAX_COLUMNS = 9;
const SHEET_GUTTER = 40;
const MIN_GRID_HEIGHT = 200;
const MAX_GRID_HEIGHT = 380;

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
  return (
    <Pressable
      onPress={() => onPick(entry.char)}
      disabled={busy}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={
        selected ? `Remove reaction ${entry.name}` : `React with ${entry.name}`
      }
      accessibilityHint={
        selected
          ? "Removes your reaction"
          : "Sets your reaction on this message"
      }
      style={({ pressed }) => [
        styles.cell,
        { width: size, height: Math.max(MIN_CELL, size) },
        selected ? styles.cellSelected : null,
        pressed ? { backgroundColor: colors.wash } : null,
      ]}
    >
      <AppText style={styles.emoji}>{entry.char}</AppText>
    </Pressable>
  );
});

const HeaderRow = memo(function HeaderRow({
  item,
}: {
  item: EmojiHeaderItem;
}) {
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
 * ~900 emoji scroll smoothly inside the sheet. The list height follows the
 * window minus the measured keyboard, so the keyboard never covers the grid.
 */
export function ReactionGallery({
  reactions,
  userId,
  source,
  busy,
  onPick,
}: {
  reactions: readonly Reaction[];
  userId?: string | null;
  source?: ChatSource | null;
  /** Kept for callers; the Gen Z section is always at the top of the gallery. */
  genZ?: boolean;
  busy?: boolean;
  onPick: (emoji: string) => void;
}) {
  const reduced = useReducedMotion();
  const window = useWindowDimensions();
  const keyboardInset = useKeyboardInset();
  const [query, setQuery] = useState("");
  const listRef = useRef<FlashListRef<EmojiGridItem>>(null);

  const own = ownReactionEmoji(reactions, userId);
  const restricted = isRestrictedReactionSource(source);
  const entries = useMemo(() => reactionCatalogEntries(source), [source]);
  const activeQuery = hasEmojiQuery(query);

  const contentWidth = Math.max(240, window.width - SHEET_GUTTER);
  const columns = Math.max(
    5,
    Math.min(
      MAX_COLUMNS,
      Math.floor((contentWidth + CELL_GAP) / (MIN_CELL + CELL_GAP)),
    ),
  );
  const cellSize = Math.min(
    52,
    Math.floor((contentWidth - CELL_GAP * (columns - 1)) / columns),
  );
  const gridHeight = Math.max(
    MIN_GRID_HEIGHT,
    Math.min(
      MAX_GRID_HEIGHT,
      Math.round((window.height - keyboardInset) * 0.42),
    ),
  );

  const results = useMemo(
    () => (activeQuery ? searchEmoji(query, entries) : null),
    [activeQuery, entries, query],
  );

  const items = useMemo<EmojiGridItem[]>(() => {
    if (results) return searchEmojiGridItems(results, columns);
    const sections: EmojiSection[] = reactionEmojiGroups(source).map(
      (group) => ({
        id: group.id,
        label: group.label,
        entries: group.entries,
      }),
    );
    return groupedEmojiGridItems(sections, columns);
  }, [columns, results, source]);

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
        No emoji match “{trimmedQuery}”
      </AppText>
      <Button
        variant="outline"
        size="sm"
        onPress={() => setQuery("")}
        accessibilityLabel={`Clear search ${trimmedQuery}`}
      >
        Clear search
      </Button>
    </View>
  ) : null;

  return (
    <Animated.View
      entering={reduced ? undefined : FadeInDown.duration(motion.duration.quick)}
      accessibilityLabel="Emoji gallery"
      style={styles.root}
    >
      {own ? (
        <Pressable
          onPress={() => onPick(own)}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={`Remove reaction ${own}`}
          style={({ pressed }) => [
            styles.remove,
            pressed ? { backgroundColor: colors.wash } : null,
          ]}
        >
          <AppText variant="meta" color={colors.ink}>
            Remove reaction
          </AppText>
          <AppText style={styles.removeEmoji}>{own}</AppText>
        </Pressable>
      ) : null}

      {restricted ? (
        <AppText variant="micro" color={colors.moss}>
          Messenger only supports these 7 reactions.
        </AppText>
      ) : (
        <SearchField
          value={query}
          onChangeText={setQuery}
          placeholder="Search emoji"
          accessibilityLabel="Search emoji"
          clearLabel="Clear emoji search"
        />
      )}

      {activeQuery && results ? (
        <AppText
          variant="micro"
          color={colors.moss}
          accessibilityLiveRegion="polite"
        >
          {results.length === 0
            ? "No results"
            : `${results.length} emoji`}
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
        accessibilityLabel="Emoji grid"
      />
    </Animated.View>
  );
}

const styles = StyleSheet.create({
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
  removeEmoji: { fontSize: 18, lineHeight: 24 },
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
    gap: CELL_GAP,
    marginBottom: CELL_GAP,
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
  emoji: { fontSize: 23, lineHeight: 30 },
  empty: {
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 18,
  },
});
