/**
 * Reaction picker data and helpers.
 *
 * The "+" beside the quick reactions opens a gallery of standard emoji rather
 * than a free-text field, so the emoji list lives here as plain data. Keeping
 * the selection and capability rules here too means the sheet only renders
 * what a source can actually send.
 */

import type { Reaction } from "@ppipac/contracts";

import type { Capabilities, ChatSource } from "./types";

export interface ReactionEmojiGroup {
  id: string;
  label: string;
  emoji: readonly string[];
}

/** The six reactions offered right under the message preview. */
export const QUICK_REACTIONS: readonly string[] = [
  "👍",
  "❤️",
  "😂",
  "🎉",
  "👀",
  "🙏",
];

/**
 * Messenger only accepts its seven mapped reactions. Instagram accepts any
 * emoji (its bridge turns the heart into `like` and the rest into
 * `emoji_picker`), so only Facebook gets a restricted set here.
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

/** Standard emoji, grouped like the system keyboard's categories. */
export const REACTION_EMOJI_GROUPS: readonly ReactionEmojiGroup[] = [
  {
    id: "smileys",
    label: "Smileys & people",
    emoji: [
      "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂",
      "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩",
      "😘", "😋", "😛", "😜", "🤪", "🤨", "🧐", "🤓",
      "😎", "🤗", "🤭", "🤔", "😐", "😑", "😶", "😏",
      "😒", "🙄", "😬", "😌", "😔", "😪", "🤤", "😴",
      "😷", "🤒", "🤕", "🤢", "🥵", "🥶", "😳", "🥺",
      "😢", "😭", "😤", "😡", "😠", "🤬", "😱", "😨",
      "😰", "😥", "😓", "🤯", "🥳", "🫠", "😈", "👻",
      "💀", "🤖", "🎃",
    ],
  },
  {
    id: "gestures",
    label: "Gestures & hearts",
    emoji: [
      "❤️", "🧡", "💛", "💚", "💙", "💜", "🖤", "🤍",
      "🤎", "💔", "❤️‍🔥", "💕", "💞", "💓", "💗", "💖",
      "💘", "💝", "👍", "👎", "👌", "👏", "🙌", "🤝",
      "🙏", "💪", "👀", "👋", "🤚", "✋", "✌️", "🤞",
      "🤟", "🤘", "👈", "👉", "👆", "👇", "☝️", "🫶",
    ],
  },
  {
    id: "nature",
    label: "Animals & nature",
    emoji: [
      "🐶", "🐱", "🐭", "🐹", "🐰", "🦊", "🐻", "🐼",
      "🐨", "🐯", "🦁", "🐮", "🐷", "🐸", "🐵", "🙈",
      "🙉", "🙊", "🐔", "🐧", "🐦", "🦄", "🐝", "🦋",
      "🐢", "🐬", "🐳", "🐙", "🌸", "🌹", "🌻", "🌞",
      "🌈", "🌙", "⭐", "✨", "🔥", "💧", "❄️",
    ],
  },
  {
    id: "food",
    label: "Food & drink",
    emoji: [
      "🍎", "🍊", "🍋", "🍌", "🍉", "🍇", "🍓", "🍒",
      "🍑", "🍍", "🥑", "🍅", "🥕", "🌽", "🍞", "🧀",
      "🍕", "🍔", "🍟", "🍿", "🍩", "🍪", "🎂", "🍰",
      "🍫", "🍬", "☕", "🍵", "🍺", "🍻", "🥂", "🍷",
    ],
  },
  {
    id: "activities",
    label: "Activities",
    emoji: [
      "⚽", "🏀", "🏈", "⚾", "🎾", "🏐", "🏓", "🏸",
      "🥊", "🎯", "🎮", "🕹️", "🎲", "🎸", "🎵", "🎶",
      "🎤", "🎧", "🎬", "🎨", "📸", "🏆", "🥇", "🎉",
      "🎊", "🎁", "🎈", "🎄",
    ],
  },
  {
    id: "travel",
    label: "Travel & places",
    emoji: [
      "🚗", "🚕", "🚙", "🚌", "🚑", "🚒", "🚓", "🏎️",
      "🚲", "✈️", "🚀", "🚁", "⛵", "🏖️", "🏔️", "🌋",
      "🏠", "🏢", "🏥", "🏫", "🗼", "🗽", "🌍", "🌎",
      "🌏", "🌅", "🌄", "🌇", "🌃", "🌆",
    ],
  },
  {
    id: "objects",
    label: "Objects & symbols",
    emoji: [
      "⌚", "📱", "💻", "🖥️", "⌨️", "📷", "🎥", "📺",
      "📻", "🔋", "💡", "🔦", "📚", "📖", "✏️", "📝",
      "📌", "📎", "🔒", "🔑", "🔨", "🛠️", "⚙️", "🔗",
      "📦", "✉️", "💬", "✅", "❌", "❗", "❓", "⚠️",
      "♻️", "🆗", "🔔", "💯",
    ],
  },
];

/** Quick reactions available for a source. */
export function quickReactionsFor(source?: ChatSource | null): readonly string[] {
  if (source === "facebook") return FACEBOOK_REACTIONS.slice(0, 6);
  return QUICK_REACTIONS;
}

/** Gallery sections for a source; Messenger offers only its supported set. */
export function reactionEmojiGroups(
  source?: ChatSource | null,
): readonly ReactionEmojiGroup[] {
  if (source === "facebook") {
    return [{ id: "facebook", label: "Messenger reactions", emoji: FACEBOOK_REACTIONS }];
  }
  return REACTION_EMOJI_GROUPS;
}

/** Flat emoji list for a source, in gallery order. */
export function reactionEmojisFor(source?: ChatSource | null): readonly string[] {
  return reactionEmojiGroups(source).flatMap((group) => group.emoji);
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
