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
import { useI18n } from "@/lib/i18n";
import { setDevicePref, useDevicePrefs } from "@/lib/local-prefs";
import { offlineCopy, isOfflineNotice } from "@/lib/offline";
import {
  applyJsUpdate,
  manualOtaCheck,
  otaFacts,
  otaRuntimeFacts,
  readOtaHistory,
} from "@/lib/ota";
import { otaStateLine } from "@/lib/ota-state";
import { failureFrom, updateFailureLine } from "@/lib/update-install";
import {
  canDownloadOnCurrentNetwork,
  decideUpdateDownload,
  isUpdateWiFiNotice,
  UPDATE_MOBILE_DATA_PROMPT,
  UPDATE_UNKNOWN_NETWORK_PROMPT,
  UPDATE_WIFI_DECLINED_COPY,
  UPDATE_WIFI_ONLY_COPY,
} from "@/lib/update-network";
import { requestApkInstall } from "@/lib/update-request";
import { refreshUpdateNetwork } from "@/lib/update-network-state";
import {
  diagnosticsLine,
  diagnosticRows,
  EMPTY_OTA_HISTORY,
  runtimeGap,
  runtimeGapCopy,
  type ApkReleaseFacts,
  type DiagnosticsInput,
  type OtaHistory,
} from "@/lib/update-diagnostics";
import { colors, radius } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";
import { useSettingsPreferences } from "@/lib/use-settings-preferences";

/** Labels for the two device-local controls, kept next to the previews. */
const HAPTIC_LABEL: Record<HapticStrength, string> = {
  off: "Off",
  light: "Light",
  medium: "Medium",
  strong: "Strong",
};

const ICON_LABEL: Record<AppIconChoice, string> = {
  default: "Default",
  brass: "Brass",
  mono: "Mono",
};

/** Metro needs a literal require per file; these are the generated alternates. */
const ICON_PREVIEW: Record<AppIconChoice, number> = {
  default: require("../../assets/icon.png"),
  brass: require("../../assets/icon-brass.png"),
  mono: require("../../assets/icon-mono.png"),
};

export function DeviceSection() {
  const auth = useAuth();
  const router = useRouter();
  const dialog = useDialog();
  const { t } = useI18n();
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
      setUpdateError("Set the server address first.");
      return;
    }
    try {
      setUpdateError(null);
      await Linking.openURL(`${base}/dl`);
    } catch {
      setUpdateError("Could not open a browser for the download link.");
    }
  }

  async function checkUpdates() {
    setUpdateError(null);
    if (offline) {
      // Inline under the row, not an Alert: the check never started, and this
      // is a statement about the connection rather than a failure.
      setUpdateError(offlineCopy("update-check"));
      return;
    }
    const network = await refreshUpdateNetwork();
    const decision = decideUpdateDownload(network, { manual: true });
    if (decision === "block") {
      setUpdateError(offlineCopy("update-check"));
      return;
    }
    if (decision === "confirm") {
      // Explain before the dialog too, so dismissing it with Back leaves the
      // honest reason on screen instead of a blank success.
      setUpdateError(UPDATE_WIFI_DECLINED_COPY);
      dialog.show({
        title: "Download on mobile data?",
        message:
          network === "cellular"
            ? UPDATE_MOBILE_DATA_PROMPT
            : UPDATE_UNKNOWN_NETWORK_PROMPT,
        actions: [
          { label: "Wait for Wi-Fi", cancel: true },
          { label: "Download now", onPress: () => void runUpdateCheck(true) },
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
        setUpdateError(UPDATE_WIFI_DECLINED_COPY);
      } else if (result.status === "downloaded") {
        dialog.show({
          title: "Update downloaded",
          message:
            "Restart ppipac now to use it. If you wait, it starts on the next launch by itself.",
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Restart now",
              onPress: () => {
                void applyJsUpdate().catch((cause: unknown) => {
                  const failure = failureFrom(
                    cause,
                    "apply",
                    "Restarting into the downloaded update failed.",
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
          title: "Update check failed",
          message,
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Download & install",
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
          title: "No JavaScript update",
          message: "This build changes only with a new APK. Download and install it now?",
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Download & install",
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: "This build changes only with a new APK.",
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
        const message = runtimeGapCopy(fresh);
        dialog.show({
          title: "This build is too old",
          message,
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Download & install",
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
          title: "Update downloaded",
          message: "A JavaScript update is already on this device. Restart to use it.",
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Restart now",
              onPress: () => {
                void applyJsUpdate().catch((cause: unknown) => {
                  const failure = failureFrom(
                    cause,
                    "apply",
                    "Restarting into the downloaded update failed.",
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
          title: "No JavaScript update",
          message:
            "No newer JavaScript for this build. The newest app build could not be read, so a newer build is still possible.",
          actions: [
            { label: "OK", cancel: true },
            {
              label: "Download & install",
              onPress: () => {
                requestApkInstall({
                  stage: "manifest",
                  reason: "The newest app build could not be read.",
                  serverUrl: auth.serverUrl,
                });
              },
            },
          ],
        });
      } else if (release.versionCode > build) {
        const message = `${release.version}${release.versionCode > 0 ? ` (${release.versionCode})` : ""} is the newest app build.`;
        dialog.show({
          title: "New app build available",
          message,
          actions: [
            { label: "Later", cancel: true },
            {
              label: "Download & install",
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
        dialog.show({
          title: "Up to date",
          message: `No newer JavaScript, and ${release.version}${release.versionCode > 0 ? ` (${release.versionCode})` : ""} is the newest app build.`,
          actions: [],
        });
      }
    } catch (cause) {
      // Keep the honest reason: "Unable to resolve host…" is more useful than
      // a generic retry message when the phone is offline or DNS is broken.
      const message =
        cause instanceof Error && cause.message
          ? `Manifest failed: ${cause.message}`
          : "Manifest failed: Could not check for an update. Try again.";
      setUpdateError(message);
      dialog.show({
        title: "Update check failed",
        message,
        actions: [
          { label: "Later", cancel: true },
          {
            label: "Download & install",
            onPress: () => {
              requestApkInstall({
                stage: "manifest",
                reason: cause instanceof Error && cause.message
                  ? cause.message
                  : "Could not check for an update.",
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
        <AppText variant="label">Haptics</AppText>
        <Segmented
          label="Haptic feedback"
          variant="pill"
          value={device.haptics}
          options={HAPTIC_STRENGTHS.map((strength) => ({
            value: strength,
            label: HAPTIC_LABEL[strength],
          }))}
          onChange={chooseHaptics}
        />
        <AppText variant="meta">
          Off silences every haptic. Light, Medium and Strong map to expo-haptics
          Light, Medium and Heavy impacts; notifications keep their own pattern.
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">App icon</AppText>
        <View style={styles.iconChoices}>
          {APP_ICON_CHOICES.map((choice) => {
            const active = device.appIcon === choice;
            return (
              <Pressable
                key={choice}
                accessibilityRole="radio"
                accessibilityLabel={`${ICON_LABEL[choice]} app icon`}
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
                  {ICON_LABEL[choice]}
                </AppText>
              </Pressable>
            );
          })}
        </View>
        <AppText variant="meta">
          {appIconAvailable
            ? "Android changes the launcher icon; some launchers take a moment or need a restart."
            : "This app build has no icon switch yet. The next APK adds it; Android only (iOS keeps its icon)."}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">Photos</AppText>
        <SettingsSwitchRow
          label="Pinch to zoom"
          hint="Off keeps double-tap zoom but does not mount the pinch gesture. Use it to tell a pinch crash from an image crash."
          value={device.pinchZoom}
          onValueChange={(next) => void setDevicePref("pinchZoom", next)}
        />
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">Diagnostics</AppText>
        <RowList>
          <SettingsRow
            label="Last app error"
            value={crash ? (crashCopied ? "Copied" : "Tap to copy") : "None"}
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
            No uncaught JavaScript error has been recorded on this device.
          </AppText>
        )}
      </View>

      <View style={styles.preferenceGroup}>
        <RowList>
          <SettingsRow label="Server" onPress={() => router.push("/setup")} />
        </RowList>
        <AppText variant="meta" selectable>
          {auth.serverUrl ?? "No server configured"}
        </AppText>
      </View>

      <View style={styles.preferenceGroup}>
        <AppText variant="label">Updates</AppText>
        {updateState.isDownloading ? (
          <AppText variant="meta" color={colors.ink}>
            ● Downloading JavaScript update in the background
            {typeof updateState.downloadProgress === "number" &&
            updateState.downloadProgress > 0
              ? ` · ${Math.round(updateState.downloadProgress * 100)}%`
              : ""}
          </AppText>
        ) : null}
        <AppText variant="meta">{UPDATE_WIFI_ONLY_COPY}</AppText>
        <RowList>
          <SettingsRow
            label="Check for updates"
            value={
              checkingUpdate
                ? updateState.isDownloading
                  ? typeof updateState.downloadProgress === "number" &&
                    updateState.downloadProgress > 0
                    ? `${Math.round(updateState.downloadProgress * 100)}%`
                    : "Downloading…"
                  : "Checking…"
                : undefined
            }
            onPress={() => void checkUpdates()}
          />
          <SettingsRow
            label="Download page"
            onPress={() => void openDownloads()}
          />
          <SettingsRow
            label="Update details"
            value={showDetails ? "Hide" : "Show"}
            onPress={() => setShowDetails((open) => !open)}
          />
        </RowList>
        <AppText variant="meta">
          {build > 0 ? `ppipac ${version} (build ${build})` : `ppipac ${version}`}
        </AppText>
        <AppText variant="meta">{otaStateLine(otaFacts())}</AppText>
        {/* Quiet but always present: the line a screenshot settles the case with. */}
        <AppText variant="meta" selectable>
          {diagnosticsLine(diagnostics)}
        </AppText>
        {gap ? (
          <AppText variant="body" color={colors.ink}>
            {runtimeGapCopy(gap)}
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
              isOfflineNotice(updateError) || isUpdateWiFiNotice(updateError)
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
