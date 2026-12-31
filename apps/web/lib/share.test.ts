import { describe, expect, it, vi } from "vitest";

import { dictionaries, SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import {
  buildChatSharePayload,
  buildContactSharePayload,
  buildLinkPreviewSharePayload,
  buildMediaSharePayload,
  buildMessageSharePayload,
  buildPollSharePayload,
  buildShareCopyText,
  buildTranscriptSharePayload,
  chatPermalink,
  contactVCardText,
  copyShareText,
  messagePermalink,
  shareOrCopy,
  shareToastKey,
  summarizePoll,
} from "./share";

function abortError(): Error {
  return Object.assign(new Error("cancelled"), { name: "AbortError" });
}

function notAllowedError(): Error {
  return Object.assign(new Error("not allowed"), { name: "NotAllowedError" });
}

describe("shareOrCopy", () => {
  it("uses navigator.share when available with title, text and url", async () => {
    const share = vi.fn(async () => undefined);
    const result = await shareOrCopy(
      { title: "Chat", text: "Hello", url: "https://ppipac.example/app/chat/c" },
      { navigator: { share } },
    );
    expect(result).toBe("shared");
    expect(share).toHaveBeenCalledWith({
      title: "Chat",
      text: "Hello",
      url: "https://ppipac.example/app/chat/c",
    });
  });

  it("treats AbortError as a quiet dismissal and does not copy", async () => {
    const share = vi.fn().mockRejectedValue(abortError());
    const writeText = vi.fn(async () => undefined);
    const result = await shareOrCopy(
      { title: "Chat", text: "Hello", url: "https://ppipac.example/app/chat/c" },
      { navigator: { share, clipboard: { writeText } } },
    );
    expect(result).toBe("aborted");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("ignores NotAllowedError and falls back to copying text and link", async () => {
    const share = vi.fn().mockRejectedValue(notAllowedError());
    const writeText = vi.fn(async () => undefined);
    const result = await shareOrCopy(
      { title: "Chat", text: "Hello", url: "https://ppipac.example/app/chat/c" },
      { navigator: { share, clipboard: { writeText } } },
    );
    expect(result).toBe("copied");
    expect(share).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(
      "Hello\nhttps://ppipac.example/app/chat/c",
    );
  });

  it("copies directly when navigator.share is missing", async () => {
    const writeText = vi.fn(async () => undefined);
    const result = await shareOrCopy(
      { text: "Hello" },
      { navigator: { clipboard: { writeText } } },
    );
    expect(result).toBe("copied");
    expect(writeText).toHaveBeenCalledWith("Hello");
  });

  it("returns failed when neither share nor clipboard works", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    const result = await shareOrCopy(
      { text: "Hello" },
      { navigator: { clipboard: { writeText } }, document: null },
    );
    expect(result).toBe("failed");
  });

  it("returns failed for an empty payload", async () => {
    const share = vi.fn(async () => undefined);
    await expect(
      shareOrCopy({}, { navigator: { share } }),
    ).resolves.toBe("failed");
    expect(share).not.toHaveBeenCalled();
  });

  it("shares files only when navigator.canShare agrees", async () => {
    const share = vi.fn(async () => undefined);
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    const canShare = vi.fn(() => true);
    const result = await shareOrCopy(
      { title: "Photo", text: "Photo from Ada", url: "https://ppipac.example/x", files: [file] },
      { navigator: { share, canShare } },
    );
    expect(result).toBe("shared");
    expect(canShare).toHaveBeenCalledWith({ files: [file] });
    expect(share).toHaveBeenCalledWith({
      files: [file],
      title: "Photo",
      text: "Photo from Ada",
      url: "https://ppipac.example/x",
    });
  });

  it("falls back to text/url share when files cannot be shared", async () => {
    const share = vi.fn(async () => undefined);
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    const canShare = vi.fn(() => false);
    const result = await shareOrCopy(
      { title: "Photo", text: "Photo from Ada", url: "https://ppipac.example/x", files: [file] },
      { navigator: { share, canShare } },
    );
    expect(result).toBe("shared");
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({
      title: "Photo",
      text: "Photo from Ada",
      url: "https://ppipac.example/x",
    });
  });

  it("falls back to copying a link when file sharing is rejected", async () => {
    const share = vi.fn().mockRejectedValue(notAllowedError());
    const writeText = vi.fn(async () => undefined);
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    const result = await shareOrCopy(
      { title: "Photo", text: "Photo from Ada", url: "https://ppipac.example/x", files: [file] },
      {
        navigator: { share, canShare: () => true, clipboard: { writeText } },
      },
    );
    expect(result).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(
      "Photo from Ada\nhttps://ppipac.example/x",
    );
  });

  it("copies file names when a file-only payload cannot be shared", async () => {
    const writeText = vi.fn(async () => undefined);
    const file = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
    const result = await shareOrCopy(
      { files: [file] },
      { navigator: { clipboard: { writeText } } },
    );
    expect(result).toBe("copied");
    expect(writeText).toHaveBeenCalledWith("photo.jpg");
  });
});

describe("copyShareText", () => {
  it("uses the legacy textarea path when clipboard is unavailable", async () => {
    const execCommand = vi.fn(() => true);
    const area = {
      value: "",
      style: {} as Record<string, string>,
      setAttribute: vi.fn(),
      select: vi.fn(),
      remove: vi.fn(),
    };
    const appendChild = vi.fn();
    const result = await copyShareText("legacy text", {
      navigator: {},
      document: {
        createElement: vi.fn(() => area),
        body: { appendChild },
        execCommand,
      },
    });
    expect(result).toBe(true);
    expect(area.value).toBe("legacy text");
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(area.remove).toHaveBeenCalled();
  });

  it("rejects blank text", async () => {
    await expect(copyShareText("   ")).resolves.toBe(false);
  });
});

describe("share payload builders", () => {
  it("builds encoded chat and message permalinks", () => {
    expect(chatPermalink("chat/1", "https://ppipac.example/")).toBe(
      "https://ppipac.example/app/chat/chat%2F1",
    );
    expect(messagePermalink("c 1", "m&1", "https://ppipac.example")).toBe(
      "https://ppipac.example/app/chat/c%201?message=m%261",
    );
    expect(messagePermalink("c1", "m1")).toBe("/app/chat/c1?message=m1");
  });

  it("builds message share text with sender/chat context and permalink", () => {
    const payload = buildMessageSharePayload({
      messageId: "m1",
      chatId: "c1",
      chatTitle: "Team",
      senderLabel: "Ada",
      text: "Hello world",
      origin: "https://ppipac.example",
    });
    expect(payload).toEqual({
      title: "Team",
      text: "Hello world\n— Ada · Team",
      url: "https://ppipac.example/app/chat/c1?message=m1",
    });
  });

  it("uses a media label or poll summary when a message has no text", () => {
    const media = buildMessageSharePayload({
      messageId: "m2",
      chatId: "c1",
      chatTitle: "Team",
      senderLabel: "Ada",
      mediaKind: "image",
      mediaLabel: "Photo",
      origin: "https://ppipac.example",
    });
    expect(media.text).toBe("[Photo]\n— Ada · Team");

    const poll = buildMessageSharePayload({
      messageId: "m3",
      chatId: "c1",
      chatTitle: "Team",
      senderLabel: "Ada",
      kind: "poll",
      poll: {
        question: "Lunch?",
        options: [{ text: "Pizza" }, { text: "Sushi" }],
      },
      origin: "https://ppipac.example",
    });
    expect(poll.text).toBe(
      "Lunch?\n1. Pizza\n2. Sushi\n— Ada · Team",
    );
    expect(poll.url).toBe(
      "https://ppipac.example/app/chat/c1?message=m3",
    );
  });

  it("summarizes polls and builds a poll share payload", () => {
    const poll = {
      question: "Lunch?",
      options: [{ text: "Pizza" }, { text: "Sushi" }],
    };
    expect(summarizePoll(poll)).toBe("Lunch?\n1. Pizza\n2. Sushi");
    const payload = buildPollSharePayload({
      poll,
      chatId: "c1",
      messageId: "m1",
      chatTitle: "Team",
      senderLabel: "Ada",
      origin: "https://ppipac.example",
    });
    expect(payload.title).toBe("Team");
    expect(payload.text).toContain("1. Pizza");
    expect(payload.url).toBe(
      "https://ppipac.example/app/chat/c1?message=m1",
    );
  });

  it("builds media share payload with filename and permalink", () => {
    const payload = buildMediaSharePayload({
      chatId: "c1",
      messageId: "m1",
      chatTitle: "Team",
      senderLabel: "Ada",
      fileName: "photo.jpg",
      mediaLabel: "Photo",
      origin: "https://ppipac.example",
    });
    expect(payload).toEqual({
      title: "photo.jpg",
      text: "Photo from Ada · Team: photo.jpg",
      url: "https://ppipac.example/app/chat/c1?message=m1",
    });
  });

  it("builds transcript share payload with context and permalink", () => {
    const payload = buildTranscriptSharePayload({
      text: "Hello transcript",
      title: "Transcript",
      chatTitle: "Team",
      senderLabel: "Ada",
      chatId: "c1",
      messageId: "m1",
      origin: "https://ppipac.example",
    });
    expect(payload).toEqual({
      title: "Team",
      text: "Hello transcript\n— Ada · Team",
      url: "https://ppipac.example/app/chat/c1?message=m1",
    });
  });

  it("builds contact share text and vCard", () => {
    const input = {
      name: "Ada Lovelace",
      phone: "+420 777 123 456",
      username: "ada",
    };
    const payload = buildContactSharePayload(input);
    expect(payload.title).toBe("Ada Lovelace");
    expect(payload.text).toBe(
      "Ada Lovelace\nPhone: +420 777 123 456\nUsername: ada",
    );
    expect(payload.url).toBeUndefined();
    const vcard = contactVCardText(input);
    expect(vcard).toContain("BEGIN:VCARD");
    expect(vcard).toContain("FN:Ada Lovelace");
    expect(vcard).toContain("TEL;TYPE=CELL:+420 777 123 456");
    expect(vcard).toContain("NICKNAME:ada");
    expect(vcard).toContain("END:VCARD");
  });

  it("includes an explicit profile link on contacts when present", () => {
    const payload = buildContactSharePayload({
      name: "Ada",
      username: "ada",
      url: "https://ppipac.example/profile/ada",
    });
    expect(payload.url).toBe("https://ppipac.example/profile/ada");
  });

  it("builds link preview share payload", () => {
    const payload = buildLinkPreviewSharePayload({
      url: "https://example.com/article",
      title: "Article",
      description: "A short description",
    });
    expect(payload).toEqual({
      title: "Article",
      text: "Article\nA short description",
      url: "https://example.com/article",
    });
  });

  it("builds chat share payload with optional preview", () => {
    const payload = buildChatSharePayload({
      chatId: "c1",
      title: "Team",
      preview: "Ada: Hello",
      origin: "https://ppipac.example",
    });
    expect(payload).toEqual({
      title: "Team",
      text: "Team\nAda: Hello",
      url: "https://ppipac.example/app/chat/c1",
    });
  });

  it("formats copy fallback text without duplicating the URL", () => {
    expect(buildShareCopyText({ text: "Hi", url: "https://x.test" })).toBe(
      "Hi\nhttps://x.test",
    );
    expect(
      buildShareCopyText({
        text: "Hi https://x.test",
        url: "https://x.test",
      }),
    ).toBe("Hi https://x.test");
    expect(buildShareCopyText({ title: "Chat", url: "https://x.test" })).toBe(
      "Chat\nhttps://x.test",
    );
  });

  it("maps copied/failed share statuses to toast keys", () => {
    expect(shareToastKey("copied")).toBe("share.copied");
    expect(shareToastKey("failed")).toBe("share.failed");
    expect(shareToastKey("shared")).toBeNull();
    expect(shareToastKey("aborted")).toBeNull();
  });
});

describe("share i18n keys", () => {
  const keys = [
    "share.message",
    "share.media",
    "share.contact",
    "share.link",
    "share.poll",
    "share.chat",
    "share.copied",
    "share.failed",
    "share.shared",
    "share.unsupported",
  ] as const;

  it("has every new share key in every locale", () => {
    for (const locale of SUPPORTED_LOCALES) {
      for (const key of keys) {
        expect(
          dictionaries[locale][key]?.trim(),
          `${locale} ${key}`,
        ).toBeTruthy();
      }
    }
  });

  it("translates the share action and feedback in English and Czech", () => {
    expect(dictionaries.en["share.message"]).toBe("Share message");
    expect(dictionaries.cs["share.message"]).toBe("Sdílet zprávu");
    expect(dictionaries.en["share.copied"]).toBe("Copied to clipboard.");
    expect(dictionaries.cs["share.copied"]).toBe(
      "Zkopírováno do schránky.",
    );
    expect(dictionaries.cs["share.failed"]).toContain("nepodařilo");
  });
});
