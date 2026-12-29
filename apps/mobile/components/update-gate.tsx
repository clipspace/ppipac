import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Linking, Platform } from "react-native";
import * as Updates from "expo-updates";

import { UpdateScreen } from "@/components/update-screen";
import { useDialog } from "@/components/ui/dialog";
import {
  checkForMobileUpdate,
  currentAppVersion,
  currentBuildNumber,
  downloadAndInstall,
  latestApkRelease,
  openVerifiedInstaller,
  partialDownload,
  type MobileUpdate,
  type UpdateDownload,
  type UpdateOutcome,
} from "@/lib/app-update";
import { getConnectivity, subscribeConnectivity } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import { kv } from "@/lib/kv";
import {
  applyJsUpdate,
  dismissJsUpdate,
  downloadJsUpdate,
  hasJsUpdates,
  readDismissedJsUpdateId,
  recordOtaFailure,
} from "@/lib/ota";
import { notifyUpdate } from "@/lib/push";
import { getCachedServerUrl, loadServerUrl } from "@/lib/settings";
import { updateNoticeId } from "@/lib/update-notice";
import { usePreferences } from "@/lib/use-preferences";
import { isSnoozed, snoozeRecord } from "@/lib/update-snooze";
import { downloadProgress, type DownloadProgress } from "@/lib/update-progress";
import {
  browserFallbackUrl,
  chooseUpdatePath,
  failureFrom,
  updateFailureLine,
  type UpdateFailure,
  type UpdateFailureStage,
} from "@/lib/update-install";
import {
  installPermission,
  openInstallPermissionSettings,
} from "@/lib/update-installer";
import {
  isTransientUpdateNetworkError,
  shouldShowBlockingUpdateError,
} from "@/lib/update-fallback";
import { subscribeApkInstallRequests } from "@/lib/update-request";
import { ringState } from "@/lib/update-ring";
import { pausedCopy, type PauseReason } from "@/lib/update-resume";
import {
  canDownloadOnCurrentNetwork,
  updateNetworkPrompt,
} from "@/lib/update-network";
import {
  getUpdateNetwork,
  refreshUpdateNetwork,
  subscribeUpdateNetwork,
} from "@/lib/update-network-state";
import { syncUpdateBackgroundTask } from "@/lib/update-task";

/** `prompt` is the voluntary update waiting for Install or Later. */
type Phase =
  | "prompt"
  | "downloading"
  | "paused"
  | "done"
  | "error"
  | "permission";

type JsErrorState = {
  failure: UpdateFailure;
  /** Server base for the last-resort browser download page, when known. */
  base: string | null;
};

/** Give up on a download that has not moved a byte in this long. */
const STALL_MS = 45_000;
const STALL_CHECK_MS = 5_000;
/** How often a long-running session asks for a JavaScript update. */
const JS_UPDATE_POLL_MS = 60 * 60 * 1000;
/** A frozen download percentage is shown as an indeterminate spinner after this. */
const JS_PROGRESS_STALL_MS = 5_000;

const SNOOZE_KEY = "ppipac.update.later";

/**
 * Checks the server's `/downloads/latest.json` at launch and whenever the app
 * returns to the foreground.
 *
 * A JavaScript bundle is a second, separate path: `expo-updates` checks on
 * launch, downloads ~7 MB in the background and applies it on the next start.
 * Because "the next start" never happens if Android keeps the process alive,
 * a finished download is surfaced with a one-tap restart instead of being
 * silently swallowed.
 *
 * A manifest without `required: false` is **required**: the APK downloads
 * automatically and the sheet cannot be dismissed until Android's installer
 * has run. There is no "later" for those, because they carry fixes the app
 * needs to talk to the server safely.
 *
 * A voluntary update (an icon change, new copy) shows an Install/Later prompt
 * instead. Nothing is downloaded until Install is tapped, Later is honoured
 * for three days, and the sheet behaves like every other sheet.
 *
 * The APK download is resumable. Losing the network, backgrounding the app or a
 * stalled socket pauses it with the bytes kept on disk; the screen then shows
 * real progress and a Resume button, and a foreground or a proven connection
 * resumes it automatically.
 *
 * An OTA failure is not silent: the gate reads the same server's
 * `latest.json` and offers its APK for in-app download and installation,
 * with the exact failed stage shown. Android's "Install unknown apps"
 * permission is handled by deep-linking to the app's settings and retrying on
 * return; the browser download page is only the last resort.
 *
 * The manifest never comes from a third party: only the user's own server is
 * asked, and the APK URL must be absolute http(s) or same-origin. Expo Go and
 * the web preview skip this entirely.
 */
export function UpdateGate() {
  const dialog = useDialog();
  const { t } = useI18n();
  const [update, setUpdate] = useState<MobileUpdate | null>(null);
  /**
   * The native state machine, the only honest source for "a bundle is on disk
   * and waiting for a restart". `pullJsUpdate` cannot see that state when
   * expo-updates downloaded the bundle during launch, before this screen
   * mounted — which is exactly the case that looked like the app refusing to
   * update.
   */
  const native = Updates.useUpdates();
  /**
   * `pullJsUpdate` is stable and cannot depend on hook state, so keep the
   * native pending flag in a ref: it must skip a fetch while a bundle waits
   * for its restart.
   */
  const nativePendingRef = useRef(native.isUpdatePending);
  useEffect(() => {
    nativePendingRef.current = native.isUpdatePending;
  }, [native.isUpdatePending]);
  const preferences = usePreferences();
  const autoUpdate = preferences["system.auto_update"] !== false;
  /**
   * Read by callbacks that must not restart the update check when the
   * preference changes; a ref keeps them stable.
   */
  const autoUpdateRef = useRef(autoUpdate);
  useEffect(() => {
    autoUpdateRef.current = autoUpdate;
  }, [autoUpdate]);
  // Keep the headless APK download in step with the preference. The task
  // re-reads the preference itself, but registering only while it is on avoids
  // wakeups that would do nothing.
  useEffect(() => {
    void syncUpdateBackgroundTask(autoUpdate);
  }, [autoUpdate]);
  const [phase, setPhase] = useState<Phase>("prompt");
  const [progress, setProgress] = useState<DownloadProgress>(() =>
    downloadProgress(0, 0),
  );
  /** The exact stage and short reason the last APK attempt failed at. */
  const [failure, setFailure] = useState<UpdateFailure | null>(null);
  /** Set when this APK screen exists because the OTA path could not update. */
  const [fallback, setFallback] = useState<{
    failure: UpdateFailure;
    line: string;
  } | null>(null);
  /** OTA failure that could not even read an APK release from latest.json. */
  const [jsError, setJsError] = useState<JsErrorState | null>(null);
  /** True after Android's "Restart now" reload refused to apply a bundle. */
  const [jsApplyFailed, setJsApplyFailed] = useState(false);
  /** Server base used only for the last-resort browser download page. */
  const [serverBase, setServerBase] = useState<string | null>(null);
  const [pauseReason, setPauseReason] = useState<PauseReason | null>(null);
  /** A one-line explanation for this attempt (e.g. a forced clean restart). */
  const [notice, setNotice] = useState<string | null>(null);
  const [apkUri, setApkUri] = useState<string | null>(null);
  /** True once a JavaScript bundle is downloaded and waiting for a restart. */
  const [jsReady, setJsReady] = useState(false);
  /** True while a JavaScript bundle is actually being fetched. */
  const [jsDownloading, setJsDownloading] = useState(false);
  /** The manifest id of the JS bundle currently being checked/downloaded. */
  const [jsCheckedId, setJsCheckedId] = useState<string | null>(null);
  /** Persisted dismissal (per update id), loaded once from the KV store. */
  const [dismissedJsId, setDismissedJsId] = useState<string | null>(null);
  const [dismissedJsLoaded, setDismissedJsLoaded] = useState(false);
  /** Fallback when an update id could not be determined. */
  const [jsDismissedLocal, setJsDismissedLocal] = useState(false);
  /** At most one JS check/fetch in flight at a time. */
  const jsPullRef = useRef(false);
  /** True when `downloadProgress` has not moved for JS_PROGRESS_STALL_MS. */
  const [jsProgressStalled, setJsProgressStalled] = useState(false);
  const jsProgressRef = useRef<{ value: number | undefined; since: number }>({
    value: undefined,
    since: 0,
  });
  const mountedRef = useRef(true);

  const downloadRef = useRef<UpdateDownload | null>(null);
  const activeCodeRef = useRef(0);
  const openedCodeRef = useRef(0);
  const skippedCodeRef = useRef(0);
  /** The build `progress` belongs to, so a resume keeps it and a new build drops it. */
  const progressCodeRef = useRef(0);
  const lastProgressRef = useRef(0);
  /** At most one automatic resume per paused episode; the button always works. */
  const autoResumedRef = useRef(false);
  /** Last OTA failure line already surfaced, so polls do not re-pop it. */
  const lastJsFailureRef = useRef<string | null>(null);
  /** Last OTA attempt failed transiently (DNS/network); retry on reconnect. */
  const jsNetworkRetryRef = useRef(false);
  /** Last APK feed check the gate saw was a mandatory (required) release. */
  const requiredRef = useRef(false);
  /** Mirrors `jsApplyFailed` for callbacks that must not re-show the ready modal. */
  const jsApplyFailedRef = useRef(false);
  /** The latest phase/update for listeners that outlive a render. */
  const stateRef = useRef<{
    phase: Phase;
    update: MobileUpdate | null;
    reason: PauseReason | null;
    uri: string | null;
  }>({ phase: "prompt", update: null, reason: null, uri: null });

  const start = useCallback(
    (
      next: MobileUpdate,
      origin: "manual" | "auto" = "manual",
      allowMetered = false,
    ): Promise<void> => {
      const run = async (allow: boolean): Promise<void> => {
        if (!allow) {
          const network = await refreshUpdateNetwork();
          if (!canDownloadOnCurrentNetwork(network)) {
            // Automatic checks stay quiet. A tap on Install/Resume intentionally
            // asks once before using mobile data; offline simply stays paused.
            if (origin === "manual" && network !== "offline") {
              dialog.show({
                title: t("updates.wifiOnlyTitle"),
                message: updateNetworkPrompt(network),
                actions: [
                  { label: t("updates.waitForWifi"), cancel: true },
                  {
                    label: t("updates.downloadNow"),
                    onPress: () => {
                      void run(true);
                    },
                  },
                ],
              });
            }
            return;
          }
        }
        if (origin === "manual") autoResumedRef.current = false;
        activeCodeRef.current = next.versionCode;
        lastProgressRef.current = Date.now();
        setUpdate(next);
        setFailure(null);
        setNotice(null);
        setPauseReason(null);
        setApkUri(null);
        // A resume must not reset the ring: the offset arrives with the first
        // progress event, and dropping to 0 % first made the ring collapse and
        // re-inflate on every foreground or network recovery. Only a different
        // build (whose bytes are not this build's) starts from zero.
        if (progressCodeRef.current !== next.versionCode) {
          progressCodeRef.current = next.versionCode;
          setProgress(downloadProgress(0, 0));
        }
        setPhase("downloading");

        const download = downloadAndInstall(
          next,
          ({ written, total }) => {
            lastProgressRef.current = Date.now();
            setProgress(downloadProgress(written, total));
          },
          {
            onRestarted: () => {
              if (mountedRef.current) setNotice(t("updates.restartedNotice"));
            },
            allowMetered: allow,
          },
        );
        downloadRef.current = download;
        void download.done
          .then((outcome: UpdateOutcome) => {
            if (downloadRef.current !== download) return;
            downloadRef.current = null;
            if (outcome.status === "paused") {
              setProgress(downloadProgress(outcome.written, outcome.total));
              setPauseReason(outcome.reason);
              setFailure(null);
              setPhase("paused");
              return;
            }
            setFailure(null);
            setApkUri(outcome.uri);
            setProgress((current) =>
              current.measurable
                ? downloadProgress(current.total, current.total)
                : current,
            );
            if (outcome.status === "permission-required") {
              setPhase("permission");
              return;
            }
            // The installer was opened; that is not an install yet. Keep the
            // screen honest and let the person finish in Android's installer.
            openedCodeRef.current = next.versionCode;
            setPhase("done");
          })
          .catch((cause: unknown) => {
            if (downloadRef.current !== download) return;
            downloadRef.current = null;
            setFailure(
              failureFrom(
                cause,
                "download",
                t("updates.installFailed"),
              ),
            );
            setPhase("error");
          });
      };
      return run(allowMetered);
    },
    [dialog, t],
  );

  /** Resume a paused download automatically, once per pause. */
  const tryAutoResume = useCallback(async () => {
    const current = stateRef.current;
    if (current.phase !== "paused" || !current.update) return;
    if (autoResumedRef.current) return;
    autoResumedRef.current = true;
    const network = await refreshUpdateNetwork();
    if (!canDownloadOnCurrentNetwork(network)) {
      autoResumedRef.current = false;
      return;
    }
    await start(current.update, "auto");
  }, [start]);

  /** Hide a voluntary update for this session and for the snooze window. */
  const dismiss = useCallback(() => {
    const current = update;
    if (!current || current.required) return;
    const download = downloadRef.current;
    if (download) {
      downloadRef.current = null;
      void download.cancel();
    }
    skippedCodeRef.current = current.versionCode;
    void snooze(current.versionCode);
    setUpdate(null);
    setPhase("prompt");
    setFailure(null);
    setFallback(null);
    setJsError(null);
    setNotice(null);
    setPauseReason(null);
    setApkUri(null);
  }, [update]);

  /** Stop an in-progress download; an explicit cancel deletes the partial. */
  const cancelDownload = useCallback(() => {
    const current = stateRef.current.update ?? update;
    const download = downloadRef.current;
    if (download) {
      downloadRef.current = null;
      void download.cancel();
    }
    setFailure(null);
    setPauseReason(null);
    setApkUri(null);
    progressCodeRef.current = 0;
    setProgress(downloadProgress(0, 0));
    if (!current) return;
    if (!current.required) {
      skippedCodeRef.current = current.versionCode;
      void snooze(current.versionCode);
      setFallback(null);
      setJsError(null);
      setNotice(null);
      setUpdate(null);
      setPhase("prompt");
      return;
    }
    setNotice(t("updates.downloadCanceled"));
    setPhase("prompt");
  }, [update, t]);

  const check = useCallback(async () => {
    if (downloadRef.current) return;
    // Never let a foreground check replace a permission/installer screen that
    // still owns the verified APK URI and the return-from-settings retry.
    const activePhase = stateRef.current.phase;
    if (activePhase === "permission" || activePhase === "done") return;
    // Automatic APK checks/downloads stay quiet on mobile data or an unknown
    // connection; the Wi-Fi listener below calls `check` again on arrival.
    const network = await refreshUpdateNetwork();
    if (!canDownloadOnCurrentNetwork(network)) return;
    const server = getCachedServerUrl() ?? (await loadServerUrl());
    if (!server) return;
    setServerBase(server.trim().replace(/\/+$/, ""));
    try {
      const next = await checkForMobileUpdate(server);
      requiredRef.current = next?.required === true;
      if (!next) return;
      // One short notice per release, even if the sheet is dismissed or the
      // app restarts. A versionCode-less manifest falls back to its version.
      void notifyUpdate(
        "available",
        updateNoticeId(
          "apk",
          next.versionCode > 0 ? next.versionCode : next.version,
        ),
        autoUpdateRef.current,
      );
      if (next.versionCode > 0 && next.versionCode === openedCodeRef.current) return;
      if (next.versionCode > 0 && next.versionCode === activeCodeRef.current) return;
      // A partial that survived a restart is shown as paused, with real numbers,
      // instead of pretending the download never happened.
      const partial = await partialDownload(next);
      if (!next.required) {
        if (next.versionCode > 0 && next.versionCode === skippedCodeRef.current) return;
        if (await snoozed(next.versionCode)) return;
        setFallback(null);
        setUpdate(next);
        setFailure(null);
        setNotice(null);
        setApkUri(null);
        if (partial) {
          progressCodeRef.current = next.versionCode;
          setProgress(downloadProgress(partial.written, partial.total));
          setPauseReason("restart");
          setPhase("paused");
        } else {
          setPauseReason(null);
          setPhase("prompt");
        }
        return;
      }
      setFallback(null);
      void start(next, "auto");
    } catch {
      // A server without an update feed is fine; stay quiet. A failed download
      // is surfaced by the sheet instead.
    }
  }, [start]);

  /** Last-resort browser download page. Never the first choice. */
  const openBrowserFallback = useCallback(() => {
    const url = browserFallbackUrl(serverBase);
    if (!url) {
      dialog.show({
        title: t("updates.noDownloadPage"),
        message: t("updates.noServerAddress"),
        actions: [{ label: t("common.ok"), cancel: true }],
      });
      return;
    }
    void Linking.openURL(url).catch(() => {
      dialog.show({
        title: t("updates.couldNotOpenBrowser"),
        message: t("updates.openInBrowser", { url }),
        actions: [{ label: t("common.ok"), cancel: true }],
      });
    });
  }, [dialog, serverBase, t]);

  const allowInstalls = useCallback(() => {
    void openInstallPermissionSettings().catch((cause) => {
      const next = failureFrom(
        cause,
        "installer",
        t("updates.permissionSettingsFailed"),
      );
      setFailure(next);
      setPhase("error");
    });
  }, [t]);

  /**
   * Open the system installer for a verified APK, or keep the permission
   * screen when Android still blocks unknown-source installs. Used both by
   * "Open installer again" and by the automatic retry after returning from
   * Settings.
   */
  const openInstallerNow = useCallback(async (uri: string) => {
    if (installPermission() === "denied") {
      setFailure(null);
      setApkUri(uri);
      setPhase("permission");
      return;
    }
    try {
      await openVerifiedInstaller(uri);
      if (!mountedRef.current) return;
      setFailure(null);
      setPhase("done");
    } catch (cause) {
      if (!mountedRef.current) return;
      const next = failureFrom(
        cause,
        "installer",
        t("updates.packageInstallerFailed"),
      );
      if (/unknown apps|install unknown|permission|not allowed/i.test(next.reason)) {
        setFailure(null);
        setApkUri(uri);
        setPhase("permission");
      } else {
        setFailure(next);
        setPhase("error");
      }
    }
  }, [t]);

  /**
   * An OTA check/fetch/apply failed. Never stay silent and never send the
   * person to a browser first: read `latest.json` and offer its APK for the
   * in-app download + installer path.
   */
  const handleJsFailure = useCallback(
    async (
      stage: UpdateFailureStage,
      reason: string,
      force = false,
      prefixStage = true,
      manual = false,
    ) => {
      if (!mountedRef.current) return;
      // Never replace an APK download or a permission/installer screen with a
      // prompt.
      if (downloadRef.current) return;
      const activePhase = stateRef.current.phase;
      if (activePhase === "permission" || activePhase === "done") return;
      const transient = isTransientUpdateNetworkError(reason);
      const required = requiredRef.current === true;
      const blocking = shouldShowBlockingUpdateError({
        stage,
        reason,
        required,
        manual,
      });
      // A non-required DNS/offline blip is transient: stay quiet and let the
      // foreground, hourly or reconnect listener retry. Never block on it.
      if (transient && !blocking) {
        jsNetworkRetryRef.current = true;
        return;
      }
      const next: UpdateFailure = { stage, reason };
      const line = updateFailureLine(next);
      if (!force && lastJsFailureRef.current === line) return;
      lastJsFailureRef.current = line;

      let base: string | null = null;
      try {
        const server = getCachedServerUrl() ?? (await loadServerUrl());
        base = server?.trim().replace(/\/+$/, "") || null;
      } catch {
        base = null;
      }
      if (base && mountedRef.current) setServerBase(base);

      if (transient) {
        // Required release while offline: keep the blocking screen with Try
        // again instead of hiding the mandatory update.
        jsNetworkRetryRef.current = true;
        if (mountedRef.current && blocking) {
          setJsError({ failure: next, base });
        }
        return;
      }

      if (!base) {
        if (mountedRef.current && blocking) {
          setJsError({ failure: next, base: null });
        }
        return;
      }

      let release: MobileUpdate | null = null;
      try {
        release = await latestApkRelease(base);
      } catch (cause) {
        const feed = failureFrom(
          cause,
          "manifest",
          t("updates.serverUnreachable"),
        );
        const feedReason = `${next.reason}. APK feed: ${feed.reason}`;
        const feedTransient =
          isTransientUpdateNetworkError(cause) ||
          isTransientUpdateNetworkError(feed.reason);
        // Reading latest.json failed for the same transient reason (DNS,
        // offline). A required release still blocks with Try again; an
        // optional one stays quiet.
        const feedBlocking = shouldShowBlockingUpdateError({
          stage: next.stage,
          // Judge the original OTA failure, not the combined sentence: a
          // signature/parse error must stay fatal even if latest.json is 502.
          reason: next.reason,
          required: requiredRef.current === true,
          manual,
        });
        if (feedTransient) {
          jsNetworkRetryRef.current = true;
          if (!feedBlocking) lastJsFailureRef.current = null;
        }
        if (mountedRef.current && feedBlocking) {
          setJsError({
            failure: {
              stage: next.stage,
              reason: feedReason,
            },
            base,
          });
        }
        return;
      }

      // Same-build reinstall is a repair path only: explicit Settings request
      // or a real apply/install failure. Automatic OTA failures never prompt it.
      const allowSameBuildReinstall =
        manual ||
        jsApplyFailedRef.current ||
        stage === "apply" ||
        stage === "installer";
      const decision = chooseUpdatePath({
        platform: Platform.OS,
        otaAvailable: hasJsUpdates(),
        otaPending: false,
        otaFailed: true,
        apk: release,
        currentCode: currentBuildNumber(),
        currentVersion: currentAppVersion(),
        allowSameBuildReinstall,
      });
      if (decision.route === "apk") {
        if (!mountedRef.current) return;
        requiredRef.current = decision.apk.required;
        // A voluntary fallback keeps the same Later/snooze rules as any
        // optional update; a required one is never hidden. An explicit manual
        // or repair request is never suppressed by a previous snooze.
        if (!decision.apk.required && !manual && !allowSameBuildReinstall) {
          if (
            decision.apk.versionCode > 0 &&
            decision.apk.versionCode === skippedCodeRef.current
          ) {
            return;
          }
          if (await snoozed(decision.apk.versionCode)) return;
        }
        setJsError(null);
        setFallback({
          failure: next,
          line: prefixStage ? line : reason.trim() || line,
        });
        setFailure(null);
        setNotice(null);
        setPauseReason(null);
        setApkUri(null);
        setUpdate(decision.apk);
        setPhase("prompt");
        return;
      }
      if (!mountedRef.current) return;
      requiredRef.current = false;
      const why =
        release === null
          ? t("updates.noApkRelease")
          : decision.reason === "same-build"
            ? t("updates.apkSameBuild")
            : t("updates.apkOlder");
      const whyReason = `${next.reason}. ${why}`;
      if (
        shouldShowBlockingUpdateError({
          stage: next.stage,
          reason: whyReason,
          required: false,
          manual,
        })
      ) {
        setJsError({
          failure: { stage: next.stage, reason: whyReason },
          base,
        });
      }
    },
    [t],
  );

  const pullJsUpdate = useCallback(async () => {
    // Foreground, network and hourly triggers all call this. A check or fetch
    // that is already in flight must not be restarted or duplicated.
    if (jsPullRef.current) return;
    jsPullRef.current = true;
    // Only surface the ring if the fetch is not instant. A bundle that is
    // already on disk resolves in a frame, and a modal that flashes for one
    // frame is worse than none.
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const result = await downloadJsUpdate({
        isUpdatePending: nativePendingRef.current,
        onUpdateId: (id) => {
          if (mountedRef.current) setJsCheckedId(id);
        },
        onDownloadStart: () => {
          timer = setTimeout(() => {
            if (mountedRef.current) setJsDownloading(true);
          }, 400);
        },
      });
      const applyFailed = jsApplyFailedRef.current;
      if (typeof result === "object" && result.status === "offline") {
        // Transient DNS/network failure while checking/fetching: stay quiet
        // and let foreground/network recovery retry. A required release still
        // surfaces the blocking retry screen.
        jsNetworkRetryRef.current = true;
        if (requiredRef.current) {
          await handleJsFailure("manifest", result.message, true);
        }
        return;
      }
      jsNetworkRetryRef.current = false;
      if (!applyFailed && (result === "downloaded" || result === "none")) {
        lastJsFailureRef.current = null;
        if (mountedRef.current) setJsError(null);
      }
      if (
        result === "downloaded" &&
        !applyFailed &&
        mountedRef.current
      ) {
        setJsReady(true);
      }
    } catch (cause) {
      const next = failureFrom(
        cause,
        "manifest",
        t("updates.jsDownloadFailed"),
      );
      if (
        isTransientUpdateNetworkError(cause) ||
        isTransientUpdateNetworkError(next.reason)
      ) {
        // Surface the reason in logcat only; an offline phone must keep
        // working, and the next foreground/reconnect check retries quietly.
        jsNetworkRetryRef.current = true;
        console.warn("ppipac: JavaScript update skipped while offline", cause);
        await handleJsFailure(next.stage, next.reason);
        return;
      }
      // Surface the reason in logcat and on screen instead of pretending the
      // app is up to date; the APK fallback is the actionable path.
      console.warn("ppipac: JavaScript update failed", cause);
      await handleJsFailure(next.stage, next.reason);
    } finally {
      jsPullRef.current = false;
      if (timer !== null) clearTimeout(timer);
      if (mountedRef.current) setJsDownloading(false);
    }
  }, [handleJsFailure, t]);

  /** Retry the whole JS check and APK fallback after an OTA failure. */
  const retryJsFallback = useCallback(() => {
    setJsError(null);
    jsApplyFailedRef.current = false;
    setJsApplyFailed(false);
    lastJsFailureRef.current = null;
    jsNetworkRetryRef.current = false;
    void pullJsUpdate();
    void check();
  }, [check, pullJsUpdate]);

  /** Settings can ask the gate to run the APK fallback for a failed check. */
  useEffect(() => {
    return subscribeApkInstallRequests((request) => {
      if (request.serverUrl) {
        setServerBase(request.serverUrl.trim().replace(/\/+$/, ""));
      }
      lastJsFailureRef.current = null;
      jsNetworkRetryRef.current = false;
      void handleJsFailure(
        request.stage,
        request.reason,
        true,
        request.prefixStage !== false,
        true,
      );
    });
  }, [handleJsFailure]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let alive = true;
    void readDismissedJsUpdateId().then((id) => {
      if (!alive) return;
      setDismissedJsId(id);
      setDismissedJsLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    jsApplyFailedRef.current = jsApplyFailed;
  }, [jsApplyFailed]);

  useEffect(() => {
    stateRef.current = { phase, update, reason: pauseReason, uri: apkUri };
  }, [phase, update, pauseReason, apkUri]);

  const jsUpdateId = native.downloadedUpdate?.updateId ?? jsCheckedId ?? null;
  const jsDismissed =
    dismissedJsLoaded &&
    (jsUpdateId !== null
      ? jsUpdateId === dismissedJsId
      : jsDismissedLocal);

  /**
   * A bundle can already be on disk when this screen mounts (the launch check
   * fetched it before React rendered) or arrive from the hourly/foreground
   * poll. Either way it only applies on a restart, so surface it instead of
   * waiting for Android to eventually kill the process.
   */
  useEffect(() => {
    if (!native.isUpdatePending || jsApplyFailed) return;
    const id = native.downloadedUpdate?.updateId ?? jsCheckedId;
    if (dismissedJsLoaded && id !== null && id === dismissedJsId) return;
    setJsReady(true);
  }, [
    native.isUpdatePending,
    native.downloadedUpdate?.updateId,
    dismissedJsId,
    dismissedJsLoaded,
    jsCheckedId,
    jsApplyFailed,
  ]);

  /**
   * A frozen percentage (the old 98 % bug, or an older server that strips
   * Content-Length) must not look like a stuck download. After 5 s with no
   * change the ring spins until the number moves again.
   */
  useEffect(() => {
    if (!native.isDownloading) {
      jsProgressRef.current = { value: undefined, since: 0 };
      setJsProgressStalled(false);
      return;
    }
    const value = native.downloadProgress;
    const now = Date.now();
    if (jsProgressRef.current.value !== value || jsProgressRef.current.since === 0) {
      jsProgressRef.current = { value, since: now };
      setJsProgressStalled(false);
    }
    const timer = setInterval(() => {
      if (
        jsProgressRef.current.since > 0 &&
        Date.now() - jsProgressRef.current.since > JS_PROGRESS_STALL_MS
      ) {
        setJsProgressStalled(true);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [native.isDownloading, native.downloadProgress]);

  /**
   * A JavaScript bundle that finished downloading is "ready to install": the
   * only remaining step is a restart. Dedupe by its update id, so the launch
   * check does not re-notify a bundle already announced.
   */
  useEffect(() => {
    if (!native.isUpdatePending) return;
    void notifyUpdate(
      "ready",
      updateNoticeId("js", native.downloadedUpdate?.updateId ?? "pending"),
      autoUpdateRef.current,
    );
  }, [native.isUpdatePending, native.downloadedUpdate?.updateId]);

  useEffect(() => {
    void check();
    // The native launch check is WIFI_ONLY in app.json, but a build whose
    // embedded bundle has just been superseded may have downloaded before this
    // screen mounted. Asking again is cheap, Wi-Fi-gated and lets us offer the
    // restart.
    void pullJsUpdate();
    const timer = setInterval(() => void pullJsUpdate(), JS_UPDATE_POLL_MS);
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") {
        // Android may freeze or kill a backgrounded app mid-write. Stopping at
        // a byte boundary keeps the partial resumable; letting it run risks a
        // half-written file and a lost download.
        if (stateRef.current.phase === "downloading") {
          void downloadRef.current?.pause("background");
        }
        return;
      }
      void check();
      void pullJsUpdate();
      const current = stateRef.current;
      if (current.phase === "paused" && current.reason !== "manual") {
        void tryAutoResume();
      }
      // Returning from "Install unknown apps" settings: retry the installer
      // automatically when the switch is now on.
      if (current.phase === "permission" && current.uri) {
        void openInstallerNow(current.uri);
      }
    });
    return () => {
      subscription.remove();
      clearInterval(timer);
    };
  }, [check, openInstallerNow, pullJsUpdate, tryAutoResume]);

  // A background request anywhere in the app proving the network is back is the
  // cue to continue a download that paused because the connection dropped.
  useEffect(() => {
    return subscribeConnectivity(() => {
      if (getConnectivity().state !== "online") return;
      if (stateRef.current.reason === "offline") {
        void tryAutoResume();
      }
      if (jsNetworkRetryRef.current) {
        jsNetworkRetryRef.current = false;
        void pullJsUpdate();
        void check();
      }
    });
  }, [check, pullJsUpdate, tryAutoResume]);

  // expo-network gives the real connection type. Arriving on Wi-Fi re-checks
  // both feeds and continues a download paused for Wi-Fi/offline; leaving Wi-Fi
  // pauses an active APK download inside `downloadAndInstall`.
  useEffect(() => {
    let wasAllowed = canDownloadOnCurrentNetwork(getUpdateNetwork());
    return subscribeUpdateNetwork((network) => {
      const allowed = canDownloadOnCurrentNetwork(network);
      if (!allowed) {
        wasAllowed = false;
        return;
      }
      if (wasAllowed) return;
      wasAllowed = true;
      const current = stateRef.current;
      if (
        current.phase === "paused" &&
        (current.reason === "wifi" || current.reason === "offline")
      ) {
        autoResumedRef.current = false;
        void tryAutoResume();
      }
      void check();
      void pullJsUpdate();
    });
  }, [check, pullJsUpdate, tryAutoResume]);

  // A stalled TCP connection must not hang the sheet forever. Keep the bytes:
  // a stall is a pause, not a lost download.
  useEffect(() => {
    if (phase !== "downloading") return;
    const timer = setInterval(() => {
      if (Date.now() - lastProgressRef.current < STALL_MS) return;
      lastProgressRef.current = Date.now();
      void downloadRef.current?.pause("stalled");
    }, STALL_CHECK_MS);
    return () => clearInterval(timer);
  }, [phase]);

  if (
    dismissedJsLoaded &&
    jsDownloading &&
    native.isDownloading &&
    !update &&
    !jsDismissed
  ) {
    const later = () => {
      if (jsUpdateId) {
        setDismissedJsId(jsUpdateId);
        void dismissJsUpdate(jsUpdateId);
      } else {
        setJsDismissedLocal(true);
      }
      // The native download keeps running in the background; only the modal
      // is hidden. Settings shows a small progress indicator.
      setJsDownloading(false);
    };
    // expo-updates reports a 0..1 fraction while fetching; before the first
    // byte it is 0 and the ring must spin rather than pretend to be at 0 %.
    const fraction = Math.min(1, Math.max(0, native.downloadProgress ?? 0));
    const indeterminate = fraction <= 0 || jsProgressStalled;
    return (
      <UpdateScreen
        phase="downloading"
        version={currentAppVersion()}
        subtitle={t("updates.jsSubtitle")}
        big={indeterminate ? undefined : `${Math.round(fraction * 100)}%`}
        small={t("updates.downloading")}
        message={t("updates.jsArriving")}
        progress={fraction}
        indeterminate={indeterminate}
        closeLabel={t("common.later")}
        onClose={later}
        onDismiss={later}
      />
    );
  }

  if (dismissedJsLoaded && jsReady && !update && !jsDismissed) {
    const later = () => {
      if (jsUpdateId) {
        setDismissedJsId(jsUpdateId);
        void dismissJsUpdate(jsUpdateId);
      } else {
        setJsDismissedLocal(true);
      }
      setJsReady(false);
    };
    return (
      <UpdateScreen
        phase="ready"
        version={currentAppVersion()}
        subtitle={t("updates.jsSubtitle")}
        big="100%"
        small={t("updates.downloaded")}
        message={t("updates.jsReadyMessage")}
        progress={1}
        closeLabel={t("common.later")}
        primary={{
          label: t("updates.restartNow"),
          onPress: () => {
            void applyJsUpdate().catch((cause: unknown) => {
              const next = failureFrom(
                cause,
                "apply",
                t("updates.restartFailed"),
              );
              // Leave a trace for Settings and show the exact failed stage with
              // the APK fallback instead of looking like nothing happened.
              void recordOtaFailure(updateFailureLine(next));
              setJsReady(false);
              jsApplyFailedRef.current = true;
              setJsApplyFailed(true);
              void handleJsFailure(next.stage, next.reason, true);
            });
          },
        }}
        onClose={later}
        onDismiss={later}
      />
    );
  }

  if (!update && jsError) {
    const retry = retryJsFallback;
    const close = () => {
      setJsError(null);
      lastJsFailureRef.current = null;
      jsApplyFailedRef.current = false;
      setJsApplyFailed(false);
    };
    const downloadPage = browserFallbackUrl(jsError.base);
    return (
      <UpdateScreen
        phase="error"
        version={currentAppVersion()}
        subtitle={t("updates.fallbackSubtitle")}
        small={t("updates.stopped")}
        message={`${updateFailureLine(jsError.failure)}. ${
          downloadPage
            ? t("updates.tryAgainBrowserFallback")
            : t("updates.tryAgainServerReachable")
        }`}
        progress={0}
        closeLabel={t("common.close")}
        primary={{ label: t("common.tryAgain"), onPress: retry }}
        link={
          downloadPage
            ? {
                label: t("updates.openDownloadPage"),
                onPress: () => {
                  void Linking.openURL(downloadPage).catch(() => {
                    dialog.show({
                      title: t("updates.couldNotOpenBrowser"),
                      message: t("updates.openInBrowser", { url: downloadPage }),
                      actions: [{ label: t("common.ok"), cancel: true }],
                    });
                  });
                },
              }
            : null
        }
        onClose={close}
        onDismiss={close}
      />
    );
  }

  if (!update) return null;

  const voluntary = !update.required;
  // One mapping for mode, value and both lines. Nothing else in this file is
  // allowed to guess what the ring shows.
  const ring = ringState(phase, progress.written, progress.total);
  const big =
    phase === "prompt" ? `v${update.version}` : (ring.big ?? undefined);
  const small = ring.small;
  const runningCode = currentBuildNumber();
  const sameBuild =
    update.versionCode > 0 && runningCode > 0
      ? update.versionCode === runningCode
      : update.version === currentAppVersion();
  const message =
    phase === "prompt"
      ? fallback
        ? `${fallback.line} ${t("updates.apkFallbackQuestion")}`
        : sameBuild
          ? t("updates.repairCurrentVersion", { version: update.version })
          : t("updates.promptAvailable", {
              version: update.version,
              current: currentAppVersion(),
            })
      : phase === "downloading"
        ? (notice ??
          (voluntary
            ? t("updates.keepUsingWhileDownloading")
            : t("updates.lockedUntilInstalled")))
        : phase === "paused"
          ? pausedCopy(pauseReason ?? "restart")
          : phase === "permission"
            ? t("updates.installPermissionCopy")
            : phase === "done"
              ? t("updates.installerOpenedCopy")
              : failure
                ? updateFailureLine(failure)
                : t("updates.installFailed");
  const primary =
    phase === "prompt"
      ? {
          label: t("updates.downloadAndInstall"),
          onPress: () => void start(update),
        }
      : phase === "paused"
        ? { label: t("updates.resume"), onPress: () => void start(update) }
        : phase === "error"
          ? { label: t("common.tryAgain"), onPress: () => void start(update) }
          : phase === "permission"
            ? { label: t("updates.allowInstalls"), onPress: allowInstalls }
            : phase === "done" && apkUri
              ? {
                  label: t("updates.openInstallerAgain"),
                  onPress: () => void openInstallerNow(apkUri),
                }
              : null;
  const secondary =
    phase === "permission" && apkUri
      ? {
          label: t("common.tryAgain"),
          onPress: () => void openInstallerNow(apkUri),
        }
      : null;
  const browserUrl = browserFallbackUrl(serverBase);
  const link =
    phase === "error" && browserUrl
      ? {
          label: t("updates.openDownloadPage"),
          onPress: openBrowserFallback,
        }
      : null;

  return (
    <UpdateScreen
      phase={phase}
      version={update.version}
      big={big}
      small={small}
      message={message}
      notes={update.notes}
      progress={ring.value}
      indeterminate={ring.mode === "indeterminate"}
      closeLabel={phase === "downloading" ? t("common.cancel") : t("common.later")}
      primary={primary}
      secondary={secondary}
      link={link}
      onClose={
        phase === "downloading"
          ? cancelDownload
          : voluntary
            ? dismiss
            : null
      }
      onDismiss={voluntary ? dismiss : undefined}
    />
  );
}

/** Remember a skipped build so the prompt does not return on the next start. */
async function snooze(code: number): Promise<void> {
  try {
    await kv.setItem(SNOOZE_KEY, snoozeRecord(code, Date.now()));
  } catch {
    // Storage is best effort; a repeated prompt is not worth an error.
  }
}

async function snoozed(code: number): Promise<boolean> {
  try {
    return isSnoozed(await kv.getItem(SNOOZE_KEY), code, Date.now());
  } catch {
    return false;
  }
}
