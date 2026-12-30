//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import { splitMentions } from "./format";
import {
  containsMentionToken,
  insertMentionAtQuery,
  usableMentionName,
} from "./mentions";

function text(parts: ReturnType<typeof splitMentions>): string {
  return parts.map((part) => part.value).join("");
}

describe("splitMentions", () => {
  it("returns the whole string as text when there is no mention", () => {
    expect(splitMentions("no names here")).toEqual([
      { type: "text", value: "no names here" },
    ]);
  });

  it("marks a mention at the start and in the middle", () => {
    expect(splitMentions("@ann hello")).toEqual([
      { type: "mention", value: "@ann" },
      { type: "text", value: " hello" },
    ]);
    expect(splitMentions("ask @ann about it")).toEqual([
      { type: "text", value: "ask " },
      { type: "mention", value: "@ann" },
      { type: "text", value: " about it" },
    ]);
  });

  it("keeps a trailing sentence period out of the name", () => {
    expect(splitMentions("ping @ann.")).toEqual([
      { type: "text", value: "ping " },
      { type: "mention", value: "@ann" },
      { type: "text", value: "." },
    ]);
  });

  it("keeps dotted and dashed usernames whole", () => {
    expect(splitMentions("@jan.novak and @dev-team")).toEqual([
      { type: "mention", value: "@jan.novak" },
      { type: "text", value: " and " },
      { type: "mention", value: "@dev-team" },
    ]);
  });

  it("does not treat an email address as a mention", () => {
    expect(splitMentions("write to ann@example.com")).toEqual([
      { type: "text", value: "write to ann@example.com" },
    ]);
  });

  it("never loses a character", () => {
    const sample = "hi @ann, @bob.xyz! mail a@b.co @c";
    expect(text(splitMentions(sample))).toBe(sample);
  });

  it("does not highlight an @ inside a URL path, e-mail or word", () => {
    for (const sample of [
      "https://x/@user",
      "ann@example.com",
      "ahojč@ann",
      "foo/@bar",
      "a+@ann",
    ]) {
      expect(splitMentions(sample)).toEqual([{ type: "text", value: sample }]);
    }
  });

  it("still highlights mentions wrapped in punctuation and hyphenated handles", () => {
    expect(splitMentions("(@ann)")).toEqual([
      { type: "text", value: "(" },
      { type: "mention", value: "@ann" },
      { type: "text", value: ")" },
    ]);
    expect(splitMentions("ping @dev-team!")).toEqual([
      { type: "text", value: "ping " },
      { type: "mention", value: "@dev-team" },
      { type: "text", value: "!" },
    ]);
    expect(splitMentions("@125413296730353 hi")).toEqual([
      { type: "mention", value: "@125413296730353" },
      { type: "text", value: " hi" },
    ]);
  });
});


describe("composer mention helpers", () => {
  it("replaces the active @query without duplicating the prefix", () => {
    expect(insertMentionAtQuery("hi @", "Anna")).toBe("hi @Anna ");
    expect(insertMentionAtQuery("hi @an", "Anna")).toBe("hi @Anna ");
    expect(insertMentionAtQuery("hi,,@an", "Anna")).toBe("hi,,@Anna ");
    expect(insertMentionAtQuery("  @", "Anna")).toBe("  @Anna ");
    expect(insertMentionAtQuery("hi ", "Anna")).toBeNull();
    expect(insertMentionAtQuery("hi @", "   ")).toBeNull();
  });

  it("does not trigger an @ query after an e-mail, URL path or word character", () => {
    for (const sample of ["ann@", "ahojč@an", "https://x/@", "foo/@an", "@@@"]) {
      expect(insertMentionAtQuery(sample, "Anna"), sample).toBeNull();
    }
  });

  it("only treats participants with a usable server name as mentionable", () => {
    expect(usableMentionName({ name: " Anna " })).toBe("Anna");
    expect(usableMentionName({ name: "  " })).toBeNull();
    expect(usableMentionName({ name: null })).toBeNull();
    expect(usableMentionName(null)).toBeNull();
  });

  it("matches mention text with server token boundaries", () => {
    expect(containsMentionToken("hi @Anna there", "Anna")).toBe(true);
    expect(containsMentionToken("hi @Anna, there", "Anna")).toBe(true);
    expect(containsMentionToken("hi @Ann", "Ann")).toBe(true);
    expect(containsMentionToken("hi @Anna", "Ann")).toBe(false);
    expect(containsMentionToken("mail ann@Anna.com", "Anna")).toBe(false);
    expect(containsMentionToken("hi @Anna-b", "Anna")).toBe(false);
    expect(containsMentionToken("hi @ann", "Anna")).toBe(false);
  });
});
