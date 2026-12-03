import { describe, expect, it } from "vitest";

import {
  isLoopbackHostname,
  originOf,
  parseAllowedOrigins,
  requireAllowedServerUrl,
  validateServerUrl,
} from "../src/url-policy.js";

const loopbackOnly = { allowedOrigins: new Set<string>(), allowLoopback: true };
const configured = {
  allowedOrigins: parseAllowedOrigins("https://server.internal:8080,http://10.0.0.5:8080"),
  allowLoopback: false,
};

describe("server URL policy", () => {
  it("recognizes only literal loopback hosts", () => {
    expect(isLoopbackHostname("localhost")).toBe(true);
    expect(isLoopbackHostname("127.0.0.1")).toBe(true);
    expect(isLoopbackHostname("127.9.8.7")).toBe(true);
    expect(isLoopbackHostname("[::1]")).toBe(true);
    expect(isLoopbackHostname("example.com")).toBe(false);
    expect(isLoopbackHostname("127.0.0.1.evil.com")).toBe(false);
    expect(isLoopbackHostname("0.0.0.0")).toBe(false);
    expect(isLoopbackHostname("169.254.169.254")).toBe(false);
  });

  it("accepts loopback event and media URLs", () => {
    for (const url of [
      "http://127.0.0.1:8080/internal/bridge/events",
      "http://localhost:8080",
      "http://[::1]:3001/events",
    ]) {
      expect(validateServerUrl(url, loopbackOnly)).toMatchObject({ ok: true });
    }
  });

  it("rejects arbitrary external, metadata, and credential-bearing URLs", () => {
    for (const url of [
      "http://example.com/events",
      "https://attacker.invalid",
      "http://169.254.169.254/latest/meta-data",
      "http://user:pass@127.0.0.1:8080/events",
      "file:///etc/passwd",
      "http://127.0.0.1:8080/events#fragment",
    ]) {
      expect(validateServerUrl(url, loopbackOnly).ok).toBe(false);
    }
  });

  it("accepts explicitly configured origins and rejects loopback when disabled", () => {
    expect(validateServerUrl("https://server.internal:8080/events", configured)).toMatchObject({
      ok: true,
    });
    expect(validateServerUrl("http://10.0.0.5:8080", configured)).toMatchObject({ ok: true });
    expect(validateServerUrl("http://127.0.0.1:8080", configured).ok).toBe(false);
    expect(validateServerUrl("https://server.internal:9090", configured).ok).toBe(false);
  });

  it("normalizes configured origins and strips trailing slashes", () => {
    const origins = parseAllowedOrigins(
      "https://Server.Example:443/path, http://10.0.0.5:8080, invalid, ftp://x",
    );
    expect([...origins]).toEqual(["https://server.example", "http://10.0.0.5:8080"]);
    expect(originOf("http://127.0.0.1:8080/events?x=1")).toBe("http://127.0.0.1:8080");
  });

  it("throws a bad_request error for a rejected URL", () => {
    expect(() => requireAllowedServerUrl("https://example.com", loopbackOnly)).toThrow(
      /allowed server origin/,
    );
  });
});
