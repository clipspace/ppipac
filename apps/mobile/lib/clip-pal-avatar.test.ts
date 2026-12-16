import { describe, expect, it } from "vitest";

import { chatAvatarKind } from "./clip-pal-avatar";

describe("chatAvatarKind", () => {
  it("uses clip pal's picture for the local direct room", () => {
    expect(
      chatAvatarKind({ title: "clip pal", source: "local", kind: "direct" }),
    ).toBe("clipPal");
    expect(chatAvatarKind({ title: " CLIP PAL ", source: "local" })).toBe(
      "clipPal",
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
