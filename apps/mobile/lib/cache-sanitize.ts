/**
 * Sanitize a persisted React Query state tree before hydrating it.
 *
 * Older app versions cached the server's full `raw_metadata` on every message.
 * Walking the dehydrated JSON once on boot trims those blobs to the keys the
 * client reads, so an existing offline cache keeps working while its next
 * write is much smaller.
 */

import { trimRawMetadata } from "./raw-metadata";

export function trimPersistedRawMetadata<T>(value: T): T {
  if (Array.isArray(value)) {
    let changed = false;
    const next = value.map((entry) => {
      const trimmed = trimPersistedRawMetadata(entry);
      if (trimmed !== entry) changed = true;
      return trimmed;
    });
    return (changed ? next : value) as T;
  }
  if (!value || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (key === "raw_metadata" && entry !== null && typeof entry === "object") {
      const trimmed = trimRawMetadata(entry);
      next[key] = trimmed;
      if (JSON.stringify(trimmed) !== JSON.stringify(entry)) changed = true;
      continue;
    }
    const cleaned = trimPersistedRawMetadata(entry);
    next[key] = cleaned;
    if (cleaned !== entry) changed = true;
  }
  return (changed ? next : value) as T;
}
