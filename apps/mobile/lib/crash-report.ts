/**
 * The last uncaught JavaScript error, kept on this device.
 *
 * There is no agent token in the app (that lives on the server), so nothing is
 * uploaded. The handler records the error, and Settings → This device shows it
 * with a copy button: the next crash can be read out without a logcat.
 */

import { useSyncExternalStore } from "react";

import { kvStore } from "./settings";

export interface CrashReport {
  /** The error message, truncated. */
  message: string;
  /** The JS stack, truncated. Empty when the error carried none. */
  stack: string;
  /** Epoch milliseconds. */
  at: number;
  /** True when the platform considered it fatal. */
  fatal: boolean;
}

const CRASH_KEY = "ppipac.lastCrash.v1";

/** Long enough to be useful, short enough to stay a pref, not a log file. */
export const CRASH_MESSAGE_MAX = 500;
export const CRASH_STACK_MAX = 4000;

function truncate(value: string, max: number): string {
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1)}…`;
}

/** Turn anything thrown into the bounded shape that is stored. */
export function describeCrash(
  error: unknown,
  at: number = Date.now(),
  fatal = false,
): CrashReport {
  const message =
    error instanceof Error
      ? error.message || error.name || "Error"
      : typeof error === "string" && error
        ? error
        : (() => {
            try {
              return String(error ?? "Unknown error");
            } catch {
              return "Unknown error";
            }
          })();
  const stack =
    error instanceof Error && typeof error.stack === "string" ? error.stack : "";
  return {
    message: truncate(message, CRASH_MESSAGE_MAX),
    stack: truncate(stack, CRASH_STACK_MAX),
    at,
    fatal,
  };
}

/** What the copy button puts on the clipboard: readable, with the stack. */
export function formatCrash(report: CrashReport): string {
  const when = new Date(report.at).toISOString();
  const head = `${report.fatal ? "Fatal" : "Error"}: ${report.message}`;
  return [head, `at ${when}`, report.stack].filter(Boolean).join("\n");
}

/** Repair whatever was stored, including an older or corrupt shape. */
export function normalizeCrash(value: unknown): CrashReport | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.message !== "string" || !record.message) return null;
  return {
    message: truncate(record.message, CRASH_MESSAGE_MAX),
    stack:
      typeof record.stack === "string"
        ? truncate(record.stack, CRASH_STACK_MAX)
        : "",
    at:
      typeof record.at === "number" && Number.isFinite(record.at)
        ? record.at
        : 0,
    fatal: record.fatal === true,
  };
}

let lastCrash: CrashReport | null = null;
let loaded = false;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

async function loadLastCrash(): Promise<void> {
  if (loaded) return;
  loading ??= (async () => {
    try {
      const raw = await kvStore.getItem(CRASH_KEY);
      // A crash recorded while the read was in flight is newer than the
      // stored one; do not let the slow disk answer overwrite it.
      if (!loaded) lastCrash = raw ? normalizeCrash(JSON.parse(raw)) : null;
    } catch {
      if (!loaded) lastCrash = null;
    }
    loaded = true;
    notify();
  })();
  await loading;
}

/** The in-memory value; null until the stored one has been read. */
export function getLastCrash(): CrashReport | null {
  return lastCrash;
}

export async function readLastCrash(): Promise<CrashReport | null> {
  await loadLastCrash();
  return lastCrash;
}

/**
 * Store the error and tell the settings row. Never awaited from an error
 * handler: the write is fired and forgotten, and the in-memory copy is what
 * the UI reads even if the disk write fails.
 */
export function recordCrash(error: unknown, fatal = false): CrashReport {
  const report = describeCrash(error, Date.now(), fatal);
  lastCrash = report;
  loaded = true;
  notify();
  console.error(
    `ppipac ${fatal ? "fatal" : "uncaught"} error: ${report.message}`,
    report.stack,
  );
  void kvStore
    .setItem(CRASH_KEY, JSON.stringify(report))
    .catch(() => {
      // A pref that cannot be written is still shown for this run.
    });
  return report;
}

interface ErrorUtilsLike {
  getGlobalHandler?: () =>
    | ((error: unknown, isFatal?: boolean) => void)
    | undefined;
  setGlobalHandler?: (
    handler: ((error: unknown, isFatal?: boolean) => void) | undefined,
  ) => void;
}

let installed = false;

/**
 * Record uncaught JS errors, then hand them to the handler that was already
 * installed so the dev overlay and the platform's own reporting keep working.
 * Idempotent; a no-op where `ErrorUtils` does not exist (web, tests).
 */
export function installCrashHandler(): void {
  if (installed) return;
  const utils = (globalThis as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!utils?.setGlobalHandler) return;
  const previous = utils.getGlobalHandler?.();
  utils.setGlobalHandler((error, isFatal) => {
    try {
      recordCrash(error, Boolean(isFatal));
    } catch {
      // Recording must never mask the error it is recording.
    }
    try {
      previous?.(error, isFatal);
    } catch {
      // The old handler failed too; there is nothing left to report to.
    }
  });
  installed = true;
}

export function useLastCrash(): CrashReport | null {
  return useSyncExternalStore(
    (listener) => {
      void loadLastCrash();
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getLastCrash,
    getLastCrash,
  );
}
