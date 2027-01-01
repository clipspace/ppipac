/**
 * Decisions behind the Google Drive file backup UI: which card, message, poll
 * interval and button to show for a server status.
 *
 * Pure on purpose, so all of it runs in the node test runner. This module is
 * kept identical in `apps/web/lib` and `apps/mobile/lib`. Every field it adds
 * to the status is optional: an older server simply does not send it, and the
 * UI then hides the file backup part.
 */

import type { DriveBackupStatus, DriveSettingsPatch } from "@ppipac/contracts";

import type { TranslationKey } from "./i18n";

export const DRIVE_MEDIA_STATES = [
  "off",
  "idle",
  "running",
  "paused",
  "waiting",
  "blocked",
  "done",
] as const;
export type DriveMediaState = (typeof DRIVE_MEDIA_STATES)[number];

export const DRIVE_MEDIA_REASONS = [
  "vault_locked",
  "drive_full",
  "access_revoked",
  "rate_limited",
  "offline",
] as const;
export type DriveMediaReason = (typeof DRIVE_MEDIA_REASONS)[number];

export interface DriveMediaProgress {
  /** `waiting` continues by itself, `blocked` needs the user. */
  state: DriveMediaState;
  reason: DriveMediaReason | null;
  retry_at: string | null;
  total_files: number;
  done_files: number;
  pending_files: number;
  failed_files: number;
  total_bytes: number;
  done_bytes: number;
  pending_bytes: number;
  failed_bytes: number;
  last_uploaded_at: string | null;
}

export const DRIVE_OFFLOAD_STATES = [
  "off",
  "running",
  "idle",
  "waiting",
  "stopped",
] as const;
export type DriveOffloadState = (typeof DRIVE_OFFLOAD_STATES)[number];

export const DRIVE_FETCH_BACK_STATES = ["running", "waiting", "blocked"] as const;

/** Files on their way back from Drive to the server. */
export interface DriveFetchBack {
  /** What happens to the connection when all files are back. */
  then: "keep" | "disconnect";
  remove_files: boolean;
  state: (typeof DRIVE_FETCH_BACK_STATES)[number];
  /** Kept as sent: a new reason still has to read as "waiting". */
  reason: string | null;
  retry_at: string | null;
  done_files: number;
  total_files: number;
  done_bytes: number;
  total_bytes: number;
  needed_bytes: number;
  free_bytes: number;
}

/** Old files that are kept only on Drive. */
export interface DriveOffload {
  enabled: boolean;
  older_than_days: number;
  state: DriveOffloadState;
  reason: string | null;
  files: number;
  bytes: number;
  /** Files whose only copy has disappeared from Drive. */
  lost_files: number;
  lost_bytes: number;
  fetch_back: DriveFetchBack | null;
}

export interface DriveStatusExtras {
  media_enabled?: boolean;
  prompt_dismissed?: boolean;
  disconnecting?: boolean;
  media?: DriveMediaProgress;
  offload?: DriveOffload;
}

export type DriveStatus = DriveBackupStatus & DriveStatusExtras;

export type DriveSettingsUpdate = DriveSettingsPatch & {
  media_enabled?: boolean;
  keep_old_only_on_drive?: boolean;
};

export const DRIVE_FILE_ERROR_CODES = [
  "missing_local",
  "read_failed",
  "upload_rejected",
  "integrity",
  "unknown",
] as const;
export type DriveFileErrorCode = (typeof DRIVE_FILE_ERROR_CODES)[number];

export interface DriveFileError {
  media_id: string;
  size: number;
  code: DriveFileErrorCode;
  at: string | null;
}

/* ------------------------------------------------------------- parsing */

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function oneOf<T extends string>(
  values: readonly T[],
  raw: unknown,
): T | null {
  return values.find((value) => value === raw) ?? null;
}

function count(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : 0;
}

function text(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

/** Undefined when the reply has no media part this client understands. */
export function parseDriveMedia(raw: unknown): DriveMediaProgress | undefined {
  const record = asRecord(raw);
  const state = oneOf(DRIVE_MEDIA_STATES, record?.state);
  if (!record || !state) return undefined;
  return {
    state,
    reason: oneOf(DRIVE_MEDIA_REASONS, record.reason),
    retry_at: text(record.retry_at),
    total_files: count(record.total_files),
    done_files: count(record.done_files),
    pending_files: count(record.pending_files),
    failed_files: count(record.failed_files),
    total_bytes: count(record.total_bytes),
    done_bytes: count(record.done_bytes),
    pending_bytes: count(record.pending_bytes),
    failed_bytes: count(record.failed_bytes),
    last_uploaded_at: text(record.last_uploaded_at),
  };
}

function parseFetchBack(raw: unknown): DriveFetchBack | null {
  const record = asRecord(raw);
  const state = oneOf(DRIVE_FETCH_BACK_STATES, record?.state);
  if (!record || !state) return null;
  return {
    then: record.then === "disconnect" ? "disconnect" : "keep",
    remove_files: record.remove_files === true,
    state,
    reason: text(record.reason),
    retry_at: text(record.retry_at),
    done_files: count(record.done_files),
    total_files: count(record.total_files),
    done_bytes: count(record.done_bytes),
    total_bytes: count(record.total_bytes),
    needed_bytes: count(record.needed_bytes),
    free_bytes: count(record.free_bytes),
  };
}

/** Undefined for a server that cannot keep files only on Drive. */
export function parseDriveOffload(raw: unknown): DriveOffload | undefined {
  const record = asRecord(raw);
  const state = oneOf(DRIVE_OFFLOAD_STATES, record?.state);
  if (!record || !state || typeof record.enabled !== "boolean") return undefined;
  return {
    enabled: record.enabled,
    older_than_days: count(record.older_than_days) || 30,
    state,
    reason: text(record.reason),
    files: count(record.files),
    bytes: count(record.bytes),
    lost_files: count(record.lost_files),
    lost_bytes: count(record.lost_bytes),
    fetch_back: parseFetchBack(record.fetch_back),
  };
}

/** Only the fields that arrived and make sense; absent ones stay absent. */
export function parseDriveStatusExtras(raw: unknown): DriveStatusExtras {
  const record = asRecord(raw);
  const extras: DriveStatusExtras = {};
  if (!record) return extras;
  for (const key of [
    "media_enabled",
    "prompt_dismissed",
    "disconnecting",
  ] as const) {
    const value = record[key];
    if (typeof value === "boolean") extras[key] = value;
  }
  const media = parseDriveMedia(record.media);
  if (media) extras.media = media;
  const offload = parseDriveOffload(record.offload);
  if (offload) extras.offload = offload;
  return extras;
}

export function parseDriveFileErrors(raw: unknown): DriveFileError[] {
  const entries = asRecord(raw)?.errors;
  if (!Array.isArray(entries)) return [];
  const errors: DriveFileError[] = [];
  for (const entry of entries) {
    const record = asRecord(entry);
    const id = text(record?.media_id);
    if (!record || !id) continue;
    errors.push({
      media_id: id,
      size: count(record.size),
      code: oneOf(DRIVE_FILE_ERROR_CODES, record.code) ?? "unknown",
      at: text(record.at),
    });
  }
  return errors;
}

/* ----------------------------------------------------------- decisions */

const RECONNECT_CODES = new Set([
  "reconnect_required",
  "google_reconnect_required",
  "invalid_grant",
  "drive_auth_failed",
]);

/** Whether the stored Google token needs a fresh OAuth consent. */
export function isReconnectCode(code: string | null | undefined): boolean {
  return Boolean(code && RECONNECT_CODES.has(code.trim().toLowerCase()));
}

/** Drive was connected before and Google no longer lets ppipac in. */
export function driveNeedsReconnect(
  status: Pick<DriveStatus, "last_error_code" | "media">,
): boolean {
  return (
    isReconnectCode(status.last_error_code) ||
    status.media?.reason === "access_revoked"
  );
}

/**
 * The invitation in the chat list. It is only for somebody who never connected
 * Drive: a revoked connection is explained in settings instead. A server that
 * does not send `prompt_dismissed` cannot remember "Not now", so no card.
 */
export function shouldShowDriveCard(
  status: DriveStatus | null | undefined,
  context: { storageMode: string | null; dismissedThisSession: boolean },
): boolean {
  if (!status || context.dismissedThisSession) return false;
  if (context.storageMode !== "encrypted") return false;
  return (
    status.configured &&
    !status.connected &&
    !status.disconnecting &&
    status.prompt_dismissed === false &&
    !driveNeedsReconnect(status)
  );
}

export const DRIVE_POLL_FAST_MS = 5_000;
export const DRIVE_POLL_SLOW_MS = 30_000;
/** How long to look closely after a switch that starts work on the server. */
export const DRIVE_SETTLE_MS = 20_000;

/** Delay before the next status request, or null when nothing will change. */
export function drivePollInterval(
  status: DriveStatus | null | undefined,
  options: { visible: boolean; settling?: boolean },
): number | null {
  if (!status || !options.visible) return null;
  if (status.disconnecting) return DRIVE_POLL_FAST_MS;
  if (!status.connected) return null;
  const fetchBack = status.offload?.fetch_back?.state;
  if (
    options.settling ||
    status.media?.state === "running" ||
    fetchBack === "running"
  ) {
    return DRIVE_POLL_FAST_MS;
  }
  // An older server without file progress keeps the original slow refresh.
  if (!status.media) return DRIVE_POLL_SLOW_MS;
  if (status.media.state === "waiting") return DRIVE_POLL_SLOW_MS;
  if (
    fetchBack === "waiting" ||
    status.offload?.state === "running" ||
    status.offload?.state === "waiting"
  ) {
    return DRIVE_POLL_SLOW_MS;
  }
  if (status.media.state === "idle" && status.media.pending_files > 0) {
    return DRIVE_POLL_SLOW_MS;
  }
  // A message backup is still on its way even when all files are done.
  return status.auto_enabled && status.dirty ? DRIVE_POLL_SLOW_MS : null;
}

export interface DriveMediaMessage {
  key: TranslationKey;
  tone: "info" | "warn";
  /** What the user can do about it, if anything. */
  action: "reconnect" | "retry" | null;
}

/** One sentence for the current state; null while file backup is off. */
export function driveMediaMessage(
  media: DriveMediaProgress,
): DriveMediaMessage | null {
  const info = (key: TranslationKey): DriveMediaMessage => ({
    key,
    tone: "info",
    action: null,
  });
  switch (media.state) {
    case "off":
      return null;
    case "running":
      return info("settings.backupDrive.media.running");
    case "paused":
      return info("settings.backupDrive.media.paused");
    case "idle":
    case "done":
      if (media.pending_files > 0) {
        return info("settings.backupDrive.media.idle");
      }
      if (media.failed_files > 0) {
        return media.done_files > 0
          ? info("settings.backupDrive.media.doneExcept")
          : {
              key: "settings.backupDrive.media.blocked",
              tone: "warn",
              action: "retry",
            };
      }
      return info(
        media.total_files === 0
          ? "settings.backupDrive.media.empty"
          : "settings.backupDrive.media.done",
      );
    case "waiting":
    case "blocked":
      break;
  }
  const blocked = media.state === "blocked";
  switch (media.reason) {
    case "vault_locked":
      return {
        key: "settings.backupDrive.media.locked",
        tone: "warn",
        action: null,
      };
    case "drive_full":
      return {
        key: "settings.backupDrive.media.driveFull",
        tone: "warn",
        action: "retry",
      };
    case "access_revoked":
      return {
        key: "settings.backupDrive.media.accessRevoked",
        tone: "warn",
        action: "reconnect",
      };
    case "rate_limited":
      if (!blocked) return info("settings.backupDrive.media.rateLimited");
      break;
    case "offline":
      if (!blocked) return info("settings.backupDrive.media.offline");
      break;
    case null:
      if (!blocked) return info("settings.backupDrive.media.waiting");
      break;
  }
  return {
    key: "settings.backupDrive.media.blocked",
    tone: "warn",
    action: "retry",
  };
}

/** Which of the two progress controls makes sense right now. */
export function driveMediaControl(
  media: DriveMediaProgress,
): "pause" | "resume" | null {
  if (media.state === "paused") return "resume";
  if (media.state === "running" || media.state === "waiting") return "pause";
  return media.state === "idle" && media.pending_files > 0 ? "pause" : null;
}

/** Whole percent by size, so one long video does not look like one photo. */
export function driveMediaPercent(media: DriveMediaProgress): number {
  const [done, total] =
    media.total_bytes > 0
      ? [media.done_bytes, media.total_bytes]
      : [media.done_files, media.total_files];
  if (total <= 0) return 0;
  const percent = Math.floor((Math.min(done, total) * 100) / total);
  // Rounding or a changing total must not claim the work is finished.
  return media.done_files < media.total_files ? Math.min(99, percent) : percent;
}

const FILE_ERROR_KEYS: Record<DriveFileErrorCode, TranslationKey> = {
  missing_local: "settings.backupDrive.media.error.missing_local",
  read_failed: "settings.backupDrive.media.error.read_failed",
  upload_rejected: "settings.backupDrive.media.error.upload_rejected",
  integrity: "settings.backupDrive.media.error.integrity",
  unknown: "settings.backupDrive.media.error.unknown",
};

export function driveFileErrorKey(code: DriveFileErrorCode): TranslationKey {
  return FILE_ERROR_KEYS[code];
}

/* ---------------------------------------------------------- formatting */

/** The Gen Z locale is English slang; `Intl` rejects its tag. */
export function driveIntlLocale(locale: string): string {
  return locale === "genz" ? "en" : locale || "en";
}

function formatNumber(value: number, locale: string, digits = 0): string {
  try {
    return new Intl.NumberFormat(driveIntlLocale(locale), {
      minimumFractionDigits: 0,
      maximumFractionDigits: digits,
    }).format(value);
  } catch {
    return String(Number(value.toFixed(digits)));
  }
}

export function formatDriveCount(value: number, locale: string): string {
  return formatNumber(value, locale);
}

const SIZE_UNITS: Record<string, readonly string[]> = {
  fr: ["o", "Ko", "Mo", "Go", "To"],
  ru: ["Б", "КБ", "МБ", "ГБ", "ТБ"],
  uk: ["Б", "КБ", "МБ", "ГБ", "ТБ"],
};
const DEFAULT_SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatDriveSize(bytes: number, locale: string): string {
  const units = SIZE_UNITS[locale] ?? DEFAULT_SIZE_UNITS;
  let value = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit > 0 && value < 10 ? 1 : 0;
  return `${formatNumber(value, locale, digits)} ${units[unit]}`;
}

/**
 * Whether the noun after "of {total}" is singular. Written out because Hermes
 * has no `Intl.PluralRules`; the sentence never needs the other plural forms.
 */
export function driveTotalIsSingular(total: number, locale: string): boolean {
  if (locale === "ru" || locale === "uk") {
    return total % 10 === 1 && total % 100 !== 11;
  }
  // French agrees with the uploaded count, see `driveProgressText`.
  return total === 1;
}

type Translate = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

/** "1,234 of 3,667 files uploaded, 420 MB left" in the user's language. */
export function driveProgressText(
  media: DriveMediaProgress,
  locale: string,
  t: Translate,
): string {
  const singular =
    locale === "fr"
      ? media.done_files < 2
      : driveTotalIsSingular(media.total_files, locale);
  const progress = t(
    singular
      ? "settings.backupDrive.media.progressOne"
      : "settings.backupDrive.media.progressOther",
    {
      done: formatDriveCount(media.done_files, locale),
      total: formatDriveCount(media.total_files, locale),
    },
  );
  if (media.pending_files === 0 || media.pending_bytes === 0) return progress;
  return t("settings.backupDrive.media.progressLeft", {
    progress,
    size: formatDriveSize(media.pending_bytes, locale),
  });
}

/** Clock time of the next automatic attempt; null once it has passed. */
export function formatDriveRetryTime(
  media: { state: string; retry_at: string | null },
  now: Date,
  locale: string,
): string | null {
  if (media.state !== "waiting" || !media.retry_at) return null;
  const at = new Date(media.retry_at);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return null;
  const sameDay = at.toDateString() === now.toDateString();
  try {
    return new Intl.DateTimeFormat(driveIntlLocale(locale), {
      ...(sameDay ? {} : { day: "numeric", month: "short" }),
      hour: "2-digit",
      minute: "2-digit",
    }).format(at);
  } catch {
    return `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  }
}

/* ------------------------------------------------------- request order */

export interface DriveTicket {
  readonly epoch: number;
}

/**
 * Keeps status replies in order. Only one status request runs at a time, and a
 * reply that was asked for before a newer action, or before the screen closed,
 * is dropped instead of flipping the UI back to an old state.
 */
export class DriveRequestGate {
  private alive = true;
  private epoch = 0;
  private poll: DriveTicket | null = null;

  open(): void {
    this.alive = true;
  }

  close(): void {
    this.alive = false;
    this.epoch += 1;
    this.poll = null;
  }

  /** Null when another status request is still running. */
  startPoll(): DriveTicket | null {
    if (this.poll) return null;
    this.poll = { epoch: this.epoch };
    return this.poll;
  }

  /** True when the reply may be shown. Always call it, also after a failure. */
  finishPoll(ticket: DriveTicket): boolean {
    if (this.poll === ticket) this.poll = null;
    return this.alive && ticket.epoch === this.epoch;
  }

  startAction(): DriveTicket {
    this.epoch += 1;
    return { epoch: this.epoch };
  }

  /** Accepting an action also outdates polls that started while it ran. */
  finishAction(ticket: DriveTicket): boolean {
    if (!this.alive || ticket.epoch !== this.epoch) return false;
    this.epoch += 1;
    return true;
  }
}
