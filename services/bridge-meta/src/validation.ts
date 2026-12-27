import { BadRequestError } from "./errors.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

export function requireUuid(value: unknown, field: string): string {
  if (!isUuid(value)) {
    throw new BadRequestError(`${field} must be a UUID`);
  }
  return value;
}

export function optionalUuid(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === "") return null;
  return requireUuid(value, field);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new BadRequestError("request body must be a JSON object");
  }
  return value;
}

export function optionalRecord(
  record: Record<string, unknown>,
  field: string,
): Record<string, unknown> | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) {
    throw new BadRequestError(`${field} must be a JSON object`);
  }
  return value;
}

export function requireString(
  record: Record<string, unknown>,
  field: string,
  maxLength = 4096,
): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    throw new BadRequestError(`${field} must be a non-empty string`);
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`${field} is too long`);
  }
  return value;
}

export function optionalString(
  record: Record<string, unknown>,
  field: string,
  maxLength = 4096,
): string | null {
  const value = record[field];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new BadRequestError(`${field} must be a string or null`);
  }
  if (value.length > maxLength) {
    throw new BadRequestError(`${field} is too long`);
  }
  return value.length === 0 ? null : value;
}

/** Optional client_id bounded to 200 Unicode code points (matching the server). */
export function optionalClientId(
  record: Record<string, unknown>,
): string | null {
  const value = record["client_id"];
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    throw new BadRequestError("client_id must be a string or null");
  }
  const trimmed = value.trim();
  if ([...trimmed].length > 200) {
    throw new BadRequestError("client_id is too long");
  }
  return trimmed === "" ? null : trimmed;
}

export function optionalBoolean(
  record: Record<string, unknown>,
  field: string,
  fallback: boolean,
): boolean {
  const value = record[field];
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${field} must be a boolean`);
  }
  return value;
}

export function requireBoolean(
  record: Record<string, unknown>,
  field: string,
): boolean {
  const value = record[field];
  if (typeof value !== "boolean") {
    throw new BadRequestError(`${field} must be a boolean`);
  }
  return value;
}

/** Validate an absolute http(s) URL and return it without a trailing slash. */
export function parseHttpUrl(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new BadRequestError(`${field} must be an absolute http(s) URL`);
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestError(`${field} must be an absolute http(s) URL`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new BadRequestError(`${field} must use http or https`);
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new BadRequestError(`${field} must not contain credentials`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function optionalHttpUrl(
  record: Record<string, unknown>,
  field: string,
): string | null {
  const value = record[field];
  if (value === undefined || value === null || value === "") return null;
  return parseHttpUrl(value, field);
}

/**
 * Exact-origin allowlist check for bridge-supplied URLs. Bearer tokens are
 * attached to these URLs, so a hostname lookalike is not enough.
 */
export function assertAllowedOrigin(
  url: string,
  allowedOrigins: readonly string[],
  field: string,
): string {
  let origin: string;
  try {
    origin = new URL(url).origin;
  } catch {
    throw new BadRequestError(`${field} must be an absolute http(s) URL`);
  }
  if (!allowedOrigins.includes(origin)) {
    throw new BadRequestError(`${field} origin is not allowed`);
  }
  return url;
}

export function firstString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}
