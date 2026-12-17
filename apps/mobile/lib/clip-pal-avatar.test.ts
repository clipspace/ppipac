import { describe, expect, it } from "vitest";

import { chatAvatarKind } from "./clip-pal-avatar";

describe("chatAvatarKind", () => {
  it("uses the paperclip for the local direct room", () => {
    expect(
      chatAvatarKind({ title: "clip pal", source: "local", kind: "direct" }),
    ).toBe("paperclip");
    expect(chatAvatarKind({ title: " CLIP PAL ", source: "local" })).toBe(
      "paperclip",
    );
  });

  it("keeps the monogram for every other chat", () => {
    expect(chatAvatarKind({ title: "Anna", source: "whatsapp" })).toBe(
      "initials",
    );
    expect(chatAvatarKind({ title: "clip pal", source: "whatsapp" })).toBe(
      "initials",
    );
    expect(
      chatAvatarKind({ title: "clip pal", source: "local", kind: "group" }),
    ).toBe("initials");
    expect(chatAvatarKind(null)).toBe("initials");
    expect(chatAvatarKind(undefined)).toBe("initials");
  });
});
