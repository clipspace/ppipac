/**
 * Per-message reaction toggle coordinator.
 *
 * A reaction tap must update the UI immediately, but network requests for the
 * same message can overlap (tap ❤ then 👍, or add then remove while the first
 * request is still in flight). Sending both requests in parallel lets a stale
 * rollback clobber the newer reaction. This machine serialises them per
 * message and coalesces whatever the user tapped while one is running into the
 * latest desired state.
 *
 * Pure: callers apply the returned optimistic reactions / steps / echo flags to
 * the query cache and call the API.
 */

import type { Reaction } from "@ppipac/contracts";

import { toggleReaction } from "./beta";
import { latestOwnReaction } from "./reaction-feedback";
import { sameReactionEmoji } from "./reaction-emoji";

export interface ReactionStep {
  kind: "react" | "unreact";
  /** Exact emoji to send: the tapped glyph or the stored glyph to remove. */
  emoji: string;
}

export interface ReactionBeginInput {
  messageId: string;
  userId: string;
  reactions: readonly Reaction[];
  emoji: string;
}

export interface ReactionBeginResult {
  /** Optimistic reaction list to show immediately. */
  optimistic: Reaction[];
  /** The tap removes the user's current reaction. */
  removing: boolean;
  /** Request to start now, or null when one is already in flight. */
  step: ReactionStep | null;
}

export type ReactionSettleOutcome =
  | { ok: true; reactions: readonly Reaction[] }
  | { ok: false };

export interface ReactionSettleResult {
  /** Apply the saved server reactions to the cache (no newer intent waits). */
  applyEcho: boolean;
  /** Restore the user's own reaction from before the optimistic change. */
  rollback: boolean;
  /** Show an error/unsupported notice for the failed final intent. */
  failed: boolean;
  /** The server-confirmed own reaction to restore on rollback. */
  rollbackOwn: Reaction | null;
  /** Next request to run (a newer intent was queued while this one ran). */
  next: ReactionStep | null;
}

interface Entry {
  userId: string;
  confirmedOwn: Reaction | null;
  /** Latest desired own reaction; undefined means "nothing queued". */
  desired: string | null | undefined;
  inFlight: boolean;
}

export class ReactionToggleMachine {
  private readonly entries = new Map<string, Entry>();

  begin(input: ReactionBeginInput): ReactionBeginResult {
    const { messageId, userId, reactions, emoji } = input;
    const own = latestOwnReaction(reactions, userId);
    const removing = Boolean(own && sameReactionEmoji(own.emoji, emoji));
    const desired = removing ? null : emoji;

    let entry = this.entries.get(messageId);
    if (!entry) {
      entry = {
        userId,
        confirmedOwn: own,
        desired: undefined,
        inFlight: false,
      };
      this.entries.set(messageId, entry);
    }
    entry.userId = userId;
    entry.desired = desired;

    const optimistic = toggleReaction([...reactions], emoji, userId);
    if (entry.inFlight) {
      return { optimistic, removing, step: null };
    }
    return { optimistic, removing, step: this.takeNext(messageId, entry) };
  }

  settle(messageId: string, outcome: ReactionSettleOutcome): ReactionSettleResult {
    const entry = this.entries.get(messageId);
    if (!entry) {
      return {
        applyEcho: false,
        rollback: false,
        failed: false,
        rollbackOwn: null,
        next: null,
      };
    }
    entry.inFlight = false;

    if (outcome.ok) {
      entry.confirmedOwn = latestOwnReaction(outcome.reactions, entry.userId);
      if (entry.desired !== undefined) {
        const next = this.takeNext(messageId, entry);
        return {
          applyEcho: false,
          rollback: false,
          failed: false,
          rollbackOwn: null,
          next,
        };
      }
      this.entries.delete(messageId);
      return {
        applyEcho: true,
        rollback: false,
        failed: false,
        rollbackOwn: null,
        next: null,
      };
    }

    if (entry.desired !== undefined) {
      // A newer tap superseded the failed request. If it still differs from
      // what the server has, send it; if it happens to match the confirmed
      // state the local optimistic UI is already right, so report nothing.
      const next = this.takeNext(messageId, entry);
      return {
        applyEcho: false,
        rollback: false,
        failed: false,
        rollbackOwn: null,
        next,
      };
    }

    const rollbackOwn = entry.confirmedOwn;
    this.entries.delete(messageId);
    return {
      applyEcho: false,
      rollback: true,
      failed: true,
      rollbackOwn,
      next: null,
    };
  }

  /** Queue is idle for this message (no request or intent left). */
  idle(messageId: string): boolean {
    return !this.entries.has(messageId);
  }

  private takeNext(messageId: string, entry: Entry): ReactionStep | null {
    while (entry.desired !== undefined) {
      const target = entry.desired;
      entry.desired = undefined;
      if (target === null) {
        if (!entry.confirmedOwn) continue;
        entry.inFlight = true;
        return { kind: "unreact", emoji: entry.confirmedOwn.emoji };
      }
      if (
        entry.confirmedOwn &&
        sameReactionEmoji(entry.confirmedOwn.emoji, target)
      ) {
        continue;
      }
      entry.inFlight = true;
      return { kind: "react", emoji: target };
    }
    if (!entry.inFlight) this.entries.delete(messageId);
    return null;
  }
}
