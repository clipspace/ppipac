/**
 * Pure helpers for reaction feedback: merging optimistic/echo rows, working out
 * which chips are genuinely new, restoring a failed own reaction and laying
 * out the chip band under a bubble.
 *
 * Kept free of React Native imports so the row animation and the optimistic
 * queue can be unit tested.
 */

import type { Reaction } from "@ppipac/contracts";
import { reactionEmojiKey } from "./reaction-emoji";

/** How far a reaction chip hangs over the bubble's bottom edge, in dp. */
export const REACTION_CHIP_OVERLAP = 12;

/** The user's newest own reaction in a raw reaction list. */
export function latestOwnReaction(
  reactions: readonly Reaction[],
  userId?: string | null,
): Reaction | null {
  if (!userId) return null;
  let latest: Reaction | null = null;
  for (const reaction of reactions) {
    if (reaction.sender_id !== userId) continue;
    if (!latest || reaction.timestamp >= latest.timestamp) latest = reaction;
  }
  return latest;
}

/**
 * Keep the local glyph when a server echo only differs by VS15/VS16 for the
 * same sender and emoji key. Without this an optimistic `❤️` re-renders as
 * the stored `❤` as soon as the HTTP/WS echo arrives, remounting the chip.
 * Everything else in the server snapshot stays authoritative.
 */
export function mergeReactionEcho(
  local: readonly Reaction[],
  server: readonly Reaction[],
): Reaction[] {
  const localGlyphs = new Map<string, string>();
  for (const reaction of local) {
    const key = `${reaction.sender_id}\u0000${reactionEmojiKey(reaction.emoji)}`;
    if (!localGlyphs.has(key)) localGlyphs.set(key, reaction.emoji);
  }
  return server.map((reaction) => {
    const key = `${reaction.sender_id}\u0000${reactionEmojiKey(reaction.emoji)}`;
    const glyph = localGlyphs.get(key);
    return glyph !== undefined && glyph !== reaction.emoji
      ? { ...reaction, emoji: glyph }
      : reaction;
  });
}

/** Emoji keys that exist in `current` but not in `previous`. */
export function newReactionKeys(
  previous: Iterable<string>,
  current: Iterable<string>,
): ReadonlySet<string> {
  const before = previous instanceof Set ? previous : new Set(previous);
  const added = new Set<string>();
  for (const key of current) {
    if (!before.has(key)) added.add(key);
  }
  return added;
}

/**
 * Whether the own-heart state just changed from absent to present for the same
 * row. A mount, a recycled cell (different owner) or a server echo that lands
 * after the optimistic heart already exists must not pulse the bubble again.
 */
export function shouldPulseOwnHeart(
  previous: { owner: string; hearted: boolean } | null,
  owner: string,
  hearted: boolean,
): boolean {
  return Boolean(
    previous &&
      previous.owner === owner &&
      !previous.hearted &&
      hearted,
  );
}

/**
 * Restore only the current user's reaction after a failed request, keeping
 * other people's reactions that may have arrived over realtime meanwhile.
 */
export function rollbackOwnReaction(
  current: readonly Reaction[],
  userId: string,
  confirmedOwn: Reaction | null,
): Reaction[] {
  const others = current.filter((reaction) => reaction.sender_id !== userId);
  return confirmedOwn ? [...others, confirmedOwn] : others;
}

export interface ReactionBandLayout {
  /** Full chip-row height, including the part that hangs over the bubble. */
  height: number;
  /** Negative marginTop pulling the row up over the bubble edge. */
  overlap: number;
}

/**
 * The animated chip band takes the measured chip-row height, and pulls itself
 * up by the overlap only while it has chips. A zero/NaN measurement collapses
 * to the resting zero layout.
 */
export function reactionBandLayout(measuredHeight: number): ReactionBandLayout {
  const height =
    Number.isFinite(measuredHeight) && measuredHeight > 0 ? measuredHeight : 0;
  return {
    height,
    overlap: Math.min(REACTION_CHIP_OVERLAP, height),
  };
}
