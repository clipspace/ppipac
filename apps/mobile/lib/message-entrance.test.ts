import { describe, expect, it } from "vitest";

import {
  createEntranceState,
  isLocalSend,
  MESSAGE_ENTRANCE_CLEAR_MS,
  MESSAGE_ENTRANCE_MS,
  MESSAGE_SEND_ENTRANCE_MS,
  planMessageEntrance,
  type EntranceMessage,
} from "./message-entrance";
import { FRESH_WINDOW_MS } from "./message-fresh";

const NOW = new Date("2026-12-18T10:00:00.000Z").getTime();
const stamp = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

function message(
  id: string,
  offsetMs: number,
  direction: "incoming" | "outgoing" = "incoming",
): EntranceMessage {
  return { id, timestamp: stamp(offsetMs), direction };
}

describe("planMessageEntrance", () => {
  it("pins the entrance timing inside the requested window", () => {
    expect(MESSAGE_ENTRANCE_MS).toBeGreaterThanOrEqual(180);
    expect(MESSAGE_ENTRANCE_MS).toBeLessThanOrEqual(220);
    expect(MESSAGE_ENTRANCE_CLEAR_MS).toBeGreaterThan(MESSAGE_ENTRANCE_MS);
  });

  it("treats the first non-empty snapshot as a baseline", () => {
    const first = planMessageEntrance(
      createEntranceState(),
      [message("old", -10_000), message("recent", -100)],
      NOW,
    );
    expect([...first.animate]).toEqual([]);
    expect(first.state.primed).toBe(true);
    expect(first.state.seen.has("old")).toBe(true);
    expect(first.state.seen.has("recent")).toBe(true);
  });

  it("animates only the newly added fresh message", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const next = planMessageEntrance(
      base.state,
      [message("new", 0), message("a", -10_000)],
      NOW,
    );
    expect([...next.animate]).toEqual(["new"]);
  });

  it("does not replay on a re-render with the same ids", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const added = planMessageEntrance(
      base.state,
      [message("new", 0), message("a", -10_000)],
      NOW,
    );
    const again = planMessageEntrance(
      added.state,
      [message("new", 0), message("a", -10_000)],
      NOW + 50,
    );
    expect(again.animate.size).toBe(0);
  });

  it("keeps older-page merges silent even when their stamps look recent", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("newest", -100)],
      NOW,
    );
    const older = planMessageEntrance(
      base.state,
      [message("newest", -100), message("older-page", -500)],
      NOW,
    );
    expect(older.animate.size).toBe(0);
    expect(older.state.seen.has("older-page")).toBe(true);
  });

  it("never animates an old unseen message outside the fresh window", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const stale = planMessageEntrance(
      base.state,
      [
        message("stale", -(FRESH_WINDOW_MS + 5_000)),
        message("a", -10_000),
      ],
      NOW,
    );
    expect(stale.animate.size).toBe(0);
  });

  it("animates an optimistic send right away", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const sent = planMessageEntrance(
      base.state,
      [message("local:1:42", 0, "outgoing"), message("a", -10_000)],
      NOW,
    );
    expect([...sent.animate]).toEqual(["local:1:42"]);
  });

  it("does not re-animate the saved server id that replaces an optimistic one", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const optimistic = planMessageEntrance(
      base.state,
      [message("local:1:42", 0, "outgoing"), message("a", -10_000)],
      NOW,
    );
    const saved = planMessageEntrance(
      optimistic.state,
      [message("server-1", 50, "outgoing"), message("a", -10_000)],
      NOW + 50,
    );
    expect(saved.animate.size).toBe(0);
    expect(saved.state.seen.has("server-1")).toBe(true);
  });

  it("still animates a genuinely new incoming message next to a replaced optimistic id", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const optimistic = planMessageEntrance(
      base.state,
      [message("local:1:42", 0, "outgoing"), message("a", -10_000)],
      NOW,
    );
    const next = planMessageEntrance(
      optimistic.state,
      [
        message("server-1", 50, "outgoing"),
        message("incoming-1", 50, "incoming"),
        message("a", -10_000),
      ],
      NOW + 50,
    );
    expect([...next.animate]).toEqual(["incoming-1"]);
  });

  it("keeps its memory across a transient empty snapshot", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const empty = planMessageEntrance(base.state, [], NOW);
    expect(empty.state).toBe(base.state);
    const back = planMessageEntrance(
      empty.state,
      [message("a", -10_000)],
      NOW,
    );
    expect(back.animate.size).toBe(0);
  });

  it("starts fresh after a chat change resets the state", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    planMessageEntrance(
      base.state,
      [message("local:1:42", 0, "outgoing"), message("a", -10_000)],
      NOW,
    );
    const reset = planMessageEntrance(
      createEntranceState(),
      [message("live", 0)],
      NOW,
    );
    expect(reset.animate.size).toBe(0);
  });
});

describe("stable keys and outgoing send entrance", () => {
  it("keeps the outgoing send animation inside 260–320 ms", () => {
    expect(MESSAGE_SEND_ENTRANCE_MS).toBeGreaterThanOrEqual(260);
    expect(MESSAGE_SEND_ENTRANCE_MS).toBeLessThanOrEqual(320);
    expect(MESSAGE_ENTRANCE_CLEAR_MS).toBeGreaterThan(MESSAGE_SEND_ENTRANCE_MS);
  });

  it("does not replay the send when the optimistic row gains its server id", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const optimistic = planMessageEntrance(base.state, [
      { id: "local:1:2", client_id: "cid-1", timestamp: stamp(0), direction: "outgoing" },
      message("a", -10_000),
    ], NOW);
    expect([...optimistic.animate]).toEqual(["cid-1"]);
    const saved = planMessageEntrance(optimistic.state, [
      { id: "server-1", client_id: "cid-1", timestamp: stamp(20), direction: "outgoing" },
      message("a", -10_000),
    ], NOW + 20);
    expect(saved.animate.size).toBe(0);
    expect(saved.state.seen.has("cid-1")).toBe(true);
  });

  it("suppresses the saved echo when an old server drops the client_id", () => {
    const base = planMessageEntrance(
      createEntranceState(),
      [message("a", -10_000)],
      NOW,
    );
    const optimistic = planMessageEntrance(base.state, [
      { id: "local:1:2", client_id: "cid-1", timestamp: stamp(0), direction: "outgoing" },
      message("a", -10_000),
    ], NOW);
    const saved = planMessageEntrance(optimistic.state, [
      message("server-1", 20, "outgoing"),
      message("a", -10_000),
    ], NOW + 20);
    expect(saved.animate.size).toBe(0);
  });
});

describe("isLocalSend", () => {
  it("uses the send entrance for an outgoing message with a client_id", () => {
    expect(
      isLocalSend({
        direction: "outgoing",
        client_id: "cid-1",
      }),
    ).toBe(true);
  });

  it("keeps the arrival entrance for an outgoing echo without a client_id", () => {
    expect(isLocalSend({ direction: "outgoing" })).toBe(false);
    expect(isLocalSend({ direction: "outgoing", client_id: null })).toBe(false);
    expect(isLocalSend({ direction: "outgoing", client_id: "" })).toBe(false);
    expect(isLocalSend({ direction: "outgoing", client_id: "   " })).toBe(false);
  });

  it("never uses the send entrance for incoming messages", () => {
    expect(isLocalSend({ direction: "incoming", client_id: "cid-1" })).toBe(false);
    expect(isLocalSend({ client_id: "cid-1" })).toBe(false);
  });
});
