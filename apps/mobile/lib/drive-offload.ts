/**
 * Texts and choices around files that are only on Google Drive.
 *
 * Pure like `drive-media.ts`, and kept identical in `apps/web/lib` and
 * `apps/mobile/lib`. Without `offload` in the status (an older server) nothing
 * of this is shown.
 */

import {
  formatDriveCount,
  formatDriveSize,
  type DriveFetchBack,
  type DriveOffload,
} from "./drive-media";
import { missingMediaKey } from "./drive-restore";
import type { TranslationKey } from "./i18n";

const O = "settings.backupDrive.offload";

type Translate = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

export interface OffloadMessage {
  key: TranslationKey;
  tone: "info" | "warn";
  /** `resume` lets the server remove files again after a failed test. */
  action: "reconnect" | "resume" | "disconnect" | null;
}

const info = (key: TranslationKey): OffloadMessage => ({
  key,
  tone: "info",
  action: null,
});

const warn = (
  key: TranslationKey,
  action: OffloadMessage["action"] = null,
): OffloadMessage => ({ key, tone: "warn", action });

function waitingMessage(reason: string | null): OffloadMessage {
  switch (reason) {
    case "vault_locked":
      return warn(`${O}.wait.locked`);
    case "offline":
      return info(`${O}.wait.offline`);
    case "rate_limited":
      return info(`${O}.wait.rateLimited`);
    case "access_revoked":
      return warn("settings.backupDrive.media.accessRevoked", "reconnect");
    case "paused":
      return warn(`${O}.wait.paused`);
    case "restoring":
      return info(`${O}.wait.restoring`);
    case "no_recent_archive":
      return warn(`${O}.wait.noArchive`);
    case "server_disk_full":
      return warn(`${O}.back.diskFull`);
    default:
      return info(`${O}.wait.other`);
  }
}

/** Whether the server frees space, and why not; null while it is off. */
export function offloadMessage(offload: DriveOffload): OffloadMessage | null {
  switch (offload.state) {
    case "off":
      return null;
    case "running":
      return info(`${O}.running`);
    case "idle":
      return info(`${O}.idle`);
    case "stopped":
      return warn(`${O}.stopped`, "resume");
    case "waiting":
      return waitingMessage(offload.reason);
  }
}

export function fetchBackMessage(back: DriveFetchBack): OffloadMessage {
  if (back.state === "running") return info(`${O}.back.running`);
  if (back.state === "waiting") return waitingMessage(back.reason);
  if (back.reason === "files_lost") {
    return warn(`${O}.back.filesLost`, "disconnect");
  }
  return warn(
    back.reason === "drive_not_connected"
      ? "settings.backupDrive.error.notConnected"
      : "settings.backupDrive.media.accessRevoked",
    "reconnect",
  );
}

/** What will happen to Drive when the files are back; null when nothing. */
export function fetchBackEndKey(back: DriveFetchBack): TranslationKey | null {
  if (back.then === "keep") return null;
  return back.remove_files ? `${O}.back.thenRemove` : `${O}.back.thenDisconnect`;
}

export function fetchBackPercent(back: DriveFetchBack): number {
  const [done, total] =
    back.total_bytes > 0
      ? [back.done_bytes, back.total_bytes]
      : [back.done_files, back.total_files];
  if (total <= 0) return 0;
  const percent = Math.floor((Math.min(done, total) * 100) / total);
  return back.done_files < back.total_files ? Math.min(99, percent) : percent;
}

export function fetchBackProgressText(
  back: DriveFetchBack,
  locale: string,
  t: Translate,
): string {
  return t("settings.backupDrive.restore.filesProgress", {
    done: formatDriveCount(back.done_files, locale),
    total: formatDriveCount(back.total_files, locale),
    doneSize: formatDriveSize(back.done_bytes, locale),
    totalSize: formatDriveSize(back.total_bytes, locale),
  });
}

export function filesAndSize(
  files: number,
  bytes: number,
  locale: string,
): { files: string; size: string } {
  return {
    files: formatDriveCount(files, locale),
    size: formatDriveSize(bytes, locale),
  };
}

/** Bringing back is offered while files are only on Drive and none are coming. */
export function canFetchBack(offload: DriveOffload | undefined): boolean {
  return Boolean(offload && offload.files > 0 && !offload.fetch_back);
}

/* ------------------------------------------------------- failed requests */

/** The web client keeps the details, the shared one the whole reply. */
function detailsOf(cause: unknown): Record<string, unknown> {
  const error = cause as {
    details?: unknown;
    body?: { error?: { details?: unknown } | null } | null;
  } | null;
  const details = error?.details ?? error?.body?.error?.details;
  return details && typeof details === "object"
    ? (details as Record<string, unknown>)
    : {};
}

function codeOf(cause: unknown): string | null {
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : null;
}

function amount(raw: unknown): number | null {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? Math.floor(raw)
    : null;
}

export interface OnlyOnDrive {
  files: number;
  bytes: number;
  /** They have disappeared from Drive; bringing them back is no choice. */
  lost: boolean;
}

/**
 * What a disconnect would take away, from the refusal of the server; null for
 * any other failure. Files already lost count as well: they are given up too.
 */
export function onlyOnDrive(
  cause: unknown,
  offload: DriveOffload | undefined,
): OnlyOnDrive | null {
  if (codeOf(cause) !== "files_only_on_drive") return null;
  const details = detailsOf(cause);
  const files = amount(details.files) ?? offload?.files ?? 0;
  const bytes = amount(details.bytes) ?? offload?.bytes ?? 0;
  if (files > 0) return { files, bytes, lost: false };
  return {
    files: amount(details.lost_files) ?? offload?.lost_files ?? 0,
    bytes: offload?.lost_bytes ?? 0,
    lost: true,
  };
}

/** The sentence for a failed offload request; null when it is not one. */
export function offloadErrorText(
  cause: unknown,
  locale: string,
  t: Translate,
): string | null {
  switch (codeOf(cause)) {
    case "server_disk_full": {
      const details = detailsOf(cause);
      const needed = amount(details.needed_bytes);
      const free = amount(details.free_bytes);
      const full = t(`${O}.back.diskFull`);
      if (needed === null || free === null) return full;
      return `${full} ${t(`${O}.back.diskNumbers`, {
        needed: formatDriveSize(needed, locale),
        free: formatDriveSize(free, locale),
      })}`;
    }
    case "fetch_back_in_progress":
      return t(`${O}.back.inProgress`);
    case "drive_disconnecting":
      return t("settings.backupDrive.disconnecting");
    default:
      return null;
  }
}

/* --------------------------------------------------------- opening files */

/** How long a file may load before the wait is explained. */
export const SLOW_FILE_MS = 2_500;

/**
 * Why a file cannot be opened, for every code of `GET /media/:id` that has
 * something to do with Drive or a restore; null for other failures.
 */
export function mediaErrorKey(
  code: string | null | undefined,
): TranslationKey | null {
  switch (code) {
    case "media_drive_unreachable":
      return `${O}.file.unreachable`;
    case "media_drive_access":
      return `${O}.file.access`;
    case "media_lost":
      return `${O}.file.lost`;
    case "media_damaged":
      return `${O}.file.damaged`;
    case "server_disk_full":
      return `${O}.file.diskFull`;
    case "locked":
    case "vault_locked":
      return `${O}.file.locked`;
    default:
      return missingMediaKey(code);
  }
}

/** The same for the body of a failed download, which only has the text. */
export function mediaErrorKeyFromBody(body: string): TranslationKey | null {
  try {
    const envelope = JSON.parse(body) as { error?: { code?: unknown } } | null;
    const code = envelope?.error?.code;
    return typeof code === "string" ? mediaErrorKey(code) : null;
  } catch {
    return null;
  }
}
