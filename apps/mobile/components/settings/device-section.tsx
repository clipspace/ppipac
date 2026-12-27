import { useEffect, useState } from "react";
import { Linking, Pressable, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import * as Clipboard from "expo-clipboard";
import { Image } from "expo-image";
import * as Updates from "expo-updates";

import { LanguagePicker } from "@/components/language-picker";
import { Segmented } from "@/components/ui/field";
import {
  RowList,
  SettingsRow,
  SettingsSwitchRow,
} from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { useDialog } from "@/components/ui/dialog";
import { PreferenceGroupRows } from "@/components/settings/preference-rows";
import { currentBuildNumber, latestApkRelease } from "@/lib/app-update";
import { appIconAvailable, applyAppIcon, readAppIcon } from "@/lib/app-icon";
import { useAuth } from "@/lib/auth";
import { formatCrash, useLastCrash } from "@/lib/crash-report";
import {
  APP_ICON_CHOICES,
  HAPTIC_STRENGTHS,
  type AppIconChoice,
  type HapticStrength,
} from "@/lib/device-prefs";
import { previewHaptic, tapLight } from "@/lib/haptics";
import { useI18n, type TranslationKey } from "@/lib/i18n";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import {
  applyJsUpdate,
  manualOtaCheck,
  otaFacts,
  otaRuntimeFacts,
  readOtaHistory,
} from "@/lib/ota";
import { failureFrom, updateFailureLine } from "@/lib/update-install";
import { isTransientUpdateNetworkError } from "@/lib/update-fallback";
import {
  canDownloadOnCurrentNetwork,
  decideUpdateDownload,
} from "@/lib/update-network";
import { requestApkInstall } from "@/lib/update-request";
import { refreshUpdateNetwork } from "@/lib/update-network-state";
import {
  diagnosticsLine,
  diagnosticRows,
  EMPTY_OTA_HISTORY,
  runtimeGap,
  type ApkReleaseFacts,
  type DiagnosticsInput,
  type OtaHistory,
  type RuntimeGap,
} from "@/lib/update-diagnostics";
import { colors, radius } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";

/** Keys for the two device-local controls, kept next to the previews. */
const HAPTIC_LABEL_KEYS: Record<HapticStrength, TranslationKey> = {
  off: "settings.device.hapticOff",
  light: "settings.device.hapticLight",
  medium: "settings.device.hapticMedium",
  strong: "settings.device.hapticStrong",
};

const ICON_LABEL_KEYS: Record<AppIconChoice, TranslationKey> = {
  default: "settings.device.appIconDefault",
  brass: "settings.device.appIconBrass",
  mono: "settings.device.appIconMono",
};

/** Metro needs a literal require per file; these are the generated alternates. */
const ICON_PREVIEW: Record<AppIconChoice, number> = {
  default: require("../../assets/icon.png"),
  brass: require("../../assets/icon-brass.png"),
  mono: require("../../assets/icon-mono.png"),
};

type DeviceTranslate = (key: TranslationKey, params?: Record<string, string | number>) => string;

function runtimeGapText(gap: RuntimeGap, t: DeviceTranslate): string {
  const apk =
    gap.versionCode > 0
      ? `APK ${gap.newest} (${gap.versionCode})`
      : `APK ${gap.newest}`;
  return t("settings.device.runtimeGap", { apk });
}

export function DeviceSection() {
  const auth = useAuth();
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
  const wifiOnlyCopy = t("settings.device.wifiOnlyCopy");
  const wifiDeclinedCopy = t("settings.device.wifiDeclinedCopy");
  const offlineUpdateCopy = t("settings.device.offlineUpdateCheck");
  const { offline } = useOffline();
  const updateState = Updates.useUpdates();
  const device = useDevicePrefs();
  const crash = useLastCrash();
  const [crashCopied, setCrashCopied] = useState(false);
  const { preferences, unavailable, savingKeys, save } =
    useSettingsPreferences();
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [history, setHistory] = useState<OtaHistory | null>(null);
  /** The newest APK the server advertises; `null` until it has been read. */
  const [apk, setApk] = useState<ApkReleaseFacts | null>(null);
  const [showDetails, setShowDetails] = useState(false);

  /**
   * The native alias is the truth once the APK supports switching: a restored
   * phone may have an icon chosen before its preferences were wiped, so read
   * it once and write it back into the local prefs the row displays.
   */
  useEffect(() => {
    if (!appIconAvailable) return;
    const actual = readAppIcon();
    if (actual !== device.appIcon) void setDevicePref("appIcon", actual);
    // One reconciliation on mount; later changes come from the row itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!crashCopied) return;
    const timer = setTimeout(() => setCrashCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [crashCopied]);

  function chooseAppIcon(choice: AppIconChoice) {
    if (!appIconAvailable) return;
    tapLight();
    void setDevicePref("appIcon", choice);
    applyAppIcon(choice);
  }

  function chooseHaptics(next: HapticStrength) {
    const wasOff = device.haptics === "off";
    void setDevicePref("haptics", next);
    // The segmented control already ticks for a non-off current setting; when
    // the old setting was silent, demonstrate the new level instead.
    if (wasOff) previewHaptic(next);
  }

  const version = Constants.expoConfig?.version ?? "0.1.0";
  const build = currentBuildNumber();
  /**
   * `expoConfig.runtimeVersion` may be a policy object (`{ policy: "appVersion" }`)
   * rather than a string. Only a literal version can be compared with an APK,
   * so anything else is reported as unknown instead of guessed.
   */
  const configRuntime =
    typeof Constants.expoConfig?.runtimeVersion === "string"
      ? Constants.expoConfig.runtimeVersion
      : null;

  const diagnostics: DiagnosticsInput = {
    app: { version, buildNumber: build, configRuntime },
    ota: otaRuntimeFacts(updateState.downloadedUpdate?.updateId ?? null),
    history: history ?? EMPTY_OTA_HISTORY,
    apk,
    now: Date.now(),
  };
  const gap = runtimeGap(diagnostics);

  /** Read the APK feed quietly, so the diagnostics line can name the newest build. */
  async function readApkRelease(base: string | undefined): Promise<ApkReleaseFacts | null> {
    const trimmed = base?.replace(/\/+$/, "");
    if (!trimmed) return null;
    try {
      const release = await latestApkRelease(trimmed);
      if (!release) return null;
      return {
        version: release.version,
        versionCode: release.versionCode,
        required: release.required,
      };
    } catch {
      // The manual check reports the failure; this is only the ambient line.
      return null;
    }
  }

  useEffect(() => {
    let alive = true;
    void (async () => {
      const saved = await readOtaHistory();
      if (alive) setHistory(saved);
      // The ambient APK feed read is an automatic check: keep it off mobile
      // data and an unknown connection too.
      const network = await refreshUpdateNetwork();
      if (!canDownloadOnCurrentNetwork(network)) return;
      const release = await readApkRelease(auth.serverUrl ?? undefined);
      if (alive && release) setApk(release);
    })();
    return () => {
      alive = false;
    };
  }, [auth.serverUrl]);

  async function openDownloads() {
    const base = auth.serverUrl?.replace(/\/+$/, "");
    if (!base) {
      setUpdateError(t("settings.device.setServerFirst"));
      return;
    }
    try {
      setUpdateError(null);
      await Linking.openURL(`${base}/dl`);
    } catch {
      setUpdateError(t("settings.device.couldNotOpenBrowser"));
    }
  }

  async function checkUpdates() {
    setUpdateError(null);
    if (offline) {
      // Inline under the row, not an Alert: the check never started, and this
      // is a statement about the connection rather than a failure.
      setUpdateError(offlineUpdateCopy);
      return;
    }
    const network = await refreshUpdateNetwork();
    const decision = decideUpdateDownload(network, { manual: true });
    if (decision === "block") {
      setUpdateError(offlineUpdateCopy);
      return;
    }
    if (decision === "confirm") {
      // Explain before the dialog too, so dismissing it with Back leaves the
      // honest reason on screen instead of a blank success.
      setUpdateError(wifiDeclinedCopy);
      dialog.show({
        title: t("settings.device.downloadOnMobileData"),
        message:
          network === "cellular"
            ? t("settings.device.mobileDataPrompt")
            : t("settings.device.unknownNetworkPrompt"),
        actions: [
          { label: t("updates.waitForWifi"), cancel: true },
          {
            label: t("updates.downloadNow"),
            onPress: () => void runUpdateCheck(true),
          },
        ],
      });
      return;
    }
    await runUpdateCheck(false);
  }

  async function runUpdateCheck(allowMetered: boolean) {
    setCheckingUpdate(true);
    setUpdateError(null);
    try {
      // Both feeds in one tap. The JavaScript check answers "is a bundle
      // waiting?", the APK feed answers "is this build even allowed to take
      // it?" — the question a silent "up to date" used to hide.
      const [result, release] = await Promise.all([
        manualOtaCheck({ allowMetered }),
        readApkRelease(auth.serverUrl ?? undefined),
      ]);
      if (release) setApk(release);
      const savedHistory = await readOtaHistory();
      setHistory(savedHistory);

      const fresh = runtimeGap({
        app: { version, buildNumber: build, configRuntime },
        ota: otaRuntimeFacts(
          updateState.downloadedUpdate?.updateId ?? null,
        ),
        history: savedHistory,
        apk: release ?? apk,
        now: Date.now(),
      });

      if (result.status === "wifi-only") {
        setUpdateError(wifiDeclinedCopy);
      } else if (result.status === "offline") {
        // A DNS/connection blip is reported inline/dialog only; never push the
        // full-screen update fallback for an offline phone.
        const message = t("updates.serverUnreachable");
        setUpdateError(message);
        dialog.show({
          title: t("settings.device.updateCheckFailed"),
          message,
          actions: [{ label: t("common.ok"), cancel: true }],
        });
      } else if (result.status === "downloaded") {
        dialog.show({
          title: t("settings.device.updateDownloaded"),
          message: t("settings.device.updateDownloadedMessage"),
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.restartNow"),
              onPress: () => {
                void applyJsUpdate().catch((cause: unknown) => {
                  const failure = failureFrom(
                    cause,
                    "apply",
                    t("settings.device.updateFailureDefault"),
                  );
                  setUpdateError(updateFailureLine(failure));
                  requestApkInstall({
                    ...failure,
                    serverUrl: auth.serverUrl,
                  });
                });
              },
            },
          ],
        });
      } else if (result.status === "error") {
        const failure = { stage: result.stage, reason: result.message };
        const message = updateFailureLine(failure);
        setUpdateError(message);
        dialog.show({
          title: t("settings.device.updateCheckFailed"),
          message,
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.downloadAndInstall"),
              onPress: () => {
                requestApkInstall({
                  ...failure,
                  serverUrl: auth.serverUrl,
                });
              },
            },
          ],
        });
      } else if (result.status === "unavailable") {
        dialog.show({
          title: t("settings.device.noJsUpdate"),
          message: t("settings.device.apkOnlyUpdateMessage"),
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.downloadAndInstall"),
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: t("settings.device.apkOnlyUpdateReason"),
                  serverUrl: auth.serverUrl,
                  prefixStage: false,
                });
              },
            },
          ],
        });
      } else if (fresh) {
        // The honest answer this screen used to be missing: no JavaScript is
        // served to a runtime older than the newest APK, so "up to date" was
        // never true.
        const message = runtimeGapText(fresh, t);
        dialog.show({
          title: t("settings.device.buildTooOld"),
          message,
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.downloadAndInstall"),
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: message,
                  serverUrl: auth.serverUrl,
                  prefixStage: false,
                });
              },
            },
          ],
        });
      } else if (updateState.isUpdatePending) {
        dialog.show({
          title: t("settings.device.updateDownloaded"),
          message: t("settings.device.updateAlreadyOnDeviceMessage"),
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.restartNow"),
              onPress: () => {
                void applyJsUpdate().catch((cause: unknown) => {
                  const failure = failureFrom(
                    cause,
                    "apply",
                    t("settings.device.updateFailureDefault"),
                  );
                  setUpdateError(updateFailureLine(failure));
                  requestApkInstall({
                    ...failure,
                    serverUrl: auth.serverUrl,
                  });
                });
              },
            },
          ],
        });
      } else if (!release) {
        dialog.show({
          title: t("settings.device.noJsUpdate"),
          message: t("settings.device.noNewerJsUnknownApk"),
          actions: [
            { label: t("common.ok"), cancel: true },
            {
              label: t("updates.downloadAndInstall"),
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: t("settings.device.apkReadFailedReason"),
                  serverUrl: auth.serverUrl,
                });
              },
            },
          ],
        });
      } else if (release.versionCode > build) {
        const releaseLabel = `${release.version}${release.versionCode > 0 ? ` (${release.versionCode})` : ""}`;
        const message = t("settings.device.newestBuildIs", {
          build: releaseLabel,
        });
        dialog.show({
          title: t("settings.device.newAppBuildAvailable"),
          message,
          actions: [
            { label: t("common.later"), cancel: true },
            {
              label: t("updates.downloadAndInstall"),
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: message,
                  serverUrl: auth.serverUrl,
                  prefixStage: false,
                });
              },
            },
          ],
        });
      } else {
        const releaseLabel = `${release.version}${release.versionCode > 0 ? ` (${release.versionCode})` : ""}`;
        dialog.show({
          title: t("settings.device.upToDate"),
          message: t("settings.device.upToDateMessage", {
            build: releaseLabel,
          }),
          actions: [],
        });
      }
    } catch (cause) {
      if (isTransientUpdateNetworkError(cause)) {
        const message = t("updates.serverUnreachable");
        setUpdateError(message);
        dialog.show({
          title: t("settings.device.updateCheckFailed"),
          message,
          actions: [{ label: t("common.ok"), cancel: true }],
        });
        return;
      }
      // Keep the honest reason: "Unable to resolve host…" is more useful than
      // a generic retry message when the phone is offline or DNS is broken.
      const message =
        cause instanceof Error && cause.message
          ? t("settings.device.manifestFailed", { detail: cause.message })
          : t("settings.device.manifestFailedGeneric");
      setUpdateError(message);
      dialog.show({
        title: t("settings.device.updateCheckFailed"),
        message,
        actions: [
          { label: t("common.later"), cancel: true },
          {
            label: t("updates.downloadAndInstall"),
            onPress: () => {
              requestApkInstall({
                stage: "manifest",
                reason: cause instanceof Error && cause.message
                  ? cause.message
                  : t("settings.device.updateCheckFailedRetryReason"),
                serverUrl: auth.serverUrl,
              });
            },
          },
        ],
      });
    } finally {
      setCheckingUpdate(false);
    }
  }

  return (
    <View style={styles.body}>
      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.language")}</AppText>
        <LanguagePicker />
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.device.haptics")}</AppText>
        <Segmented
          label={t("settings.device.hapticFeedback")}
          variant="pill"
          value={device.haptics}
          options={HAPTIC_STRENGTHS.map((strength) => ({
            value: strength,
            label: t(HAPTIC_LABEL_KEYS[strength]),
          }))}
          onChange={chooseHaptics}
        />
        <AppText variant="meta">
          {t("settings.device.hapticsHint")}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.device.appIcon")}</AppText>
        <View style={styles.iconChoices}>
          {APP_ICON_CHOICES.map((choice) => {
            const active = device.appIcon === choice;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={t("settings.device.appIconChoice", {
                  name: t(ICON_LABEL_KEYS[choice]),
                })}
                accessibilityState={{
                  selected: active,
                  disabled: !appIconAvailable,
                }}
                disabled={!appIconAvailable}
                onPress={() => chooseAppIcon(choice)}
                style={[
                  styles.iconChoice,
                  active ? styles.iconChoiceActive : null,
                  appIconAvailable ? null : styles.iconChoiceDisabled,
                ]}
              >
                <Image
                  source={ICON_PREVIEW[choice]}
                  style={styles.iconPreview}
                  contentFit="cover"
                  accessibilityIgnoresInvertColors
                />
                <AppText
                  variant="micro"
                  color={active ? colors.ink : colors.moss}
                >
                  {t(ICON_LABEL_KEYS[choice])}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <AppText variant="meta">
          {appIconAvailable
            ? t("settings.device.appIconAndroidHint")
            : t("settings.device.appIconUnavailableHint")}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.device.photos")}</AppText>
        <SettingsSwitchRow
          label={t("settings.device.pinchToZoom")}
          hint={t("settings.device.pinchToZoomHint")}
          value={device.pinchZoom}
          onValueChange={(next) => void setDevicePref("pinchZoom", next)}
        />
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.device.diagnostics")}</AppText>
        <RowList>
          <SettingsRow
            label={t("settings.device.lastAppError")}
            value={
              crash
                ? crashCopied
                  ? t("settings.value.copied")
                  : t("settings.value.tapToCopy")
                : t("settings.value.none")
            }
            onPress={() => {
              if (!crash) return;
              void Clipboard.setStringAsync(formatCrash(crash)).then(() =>
                setCrashCopied(true),
              );
            }}
          />
        </RowList>
        {crash ? (
          <AppText variant="micro" color={colors.moss} selectable>
            {crash.message}
          </AppText>
        ) : (
          <AppText variant="meta">
            {t("settings.device.noCrash")}
          </AppText>
        )}
      </View>

      <View style={styles.preferenceGroup}>
        <RowList>
          <SettingsRow
            label={t("settings.device.server")}
            onPress={() => router.push("/setup")}
          />
        </RowList>
        <AppText variant="meta" selectable>
          {auth.serverUrl ?? t("settings.device.noServerConfigured")}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("settings.device.updates")}</AppText>
        {updateState.isDownloading ? (
          <AppText variant="meta" color={colors.ink}>
            {t("settings.device.downloadingJsUpdate")}
            {typeof updateState.downloadProgress === "number" &&
            updateState.downloadProgress > 0
              ? ` · ${Math.round(updateState.downloadProgress * 100)}%`
              : ""}
          </AppText>
        ) : null}
        <AppText variant="meta">{wifiOnlyCopy}</AppText>
        <RowList>
          <SettingsRow
            label={t("settings.device.checkForUpdates")}
            value={
              checkingUpdate
                ? updateState.isDownloading
                  ? typeof updateState.downloadProgress === "number" &&
                    updateState.downloadProgress > 0
                    ? `${Math.round(updateState.downloadProgress * 100)}%`
                    : t("settings.device.downloading")
                  : t("settings.device.checking")
                : undefined
            }
            onPress={() => void checkUpdates()}
          />
          <SettingsRow
            label={t("settings.device.downloadPage")}
            onPress={() => void openDownloads()}
          />
          <SettingsRow
            label={t("settings.device.updateDetails")}
            value={showDetails ? t("common.hide") : t("common.show")}
            onPress={() => setShowDetails((open) => !open)}
          />
        </RowList>
        <AppText variant="meta">
          {build > 0
            ? t("settings.device.versionLine", { version, build })
            : t("settings.device.versionLineShort", { version })}
        </AppText>
        <AppText variant="meta">
          {(() => {
            const facts = otaFacts();
            if (!facts.enabled) return t("settings.device.otaDisabled");
            if (facts.embeddedLaunch || !facts.updateId) {
              return t("settings.device.otaBundled");
            }
            const day = facts.createdAt?.toISOString().slice(0, 10);
            return day
              ? t("settings.device.otaPublishedDay", { day })
              : t("settings.device.otaDownloaded");
          })()}
        </AppText>
        {/* Quiet but always present: the line a screenshot settles the case with. */}
        <AppText variant="meta" selectable>
          {diagnosticsLine(diagnostics)}
        </AppText>
        {gap ? (
          <AppText variant="body" color={colors.ink}>
            {runtimeGapText(gap, t)}
          </AppText>
        ) : null}
        {showDetails ? (
          <View style={styles.details}>
            {diagnosticRows(diagnostics).map((row) => (
              <AppText key={row.label} variant="micro" selectable>
                {row.label}: {row.value}
              </AppText>
            ))}
          </View>
        ) : null}
        {updateError ? (
          <AppText
            variant="micro"
            color={
              updateError === offlineUpdateCopy ||
              updateError === wifiOnlyCopy ||
              updateError === wifiDeclinedCopy
                ? colors.moss
                : colors.danger
            }
          >
            {updateError}
          </AppText>
        ) : null}
      </View>

      {unavailable || !preferences ? null : (
        <PreferenceGroupRows
          id="system"
          preferences={preferences}
          savingKeys={savingKeys}
          onSave={(key, value) => void save(key, value)}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  preferenceGroup: { gap: 10, paddingTop: 4 },
  details: { gap: 3, paddingTop: 2 },
  iconChoices: { flexDirection: "row", gap: 10 },
  iconChoice: {
    alignItems: "center",
    gap: 6,
    padding: 6,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: "transparent",
  },
  iconChoiceActive: {
    borderColor: colors.signal,
    backgroundColor: colors.raised,
  },
  iconChoiceDisabled: { opacity: 0.45 },
  iconPreview: { width: 56, height: 56, borderRadius: 14 },
});
