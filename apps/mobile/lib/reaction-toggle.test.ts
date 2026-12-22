import { describe, expect, it } from "vitest";
import type { Reaction } from "@ppipac/contracts";

import { ReactionToggleMachine } from "./reaction-toggle";
import { rollbackOwnReaction } from "./reaction-feedback";

function reaction(emoji: string, sender_id: string, timestamp: string): Reaction {
  return { emoji, sender_id, timestamp };
}

describe("reaction toggle machine", () => {
  it("serialises a quick add-then-remove and removes the saved stored glyph", () => {
    const machine = new ReactionToggleMachine();
    const first = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [],
      emoji: "❤️",
    });
    expect(first.removing).toBe(false);
    expect(first.optimistic.map((item) => item.emoji)).toEqual(["❤️"]);
    expect(first.step).toEqual({ kind: "react", emoji: "❤️" });

    const second = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: first.optimistic,
      emoji: "❤️",
    });
    expect(second.removing).toBe(true);
    expect(second.optimistic).toEqual([]);
    expect(second.step).toBeNull();
    expect(machine.idle("m1")).toBe(false);

    const afterFirst = machine.settle("m1", {
      ok: true,
      reactions: [reaction("❤", "u1", "2026-12-01T10:00:00.000Z")],
    });
    expect(afterFirst.applyEcho).toBe(false);
    expect(afterFirst.rollback).toBe(false);
    expect(afterFirst.next).toEqual({ kind: "unreact", emoji: "❤" });

    const afterSecond = machine.settle("m1", { ok: true, reactions: [] });
    expect(afterSecond).toMatchObject({
      applyEcho: true,
      rollback: false,
      failed: false,
      next: null,
    });
    expect(machine.idle("m1")).toBe(true);
  });

  it("coalesces two rapid like taps into one request while allowing another message", () => {
    const machine = new ReactionToggleMachine();
    const one = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [reaction("❤️", "u1", "2026-12-01T10:00:00.000Z")],
      emoji: "❤️",
    });
    expect(one.step).toEqual({ kind: "unreact", emoji: "❤️" });

    const repeat = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [],
      emoji: "❤️",
    });
    expect(repeat.removing).toBe(false);
    expect(repeat.step).toBeNull();

    const other = machine.begin({
      messageId: "m2",
      userId: "u1",
      reactions: [],
      emoji: "🔥",
    });
    expect(other.step).toEqual({ kind: "react", emoji: "🔥" });

    const done = machine.settle("m1", { ok: true, reactions: [] });
    expect(done.applyEcho).toBe(false);
    expect(done.next).toEqual({ kind: "react", emoji: "❤️" });

    const final = machine.settle("m1", {
      ok: true,
      reactions: [reaction("❤", "u1", "2026-12-01T10:03:00.000Z")],
    });
    expect(final.applyEcho).toBe(true);
    expect(machine.idle("m1")).toBe(true);
    expect(machine.idle("m2")).toBe(false);
  });

  it("supersedes a failed request with the queued intent instead of rolling back", () => {
    const machine = new ReactionToggleMachine();
    const first = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [],
      emoji: "❤️",
    });
    expect(first.step).toEqual({ kind: "react", emoji: "❤️" });
    const queued = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: first.optimistic,
      emoji: "🔥",
    });
    expect(queued.step).toBeNull();

    const failedFirst = machine.settle("m1", { ok: false });
    expect(failedFirst).toMatchObject({
      applyEcho: false,
      rollback: false,
      failed: false,
      next: { kind: "react", emoji: "🔥" },
    });

    const failedSecond = machine.settle("m1", { ok: false });
    expect(failedSecond).toMatchObject({
      applyEcho: false,
      rollback: true,
      failed: true,
      rollbackOwn: null,
      next: null,
    });
    expect(machine.idle("m1")).toBe(true);
  });

  it("treats a failed add cancelled by a queued remove as already settled", () => {
    const machine = new ReactionToggleMachine();
    const add = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [],
      emoji: "❤️",
    });
    machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: add.optimistic,
      emoji: "❤️",
    });
    const result = machine.settle("m1", { ok: false });
    expect(result).toMatchObject({
      applyEcho: false,
      rollback: false,
      failed: false,
      next: null,
    });
    expect(machine.idle("m1")).toBe(true);
  });

  it("rolls back a failed replacement to the previously confirmed own reaction", () => {
    const machine = new ReactionToggleMachine();
    const original = reaction("❤", "u1", "2026-12-01T10:00:00.000Z");
    const first = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [original],
      emoji: "👍",
    });
    expect(first.removing).toBe(false);
    expect(first.step).toEqual({ kind: "react", emoji: "👍" });

    const failed = machine.settle("m1", { ok: false });
    expect(failed.rollback).toBe(true);
    expect(failed.failed).toBe(true);
    expect(failed.rollbackOwn).toEqual(original);

    const current = [
      reaction("👍", "u1", "2026-12-01T10:01:00.000Z"),
      reaction("🔥", "u2", "2026-12-01T10:00:30.000Z"),
    ];
    expect(
      rollbackOwnReaction(current, "u1", failed.rollbackOwn).map(
        (item) => item.emoji,
      ),
    ).toEqual(["🔥", "❤"]);
  });

  it("skips a no-op intent when the failed request leaves the server at the desired state", () => {
    const machine = new ReactionToggleMachine();
    const own = reaction("❤", "u1", "2026-12-01T10:00:00.000Z");
    const remove = machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [own],
      emoji: "❤️",
    });
    expect(remove.step).toEqual({ kind: "unreact", emoji: "❤" });
    machine.begin({
      messageId: "m1",
      userId: "u1",
      reactions: [],
      emoji: "❤️",
    });
    const result = machine.settle("m1", { ok: false });
    expect(result).toMatchObject({
      applyEcho: false,
      rollback: false,
      failed: false,
      next: null,
    });
    expect(machine.idle("m1")).toBe(true);
  });
});
