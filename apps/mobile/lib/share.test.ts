import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  share: vi.fn(),
  downloadMedia: vi.fn(),
  shareFile: vi.fn(),
  platform: { OS: "android" as string },
}));

vi.mock("react-native", () => ({
  Platform: mocks.platform,
  Share: {
    share: mocks.share,
    dismissedAction: "dismissedAction",
    sharedAction: "sharedAction",
  },
}));

vi.mock("./media", () => ({
  downloadMedia: mocks.downloadMedia,
  shareFile: mocks.shareFile,
}));

import type { BetaMessage } from "./types";
import type { FeedPost } from "./experimental-feed";
import {
  buildChatDeepLink,
  buildChatInfoSharePayload,
  buildContactSharePayload,
  buildFeedSharePayload,
  buildLinkSharePayload,
  buildMessageSharePayload,
  buildPollSharePayload,
  buildTranscriptSharePayload,
  composeSystemShareContent,
  isShareDismissed,
  shareMediaWithFallback,
  shareText,
} from "./share";

function mediaMessage(overrides: Partial<BetaMessage> = {}): BetaMessage {
  return {
    id: "m1",
    chat_id: "chat-1",
    sender_id: "u1",
    direction: "incoming",
    kind: "image",
    text: null,
    media: {
      id: "media-1",
      kind: "image",
      mime_type: "image/jpeg",
      file_name: "a.jpg",
      size_bytes: 10,
      width: 100,
      height: 100,
      duration_ms: null,
      thumbnail_available: false,
    },
    ...overrides,
  } as BetaMessage;
}

function feedPost(overrides: Partial<FeedPost> = {}): FeedPost {
  return {
    id: "post-1",
    platform: "instagram",
    author: {
      id: "42",
      username: "ada",
      displayName: "Ada",
      avatarUrl: null,
    },
    caption: "sunset",
    media: [
      {
        id: "m1",
        kind: "photo",
        url: "https://cdn.example/a.jpg",
        videoUrl: null,
        width: 100,
        height: 100,
        durationMs: null,
      },
    ],
    permalink: "https://www.instagram.com/p/ABC123/",
    ...overrides,
  };
}

beforeEach(() => {
  mocks.share.mockReset();
  mocks.downloadMedia.mockReset();
  mocks.shareFile.mockReset();
  mocks.platform.OS = "android";
});

describe("share payload builders", () => {
  it("formats a text message with sender/chat context and deep link", () => {
    const payload = buildMessageSharePayload({
      text: "hello there",
      context: "From Ada in Team",
      title: "Share message",
      url: "ppipac://chat/chat-1?message=m1",
    });
    expect(payload).toEqual({
      title: "Share message",
      message: "From Ada in Team\nhello there",
      url: "ppipac://chat/chat-1?message=m1",
    });
    expect(
      buildMessageSharePayload({ text: "  ", context: "Only context" }),
    ).toBeNull();
    expect(buildMessageSharePayload({ text: "hi", caption: "caption wins" })).toEqual({
      message: "caption wins",
    });
  });

  it("falls back to the media kind label for captionless media", () => {
    expect(
      buildMessageSharePayload({
        text: null,
        kindLabel: "Photo",
        context: "Team",
      }),
    ).toEqual({ title: "Team", message: "Team\nPhoto" });
  });

  it("builds chat deep links with encoded ids", () => {
    expect(buildChatDeepLink("chat 1", "msg/2")).toBe(
      "ppipac://chat/chat%201?message=msg%2F2",
    );
    expect(buildChatDeepLink("chat 1")).toBe("ppipac://chat/chat%201");
    expect(buildChatDeepLink("  ")).toBeNull();
  });

  it("formats poll questions with options and counts", () => {
    expect(
      buildPollSharePayload({
        question: "Lunch?",
        context: "From Team",
        options: [
          { text: "Pizza", count: 3 },
          { text: "Salad", count: null },
          { text: "  ", count: 9 },
        ],
      }),
    ).toEqual({
      title: "From Team",
      message: "From Team\nLunch?\n• Pizza (3)\n• Salad",
    });
  });

  it("formats a transcript with a readable header", () => {
    expect(
      buildTranscriptSharePayload("  hello voice  ", {
        header: "Voice message transcript",
        context: "Ada",
      }),
    ).toEqual({
      title: "Voice message transcript",
      message: "Ada · Voice message transcript\n\nhello voice",
    });
    expect(buildTranscriptSharePayload("   ")).toBeNull();
  });

  it("builds vCard contact and chat info payloads", () => {
    expect(
      buildContactSharePayload({
        name: "Ada, Lovelace",
        phone: "+420 123",
        note: "Group admin",
        url: "ppipac://chat/c1",
      }),
    ).toEqual({
      title: "Ada, Lovelace",
      message: [
        "BEGIN:VCARD",
        "VERSION:3.0",
        "FN:Ada\\, Lovelace",
        "TEL;TYPE=CELL:+420 123",
        "NOTE:Group admin",
        "URL:ppipac://chat/c1",
        "END:VCARD",
      ].join("\n"),
      url: "ppipac://chat/c1",
    });
    expect(buildContactSharePayload({})).toBeNull();
    expect(
      buildChatInfoSharePayload({
        name: "Team",
        details: ["3 members", "WhatsApp"],
        url: "ppipac://chat/c1",
      }),
    ).toEqual({
      title: "Team",
      message: "Team\n3 members\nWhatsApp",
      url: "ppipac://chat/c1",
    });
  });

  it("builds link preview and feed share payloads with permalink fallback", () => {
    expect(
      buildLinkSharePayload({
        url: "https://example.test/post",
        title: "A post",
        description: "Worth reading",
      }),
    ).toEqual({
      title: "A post",
      message: "A post\nWorth reading",
      url: "https://example.test/post",
    });
    expect(buildLinkSharePayload({ url: "javascript:alert(1)" })).toBeNull();
    expect(
      buildFeedSharePayload(feedPost({ caption: "sunset" }), {
        title: "Instagram",
      }),
    ).toEqual({
      title: "Instagram",
      message: "@ada\nsunset",
      url: "https://www.instagram.com/p/ABC123/",
    });
    const noPermalink = feedPost({
      platform: "tiktok",
      permalink: undefined,
      caption: "",
      author: { id: "1", username: "bob", displayName: "Bob", avatarUrl: null },
    });
    expect(buildFeedSharePayload(noPermalink)).toEqual({
      title: "@bob",
      message: "@bob",
      url: "https://cdn.example/a.jpg",
    });
    expect(
      buildFeedSharePayload({
        ...noPermalink,
        author: { id: "1", username: "", displayName: "", avatarUrl: null },
        media: [],
        caption: "",
      }),
    ).toBeNull();
  });
});

describe("native share invocation", () => {
  it("puts the URL in message on Android and in url on iOS", () => {
    expect(
      composeSystemShareContent(
        { title: "T", message: "Hello", url: "https://example.test/a" },
        "android",
      ),
    ).toEqual({ title: "T", message: "Hello\nhttps://example.test/a" });
    expect(
      composeSystemShareContent(
        { title: "T", message: "Hello", url: "https://example.test/a" },
        "ios",
      ),
    ).toEqual({ title: "T", message: "Hello", url: "https://example.test/a" });
    expect(
      composeSystemShareContent(
        { message: "Hello https://example.test/a", url: "https://example.test/a" },
        "android",
      ),
    ).toEqual({ message: "Hello https://example.test/a" });
    expect(
      composeSystemShareContent({ message: "", url: "https://example.test/a" }, "android"),
    ).toEqual({ message: "https://example.test/a" });
  });

  it("invokes RN Share and maps shared/dismissed results", async () => {
    mocks.share.mockResolvedValueOnce({ action: "sharedAction" });
    await expect(shareText({ message: "hello" })).resolves.toBe("shared");
    expect(mocks.share).toHaveBeenCalledWith({ message: "hello" });

    mocks.share.mockResolvedValueOnce({ action: "dismissedAction" });
    await expect(shareText({ message: "hello" })).resolves.toBe("dismissed");
    expect(isShareDismissed({ action: "dismissedAction" })).toBe(true);
    expect(isShareDismissed({ action: "sharedAction" })).toBe(false);
    expect(isShareDismissed(undefined)).toBe(false);
  });

  it("shares text, photo and voice payloads through the native/action helpers", async () => {
    mocks.share.mockResolvedValue({ action: "sharedAction" });
    await expect(
      shareText(
        buildMessageSharePayload({
          text: "hello",
          context: "From Ada in Team",
          url: "ppipac://chat/c1?message=m1",
        })!,
      ),
    ).resolves.toBe("shared");
    expect(mocks.share).toHaveBeenLastCalledWith({
      title: "From Ada in Team",
      message: "From Ada in Team\nhello\nppipac://chat/c1?message=m1",
    });

    // Photo action: cached file goes through expo-sharing, not the text sheet.
    mocks.shareFile.mockResolvedValueOnce("shared");
    await expect(
      shareMediaWithFallback({
        media: mediaMessage().media!,
        localUri: "file:///cache/photo.jpg",
        dialogTitle: "Share photo",
        fallback: buildMessageSharePayload({
          kindLabel: "Photo",
          context: "Team",
          url: "ppipac://chat/c1?message=m1",
        }),
      }),
    ).resolves.toEqual({ status: "shared", via: "file" });
    expect(mocks.shareFile).toHaveBeenCalledWith("file:///cache/photo.jpg", {
      dialogTitle: "Share photo",
      mimeType: "image/jpeg",
    });

    // Voice transcript action: native text sheet with a readable header.
    await expect(
      shareText(
        buildTranscriptSharePayload("spoken words", {
          header: "Voice message transcript",
          context: "Ada",
        })!,
      ),
    ).resolves.toBe("shared");
    expect(mocks.share).toHaveBeenLastCalledWith({
      title: "Voice message transcript",
      message: "Ada · Voice message transcript\n\nspoken words",
    });
  });

  it("propagates native Share errors", async () => {
    mocks.share.mockRejectedValueOnce(new Error("sheet broke"));
    await expect(shareText({ message: "hello" })).rejects.toThrow("sheet broke");
  });

  it("shares a cached media file directly without downloading", async () => {
    mocks.shareFile.mockResolvedValueOnce("shared");
    const result = await shareMediaWithFallback({
      media: mediaMessage().media!,
      localUri: "file:///cache/a.jpg",
      dialogTitle: "Share photo",
      fallback: { message: "Photo" },
    });
    expect(result).toEqual({ status: "shared", via: "file" });
    expect(mocks.downloadMedia).not.toHaveBeenCalled();
    expect(mocks.shareFile).toHaveBeenCalledWith("file:///cache/a.jpg", {
      dialogTitle: "Share photo",
      mimeType: "image/jpeg",
    });
  });

  it("downloads with progress then shares the file when no local copy exists", async () => {
    const progress: number[] = [];
    mocks.downloadMedia.mockImplementationOnce(async (_media, options) => {
      options.onProgress?.(0.5);
      options.onProgress?.(1);
      return "file:///cache/a.jpg";
    });
    mocks.shareFile.mockResolvedValueOnce("shared");
    const result = await shareMediaWithFallback({
      media: mediaMessage().media!,
      dialogTitle: "Share photo",
      onProgress: (fraction) => progress.push(fraction),
      reveal: true,
    });
    expect(result).toEqual({ status: "shared", via: "file" });
    expect(progress).toEqual([0.5, 1]);
    expect(mocks.downloadMedia).toHaveBeenCalledWith(mediaMessage().media!, {
      reveal: true,
      onProgress: expect.any(Function),
    });
  });

  it("falls back to sharing text/link when the media download or share fails", async () => {
    mocks.downloadMedia.mockRejectedValueOnce(new Error("offline"));
    mocks.share.mockResolvedValueOnce({ action: "sharedAction" });
    const result = await shareMediaWithFallback({
      media: mediaMessage().media!,
      dialogTitle: "Share photo",
      fallback: { message: "Photo", url: "https://example.test/p" },
    });
    expect(result).toEqual({ status: "shared", via: "text" });
    expect(mocks.share).toHaveBeenCalledWith({
      message: "Photo\nhttps://example.test/p",
    });

    mocks.downloadMedia.mockResolvedValueOnce("file:///cache/a.jpg");
    mocks.shareFile.mockRejectedValueOnce(new Error("no app"));
    mocks.share.mockResolvedValueOnce({ action: "dismissedAction" });
    await expect(
      shareMediaWithFallback({
        media: mediaMessage().media!,
        dialogTitle: "Share photo",
        fallback: { message: "Photo" },
      }),
    ).resolves.toEqual({ status: "dismissed", via: "text" });
  });

  it("rejects when there is no fallback or the fallback also fails", async () => {
    mocks.downloadMedia.mockRejectedValueOnce(new Error("offline"));
    await expect(
      shareMediaWithFallback({
        media: mediaMessage().media!,
        dialogTitle: "Share photo",
      }),
    ).rejects.toThrow("offline");

    mocks.downloadMedia.mockRejectedValueOnce(new Error("offline"));
    mocks.share.mockRejectedValueOnce(new Error("share broke"));
    await expect(
      shareMediaWithFallback({
        media: mediaMessage().media!,
        dialogTitle: "Share photo",
        fallback: { message: "Photo" },
      }),
    ).rejects.toThrow("offline");
  });
});
