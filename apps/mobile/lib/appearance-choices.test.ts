import { describe, expect, it, vi } from "vitest";

/**
 * `appearance-choices.ts` reads the radius ladder from `theme.ts`, which reads
 * the native file system and the OS scheme at import. Fake both just enough to
 * import the decisions in a node test, like `theme-radius.test.ts` does.
 */
vi.mock("expo-file-system", () => ({
  Paths: { document: "/documents" },
  File: class {
    constructor(_directory: string, _name: string) {}
    get exists() {
      return false;
    }
    textSync() {
      throw new Error("missing");
    }
  },
}));

vi.mock("react-native", () => ({
  Appearance: { getColorScheme: () => "dark" },
  StyleSheet: {
    create: <T,>(styles: T) => styles,
    hairlineWidth: 1,
  },
}));

import {
  DEFAULT_APPEARANCE_EXTRAS,
  avatarRadius,
  emojiOnlyBackground,
  isEmojiOnly,
  parseAppearanceExtras,
  parseAvatarShape,
  wallpaperFileName,
  wallpaperFor,
  AVATAR_SHAPES,
} from "./appearance-choices";

describe("avatar shape", () => {
  it("offers circle, rounded and square, and defaults to circle", () => {
    expect(AVATAR_SHAPES).toEqual(["circle", "rounded", "square"]);
    expect(parseAvatarShape(undefined)).toBe("circle");
    expect(parseAvatarShape("  SQUARE ")).toBe("circle");
    expect(parseAvatarShape(" square ")).toBe("square");
    expect(parseAvatarShape(42)).toBe("circle");
  });

  it("maps each shape onto the radius ladder", () => {
    // Circle is the pill cap, rounded the card corner, square the plane.
    expect(avatarRadius("circle", 44)).toBe(22);
    expect(avatarRadius("rounded", 44)).toBe(12);
    expect(avatarRadius("square", 44)).toBe(0);
  });

  it("never exceeds half the avatar", () => {
    for (const size of [0, 8, 16, 28, 44, 56, 96]) {
      for (const shape of AVATAR_SHAPES) {
        expect(avatarRadius(shape, size), `${shape}/${size}`).toBeLessThanOrEqual(
          size / 2,
        );
        expect(avatarRadius(shape, size), `${shape}/${size}`).toBeGreaterThanOrEqual(0);
      }
    }
    // A tiny rounded avatar is capped by its own box, not by the 12 pt card step.
    expect(avatarRadius("rounded", 16)).toBe(8);
  });
});

describe("emoji-only messages", () => {
  it("recognises emoji and the marks that join them", () => {
    for (const text of [
      "😀",
      "😀😀",
      "❤️",
      "👍🏽",
      "👨‍👩‍👧",
      "🇨🇿",
      "1️⃣",
      " 😀 ",
      "☕",
    ]) {
      expect(isEmojiOnly(text), text).toBe(true);
    }
  });

  it("rejects text, digits and empty strings", () => {
    for (const text of [
      "",
      "   ",
      null,
      undefined,
      "ahoj",
      "😀 ahoj",
      "123",
      "!",
      "1",
      "😀!",
    ]) {
      expect(isEmojiOnly(text), String(text)).toBe(false);
    }
  });

  it("draws the bubble unless a bare emoji is enabled", () => {
    // Enabled (the default): an emoji-only message has no bubble.
    expect(emojiOnlyBackground("😀", true)).toBe(false);
    expect(emojiOnlyBackground("ahoj", true)).toBe(true);
    expect(emojiOnlyBackground(null, true)).toBe(true);
    // Off: every message keeps its bubble.
    expect(emojiOnlyBackground("😀", false)).toBe(true);
    expect(emojiOnlyBackground("ahoj", false)).toBe(true);
  });
});

describe("wallpaper resolution", () => {
  it("prefers the chat's own image over the global one", () => {
    expect(
      wallpaperFor("chat-a", {
        global: "file:///global.jpg",
        chats: { "chat-a": { wallpaper: "file:///a.jpg" } },
      }),
    ).toBe("file:///a.jpg");
    expect(
      wallpaperFor("chat-b", {
        global: "file:///global.jpg",
        chats: { "chat-a": { wallpaper: "file:///a.jpg" } },
      }),
    ).toBe("file:///global.jpg");
  });

  it("falls back to none and ignores blank paths", () => {
    expect(wallpaperFor("chat-a", { global: null, chats: {} })).toBeNull();
    expect(
      wallpaperFor("chat-a", {
        global: "  ",
        chats: { "chat-a": { wallpaper: "" } },
      }),
    ).toBeNull();
    // No chat context still gets the global image.
    expect(
      wallpaperFor("", { global: "file:///global.jpg", chats: {} }),
    ).toBe("file:///global.jpg");
  });

  it("gives each save its own file name with the image's extension", () => {
    expect(wallpaperFileName("global", "image/png", 1700)).toBe(
      "ppipac-wallpaper-global-1700.png",
    );
    expect(wallpaperFileName("global", "image/jpeg", 1701)).toBe(
      "ppipac-wallpaper-global-1701.jpg",
    );
    const chat = wallpaperFileName(
      { chatId: "420@s.whatsapp.net" },
      "image/webp",
      42,
    );
    expect(chat).toBe(
      wallpaperFileName({ chatId: "420@s.whatsapp.net" }, "image/webp", 42),
    );
    expect(chat).toMatch(/^ppipac-wallpaper-chat-[a-z0-9]+-42\.webp$/);
    expect(chat).not.toBe(
      wallpaperFileName({ chatId: "421@s.whatsapp.net" }, "image/webp", 42),
    );
    // Same scope and type on the next save: a new uri, so expo-image cannot
    // keep drawing the old bitmap from its cache.
    expect(chat).not.toBe(
      wallpaperFileName({ chatId: "420@s.whatsapp.net" }, "image/webp", 43),
    );
  });
});

describe("stored extras", () => {
  it("defaults to no wallpaper, circle avatars and bare emoji bubbles", () => {
    expect(DEFAULT_APPEARANCE_EXTRAS).toEqual({
      wallpaper: null,
      avatarShape: "circle",
      emojiOnlyBackground: true,
    });
    expect(parseAppearanceExtras(null)).toEqual(DEFAULT_APPEARANCE_EXTRAS);
    expect(parseAppearanceExtras("nope")).toEqual(DEFAULT_APPEARANCE_EXTRAS);
    expect(parseAppearanceExtras([1, 2])).toEqual(DEFAULT_APPEARANCE_EXTRAS);
  });

  it("keeps the good keys when one is bad", () => {
    expect(
      parseAppearanceExtras({
        wallpaper: "file:///wall.jpg",
        avatarShape: "rounded",
        emojiOnlyBackground: false,
      }),
    ).toEqual({
      wallpaper: "file:///wall.jpg",
      avatarShape: "rounded",
      emojiOnlyBackground: false,
    });
    expect(
      parseAppearanceExtras({
        wallpaper: 42,
        avatarShape: "hexagon",
        emojiOnlyBackground: "yes",
      }),
    ).toEqual({
      wallpaper: null,
      avatarShape: "circle",
      emojiOnlyBackground: true,
    });
  });
});
