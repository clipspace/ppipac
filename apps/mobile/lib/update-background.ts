/**
 * Pure decisions for the background APK update, kept free of Expo and React so
 * they can be tested in Node without the native modules.
 *
 * A headless WorkManager run gets one short window: it checks the manifest,
 * continues the resumable APK download from the bytes already on disk, and
 * posts "Update ready to install". Android can never install an APK silently,
 * so the task stops after verification; the installer still needs a person.
 */

import { canDownloadOnCurrentNetwork, type UpdateNetwork } from "./update-network";
import type { MobileUpdate } from "./update-manifest";

/** Bytes already on disk for one release, as `partialDownload` reports them. */
export interface BackgroundPartial {
  written: number;
  total: number;
}

export type BackgroundSkipReason =
  | "modules-missing"
  | "auto-update-off"
  | "network"
  | "notifications-off"
  | "no-update"
  | "up-to-date"
  | "already-ready";

export type BackgroundPlan =
  | { kind: "skip"; reason: BackgroundSkipReason }
  /** Continue (or start) the download; `offset` is the Range byte count. */
  | { kind: "download"; offset: number; total: number }
  /** Every byte is on disk: verify the sha256 and announce it. */
  | { kind: "verify"; written: number; total: number };

export interface BackgroundPlanInput {
  /** The newer release, or null when the feed has nothing for this build. */
  update: MobileUpdate | null;
  /** `versionCode` of the running APK. */
  currentCode: number;
  /** The "Automatic updates" preference. */
  autoUpdate: boolean;
  /** Current connection; only Wi-Fi/ethernet may download automatically. */
  network: UpdateNetwork;
  /** Whether expo-background-task and expo-task-manager are in this APK. */
  modulesAvailable: boolean;
  /** Whether the notification permission is granted. */
  notificationsPermitted: boolean;
  /** Bytes already on disk for this release, or null. */
  partial: BackgroundPartial | null;
  /** Whether this release was already verified and announced. */
  ready: boolean;
}

/** A positive byte count, or 0 for anything malformed. */
function bytes(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : 0;
}

/**
 * Whether the headless run should download, verify or do nothing.
 *
 * The order matters: the cheap gates (modules, preference, permission) run
 * before the manifest is trusted, and a complete partial is verified instead
 * of being downloaded again. A partial larger than the release is corrupt and
 * must restart from zero rather than send an impossible Range request.
 */
export function planBackgroundUpdate(
  input: BackgroundPlanInput,
): BackgroundPlan {
  if (!input.modulesAvailable) {
    return { kind: "skip", reason: "modules-missing" };
  }
  if (!input.autoUpdate) return { kind: "skip", reason: "auto-update-off" };
  if (!canDownloadOnCurrentNetwork(input.network)) {
    return { kind: "skip", reason: "network" };
  }
  if (!input.notificationsPermitted) {
    return { kind: "skip", reason: "notifications-off" };
  }

  const update = input.update;
  if (!update) return { kind: "skip", reason: "no-update" };

  const code = bytes(update.versionCode);
  const current = bytes(input.currentCode);
  if (code > 0 && current > 0 && code <= current) {
    return { kind: "skip", reason: "up-to-date" };
  }

  const written = bytes(input.partial?.written);
  const total = bytes(input.partial?.total);
  if (total > 0 && written > total) {
    return { kind: "download", offset: 0, total };
  }
  if (total > 0 && written >= total) {
    return input.ready
      ? { kind: "skip", reason: "already-ready" }
      : { kind: "verify", written: total, total };
  }
  return { kind: "download", offset: written, total };
}

/** Stable id of a verified APK, so a ready file is not re-hashed every run. */
export function backgroundReadyId(update: MobileUpdate): string {
  const sha = update.sha256?.trim().toLowerCase() ?? "";
  return `${update.versionCode}:${sha}`;
}

/**
 * How long a headless run may download. WorkManager stops a worker after ten
 * minutes; leaving two minutes of headroom lets the pause write its offset.
 */
export const BACKGROUND_BUDGET_MS = 8 * 60 * 1000;

/** The instant this run must stop downloading. */
export function backgroundDeadline(
  now: number,
  budgetMs: number = BACKGROUND_BUDGET_MS,
): number {
  return now + Math.max(0, budgetMs);
}

/**
 * Whether it is still worth starting a download: a run with less than a minute
 * left would only create a partial and pause it again.
 */
export function hasDownloadBudget(
  deadline: number,
  now: number,
  minimumMs = 60_000,
): boolean {
  return deadline - now >= minimumMs;
}
