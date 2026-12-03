import { randomUUID } from "node:crypto";

import type { MediaKind, MessageKind } from "./types.js";

export function nowRfc3339(date: Date = new Date()): string {
  return date.toISOString();
}

export function isoFromUnix(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
    return nowRfc3339();
  }
  return new Date(seconds * 1000).toISOString();
}

export function isoFromMs(ms: number | null | undefined): string {
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) {
    return nowRfc3339();
  }
  return new Date(ms).toISOString();
}

export function unixSeconds(iso: string | null | undefined): number | null {
  if (iso === null || iso === undefined) return null;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
}

export function newId(prefix: string): string {
  return `${prefix}-${randomUUID()}`;
}

export function clampText(value: string, max: number): string {
  return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

export function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.length > 0) return value;
  }
  return null;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

export function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function asBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

export function get(obj: unknown, ...path: Array<string | number>): unknown {
  let current: unknown = obj;
  for (const segment of path) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
    } else {
      const record = asRecord(current);
      if (record === null) return undefined;
      current = record[segment];
    }
  }
  return current;
}

export function str(obj: unknown, ...path: Array<string | number>): string | null {
  return asString(get(obj, ...path));
}

export function num(obj: unknown, ...path: Array<string | number>): number | null {
  return asNumber(get(obj, ...path));
}

export function bool(obj: unknown, ...path: Array<string | number>): boolean | null {
  return asBoolean(get(obj, ...path));
}

/** Map a MIME type or filename to the nearest bridge media kind. */
export function mediaKindFromMime(mime: string | null, fileName?: string | null): MediaKind {
  const value = (mime ?? "").toLowerCase();
  if (value.startsWith("image/")) return value.includes("webp") ? "sticker" : "image";
  if (value.startsWith("video/")) return "video";
  if (value.startsWith("audio/")) {
    return value.includes("ogg") || value.includes("opus") ? "voice" : "audio";
  }
  if (value === "image/webp" || (fileName ?? "").toLowerCase().endsWith(".webp")) {
    return "sticker";
  }
  return "document";
}

export function mediaKindFromMessageKind(kind: MessageKind): MediaKind | null {
  switch (kind) {
    case "image":
    case "video":
    case "audio":
    case "voice":
    case "document":
    case "sticker":
      return kind;
    default:
      return null;
  }
}

export function safeFileName(value: string | null | undefined, fallback: string): string {
  if (value === null || value === undefined || value.trim() === "") return fallback;
  const cleaned = value.replace(/[^\w.\- ()]+/g, "_").slice(0, 200);
  return cleaned.length === 0 ? fallback : cleaned;
}

/** Strip a leading `@`/`#` and surrounding whitespace. */
export function cleanEmoji(value: string): string {
  return value.replace(/^:+|:+$/g, "").trim();
}

/** Extract Discord `<@123>`, `<@!123>` and `<#123>` mention ids. */
export function discordMentionIds(content: string): string[] {
  const ids = new Set<string>();
  for (const match of content.matchAll(/<@!?(\d{5,32})>/g)) {
    const id = match[1];
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
}

/** Extract Slack `<@U123>` mention ids. */
export function slackMentionIds(content: string): string[] {
  const ids = new Set<string>();
  for (const match of content.matchAll(/<@([A-Z0-9]{5,32})(?:\|[^>]*)?>/g)) {
    const id = match[1];
    if (id !== undefined) ids.add(id);
  }
  return [...ids];
}

/** Extract Telegram `@username` mentions from message entities. */
export function telegramMentionIds(text: string): string[] {
  const ids = new Set<string>();
  for (const match of text.matchAll(/(?:^|\s)@([A-Za-z0-9_]{3,32})\b/g)) {
    const id = match[1];
    if (id !== undefined) ids.add(`@${id}`);
  }
  return [...ids];
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted === true) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    timer.unref?.();
  });
}

export function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  return sleep(ms, signal);
}

/**
 * Combine a long-lived stop signal with a per-request timeout. The listener is
 * removed when either side fires so long polling does not leak listeners.
 */
export function withTimeoutSignal(parent: AbortSignal, timeoutMs: number): AbortSignal {
  const controller = new AbortController();
  const onAbort = (): void => {
    clearTimeout(timer);
    controller.abort();
  };
  const timer = setTimeout(() => {
    parent.removeEventListener("abort", onAbort);
    controller.abort();
  }, timeoutMs);
  timer.unref?.();
  parent.addEventListener("abort", onAbort, { once: true });
  return controller.signal;
}

/** A backoff helper shared by polling loops. */
export class Backoff {
  private attempt = 0;

  constructor(
    private readonly baseMs = 1_000,
    private readonly maxMs = 30_000,
  ) {}

  reset(): void {
    this.attempt = 0;
  }

  next(): number {
    const delay = Math.min(this.baseMs * 2 ** this.attempt, this.maxMs);
    this.attempt += 1;
    return delay;
  }
}

/** Trim API-provided strings used in logs/status so they cannot carry content. */
export function safeStatusText(value: string | null | undefined, max = 300): string | null {
  if (value === null || value === undefined || value.trim() === "") return null;
  return clampText(value.replace(/\s+/g, " ").trim(), max);
}
