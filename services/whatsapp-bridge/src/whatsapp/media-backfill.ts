import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import type { LoggerLike } from "../events.js";

/**
 * A message the server knows about that has no media row (or a media row
 * without bytes). `timestamp_ms` plus `message_remote_id` form the page cursor:
 * the list is ordered newest first, so a restart continues where it stopped
 * instead of walking the whole backlog again.
 */
export interface BackfillTarget {
  chat_remote_id: string;
  message_remote_id: string;
  kind: string;
  timestamp_ms: number;
  /** Whether the linked account sent it; the resend request needs it. */
  from_me: boolean;
}

export interface BackfillCursor {
  timestamp_ms: number;
  remote_id: string;
}

/** Result of trying to archive one target. */
export type BackfillOutcome = "attached" | "requested" | "failed" | "skipped";

export interface BackfillState {
  /** Continue strictly after this message. */
  cursor: BackfillCursor | null;
  /** Lifetime counters, so a restart still reports real totals. */
  processed: number;
  attached: number;
  requested: number;
  failed: number;
  skipped: number;
  runs: number;
  updated_at: string;
}

export const EMPTY_BACKFILL_STATE: BackfillState = {
  cursor: null,
  processed: 0,
  attached: 0,
  requested: 0,
  failed: 0,
  skipped: 0,
  runs: 0,
  updated_at: new Date(0).toISOString(),
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : 0;
}

/** Parse a state file defensively; a corrupt file restarts the pass. */
export function parseBackfillState(raw: unknown): BackfillState {
  if (!isRecord(raw)) return { ...EMPTY_BACKFILL_STATE };
  let cursor: BackfillCursor | null = null;
  if (isRecord(raw["cursor"])) {
    const timestamp = raw["cursor"]["timestamp_ms"];
    const remoteId = raw["cursor"]["remote_id"];
    if (typeof timestamp === "number" && Number.isFinite(timestamp) && typeof remoteId === "string") {
      cursor = { timestamp_ms: timestamp, remote_id: remoteId };
    }
  }
  return {
    cursor,
    processed: count(raw["processed"]),
    attached: count(raw["attached"]),
    requested: count(raw["requested"]),
    failed: count(raw["failed"]),
    skipped: count(raw["skipped"]),
    runs: count(raw["runs"]),
    updated_at:
      typeof raw["updated_at"] === "string"
        ? raw["updated_at"]
        : EMPTY_BACKFILL_STATE.updated_at,
  };
}

/** Cursor that continues strictly after `target` (newest-first ordering). */
export function cursorAfter(target: BackfillTarget): BackfillCursor {
  return { timestamp_ms: target.timestamp_ms, remote_id: target.message_remote_id };
}

export class BackfillStateStore {
  constructor(
    private readonly path: string,
    private readonly logger: LoggerLike,
  ) {}

  async load(): Promise<BackfillState> {
    try {
      const raw = await readFile(this.path, "utf8");
      return parseBackfillState(JSON.parse(raw) as unknown);
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code !== "ENOENT") {
        this.logger.warn(
          { path: this.path, error: String((error as Error).message ?? error) },
          "media backfill state is unreadable; starting a new pass",
        );
      }
      return { ...EMPTY_BACKFILL_STATE };
    }
  }

  /** Write through a temporary file so a crash cannot truncate the cursor. */
  async save(state: BackfillState): Promise<void> {
    const payload = JSON.stringify({ ...state, updated_at: new Date().toISOString() }, null, 2);
    const tmp = `${this.path}.tmp`;
    try {
      await mkdir(dirname(this.path), { recursive: true });
      await writeFile(tmp, `${payload}\n`, "utf8");
      await rename(tmp, this.path);
    } catch (error) {
      this.logger.warn(
        { path: this.path, error: String((error as Error).message ?? error) },
        "could not persist media backfill state",
      );
    }
  }
}

export interface BackfillHooks {
  /** Media-less messages strictly older than `cursor`, newest first. */
  fetchPage(cursor: BackfillCursor | null, limit: number): Promise<BackfillTarget[]>;
  /** Archive one message; must never throw. */
  process(target: BackfillTarget): Promise<BackfillOutcome>;
  /** A backfill only runs while the WhatsApp session is connected. */
  isConnected(): boolean;
  sleep(ms: number): Promise<void>;
  log(
    level: "info" | "warn",
    event: string,
    fields: Record<string, unknown>,
  ): void;
  save(state: BackfillState): Promise<void>;
}

export interface BackfillOptions {
  /** Messages to process in this pass. */
  limit: number;
  /** Messages requested from the server per page. */
  pageSize: number;
  /** Throttle between two downloads, so WhatsApp does not rate-limit us. */
  delayMs: number;
  /** Hard cap on one pass, so a forgotten run cannot hammer the phone. */
  maxDurationMs: number;
  /** Log a progress line every N processed messages. */
  logEvery: number;
}

export interface BackfillSummary {
  processed: number;
  attached: number;
  requested: number;
  failed: number;
  skipped: number;
  /** Why the pass stopped. */
  stopped: "limit" | "exhausted" | "disconnected" | "duration" | "error";
  error: string | null;
  state: BackfillState;
}

/** What one pass reports to its caller (admin route / startup log). */
export interface BackfillReport {
  processed: number;
  attached: number;
  requested: number;
  failed: number;
  skipped: number;
  stopped: BackfillSummary["stopped"];
  error: string | null;
  /** Lifetime counters, so a resumed pass still shows the real backlog state. */
  totals: { processed: number; attached: number; failed: number };
}

/**
 * Bounded, throttled, resumable media backfill.
 *
 * It never deletes or rewrites anything: each message it reaches either gets
 * media attached (the server upgrades the existing row) or is left exactly as
 * it was. A message that cannot be fixed is skipped for this pass and counted.
 */
export async function runMediaBackfill(
  options: BackfillOptions,
  hooks: BackfillHooks,
  state: BackfillState,
): Promise<BackfillSummary> {
  const started = Date.now();
  const summary: BackfillSummary = {
    processed: 0,
    attached: 0,
    requested: 0,
    failed: 0,
    skipped: 0,
    stopped: "limit",
    error: null,
    state,
  };
  let cursor = state.cursor;
  state.runs += 1;
  hooks.log("info", "media backfill started", {
    limit: options.limit,
    cursor,
    totals: {
      processed: state.processed,
      attached: state.attached,
    },
  });

  try {
    while (summary.processed < options.limit) {
      if (!hooks.isConnected()) {
        summary.stopped = "disconnected";
        break;
      }
      if (Date.now() - started > options.maxDurationMs) {
        summary.stopped = "duration";
        break;
      }
      const remaining = options.limit - summary.processed;
      const page = await hooks.fetchPage(
        cursor,
        Math.min(options.pageSize, remaining),
      );
      if (page.length === 0) {
        // The whole backlog has been attempted once. Clear the cursor so the
        // next deliberate run starts a fresh pass instead of doing nothing.
        cursor = null;
        summary.stopped = "exhausted";
        break;
      }
      for (const target of page) {
        if (!hooks.isConnected()) {
          summary.stopped = "disconnected";
          break;
        }
        if (summary.processed >= options.limit) break;
        const outcome = await hooks.process(target);
        summary.processed += 1;
        summary[outcome] += 1;
        state.processed += 1;
        state[outcome] += 1;
        cursor = cursorAfter(target);
        state.cursor = cursor;
        if (summary.processed % options.logEvery === 0) {
          await hooks.save(state);
          hooks.log("info", "media backfill progress", {
            processed: summary.processed,
            attached: summary.attached,
            requested: summary.requested,
            failed: summary.failed,
            skipped: summary.skipped,
            cursor,
          });
        }
        if (summary.processed >= options.limit) break;
        if (!hooks.isConnected()) {
          summary.stopped = "disconnected";
          break;
        }
        await hooks.sleep(options.delayMs);
      }
      if (summary.stopped === "disconnected") break;
    }
  } catch (error) {
    summary.stopped = "error";
    summary.error = error instanceof Error ? error.message : String(error);
  }

  state.cursor = cursor;
  await hooks.save(state);
  summary.state = state;
  hooks.log(summary.error === null ? "info" : "warn", "media backfill finished", {
    processed: summary.processed,
    attached: summary.attached,
    requested: summary.requested,
    failed: summary.failed,
    skipped: summary.skipped,
    stopped: summary.stopped,
    error: summary.error,
  });
  return summary;
}
