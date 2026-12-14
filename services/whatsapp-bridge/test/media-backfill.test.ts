import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import type { LoggerLike } from "../src/events.js";
import {
  BackfillStateStore,
  EMPTY_BACKFILL_STATE,
  cursorAfter,
  parseBackfillState,
  runMediaBackfill,
  type BackfillHooks,
  type BackfillState,
  type BackfillTarget,
} from "../src/whatsapp/media-backfill.js";

const logger: LoggerLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  child: () => logger,
};

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function target(index: number): BackfillTarget {
  return {
    chat_remote_id: "120363000000000000@g.us",
    message_remote_id: `MSG-${index}`,
    kind: "image",
    timestamp_ms: 1_000 - index,
    from_me: false,
  };
}

describe("backfill state", () => {
  it("round-trips the cursor and counters through the state file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "ppipac-backfill-"));
    directories.push(directory);
    const path = join(directory, "state.json");
    const store = new BackfillStateStore(path, logger);

    const loaded = await store.load();
    expect(loaded.cursor).toBeNull();

    await store.save({
      ...loaded,
      cursor: { timestamp_ms: 42, remote_id: "MSG-1" },
      processed: 3,
      attached: 2,
      runs: 1,
    });
    const again = await store.load();
    expect(again.cursor).toEqual({ timestamp_ms: 42, remote_id: "MSG-1" });
    expect(again.processed).toBe(3);
    expect(again.attached).toBe(2);
    expect(again.runs).toBe(1);
    // Written atomically through a temp file, so no `.tmp` is left behind.
    await expect(readFile(`${path}.tmp`, "utf8")).rejects.toThrow();
  });

  it("restarts the pass instead of crashing on a corrupt file", () => {
    expect(parseBackfillState({ cursor: { timestamp_ms: "x" } }).cursor).toBeNull();
    expect(parseBackfillState("nonsense").processed).toBe(0);
  });
});

describe("runMediaBackfill", () => {
  const options = {
    limit: 20,
    pageSize: 10,
    delayMs: 0,
    maxDurationMs: 60_000,
    logEvery: 100,
  };

  function hooks(
    overrides: Partial<BackfillHooks> & {
      pages?: BackfillTarget[][];
      outcome?: (target: BackfillTarget) => Promise<"attached" | "requested" | "failed">;
    } = {},
  ): { hooks: BackfillHooks; processed: BackfillTarget[]; saved: BackfillState[] } {
    const pages = overrides.pages ?? [[target(0), target(1)]];
    const processed: BackfillTarget[] = [];
    const saved: BackfillState[] = [];
    let page = 0;
    const built: BackfillHooks = {
      fetchPage: async (_cursor, limit) => (pages[page++] ?? []).slice(0, limit),
      process: async (entry) => {
        processed.push(entry);
        return overrides.outcome === undefined ? "attached" : overrides.outcome(entry);
      },
      isConnected: () => true,
      sleep: async () => {},
      log: () => {},
      save: async (state) => {
        saved.push({ ...state });
      },
      ...overrides,
    };
    return { hooks: built, processed, saved };
  }

  it("processes at most the requested number of messages", async () => {
    const pages = [Array.from({ length: 10 }, (_unused, index) => target(index))];
    const { hooks: built, processed } = hooks({ pages });
    const summary = await runMediaBackfill(
      { ...options, limit: 10 },
      built,
      {
        ...EMPTY_BACKFILL_STATE,
      },
    );
    expect(summary.processed).toBe(10);
    expect(summary.attached).toBe(10);
    expect(processed).toHaveLength(10);
    expect(summary.stopped).toBe("limit");
  });

  it("resumes after the saved cursor instead of redoing the first page", async () => {
    const cursors: Array<unknown> = [];
    const { hooks: built } = hooks({
      fetchPage: async (cursor) => {
        cursors.push(cursor);
        return [target(0)];
      },
      pages: undefined,
    });
    await runMediaBackfill(
      { ...options, limit: 2 },
      built,
      { ...EMPTY_BACKFILL_STATE, cursor: { timestamp_ms: 9_999, remote_id: "OLD" } },
    );
    expect(cursors[0]).toEqual({ timestamp_ms: 9_999, remote_id: "OLD" });
    // The second page starts strictly after the message just handled.
    expect(cursors[1]).toEqual(cursorAfter(target(0)));
  });

  it("stops cleanly when WhatsApp disconnects mid-pass", async () => {
    let connected = true;
    const { hooks: built, processed } = hooks({
      pages: [Array.from({ length: 10 }, (_unused, index) => target(index))],
      isConnected: () => connected,
      process: async (entry) => {
        processed.push(entry);
        // Disconnect after the first success, as a dropped socket would.
        connected = false;
        return "attached";
      },
    });
    const summary = await runMediaBackfill(options, built, { ...EMPTY_BACKFILL_STATE });
    expect(summary.stopped).toBe("disconnected");
    expect(processed).toHaveLength(1);
    expect(summary.processed).toBe(1);
  });

  it("clears the cursor when the whole backlog has been attempted", async () => {
    const { hooks: built, saved } = hooks();
    const state: BackfillState = {
      ...EMPTY_BACKFILL_STATE,
      cursor: { timestamp_ms: 1_000, remote_id: "MSG-0" },
    };
    const summary = await runMediaBackfill(options, built, state);
    expect(summary.stopped).toBe("exhausted");
    expect(summary.state.cursor).toBeNull();
    expect(saved.at(-1)?.cursor).toBeNull();
  });

  it("counts failures without aborting the pass", async () => {
    const { hooks: built } = hooks({
      pages: [Array.from({ length: 4 }, (_unused, index) => target(index))],
      outcome: async (entry) =>
        entry.message_remote_id === "MSG-1" ? "failed" : "attached",
    });
    const summary = await runMediaBackfill(options, built, { ...EMPTY_BACKFILL_STATE });
    expect(summary.processed).toBe(4);
    expect(summary.attached).toBe(3);
    expect(summary.failed).toBe(1);
  });
});
