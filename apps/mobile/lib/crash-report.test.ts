/**
 * The crash record is the only trace a phone crash leaves without a logcat:
 * it must stay bounded, survive corrupt storage, and never replace the
 * platform handler that was already installed.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ data: new Map<string, string>() }));

vi.mock("./settings", () => ({
  kvStore: {
    getItem: async (key: string) => store.data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      store.data.set(key, value);
    },
  },
}));

const CRASH_KEY = "ppipac.lastCrash.v1";

type Handler = (error: unknown, isFatal?: boolean) => void;

function installFakeErrorUtils(previous: Handler) {
  const handlers: Handler[] = [];
  (globalThis as { ErrorUtils?: unknown }).ErrorUtils = {
    getGlobalHandler: () => previous,
    setGlobalHandler: (handler: Handler) => {
      handlers.push(handler);
    },
  };
  return handlers;
}

let consoleError: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  store.data.clear();
  // The module caches the report in memory, so each test needs a fresh copy.
  vi.resetModules();
  delete (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  delete (globalThis as { ErrorUtils?: unknown }).ErrorUtils;
});

describe("describeCrash", () => {
  it("keeps the message and the stack, bounded", async () => {
    const { CRASH_MESSAGE_MAX, CRASH_STACK_MAX, describeCrash } = await import(
      "./crash-report"
    );
    const error = new Error("x".repeat(CRASH_MESSAGE_MAX + 50));
    error.stack = "s".repeat(CRASH_STACK_MAX + 50);

    const report = describeCrash(error, 1234, true);

    expect(report.message).toHaveLength(CRASH_MESSAGE_MAX);
    expect(report.message.endsWith("…")).toBe(true);
    expect(report.stack).toHaveLength(CRASH_STACK_MAX);
    expect(report.at).toBe(1234);
    expect(report.fatal).toBe(true);
  });

  it("handles a thrown string or nothing at all", async () => {
    const { describeCrash } = await import("./crash-report");

    expect(describeCrash("plain failure").message).toBe("plain failure");
    expect(describeCrash(undefined).message).toBe("Unknown error");
    expect(describeCrash(42).message).toBe("42");
  });

  it("formats the report for the clipboard", async () => {
    const { describeCrash, formatCrash } = await import("./crash-report");
    const report = describeCrash(new Error("boom"), 0, false);

    expect(formatCrash(report)).toContain("Error: boom");
    expect(formatCrash(report)).toContain("at 1970-01-01T00:00:00.000Z");
    expect(formatCrash(report)).toContain("boom");
  });
});

describe("stored crash", () => {
  it("records once and reads the same report back", async () => {
    const { recordCrash, readLastCrash } = await import("./crash-report");

    const recorded = recordCrash(new Error("kaput"), true);
    const stored = JSON.parse(store.data.get(CRASH_KEY) ?? "null");

    expect(stored).toMatchObject({ message: "kaput", fatal: true });
    expect(await readLastCrash()).toEqual(recorded);
  });

  it("repairs a corrupt stored value instead of throwing", async () => {
    store.data.set(CRASH_KEY, "{not json");
    const { readLastCrash } = await import("./crash-report");
    expect(await readLastCrash()).toBeNull();
  });

  it("ignores an object that is not a crash", async () => {
    store.data.set(CRASH_KEY, JSON.stringify({ message: 42 }));
    const { readLastCrash } = await import("./crash-report");
    expect(await readLastCrash()).toBeNull();
  });
});

describe("installCrashHandler", () => {
  it("records first, then runs the handler that was already installed", async () => {
    const previous = vi.fn();
    const handlers = installFakeErrorUtils(previous);
    const { getLastCrash, installCrashHandler } = await import("./crash-report");

    installCrashHandler();
    installCrashHandler();
    expect(handlers).toHaveLength(1);

    const boom = new Error("boom");
    handlers[0]?.(boom, true);

    expect(getLastCrash()).toMatchObject({ message: "boom", fatal: true });
    expect(previous).toHaveBeenCalledWith(boom, true);
    expect(store.data.has(CRASH_KEY)).toBe(true);
  });

  it("is a no-op where ErrorUtils does not exist", async () => {
    const { installCrashHandler } = await import("./crash-report");
    expect(() => installCrashHandler()).not.toThrow();
  });
});
