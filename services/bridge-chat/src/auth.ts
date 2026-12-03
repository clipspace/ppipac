import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time comparison of the internal bridge token. Both values are hashed
 * first so differing lengths do not short-circuit the comparison. An empty
 * expected token fails closed.
 */
export function verifyBridgeToken(provided: string | undefined, expected: string): boolean {
  if (provided === undefined || provided === "" || expected === "") return false;
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(providedDigest, expectedDigest);
}

export function headerValue(value: string | string[] | undefined): string | undefined {
  if (Array.isArray(value)) return value[0];
  return value;
}
