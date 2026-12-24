/**
 * The custom emoji palette editor: quick reactions (up to 6) and the user's
 * own emoji section in the reaction picker (up to 120).
 *
 * One Sheet holds the editor and the catalog picker view; the draft stays
 * local until Save, and Delete is only offered when a saved palette exists.
 * The picker reuses the same searched, grouped virtualized grid as the
 * reaction gallery so ~900 emoji stay one drag away.
 */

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
import { FlashList, type FlashListRef } from "@shopify/flash-list";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { SearchField } from "@/components/ui/search-field";
import { Sheet, SHEET_CONTENT_PADDING } from "@/components/ui/sheet";
import {
  EMPTY_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_EMOJI_PALETTE,
  MAX_CUSTOM_QUICK_EMOJIS,
  hasCustomEmojiPalette,
  normalizeCustomEmojiPalette,
  type CustomEmojiPalette,
} from "@/lib/custom-emoji-palette";
import {
  clearCustomEmojiPalette,
  getCustomEmojiPalette,
  saveCustomEmojiPalette,
  useCustomEmojiPalette,
} from "@/lib/custom-emoji-palette-store";
import { EMOJI_CATALOG, emojiEntry, type EmojiEntry } from "@/lib/emoji-catalog";
import {
  EMOJI_GRID_GAP,
  EMOJI_GRID_MIN_CELL,
  gridMetrics,
} from "@/lib/emoji-grid";
import {
  emojiSections,
  groupedEmojiGridItems,
  hasEmojiQuery,
  searchEmoji,
  searchEmojiGridItems,
  type EmojiGridItem,
  type EmojiHeaderItem,
  type EmojiRowItem,
} from "@/lib/emoji-search";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors, radius } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";

type PickerTarget = "quick" | "emojis";

/** A brand-new palette starts enabled; an existing one keeps its saved flag. */
function seedDraft(): CustomEmojiPalette {
  const stored = getCustomEmojiPalette();
  if (hasCustomEmojiPalette(stored)) return stored;
  return { ...EMPTY_CUSTOM_EMOJI_PALETTE, enabled: true };
}

const PickerHeaderRow = memo(function PickerHeaderRow({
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

const PickerCell = memo(function PickerCell({
  entry,
  selected,
  size,
  onToggle,
}: {
  entry: EmojiEntry;
  selected: boolean;
  size: number;
  onToggle: (entry: EmojiEntry) => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  return (
    <Pressable
      onPress={() => onToggle(entry)}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={
        selected
          ? t("a11y.removeCustomEmoji", { emoji: entry.name })
          : t("a11y.addCustomEmoji", { emoji: entry.name })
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
      {selected ? (
        <Text allowFontScaling={false} style={styles.cellCheck}>
          ✓
        </Text>
      ) : null}
    </Pressable>
  );
});

function ChosenChip({
  emoji,
  onRemove,
}: {
  emoji: string;
  onRemove: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const entry = emojiEntry(emoji);
  return (
    <Pressable
      onPress={onRemove}
      accessibilityRole="button"
      accessibilityLabel={t("a11y.removeCustomEmoji", {
        emoji: entry?.name ?? emoji,
      })}
      hitSlop={4}
      style={({ pressed }) => [styles.chip, pressed ? styles.pressed : null]}
    >
      <Text allowFontScaling={false} style={styles.chipEmoji}>
        {emoji}
      </Text>
      <Text allowFontScaling={false} style={styles.chipRemove}>
        ×
      </Text>
    </Pressable>
  );
}

function TargetChip({
  label,
  count,
  max,
  active,
  onPress,
}: {
  label: string;
  count: number;
  max: number;
  active: boolean;
  onPress: () => void;
}) {
  useThemeVersion();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.targetChip,
        active ? styles.targetChipActive : null,
        pressed ? styles.pressed : null,
      ]}
    >
      <AppText variant="meta" color={active ? colors.ink : colors.moss}>
        {label}
      </AppText>
      <AppText variant="micro" color={colors.moss}>
        {count}/{max}
      </AppText>
    </Pressable>
  );
}

export function EmojiPaletteEditor({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  useThemeVersion();
  const { t } = useI18n();
  const dialog = useDialog();
  const saved = useCustomEmojiPalette();
  const window = useWindowDimensions();
  const keyboardInset = useKeyboardInset();
  const [draft, setDraft] = useState<CustomEmojiPalette>(
    EMPTY_CUSTOM_EMOJI_PALETTE,
  );
  const [pickerTarget, setPickerTarget] = useState<PickerTarget | null>(null);
  const [query, setQuery] = useState("");
  const [limitHit, setLimitHit] = useState(false);
  const [measuredWidth, setMeasuredWidth] = useState<number | null>(null);
  const listRef = useRef<FlashListRef<EmojiGridItem>>(null);
  const draftRef = useRef<CustomEmojiPalette>(EMPTY_CUSTOM_EMOJI_PALETTE);
  const dirtyRef = useRef(false);

  const commitDraft = useCallback((next: CustomEmojiPalette) => {
    draftRef.current = next;
    setDraft(next);
  }, []);

  // Seed from the saved store every time the sheet opens; closing without
  // saving discards the draft.
  useEffect(() => {
    if (!visible) return;
    dirtyRef.current = false;
    setPickerTarget(null);
    setQuery("");
    setLimitHit(false);
    commitDraft(seedDraft());
  }, [commitDraft, visible]);

  // If the kv read or server adoption finishes after the editor opened and
  // the user has not touched the draft yet, follow the newly loaded palette
  // instead of saving an empty or stale draft over it.
  useEffect(() => {
    if (!visible || dirtyRef.current) return;
    const stored = hasCustomEmojiPalette(saved) ? saved : seedDraft();
    commitDraft(stored);
  }, [commitDraft, saved, visible]);

  const existingSaved = hasCustomEmojiPalette(saved);
  const canSave = hasCustomEmojiPalette(normalizeCustomEmojiPalette(draft));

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

  const activeQuery = hasEmojiQuery(query);
  const results = useMemo(
    () => (pickerTarget && activeQuery ? searchEmoji(query) : null),
    [activeQuery, pickerTarget, query],
  );
  const pickerItems = useMemo<EmojiGridItem[]>(() => {
    if (!pickerTarget) return [];
    if (results) return searchEmojiGridItems(results, columns);
    return groupedEmojiGridItems(emojiSections(EMOJI_CATALOG), columns);
  }, [columns, pickerTarget, results]);

  const selectedSet = useMemo(() => {
    if (pickerTarget === "quick") return new Set(draft.quick);
    if (pickerTarget === "emojis") return new Set(draft.emojis);
    return new Set<string>();
  }, [draft, pickerTarget]);

  // A new query is a new list: start at the top like the reaction gallery.
  useEffect(() => {
    if (!pickerTarget) return;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [pickerTarget, query]);

  function openPicker(target: PickerTarget) {
    setPickerTarget(target);
    setQuery("");
    setLimitHit(false);
  }

  function closePicker() {
    setPickerTarget(null);
    setQuery("");
    setLimitHit(false);
  }

  const removeFromDraft = useCallback(
    (field: PickerTarget, emoji: string) => {
      setLimitHit(false);
      dirtyRef.current = true;
      const previous = draftRef.current;
      commitDraft(
        field === "quick"
          ? {
              ...previous,
              quick: previous.quick.filter((value) => value !== emoji),
            }
          : {
              ...previous,
              emojis: previous.emojis.filter((value) => value !== emoji),
            },
      );
    },
    [commitDraft],
  );

  const toggleEntry = useCallback(
    (entry: EmojiEntry) => {
      if (!pickerTarget) return;
      const field = pickerTarget;
      const previous = draftRef.current;
      const list = previous[field];
      if (list.includes(entry.char)) {
        removeFromDraft(field, entry.char);
        return;
      }
      const max =
        field === "quick" ? MAX_CUSTOM_QUICK_EMOJIS : MAX_CUSTOM_EMOJI_PALETTE;
      if (list.length >= max) {
        setLimitHit(true);
        return;
      }
      setLimitHit(false);
      dirtyRef.current = true;
      commitDraft(
        field === "quick"
          ? { ...previous, quick: [...list, entry.char] }
          : { ...previous, emojis: [...list, entry.char] },
      );
    },
    [commitDraft, pickerTarget, removeFromDraft],
  );

  function save() {
    const next = normalizeCustomEmojiPalette(draftRef.current);
    if (!hasCustomEmojiPalette(next)) return;
    void saveCustomEmojiPalette(next);
    onClose();
  }

  function remove() {
    void clearCustomEmojiPalette();
    onClose();
  }

  function confirmRemove() {
    dialog.show({
      title: t("settings.preferences.customEmojiPaletteDeleteTitle"),
      message: t("settings.preferences.customEmojiPaletteDeleteBody"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("common.delete"),
          destructive: true,
          onPress: remove,
        },
      ],
    });
  }

  // Back, backdrop and drag return from the catalog picker to the editor
  // instead of discarding the whole draft; explicit Save/Cancel/Delete close.
  function handleSheetClose() {
    if (pickerTarget) {
      closePicker();
      return;
    }
    onClose();
  }

  const renderPickerItem = useCallback(
    ({ item }: { item: EmojiGridItem }) => {
      if (item.kind === "header") return <PickerHeaderRow item={item} />;
      const row = item as EmojiRowItem;
      return (
        <View style={styles.gridRow}>
          {row.entries.map((entry) => (
            <PickerCell
              key={entry.char}
              entry={entry}
              selected={selectedSet.has(entry.char)}
              size={cellSize}
              onToggle={toggleEntry}
            />
          ))}
        </View>
      );
    },
    [cellSize, selectedSet, toggleEntry],
  );

  const pickerEmpty =
    activeQuery && results && results.length === 0 ? (
      <View style={styles.empty}>
        <AppText variant="meta" color={colors.moss}>
          {t("reaction.noMatch", { query: query.trim() })}
        </AppText>
        <Button
          variant="outline"
          size="sm"
          onPress={() => setQuery("")}
          accessibilityLabel={t("a11y.clearSearchNamed", {
            query: query.trim(),
          })}
        >
          {t("reaction.clearSearch")}
        </Button>
      </View>
    ) : null;

  const header = (
    <View style={styles.header}>
      <AppText variant="section" style={styles.headerTitle} numberOfLines={1}>
        {pickerTarget
          ? t("settings.preferences.customEmojiPaletteAdd")
          : t("settings.preferences.customEmojiPalette")}
      </AppText>
      {pickerTarget ? (
        <TextButton onPress={closePicker}>
          {t("settings.preferences.customEmojiPaletteDone")}
        </TextButton>
      ) : null}
    </View>
  );

  return (
    <Sheet
      visible={visible}
      onClose={handleSheetClose}
      closeInPlace={pickerTarget !== null}
      dragFromHandleOnly={pickerTarget !== null}
      header={header}
    >
      <View onLayout={onLayout} style={styles.root}>
        {pickerTarget === null ? (
          <>
            <AppText variant="micro" color={colors.moss}>
              {t("settings.preferences.customEmojiPaletteBody")}
            </AppText>

            <View
              style={styles.preview}
              accessible
              accessibilityLabel={t(
                "settings.preferences.customEmojiPaletteQuick",
              )}
            >
              {draft.quick.length > 0 ? (
                draft.quick.map((emoji) => (
                  <View key={emoji} style={styles.previewCell}>
                    <Text allowFontScaling={false} style={styles.previewEmoji}>
                      {emoji}
                    </Text>
                  </View>
                ))
              ) : (
                <AppText variant="micro" color={colors.moss}>
                  {t("settings.preferences.customEmojiPaletteQuickEmpty")}
                </AppText>
              )}
            </View>

            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <AppText variant="body">
                  {t("settings.preferences.customEmojiPaletteQuick")}
                </AppText>
                <AppText variant="micro" color={colors.moss}>
                  {draft.quick.length}/{MAX_CUSTOM_QUICK_EMOJIS}
                </AppText>
              </View>
              <AppText variant="micro" color={colors.moss}>
                {t("settings.preferences.customEmojiPaletteQuickHint", {
                  max: MAX_CUSTOM_QUICK_EMOJIS,
                })}
              </AppText>
              {draft.quick.length > 0 ? (
                <View style={styles.chips}>
                  {draft.quick.map((emoji) => (
                    <ChosenChip
                      key={emoji}
                      emoji={emoji}
                      onRemove={() => removeFromDraft("quick", emoji)}
                    />
                  ))}
                </View>
              ) : null}
              <TextButton onPress={() => openPicker("quick")}>
                {t("settings.preferences.customEmojiPaletteAddQuick")}
              </TextButton>
            </View>

            <View style={styles.sectionBlock}>
              <View style={styles.sectionHeader}>
                <AppText variant="body">
                  {t("settings.preferences.customEmojiPalettePalette")}
                </AppText>
                <AppText variant="micro" color={colors.moss}>
                  {draft.emojis.length}/{MAX_CUSTOM_EMOJI_PALETTE}
                </AppText>
              </View>
              <AppText variant="micro" color={colors.moss}>
                {t("settings.preferences.customEmojiPalettePaletteHint", {
                  max: MAX_CUSTOM_EMOJI_PALETTE,
                })}
              </AppText>
              {draft.emojis.length > 0 ? (
                <View style={styles.chips}>
                  {draft.emojis.map((emoji) => (
                    <ChosenChip
                      key={emoji}
                      emoji={emoji}
                      onRemove={() => removeFromDraft("emojis", emoji)}
                    />
                  ))}
                </View>
              ) : (
                <AppText variant="micro" color={colors.moss}>
                  {t("settings.preferences.customEmojiPaletteEmptyHint", {
                    max: MAX_CUSTOM_EMOJI_PALETTE,
                  })}
                </AppText>
              )}
              <TextButton onPress={() => openPicker("emojis")}>
                {t("settings.preferences.customEmojiPaletteAdd")}
              </TextButton>
            </View>

            {!canSave ? (
              <AppText variant="micro" color={colors.moss}>
                {t("settings.preferences.customEmojiPaletteSaveEmpty")}
              </AppText>
            ) : null}
            <Button variant="signal" onPress={save} disabled={!canSave}>
              {t("settings.preferences.saveCustomEmojiPalette")}
            </Button>
            <TextButton onPress={onClose} color={colors.moss}>
              {t("common.cancel")}
            </TextButton>
            {existingSaved ? (
              <TextButton onPress={confirmRemove} color={colors.danger}>
                {t("settings.preferences.customEmojiPaletteDelete")}
              </TextButton>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.targets}>
              <TargetChip
                label={t("settings.preferences.customEmojiPaletteQuick")}
                count={draft.quick.length}
                max={MAX_CUSTOM_QUICK_EMOJIS}
                active={pickerTarget === "quick"}
                onPress={() => {
                  setPickerTarget("quick");
                  setLimitHit(false);
                }}
              />
              <TargetChip
                label={t("settings.preferences.customEmojiPalettePalette")}
                count={draft.emojis.length}
                max={MAX_CUSTOM_EMOJI_PALETTE}
                active={pickerTarget === "emojis"}
                onPress={() => {
                  setPickerTarget("emojis");
                  setLimitHit(false);
                }}
              />
            </View>
            <AppText variant="micro" color={colors.moss}>
              {pickerTarget === "quick"
                ? t("settings.preferences.customEmojiPaletteQuickHint", {
                    max: MAX_CUSTOM_QUICK_EMOJIS,
                  })
                : t("settings.preferences.customEmojiPalettePaletteHint", {
                    max: MAX_CUSTOM_EMOJI_PALETTE,
                  })}
            </AppText>
            {limitHit ? (
              <AppText
                variant="micro"
                color={colors.signal}
                accessibilityLiveRegion="polite"
              >
                {t("settings.preferences.customEmojiPaletteLimit")}
              </AppText>
            ) : null}
            <SearchField
              value={query}
              onChangeText={setQuery}
              placeholder={t("a11y.searchEmoji")}
              accessibilityLabel={t("a11y.searchEmoji")}
              clearLabel={t("a11y.clearEmojiSearch")}
            />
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
              data={pickerItems}
              keyExtractor={(item) => item.id}
              getItemType={(item) => item.kind}
              renderItem={renderPickerItem}
              extraData={`${pickerTarget ?? ""}:${cellSize}:${JSON.stringify([draft.quick, draft.emojis])}`}
              style={{ height: gridHeight }}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              nestedScrollEnabled
              showsVerticalScrollIndicator={false}
              ListEmptyComponent={pickerEmpty}
              accessibilityLabel={t("a11y.emojiGrid")}
            />
          </>
        )}
      </View>
    </Sheet>
  );
}

const styles = createStyles(() => ({
  root: { gap: 14 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    minHeight: 44,
  },
  headerTitle: { flex: 1 },
  preview: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    minHeight: 48,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
  },
  previewCell: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.control,
  },
  previewEmoji: { fontSize: 21, lineHeight: 28, color: colors.ink },
  sectionBlock: { gap: 7 },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: radius.control,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.edge,
    backgroundColor: colors.paperSunk,
  },
  chipEmoji: { fontSize: 20, lineHeight: 26, color: colors.ink },
  chipRemove: { fontSize: 15, lineHeight: 18, color: colors.moss },
  targets: { flexDirection: "row", gap: 8 },
  targetChip: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: radius.control,
    borderWidth: 1,
    borderColor: colors.rule,
  },
  targetChipActive: {
    borderColor: colors.accent,
    backgroundColor: colors.wash,
  },
  pressed: { opacity: 0.7 },
  listContent: { paddingBottom: 8 },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 6,
    paddingBottom: 4,
    minHeight: 22,
  },
  gridRow: {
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
  cellSelected: {
    backgroundColor: colors.wash,
    borderColor: colors.accent,
  },
  cellCheck: {
    position: "absolute",
    top: 2,
    right: 5,
    fontSize: 11,
    lineHeight: 13,
    color: colors.accent,
  },
  emoji: { fontSize: 23, lineHeight: 30, color: colors.ink },
  empty: {
    alignItems: "flex-start",
    gap: 10,
    paddingVertical: 18,
  },
}));
