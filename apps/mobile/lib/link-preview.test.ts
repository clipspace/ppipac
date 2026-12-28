import { describe, expect, it } from "vitest";

import {
  chatAllowsLinkPreviews,
  extractUrls,
  normalizeLinkPreview,
  normalizeUrl,
  previewUrlForMessage,
  shouldShowLinkPreview,
  type LinkPreviewMessageLike,
} from "./link-preview";

const textMessage = (text: string, extra: Partial<LinkPreviewMessageLike> = {}) =>
  ({
    kind: "text",
    text,
    deleted: false,
    view_once: false,
    ephemeral: false,
    poll: null,
    ...extra,
  }) satisfies LinkPreviewMessageLike;

describe("normalizeUrl", () => {
  it("normalizes http(s) URLs, strips fragments and keeps query strings", () => {
    expect(normalizeUrl("https://Example.COM/Path/?a=1#frag")).toBe(
      "https://example.com/Path/?a=1",
    );
    expect(normalizeUrl("http://example.com")).toBe("http://example.com/");
  });

  it("rejects non-web schemes, credentials and invalid input", () => {
    expect(normalizeUrl("file:///etc/passwd")).toBeNull();
    expect(normalizeUrl("data:text/html,hi")).toBeNull();
    expect(normalizeUrl("gopher://example.com/")).toBeNull();
    expect(normalizeUrl("mailto:someone@example.com")).toBeNull();
    expect(normalizeUrl("https://user:pass@example.com/")).toBeNull();
    expect(normalizeUrl("   ")).toBeNull();
    expect(normalizeUrl(`https://example.com/${"a".repeat(2050)}`)).toBeNull();
  });

  it("promotes bare domains to https and keeps explicit http intact", () => {
    expect(normalizeUrl("example.com")).toBe("https://example.com/");
    expect(normalizeUrl("example.com/path")).toBe("https://example.com/path");
    expect(normalizeUrl("www.example.com/path")).toBe(
      "https://www.example.com/path",
    );
    expect(normalizeUrl("clipspace.djt-group.com")).toBe(
      "https://clipspace.djt-group.com/",
    );
    expect(normalizeUrl("sub.domain.co.uk:8080/x?y=1#z")).toBe(
      "https://sub.domain.co.uk:8080/x?y=1",
    );
    expect(normalizeUrl("example.xn--p1ai/a")).toBe(
      "https://example.xn--p1ai/a",
    );
    expect(normalizeUrl("http://example.com/Path?a=1")).toBe(
      "http://example.com/Path?a=1",
    );
  });

  it("rejects emails, localhost, IPs, bad ports and filename-like strings", () => {
    expect(normalizeUrl("user@example.com")).toBeNull();
    expect(normalizeUrl("localhost")).toBeNull();
    expect(normalizeUrl("localhost:3000")).toBeNull();
    expect(normalizeUrl("foo.localhost/x")).toBeNull();
    expect(normalizeUrl("127.0.0.1")).toBeNull();
    expect(normalizeUrl("192.168.1.10:8080")).toBeNull();
    expect(normalizeUrl("example.com:99999/x")).toBeNull();
    expect(normalizeUrl("example.com:0")).toBeNull();
    expect(normalizeUrl("report.pdf")).toBeNull();
    expect(normalizeUrl("photo.jpg")).toBeNull();
    expect(normalizeUrl("foo.123")).toBeNull();
  });

  it("supports full IDN domains and normalizes them to punycode URLs", () => {
    expect(normalizeUrl("münich.com")).toBe("https://xn--mnich-kva.com/");
    expect(normalizeUrl("české.cz")).toBe("https://xn--esk-dma0p.cz/");
    expect(normalizeUrl("žluťoučký.cz")).toBe(
      "https://xn--luouk-uva4it5a4g.cz/",
    );
    expect(normalizeUrl("über.example.com/a")).toBe(
      "https://xn--ber-goa.example.com/a",
    );
    expect(normalizeUrl("foo@gmail.com")).toBeNull();
  });
});

describe("extractUrls", () => {
  it("strips trailing punctuation, quotes and unmatched closing brackets", () => {
    expect(extractUrls("See https://example.com/post.")).toEqual([
      "https://example.com/post",
    ]);
    expect(extractUrls('Read "https://example.com/a/b," and (https://example.org/x)')).toEqual([
      "https://example.com/a/b",
      "https://example.org/x",
    ]);
    expect(extractUrls("(https://en.wikipedia.org/wiki/Foo_(bar))")).toEqual([
      "https://en.wikipedia.org/wiki/Foo_(bar)",
    ]);
  });

  it("ignores email addresses and embedded lookalikes", () => {
    expect(extractUrls("Mail jakub@example.com or https://example.com/contact")).toEqual([
      "https://example.com/contact",
    ]);
    expect(extractUrls("user@https://example.com and wordhttps://example.com")).toEqual([]);
    expect(extractUrls("mailto:someone@example.com")).toEqual([]);
  });

  it("dedupes normalized URLs and caps at three per message", () => {
    const text = [
      "https://example.com/a#one https://example.com/a#two",
      "https://example.com/b https://example.com/c https://example.com/d",
    ].join(" ");
    expect(extractUrls(text)).toEqual([
      "https://example.com/a",
      "https://example.com/b",
      "https://example.com/c",
    ]);
    expect(extractUrls(text, 1)).toEqual(["https://example.com/a"]);
  });

  it("handles empty and link-free text", () => {
    expect(extractUrls(null)).toEqual([]);
    expect(extractUrls("")).toEqual([]);
    expect(extractUrls("no links here, just email a@b.co")).toEqual([]);
  });

  it("extracts bare domains from Czech chat text and normalizes them", () => {
    expect(extractUrls("kdyžtak clipspace.djt-group.com")).toEqual([
      "https://clipspace.djt-group.com/",
    ]);
    expect(
      extractUrls(
        "mrkni www.example.com/a, sub.domain.co.uk:8080/x?y=1#z a (example.org) dík",
      ),
    ).toEqual([
      "https://www.example.com/a",
      "https://sub.domain.co.uk:8080/x?y=1",
      "https://example.org/",
    ]);
    expect(extractUrls("example.com/story.")).toEqual([
      "https://example.com/story",
    ]);
    expect(extractUrls("napiš na jakub@example.com nebo example.com")).toEqual([
      "https://example.com/",
    ]);
    expect(extractUrls("foo.bar@example.com /etc/example.com localhost:3000 127.0.0.1 report.pdf")).toEqual(
      [],
    );
    expect(extractUrls("http://example.com/x a.example.com")).toEqual([
      "http://example.com/x",
      "https://a.example.com/",
    ]);
  });

  it("matches full Unicode domains without partial suffixes or emails", () => {
    expect(extractUrls("münich.com")).toEqual(["https://xn--mnich-kva.com/"]);
    expect(extractUrls("mrkni české.cz a žluťoučký.cz")).toEqual([
      "https://xn--esk-dma0p.cz/",
      "https://xn--luouk-uva4it5a4g.cz/",
    ]);
    expect(extractUrls("foo@gmail.com")).toEqual([]);
    expect(extractUrls("napiš na münich.com, ne na nich.com")).toEqual([
      "https://xn--mnich-kva.com/",
      "https://nich.com/",
    ]);
  });
});

describe("message preview decision", () => {
  it("accepts plain text messages with links", () => {
    const message = textMessage("Look at https://example.com/story");
    expect(shouldShowLinkPreview(message)).toBe(true);
    expect(previewUrlForMessage(message)).toBe("https://example.com/story");
  });

  it("accepts bare-domain links in plain text", () => {
    const message = textMessage("kdyžtak clipspace.djt-group.com");
    expect(shouldShowLinkPreview(message)).toBe(true);
    expect(previewUrlForMessage(message)).toBe(
      "https://clipspace.djt-group.com/",
    );
    expect(
      previewUrlForMessage(textMessage("www.example.com/path")),
    ).toBe("https://www.example.com/path");
    expect(shouldShowLinkPreview(textMessage("mail me@example.com"))).toBe(false);
  });

  it("rejects messages without links and non-text kinds", () => {
    expect(shouldShowLinkPreview(textMessage("just text"))).toBe(false);
    expect(shouldShowLinkPreview(textMessage("https://example.com", { kind: "image" }))).toBe(
      false,
    );
    expect(previewUrlForMessage(textMessage("", { kind: "text" }))).toBeNull();
    expect(previewUrlForMessage(textMessage("see https://example.com", { poll: {} }))).toBeNull();
  });

  it("rejects view-once, ephemeral and deleted messages", () => {
    const url = "https://example.com/x";
    expect(shouldShowLinkPreview(textMessage(url, { view_once: true }))).toBe(false);
    expect(shouldShowLinkPreview(textMessage(url, { ephemeral: true }))).toBe(false);
    expect(shouldShowLinkPreview(textMessage(url, { deleted: true }))).toBe(false);
  });

  it("never falls back to Instagram metadata on privacy-gated messages", () => {
    const raw_metadata = {
      instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
      instagram_shortcode: "DhDxPLFNzUY",
    };
    for (const extra of [
      { deleted: true },
      { view_once: true },
      { ephemeral: true },
      { poll: {} },
    ] as const) {
      const gated = textMessage("", { raw_metadata, ...extra });
      expect(shouldShowLinkPreview(gated), JSON.stringify(extra)).toBe(false);
      expect(previewUrlForMessage(gated), JSON.stringify(extra)).toBeNull();
      const withCaption = textMessage("Alice shared a post", {
        raw_metadata,
        ...extra,
      });
      expect(previewUrlForMessage(withCaption), JSON.stringify(extra)).toBeNull();
    }
  });

  it("falls back to shared Instagram metadata when text lacks a URL", () => {
    const shared = textMessage("Alice shared a post", {
      raw_metadata: {
        instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
        instagram_shortcode: "DhDxPLFNzUY",
      },
    });
    expect(shouldShowLinkPreview(shared)).toBe(true);
    expect(previewUrlForMessage(shared)).toBe(
      "https://www.instagram.com/reel/DhDxPLFNzUY/",
    );

    const shortcodeOnly = textMessage("Shared a post", {
      raw_metadata: { instagram_shortcode: "DhDxPLFNzUY" },
    });
    expect(shouldShowLinkPreview(shortcodeOnly)).toBe(true);
    expect(previewUrlForMessage(shortcodeOnly)).toBe(
      "https://www.instagram.com/p/DhDxPLFNzUY/",
    );

    expect(
      shouldShowLinkPreview(
        textMessage("Shared a post", {
          raw_metadata: {
            instagram_post_url: "https://example.com/not-instagram",
          },
        }),
      ),
    ).toBe(false);
    expect(
      previewUrlForMessage(shared, { disabled: true }),
    ).toBeNull();
    // Shared post metadata wins over a caption URL so the post viewer stays
    // the primary action.
    expect(
      previewUrlForMessage(
        textMessage("see https://example.com/story", {
          raw_metadata: { instagram_shortcode: "DhDxPLFNzUY" },
        }),
      ),
    ).toBe("https://www.instagram.com/p/DhDxPLFNzUY/");
    expect(
      previewUrlForMessage(
        textMessage("caption https://example.com/story", {
          raw_metadata: {
            instagram_post_url: "https://www.instagram.com/reel/DhDxPLFNzUY/",
          },
        }),
      ),
    ).toBe("https://www.instagram.com/reel/DhDxPLFNzUY/");
    // Foreign metadata is ignored and the caption URL still previews.
    expect(
      previewUrlForMessage(
        textMessage("see https://example.com/story", {
          raw_metadata: {
            instagram_post_url: "https://example.com/not-instagram",
          },
        }),
      ),
    ).toBe("https://example.com/story");
  });

  it("rejects muted or hidden chats via context flags", () => {
    const message = textMessage("https://example.com/x");
    expect(shouldShowLinkPreview(message, { muted: true })).toBe(false);
    expect(shouldShowLinkPreview(message, { hidden: true })).toBe(false);
    expect(shouldShowLinkPreview(message, { disabled: true })).toBe(false);
    expect(previewUrlForMessage(message, { disabled: true })).toBeNull();
    expect(shouldShowLinkPreview(message, { muted: false, hidden: false })).toBe(true);
  });
});

describe("chatAllowsLinkPreviews", () => {
  it("disables muted, archived, left and actively snoozed chats", () => {
    expect(chatAllowsLinkPreviews(null)).toBe(true);
    expect(chatAllowsLinkPreviews({})).toBe(true);
    expect(chatAllowsLinkPreviews({ muted: true })).toBe(false);
    expect(chatAllowsLinkPreviews({ archived: true })).toBe(false);
    expect(chatAllowsLinkPreviews({ left_at: "2026-01-01T00:00:00Z" })).toBe(false);
    const now = Date.parse("2026-06-01T12:00:00Z");
    expect(
      chatAllowsLinkPreviews({ snoozed_until: "2026-06-02T12:00:00Z" }, now),
    ).toBe(false);
    expect(
      chatAllowsLinkPreviews({ snoozed_until: "2026-05-31T12:00:00Z" }, now),
    ).toBe(true);
  });
});

describe("normalizeLinkPreview", () => {
  const valid = {
    url: "https://example.com/a",
    final_url: "https://example.com/a",
    title: "Example",
    description: "Desc",
    site_name: "Example",
    image_url: "https://cdn.example.com/img.jpg",
    favicon_url: "https://example.com/favicon.ico",
    kind: "article",
  };

  it("keeps valid previews and unknown kinds fall back to website", () => {
    expect(normalizeLinkPreview(valid)).toEqual(valid);
    expect(normalizeLinkPreview({ ...valid, kind: "weird" })?.kind).toBe("website");
  });

  it("drops non-http(s) image/favicon URLs and blank text", () => {
    const preview = normalizeLinkPreview({
      ...valid,
      final_url: "javascript:alert(1)",
      title: "  ",
      description: null,
      image_url: "data:image/png;base64,AAAA",
      favicon_url: "file:///tmp/favicon.ico",
    });
    expect(preview?.final_url).toBe(valid.url);
    expect(preview?.title).toBeNull();
    expect(preview?.description).toBeNull();
    expect(preview?.image_url).toBeNull();
    expect(preview?.favicon_url).toBeNull();
  });

  it("rejects malformed payloads", () => {
    expect(normalizeLinkPreview(null)).toBeNull();
    expect(normalizeLinkPreview("nope")).toBeNull();
    expect(normalizeLinkPreview({ ...valid, url: "not a url" })).toBeNull();
  });
});
