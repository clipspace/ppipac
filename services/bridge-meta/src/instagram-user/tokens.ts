//Co-created by ai DeepSeek V4.1 Flash 1214
import { createHash, randomInt } from "node:crypto";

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

const MIN_STABLE_TOKEN = 1_000_000_000_000_000n; // 16 digits
const MAX_INT64 = (1n << 63n) - 1n;
const STABLE_TOKEN_SPAN = MAX_INT64 - MIN_STABLE_TOKEN + 1n;

export function numericInstagramToken(): string {
  const now = BigInt(Date.now());
  let token = (now << 22n) | BigInt(randomInt(0, 1 << 22));
  if (token <= lastToken) token = lastToken + 1n;
  lastToken = token;
  return token.toString();
}

/**
 * Deterministic numeric broadcast token for a client_id. The first 8 bytes of
 * sha256(client_id) are masked to 63 bits and mapped into the 16..19 digit
 * range so the result is a positive signed-int64 decimal string. Retries after
 * a bridge restart or past the in-memory idempotency TTL reuse the same
 * client_context/offline_threading_id/mutation_token, giving Instagram a
 * best-effort chance to dedupe the send.
 */
export function numericInstagramTokenForClientId(clientId: string): string {
  const normalized = clientId.trim();
  if (normalized === "") return numericInstagramToken();
  const digest = createHash("sha256").update(normalized, "utf8").digest();
  const hash = digest.readBigUInt64BE(0) & MAX_INT64;
  return (MIN_STABLE_TOKEN + (hash % STABLE_TOKEN_SPAN)).toString();
}

/**
 * Use the stable client_id-derived token when present, otherwise mint the
 * existing time-ordered random token.
 */
export function instagramSendToken(clientId?: string | null): string {
  const normalized = typeof clientId === "string" ? clientId.trim() : "";
  return normalized === ""
    ? numericInstagramToken()
    : numericInstagramTokenForClientId(normalized);
}
