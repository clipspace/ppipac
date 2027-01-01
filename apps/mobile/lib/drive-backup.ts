//Co-created by ai DeepSeek V4.1 Flash 1214
import { isApiError } from "@ppipac/client-core";
import type {
  DriveBackupFile,
  DriveBackupList,
  DriveBackupStatus,
} from "@ppipac/contracts";

import {
  formatDriveSize,
  parseDriveStatusExtras,
  type DriveStatus,
} from "./drive-media";
import { formatBytes, formatFullTimestamp } from "./format";
import type { TranslationKey } from "./i18n";

export { isReconnectCode } from "./drive-media";

export const DRIVE_RETENTION_MIN = 1;
export const DRIVE_RETENTION_MAX = 100;
export const DRIVE_RETENTION_DEFAULT = 10;

export type DriveCallbackResult = "connected" | "error";

export const DRIVE_CALLBACK_REASONS = [
  "oauth_denied",
  "missing_code",
  "oauth_failed",
  "no_refresh_token",
  "other_google_account",
] as const;

export type DriveCallbackReason =
  | (typeof DRIVE_CALLBACK_REASONS)[number]
  | "unknown";

export interface DriveCallbackOutcome {
  result: DriveCallbackResult;
  reason: DriveCallbackReason | null;
}

const CALLBACK_REASON_SET = new Set<string>(DRIVE_CALLBACK_REASONS);

function normalizeCallbackReason(raw: unknown): DriveCallbackReason {
  const value = typeof raw === "string" ? raw.trim() : "";
  return CALLBACK_REASON_SET.has(value)
    ? (value as (typeof DRIVE_CALLBACK_REASONS)[number])
    : "unknown";
}

function firstParam(value: unknown): unknown {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Read the OAuth callback outcome from expo-router search params
 * (`ppipac://settings?drive=connected` or `?drive=error&reason=...`).
 * Values can arrive as `string[]` on repeated query keys.
 */
export function parseDriveCallbackParams(
  params:
    | { drive?: unknown; reason?: unknown }
    | null
    | undefined,
): DriveCallbackOutcome | null {
  if (!params) return null;
  const drive = firstParam(params.drive);
  if (drive === "connected") {
    return { result: "connected", reason: null };
  }
  if (drive === "error") {
    return {
      result: "error",
      reason: normalizeCallbackReason(firstParam(params.reason)),
    };
  }
  return null;
}

/**
 * Read the OAuth callback outcome from a URL query string, mirroring the web
 * client: `?drive=connected` or `?drive=error&reason=<code>`.
 */
export function parseDriveCallbackQuery(
  search: string,
): DriveCallbackOutcome | null {
  const raw = search.trim();
  if (!raw) return null;
  const params = new URLSearchParams(
    raw.startsWith("?") ? raw.slice(1) : raw,
  );
  return parseDriveCallbackParams({
    drive: params.get("drive"),
    reason: params.get("reason"),
  });
}

export function driveCallbackToast(outcome: DriveCallbackOutcome): {
  key: TranslationKey;
  tone: "success" | "error";
} {
  if (outcome.result === "connected") {
    return { key: "settings.backupDrive.callback.connected", tone: "success" };
  }
  switch (outcome.reason) {
    case "oauth_denied":
      return { key: "settings.backupDrive.callback.oauth_denied", tone: "error" };
    case "missing_code":
      return { key: "settings.backupDrive.callback.missing_code", tone: "error" };
    case "oauth_failed":
      return { key: "settings.backupDrive.callback.oauth_failed", tone: "error" };
    case "no_refresh_token":
      return {
        key: "settings.backupDrive.callback.no_refresh_token",
        tone: "error",
      };
    case "other_google_account":
      return { key: "settings.backupDrive.offload.otherAccount", tone: "error" };
    default:
      return { key: "settings.backupDrive.callback.error", tone: "error" };
  }
}

/** The server's stable error code, if the failure came from the API. */
export function driveErrorCode(error: unknown): string | null {
  return isApiError(error) ? error.code : null;
}

const DRIVE_ERROR_KEYS: Record<string, TranslationKey> = {
  drive_not_configured: "settings.backupDrive.error.notConfigured",
  encrypted_required: "settings.backupDrive.error.storageRequired",
  plain_mode: "settings.backupDrive.error.storageRequired",
  plain_mode_unsupported: "settings.backupDrive.error.storageRequired",
  storage_mode_unsupported: "settings.backupDrive.error.storageRequired",
  reconnect_required: "settings.backupDrive.error.reconnect",
  google_reconnect_required: "settings.backupDrive.error.reconnect",
  invalid_grant: "settings.backupDrive.error.reconnect",
  drive_auth_failed: "settings.backupDrive.error.reconnect",
  locked: "settings.backupDrive.error.locked",
  vault_locked: "settings.backupDrive.error.locked",
  restore_in_progress: "settings.backupDrive.restore.error.running",
  drive_not_connected: "settings.backupDrive.error.notConnected",
  drive_unavailable: "settings.backupDrive.error.unavailable",
  drive_rate_limited: "settings.backupDrive.error.rateLimited",
  drive_upload_failed: "settings.backupDrive.error.upload",
  archive_failed: "settings.backupDrive.error.upload",
  drive_folder_failed: "settings.backupDrive.error.folder",
  drive_list_failed: "settings.backupDrive.error.list",
  drive_delete_failed: "settings.backupDrive.error.delete",
  drive_malformed_response: "settings.backupDrive.error.malformed",
};

export function driveErrorKey(code: string | null | undefined): TranslationKey {
  const normalized = code?.trim().toLowerCase() ?? "";
  return DRIVE_ERROR_KEYS[normalized] ?? "settings.backupDrive.error.generic";
}

export function driveErrorKeyFor(error: unknown): TranslationKey {
  if (isApiError(error)) {
    if (error.status === 401 || error.code === "unauthorized") {
      return "settings.backupDrive.error.session";
    }
    return driveErrorKey(error.code);
  }
  return driveErrorKey(null);
}

export function isDriveLockedError(error: unknown): boolean {
  return (
    isApiError(error) &&
    (error.status === 423 ||
      error.code === "locked" ||
      error.code === "vault_locked")
  );
}

export function isDriveNotConnectedError(error: unknown): boolean {
  return isApiError(error) && error.code === "drive_not_connected";
}

export function isAbortError(error: unknown): boolean {
  return isApiError(error) && error.code === "aborted";
}

/** Only follow Google's HTTPS OAuth page from the server-supplied auth_url. */
export function isSafeDriveAuthUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    if (url.username || url.password) return false;
    return (
      url.hostname === "accounts.google.com" ||
      url.hostname.endsWith(".google.com")
    );
  } catch {
    return false;
  }
}

/**
 * Relative time for recent backups (< 7 days), localized absolute date after.
 * Returns null when the timestamp is missing or unparseable.
 */
export function formatDriveBackupTime(
  value: string | null | undefined,
  now: Date = new Date(),
  locale = "en",
): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const diffMs = date.getTime() - now.getTime();
  const abs = Math.abs(diffMs);
  if (abs < 7 * 24 * 60 * 60 * 1000) {
    const rtf = relativeTimeFormat(locale);
    if (rtf) {
      const sign = diffMs < 0 ? -1 : 1;
      if (abs < 45_000) return rtf.format(0, "second");
      if (abs < 45 * 60_000) {
        return rtf.format(sign * Math.round(abs / 60_000), "minute");
      }
      if (abs < 22 * 60 * 60_000) {
        return rtf.format(sign * Math.round(abs / 3_600_000), "hour");
      }
      return rtf.format(sign * Math.round(abs / 86_400_000), "day");
    }
    return fallbackRelativeTime(diffMs, abs);
  }
  return formatFullTimestamp(date);
}

function relativeTimeFormat(locale: string): Intl.RelativeTimeFormat | null {
  if (
    typeof Intl === "undefined" ||
    typeof Intl.RelativeTimeFormat !== "function"
  ) {
    return null;
  }
  try {
    return new Intl.RelativeTimeFormat(locale || "en", { numeric: "auto" });
  } catch {
    try {
      return new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    } catch {
      return null;
    }
  }
}

function fallbackRelativeTime(diffMs: number, abs: number): string {
  if (abs < 45_000) return "now";
  const sign = diffMs < 0 ? -1 : 1;
  const suffix = sign < 0 ? "ago" : "from now";
  if (abs < 45 * 60_000) {
    const minutes = Math.max(1, Math.round(abs / 60_000));
    return `${minutes} minute${minutes === 1 ? "" : "s"} ${suffix}`;
  }
  if (abs < 22 * 60 * 60_000) {
    const hours = Math.max(1, Math.round(abs / 3_600_000));
    return `${hours} hour${hours === 1 ? "" : "s"} ${suffix}`;
  }
  const days = Math.max(1, Math.round(abs / 86_400_000));
  return `${days} day${days === 1 ? "" : "s"} ${suffix}`;
}

export function formatDriveBackupSize(
  bytes: number | null | undefined,
  locale?: string,
): string | null {
  if (bytes === null || bytes === undefined) return null;
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (locale) return formatDriveSize(bytes, locale);
  const formatted = formatBytes(bytes);
  return formatted || null;
}

export function parseRetentionKeep(raw: string | number): number | null {
  if (typeof raw === "number") {
    return Number.isInteger(raw) &&
      raw >= DRIVE_RETENTION_MIN &&
      raw <= DRIVE_RETENTION_MAX
      ? raw
      : null;
  }
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  if (
    !Number.isInteger(value) ||
    value < DRIVE_RETENTION_MIN ||
    value > DRIVE_RETENTION_MAX
  ) {
    return null;
  }
  return value;
}

/** One stepper tap on the retention count, clamped to the server range. */
export function stepRetentionKeep(current: number, delta: number): number {
  const base = Number.isFinite(current)
    ? Math.round(current)
    : DRIVE_RETENTION_DEFAULT;
  const step = Number.isFinite(delta) ? Math.round(delta) : 0;
  return Math.min(
    DRIVE_RETENTION_MAX,
    Math.max(DRIVE_RETENTION_MIN, base + step),
  );
}

function nullableString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function nonNegativeInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

/**
 * Fill an older or partial status reply with contract defaults so the UI can
 * render every field without holes. Returns null for a non-object reply.
 */
export function normalizeDriveBackupStatus(
  raw: unknown,
): DriveStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const size =
    typeof record.last_backup_size === "number" &&
    Number.isFinite(record.last_backup_size) &&
    record.last_backup_size >= 0
      ? record.last_backup_size
      : null;
  return {
    configured:
      typeof record.configured === "boolean" ? record.configured : false,
    connected: typeof record.connected === "boolean" ? record.connected : false,
    google_email: nullableString(record.google_email),
    folder_id: nullableString(record.folder_id),
    last_backup_at: nullableString(record.last_backup_at),
    last_attempt_at: nullableString(record.last_attempt_at),
    last_error_code: nullableString(record.last_error_code),
    backup_count: nonNegativeInteger(record.backup_count, 0),
    last_backup_size: size,
    auto_enabled:
      typeof record.auto_enabled === "boolean" ? record.auto_enabled : true,
    include_media:
      typeof record.include_media === "boolean" ? record.include_media : false,
    retention_keep:
      (typeof record.retention_keep === "string" ||
      typeof record.retention_keep === "number"
        ? parseRetentionKeep(record.retention_keep)
        : null) ?? DRIVE_RETENTION_DEFAULT,
    dirty: typeof record.dirty === "boolean" ? record.dirty : false,
    ...parseDriveStatusExtras(record),
  };
}

/**
 * Normalize a backups list reply. Invalid entries are dropped; a missing or
 * non-array `backups` field returns null.
 */
export function normalizeDriveBackupList(
  raw: unknown,
): DriveBackupList | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const entries = (raw as { backups?: unknown }).backups;
  if (!Array.isArray(entries)) return null;
  const backups: DriveBackupFile[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const id = nullableString(record.id);
    const name = nullableString(record.name);
    if (!id || !name) continue;
    backups.push({
      id,
      name,
      size: nonNegativeInteger(record.size, 0),
      sha256: nullableString(record.sha256),
      created_at: nullableString(record.created_at) ?? "",
    });
  }
  return { backups };
}

/** A manual backup finished when the server reports a newer `last_backup_at`. */
export function backupFinished(
  previous: DriveBackupStatus | null,
  next: DriveBackupStatus,
): boolean {
  return Boolean(
    next.last_backup_at && next.last_backup_at !== previous?.last_backup_at,
  );
}
