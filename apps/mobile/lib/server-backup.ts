import { isApiError } from "@ppipac/client-core";

import type { TranslationKey } from "./i18n";

/**
 * Backups live only in the user's Google Drive. Older servers kept an archive
 * on the server itself; this module owns the parsing, state decisions and
 * localized error mapping for forcing that legacy archive to be moved or
 * deleted. Pure on purpose so every rule runs in the node test runner.
 */

export interface ServerBackupFile {
  name: string;
  size_bytes: number;
  modified_at: string | null;
}

export interface ServerBackupStatus {
  pending: boolean;
  files: ServerBackupFile[];
  total_bytes: number;
  drive_configured: boolean;
  drive_connected: boolean;
  can_move: boolean;
  vault_locked?: boolean;
  plain_mode?: boolean;
}

export interface MoveServerBackupsResult {
  moved_files: number;
  bytes: number;
  drive_backup_id?: string | null;
}

export interface DeleteServerBackupsResult {
  deleted_files: number;
  bytes: number;
}

/** Older servers predate the legacy server-backup endpoints (404/405). */
export function isServerBackupUnsupportedError(error: unknown): boolean {
  return isApiError(error) && (error.status === 404 || error.status === 405);
}

/** Clean "nothing pending" status for a server without the endpoints. */
export function emptyServerBackupStatus(): ServerBackupStatus {
  return {
    pending: false,
    files: [],
    total_bytes: 0,
    drive_configured: false,
    drive_connected: false,
    can_move: false,
  };
}

export type ServerBackupActionMode =
  | "move"
  | "connect"
  | "unlock"
  | "blocked";

function nonNegativeInteger(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.floor(value);
}

function optionalString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeServerBackupFile(raw: unknown): ServerBackupFile | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const name = optionalString(record.name);
  if (!name) return null;
  return {
    name,
    size_bytes: nonNegativeInteger(record.size_bytes),
    modified_at: optionalString(record.modified_at),
  };
}

/**
 * Normalize the status reply. A missing/invalid object returns null so the
 * API helper can raise `invalid_response`; individual bad files are dropped.
 */
export function normalizeServerBackupStatus(
  raw: unknown,
): ServerBackupStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const rawFiles = Array.isArray(record.files) ? record.files : [];
  const files: ServerBackupFile[] = [];
  for (const entry of rawFiles) {
    const file = normalizeServerBackupFile(entry);
    if (file) files.push(file);
  }
  const computedTotal = files.reduce((sum, file) => sum + file.size_bytes, 0);
  const total =
    typeof record.total_bytes === "number" &&
    Number.isFinite(record.total_bytes) &&
    record.total_bytes >= 0
      ? Math.floor(record.total_bytes)
      : computedTotal;
  return {
    pending: record.pending === true,
    files,
    total_bytes: total,
    drive_configured: record.drive_configured === true,
    drive_connected: record.drive_connected === true,
    can_move: record.can_move === true,
    ...(typeof record.vault_locked === "boolean"
      ? { vault_locked: record.vault_locked }
      : {}),
    ...(typeof record.plain_mode === "boolean"
      ? { plain_mode: record.plain_mode }
      : {}),
  };
}

export function normalizeMoveServerBackupsResult(
  raw: unknown,
): MoveServerBackupsResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  return {
    moved_files: nonNegativeInteger(record.moved_files),
    bytes: nonNegativeInteger(record.bytes),
    ...(record.drive_backup_id === undefined
      ? {}
      : { drive_backup_id: optionalString(record.drive_backup_id) }),
  };
}

export function normalizeDeleteServerBackupsResult(
  raw: unknown,
): DeleteServerBackupsResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  return {
    deleted_files: nonNegativeInteger(record.deleted_files),
    bytes: nonNegativeInteger(record.bytes),
  };
}

/**
 * What the primary action should do for the current status:
 * - `connect` when Drive is configured but not connected yet (start OAuth);
 * - `move` when the server reports the archive can be moved now;
 * - `unlock` when only the locked vault stands in the way;
 * - `blocked` for plain storage, unconfigured Drive or a server that says no.
 */
export function serverBackupActionMode(
  status: ServerBackupStatus,
): ServerBackupActionMode {
  if (!status.pending) return "blocked";
  if (status.plain_mode) return "blocked";
  if (!status.drive_configured) return "blocked";
  if (status.vault_locked) return "unlock";
  if (!status.drive_connected) return "connect";
  return status.can_move ? "move" : "blocked";
}

/** Reason shown above the disabled move button for a blocked status. */
export function serverBackupBlockReasonKey(
  status: ServerBackupStatus,
): TranslationKey | null {
  if (!status.pending) return null;
  if (status.plain_mode) return "backup.server.error.plainMode";
  if (!status.drive_configured) return "backup.server.error.driveNotConfigured";
  if (status.vault_locked) return "backup.server.error.vaultLocked";
  if (!status.drive_connected) return "backup.server.error.driveNotConnected";
  if (!status.can_move) return "backup.server.error.cannotMove";
  return null;
}

export function serverBackupFileSummary(
  status: Pick<ServerBackupStatus, "files" | "total_bytes">,
): { count: number; bytes: number } {
  return {
    count: status.files.length,
    bytes: Math.max(0, Math.floor(status.total_bytes)),
  };
}

const SERVER_BACKUP_ERROR_KEYS: Record<string, TranslationKey> = {
  drive_not_configured: "backup.server.error.driveNotConfigured",
  drive_not_connected: "backup.server.error.driveNotConnected",
  vault_locked: "backup.server.error.vaultLocked",
  locked: "backup.server.error.vaultLocked",
  plain_mode_unsupported: "backup.server.error.plainMode",
  plain_mode: "backup.server.error.plainMode",
  upload_failed: "backup.server.error.uploadFailed",
  drive_upload_failed: "backup.server.error.uploadFailed",
  verify_failed: "backup.server.error.verifyFailed",
  no_pending_backup: "backup.server.error.noPending",
  server_backup_pending: "backup.server.exportBlocked",
  unauthorized: "backup.server.error.session",
  session_expired: "backup.server.error.session",
  network_error: "backup.server.error.offline",
  timeout: "backup.server.error.offline",
  offline: "backup.server.error.offline",
};

export function serverBackupErrorKey(
  code: string | null | undefined,
): TranslationKey {
  const normalized = code?.trim().toLowerCase() ?? "";
  return SERVER_BACKUP_ERROR_KEYS[normalized] ?? "backup.server.error.generic";
}

export function serverBackupErrorKeyFor(error: unknown): TranslationKey {
  if (isApiError(error)) {
    if (error.status === 0) return "backup.server.error.offline";
    if (error.status === 401) return "backup.server.error.session";
    if (error.status === 423) return "backup.server.error.vaultLocked";
    return serverBackupErrorKey(error.code);
  }
  return "backup.server.error.generic";
}

/** The export route answers 409 `server_backup_pending` while one remains. */
export function isServerBackupPendingError(error: unknown): boolean {
  return (
    isApiError(error) &&
    (error.code === "server_backup_pending" ||
      (error.status === 409 && error.code === "server_backup_pending"))
  );
}

/** Error copy for the local account export action. */
export function exportErrorKeyFor(error: unknown): TranslationKey {
  if (isServerBackupPendingError(error)) {
    return "backup.server.exportBlocked";
  }
  if (isApiError(error)) {
    if (error.status === 0) return "backup.server.error.offline";
    if (error.status === 401) return "backup.server.error.session";
  }
  return "settings.backup.failed";
}
