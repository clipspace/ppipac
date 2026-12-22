//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import {
  composerOwner,
  draftSeed,
  insertMentionText,
  mentionAllMatches,
  mentionRows,
  restoredDraft,
  sendText,
  storedDraft,
  type DraftSeedInput,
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
