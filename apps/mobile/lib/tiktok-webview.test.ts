import { describe, expect, it } from "vitest";

import { cs } from "./i18n/locales/cs";
import { en } from "./i18n/locales/en";
import {
  classifyTikTokNavigation,
  TIKTOK_ALLOWED_HOSTS,
  TIKTOK_BANNER_KEYS,
  TIKTOK_WEB_INBOX_URL,
  tiktokExternalUrl,
  tiktokHostAllowed,
  tiktokOriginWhitelist,
} from "./tiktok-webview";

describe("TikTok inbox URL policy", () => {
  it("opens TikTok's own messages page", () => {
    expect(TIKTOK_WEB_INBOX_URL).toBe("https://www.tiktok.com/messages");
    expect(tiktokHostAllowed(TIKTOK_WEB_INBOX_URL)).toBe(true);
    expect(classifyTikTokNavigation(TIKTOK_WEB_INBOX_URL)).toEqual({
      kind: "allow",
    });
  });

  it("allows https TikTok and its infrastructure subdomains in-app", () => {
    for (const url of [
      "https://tiktok.com/messages",
      "https://www.tiktok.com/login",
      "https://m.tiktok.com/messages",
      "https://www.tiktok.com.:443/messages?lang=en#top",
      "https://api.tiktokv.com/path",
      "https://p16.tiktokcdn.com/asset.js",
      "https://p16.tiktokcdn-us.com/asset.js",
      "https://sf16.ttwstatic.com/asset.js",
      "https://service.byteoversea.com/api",
      "https://mon.ibytedtos.com/event",
      "https://p16.byteimg.com/img",
    ]) {
      expect(tiktokHostAllowed(url), url).toBe(true);
      expect(classifyTikTokNavigation(url), url).toEqual({ kind: "allow" });
    }
  });

  it("accepts the blank document the WebView starts with", () => {
    expect(classifyTikTokNavigation("about:blank")).toEqual({ kind: "allow" });
    expect(classifyTikTokNavigation("about:srcdoc")).toEqual({ kind: "allow" });
  });

  it("rejects lookalike hosts and userinfo tricks from the in-app allowlist", () => {
    for (const url of [
      "https://www.tiktok.com.evil.example/messages",
      "https://evil-tiktok.com/messages",
      "https://tiktok.com@evil.example/messages",
      "https://www.tiktok.com@evil.example/messages",
      "https://user@www.tiktok.com/messages",
      "https://www.tiktok.com\\@evil.example/messages",
      "http://www.tiktok.com/messages",
      "http://www.tiktok.com:8080/messages",
    ]) {
      expect(tiktokHostAllowed(url), url).toBe(false);
    }
  });

  it("sends non-TikTok web links to the system browser instead of the WebView", () => {
    expect(classifyTikTokNavigation("https://example.com/article")).toEqual({
      kind: "external",
      url: "https://example.com/article",
    });
    expect(classifyTikTokNavigation("http://example.com/")).toEqual({
      kind: "external",
      url: "http://example.com/",
    });
    expect(classifyTikTokNavigation("http://www.tiktok.com/messages")).toEqual({
      kind: "external",
      url: "http://www.tiktok.com/messages",
    });
    expect(classifyTikTokNavigation("https://tiktok.com.evil.example/x")).toEqual({
      kind: "external",
      url: "https://tiktok.com.evil.example/x",
    });
  });

  it("opens mail and phone links externally", () => {
    expect(classifyTikTokNavigation("mailto:help@example.com")).toEqual({
      kind: "external",
      url: "mailto:help@example.com",
    });
    expect(classifyTikTokNavigation("tel:+420123456789")).toEqual({
      kind: "external",
      url: "tel:+420123456789",
    });
    expect(tiktokExternalUrl("mailto:help@example.com")).toBe(
      "mailto:help@example.com",
    );
    expect(tiktokExternalUrl("https://www.tiktok.com/messages")).toBeNull();
  });

  it("blocks dangerous, local and app-claiming schemes", () => {
    for (const url of [
      "javascript:alert(1)",
      "JAVASCRIPT:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "content://settings/system",
      "intent://scan/#Intent;scheme=zxing;end",
      "tiktok://message?user_id=1",
      "snssdk1233://im",
      "ftp://example.com/file",
      "about:config",
      "mailto:",
      "tel:not-a-number",
      "/messages",
      "",
      "   ",
      "https://www.tiktok.com/messages\n",
      "https://www.tiktok.com/messages malicious",
      "https://exa mple.com/",
    ]) {
      expect(classifyTikTokNavigation(url), JSON.stringify(url)).toEqual({
        kind: "block",
      });
      expect(tiktokExternalUrl(url), JSON.stringify(url)).toBeNull();
    }
  });

  it("exposes a WebView origin whitelist that includes blank and web origins", () => {
    const whitelist = tiktokOriginWhitelist();
    expect(whitelist).toContain("about:blank");
    expect(whitelist).toContain("https://*");
    expect(whitelist).toContain("http://*");
  });
});

describe("TikTok fallback copy", () => {
  it("labels the WebView as TikTok's web inbox without push notifications", () => {
    const banner = en[TIKTOK_BANNER_KEYS.banner];
    expect(banner.toLowerCase()).toContain("web inbox");
    expect(banner.toLowerCase()).toContain("not a unified ppipac inbox");
    expect(banner.toLowerCase()).toContain("no notifications");
    expect(banner.toLowerCase()).toContain("push");
  });

  it("defines every banner/settings key in English and Czech", () => {
    for (const [name, key] of Object.entries(TIKTOK_BANNER_KEYS)) {
      expect(en[key]?.trim(), `en ${name}`).toBeTruthy();
      expect(cs[key]?.trim(), `cs ${name}`).toBeTruthy();
    }
  });

  it("keeps the settings hint honest about the fallback", () => {
    const hint = en[TIKTOK_BANNER_KEYS.settingsHint].toLowerCase();
    expect(hint).toContain("web inbox");
    expect(hint).toContain("not your unified ppipac inbox");
    expect(hint).toContain("no notifications");
  });

  it("allows the documented TikTok hosts only", () => {
    expect(TIKTOK_ALLOWED_HOSTS).toContain("tiktok.com");
    expect(TIKTOK_ALLOWED_HOSTS.every((host) => !host.startsWith("."))).toBe(
      true,
    );
  });
});
