/**
 * Decisions behind restoring an account from Google Drive: what the server's
 * replies mean, which step, message and button to show, and when the restored
 * account has to replace what this device remembers.
 *
 * Pure on purpose, so all of it runs in the node test runner. This module is
 * kept identical in `apps/web/lib` and `apps/mobile/lib`. No secret ever gets
 * here; see `restore-key.ts` for the key itself.
 */

import type { EncryptedVault } from "@ppipac/contracts";

import {
  MAX_KDF_M_COST,
  MAX_KDF_P_COST,
  MAX_KDF_T_COST,
  MAX_SALT_B64_CHARS,
  MAX_VERIFIER_B64_CHARS,
  MAX_WRAPPED_DEK_B64_CHARS,
} from "./crypto";
import {
  driveIntlLocale,
  formatDriveCount,
  formatDriveSize,
  isReconnectCode,
  type DriveStatus,
} from "./drive-media";
import type { TranslationKey } from "./i18n";

/* --------------------------------------------------------------- types */

export const RESTORE_STATES = [
  "running",
  "waiting",
  "blocked",
  "done",
  "failed",
  "cancelled",
] as const;
export type RestoreState = (typeof RESTORE_STATES)[number];

export const RESTORE_PHASES = [
  "downloading",
  "checking",
  "switching",
  "files",
] as const;
export type RestorePhase = (typeof RESTORE_PHASES)[number];

export interface RestoreFiles {
  total: number;
  done: number;
  pending: number;
  failed: number;
  missing: number;
  damaged: number;
  total_bytes: number;
  done_bytes: number;
  never_backed_up: number;
}

export interface RestoreStatus {
  id: string;
  active: boolean;
  state: RestoreState;
  phase: RestorePhase;
  reason: string | null;
  retry_at: string | null;
  backup_id: string | null;
  backup_created_at: string | null;
  messages_restored_at: string | null;
  finished_at: string | null;
  download: { done_bytes: number; total_bytes: number };
  chats: number;
  messages: number;
  files: RestoreFiles;
  previous_copy_until: string | null;
}

export const BACKUP_PROBLEMS = [
  "other_username",
  "unreadable",
  "unsupported",
] as const;
export type BackupProblem = (typeof BACKUP_PROBLEMS)[number];

/** The vault inside an archive; it carries no verifier. */
export type BackupVault = Omit<EncryptedVault, "verifier_b64">;

export interface RestoreBackup {
  id: string;
  created_at: string | null;
  size: number;
  username: string | null;
  made_by_current_vault: boolean | null;
  problem: BackupProblem | null;
  vault: BackupVault | null;
}

export interface AccountContents {
  empty: boolean;
  chats: number;
  messages: number;
  files: number;
}

export interface RestoreBackupList {
  current_vault: EncryptedVault;
  account: AccountContents;
  backups: RestoreBackup[];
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

/** Null when there never was a restore, undefined when it makes no sense. */
export function parseRestoreStatus(
  raw: unknown,
): RestoreStatus | null | undefined {
  const envelope = asRecord(raw);
  if (!envelope) return undefined;
  if (envelope.restore === null) return null;
  const record = asRecord(envelope.restore);
  const id = text(record?.id);
  const state = oneOf(RESTORE_STATES, record?.state);
  const phase = oneOf(RESTORE_PHASES, record?.phase);
  if (!record || !id || !state || !phase) return undefined;
  const files = asRecord(record.files) ?? {};
  const download = asRecord(record.download) ?? {};
  return {
    id,
    active: record.active === true,
    state,
    phase,
    reason: text(record.reason),
    retry_at: text(record.retry_at),
    backup_id: text(record.backup_id),
    backup_created_at: text(record.backup_created_at),
    messages_restored_at: text(record.messages_restored_at),
    finished_at: text(record.finished_at),
    download: {
      done_bytes: count(download.done_bytes),
      total_bytes: count(download.total_bytes),
    },
    chats: count(record.chats),
    messages: count(record.messages),
    files: {
      total: count(files.total),
      done: count(files.done),
      pending: count(files.pending),
      failed: count(files.failed),
      missing: count(files.missing),
      damaged: count(files.damaged),
      total_bytes: count(files.total_bytes),
      done_bytes: count(files.done_bytes),
      never_backed_up: count(files.never_backed_up),
    },
    previous_copy_until: text(record.previous_copy_until),
  };
}

function parseVault(raw: unknown): BackupVault | null {
  const record = asRecord(raw);
  const kdf = asRecord(record?.kdf);
  if (
    !record ||
    !kdf ||
    record.version !== 1 ||
    record.mode !== "encrypted" ||
    kdf.algo !== "argon2id" ||
    typeof kdf.salt_b64 !== "string" ||
    kdf.salt_b64.length === 0 ||
    kdf.salt_b64.length > MAX_SALT_B64_CHARS ||
    typeof record.wrapped_dek_b64 !== "string" ||
    record.wrapped_dek_b64.length === 0 ||
    record.wrapped_dek_b64.length > MAX_WRAPPED_DEK_B64_CHARS ||
    !Number.isInteger(kdf.m_cost) ||
    !Number.isInteger(kdf.t_cost) ||
    !Number.isInteger(kdf.p_cost) ||
    (kdf.m_cost as number) < 8 ||
    (kdf.m_cost as number) > MAX_KDF_M_COST ||
    (kdf.t_cost as number) < 1 ||
    (kdf.t_cost as number) > MAX_KDF_T_COST ||
    (kdf.p_cost as number) < 1 ||
    (kdf.p_cost as number) > MAX_KDF_P_COST
  ) {
    return null;
  }
  return record as unknown as BackupVault;
}

function parseBackup(raw: unknown): RestoreBackup | null {
  const record = asRecord(raw);
  const id = text(record?.id);
  if (!record || !id) return null;
  const vault = parseVault(record.vault);
  const problem =
    record.problem === null || record.problem === undefined
      ? // Without its key a backup cannot be opened, whatever the server says.
        vault
        ? null
        : "unreadable"
      : // A problem this version does not know is still a problem.
        (oneOf(BACKUP_PROBLEMS, record.problem) ?? "unsupported");
  return {
    id,
    created_at: text(record.created_at),
    size: count(record.size),
    username: text(record.username),
    made_by_current_vault:
      typeof record.made_by_current_vault === "boolean"
        ? record.made_by_current_vault
        : null,
    problem,
    vault: problem ? null : vault,
  };
}

/** Undefined when the reply cannot be used. */
export function parseRestoreBackups(
  raw: unknown,
): RestoreBackupList | undefined {
  const record = asRecord(raw);
  const account = asRecord(record?.account);
  const vault = parseVault(record?.current_vault);
  if (
    !record ||
    !account ||
    !vault ||
    typeof (vault as Partial<EncryptedVault>).verifier_b64 !== "string" ||
    (vault as Partial<EncryptedVault>).verifier_b64!.length === 0 ||
    (vault as Partial<EncryptedVault>).verifier_b64!.length >
      MAX_VERIFIER_B64_CHARS ||
    !Array.isArray(record.backups)
  ) {
    return undefined;
  }
  const messages = count(account.messages);
  const files = count(account.files);
  return {
    current_vault: vault as EncryptedVault,
    account: {
      // Only an account known to be empty may be replaced without a question.
      empty: account.empty === true && messages === 0 && files === 0,
      chats: count(account.chats),
      messages,
      files,
    },
    backups: record.backups
      .map(parseBackup)
      .filter((entry): entry is RestoreBackup => entry !== null),
  };
}

/** An older server does not know these endpoints; the feature is hidden. */
export function isRestoreUnsupported(error: unknown): boolean {
  const record = asRecord(error) ?? (error instanceof Error ? error : null);
  const status = (record as { status?: unknown } | null)?.status;
  return status === 404 || status === 405 || status === 501;
}

/* --------------------------------------------------- choosing a backup */

/**
 * The newest usable backup, but not one that this very account made: a new
 * account linked a while ago has already uploaded its own, almost empty one.
 */
export function preselectBackup(
  backups: readonly RestoreBackup[],
): RestoreBackup | null {
  const usable = backups.filter((entry) => !entry.problem && entry.vault);
  return (
    usable.find((entry) => entry.made_by_current_vault !== true) ??
    usable[0] ??
    null
  );
}

/** Whether to open the choice by itself right after Drive was connected. */
export function shouldOfferRestore(list: RestoreBackupList): boolean {
  return (
    list.account.empty &&
    list.backups.some(
      (entry) => !entry.problem && entry.made_by_current_vault !== true,
    )
  );
}

/**
 * Whether the chat list offers a restore: on an empty account, connected or
 * not, because that is where a person on a new installation looks first.
 */
export function shouldShowRestoreCard(
  status: Pick<DriveStatus, "configured" | "disconnecting"> | null | undefined,
  context: {
    empty: boolean;
    supported: boolean | null;
    active: boolean;
    dismissedThisSession: boolean;
  },
): boolean {
  return Boolean(
    status?.configured &&
      !status.disconnecting &&
      context.empty &&
      context.supported === true &&
      !context.active &&
      !context.dismissedThisSession,
  );
}

export function backupProblemKey(problem: BackupProblem): TranslationKey {
  switch (problem) {
    case "other_username":
      return "settings.backupDrive.restore.problem.otherUser";
    case "unreadable":
      return "settings.backupDrive.restore.problem.damaged";
    case "unsupported":
      return "settings.backupDrive.restore.problem.newer";
  }
}

export type SecretKind = "password" | "pin";

export function secretKind(vault: Pick<BackupVault, "kdf">): SecretKind {
  return vault.kdf.kek_source === "password" ? "password" : "pin";
}

/* ------------------------------------------------------------ progress */

export const RESTORE_POLL_MS = 2_000;
export const RESTORE_POLL_FILES_MS = 3_000;
export const RESTORE_POLL_WAITING_MS = 5_000;

/**
 * Delay before the next status request, or null when nobody needs one. Until
 * the messages are here the whole app depends on the answer; the files later
 * matter only to somebody who is looking at them.
 */
export function restorePollInterval(
  restore: RestoreStatus | null,
  options: { visible: boolean; watched: boolean; pending: boolean },
): number | null {
  if (!options.visible) return null;
  if (restore?.active && restore.phase === "files" && !options.pending) {
    if (!options.watched) return null;
    return restore.state === "running"
      ? RESTORE_POLL_FILES_MS
      : RESTORE_POLL_WAITING_MS;
  }
  return restore?.active || options.pending ? RESTORE_POLL_MS : null;
}

export type RestoreAction = "reconnect" | "retry" | "start" | null;

export interface RestoreMessage {
  key: TranslationKey;
  tone: "info" | "warn";
  action: RestoreAction;
}

const K = "settings.backupDrive.restore" as const;

const FAILED_KEYS: Record<string, TranslationKey> = {
  interrupted: `${K}.failed.interrupted`,
  vault_locked: `${K}.failed.locked`,
  backup_damaged: `${K}.problem.damaged`,
  backup_gone: `${K}.failed.gone`,
  account_not_empty: `${K}.failed.notEmpty`,
  vault_changed: `${K}.failed.secretChanged`,
  access_revoked: "settings.backupDrive.media.accessRevoked",
  offline: `${K}.failed.offline`,
  server_disk_full: `${K}.failed.serverFull`,
};

/** One sentence for where the restore stands and what the user can do. */
export function restoreMessage(restore: RestoreStatus): RestoreMessage {
  const info = (key: TranslationKey, action: RestoreAction = null) =>
    ({ key, tone: "info", action }) as const;
  const warn = (key: TranslationKey, action: RestoreAction = null) =>
    ({ key, tone: "warn", action }) as const;
  switch (restore.state) {
    case "running":
      switch (restore.phase) {
        case "downloading":
          return info(`${K}.phase.downloading`);
        case "checking":
          return info(`${K}.phase.checking`);
        case "switching":
          return info(`${K}.phase.switching`);
        case "files":
          return info(`${K}.phase.files`);
      }
      break;
    case "waiting":
      switch (restore.reason) {
        case "vault_locked":
          return warn(`${K}.wait.locked`);
        case "rate_limited":
          return info(`${K}.wait.rateLimited`);
        case "server_disk_full":
          return warn(`${K}.wait.serverFull`);
        default:
          return info(`${K}.wait.offline`);
      }
    case "blocked":
      return warn(
        restore.reason === "other_google_account"
          ? `${K}.blocked.otherAccount`
          : restore.reason === "drive_not_connected"
            ? `${K}.blocked.notConnected`
            : "settings.backupDrive.media.accessRevoked",
        "reconnect",
      );
    case "done":
      return restore.files.failed > 0
        ? warn(`${K}.doneExcept`, "retry")
        : info(`${K}.done`);
    case "cancelled":
      if (!restore.messages_restored_at) return info(`${K}.cancelled`, "start");
      return info(
        `${K}.stopped`,
        restore.files.pending + restore.files.failed > 0 ||
          restore.files.total === 0
          ? "retry"
          : null,
      );
    case "failed":
      break;
  }
  return warn(
    FAILED_KEYS[restore.reason ?? ""] ?? `${K}.failed.other`,
    restore.reason === "access_revoked" ? "reconnect" : "start",
  );
}

/** Stopping makes sense until the end, except in the few seconds of the swap. */
export function canStopRestore(restore: RestoreStatus): boolean {
  return restore.active && restore.phase !== "switching";
}

/** The account did not change; worth saying whenever a restore ends early. */
export function restoreChangedNothing(restore: RestoreStatus): boolean {
  return restore.state === "failed" && !restore.messages_restored_at;
}

const FINISHED_VISIBLE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The server remembers the last restore for good. An ended one stays on screen
 * while something can still be done about it, and otherwise for a week.
 */
export function shouldShowRestore(
  restore: RestoreStatus | null,
  now: Date,
): restore is RestoreStatus {
  if (!restore) return false;
  if (restore.active) return true;
  const message = restoreMessage(restore);
  if (message.action === "retry") return true;
  const ended = Date.parse(restore.finished_at ?? "");
  return (
    Number.isFinite(ended) && now.getTime() - ended < FINISHED_VISIBLE_MS
  );
}

/** Whole percent of the current phase; null when it cannot be measured. */
export function restorePercent(restore: RestoreStatus): number | null {
  if (restore.phase === "files") {
    const { files } = restore;
    const [done, total] =
      files.total_bytes > 0
        ? [files.done_bytes, files.total_bytes]
        : [files.done, files.total];
    if (total <= 0) return null;
    const percent = Math.floor((Math.min(done, total) * 100) / total);
    return files.done < files.total ? Math.min(99, percent) : percent;
  }
  if (restore.phase !== "downloading") return null;
  const { done_bytes: done, total_bytes: total } = restore.download;
  return total > 0 ? Math.floor((Math.min(done, total) * 100) / total) : null;
}

type Translate = (
  key: TranslationKey,
  params?: Record<string, string | number>,
) => string;

/** Numbers behind the bar: "Files: 120 of 900 (2.2 MB of 118 MB)". */
export function restoreProgressText(
  restore: RestoreStatus,
  locale: string,
  t: Translate,
): string | null {
  if (restore.phase === "files") {
    const { files } = restore;
    if (files.total === 0) return null;
    return t(`${K}.filesProgress`, {
      done: formatDriveCount(files.done, locale),
      total: formatDriveCount(files.total, locale),
      doneSize: formatDriveSize(files.done_bytes, locale),
      totalSize: formatDriveSize(files.total_bytes, locale),
    });
  }
  if (restore.phase !== "downloading" || restore.download.total_bytes === 0) {
    return null;
  }
  return t(`${K}.downloadProgress`, {
    done: formatDriveSize(restore.download.done_bytes, locale),
    total: formatDriveSize(restore.download.total_bytes, locale),
  });
}

export function restoreCountsText(
  contents: Pick<AccountContents, "chats" | "messages" | "files">,
  locale: string,
  t: Translate,
): string {
  return t(`${K}.confirm.counts`, {
    chats: formatDriveCount(contents.chats, locale),
    messages: formatDriveCount(contents.messages, locale),
    files: formatDriveCount(contents.files, locale),
  });
}

/** Clock time of the next automatic attempt; null once it has passed. */
export function restoreRetryTime(
  restore: RestoreStatus,
  now: Date,
  locale: string,
): string | null {
  if (restore.state !== "waiting" || !restore.retry_at) return null;
  const at = new Date(restore.retry_at);
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) return null;
  try {
    return new Intl.DateTimeFormat(driveIntlLocale(locale), {
      ...(at.toDateString() === now.toDateString()
        ? {}
        : { day: "numeric", month: "short" }),
      hour: "2-digit",
      minute: "2-digit",
    }).format(at);
  } catch {
    return `${at.getHours()}:${String(at.getMinutes()).padStart(2, "0")}`;
  }
}

/** Day and time of a backup, always absolute: people compare them. */
export function formatBackupDate(
  value: string | null,
  locale: string,
): string | null {
  const at = new Date(value ?? "");
  if (Number.isNaN(at.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(driveIntlLocale(locale), {
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(at);
  } catch {
    return at.toISOString().slice(0, 16).replace("T", " ");
  }
}

/* -------------------------------------------------------------- errors */

const ERROR_KEYS: Record<string, TranslationKey> = {
  backup_not_found: `${K}.failed.gone`,
  backup_other_username: `${K}.problem.otherUser`,
  backup_unreadable: `${K}.problem.damaged`,
  backup_unsupported: `${K}.problem.newer`,
  backup_key_wrong: `${K}.problem.damaged`,
  restore_in_progress: `${K}.error.running`,
  restore_switching: `${K}.error.switching`,
  vault_mismatch: `${K}.failed.secretChanged`,
  account_not_empty: `${K}.failed.notEmpty`,
  drive_not_configured: "settings.backupDrive.error.notConfigured",
  drive_not_connected: "settings.backupDrive.error.notConnected",
  drive_disconnecting: "settings.backupDrive.disconnecting",
  drive_rate_limited: "settings.backupDrive.error.rateLimited",
  drive_unavailable: "settings.backupDrive.error.unavailable",
  locked: `${K}.unlockFirst`,
};

/** What to say when a request of the restore itself failed. */
export function restoreErrorKey(code: string | null | undefined): TranslationKey {
  const normalized = code?.trim().toLowerCase() ?? "";
  if (
    normalized === "plain_mode" ||
    normalized === "plain_mode_unsupported" ||
    normalized === "encrypted_required" ||
    normalized === "encrypted_storage_required" ||
    normalized === "vault_migration_required" ||
    normalized === "migration_required"
  ) {
    return "auth.encryptedRequired";
  }
  if (isReconnectCode(normalized)) return "settings.backupDrive.error.reconnect";
  return ERROR_KEYS[normalized] ?? `${K}.failed.other`;
}

/** Why a file of a restored account is not there; null for other errors. */
export function missingMediaKey(
  code: string | null | undefined,
): TranslationKey | null {
  if (code === "media_restoring") return `${K}.mediaRestoring`;
  return code === "media_missing" ? `${K}.mediaMissing` : null;
}

/* ------------------------------------------- taking over the new state */

/**
 * What this device has to remember between sending a restore and the moment
 * the messages are replaced. The vault is the wrapped form that the server
 * stores as well; it holds no secret in the clear.
 */
export interface PendingRestore {
  user_id: string;
  backup_id: string;
  /** Null until the server answered; the request may have got lost. */
  restore_id: string | null;
  /** The last restore before this one, to tell them apart. */
  previous_id: string | null;
  vault: EncryptedVault;
}

export function parsePendingRestore(raw: unknown): PendingRestore | null {
  const record = asRecord(raw);
  const vault = parseVault(record?.vault);
  const userId = text(record?.user_id);
  const backupId = text(record?.backup_id);
  if (
    !record ||
    !userId ||
    !backupId ||
    !vault ||
    typeof (vault as Partial<EncryptedVault>).verifier_b64 !== "string"
  ) {
    return null;
  }
  return {
    user_id: userId,
    backup_id: backupId,
    restore_id: text(record.restore_id),
    previous_id: text(record.previous_id),
    vault: vault as EncryptedVault,
  };
}

export type RestoreSettlement =
  /** Nothing to do (yet). */
  | { kind: "none" }
  /** The pending restore ended without touching the account. */
  | { kind: "discard" }
  /** The account was replaced: forget all copies; `vault` is the new one. */
  | { kind: "adopt"; vault: EncryptedVault | null };

function isPendingRestore(
  restore: RestoreStatus,
  pending: PendingRestore,
): boolean {
  if (pending.restore_id) return pending.restore_id === restore.id;
  return (
    restore.backup_id === pending.backup_id && restore.id !== pending.previous_id
  );
}

/**
 * Compare the server's last restore with what this device knows. `seenId` is
 * the last restore whose data this device has already taken over; it also
 * catches a restore that somebody made on another device.
 */
export function settleRestore(
  restore: RestoreStatus | null,
  pending: PendingRestore | null,
  seenId: string | null,
): RestoreSettlement {
  const mine = Boolean(restore && pending && isPendingRestore(restore, pending));
  if (restore?.messages_restored_at && (mine || restore.id !== seenId)) {
    return { kind: "adopt", vault: mine && pending ? pending.vault : null };
  }
  if (!pending || (mine && restore?.active)) return { kind: "none" };
  return { kind: "discard" };
}
