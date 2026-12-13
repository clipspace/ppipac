//Co-created by ai DeepSeek V4.1 Flash 1017

import { describe, expect, it } from "vitest";

import { splitMentions } from "./format";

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
});
