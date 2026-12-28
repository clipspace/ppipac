//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  buildMentionIndex,
  composerOwner,
  draftClientIds,
  draftSeed,
  insertMentionText,
  isStaleDraftEcho,
  mentionAllMatches,
  mentionRows,
  queryMentionParticipants,
  restoredDraft,
  sendText,
  STALE_DRAFT_ECHO_MS,
  storedDraft,
  type DraftSeedInput,
  type MentionContact,
  type MentionParticipant,
  type SentEchoGuard,
} from "./composer-draft";

/** A freshly mounted composer in chat 1, the store still empty. */
const mounted: DraftSeedInput = {
  owner: "chat:1",
  draft: "",
  text: "",
  touched: false,
  seededOwner: null,
};

describe("draft seeding", () => {
  it("fills an untouched, empty field with the restored draft", () => {
    expect(draftSeed({ ...mounted, draft: "ahoj " })).toBe("ahoj ");
  });

  it("seeds a draft that arrives late, before the first keystroke", () => {
    // The store loads asynchronously: the field was seeded with "" on mount.
    expect(
      draftSeed({
        ...mounted,
        draft: "line one\nline two",
        text: "",
        seededOwner: "chat:1",
      }),
    ).toBe("line one\nline two");
  });

  it("never reseeds after the first keystroke", () => {
    expect(
      draftSeed({
        owner: "chat:1",
        // The store reports the trimmed draft while the field holds the space.
        draft: "ahoj",
        text: "ahoj ",
        touched: true,
        seededOwner: "chat:1",
      }),
    ).toBeNull();
  });

  it("leaves typed text alone when a stale draft arrives", () => {
    // Type "ahoj " → the parent re-renders with a stale draft "ahoj".
    const afterTyping = { ...mounted, text: "ahoj " };
    const stale = { ...afterTyping, draft: "ahoj", touched: true, seededOwner: "chat:1" };
    expect(draftSeed(stale)).toBeNull();
    // Nothing reseeds even when the field still counts as untouched, because
    // it already has content.
    expect(
      draftSeed({ ...afterTyping, draft: "", seededOwner: "chat:1" }),
    ).toBeNull();
  });

  it("reseeds when the owner changes, even over typed text", () => {
    expect(
      draftSeed({
        owner: "chat:2",
        draft: "jiný koncept",
        text: "ahoj ",
        touched: true,
        seededOwner: "chat:1",
      }),
    ).toBe("jiný koncept");
  });

  it("clears the field when the new owner has no draft", () => {
    expect(
      draftSeed({
        owner: "edit:42",
        draft: "",
        text: "ahoj ",
        touched: true,
        seededOwner: "chat:1",
      }),
    ).toBe("");
  });

  it("names one owner per chat and per edit target", () => {
    expect(composerOwner("abc", null)).toBe("chat:abc");
    expect(composerOwner("abc", { id: "m1" })).toBe("edit:m1");
    expect(composerOwner("abc", { id: "m1" })).not.toBe(
      composerOwner("abc", null),
    );
  });
});

describe("draft persistence", () => {
  it("round-trips a trailing space and newlines untouched", () => {
    for (const text of ["ahoj ", "ahoj  ", "první\n", "a\nb\n", "\n", " "]) {
      expect(restoredDraft(storedDraft(text))).toBe(text);
    }
  });

  it("stores an emptied field as nothing, not as a space", () => {
    expect(storedDraft("")).toBeNull();
    expect(restoredDraft(storedDraft(""))).toBe("");
    expect(restoredDraft(undefined)).toBe("");
  });

  it("keeps a draft that is only whitespace, because the user typed it", () => {
    expect(storedDraft(" ")).toBe(" ");
  });
});

describe("stale send echo filtering", () => {
  const guard: SentEchoGuard = { text: "ahoj", at: 1_000 };

  it("ignores the just-sent text arriving back within the window", () => {
    expect(isStaleDraftEcho("ahoj", guard, 1_000)).toBe(true);
    expect(isStaleDraftEcho("ahoj", guard, 1_000 + STALE_DRAFT_ECHO_MS)).toBe(
      true,
    );
  });

  it("accepts any genuinely different text immediately", () => {
    expect(isStaleDraftEcho("ahoj ", guard, 1_050)).toBe(false);
    expect(isStaleDraftEcho("neco", guard, 1_050)).toBe(false);
    expect(isStaleDraftEcho("", guard, 1_050)).toBe(false);
  });

  it("accepts the same text again after the window as a real retype", () => {
    expect(
      isStaleDraftEcho("ahoj", guard, 1_000 + STALE_DRAFT_ECHO_MS + 1),
    ).toBe(false);
  });

  it("has nothing to filter without a guard", () => {
    expect(isStaleDraftEcho("ahoj", null, 1_000)).toBe(false);
    expect(isStaleDraftEcho("", { text: "", at: 1_000 }, 1_000)).toBe(false);
    // A clock that went backwards must not freeze the guard forever.
    expect(isStaleDraftEcho("ahoj", guard, 900)).toBe(false);
  });
});

describe("draft client ids", () => {
  const counter = () => {
    let next = 0;
    return () => `id-${++next}`;
  };

  it("reuses the same ids on a repeated submit of the same draft", () => {
    const makeId = counter();
    const first = draftClientIds(1, null, makeId);
    const repeated = draftClientIds(1, first, makeId);
    expect(first).toEqual(["id-1"]);
    expect(repeated).toEqual(["id-1"]);
    // A rejected duplicate must not have consumed a new id.
    expect(draftClientIds(1, repeated, makeId)).toEqual(["id-1"]);
  });

  it("gives a new draft a fresh id after the previous send settled", () => {
    const makeId = counter();
    const first = draftClientIds(1, null, makeId);
    const next = draftClientIds(1, null, makeId);
    expect(first).toEqual(["id-1"]);
    expect(next).toEqual(["id-2"]);
  });

  it("gives every body of a multi-media album a distinct stable id", () => {
    const makeId = counter();
    const album = draftClientIds(3, null, makeId);
    expect(album).toEqual(["id-1", "id-2", "id-3"]);
    expect(new Set(album).size).toBe(3);
    expect(draftClientIds(3, album, makeId)).toEqual(album);
  });

  it("handles empty and mismatched batches safely", () => {
    const makeId = counter();
    expect(draftClientIds(0, null, makeId)).toEqual([]);
    expect(draftClientIds(0, ["old"], makeId)).toEqual([]);
    const regenerated = draftClientIds(2, ["old"], makeId);
    expect(regenerated).toEqual(["id-1", "id-2"]);
    expect(draftClientIds(0, ["", ""], makeId)).toEqual([]);
    const blank = draftClientIds(1, [""], counter());
    expect(blank).toEqual(["id-1"]);
  });
});

describe("send text", () => {
  it("trims only on the way out", () => {
    expect(sendText("ahoj ")).toBe("ahoj");
    expect(sendText("  ahoj\n\n")).toBe("ahoj");
    expect(sendText(" ")).toBe("");
  });

  it("keeps inner whitespace and newlines", () => {
    expect(sendText(" ahoj světe\n")).toBe("ahoj světe");
    expect(sendText("a\nb ")).toBe("a\nb");
  });

  it("never drops a trailing word before sending", () => {
    // Regression: Jachym's "já ho znám ze školy" arrived in the bubble as
    // "já ho znám ze". The send builder must hand over every word; the lost
    // word was React Native 0.88.1's Android 15+ line-breaking bug (fixed in
    // 0.88.2, guarded in react-native-version.test.ts).
    const text = "já ho znám ze školy";
    expect(sendText(text)).toBe(text);
    expect(sendText(`${text} `)).toBe(text);
  });
});

describe("mention insertion", () => {
  it("adds the trailing space after the name", () => {
    expect(insertMentionText("ahoj @an", "Anna")).toBe("ahoj @Anna ");
  });

  it("preserves a trailing space the user already typed after the query", () => {
    // A picker row tapped while the field is "ahoj @an " — the space survives.
    expect(insertMentionText("ahoj @an ", "Anna")).toBe("ahoj @Anna ");
  });

  it("keeps every character before the mention exactly as typed", () => {
    expect(insertMentionText("  @a", "Anna")).toBe("  @Anna ");
    expect(insertMentionText("ahoj ", "Anna")).toBeNull();
  });

  it("does not drop input that follows the token", () => {
    expect(insertMentionText("hey @an rest", "Anna")).toBe("hey @Anna rest");
  });

  it("trims the participant name, not the user's text", () => {
    expect(insertMentionText("@an", " Anna ")).toBe("@Anna ");
  });
});

describe("mention all matching", () => {
  it("offers the whole group before anything is typed after the @", () => {
    expect(mentionAllMatches("")).toBe(true);
    expect(mentionAllMatches("   ")).toBe(true);
  });

  it("matches a prefix of any synonym", () => {
    expect(mentionAllMatches("all")).toBe(true);
    expect(mentionAllMatches("every")).toBe(true);
    expect(mentionAllMatches("ev")).toBe(true);
    expect(mentionAllMatches("alle")).toBe(true);
    expect(mentionAllMatches("vs")).toBe(true);
  });

  it("folds case and Czech diacritics", () => {
    expect(mentionAllMatches("vš")).toBe(true);
    expect(mentionAllMatches("VŠICH")).toBe(true);
    expect(mentionAllMatches("všem")).toBe(true);
  });

  it("rejects queries that name nobody", () => {
    expect(mentionAllMatches("ann")).toBe(false);
    expect(mentionAllMatches("všichnix")).toBe(false);
  });
});

describe("mention row order", () => {
  it("puts every person above the whole-group row", () => {
    expect(mentionRows(2, true)).toEqual([
      { kind: "participant", index: 0 },
      { kind: "participant", index: 1 },
      { kind: "all" },
    ]);
  });

  it("makes the group row first only when nobody matches", () => {
    expect(mentionRows(0, true)).toEqual([{ kind: "all" }]);
    expect(mentionRows(0, false)).toEqual([]);
    expect(mentionRows(1, false)).toEqual([{ kind: "participant", index: 0 }]);
    // A negative count is clamped, never padded.
    expect(mentionRows(-1, true)).toEqual([{ kind: "all" }]);
  });

  it("@a matches both Anna and all, so Anna stays the default row", () => {
    // The prefix match is why ordering matters: "all" starts with "a".
    expect(mentionAllMatches("a")).toBe(true);
    const rows = mentionRows(1, true);
    expect(rows[0]).toEqual({ kind: "participant", index: 0 });
    expect(rows.at(-1)).toEqual({ kind: "all" });
  });
});

function member(
  id: number,
  name: string | null,
  phone_number: string | null = null,
): MentionParticipant {
  return { id: `${id}@c.us`, name, phone_number };
}

describe("mention index", () => {
  it("returns every match, not just the first six", () => {
    const group = Array.from({ length: 17 }, (_, index) =>
      member(index, `Member ${String(index).padStart(2, "0")}`),
    );
    const index = buildMentionIndex(group, []);
    expect(queryMentionParticipants(index, "member")).toHaveLength(17);
    // An empty query (bare `@`) lists the whole group too.
    expect(queryMentionParticipants(index, "")).toHaveLength(17);
  });

  it("keeps all 3000 matches for a huge group with no cap", () => {
    const huge = Array.from({ length: 3000 }, (_, index) =>
      member(index, `Member ${String(index).padStart(4, "0")}`),
    );
    const index = buildMentionIndex(huge, []);
    expect(queryMentionParticipants(index, "member")).toHaveLength(3000);
    expect(queryMentionParticipants(index, "member 299")).toHaveLength(10);
    expect(queryMentionParticipants(index, "2999")).toHaveLength(1);
  });

  it("precomputes the device-contact saved name map (first entry wins)", () => {
    const contacts: MentionContact[] = [
      { name: "Anna Saved", phoneDigits: "420777123456" },
      { name: "Shadowed Name", phoneDigits: "420777123456" },
      { name: "Bob Saved", phoneDigits: "420555000111" },
    ];
    const people: MentionParticipant[] = [
      member(1, "Anna Group", "+420 777 123 456"),
      member(2, "Bob Group", "+420 555 000 111"),
      member(3, "Cyril Group", "+420 111 222 333"),
    ];
    const index = buildMentionIndex(people, contacts);
    expect(queryMentionParticipants(index, "anna")).toEqual([
      expect.objectContaining({
        participant: people[0],
        primary: "Anna Saved",
        secondary: "@Anna Group",
        phoneDigits: "420777123456",
      }),
    ]);
    expect(queryMentionParticipants(index, "shadowed")).toEqual([]);
    // Saved names sort entries by their displayed primary name.
    expect(queryMentionParticipants(index, "").map((row) => row.primary)).toEqual([
      "Anna Saved",
      "Bob Saved",
      "Cyril Group",
    ]);
    expect(queryMentionParticipants(index, "")[2]?.secondary).toBeNull();
  });

  it("folds case and diacritics in participant and saved names", () => {
    const people: MentionParticipant[] = [
      member(1, "Všichni Novák"),
      member(2, "Šárka Dvořáková", "+420 777 123 456"),
      member(3, null),
      member(4, "   "),
      member(5, "+420∙∙∙∙∙∙∙66", "+420 777 999 888"),
    ];
    const index = buildMentionIndex(people, [
      { name: "Žofie Černá", phoneDigits: "420777123456" },
    ]);
    expect(queryMentionParticipants(index, "vsichni").map((r) => r.primary)).toEqual([
      "Všichni Novák",
    ]);
    expect(queryMentionParticipants(index, "NOVAK").map((r) => r.primary)).toEqual([
      "Všichni Novák",
    ]);
    expect(queryMentionParticipants(index, "zofie").map((r) => r.primary)).toEqual([
      "Žofie Černá",
    ]);
    expect(queryMentionParticipants(index, "dvorakova").map((r) => r.secondary)).toEqual([
      "@Šárka Dvořáková",
    ]);
    // Unnamed/blank members never enter the picker.
    expect(index).toHaveLength(2);
  });

  it("matches names, saved names and phone digits; numeric JID fallback too", () => {
    const people: MentionParticipant[] = [
      member(1, "Jana", "+420 777 123 456"),
      { id: "420888999000@c.us", name: "Fallback Member", phone_number: null },
    ];
    const index = buildMentionIndex(people, [
      { name: "Jana Contact", phoneDigits: "420777123456" },
      { name: "Fallback Saved", phoneDigits: "420888999000" },
    ]);
    // Query matches the normalised phone with formatting stripped.
    expect(queryMentionParticipants(index, "+420 777 12").map((r) => r.primary)).toEqual([
      "Jana Contact",
    ]);
    // Digits fallback from the JID local part match both display and query.
    expect(queryMentionParticipants(index, "420888999000").map((r) => r.primary)).toEqual([
      "Fallback Saved",
    ]);
    expect(queryMentionParticipants(index, "fallback saved").map((r) => r.primary)).toEqual([
      "Fallback Saved",
    ]);
    expect(queryMentionParticipants(index, "nobody")).toEqual([]);
    // Non-digit queries never match an empty phone field.
    expect(queryMentionParticipants(index, "zzz")).toEqual([]);
  });

  it("stacks all matching people above @all and keeps the first person default", () => {
    const contacts: MentionContact[] = [];
    const people: MentionParticipant[] = Array.from({ length: 9 }, (_, index) =>
      member(index, `Anna ${9 - index}`),
    );
    const index = buildMentionIndex(people, contacts);
    const suggestions = queryMentionParticipants(index, "a");
    expect(mentionAllMatches("a")).toBe(true);
    const rows = mentionRows(suggestions.length, true);
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({ kind: "participant", index: 0 });
    expect(rows.at(-1)).toEqual({ kind: "all" });
    expect(suggestions.map((row) => row.primary)).toEqual([
      "Anna 1",
      "Anna 2",
      "Anna 3",
      "Anna 4",
      "Anna 5",
      "Anna 6",
      "Anna 7",
      "Anna 8",
      "Anna 9",
    ]);
    // Nobody matches: @all is the only row and therefore the default.
    expect(mentionRows(queryMentionParticipants(index, "nobody").length, true)).toEqual([
      { kind: "all" },
    ]);
  });
});
