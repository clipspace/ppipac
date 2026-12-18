/**
 * Reaction picker data and helpers.
 *
 * The "+" beside the quick reactions opens a gallery of standard emoji rather
 * than a free-text field, so the emoji list lives in `emoji-palette.ts` (the
 * default set or the Gen Z set) and this module applies the source rules and
 * selection state.
 */

import type { Reaction } from "@ppipac/contracts";

import { emojiPalette } from "./emoji-palette";
import type { Capabilities, ChatSource } from "./types";

export interface ReactionEmojiGroup {
  id: string;
  label: string;
  emoji: readonly string[];
}

/**
 * Messenger only accepts its seven mapped reactions. Instagram accepts any
 * emoji (its bridge turns the heart into `like` and the rest into
 * `emoji_picker`), so only Facebook gets a restricted set here — and it stays
 * on that set in Gen Z mode too, since the Gen Z palette is not mapped.
 */
const FACEBOOK_REACTIONS: readonly string[] = [
  "👍",
  "❤️",
  "😂",
  "😮",
  "😢",
  "😡",
  "👎",
];

const FACEBOOK_QUICK: readonly string[] = FACEBOOK_REACTIONS.slice(0, 6);

/** Quick reactions available for a source and palette. */
export function quickReactionsFor(
  source?: ChatSource | null,
  genZ = false,
): readonly string[] {
  if (source === "facebook") return FACEBOOK_QUICK;
  return emojiPalette(genZ).quick;
}

/** Gallery sections for a source and palette; Messenger offers its mapped set. */
export function reactionEmojiGroups(
  source?: ChatSource | null,
  genZ = false,
): readonly ReactionEmojiGroup[] {
  if (source === "facebook") {
    return [{ id: "facebook", label: "Messenger reactions", emoji: FACEBOOK_REACTIONS }];
  }
  const palette = emojiPalette(genZ);
  return [
    {
      id: genZ ? "gen-z" : "default",
      label: genZ ? "Gen Z reactions" : "Reactions",
      emoji: palette.grid,
    },
  ];
}

/** Flat emoji list for a source and palette, in gallery order. */
export function reactionEmojisFor(
  source?: ChatSource | null,
  genZ = false,
): readonly string[] {
  return reactionEmojiGroups(source, genZ).flatMap((group) => group.emoji);
}

/** The reaction the current user has on a message, if any. */
export function ownReactionEmoji(
  reactions: readonly Reaction[],
  userId?: string | null,
): string | null {
  if (!userId) return null;
  const mine = reactions.filter((reaction) => reaction.sender_id === userId);
  if (mine.length === 0) return null;
  // One reaction per person; a legacy row may carry several, keep the newest.
  return mine.reduce((latest, reaction) =>
    reaction.timestamp >= latest.timestamp ? reaction : latest,
  ).emoji;
}

export interface ReactionChoice {
  emoji: string;
  /** The emoji is the user's current reaction. */
  selected: boolean;
  /** Tapping it removes the reaction instead of setting it. */
  removes: boolean;
}

/** How tapping an emoji in the gallery behaves for the current user. */
export function reactionChoice(
  reactions: readonly Reaction[],
  userId: string | null | undefined,
  emoji: string,
): ReactionChoice {
  const selected = ownReactionEmoji(reactions, userId) === emoji;
  return { emoji, selected, removes: selected };
}

/** Whether the actions sheet should offer reactions at all. */
export function canReactToMessage(
  capabilities: Capabilities | null | undefined,
  options: { deleted?: boolean; hasHandler?: boolean } = {},
): boolean {
  if (!capabilities?.reactions) return false;
  if (options.deleted) return false;
  if (options.hasHandler === false) return false;
  return true;
}
