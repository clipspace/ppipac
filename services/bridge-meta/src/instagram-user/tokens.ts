//Co-created by ai DeepSeek V4.1 Flash 1214
import { randomInt } from "node:crypto";

/**
 * Instagram's Android client sends a decimal integer (not a UUID) for the
 * Direct broadcast `client_context`, `offline_threading_id` and
 * `mutation_token` fields. A UUID such as `3f2a...` is parsed as an integer
 * and collapses to `0`/leading digits, so rapid messages share a context and
 * overwrite or edit each other in the recipient's official app.
 *
 * Timestamp milliseconds shifted left by 22 bits plus 22 random bits gives a
 * time-ordered 19-digit token that fits in a signed 64-bit integer, and the
 * monotonic guard keeps rapid or backwards-clock calls unique.
 */
let lastToken = 0n;

export function numericInstagramToken(): string {
  const now = BigInt(Date.now());
  let token = (now << 22n) | BigInt(randomInt(0, 1 << 22));
  if (token <= lastToken) token = lastToken + 1n;
  lastToken = token;
  return token.toString();
}
