/**
 * Pure decision and copy helpers for installing a downloaded APK.
 *
 * Kept free of Expo and React so the rules can be tested in Node:
 * - when to prefer a JavaScript (OTA) update and when an APK is the only way,
 * - whether a downloaded APK matches the manifest's sha256,
 * - how an Android install-permission lookup maps to what the UI should say,
 * - what each failure stage is called, so the screen never shows a silent or
 *   mislabelled failure.
 */
import { translate, translateCurrent, type TranslationKey } from "./i18n/locales";
import { progressLine, type DownloadProgress } from "./update-progress";
import {
  compareVersions,
  selectUpdate,
  type MobileUpdate,
} from "./update-manifest";

/** The exact stage that failed, shown in front of the short reason. */
export type UpdateFailureStage =
  | "manifest"
  | "download"
  | "checksum"
  | "installer"
  | "apply";

export interface UpdateFailure {
  stage: UpdateFailureStage;
  reason: string;
}

const STAGE_LABEL_KEYS: Record<UpdateFailureStage, TranslationKey> = {
  manifest: "updates.stageManifest",
  download: "updates.stageDownload",
  checksum: "updates.stageChecksum",
  installer: "updates.stageInstaller",
  apply: "updates.stageApply",
};

/** `Manifest failed: …`, `Checksum failed: …` — never a bare "Try again". */
export function updateFailureLine(failure: UpdateFailure): string {
  const reason =
    failure.reason.trim() || translateCurrent("updates.unknownError");
  return translateCurrent("updates.failureLine", {
    stage: translateCurrent(STAGE_LABEL_KEYS[failure.stage]),
    reason,
  });
}

/** A typed failure so `downloadAndInstall` can carry its stage to the UI. */
export class UpdateFailureError extends Error {
  readonly stage: UpdateFailureStage;
  readonly reason: string;

  constructor(stage: UpdateFailureStage, reason: string) {
    const clean = reason.trim() || translateCurrent("updates.unknownError");
    super(updateFailureLine({ stage, reason: clean }));
    this.name = "UpdateFailureError";
    this.stage = stage;
    this.reason = clean;
    // Keep `instanceof` working when TypeScript targets ES5-style classes.
    Object.setPrototypeOf(this, UpdateFailureError.prototype);
  }
}

export function failureFrom(
  cause: unknown,
  fallbackStage: UpdateFailureStage,
  fallbackReason: string,
): UpdateFailure {
  if (cause instanceof UpdateFailureError) {
    return { stage: cause.stage, reason: cause.reason };
  }
  const message =
    cause instanceof Error
      ? cause.message.trim()
      : typeof cause === "string"
        ? cause.trim()
        : "";
  return {
    stage: fallbackStage,
    reason: message || fallbackReason,
  };
}

/**
 * Which update path the app should take.
 *
 * OTA stays first when it works: a pending bundle only needs a restart and is
 * never replaced by an APK prompt, unless the OTA path itself just failed
 * (e.g. applying the bundle was refused). A newer `versionCode` is an APK-only
 * update (the runtime changed). When the OTA path has already failed, a
 * strictly newer release from `latest.json` becomes an APK fallback; a
 * strictly older manifest is ignored.
 *
 * An APK with the same version/versionCode as the running build is never
 * offered automatically just because OTA failed — that only produced a
 * "0.9.3 → 0.9.3" install prompt on every launch while the manifest was down.
 * Same-build reinstall is allowed only when the caller explicitly asks for a
 * repair path (`allowSameBuildReinstall`, e.g. Settings or an actual apply
 * failure).
 */
export type UpdatePathReason =
  | "ota-pending"
  | "ota-available"
  | "apk-newer"
  | "ota-fallback"
  | "unsupported"
  | "up-to-date"
  | "no-apk-feed"
  | "apk-too-old"
  | "same-build";

export type UpdatePathDecision =
  | { route: "ota"; reason: "ota-pending" | "ota-available" }
  | {
      route: "apk";
      reason: "apk-newer" | "ota-fallback";
      apk: MobileUpdate;
      /** True when the manifest is not newer, i.e. this reinstalls the build. */
      reinstall: boolean;
    }
  | {
      route: "none";
      reason:
        | "unsupported"
        | "up-to-date"
        | "no-apk-feed"
        | "apk-too-old"
        | "same-build";
    };

export interface UpdatePathInput {
  platform: string;
  /** Whether this build can apply JavaScript bundles at all. */
  otaAvailable: boolean;
  /** A downloaded JavaScript bundle is waiting for a restart. */
  otaPending: boolean;
  /** The last OTA check, fetch or apply failed. */
  otaFailed: boolean;
  /** Newest release from `latest.json`, even when not newer than this build. */
  apk: MobileUpdate | null;
  currentCode: number;
  currentVersion: string;
  /**
   * True only for an explicit manual repair (Settings) or an actual apply /
   * install failure. Automatic OTA failures keep `false` and never prompt a
   * same-build reinstall.
   */
  allowSameBuildReinstall?: boolean;
}

function isStrictlyOlder(
  apk: MobileUpdate,
  currentCode: number,
  currentVersion: string,
): boolean {
  if (apk.versionCode > 0 && currentCode > 0) {
    return apk.versionCode < currentCode;
  }
  return compareVersions(apk.version, currentVersion) < 0;
}

export function chooseUpdatePath(input: UpdatePathInput): UpdatePathDecision {
  if (input.platform !== "android") {
    return { route: "none", reason: "unsupported" };
  }
  const newer = selectUpdate(input.apk, {
    currentCode: input.currentCode,
    currentVersion: input.currentVersion,
  });
  if (input.otaFailed) {
    if (!input.apk) return { route: "none", reason: "no-apk-feed" };
    if (isStrictlyOlder(input.apk, input.currentCode, input.currentVersion)) {
      return { route: "none", reason: "apk-too-old" };
    }
    if (!newer) {
      // Same version/versionCode as the running build. Only an explicit repair
      // may reinstall it; an automatic OTA failure must never prompt it.
      if (!input.allowSameBuildReinstall) {
        return { route: "none", reason: "same-build" };
      }
      return {
        route: "apk",
        reason: "ota-fallback",
        apk: input.apk,
        reinstall: true,
      };
    }
    return {
      route: "apk",
      reason: "ota-fallback",
      apk: input.apk,
      reinstall: false,
    };
  }
  if (input.otaPending) {
    return { route: "ota", reason: "ota-pending" };
  }
  if (newer) {
    return {
      route: "apk",
      reason: "apk-newer",
      apk: newer,
      reinstall: false,
    };
  }
  if (input.otaAvailable) {
    return { route: "ota", reason: "ota-available" };
  }
  return {
    route: "none",
    reason: input.apk ? "up-to-date" : "no-apk-feed",
  };
}

export type ChecksumVerdict =
  | { ok: true; sha256: string }
  | {
      ok: false;
      reason:
        | "missing-expected"
        | "invalid-expected"
        | "missing-actual"
        | "invalid-actual"
        | "mismatch";
      expected: string | null;
      actual: string | null;
    };

const SHA256 = /^[0-9a-f]{64}$/;

function normalizeSha(value: string | null | undefined): string | null {
  const clean = value?.trim().toLowerCase();
  return clean ? clean : null;
}

/**
 * Compare the manifest checksum with the digest of the downloaded file.
 * The result is authoritative: any non-ok verdict must delete the file and
 * refuse to open Android's installer.
 */
export function verifyApkSha256(
  expected: string | null | undefined,
  actual: string | null | undefined,
): ChecksumVerdict {
  const cleanExpected = normalizeSha(expected);
  const cleanActual = normalizeSha(actual);
  if (!cleanExpected) {
    return {
      ok: false,
      reason: "missing-expected",
      expected: null,
      actual: cleanActual,
    };
  }
  if (!SHA256.test(cleanExpected)) {
    return {
      ok: false,
      reason: "invalid-expected",
      expected: cleanExpected,
      actual: cleanActual,
    };
  }
  if (!cleanActual) {
    return {
      ok: false,
      reason: "missing-actual",
      expected: cleanExpected,
      actual: null,
    };
  }
  if (!SHA256.test(cleanActual)) {
    return {
      ok: false,
      reason: "invalid-actual",
      expected: cleanExpected,
      actual: cleanActual,
    };
  }
  if (cleanExpected !== cleanActual) {
    return {
      ok: false,
      reason: "mismatch",
      expected: cleanExpected,
      actual: cleanActual,
    };
  }
  return { ok: true, sha256: cleanActual };
}

export function checksumFailureCopy(
  verdict: Extract<ChecksumVerdict, { ok: false }>,
): string {
  switch (verdict.reason) {
    case "missing-expected":
    case "invalid-expected":
      return translateCurrent("updates.checksumMissing");
    case "missing-actual":
    case "invalid-actual":
      return translateCurrent("updates.checksumFailed");
    case "mismatch":
    default:
      return translateCurrent("updates.checksumMismatch");
  }
}

export type InstallPermissionState = "not-needed" | "granted" | "denied" | "unknown";

export interface InstallPermissionInput {
  platform: string;
  /** Android API level (`Platform.Version` on Android). */
  sdkInt?: number | null;
  /** `PackageManager.canRequestPackageInstalls()`; null when unreadable. */
  canRequestPackageInstalls?: boolean | null;
}

/** Map the platform permission facts to what the installer flow should do. */
export function installPermissionState(
  input: InstallPermissionInput,
): InstallPermissionState {
  if (input.platform !== "android") return "not-needed";
  if (
    typeof input.sdkInt === "number" &&
    Number.isFinite(input.sdkInt) &&
    input.sdkInt > 0 &&
    input.sdkInt < 26
  ) {
    // Before Android 8 there is no per-app "install unknown apps" switch.
    return "not-needed";
  }
  if (typeof input.canRequestPackageInstalls === "boolean") {
    return input.canRequestPackageInstalls ? "granted" : "denied";
  }
  return "unknown";
}

export const INSTALL_PERMISSION_COPY = translate("en", "updates.installPermissionCopy");

export const INSTALLER_OPENED_COPY = translate("en", "updates.installerOpenedCopy");

export const INSTALLER_OPENED_TITLE = translate("en", "updates.titleDone");

export function installPermissionCopy(state: InstallPermissionState): string | null {
  if (state === "denied") return translateCurrent("updates.installPermissionCopy");
  return null;
}

/** The browser download page, kept only as the last resort. */
export function browserFallbackUrl(serverUrl: string | null | undefined): string | null {
  const base = serverUrl?.trim().replace(/\/+$/, "");
  if (!base) return null;
  return `${base}/dl`;
}

/**
 * Safe file-name component for the cached APK. `version` comes from
 * `latest.json`, so never let slashes, `..` or control characters choose a
 * path outside the dedicated update cache directory.
 */
export function safeApkFileVersion(version: string): string {
  const clean = version
    .trim()
    .replace(/[^0-9A-Za-z._-]+/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 48);
  return clean || "update";
}

/** The progress line shown while the APK is arriving. */
export function downloadProgressLabel(progress: DownloadProgress): string {
  return progressLine(progress);
}
