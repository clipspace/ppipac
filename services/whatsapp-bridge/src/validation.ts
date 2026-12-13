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

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function requireRecord(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new BadRequestError("request body must be a JSON object");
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

/** A bounded list of non-empty strings. Absent or null means an empty list. */
export function optionalStringArray(
  record: Record<string, unknown>,
  field: string,
  maxItems = 64,
  maxLength = 512,
): string[] {
  const value = record[field];
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) {
    throw new BadRequestError(`${field} must be an array of strings`);
  }
  if (value.length > maxItems) {
    throw new BadRequestError(`${field} has too many items`);
  }
  return value.map((item) => {
    if (typeof item !== "string" || item.length === 0 || item.length > maxLength) {
      throw new BadRequestError(`${field} must contain non-empty strings`);
    }
    return item;
  });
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

export function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}
