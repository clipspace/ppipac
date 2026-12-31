import { describe, expect, it } from "vitest";

import { typingLabelSpec } from "./typing-label";

describe("typing bubble labels", () => {
  it("uses only the plain typing label for 1:1 chats, whatever the names", () => {
    expect(
      typingLabelSpec([], { direct: true }),
    ).toEqual({ key: "chat.typing" });
    expect(
      typingLabelSpec([{ id: "u1", name: "Anna" }], { direct: true }),
    ).toEqual({ key: "chat.typing" });
    expect(
      typingLabelSpec(
        [
          { id: "u1", name: "Anna" },
          { id: "u2", name: "Ben" },
          { id: "u3", name: "Cleo" },
        ],
        { direct: true },
      ),
    ).toEqual({ key: "chat.typing" });
  });

  it("names one typer in a group", () => {
    expect(
      typingLabelSpec([{ id: "u1", name: "Anna" }], { direct: false }),
    ).toEqual({ key: "chat.typingOne", params: { name: "Anna" } });
  });

  it("names two typers in a group in typing-start order", () => {
    expect(
      typingLabelSpec(
        [
          { id: "u1", name: "Anna" },
          { id: "u2", name: "Ben" },
        ],
        { direct: false },
      ),
    ).toEqual({
      key: "chat.typingTwo",
      params: { first: "Anna", second: "Ben" },
    });
  });

  it("uses the first name plus the remaining count for 3+ typers", () => {
    expect(
      typingLabelSpec(
        [
          { id: "u1", name: "Anna" },
          { id: "u2", name: "Ben" },
          { id: "u3", name: "Cleo" },
        ],
        { direct: false },
      ),
    ).toEqual({
      key: "chat.typingMany",
      params: { name: "Anna", count: 2 },
    });
    expect(
      typingLabelSpec(
        [
          { id: "u1", name: "Anna" },
          { id: "u2", name: "Ben" },
          { id: "u3", name: "Cleo" },
          { id: "u4", name: "Dev" },
        ],
        { direct: false },
      ),
    ).toEqual({
      key: "chat.typingMany",
      params: { name: "Anna", count: 3 },
    });
  });

  it("falls back to the localized fallback name when a group typer is unnamed", () => {
    expect(
      typingLabelSpec([{ id: "u1", name: "   " }], {
        direct: false,
        fallbackName: "Někdo",
      }),
    ).toEqual({ key: "chat.typingOne", params: { name: "Někdo" } });
    expect(
      typingLabelSpec(
        [
          { id: "u1", name: null },
          { id: "u2", name: "Ben" },
        ],
        { direct: false, fallbackName: "Někdo" },
      ),
    ).toEqual({
      key: "chat.typingTwo",
      params: { first: "Někdo", second: "Ben" },
    });
    expect(
      typingLabelSpec([{ id: "u1" }], { direct: false }),
    ).toEqual({ key: "chat.typingOne", params: { name: "Someone" } });
  });

  it("has a sensible label even with no users yet", () => {
    expect(typingLabelSpec([], { direct: false })).toEqual({
      key: "chat.typing",
    });
  });
});
