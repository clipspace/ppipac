import { describe, expect, it } from "vitest";

import type { ChatMediaItem } from "@ppipac/contracts";

import {
  CHAT_MEDIA_FILTERS,
  EMPTY_CHAT_MEDIA_COUNTS,
  chatMediaAsMediaRef,
  chatMediaEmptyCopy,
  classifyChatMedia,
  extractChatLinks,
  linkHost,
  matchesChatMediaFilter,
} from "./chat-media";

describe("classifyChatMedia", () => {
  it("classifies media message kinds for the filter chips", () => {
    expect(classifyChatMedia("image", "image", "image/jpeg")).toBe("photo");
    expect(classifyChatMedia("video", "video", "video/mp4")).toBe("video");
    expect(classifyChatMedia("sticker", "image", "image/webp")).toBe("sticker");
    expect(classifyChatMedia("audio", "audio", "audio/ogg")).toBe("audio");
    expect(classifyChatMedia("voice", "audio", "audio/ogg")).toBe("audio");
    expect(classifyChatMedia("document", "document", "application/pdf")).toBe(
      "file",
    );
  });

  it("falls back to the media kind or MIME when the message kind is generic", () => {
    expect(classifyChatMedia("document", "image", "image/png")).toBe("file");
    expect(classifyChatMedia("text", null, "image/png")).toBe("photo");
    expect(classifyChatMedia("text", "audio", "audio/mpeg")).toBe("audio");
    expect(classifyChatMedia("text", null, "audio/ogg")).toBe("audio");
    expect(classifyChatMedia("text", null, "application/pdf")).toBeNull();
    expect(classifyChatMedia("poll", null, null)).toBeNull();
    expect(classifyChatMedia("system", null, null)).toBeNull();
  });
});

describe("filters and counts", () => {
  it("lists all seven chips with all first and complete count keys", () => {
    expect(CHAT_MEDIA_FILTERS.map((filter) => filter.id)).toEqual([
      "all",
      "photo",
      "video",
      "sticker",
      "link",
      "file",
      "audio",
    ]);
    expect(Object.keys(EMPTY_CHAT_MEDIA_COUNTS).sort()).toEqual(
      CHAT_MEDIA_FILTERS.map((filter) => filter.id).sort(),
    );
  });

  it("matches every kind on all and exact kinds otherwise", () => {
    expect(matchesChatMediaFilter("photo", "all")).toBe(true);
    expect(matchesChatMediaFilter("link", "all")).toBe(true);
    expect(matchesChatMediaFilter("photo", "photo")).toBe(true);
    expect(matchesChatMediaFilter("video", "photo")).toBe(false);
    expect(matchesChatMediaFilter("file", "audio")).toBe(false);
  });

  it("has an empty state for every filter", () => {
    for (const filter of CHAT_MEDIA_FILTERS) {
      const copy = chatMediaEmptyCopy(filter.id);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.body.length).toBeGreaterThan(0);
    }
    expect(chatMediaEmptyCopy("link").title).toBe("No links yet");
    expect(chatMediaEmptyCopy("audio").title).toBe("No audio yet");
  });
});

describe("extractChatLinks", () => {
  it("extracts URLs, strips trailing punctuation and labels the host", () => {
    expect(
      extractChatLinks(
        "look https://www.Example.com/a/b?q=1). and http://user@news.example.org:8080/x, ok!",
      ),
    ).toEqual([
      { url: "https://www.Example.com/a/b?q=1", label: "example.com" },
      { url: "http://user@news.example.org:8080/x", label: "news.example.org" },
    ]);
  });

  it("dedupes identical URLs and ignores text without links", () => {
    expect(
      extractChatLinks(
        "https://example.com/a and again https://example.com/a plus https://b.example/x",
      ),
    ).toEqual([
      { url: "https://example.com/a", label: "example.com" },
      { url: "https://b.example/x", label: "b.example" },
    ]);
    expect(extractChatLinks("just @Anna and mail a@b")).toEqual([]);
    expect(extractChatLinks("")).toEqual([]);
    expect(extractChatLinks("https://x")).toEqual([
      { url: "https://x", label: "x" },
    ]);
  });

  it("includes bare domains normalized to https", () => {
    expect(
      extractChatLinks(
        "kdyžtak clipspace.djt-group.com, www.Example.com/a and mail a@b.co",
      ),
    ).toEqual([
      { url: "https://clipspace.djt-group.com/", label: "clipspace.djt-group.com" },
      { url: "https://www.example.com/a", label: "example.com" },
    ]);
    expect(extractChatLinks("localhost:3000 report.pdf 127.0.0.1")).toEqual([]);
  });

  it("includes full Unicode domains as one https link", () => {
    expect(extractChatLinks("mrkni české.cz a foo@gmail.com")).toEqual([
      { url: "https://xn--esk-dma0p.cz/", label: "xn--esk-dma0p.cz" },
    ]);
  });

  it("reads the host from ports, userinfo and IPv6 URLs", () => {
    expect(linkHost("https://user:pw@www.Example.com:8443/path")).toBe(
      "example.com",
    );
    expect(linkHost("http://[2001:db8::1]:8080/x")).toBe("2001:db8::1");
    expect(linkHost("https://example.com.")).toBe("example.com");
  });
});

describe("chatMediaAsMediaRef", () => {
  it("builds the existing MediaRef shape for download/share actions", () => {
    const item: ChatMediaItem = {
      message_id: "11111111-1111-1111-1111-111111111111",
      kind: "file",
      sender_id: "bob",
      sender_name: "Bob",
      timestamp: "2026-12-19T10:00:00Z",
      media_id: "22222222-2222-2222-2222-222222222222",
      media_kind: "document",
      mime_type: "application/pdf",
      file_name: "notes.pdf",
      size_bytes: 2048,
      duration_ms: null,
      thumbnail_available: false,
      text: null,
      url: null,
      label: null,
    };
    expect(chatMediaAsMediaRef(item)).toEqual({
      id: item.media_id,
      kind: "document",
      mime_type: "application/pdf",
      file_name: "notes.pdf",
      size_bytes: 2048,
      width: null,
      height: null,
      duration_ms: null,
      thumbnail_available: false,
    });
    expect(
      chatMediaAsMediaRef({
        ...item,
        kind: "link",
        media_id: null,
        media_kind: null,
        mime_type: null,
        file_name: null,
        size_bytes: null,
      }),
    ).toBeNull();
  });
});
