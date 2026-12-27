import { describe, expect, it } from "vitest";

import { reactionPeople } from "./reaction-people";

function reaction(emoji: string, sender_id: string, timestamp: string) {
  return { emoji, sender_id, timestamp };
}

describe("reactionPeople", () => {
  it("returns no groups for an empty reaction list", () => {
    expect(reactionPeople([])).toEqual([]);
  });

  it("groups by emoji key and keeps chip order with first stored glyph", () => {
    const groups = reactionPeople(
      [
        reaction("👍", "u1", "2026-12-01T10:00:00.000Z"),
        reaction("👍🏽", "u2", "2026-12-01T10:01:00.000Z"),
        reaction("❤", "u3", "2026-12-01T10:02:00.000Z"),
        reaction("❤️", "u4", "2026-12-01T10:03:00.000Z"),
        reaction("👍🏽", "u5", "2026-12-01T10:04:00.000Z"),
      ],
      {
        names: {
          u1: "Ada",
          u2: "Bob",
          u3: "Cy",
          u4: "Dee",
          u5: "Eve",
        },
      },
    );
    expect(
      groups.map((group) => ({
        emoji: group.emoji,
        key: group.key,
        count: group.count,
        ids: group.reactors.map((reactor) => reactor.id),
      })),
    ).toEqual([
      { emoji: "👍", key: "👍", count: 1, ids: ["u1"] },
      { emoji: "👍🏽", key: "👍🏽", count: 2, ids: ["u2", "u5"] },
      { emoji: "❤", key: "❤", count: 2, ids: ["u3", "u4"] },
    ]);
    expect(groups[0]?.reactors[0]).toEqual({
      id: "u1",
      label: "Ada",
      isSelf: false,
    });
  });

  it("dedupes legacy duplicates by keeping each sender's newest reaction", () => {
    const groups = reactionPeople(
      [
        reaction("👍", "u1", "2026-12-01T10:00:00.000Z"),
        reaction("🔥", "u1", "2026-12-01T10:01:00.000Z"),
        // Same timestamp: the later row wins, like groupReactions.
        reaction("🔥", "u2", "2026-12-01T10:02:00.000Z"),
        reaction("😂", "u2", "2026-12-01T10:02:00.000Z"),
      ],
      { names: { u1: "Ada", u2: "Bob" } },
    );
    expect(groups.map((group) => [group.emoji, group.count])).toEqual([
      ["🔥", 1],
      ["😂", 1],
    ]);
    expect(groups[0]?.reactors).toEqual([
      { id: "u1", label: "Ada", isSelf: false },
    ]);
    expect(groups[1]?.reactors).toEqual([
      { id: "u2", label: "Bob", isSelf: false },
    ]);
  });

  it("lists the signed-in user first and labels them You", () => {
    const groups = reactionPeople(
      [
        reaction("❤️", "u1", "2026-12-01T10:00:00.000Z"),
        reaction("❤️", "me", "2026-12-01T10:05:00.000Z"),
        reaction("❤️", "u2", "2026-12-01T09:00:00.000Z"),
      ],
      { userId: "me", names: { me: "Server Name", u1: "Ada", u2: "Bob" } },
    );
    expect(groups[0]?.reactors).toEqual([
      { id: "me", label: "You", isSelf: true },
      { id: "u2", label: "Bob", isSelf: false },
      { id: "u1", label: "Ada", isSelf: false },
    ]);
    expect(
      reactionPeople([reaction("❤️", "me", "2026-12-01T10:05:00.000Z")], {
        userId: "me",
        youLabel: "Ty",
      })[0]?.reactors[0],
    ).toEqual({ id: "me", label: "Ty", isSelf: true });
  });

  it("resolves names, phones, phone JIDs and unknown fallbacks without raw ids", () => {
    const groups = reactionPeople(
      [
        reaction("🔥", "named@s.whatsapp.net", "2026-12-01T10:00:00.000Z"),
        reaction("🔥", "28183659290703@lid", "2026-12-01T10:01:00.000Z"),
        reaction("🔥", "420777123456@s.whatsapp.net", "2026-12-01T10:02:00.000Z"),
        reaction("🔥", "phone@s.whatsapp.net", "2026-12-01T10:03:00.000Z"),
        reaction("🔥", "999", "2026-12-01T10:04:00.000Z"),
      ],
      {
        names: new Map([["named@s.whatsapp.net", "Ada"]]),
        phones: new Map([["phone@s.whatsapp.net", "+420 777 000 111"]]),
      },
    );
    const reactors = groups[0]?.reactors ?? [];
    expect(reactors.map((reactor) => reactor.label)).toEqual([
      "Ada",
      "Someone",
      "+420 777 123 456",
      "+420 777 000 111",
      "Someone",
    ]);
    expect(reactors.map((reactor) => reactor.label).join(" ")).not.toContain(
      "28183659290703",
    );
    expect(reactors.map((reactor) => reactor.label).join(" ")).not.toContain(
      "999",
    );
    expect(
      reactionPeople(
        [reaction("🔥", "28183659290703@lid", "2026-12-01T10:01:00.000Z")],
        { unknownLabel: "Někdo" },
      )[0]?.reactors[0]?.label,
    ).toBe("Někdo");
  });

  it("is deterministic for equal timestamps and different id shapes", () => {
    const input = [
      reaction("🔥", "b", "2026-12-01T10:00:00.000Z"),
      reaction("🔥", "a", "2026-12-01T10:00:00.000Z"),
      reaction("🔥", "c", "not-a-date"),
    ];
    const labels = (ids: string[]) =>
      reactionPeople(input, {
        names: { a: "A", b: "B", c: "C" },
      }).flatMap((group) => group.reactors.map((reactor) => reactor.id));
    expect(labels([])).toEqual(["a", "b", "c"]);
    expect(
      reactionPeople([...input].reverse(), {
        names: { a: "A", b: "B", c: "C" },
      }).flatMap((group) => group.reactors.map((reactor) => reactor.id)),
    ).toEqual(["a", "b", "c"]);
  });
});
