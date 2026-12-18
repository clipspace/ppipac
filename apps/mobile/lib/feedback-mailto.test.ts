import { describe, expect, it } from "vitest";

import {
  buildFeedbackMailto,
  FEEDBACK_EMAIL,
  feedbackClipboardText,
  feedbackContextLine,
  feedbackPlatformLabel,
  feedbackSubject,
  feedbackText,
  isFeedbackMessageReady,
  type FeedbackMailtoInput,
} from "./feedback-mailto";

const INPUT: FeedbackMailtoInput = {
  message: "Hello there",
  version: "0.6.26",
  build: 55,
  platform: "Android 14",
};

function decodedBody(uri: string): string {
  const match = /[?&]body=([^&]*)/.exec(uri);
  return decodeURIComponent(match?.[1] ?? "");
}

function decodedSubject(uri: string): string {
  const match = /[?&]subject=([^&]*)/.exec(uri);
  return decodeURIComponent(match?.[1] ?? "");
}

describe("feedback mailto", () => {
  it("names the author address, subject, version and build", () => {
    expect(feedbackSubject(INPUT)).toBe("ppipac feedback — v0.6.26 (55)");
    expect(feedbackContextLine(INPUT)).toBe("ppipac 0.6.26 (55) · Android 14");
    const uri = buildFeedbackMailto(INPUT);
    expect(uri).not.toBeNull();
    expect(uri).toMatch(new RegExp(`^mailto:${FEEDBACK_EMAIL}\\?`));
    expect(decodedSubject(uri ?? "")).toBe("ppipac feedback — v0.6.26 (55)");
  });

  it("appends the context below a separator", () => {
    expect(feedbackText(INPUT)).toBe(
      "Hello there\n\n---\nppipac 0.6.26 (55) · Android 14",
    );
    expect(decodedBody(buildFeedbackMailto(INPUT) ?? "")).toContain(
      "Hello there\n\n---\nppipac 0.6.26 (55) · Android 14",
    );
  });

  it("encodes spaces, newlines, Czech diacritics and emoji", () => {
    const message =
      "Ahoj Jáchyme,\n\npřipomínka: něco nefunguje — tlačítko 🎉 „nejde“!\nDíky";
    const uri = buildFeedbackMailto({ ...INPUT, message });
    expect(uri).not.toBeNull();
    const raw = uri ?? "";
    expect(raw).not.toContain(" ");
    expect(raw).not.toContain("\n");
    expect(raw).not.toContain("ě");
    expect(raw).not.toContain("🎉");
    expect(raw).toContain("%20");
    expect(raw).toContain("%0A");
    expect(raw).toContain("%C4%9B"); // ě
    expect(raw).toContain("%F0%9F%8E%89"); // 🎉 (UTF-8 percent bytes)
    expect(decodedBody(raw)).toContain(message);
    expect(decodedBody(raw)).toContain("ppipac 0.6.26 (55) · Android 14");
  });

  it("requires a non-whitespace message before building a URI", () => {
    expect(isFeedbackMessageReady("")).toBe(false);
    expect(isFeedbackMessageReady("   \n\t  ")).toBe(false);
    expect(isFeedbackMessageReady(" a ")).toBe(true);
    expect(buildFeedbackMailto({ ...INPUT, message: "" })).toBeNull();
    expect(buildFeedbackMailto({ ...INPUT, message: "   \n " })).toBeNull();
  });

  it("trims surrounding whitespace in the message body", () => {
    expect(feedbackText({ ...INPUT, message: "  hi \n" })).toBe(
      "hi\n\n---\nppipac 0.6.26 (55) · Android 14",
    );
  });

  it("omits a missing build or platform instead of printing placeholders", () => {
    expect(
      feedbackContextLine({ version: "0.6.26", build: 0, platform: "" }),
    ).toBe("ppipac 0.6.26");
    expect(feedbackSubject({ version: "0.6.26", build: 0 })).toBe(
      "ppipac feedback — v0.6.26",
    );
  });

  it("copies the same text plus the recipient address", () => {
    const copied = feedbackClipboardText(INPUT);
    expect(copied).toContain(feedbackText(INPUT));
    expect(copied).toContain(FEEDBACK_EMAIL);
  });

  it("describes the platform for the context line", () => {
    expect(
      feedbackPlatformLabel({ os: "android", version: 34, release: "14" }),
    ).toBe("Android 14");
    expect(feedbackPlatformLabel({ os: "android", version: 34 })).toBe(
      "Android API 34",
    );
    expect(feedbackPlatformLabel({ os: "ios", version: "18.2" })).toBe(
      "iOS 18.2",
    );
    expect(feedbackPlatformLabel({ os: "web" })).toBe("Web");
  });
});
