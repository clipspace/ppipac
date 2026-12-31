import { describe, expect, it } from "vitest";

import {
  ALLOWED_LINK_SCHEMES,
  chatAllowsLinkPreviews,
  decodeHtmlEntities,
  extractUrls,
  findLinks,
  hostFromUrl,
  instagramPostUrlFromMetadata,
  instagramReelShortcode,
  isInstagramReelUrl,
  isSafeHttpUrl,
  LINK_PREVIEW_I18N_KEYS,
  linkPreviewEndpointPath,
  linkPreviewFallbackCard,
  linkPreviewFromOEmbed,
  linkPreviewImageProxyPath,
  normalizeBareDomainUrl,
  normalizeLinkPreview,
  normalizeLinkPreviewCard,
  normalizeUrl,
  parseLinkPreviewMetadata,
  previewUrlForCaption,
  previewUrlForMessage,
  resolveLinkTarget,
  sanitizeOEmbed,
  sanitizeThumbnailUrl,
  shouldShowLinkPreview,
  type LinkPreview,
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
    expect(normalizeUrl("javascript:alert(1)")).toBeNull();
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
    expect(normalizeBareDomainUrl("example.com")).toBe("https://example.com/");
    expect(normalizeBareDomainUrl("https://example.com")).toBeNull();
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

describe("safe link helpers and proxy paths", () => {
  it("allows only http(s) and preserves fragments for opening", () => {
    expect(ALLOWED_LINK_SCHEMES).toEqual(["http:", "https:"]);
    expect(resolveLinkTarget("https://example.com/a#frag")).toEqual({
      url: "https://example.com/a",
      href: "https://example.com/a#frag",
    });
    expect(resolveLinkTarget("example.com/a#frag")).toEqual({
      url: "https://example.com/a",
      href: "https://example.com/a#frag",
    });
    expect(resolveLinkTarget("javascript:alert(1)")).toBeNull();
    expect(resolveLinkTarget("data:text/html,hi")).toBeNull();
    expect(resolveLinkTarget("https://user:pass@example.com/")).toBeNull();
    expect(resolveLinkTarget(null)).toBeNull();
    expect(isSafeHttpUrl("https://example.com")).toBe(true);
    expect(isSafeHttpUrl("example.com")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl(42)).toBe(false);
  });

  it("sanitizes absolute thumbnails and rejects unsafe schemes", () => {
    expect(sanitizeThumbnailUrl("https://cdn.example.com/a.jpg#x")).toBe(
      "https://cdn.example.com/a.jpg",
    );
    expect(sanitizeThumbnailUrl("http://cdn.example.com/a.jpg")).toBe(
      "http://cdn.example.com/a.jpg",
    );
    expect(sanitizeThumbnailUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeThumbnailUrl("data:image/png;base64,AAAA")).toBeNull();
    expect(sanitizeThumbnailUrl("example.com/a.jpg")).toBeNull();
    expect(sanitizeThumbnailUrl("https://user:pass@example.com/a.jpg")).toBeNull();
    expect(sanitizeThumbnailUrl("https://example.com/a b.jpg")).toBeNull();
    expect(sanitizeThumbnailUrl(null)).toBeNull();
  });

  it("rejects explicit private/local hosts and credentials everywhere", () => {
    expect(normalizeUrl("http://127.0.0.1:8080/")).toBeNull();
    expect(normalizeUrl("http://localhost:3000/")).toBeNull();
    expect(normalizeUrl("http://192.168.1.10/")).toBeNull();
    expect(normalizeUrl("http://10.0.0.5/")).toBeNull();
    expect(normalizeUrl("http://[::1]/")).toBeNull();
    expect(normalizeUrl("http://[::ffff:127.0.0.1]/")).toBeNull();
    expect(isSafeHttpUrl("http://127.0.0.1:8080/")).toBe(false);
    expect(resolveLinkTarget("http://127.0.0.1:8080/")).toBeNull();
    expect(resolveLinkTarget("https://paypal.com@evil.com/login")).toBeNull();
    expect(sanitizeThumbnailUrl("http://127.0.0.1/a.jpg")).toBeNull();
    expect(sanitizeThumbnailUrl("http://localhost/a.jpg")).toBeNull();
    expect(linkPreviewEndpointPath("http://127.0.0.1:8080/")).toBeNull();
    expect(linkPreviewImageProxyPath("http://127.0.0.1:8080/a.jpg")).toBeNull();
    expect(extractUrls("https://paypal.com@evil.com/login")).toEqual([]);
    expect(findLinks("https://paypal.com@evil.com/login")).toEqual([]);
    expect(extractUrls("https://example.com\\@evil.com/login")).toEqual([]);
    expect(extractUrls("http://127.0.0.1:8080/x")).toEqual([]);
    expect(hostFromUrl("https://paypal.com@evil.com/login")).toBe("");
  });

  it("drops private preview metadata URLs", () => {
    const preview = normalizeLinkPreview({
      url: "https://example.com/a",
      final_url: "https://example.com/a",
      image_url: "http://127.0.0.1/secret.jpg",
      favicon_url: "http://localhost/favicon.ico",
    });
    expect(preview?.image_url).toBeNull();
    expect(preview?.favicon_url).toBeNull();
    expect(
      parseLinkPreviewMetadata("<title>x</title>", "http://127.0.0.1/"),
    ).toBeNull();
  });

  it("builds same-origin proxy paths and normalizes hosts", () => {
    expect(linkPreviewEndpointPath("https://example.com/a#x")).toBe(
      "/api/v1/link-preview?url=https%3A%2F%2Fexample.com%2Fa",
    );
    expect(linkPreviewImageProxyPath("https://cdn.example.com/a.jpg")).toBe(
      "/api/v1/link-preview/image?url=https%3A%2F%2Fcdn.example.com%2Fa.jpg",
    );
    expect(linkPreviewEndpointPath("javascript:alert(1)")).toBeNull();
    expect(linkPreviewImageProxyPath("")).toBeNull();
    expect(hostFromUrl("https://www.example.com/path")).toBe("example.com");
  });

  it("maps the existing i18n accessibility keys", () => {
    expect(LINK_PREVIEW_I18N_KEYS).toEqual({
      open: "a11y.linkPreviewOpen",
      hint: "a11y.linkPreviewHint",
      loading: "a11y.closeLinkPreview",
    });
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

  it("reports source offsets and original/bare hrefs via findLinks", () => {
    const text = "See example.com/a and https://example.org/b#x.";
    const links = findLinks(text);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      text: "example.com/a",
      url: "https://example.com/a",
      href: "https://example.com/a",
    });
    expect(text.slice(links[0]!.start, links[0]!.end)).toBe("example.com/a");
    expect(links[1]).toMatchObject({
      text: "https://example.org/b#x",
      url: "https://example.org/b",
      href: "https://example.org/b#x",
    });
    expect(findLinks("")).toEqual([]);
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
    expect(previewUrlForMessage(shared, { disabled: true })).toBeNull();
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

describe("caption link preview gate", () => {
  const caption = textMessage("Look at https://example.com/story");

  it("allows a caption preview only when the parent media is eligible", () => {
    const mediaParent = textMessage("", { kind: "image" });
    expect(previewUrlForCaption(mediaParent, caption)).toBe(
      "https://example.com/story",
    );
    for (const extra of [
      { view_once: true },
      { deleted: true },
      { ephemeral: true },
      { poll: {} },
      { kind: "poll" },
      { raw_metadata: { disappearing: true } },
      { raw_metadata: { expires_at: "2026-06-01T12:00:00Z" } },
      { raw_metadata: { view_once: true } },
      { raw_metadata: { ephemeral: true } },
    ] as const) {
      const parent = textMessage("", { kind: "image", ...extra });
      expect(
        previewUrlForCaption(parent, caption),
        JSON.stringify(extra),
      ).toBeNull();
    }
    expect(
      previewUrlForCaption(mediaParent, caption, { disabled: true }),
    ).toBeNull();
    expect(
      previewUrlForCaption(mediaParent, textMessage("https://example.com/x", { view_once: true })),
    ).toBeNull();
    expect(previewUrlForCaption(null, caption)).toBeNull();
  });

  it("gates previews for notification-none and future-muted chats", () => {
    const now = Date.parse("2026-06-01T12:00:00Z");
    expect(chatAllowsLinkPreviews({ notification_level: "none" }, now)).toBe(false);
    expect(
      chatAllowsLinkPreviews(
        { muted: false, muted_until: "2026-06-02T12:00:00Z" },
        now,
      ),
    ).toBe(false);
    expect(
      chatAllowsLinkPreviews(
        { muted: false, muted_until: "2026-05-31T12:00:00Z" },
        now,
      ),
    ).toBe(true);
  });

  it("rejects privacy-flagged raw metadata on ordinary text messages", () => {
    expect(
      previewUrlForMessage(
        textMessage("https://example.com/x", { raw_metadata: { disappearing: true } }),
      ),
    ).toBeNull();
    expect(
      previewUrlForMessage(
        textMessage("https://example.com/x", {
          raw_metadata: { expires_at: "2026-06-01T12:00:00Z" },
        }),
      ),
    ).toBeNull();
  });
});

describe("Instagram helpers", () => {
  it("extracts shortcodes only from safe Instagram media URLs", () => {
    expect(instagramReelShortcode("https://www.instagram.com/reel/DhDxPLFNzUY/")).toBe(
      "DhDxPLFNzUY",
    );
    expect(instagramReelShortcode("https://instagram.com/p/AbCdE/")).toBe("AbCdE");
    expect(instagramReelShortcode("https://example.com/reel/DhDxPLFNzUY/")).toBeNull();
    expect(instagramReelShortcode("https://www.instagram.com/reel/abc/")).toBeNull();
    expect(instagramReelShortcode("https://user@instagram.com/reel/DhDxPLFNzUY/")).toBeNull();
    expect(isInstagramReelUrl("https://www.instagram.com/reels/DhDxPLFNzUY/")).toBe(true);
    expect(isInstagramReelUrl("https://www.instagram.com/stories/x/")).toBe(false);
  });

  it("reads shared post metadata defensively", () => {
    expect(
      instagramPostUrlFromMetadata({
        instagram_shortcode: "DhDxPLFNzUY",
      }),
    ).toBe("https://www.instagram.com/p/DhDxPLFNzUY/");
    expect(
      instagramPostUrlFromMetadata({
        instagram_post_url: "https://example.com/fake",
        instagram_shortcode: "DhDxPLFNzUY",
      }),
    ).toBe("https://www.instagram.com/p/DhDxPLFNzUY/");
    expect(instagramPostUrlFromMetadata(null)).toBeNull();
    expect(instagramPostUrlFromMetadata([])).toBeNull();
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
    expect(chatAllowsLinkPreviews({ snoozed_until: "not-a-date" }, now)).toBe(false);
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
    expect(normalizeLinkPreview([])).toBeNull();
    expect(normalizeLinkPreview({ ...valid, url: "not a url" })).toBeNull();
  });
});

describe("preview card normalization", () => {
  const rich: LinkPreview = {
    url: "https://example.com/a",
    final_url: "https://www.example.com/a",
    title: "A title",
    description: "A title",
    site_name: "Example Site",
    image_url: "https://cdn.example.com/img.jpg#frag",
    favicon_url: "https://example.com/favicon.ico",
    kind: "article",
  };

  it("builds the metadata card and hides duplicate description", () => {
    const card = normalizeLinkPreviewCard(rich);
    expect(card).toMatchObject({
      previewUrl: "https://example.com/a",
      href: "https://www.example.com/a",
      host: "example.com",
      siteName: "Example Site",
      title: "A title",
      description: null,
      imageUrl: "https://cdn.example.com/img.jpg",
      faviconUrl: "https://example.com/favicon.ico",
      faviconLetter: "E",
      hasMetadata: true,
      isFallback: false,
      kind: "article",
    });

    const withDesc = normalizeLinkPreviewCard({
      ...rich,
      description: "Desc",
    });
    expect(withDesc.description).toBe("Desc");
  });

  it("falls back to host/site name/title and hides unsafe image URLs", () => {
    const card = normalizeLinkPreviewCard({
      ...rich,
      title: null,
      description: null,
      site_name: null,
      image_url: "javascript:alert(1)",
      favicon_url: "data:image/png;base64,AAAA",
    });
    expect(card).toMatchObject({
      host: "example.com",
      siteName: "example.com",
      title: "https://example.com/a",
      description: null,
      imageUrl: null,
      faviconUrl: null,
      hasMetadata: false,
      isFallback: true,
    });
    expect(card.faviconLetter).toBe("E");
  });

  it("never exposes an unsafe preview URL as a card link", () => {
    const card = normalizeLinkPreviewCard({
      ...rich,
      url: "javascript:alert(1)",
      final_url: "https://paypal.com@evil.com/login",
      image_url: "http://127.0.0.1/secret.jpg",
    });
    expect(card.href).toBe("");
    expect(card.imageUrl).toBeNull();
    expect(linkPreviewFallbackCard("http://127.0.0.1/admin")).toBeNull();
    expect(linkPreviewFallbackCard("https://paypal.com@evil.com/")).toBeNull();
  });

  it("builds compact fallback cards for failed or gated previews", () => {
    expect(linkPreviewFallbackCard("https://www.example.com/a")).toMatchObject({
      previewUrl: "https://www.example.com/a",
      href: "https://www.example.com/a",
      host: "example.com",
      siteName: "example.com",
      title: "https://www.example.com/a",
      description: null,
      imageUrl: null,
      faviconUrl: null,
      isFallback: true,
    });
    expect(linkPreviewFallbackCard("example.com/x")?.href).toBe(
      "https://example.com/x",
    );
    expect(linkPreviewFallbackCard("javascript:alert(1)")).toBeNull();
  });
});

describe("parseLinkPreviewMetadata", () => {
  it("parses Open Graph metadata, entities and resolved relative assets", () => {
    const html = `<!doctype html>
      <html><head>
        <base href="/news/">
        <meta property="og:title" content="A &amp; B &#x2014; C">
        <meta property="og:description" content="  Line   one\nline two  ">
        <meta property="og:site_name" content="Example">
        <meta property="og:image" content="img/og.jpg">
        <meta property="og:type" content="article:read">
        <link rel="shortcut icon" href="/favicon.ico">
        <title>Fallback title</title>
      </head><body><script>var og = '<meta property="og:title" content="bad">';</script></body></html>`;
    const preview = parseLinkPreviewMetadata(
      html,
      "https://www.example.com/story?x=1#frag",
      "https://example.com/story",
    );
    expect(preview).toMatchObject({
      url: "https://example.com/story",
      final_url: "https://www.example.com/story?x=1",
      title: "A & B — C",
      description: "Line one line two",
      site_name: "Example",
      image_url: "https://www.example.com/news/img/og.jpg",
      favicon_url: "https://www.example.com/favicon.ico",
      kind: "article",
    });
  });

  it("prefers https images, falls back through twitter/title, and detects videos", () => {
    const html = `
      <meta property="og:image" content="http://cdn.example.com/http.jpg">
      <meta property="og:image:secure_url" content="https://cdn.example.com/secure.jpg">
      <meta name="twitter:title" content="Twitter title">
      <meta name="twitter:description" content="Twitter desc">
      <meta name="twitter:site" content="@example">
      <meta name="twitter:card" content="player">
      <meta name="twitter:image" content="https://cdn.example.com/twitter.jpg">
    `;
    const preview = parseLinkPreviewMetadata(html, "https://example.com/watch");
    expect(preview).toMatchObject({
      title: "Twitter title",
      description: "Twitter desc",
      site_name: "example",
      image_url: "https://cdn.example.com/secure.jpg",
      kind: "video",
    });
  });

  it("uses <title>, meta description and application-name as graceful fallbacks", () => {
    const preview = parseLinkPreviewMetadata(
      `<title>  Page\n title  </title>
       <meta name="description" content="Meta description">
       <meta name="application-name" content="My App">`,
      "https://example.com/",
    );
    expect(preview).toMatchObject({
      title: "Page title",
      description: "Meta description",
      site_name: "My App",
      image_url: null,
      favicon_url: null,
      kind: "website",
    });
  });

  it("drops unsafe or private asset URLs but keeps the rest of the preview", () => {
    const preview = parseLinkPreviewMetadata(
      `<meta property="og:title" content="Title">
       <meta property="og:image" content="http://127.0.0.1/secret.jpg">
       <meta property="og:image:url" content="javascript:alert(1)">
       <meta property="og:image:secure_url" content="data:image/png;base64,AAAA">
       <link rel="icon" href="http://localhost/favicon.ico">`,
      "https://example.com/",
    );
    expect(preview).toMatchObject({
      title: "Title",
      image_url: null,
      favicon_url: null,
    });
  });

  it("degrades gracefully on empty or malformed HTML and invalid base URLs", () => {
    expect(
      parseLinkPreviewMetadata("", "https://example.com/"),
    ).toMatchObject({
      title: null,
      description: null,
      image_url: null,
      favicon_url: null,
      kind: "website",
    });
    expect(
      parseLinkPreviewMetadata("<meta property=og:title content='unclosed", "https://example.com/"),
    ).toMatchObject({
      title: "unclosed",
    });
    expect(parseLinkPreviewMetadata("<html>", "javascript:alert(1)")).toBeNull();
    expect(parseLinkPreviewMetadata("<html>", "not a url")).toBeNull();
  });

  it("detects image Open Graph types and decodes entities", () => {
    const preview = parseLinkPreviewMetadata(
      `<meta property="og:type" content="image.photo">
       <meta property="og:title" content="Caf&eacute; &quot;X&quot;">`,
      "https://example.com/",
    );
    expect(preview?.kind).toBe("image");
    expect(preview?.title).toBe('Café "X"');
    expect(decodeHtmlEntities("&lt;b&gt; &#67; &unknown;")).toBe("<b> C &unknown;");
  });
});

describe("oEmbed sanitization", () => {
  const validOEmbed = {
    type: "video",
    version: "1.0",
    title: "  Video   title  ",
    description: "Desc",
    provider_name: "TikTok",
    provider_url: "https://www.tiktok.com",
    author_name: "Ada",
    author_url: "https://www.tiktok.com/@ada",
    thumbnail_url: "https://cdn.example.com/thumb.jpg#frag",
    thumbnail_width: "720",
    thumbnail_height: 1280,
    url: "https://www.tiktok.com/@ada/video/123",
  };

  it("sanitizes fields and urls", () => {
    expect(sanitizeOEmbed(validOEmbed)).toEqual({
      url: "https://www.tiktok.com/@ada/video/123",
      title: "Video title",
      description: "Desc",
      providerName: "TikTok",
      providerUrl: "https://www.tiktok.com/",
      authorName: "Ada",
      authorUrl: "https://www.tiktok.com/@ada",
      thumbnailUrl: "https://cdn.example.com/thumb.jpg",
      thumbnailWidth: 720,
      thumbnailHeight: 1280,
      type: "video",
    });
    expect(sanitizeOEmbed("nope")).toBeNull();
    expect(sanitizeOEmbed(null)).toBeNull();
    expect(sanitizeOEmbed([])).toBeNull();
  });

  it("drops unsafe thumbnail/provider URLs and non-positive dimensions", () => {
    const sanitized = sanitizeOEmbed({
      ...validOEmbed,
      thumbnail_url: "javascript:alert(1)",
      provider_url: "data:text/html,hi",
      thumbnail_width: -5,
      thumbnail_height: "NaN",
    });
    expect(sanitized?.thumbnailUrl).toBeNull();
    expect(sanitized?.providerUrl).toBeNull();
    expect(sanitized?.thumbnailWidth).toBeNull();
    expect(sanitized?.thumbnailHeight).toBeNull();
  });

  it("converts oEmbed into the shared LinkPreview shape", () => {
    expect(
      linkPreviewFromOEmbed(validOEmbed, "https://vm.tiktok.com/abc/"),
    ).toMatchObject({
      url: "https://vm.tiktok.com/abc/",
      final_url: "https://www.tiktok.com/@ada/video/123",
      title: "Video title",
      description: "Desc",
      site_name: "TikTok",
      image_url: "https://cdn.example.com/thumb.jpg",
      favicon_url: null,
      kind: "video",
    });
    expect(
      linkPreviewFromOEmbed(
        { ...validOEmbed, type: "photo" },
        "https://example.com/p",
      )?.kind,
    ).toBe("image");
    expect(linkPreviewFromOEmbed(null)).toBeNull();
    expect(linkPreviewFromOEmbed(validOEmbed, "javascript:alert(1)")).toBeNull();
    expect(linkPreviewFromOEmbed({ title: "no url" })).toBeNull();
  });
});
