import { Pressable, StyleSheet, View } from "react-native";
import Animated, { FadeInDown, useReducedMotion } from "react-native-reanimated";
import type { Reaction } from "@ppipac/contracts";

import {
  ownReactionEmoji,
  reactionChoice,
  reactionEmojiGroups,
} from "@/lib/reaction-emoji";
import { motion } from "@/lib/motion";
import { colors, radius } from "@/lib/theme";
import type { ChatSource } from "@/lib/types";
import { AppText } from "./ui/app-text";

/**
 * The emoji gallery behind the "+" in the reaction strip. It replaces free-text
 * entry so the only reactions sent are the ones the sheet can offer.
 *
 * The sheet's own ScrollView scrolls this list; the sections wrap in a flat
 * grid of 44 pt targets so every emoji stays reachable without nested scroll
 * gestures.
 */
export function ReactionGallery({
  reactions,
  userId,
  source,
  genZ,
  busy,
  onPick,
}: {
  reactions: readonly Reaction[];
  userId?: string | null;
  source?: ChatSource | null;
  /** Switches the gallery to the Gen Z palette live. */
  genZ?: boolean;
  busy?: boolean;
  onPick: (emoji: string) => void;
}) {
  const reduced = useReducedMotion();
  const groups = reactionEmojiGroups(source, genZ);
  const own = ownReactionEmoji(reactions, userId);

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

      {groups.map((group) => (
        <View key={group.id} style={styles.group}>
          <AppText variant="micro" color={colors.moss}>
            {group.label}
          </AppText>
          <View style={styles.grid}>
            {group.emoji.map((emoji) => {
              const choice = reactionChoice(reactions, userId, emoji);
              return (
                <Pressable
                  key={emoji}
                  onPress={() => onPick(emoji)}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityState={{ selected: choice.selected }}
                  accessibilityLabel={
                    choice.selected
                      ? `Remove reaction ${emoji}`
                      : `React with ${emoji}`
                  }
                  accessibilityHint={
                    choice.selected
                      ? "Removes your reaction"
                      : choice.removes
                        ? undefined
                        : "Sets your reaction on this message"
                  }
                  style={({ pressed }) => [
                    styles.cell,
                    choice.selected ? styles.cellSelected : null,
                    pressed ? { backgroundColor: colors.wash } : null,
                  ]}
                >
                  <AppText style={styles.emoji}>{emoji}</AppText>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 12, paddingBottom: 8 },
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
  group: { gap: 4 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
  },
  cell: {
    width: 44,
    height: 44,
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
});
