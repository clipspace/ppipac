import Constants from "expo-constants";
import * as Application from "expo-application";
import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { Platform } from "react-native";
import { ApiError } from "@ppipac/client-core";

import { reportNetworkContact, reportNetworkFailure } from "./api";
import { kv } from "./kv";
import { translateCurrent } from "./i18n/locales";
import {
  checksumFailureCopy,
  safeApkFileVersion,
  UpdateFailureError,
  verifyApkSha256,
} from "./update-install";
import { installPermission, openInstaller } from "./update-installer";
import {
  parseUpdateManifest,
  resolveApkUrl,
  selectUpdate,
  type MobileUpdate,
} from "./update-manifest";
import {
  decideResume,
  looksLikeNetworkError,
  partialKey,
  parsePartialRecord,
  partialCleanupUris,
  serializePartialRecord,
  samePartialKey,
  type PartialRecord,
  type PauseReason,
  type RangeSupport,
} from "./update-resume";
import { shouldSelfUpdate } from "./update-target";
import { canDownloadOnCurrentNetwork } from "./update-network";
import {
  refreshUpdateNetwork,
  subscribeUpdateNetwork,
} from "./update-network-state";

/**
 * Self-update for the Android APK.
 *
 * The app fetches `<server>/downloads/latest.json`, compares its own
 * versionCode, downloads the APK from the same server, and opens Android's
 * package installer. It only runs in a standalone Android build; Expo Go and
 * the web preview cannot replace themselves.
 *
 * The server hosts both files (see deploy/Caddyfile.example and
 * deploy/README.md). Nothing is fetched from a third-party update service.
 *
 * A 40 MB APK is a long download on a phone, so it is resumable:
 *
 * - the partial lives in the cache directory; the byte count and the release it
 *   belongs to (URL + versionCode + sha256) are stored in the key-value store,
 *   which survives an app restart;
 * - on Android `resumeData` *is* that byte count, so constructing a new
 *   `DownloadResumable` with it makes the native module send `Range: bytes=N-`
 *   and append to the file (see `expo-file-system`'s legacy Android module);
 * - a server that does not advertise `Accept-Ranges` ignores the header and
 *   answers `200` with the whole file, which would corrupt the partial. That is
 *   checked with a `HEAD` first; such a server forces a clean restart.
 */
export type { MobileUpdate } from "./update-manifest";

export function isStandaloneAndroid(): boolean {
  return shouldSelfUpdate({
    platform: Platform.OS,
    dev: typeof __DEV__ === "undefined" ? undefined : __DEV__,
    applicationId: Application.applicationId,
  });
}

export function currentBuildNumber(): number {
  const raw = Application.nativeBuildVersion;
  const value = raw ? Number.parseInt(raw, 10) : 0;
  return Number.isFinite(value) ? value : 0;
}

export function currentAppVersion(): string {
  return (
    Application.nativeApplicationVersion ??
    Constants.expoConfig?.version ??
    "0.1.0"
  );
}

export async function checkForMobileUpdate(
  serverUrl: string,
): Promise<MobileUpdate | null> {
  const manifest = await latestApkRelease(serverUrl);
  return manifest
    ? selectUpdate(manifest, {
        currentCode: currentBuildNumber(),
        currentVersion: currentAppVersion(),
      })
    : null;
}

/**
 * The server URL without trailing slashes, query string or fragment. A path
 * prefix is kept because a ppipac server can live behind one.
 */
function serverBaseUrl(serverUrl: string): string {
  const withoutFragment = serverUrl.split("#", 1)[0] ?? serverUrl;
  const queryIndex = withoutFragment.indexOf("?");
  const path =
    queryIndex === -1
      ? withoutFragment
      : withoutFragment.slice(0, queryIndex);
  return path.replace(/\/+$/, "");
}

/**
 * Per-check cache-busted manifest URL. Expo's `expo/fetch` ignores the WHATWG
 * `cache` option and OkHttp may otherwise serve a heuristically cached
 * `latest.json` (the static feed has no Cache-Control), leaving devices on an
 * old release convinced they are up to date.
 */
function latestManifestUrl(serverUrl: string, stamp: number): string {
  const withoutFragment = serverUrl.split("#", 1)[0] ?? serverUrl;
  const queryIndex = withoutFragment.indexOf("?");
  const query =
    queryIndex === -1 ? "" : withoutFragment.slice(queryIndex + 1);
  const separator = query ? "&" : "";
  return `${serverBaseUrl(serverUrl)}/downloads/latest.json?${query}${separator}t=${stamp}`;
}

/**
 * The newest release the server advertises, even when this build already runs
 * it. `checkForMobileUpdate` filters this down to "strictly newer than me";
 * diagnostics need the unfiltered answer to tell a build on an old runtime
 * that a newer APK exists, instead of printing "up to date".
 */
export async function latestApkRelease(
  serverUrl: string,
): Promise<MobileUpdate | null> {
  if (!isStandaloneAndroid()) return null;

  const base = serverBaseUrl(serverUrl);
  const manifestUrl = latestManifestUrl(serverUrl, Date.now());
  let response: Response;
  try {
    response = await fetch(manifestUrl, {
      headers: {
        accept: "application/json",
        "cache-control": "no-cache",
      },
      cache: "no-store",
    });
  } catch (error) {
    /*
     * This path uses the platform fetch instead of the shared client, so it
     * has to translate its own rejection into the transport code the
     * connectivity rules understand. Aborts do not reach here.
     */
    reportNetworkFailure(
      error instanceof ApiError
        ? error
        : new ApiError(
            0,
            "network_error",
            translateCurrent("updates.serverUnreachable"),
          ),
    );
    throw error;
  }
  // Any answer proves the route to the server works, even a 404 feed.
  reportNetworkContact();
  if (!response.ok) {
    // A 5xx/gateway failure is transient: surface it as a server error so the
    // caller can retry quietly instead of treating the feed as "no release".
    if (response.status >= 500 && response.status <= 599) {
      throw new Error(
        `The update server answered ${response.status}.`,
        { cause: { status: response.status } },
      );
    }
    return null;
  }

  const manifest = parseUpdateManifest(await response.json());
  if (!manifest) return null;
  // The manifest is served by this same server, so a relative path keeps
  // working on LAN, Tailscale, a tunnel or the public domain.
  return { ...manifest, apk_url: resolveApkUrl(manifest.apk_url, base) };
}

/** Dedicated cache folder exposed by the FileProvider's narrow cache-path. */
function updatesDirectory(): string {
  return `${FileSystem.cacheDirectory}ppipac-updates/`;
}

/** Where the APK lands (and where a partial keeps growing). */
function targetFor(update: MobileUpdate): string {
  return `${updatesDirectory()}ppipac-${safeApkFileVersion(update.version)}.apk`;
}

async function ensureUpdatesDirectory(): Promise<void> {
  const dir = updatesDirectory();
  const info = await FileSystem.getInfoAsync(dir);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(dir, { intermediates: true });
  }
}

/** One record per device: only one APK download runs at a time. */
const PARTIAL_STORE = "ppipac.update.partial";

/** Below this an "APK" is an error page, not a build. */
const MIN_APK_BYTES = 1_000_000;

/** How often a running download saves its offset, so even a kill resumes. */
const PERSIST_BYTES = 2 * 1024 * 1024;
const PERSIST_MS = 4_000;

async function readPartial(): Promise<PartialRecord | null> {
  // A write from the previous attempt may still be landing.
  await storeWrites;
  try {
    return parsePartialRecord(await kv.getItem(PARTIAL_STORE));
  } catch {
    // Storage is best effort: a lost record only costs a restart of the
    // download, never a corrupt install.
    return null;
  }
}

async function writePartial(record: PartialRecord | null): Promise<void> {
  try {
    if (record) {
      await kv.setItem(PARTIAL_STORE, serializePartialRecord(record));
    } else {
      await kv.removeItem(PARTIAL_STORE);
    }
  } catch {
    // See `readPartial`.
  }
}

/**
 * Every record write and delete goes through one promise chain. The progress
 * callback saves periodically and a success deletes the record; without the
 * chain the delete could land first and leave a stale partial behind.
 */
let storeWrites: Promise<void> = Promise.resolve();

function queueStore(task: () => Promise<void>): Promise<void> {
  storeWrites = storeWrites.then(task, task);
  return storeWrites;
}

/** Bytes of the file at `uri`, or `null` when it is missing or empty. */
async function sizeOf(uri: string): Promise<number | null> {
  try {
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory) return null;
    return typeof info.size === "number" && info.size > 0 ? info.size : null;
  } catch {
    return null;
  }
}

function recordFor(
  update: MobileUpdate,
  written: number,
  total: number,
): PartialRecord | null {
  if (!Number.isFinite(written) || written <= 0) return null;
  return {
    key: partialKey(update),
    written: Math.floor(written),
    total: Number.isFinite(total) && total > 0 ? Math.floor(total) : 0,
    fileUri: targetFor(update),
    at: Date.now(),
  };
}

/**
 * Remember what is on disk so the next attempt (in this session or after a
 * restart) can continue instead of starting over.
 */
function rememberPartial(
  update: MobileUpdate,
  written: number,
  total: number,
): Promise<void> {
  return queueStore(() =>
    writePartial(recordFor(update, written, total)),
  );
}

/** Drop the record after a successful install or a forced clean restart. */
function forgetPartial(): Promise<void> {
  return queueStore(() => writePartial(null));
}

/** Delete every partial this release has ever had. */
async function clearPartial(target: string): Promise<void> {
  const record = await readPartial();
  const uris = partialCleanupUris(target, record);
  await queueStore(async () => {
    for (const uri of uris) {
      try {
        await FileSystem.deleteAsync(uri, { idempotent: true });
      } catch {
        // A file that is already gone is exactly what was wanted.
      }
    }
    await writePartial(null);
  });
}

/**
 * Whether the server can answer a `Range` request. `unreachable` is distinct
 * from `missing`: the partial must be kept until the server can be asked.
 */
async function probeRanges(url: string): Promise<RangeSupport> {
  try {
    const response = await fetch(url, { method: "HEAD", cache: "no-store" });
    // The answer itself proves the network is back, even a 405 for HEAD.
    reportNetworkContact();
    const value = response.headers.get("accept-ranges");
    if (response.ok && value?.toLowerCase().includes("bytes")) {
      return "advertised";
    }
    return "missing";
  } catch {
    return "unreachable";
  }
}

/** What a finished (or paused) attempt hands back to the updater screen. */
export type UpdateOutcome =
  /**
   * Android's package installer was opened. This is not an install: the person
   * still has to confirm it in the system installer.
   */
  | { status: "installer-opened"; uri: string }
  /**
   * The APK downloaded and passed verification, but Android has the per-app
   * "Install unknown apps" switch off; the UI must deep-link to settings.
   */
  | { status: "permission-required"; uri: string }
  /**
   * Background run: the APK is downloaded and verified, and Android's
   * installer is the only step left (it always needs a person).
   */
  | { status: "ready"; uri: string }
  | {
      status: "paused";
      reason: PauseReason;
      written: number;
      total: number;
    };

/** Options shared by the screen and the headless background task. */
export interface DownloadOptions {
  /**
   * A partial existed but the server does not support ranges, so it had to be
   * thrown away. The UI says so once instead of silently starting over.
   */
  onRestarted?: () => void;
  /**
   * Hand the APK to Android's installer after verification. The background
   * task passes false: a headless run cannot confirm the installer intent, so
   * it only notifies that the update is ready.
   */
  install?: boolean;
  /**
   * Epoch ms after which the download pauses at a byte boundary. Used by the
   * background task to stay inside WorkManager's time budget.
   */
  deadline?: number;
  /**
   * The person confirmed a manual check on mobile data. Automatic downloads
   * leave this false: they wait for Wi-Fi and pause if it goes away.
   */
  allowMetered?: boolean;
}

/** A running download that the UI can pause without losing the bytes. */
export interface UpdateDownload {
  /**
   * Resolves when the installer was opened, or when the download paused with
   * the partial safely on disk. Rejects only for a real failure.
   */
  done: Promise<UpdateOutcome>;
  /** Stop and drop the bytes (the user chose Later). */
  cancel: () => Promise<void>;
  /** Stop at a byte boundary; the partial stays resumable. */
  pause: (reason?: PauseReason) => Promise<void>;
}

/**
 * Start (or continue) the APK download. A matching partial on disk is picked up
 * automatically; the caller does not have to say whether this is a resume.
 */
export function downloadAndInstall(
  update: MobileUpdate,
  onProgress: (progress: { written: number; total: number }) => void,
  options: DownloadOptions = {},
): UpdateDownload {
  let canceled = false;
  let pauseRequested: PauseReason | null = null;
  let current: FileSystem.DownloadResumable | null = null;
  /** The verification/installer step currently in flight, so cancel can wait. */
  let activeFinish: Promise<UpdateOutcome> | null = null;
  /** True once Android's installer intent was handed off; do not delete under it. */
  let installerStarted = false;
  let written = 0;
  let total = 0;
  /** Last offset persisted to storage, so progress saves are throttled. */
  let savedAt = 0;
  let savedTime = 0;
  /** Fires when the background run runs out of time; cleared when it ends. */
  let budgetTimer: ReturnType<typeof setTimeout> | null = null;

  const target = targetFor(update);
  const key = partialKey(update);

  const paused = (reason: PauseReason): UpdateOutcome => ({
    status: "paused",
    reason,
    written,
    total,
  });

  const pause = async (reason: PauseReason = "manual"): Promise<void> => {
    pauseRequested = reason;
    const handle = current;
    if (!handle) return;
    try {
      await handle.pauseAsync();
    } catch {
      // The download may have just finished or failed on its own; the flow
      // below still records whatever landed.
    }
  };

  /** Verify the finished APK and hand it to Android's installer. */
  const finish = async (uri: string): Promise<UpdateOutcome> => {
    if (canceled) return paused("manual");
    const info = await FileSystem.getInfoAsync(uri);
    if (canceled) return paused("manual");
    if (!info.exists || !info.size || info.size < MIN_APK_BYTES) {
      await clearPartial(target);
      throw new UpdateFailureError(
        "download",
        translateCurrent("updates.incompleteDownload"),
      );
    }

    // The manifest carries a SHA-256; verify it before handing the file to
    // Android's installer. A mismatch means a truncated or swapped download,
    // and a missing checksum is refused too instead of installing blind.
    let digest: string | null = null;
    try {
      digest = await new File(uri).digest("SHA-256");
    } catch {
      digest = null;
    }
    // Cancel during the digest must stop, not turn into a checksum error.
    if (canceled) return paused("manual");
    const verdict = verifyApkSha256(update.sha256, digest);
    if (!verdict.ok) {
      await clearPartial(target);
      throw new UpdateFailureError("checksum", checksumFailureCopy(verdict));
    }

    if (options.install === false) {
      // Keep the record complete: the next foreground check finds every byte
      // on disk and opens the installer without downloading anything again.
      await rememberPartial(update, info.size, info.size);
      reportNetworkContact();
      return { status: "ready", uri };
    }

    if (installPermission() === "denied") {
      if (canceled) return paused("manual");
      // Keep the verified APK so the retry after granting the permission does
      // not download 40 MB again.
      await rememberPartial(update, info.size, info.size);
      reportNetworkContact();
      return { status: "permission-required", uri };
    }

    if (canceled) return paused("manual");
    installerStarted = true;
    try {
      await openPackageInstaller(uri);
    } catch (cause) {
      installerStarted = false;
      await rememberPartial(update, info.size, info.size);
      const reason =
        cause instanceof UpdateFailureError
          ? cause.reason
          : cause instanceof Error && cause.message.trim()
            ? cause.message.trim()
            : translateCurrent("updates.packageInstallerFailed");
      if (
        /unknown apps|install unknown|permission|not allowed|REQUEST_INSTALL_PACKAGES/i.test(
          reason,
        )
      ) {
        // On an older APK without the native permission check this is how the
        // missing "Install unknown apps" switch shows up; deep-link to it.
        reportNetworkContact();
        return { status: "permission-required", uri };
      }
      if (cause instanceof UpdateFailureError) throw cause;
      throw new UpdateFailureError("installer", reason);
    }
    await forgetPartial();
    reportNetworkContact();
    return { status: "installer-opened", uri };
  };

  /** Run `finish` and let `cancel` wait for it instead of deleting mid-digest. */
  const runFinish = (uri: string): Promise<UpdateOutcome> => {
    const pending = finish(uri);
    activeFinish = pending;
    return pending.finally(() => {
      if (activeFinish === pending) activeFinish = null;
    });
  };

  const done = (async (): Promise<UpdateOutcome> => {
    let stopNetworkWatch: (() => void) | null = null;
    try {
    if (!isStandaloneAndroid()) {
      throw new UpdateFailureError(
        "manifest",
        translateCurrent("updates.selfUpdateAndroidOnly"),
      );
    }

    const record = await readPartial();
    const sameTarget = record?.fileUri === target;
    const fileSize = sameTarget ? await sizeOf(target) : null;

    if (!options.allowMetered) {
      const network = await refreshUpdateNetwork();
      if (!canDownloadOnCurrentNetwork(network)) {
        written = fileSize ?? record?.written ?? 0;
        total = record?.total ?? 0;
        return paused("wifi");
      }
      stopNetworkWatch = subscribeUpdateNetwork((next) => {
        if (!canDownloadOnCurrentNetwork(next)) {
          void pause("wifi");
        }
      });
    }

    const canResume =
      record !== null && samePartialKey(record.key, key) && fileSize !== null;
    const ranges: RangeSupport = canResume
      ? await probeRanges(update.apk_url)
      : "missing";
    const decision = decideResume({ record, key, fileSize, ranges });

    if (decision.kind === "offline") {
      reportNetworkFailure(
        new ApiError(0, "network_error", "The update server could not be reached."),
      );
      written = fileSize ?? 0;
      total = record?.total ?? 0;
      return paused("offline");
    }

    if (decision.kind === "clean") {
      // A partial from another build, a broken file, or a server that cannot
      // range: it must never be appended to. Deleting it is the safe move.
      await clearPartial(target);
      if (decision.reason === "no-ranges") options.onRestarted?.();
    }

    if (decision.kind === "complete") {
      // Every byte is already on disk; a range request would be a 416.
      written = decision.written;
      total = decision.total;
      onProgress({ written, total });
      return runFinish(target);
    }

    let offset = 0;
    if (decision.kind === "resume") {
      offset = decision.offset;
      total = decision.total;
    }
    written = offset;
    onProgress({ written, total });

    if (pauseRequested) return paused(pauseRequested);
    if (canceled) return paused("manual");

    if (options.deadline !== undefined) {
      if (Date.now() >= options.deadline) {
        // Out of time before the first byte: keep the offset for the next run.
        await rememberPartial(update, written, total);
        return paused("unknown");
      }
      // WorkManager stops the worker at its own limit; pausing first lets the
      // native module close the file and the offset be written.
      budgetTimer = setTimeout(
        () => void pause("unknown"),
        Math.max(0, options.deadline - Date.now()),
      );
    }

    try {
      await ensureUpdatesDirectory();
    } catch {
      await clearPartial(target);
      throw new UpdateFailureError(
        "download",
        "ppipac could not prepare its cache for the update.",
      );
    }

    const download = FileSystem.createDownloadResumable(
      update.apk_url,
      target,
      {},
      (progress) => {
        if (canceled || pauseRequested) return;
        written = progress.totalBytesWritten;
        // The native module reports `Content-Length + resumeData`, i.e. the
        // whole file, even for a `206`.
        if (progress.totalBytesExpectedToWrite > 0) {
          total = progress.totalBytesExpectedToWrite;
        }
        onProgress({ written, total });
        // Save the offset now and then, so even an Android kill (which runs no
        // JS at all) leaves a record that lets the next launch resume.
        const now = Date.now();
        if (written - savedAt >= PERSIST_BYTES || now - savedTime >= PERSIST_MS) {
          savedAt = written;
          savedTime = now;
          void rememberPartial(update, written, total);
        }
      },
      // On Android this is the byte offset the native module ranges from.
      offset > 0 ? String(offset) : undefined,
    );
    current = download;

    let result: FileSystem.FileSystemDownloadResult | null | undefined;
    try {
      result = await download.downloadAsync();
    } catch (cause) {
      current = null;
      const onDisk = await sizeOf(target);
      written = onDisk ?? written;
      if (canceled) {
        // Cancel already cleared (or is about to clear) the partial; do not
        // resurrect its record after the delete.
        return paused("manual");
      }
      if (pauseRequested) {
        await rememberPartial(update, written, total);
        return paused(pauseRequested);
      }
      // A dropped connection leaves a valid prefix on disk. Keep it and let the
      // screen offer Resume instead of a scary error and a lost 18 MB.
      if (looksLikeNetworkError(cause)) {
        await rememberPartial(update, written, total);
        reportNetworkFailure(
          new ApiError(
            0,
            "network_error",
            translateCurrent("updates.downloadLost"),
          ),
        );
        return paused("offline");
      }
      // Any other failure is terminal; do not leave a half-downloaded APK in
      // the cache for the next attempt to trip over.
      await clearPartial(target);
      throw new UpdateFailureError(
        "download",
        translateCurrent("updates.downloadFailed"),
      );
    }
    current = null;

    if (canceled) {
      const onDisk = await sizeOf(target);
      written = onDisk ?? written;
      return paused("manual");
    }
    if (pauseRequested) {
      const onDisk = await sizeOf(target);
      written = onDisk ?? written;
      // A pause that raced the last byte has nothing left to pause: go on to
      // verification instead of showing "100% · paused".
      if (total > 0 && onDisk !== null && onDisk >= total) {
        return runFinish(target);
      }
      await rememberPartial(update, written, total);
      return paused(pauseRequested);
    }
    if (!result) {
      // The native module resolved `null` without a pause request; treat it as
      // an unknown pause and keep whatever is on disk.
      const onDisk = await sizeOf(target);
      written = onDisk ?? written;
      await rememberPartial(update, written, total);
      return paused("unknown");
    }
    const status = result.status;
    if (status !== 200 && status !== 206) {
      await clearPartial(target);
      throw new UpdateFailureError(
        "download",
        `The update server answered ${status}. The partial download was deleted.`,
      );
    }

    return runFinish(result.uri);
    } finally {
      stopNetworkWatch?.();
    }
  })();

  return {
    done: done.finally(() => {
      if (budgetTimer !== null) {
        clearTimeout(budgetTimer);
        budgetTimer = null;
      }
    }),
    pause,
    cancel: async () => {
      canceled = true;
      const handle = current;
      current = null;
      if (handle) {
        try {
          await handle.cancelAsync();
        } catch {
          // The download may have just finished; canceling is best effort.
        }
      }
      // Let an in-flight verification stop on the `canceled` check before the
      // file is removed. If the installer intent was already handed off, keep
      // the APK so Android's installer can still read it.
      const pending = activeFinish;
      if (pending) {
        try {
          await pending;
        } catch {
          // The attempt's error is not the cancel caller's error.
        }
      }
      if (!installerStarted) await clearPartial(target);
    },
  };
}

/** What a paused download can show before any request is made. */
export interface PausedPartial {
  written: number;
  total: number;
}

/**
 * The partial on disk for this release, or `null`. Used when the updater opens
 * after a restart: the screen can offer Resume with real numbers immediately.
 */
export async function partialDownload(
  update: MobileUpdate,
): Promise<PausedPartial | null> {
  const record = await readPartial();
  if (!record) return null;
  if (!samePartialKey(record.key, partialKey(update))) return null;
  if (record.fileUri !== targetFor(update)) return null;
  const size = await sizeOf(targetFor(update));
  if (!size) return null;
  return { written: size, total: record.total };
}

/** Hand an already downloaded APK to Android's package installer. */
export async function openPackageInstaller(uri: string): Promise<void> {
  if (installPermission() === "denied") {
    throw new UpdateFailureError(
      "installer",
      translateCurrent("updates.unknownAppsBlocked"),
    );
  }
  try {
    await openInstaller(uri);
  } catch (cause) {
    if (cause instanceof UpdateFailureError) throw cause;
    const reason =
      cause instanceof Error && cause.message.trim()
        ? cause.message.trim()
        : translateCurrent("updates.packageInstallerFailed");
    throw new UpdateFailureError("installer", reason);
  }
}

/**
 * Open the installer for a verified download and clear its resumable record.
 * The APK file itself stays in the cache: Android's installer is still reading
 * it while the person confirms the install.
 */
export async function openVerifiedInstaller(uri: string): Promise<void> {
  await openPackageInstaller(uri);
  await forgetPartial();
}
