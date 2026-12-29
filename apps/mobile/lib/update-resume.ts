/**
 * Pause/resume rules for the APK self-update, kept free of Expo and React so
 * they can be tested in Node.
 *
 * `expo-file-system`'s Android implementation of `DownloadResumable` sends
 * `Range: bytes=<resumeData>-` and appends to the existing file when
 * `resumeData` is passed to `createDownloadResumable`. On Android `resumeData`
 * is literally the number of bytes already on disk (`file.length()`), so a
 * partial survives an app restart as long as two things are persisted: that
 * offset and what it belongs to.
 *
 * What it belongs to is the key below: URL + `versionCode` + `sha256`. A new
 * build must never append into an old partial, because the bytes would be from
 * a different APK. The server must also advertise `Accept-Ranges`, otherwise it
 * ignores the `Range` header and answers `200` with the whole file; the native
 * module would append it to the partial and produce a corrupt APK.
 */

import { translateCurrent, type TranslationKey } from "./i18n/locales";
import { isNetworkFailure } from "./offline";
import {
  bytesPair,
  downloadProgress,
  formatBytes,
  type DownloadProgress,
} from "./update-progress";

/** Identity of one APK release, as far as a partial download is concerned. */
export interface PartialKey {
  url: string;
  versionCode: number;
  sha256: string | null;
}

/** What is stored between attempts so a pause survives an app restart. */
export interface PartialRecord {
  key: PartialKey;
  /** Bytes on disk; also the `Range` offset the native module will ask for. */
  written: number;
  /** Total size from the server, `0` while it is unknown. */
  total: number;
  /** The cached file the bytes are in. */
  fileUri: string;
  /** Epoch ms of the pause, used to recognise stale records. */
  at: number;
}

export function partialKey(update: {
  apk_url: string;
  versionCode: number;
  sha256?: string | null;
}): PartialKey {
  const sha = update.sha256?.trim().toLowerCase();
  return {
    url: update.apk_url.trim(),
    versionCode: Number.isFinite(update.versionCode) ? update.versionCode : 0,
    sha256: sha ? sha : null,
  };
}

export function samePartialKey(left: PartialKey, right: PartialKey): boolean {
  return (
    left.url === right.url &&
    left.versionCode === right.versionCode &&
    left.sha256 === right.sha256
  );
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

/**
 * Read a stored record. Anything malformed is `null`: a partial that cannot be
 * trusted is thrown away rather than resumed into.
 */
export function parsePartialRecord(
  raw: string | null | undefined,
): PartialRecord | null {
  if (typeof raw !== "string" || raw.trim() === "") return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  const key = record.key as Record<string, unknown> | null;
  if (!key || typeof key !== "object") return null;
  if (typeof key.url !== "string" || key.url.trim() === "") return null;
  if (typeof key.versionCode !== "number" || !Number.isFinite(key.versionCode)) {
    return null;
  }
  if (key.sha256 !== null && typeof key.sha256 !== "string") return null;
  const written = count(record.written);
  const total = count(record.total);
  const at = count(record.at);
  if (written === null || total === null || at === null) return null;
  if (typeof record.fileUri !== "string" || record.fileUri === "") return null;
  return {
    key: {
      url: key.url,
      versionCode: key.versionCode,
      sha256: key.sha256 === null ? null : key.sha256.toLowerCase(),
    },
    written,
    total,
    fileUri: record.fileUri,
    at,
  };
}

export function serializePartialRecord(record: PartialRecord): string {
  return JSON.stringify(record);
}

/**
 * URIs a clean-up may delete: the current target, plus the stored record's
 * file only when that record points at the same version/path. A record from a
 * different update must never make this cleanup delete another build's APK.
 */
export function partialCleanupUris(
  target: string,
  record: PartialRecord | null,
): string[] {
  const uris = [target];
  if (record && record.fileUri === target && !uris.includes(record.fileUri)) {
    uris.push(record.fileUri);
  }
  return uris;
}

/** What the server said about `Range` support, or that it could not be asked. */
export type RangeSupport = "advertised" | "missing" | "unreachable";

export type CleanReason =
  | "no-partial"
  | "new-build"
  | "missing-file"
  | "wrong-size"
  | "no-ranges";

export type ResumeDecision =
  | { kind: "resume"; offset: number; total: number }
  | { kind: "complete"; written: number; total: number }
  | { kind: "clean"; reason: CleanReason }
  /** A partial exists but the server cannot be asked right now. Keep it. */
  | { kind: "offline" };

export interface ResumeInput {
  record: PartialRecord | null;
  key: PartialKey;
  /** Actual size of the partial on disk, `null` when it is gone. */
  fileSize: number | null;
  ranges: RangeSupport;
}

/**
 * Decide what a download attempt should do with the bytes that are already on
 * disk. Only `resume` and `complete` keep the file; every `clean` reason means
 * the partial is unusable and must be deleted before a fresh download.
 */
export function decideResume(input: ResumeInput): ResumeDecision {
  const { record, key, fileSize, ranges } = input;
  if (!record) return { kind: "clean", reason: "no-partial" };
  if (!samePartialKey(record.key, key)) {
    return { kind: "clean", reason: "new-build" };
  }
  if (fileSize === null || !Number.isFinite(fileSize) || fileSize <= 0) {
    return { kind: "clean", reason: "missing-file" };
  }
  const written = Math.floor(fileSize);
  const total = record.total;
  if (total > 0 && written > total) {
    return { kind: "clean", reason: "wrong-size" };
  }
  // Every byte is already here; skip the request and go straight to
  // verification. Asking for `bytes=<total>-` would be a `416`.
  if (total > 0 && written >= total) {
    return { kind: "complete", written: total, total };
  }
  if (ranges === "unreachable") return { kind: "offline" };
  // Without `Accept-Ranges` the server answers the range with a full `200`,
  // which the native module appends to the partial: corrupt, and only caught
  // later by the sha256 check. Start clean instead.
  if (ranges !== "advertised") {
    return { kind: "clean", reason: "no-ranges" };
  }
  return { kind: "resume", offset: written, total };
}

/**
 * Progress for a paused download: bytes on disk against the total the server
 * advertised. `total <= 0` stays unmeasurable, so the UI prints bytes only.
 */
export function partialProgress(
  written: number,
  total: number,
): DownloadProgress {
  return downloadProgress(Math.max(0, written), total);
}

/** The quiet line under the ring while paused: `18.4 / 40.0 MB · paused`. */
export function pausedLine(progress: DownloadProgress): string {
  const pair = progress.measurable
    ? bytesPair(progress)
    : formatBytes(progress.written);
  return translateCurrent("updates.pausedLine", { pair });
}

/** Why a download stopped without being finished or failing. */
export type PauseReason =
  | "offline"
  | "wifi"
  | "background"
  | "stalled"
  | "restart"
  | "manual"
  | "unknown";

const PAUSE_COPY: Record<PauseReason, TranslationKey> = {
  offline: "updates.pauseOffline",
  wifi: "updates.pauseWifi",
  background: "updates.pauseBackground",
  stalled: "updates.pauseStalled",
  restart: "updates.pauseRestart",
  manual: "updates.pauseManual",
  unknown: "updates.pauseUnknown",
};

export function pausedCopy(reason: PauseReason): string {
  return translateCurrent(PAUSE_COPY[reason]);
}

/**
 * Transport failures from `expo-file-system` are plain `Error`s from OkHttp,
 * not `ApiError`s, so the shared classifier alone cannot see them. The message
 * patterns below are what OkHttp/Java print for the failures that mean "the
 * connection went away", not "the server rejected this".
 */
const NETWORK_HINTS = [
  /unable to resolve host/i,
  /no address associated with hostname/i,
  /unknownhostexception/i,
  /failed to connect/i,
  /connection (?:reset|refused|closed|aborted)/i,
  /network is unreachable/i,
  /no internet/i,
  /\b(?:device is )?offline\b/i,
  /software caused connection abort/i,
  /\btimed? ?out\b/i,
  /\btimeout\b/i,
  /broken pipe/i,
  /econn(reset|refused|aborted)/i,
  /en(etunreach|etdown)/i,
  /enotfound/i,
  /ehostunreach/i,
  /etimedout/i,
  /eai_again/i,
  /fetch failed/i,
  /failed to fetch/i,
  /network request failed/i,
  /socket.*closed/i,
  /stream (?:reset|closed)/i,
];

/**
 * Gateway/server failures are transient for update checks/fetches: the route
 * works, the server is just temporarily unable to answer (e.g. the ppipac
 * stack is restarting behind a 502). Match explicit HTTP status wording only,
 * so a manifest parse/signature/checksum error with an unrelated number in it
 * stays fatal. 4xx answers are deliberately not matched.
 */
const TRANSIENT_HTTP_HINTS = [
  /\bHTTP(?:\/\d(?:\.\d)?)?\s*(?:status(?:\s+code)?)?\s*[:=]?\s*(?:500|502|503|504)\b/i,
  /\b(?:status|status\s+code|response\s+code|error\s+code)\s*[:=]?\s*(?:500|502|503|504)\b/i,
  /\b(?:answered|returned|responded(?:\s+with)?|gave)\s+(?:HTTP\s+)?(?:status(?:\s+code)?\s+)?(?:500|502|503|504)\b/i,
  /\b(?:500|502|503|504)\s+(?:internal server error|bad gateway|service unavailable|gateway timeout)\b/i,
  /\b(?:internal server error|bad gateway|service unavailable|gateway timeout)\b/i,
];

/**
 * EOF/truncation errors are ambiguous: a manifest or JSON parse can fail with
 * "unexpected end of file" while the connection itself was fine. Treat them
 * as transport failures only when a nested cause is clearly a network error.
 */
const EOF_HINTS = [
  /unexpected end of (?:(?:file|input)\b|stream\b)/i,
  /unexpected eof/i,
  /\btruncated\b/i,
];

function errorMessage(error: unknown): string | null {
  return error instanceof Error
    ? error.message
    : typeof error === "string"
      ? error
      : null;
}

function hasTransientHttpStatus(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && status >= 500 && status <= 599;
}

function isTransientHttpMessage(message: string): boolean {
  return TRANSIENT_HTTP_HINTS.some((pattern) => pattern.test(message));
}

/** Look through wrapped causes for an unambiguous network failure. */
function hasClearNetworkCause(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth += 1) {
    if (isNetworkFailure(current) || hasTransientHttpStatus(current)) return true;
    const message = errorMessage(current);
    if (
      message &&
      (NETWORK_HINTS.some((pattern) => pattern.test(message)) ||
        isTransientHttpMessage(message))
    ) {
      return true;
    }
    if (current instanceof Error && "cause" in current) {
      current = (current as Error & { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}

export function looksLikeNetworkError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth += 1) {
    if (isNetworkFailure(current) || hasTransientHttpStatus(current)) return true;
    const message = errorMessage(current);
    if (message) {
      if (
        NETWORK_HINTS.some((pattern) => pattern.test(message)) ||
        isTransientHttpMessage(message)
      ) {
        return true;
      }
      if (EOF_HINTS.some((pattern) => pattern.test(message))) {
        return hasClearNetworkCause(current);
      }
    }
    if (current instanceof Error && "cause" in current) {
      current = (current as Error & { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return false;
}
