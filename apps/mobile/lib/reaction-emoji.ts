/**
 * Reaction picker data and helpers.
 *
 * The "+" beside the quick reactions opens a searchable gallery of the full
 * emoji catalog (`emoji-catalog.ts`), with the curated Gen Z set as its first
 * section. Quick reactions keep their small palette so the strip above the
 * sheet stays one tap away. This module applies the per-source rules (Messenger
 * only accepts its seven mapped reactions) and the selection state.
 */

import type { Reaction } from "@ppipac/contracts";

import {
  EMOJI_CATALOG,
  emojiEntry,
  type EmojiEntry,
} from "./emoji-catalog";
import { emojiSections, searchEmoji } from "./emoji-search";
import { emojiPalette } from "./emoji-palette";
import {
  customEmojiSection,
  type CustomEmojiPalette,
} from "./custom-emoji-palette";
import type { Capabilities, ChatSource } from "./types";

/** Optional custom palette group to prepend to the picker. */
export interface ReactionCustomPalette {
  palette: CustomEmojiPalette;
  label: string;
}

export interface ReactionEmojiGroup {
  id: string;
  label: string;
  emoji: readonly string[];
  /** The same emoji with names/keywords for search and accessibility. */
  entries: readonly EmojiEntry[];
}

/**
 * Messenger only accepts its seven mapped reactions. Instagram accepts any
 * emoji (its bridge turns the heart into `like` and the rest into
 * `emoji_picker`), so only Facebook gets a restricted set here — and it stays
 * on that set in Gen Z mode too, since the Gen Z palette is not mapped.
 */
export const MESSENGER_REACTION_EMOJIS: readonly string[] = Object.freeze([
  "👍",
  "❤️",
  "😂",
  "😮",
  "😢",
  "😡",
  "👎",
]);

const FACEBOOK_QUICK: readonly string[] = MESSENGER_REACTION_EMOJIS.slice(0, 6);

const MESSENGER_FALLBACK_NAMES: Readonly<Record<string, string>> = Object.freeze({
  "👍": "thumbs up",
  "❤️": "red heart",
  "😂": "face with tears of joy",
  "😮": "face with open mouth",
  "😢": "crying face",
  "😡": "enraged face",
  "👎": "thumbs down",
});

const MESSENGER_ENTRIES: readonly EmojiEntry[] = Object.freeze(
  MESSENGER_REACTION_EMOJIS.map(
    (char): EmojiEntry =>
      emojiEntry(char) ?? {
        char,
        name: MESSENGER_FALLBACK_NAMES[char] ?? char,
        keywords: [],
        group: "Smileys & Emotion",
      },
  ),
);

/** Quick reactions available for a source and palette. */
export function quickReactionsFor(
  source?: ChatSource | null,
  genZ = false,
  custom?: CustomEmojiPalette | null,
): readonly string[] {
  if (source === "facebook") return FACEBOOK_QUICK;
  return emojiPalette(genZ, custom).quick;
}

/**
 * Gallery sections for a source. Messenger offers only its mapped set;
 * everyone else gets the full catalog with Gen Z first, then the standard
 * groups. The Gen Z section stays at the top in both modes; `genZ` still
 * selects the quick-reaction palette.
 */
export function reactionEmojiGroups(
  source?: ChatSource | null,
  genZ = false,
  custom?: ReactionCustomPalette | null,
): readonly ReactionEmojiGroup[] {
  void genZ;
  if (source === "facebook") {
    return [
      {
        id: "facebook",
        label: "Messenger reactions",
        emoji: MESSENGER_REACTION_EMOJIS,
        entries: MESSENGER_ENTRIES,
      },
    ];
  }
  const groups: ReactionEmojiGroup[] = emojiSections(EMOJI_CATALOG).map(
    (section) => ({
      id: section.id,
      label: section.label,
      emoji: section.entries.map((entry) => entry.char),
      entries: section.entries,
    }),
  );
  const customSection = custom
    ? customEmojiSection(custom.palette, custom.label)
    : null;
  if (!customSection) return groups;
  return [
    {
      id: customSection.id,
      label: customSection.label,
      emoji: customSection.entries.map((entry) => entry.char),
      entries: customSection.entries,
    },
    ...groups,
  ];
}

/** Flat emoji list for a source and palette, in gallery order. */
export function reactionEmojisFor(
  source?: ChatSource | null,
  genZ = false,
  custom?: ReactionCustomPalette | null,
): readonly string[] {
  return reactionEmojiGroups(source, genZ, custom).flatMap((group) => group.emoji);
}

/** Every emoji entry a source can actually send, in gallery order. */
export function reactionCatalogEntries(
  source?: ChatSource | null,
): readonly EmojiEntry[] {
  if (source === "facebook") return MESSENGER_ENTRIES;
  return EMOJI_CATALOG;
}

/** Search inside the source's allowed emoji (Messenger searches its 7). */
export function searchReactionEmoji(
  source: ChatSource | null | undefined,
  query: string,
): readonly EmojiEntry[] {
  return searchEmoji(query, reactionCatalogEntries(source));
}

/** Whether the source restricts the gallery to a fixed mapped set. */
export function isRestrictedReactionSource(
  source?: ChatSource | null,
): boolean {
  return source === "facebook";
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

/**
 * Comparison key for reactions: removes only VS15/VS16 (text/emoji variation
 * selectors), so a legacy `❤` groups with `❤️`. Skin-tone modifiers are kept
 * because they render as distinct glyphs and are distinct reactions.
 */
export function reactionEmojiKey(emoji: string): string {
  return Array.from(emoji.trim())
    .filter((char) => {
      const cp = char.codePointAt(0) ?? 0;
      return cp !== 0xfe0e && cp !== 0xfe0f;
    })
    .join("");
}

/** Tolerant equality for stored reactions that differ only by variation selectors. */
export function sameReactionEmoji(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  if (!a || !b) return false;
  return a === b || reactionEmojiKey(a) === reactionEmojiKey(b);
}

/** How tapping an emoji in the gallery behaves for the current user. */
export function reactionChoice(
  reactions: readonly Reaction[],
  userId: string | null | undefined,
  emoji: string,
): ReactionChoice {
  const selected = sameReactionEmoji(ownReactionEmoji(reactions, userId), emoji);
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
