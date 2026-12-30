import { formatBytes } from "@/lib/format";
import type { TranslationKey } from "@/lib/i18n";

export interface ServerBackupFile {
  name: string;
  size_bytes: number;
  modified_at: string;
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

export interface ServerBackupMoveResult {
  moved_files: number;
  bytes: number;
  drive_backup_id?: string;
}

export interface ServerBackupDeleteResult {
  deleted_files: number;
  bytes: number;
}

/** Used when the user chose to connect Drive from the forced modal. */
export const SERVER_BACKUP_CONNECT_KEY = "ppipac.serverBackup.connect.v1";

/** Notifies the mounted backup gate that Drive state or backups may have changed. */
export const SERVER_BACKUP_REFRESH_EVENT = "ppipac:server-backup-refresh";

export function notifyServerBackupRefresh(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(SERVER_BACKUP_REFRESH_EVENT));
}

/** Older servers predate the legacy server-backup endpoints (404/405). */
export function isServerBackupUnsupportedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  return status === 404 || status === 405;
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

export const SERVER_BACKUP_POLL_MS = 10_000;

function asRecord(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : null;
}

function asNumber(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0
    ? raw
    : 0;
}

function asString(raw: unknown): string {
  return typeof raw === "string" ? raw : "";
}

export function parseServerBackupStatus(
  raw: unknown,
): ServerBackupStatus | null {
  const record = asRecord(raw);
  if (!record || typeof record.pending !== "boolean") return null;
  const files: ServerBackupFile[] = [];
  if (Array.isArray(record.files)) {
    for (const entry of record.files) {
      const file = asRecord(entry);
      if (!file || typeof file.name !== "string") continue;
      files.push({
        name: file.name,
        size_bytes: asNumber(file.size_bytes),
        modified_at: asString(file.modified_at),
      });
    }
  }
  const status: ServerBackupStatus = {
    pending: record.pending,
    files,
    total_bytes: asNumber(record.total_bytes),
    drive_configured: record.drive_configured === true,
    drive_connected: record.drive_connected === true,
    can_move: record.can_move === true,
  };
  if (typeof record.vault_locked === "boolean") {
    status.vault_locked = record.vault_locked;
  }
  if (typeof record.plain_mode === "boolean") {
    status.plain_mode = record.plain_mode;
  }
  return status;
}

export function parseServerBackupMoveResult(
  raw: unknown,
): ServerBackupMoveResult | null {
  const record = asRecord(raw);
  if (!record) return null;
  const result: ServerBackupMoveResult = {
    moved_files: asNumber(record.moved_files),
    bytes: asNumber(record.bytes),
  };
  if (typeof record.drive_backup_id === "string") {
    result.drive_backup_id = record.drive_backup_id;
  }
  return result;
}

export function parseServerBackupDeleteResult(
  raw: unknown,
): ServerBackupDeleteResult | null {
  const record = asRecord(raw);
  if (!record) return null;
  return {
    deleted_files: asNumber(record.deleted_files),
    bytes: asNumber(record.bytes),
  };
}

/* ------------------------------------------------------------------ errors */

const SERVER_BACKUP_ERROR_KEYS: Record<string, TranslationKey> = {
  drive_not_configured: "settings.backupDrive.error.notConfigured",
  plain_mode_unsupported: "settings.backupDrive.error.plainMode",
  plain_mode: "settings.backupDrive.error.plainMode",
  drive_not_connected: "settings.backupDrive.error.notConnected",
  vault_locked: "settings.backupDrive.error.locked",
  locked: "settings.backupDrive.error.locked",
  reconnect_required: "settings.backupDrive.error.reconnect",
  drive_auth_failed: "settings.backupDrive.error.reconnect",
  no_pending_backup: "settings.serverBackup.error.noPending",
  upload_failed: "settings.serverBackup.error.uploadFailed",
  drive_upload_failed: "settings.serverBackup.error.uploadFailed",
  verify_failed: "settings.serverBackup.error.verifyFailed",
  confirm_required: "settings.serverBackup.error.confirmRequired",
  server_backup_pending: "settings.export.blockedPending",
};

export function serverBackupErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

/**
 * The export route answers 409 `server_backup_pending` while a legacy server
 * backup still exists. Some older bodies also carry the pending flag in the
 * code alone, so both the status and code are accepted.
 */
export function isServerBackupPendingError(error: unknown): boolean {
  if (isServerBackupUnsupportedError(error)) return false;
  const code = serverBackupErrorCode(error)?.trim().toLowerCase();
  if (code !== "server_backup_pending") return false;
  const status = (error as { status?: unknown }).status;
  return typeof status !== "number" || status === 409;
}

export function serverBackupErrorKey(
  code: string | null | undefined,
): TranslationKey {
  const normalized = code?.trim().toLowerCase() ?? "";
  if (normalized === "unauthorized") {
    return "settings.backupDrive.error.session";
  }
  return (
    SERVER_BACKUP_ERROR_KEYS[normalized] ??
    "settings.serverBackup.error.generic"
  );
}

export function serverBackupErrorKeyFor(error: unknown): TranslationKey {
  if (error && typeof error === "object") {
    const kind = (error as { kind?: unknown }).kind;
    if (kind === "unauthorized") {
      return "settings.backupDrive.error.session";
    }
    if (kind === "locked") {
      return "settings.backupDrive.error.locked";
    }
  }
  return serverBackupErrorKey(serverBackupErrorCode(error));
}

export type ServerBackupAttemptResult<T> =
  | { ok: true; result: T }
  | { ok: false; key: TranslationKey; code: string | null };

/**
 * Runs a move/delete call and turns its failure into the UI's friendly key.
 * Abort errors are rethrown so callers can ignore them as usual.
 */
export async function attemptServerBackupAction<T>(
  call: () => Promise<T>,
): Promise<ServerBackupAttemptResult<T>> {
  try {
    return { ok: true, result: await call() };
  } catch (cause) {
    if (cause instanceof DOMException && cause.name === "AbortError") {
      throw cause;
    }
    return {
      ok: false,
      key: serverBackupErrorKeyFor(cause),
      code: serverBackupErrorCode(cause),
    };
  }
}

/** Forced gate is open only for an unlocked session with pending files. */
export function serverBackupGateState(
  authStatus: string,
  status: ServerBackupStatus | null | undefined,
): { open: boolean; dismissible: boolean } {
  return {
    open: authStatus === "unlocked" && status?.pending === true,
    dismissible: false,
  };
}

export function isExportBlockedByServerBackup(
  status: ServerBackupStatus | null | undefined,
  blockedAfter409: boolean,
): boolean {
  return blockedAfter409 || status?.pending === true;
}

/* ---------------------------------------------------------------- decisions */

/**
 * Why "Move to Google Drive" cannot even start from this status. Being merely
 * disconnected is not a block: the button then runs the Drive OAuth flow.
 */
export function serverBackupMoveBlockReason(
  status: ServerBackupStatus | null | undefined,
  options?: { plainMode?: boolean },
): TranslationKey | null {
  if (!status || !status.pending) return null;
  if (status.plain_mode || options?.plainMode) {
    return "settings.backupDrive.error.plainMode";
  }
  if (!status.drive_configured) {
    return "settings.backupDrive.error.notConfigured";
  }
  if (status.vault_locked) return "settings.backupDrive.error.locked";
  if (status.drive_connected && !status.can_move) {
    return "settings.serverBackup.error.notAvailable";
  }
  return null;
}

export type ServerBackupMoveMode = "connect" | "move" | "blocked";

export function serverBackupMoveMode(
  status: ServerBackupStatus | null | undefined,
  options?: { plainMode?: boolean },
): ServerBackupMoveMode {
  if (serverBackupMoveBlockReason(status, options)) return "blocked";
  if (!status?.drive_connected) return "connect";
  return "move";
}

/** Whether a pending backup can be moved without asking the user anything. */
export function shouldAutoMoveServerBackup(
  status: ServerBackupStatus | null | undefined,
  options?: { plainMode?: boolean },
): boolean {
  return Boolean(
    status?.pending &&
      status.drive_connected &&
      status.can_move &&
      !status.plain_mode &&
      !options?.plainMode &&
      !status.vault_locked,
  );
}

/** Stable identity of the pending files, so auto-move tries once per change. */
export function serverBackupSignature(
  status: ServerBackupStatus | null | undefined,
): string {
  if (!status?.pending) return "";
  return status.files
    .map((file) => `${file.name}:${file.size_bytes}`)
    .join("|") || `${status.total_bytes}`;
}

export function serverBackupPollInterval(
  status: ServerBackupStatus | null | undefined,
  options: { visible: boolean },
): number | null {
  if (!options.visible) return null;
  if (!status?.pending) return null;
  return SERVER_BACKUP_POLL_MS;
}

export function formatServerBackupSize(
  bytes: number | null | undefined,
): string {
  if (bytes === null || bytes === undefined) return "";
  return formatBytes(bytes);
}

export function serverBackupSummary(
  status: Pick<ServerBackupStatus, "files" | "total_bytes">,
): { files: number; size: string } {
  const count = status.files.length;
  return { files: count, size: formatServerBackupSize(status.total_bytes) };
}

/** Remember that the next mount after the OAuth redirect should move. */
export function markServerBackupConnectIntent(): void {
  try {
    window.sessionStorage.setItem(SERVER_BACKUP_CONNECT_KEY, "1");
  } catch {
    // Session storage can be unavailable; auto-move still runs when connected.
  }
}

export function takeServerBackupConnectIntent(): boolean {
  try {
    const value = window.sessionStorage.getItem(SERVER_BACKUP_CONNECT_KEY);
    if (value === null) return false;
    window.sessionStorage.removeItem(SERVER_BACKUP_CONNECT_KEY);
    return value === "1";
  } catch {
    return false;
  }
}
