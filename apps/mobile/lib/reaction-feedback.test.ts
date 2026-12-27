import { describe, expect, it } from "vitest";
import type { Reaction } from "@ppipac/contracts";

import {
  latestOwnReaction,
  mergeReactionEcho,
  newReactionKeys,
  rollbackOwnReaction,
  shouldDropPendingBurst,
  shouldPulseOwnHeart,
} from "./reaction-feedback";

function reaction(emoji: string, sender_id: string, timestamp: string): Reaction {
  return { emoji, sender_id, timestamp };
}

describe("reaction feedback helpers", () => {
  it("picks the latest own reaction and ignores other senders", () => {
    const reactions = [
      reaction("👍", "u2", "2026-12-01T10:00:00.000Z"),
      reaction("❤️", "u1", "2026-12-01T10:01:00.000Z"),
      reaction("🔥", "u1", "2026-12-01T10:02:00.000Z"),
    ];
    expect(latestOwnReaction(reactions, "u1")?.emoji).toBe("🔥");
    expect(latestOwnReaction(reactions, "u3")).toBeNull();
    expect(latestOwnReaction(reactions, null)).toBeNull();
  });

  it("merges an echo without remounting a VS16-different chip", () => {
    const local = [
      reaction("❤️", "u1", "2026-12-01T10:00:00.000Z"),
      reaction("👍", "u2", "2026-12-01T10:00:00.000Z"),
    ];
    const server = [
      reaction("❤", "u1", "2026-12-01T10:00:00.000Z"),
      reaction("🔥", "u2", "2026-12-01T10:01:00.000Z"),
    ];
    const merged = mergeReactionEcho(local, server);
    expect(merged.map((item) => item.emoji)).toEqual(["❤️", "🔥"]);
    expect(merged[0]).toEqual({ ...server[0], emoji: "❤️" });
    expect(merged[0]!.emoji).toBe("❤️");
  });

  it("keeps the server snapshot authoritative for removals and replacements", () => {
    const local = [
      reaction("❤️", "u1", "2026-12-01T10:00:00.000Z"),
      reaction("😢", "u2", "2026-12-01T10:00:00.000Z"),
    ];
    const server = [
      reaction("❤", "u1", "2026-12-01T10:00:00.000Z"),
      reaction("😂", "u3", "2026-12-01T10:02:00.000Z"),
    ];
    expect(mergeReactionEcho(local, server).map((item) => item.emoji)).toEqual([
      "❤️",
      "😂",
    ]);
    expect(mergeReactionEcho(local, [])).toEqual([]);
  });

  it("detects only newly added emoji keys", () => {
    expect(
      [...newReactionKeys(["heart", "fire"], ["heart", "fire", "thumbs"])],
    ).toEqual(["thumbs"]);
    expect(
      [...newReactionKeys([], ["heart", "fire"])].sort(),
    ).toEqual(["fire", "heart"]);
    expect([...newReactionKeys(["heart"], ["heart"])]).toEqual([]);
    expect([...newReactionKeys(new Set(["fire"]), ["heart"])]).toEqual([
      "heart",
    ]);
  });

  it("rolls back only the user's own reaction and keeps realtime arrivals", () => {
    const confirmedOwn = reaction("❤", "u1", "2026-12-01T10:00:00.000Z");
    const current = [
      reaction("❤️", "u1", "2026-12-01T10:05:00.000Z"),
      reaction("🔥", "u2", "2026-12-01T10:02:00.000Z"),
    ];
    expect(rollbackOwnReaction(current, "u1", confirmedOwn)).toEqual([
      current[1],
      confirmedOwn,
    ]);
    expect(
      rollbackOwnReaction(current, "u1", null).map((item) => item.sender_id),
    ).toEqual(["u2"]);
  });

  it("pulses the bubble only on an absent→present own heart for the same row", () => {
    // First render / mount / recycled cell: no previous snapshot or new owner.
    expect(shouldPulseOwnHeart(null, "m1", true)).toBe(false);
    expect(
      shouldPulseOwnHeart({ owner: "m0", hearted: false }, "m1", true),
    ).toBe(false);
    // The actual user add.
    expect(
      shouldPulseOwnHeart({ owner: "m1", hearted: false }, "m1", true),
    ).toBe(true);
    // Echo/rerender after the heart already exists, or removal.
    expect(
      shouldPulseOwnHeart({ owner: "m1", hearted: true }, "m1", true),
    ).toBe(false);
    expect(
      shouldPulseOwnHeart({ owner: "m1", hearted: true }, "m1", false),
    ).toBe(false);
  });

  it("drops a stale pending burst on open or message switch, not on close", () => {
    // Closing keeps the armed burst for Sheet.onClosed to fire.
    expect(shouldDropPendingBurst("m1", null)).toBe(false);
    // Normal open after a closed sheet.
    expect(shouldDropPendingBurst(null, "m1")).toBe(true);
    // Reopening the same message after an interrupted close.
    expect(shouldDropPendingBurst(null, "m1")).toBe(true);
    // Switching directly to another message.
    expect(shouldDropPendingBurst("m1", "m2")).toBe(true);
    // Re-rendering the already open message keeps state.
    expect(shouldDropPendingBurst("m1", "m1")).toBe(false);
    expect(shouldDropPendingBurst(null, null)).toBe(false);
  });
});
