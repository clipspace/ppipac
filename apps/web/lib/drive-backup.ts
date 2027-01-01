import { apiErrorCode, isApiError } from "@/lib/api";
import { formatDriveSize } from "@/lib/drive-media";
import { formatBytes, formatFullTimestamp } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";
import { isPlainStorageCode } from "@/lib/storage-mode";

export { isReconnectCode } from "@/lib/drive-media";

export const DRIVE_RETENTION_MIN = 1;
export const DRIVE_RETENTION_MAX = 100;
export const DRIVE_RETENTION_DEFAULT = 10;

export type DriveBackupStatusPhase =
  | "off"
  | "disconnected"
  | "disconnecting"
  | "needs_attention"
  | "connected";

interface DriveBackupPhaseInput {
  configured: boolean;
  connected: boolean;
  disconnecting?: boolean;
  last_error_code?: string | null;
  media?: { reason?: string | null } | null;
}

/**
 * Which state the Drive backup settings card is in. `needs_attention` is a
 * connected backup with a problem worth showing (a failed run or revoked
 * access); it is not the same as a disconnected Drive.
 */
export function driveBackupStatusPhase(
  status: DriveBackupPhaseInput | null | undefined,
): DriveBackupStatusPhase {
  if (!status || !status.configured) return "off";
  if (status.disconnecting) return "disconnecting";
  if (!status.connected) return "disconnected";
  if (status.last_error_code || status.media?.reason === "access_revoked") {
    return "needs_attention";
  }
  return "connected";
}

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

function normalizeCallbackReason(raw: string | null): DriveCallbackReason {
  const value = raw?.trim() ?? "";
  return CALLBACK_REASON_SET.has(value)
    ? (value as (typeof DRIVE_CALLBACK_REASONS)[number])
    : "unknown";
}

/**
 * Read the OAuth callback outcome the server appends to the settings URL:
 * `?drive=connected` or `?drive=error&reason=<code>`.
 */
export function parseDriveCallbackQuery(
  search: string,
): DriveCallbackOutcome | null {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  const result = params.get("drive");
  if (result === "connected") {
    return { result: "connected", reason: null };
  }
  if (result === "error") {
    return { result: "error", reason: normalizeCallbackReason(params.get("reason")) };
  }
  return null;
}

/** Remove the one-shot OAuth callback params while preserving other query data. */
export function cleanDriveCallbackUrl(
  pathname: string,
  search: string,
  hash = "",
): string {
  const params = new URLSearchParams(
    search.startsWith("?") ? search.slice(1) : search,
  );
  params.delete("drive");
  params.delete("reason");
  const query = params.toString();
  return `${pathname || "/"}${query ? `?${query}` : ""}${hash}`;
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
  return apiErrorCode(error);
}

const DRIVE_ERROR_KEYS: Record<string, TranslationKey> = {
  drive_not_configured: "settings.backupDrive.error.notConfigured",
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
  if (isPlainStorageCode(normalized)) {
    return "auth.encryptedRequired";
  }
  return (
    DRIVE_ERROR_KEYS[normalized] ?? "settings.backupDrive.error.generic"
  );
}

export function driveErrorKeyFor(error: unknown): TranslationKey {
  if (isApiError(error)) {
    if (error.kind === "unauthorized") {
      return "settings.backupDrive.error.session";
    }
    return driveErrorKey(error.code);
  }
  return driveErrorKey(null);
}

const DRIVE_OAUTH_HOSTS = new Set(["accounts.google.com", "oauth2.google.com"]);
const DRIVE_OAUTH_PATHS = new Set([
  "/o/oauth2/v2/auth",
  "/o/oauth2/auth",
  "/auth",
]);

/**
 * Only follow Google's HTTPS OAuth page from the server-supplied auth_url.
 * Host and OAuth path are exact allowlists; credentials and non-default ports
 * are rejected so a hostile connect response cannot bounce off an arbitrary
 * Google endpoint or another origin.
 */
export function isSafeDriveAuthUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return false;
    if (url.username !== "" || url.password !== "") return false;
    if (url.port !== "") return false;
    if (!DRIVE_OAUTH_HOSTS.has(url.hostname)) return false;
    if (!DRIVE_OAUTH_PATHS.has(url.pathname)) return false;
    return true;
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
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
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
  return formatFullTimestamp(date, locale);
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
