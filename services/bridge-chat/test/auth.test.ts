import { describe, expect, it } from "vitest";

import { headerValue, verifyBridgeToken } from "../src/auth.js";

describe("bridge token auth", () => {
  it("accepts an exact token", () => {
    expect(verifyBridgeToken("test-token", "test-token")).toBe(true);
    expect(verifyBridgeToken("tøken-✓", "tøken-✓")).toBe(true);
  });

  it("rejects wrong tokens with different lengths", () => {
    expect(verifyBridgeToken("test-token", "test-token-longer")).toBe(false);
    expect(verifyBridgeToken("", "test-token")).toBe(false);
    expect(verifyBridgeToken(undefined, "test-token")).toBe(false);
  });

  it("fails closed when the expected token is empty", () => {
    expect(verifyBridgeToken("", "")).toBe(false);
    expect(verifyBridgeToken("anything", "")).toBe(false);
    expect(verifyBridgeToken(undefined, "")).toBe(false);
  });

  it("normalizes repeated headers to the first value", () => {
    expect(headerValue("a")).toBe("a");
    expect(headerValue(["a", "b"])).toBe("a");
    expect(headerValue([])).toBeUndefined();
    expect(headerValue(undefined)).toBeUndefined();
  });
});
