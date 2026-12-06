//Co-created by ai DeepSeek V4.1 Flash 1017
import { describe, expect, it } from "vitest";

import { normalizeServerUrl } from "./server-url";

describe("normalizeServerUrl", () => {
  it("uses https for a public hostname typed without a scheme", () => {
    expect(normalizeServerUrl("ppipac.solta.tech")).toBe("https://ppipac.solta.tech");
    expect(normalizeServerUrl("pipac.solta.tech")).toBe("https://pipac.solta.tech");
    expect(normalizeServerUrl("  chat.example.org/  ")).toBe("https://chat.example.org");
  });

  it("keeps plain http for LAN and loopback hosts", () => {
    expect(normalizeServerUrl("192.168.1.20:8080")).toBe("http://192.168.1.20:8080");
    expect(normalizeServerUrl("10.0.2.2:8080")).toBe("http://10.0.2.2:8080");
    expect(normalizeServerUrl("localhost:8080")).toBe("http://localhost:8080");
    expect(normalizeServerUrl("ppipac.local")).toBe("http://ppipac.local");
    expect(normalizeServerUrl("[fd00::1]:8080")).toBe("http://[fd00::1]:8080");
  });

  it("respects an explicit scheme, but upgrades public http to https", () => {
    // Typing or pasting http:// for a public instance is the most common
    // setup mistake: the app fails on the TLS redirect. Upgrade it.
    expect(normalizeServerUrl("http://ppipac.solta.tech")).toBe(
      "https://ppipac.solta.tech",
    );
    expect(normalizeServerUrl("http://clipspace.solta.tech/")).toBe(
      "https://clipspace.solta.tech",
    );
    // A self-hosted instance on a custom port keeps its plain http.
    expect(normalizeServerUrl("http://example.org:8080")).toBe(
      "http://example.org:8080",
    );
    expect(normalizeServerUrl("https://192.168.1.20:8443")).toBe(
      "https://192.168.1.20:8443",
    );
    // LAN and loopback hosts keep plain http either way.
    expect(normalizeServerUrl("http://192.168.1.20:8080")).toBe(
      "http://192.168.1.20:8080",
    );
  });

  it("strips a pasted api suffix and keeps a path prefix", () => {
    expect(normalizeServerUrl("https://example.org/api/v1")).toBe("https://example.org");
    expect(normalizeServerUrl("https://example.org/ppipac/api/v1")).toBe(
      "https://example.org/ppipac",
    );
  });

  it("rejects empty, spaced and credential-bearing input", () => {
    expect(() => normalizeServerUrl("   ")).toThrow();
    expect(() => normalizeServerUrl("https://user:pass@example.org")).toThrow();
    expect(() => normalizeServerUrl("ftp://example.org")).toThrow();
    expect(() => normalizeServerUrl("myserver")).toThrow();
  });
});
