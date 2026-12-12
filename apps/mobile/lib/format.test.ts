//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { chatPreview, isReactionOnlyText } from "./format";

describe("isReactionOnlyText", () => {
  it("recognises the loose emoji rows old bridges stored", () => {
    expect(isReactionOnlyText("❤️")).toBe(true);
    expect(isReactionOnlyText(" 👍 ")).toBe(true);
    expect(isReactionOnlyText("🎉❤️")).toBe(true);
    expect(isReactionOnlyText("👨‍👩‍👧")).toBe(true);
  });

  it("keeps real system notices", () => {
    expect(isReactionOnlyText("Messages are end-to-end encrypted.")).toBe(false);
    expect(isReactionOnlyText("This message was deleted")).toBe(false);
    expect(isReactionOnlyText("You joined the group")).toBe(false);
    expect(isReactionOnlyText("")).toBe(false);
  });
});

describe("chatPreview", () => {
  it("does not surface an old reaction row as the preview", () => {
    expect(chatPreview("❤️", null)).toBe("No messages yet");
    expect(chatPreview("See you at six", null)).toBe("See you at six");
  });
});
