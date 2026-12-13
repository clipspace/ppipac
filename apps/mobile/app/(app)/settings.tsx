import {
  Children,
  Fragment,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import {
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  View,
} from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import * as FileSystem from "expo-file-system/legacy";
import * as Sharing from "expo-sharing";
import {
  isPreferencePending,
  type PreferenceKey,
  type PreferencePatch,
  type PreferenceValue,
  type UserPreferences,
} from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Field, Segmented } from "@/components/ui/field";
import { LanguagePicker } from "@/components/language-picker";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api, isMissingEndpoint } from "@/lib/api";
import { currentBuildNumber } from "@/lib/app-update";
import { useAuth } from "@/lib/auth";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { offlineCopy, isOfflineNotice } from "@/lib/offline";
import { applyJsUpdate, downloadJsUpdate, otaFacts } from "@/lib/ota";
import { otaStateLine } from "@/lib/ota-state";
import { AppearancePickerSheet } from "@/components/appearance-picker";
import {
  appearanceById,
  appearanceOverridesPalette,
  readAppearanceMode,
} from "@/lib/appearance";
import {
  applyPalette,
  paletteById,
  readPaletteId,
  PALETTES,
  type PaletteId,
} from "@/lib/palettes";
import {
  clampAutoLockMinutes,
  hasPreferenceHint,
  PREFERENCE_GROUPS,
  PREFERENCE_OPTIONS,
  preferenceControl,
  preferenceDisabledByIncognito,
  type PreferenceGroupId,
  type PreferenceOptionValue,
} from "@/lib/preferences";
import { useRealtime } from "@/lib/realtime";
import { queryClient, queryKeys } from "@/lib/query";
import {
  QUICK_PIN_PATTERN,
  deviceUnlock as readDeviceUnlock,
  type DeviceUnlock,
} from "@/lib/quick-unlock";
import { readLastSyncedAt } from "@/lib/settings";
import { useAccounts } from "@/lib/use-beta";
import { useKeyboardInset } from "@/lib/use-keyboard";
import { useOffline } from "@/lib/use-offline";
import { colors, fonts, layout, rules } from "@/lib/theme";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label">{title}</AppText>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

/**
 * One destination inside a cluster: the label on the left, the current value
 * (or just a chevron when there is nothing worth summarising) on the right.
 */
function SettingsRow({
  label,
  value,
  onPress,
  danger = false,
}: {
  label: string;
  value?: string;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={value ? `${label}, ${value}` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed ? styles.pressed : null]}
    >
      <AppText variant="body" color={danger ? colors.danger : undefined}>
        {label}
      </AppText>
      <View style={styles.rowAside}>
        {value ? (
          <AppText variant="meta" numberOfLines={1} style={styles.rowValue}>
            {value}
          </AppText>
        ) : null}
        <AppText
          variant="meta"
          color={danger ? colors.danger : colors.moss}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          ›
        </AppText>
      </View>
    </Pressable>
  );
}

/** Rows with a hairline between them and none after the last one. */
function RowList({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View>
      {rows.map((row, index) => (
        <Fragment key={index}>
          {index > 0 ? <Rule color={colors.rule} style={styles.hairline} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/** −/+ around a numeric field; committing clamps to the server's range. */
function AutoLockStepper({
  value,
  label,
  disabled,
  onChange,
}: {
  value: number;
  label: string;
  disabled: boolean;
  onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));

  useEffect(() => {
    setDraft(String(value));
  }, [value]);

  function commit(raw: string) {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const next = clampAutoLockMinutes(parsed);
    setDraft(String(next));
    if (next !== value) onChange(next);
  }

  return (
    <View style={styles.stepper}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} −`}
        disabled={disabled}
        onPress={() => commit(String(value - 15))}
        style={({ pressed }) => [
          styles.stepperButton,
          pressed ? styles.pressed : null,
          disabled ? styles.dimmed : null,
        ]}
      >
        <AppText variant="body">−</AppText>
      </Pressable>
      <TextInput
        accessibilityLabel={label}
        value={draft}
        onChangeText={setDraft}
        onBlur={() => commit(draft)}
        onSubmitEditing={() => commit(draft)}
        keyboardType="number-pad"
        returnKeyType="done"
        editable={!disabled}
        selectionColor={colors.signal}
        style={styles.stepperInput}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} +`}
        disabled={disabled}
        onPress={() => commit(String(value + 15))}
        style={({ pressed }) => [
          styles.stepperButton,
          pressed ? styles.pressed : null,
          disabled ? styles.dimmed : null,
        ]}
      >
        <AppText variant="body">+</AppText>
      </Pressable>
    </View>
  );
}

/** Short words only: the row value is one line on the right. */
function syncWord(phase: string): string {
  switch (phase) {
    case "live":
      return "Live";
    case "syncing":
      return "Catching up";
    case "offline":
      return "Offline";
    default:
      return "Idle";
  }
}

export default function SettingsScreen() {
  const auth = useAuth();
  const realtime = useRealtime();
  const { t } = useI18n();
  const { offline } = useOffline();
  const router = useRouter();
  const { accounts } = useAccounts();
  /** Android needs the IME height by hand; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preferences, setPreferences] = useState<UserPreferences | null>(null);
  const [savingKeys, setSavingKeys] = useState<PreferenceKey[]>([]);
  const [preferencesError, setPreferencesError] = useState(false);
  const [preferencesUnavailable, setPreferencesUnavailable] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [deviceUnlock, setDeviceUnlock] = useState<DeviceUnlock>({
    available: false,
    label: "Device unlock",
  });
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [quickPin, setQuickPin] = useState("");
  const [quickPinConfirm, setQuickPinConfirm] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickBusy, setQuickBusy] = useState<
    "pin" | "bio" | "device" | null
  >(null);
  const [paletteId, setPaletteId] = useState<PaletteId>(() => readPaletteId());
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  useEffect(() => {
    let active = true;
    void api
      .getPreferences()
      .then((next) => {
        if (active) setPreferences(next);
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (isMissingEndpoint(error)) {
          setPreferencesUnavailable(true);
          return;
        }
        setPreferencesError(true);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void readLastSyncedAt().then((value) => {
      if (active) setLastSynced(value);
    });
    return () => {
      active = false;
    };
  }, [realtime.phase]);

  useEffect(() => {
    void readDeviceUnlock().then(setDeviceUnlock);
  }, []);

  const quick = auth.quickUnlock;

  function openQuickPinSheet() {
    setQuickError(null);
    setQuickPin("");
    setQuickPinConfirm("");
    setQuickSheetOpen(true);
  }

  async function saveQuickPin() {
    if (quickBusy) return;
    if (!QUICK_PIN_PATTERN.test(quickPin)) {
      setQuickError("Use 4 to 12 digits.");
      return;
    }
    if (quickPin !== quickPinConfirm) {
      setQuickError("The two PINs do not match.");
      return;
    }
    setQuickBusy("pin");
    setQuickError(null);
    try {
      await auth.enableQuickPin(quickPin);
      setQuickSheetOpen(false);
      setQuickPin("");
      setQuickPinConfirm("");
    } catch (cause) {
      setQuickError(
        cause instanceof Error ? cause.message : "The quick PIN could not be saved.",
      );
    } finally {
      setQuickBusy(null);
    }
  }

  async function toggleAutomaticUnlock() {
    if (quickBusy || quick === null) return;
    setQuickBusy("device");
    setQuickError(null);
    try {
      if (quick?.auto) await auth.disableQuickUnlock("device");
      else await auth.enableQuickDevice();
    } catch (cause) {
      setQuickError(
        cause instanceof Error
          ? cause.message
          : "Automatic unlock could not be changed.",
      );
    } finally {
      setQuickBusy(null);
    }
  }

  async function toggleDeviceUnlock() {
    if (quickBusy) return;
    setQuickBusy("bio");
    setQuickError(null);
    try {
      if (quick?.bio) await auth.disableQuickUnlock("bio");
      else await auth.enableQuickBio();
    } catch (cause) {
      setQuickError(
        cause instanceof Error ? cause.message : "Device unlock could not be set up.",
      );
    } finally {
      setQuickBusy(null);
    }
  }

  const version = Constants.expoConfig?.version ?? "0.1.0";
  const build = currentBuildNumber();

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
    setCheckingUpdate(true);
    setUpdateError(null);
    if (offline) {
      // Inline under the row, not an Alert: the check never started, and this
      // is a statement about the connection rather than a failure.
      setUpdateError(offlineCopy("update-check"));
      setCheckingUpdate(false);
      return;
    }
    try {
      const result = await downloadJsUpdate();
      if (result === "downloaded") {
        Alert.alert(
          "Update downloaded",
          "Restart ppipac now to use it. If you wait, it starts on the next launch by itself.",
          [
            { text: "Later", style: "cancel" },
            {
              text: "Restart now",
              onPress: () => {
                void applyJsUpdate();
              },
            },
          ],
        );
      } else if (result === "unavailable") {
        Alert.alert(
          "No JavaScript update",
          "This build only changes with a new APK from the download page.",
        );
      } else {
        Alert.alert(
          "Up to date",
          "No newer JavaScript for this build. A new app build still installs itself at launch.",
        );
      }
    } catch (cause) {
      // Keep the honest reason: "Unable to resolve host…" is more useful than
      // a generic retry message when the phone is offline or DNS is broken.
      const message =
        cause instanceof Error && cause.message
          ? `Could not check: ${cause.message}`
          : "Could not check for an update. Try again.";
      setUpdateError(message);
      Alert.alert("Update check failed", message);
    } finally {
      setCheckingUpdate(false);
    }
  }
  const plain = auth.storageMode === "plain";

  /** One line under the quick-unlock rows; only says what is not obvious. */
  const quickStatus =
    quick === null
      ? "Checking this device…"
      : quick.auto
        ? quick.device
          ? "The vault key is saved on this device."
          : "The vault key is saved after your next unlock."
        : "The account password is needed after every lock.";

  function confirmSignOut() {
    Alert.alert(
      t("settings.logoutTitle"),
      t("settings.logoutDetail"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.logOut"),
          style: "destructive",
          onPress: () => {
            setBusy(true);
            void auth.logout().finally(() => setBusy(false));
          },
        },
      ],
    );
  }

  async function lockNow() {
    if (busy) return;
    setBusy(true);
    try {
      await auth.lock();
      router.replace("/(auth)/unlock");
    } finally {
      setBusy(false);
    }
  }

  /**
   * Write the account backup to the cache and hand it to the share sheet.
   * Deleted rows are included because the archive belongs to the account;
   * media bytes are left out so a photo-heavy account does not turn into a
   * hundreds-of-megabytes JSON file on a phone.
   */
  async function exportBackup() {
    if (exporting) return;
    setExporting(true);
    setExportError(null);
    try {
      const json = await api.exportAccount({ includeDeleted: true });
      const directory = FileSystem.cacheDirectory;
      if (!directory) throw new Error("This device has no cache directory.");
      const target = `${directory}ppipac-backup-${Date.now()}.json`;
      await FileSystem.writeAsStringAsync(target, json, {
        encoding: FileSystem.EncodingType.UTF8,
      });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(target, {
          mimeType: "application/json",
          dialogTitle: "ppipac backup",
        });
      } else {
        Alert.alert("Backup ready", `Saved to ${target}`);
      }
    } catch (cause) {
      setExportError(
        cause instanceof Error
          ? cause.message
          : "The backup could not be downloaded.",
      );
    } finally {
      setExporting(false);
    }
  }

  /**
   * One key per PATCH. The switch moves immediately, the request confirms it,
   * and a failure puts the previous value back and reports inline.
   */
  async function savePreference(key: PreferenceKey, value: PreferenceValue) {
    if (!preferences || preferences[key] === value) return;
    const previous = preferences[key];
    const patch: PreferencePatch = {};
    patch[key] = value;

    setPreferences((live) => {
      if (!live) return live;
      const next = { ...live };
      next[key] = value;
      return next;
    });
    setSavingKeys((keys) => (keys.includes(key) ? keys : [...keys, key]));
    setPreferencesError(false);
    try {
      const next = await api.updatePreferences(patch);
      setPreferences((live) => (live ? { ...live, ...next } : next));
      await queryClient.invalidateQueries({ queryKey: queryKeys.preferences });
    } catch {
      setPreferences((live) => {
        if (!live) return live;
        const rolledBack = { ...live };
        rolledBack[key] = previous;
        return rolledBack;
      });
      setPreferencesError(true);
    } finally {
      setSavingKeys((keys) => keys.filter((entry) => entry !== key));
    }
  }

  function renderPreference(key: PreferenceKey) {
    if (!preferences) return null;
    const value = preferences[key];
    const label = t(`prefs.${key}`);
    const hint = hasPreferenceHint(key) ? t(`prefs.${key}.hint`) : null;
    const gated = preferenceDisabledByIncognito(preferences, key);
    const pending = isPreferencePending(key);
    const disabled = gated || pending || savingKeys.includes(key);
    const control = preferenceControl(key);

    const copy = (
      <View style={styles.preferenceCopy}>
        <View style={styles.preferenceLabelRow}>
          <AppText variant="body" color={gated ? colors.moss : undefined}>
            {label}
          </AppText>
          {pending ? (
            <AppText variant="micro" color={colors.moss}>
              0.5.0
            </AppText>
          ) : null}
        </View>
        {hint ? (
          <AppText variant="micro" color={colors.moss}>
            {hint}
          </AppText>
        ) : null}
        {gated ? (
          <AppText variant="micro" color={colors.signal}>
            {t("prefs.incognitoGating")}
          </AppText>
        ) : null}
      </View>
    );

    if (control === "switch") {
      return (
        <View key={key} style={styles.preferenceRow}>
          {copy}
          <Switch
            accessibilityLabel={label}
            value={value === true}
            onValueChange={(next) => void savePreference(key, next)}
            disabled={disabled}
            trackColor={{ false: colors.wash, true: colors.signal }}
            thumbColor={colors.ink}
            ios_backgroundColor={colors.wash}
          />
        </View>
      );
    }

    if (control === "choice") {
      const options = PREFERENCE_OPTIONS[key] ?? [];
      const selected = (
        typeof value === "string" ? value : ""
      ) as PreferenceOptionValue;
      return (
        <View key={key} style={styles.preference}>
          {copy}
          <Segmented
            label={label}
            value={selected}
            disabled={disabled}
            options={options.map((option) => ({
              value: option,
              label: t(`prefs.option.${option}`),
            }))}
            onChange={(next) => void savePreference(key, next)}
          />
        </View>
      );
    }

    return (
      <View key={key} style={styles.preference}>
        {copy}
        <AutoLockStepper
          label={label}
          value={typeof value === "number" ? value : 15}
          disabled={disabled}
          onChange={(next) => void savePreference(key, next)}
        />
      </View>
    );
  }

  /**
   * A whole preference group. `labelled` is off when the cluster title already
   * names the group, so "Notifications" is not printed twice.
   */
  function renderPreferenceGroup(id: PreferenceGroupId, labelled = true) {
    const group = PREFERENCE_GROUPS.find((entry) => entry.id === id);
    if (!group || !preferences) return null;
    return (
      <View key={id} style={styles.preferenceGroup}>
        {labelled ? (
          <AppText variant="label">{t(`prefs.group.${group.id}`)}</AppText>
        ) : null}
        {group.keys.map(renderPreference)}
      </View>
    );
  }

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("settings.title")}</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={[
          styles.content,
          // Edge-to-edge Android does not resize for the IME, so pad the
          // content to keep the auto-lock field and its −/+ buttons above
          // the keys.
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: 40 + keyboardInset }
            : null,
        ]}
        showsVerticalScrollIndicator={false}
      >
        <Section title={t("settings.account")}>
          <AppText variant="body" style={styles.username}>
            {auth.user?.username ?? "—"}
          </AppText>
          <AppText variant="meta">
            {auth.user?.created_at
              ? `Created ${formatFullTimestamp(auth.user.created_at)}`
              : "Account details are not available."}
          </AppText>

          <View style={styles.preferenceGroup}>
            <AppText variant="label">{t("auth.storageHeading")}</AppText>
            {plain ? (
              <>
                <AppText variant="body">Plain storage</AppText>
                <AppText variant="meta">
                  Anyone who can read the server files can read your messages.
                </AppText>
                <Notice tone="warn">
                  Plain mode is a deliberate choice. Moving to encrypted storage is
                  not offered in this build.
                </Notice>
              </>
            ) : auth.status === "unlocked" ? (
              <RowList>
                <SettingsRow label="Lock now" onPress={() => void lockNow()} />
              </RowList>
            ) : (
              <AppText variant="body">
                Locked. The PIN never leaves this device.
              </AppText>
            )}
          </View>

          {auth.storageMode === "encrypted" ? (
            <View style={styles.preferenceGroup}>
              <AppText variant="label">Quick unlock</AppText>
              <AppText variant="micro" color={colors.moss}>
                {quickStatus}
              </AppText>
              <RowList>
                <SettingsRow
                  label="Automatic unlock"
                  value={
                    quickBusy === "device"
                      ? "Saving…"
                      : quick === null
                        ? undefined
                        : quick.auto
                          ? "On"
                          : "Off"
                  }
                  onPress={() => void toggleAutomaticUnlock()}
                />
                <SettingsRow
                  label="Quick PIN"
                  value={quick?.pin ? "On" : "Off"}
                  onPress={openQuickPinSheet}
                />
                {quick?.pin ? (
                  <SettingsRow
                    label="Turn off quick PIN"
                    danger
                    onPress={() => {
                      if (quickBusy) return;
                      setQuickError(null);
                      void auth.disableQuickUnlock("pin").catch((cause: unknown) => {
                        setQuickError(
                          cause instanceof Error
                            ? cause.message
                            : "Could not remove the PIN.",
                        );
                      });
                    }}
                  />
                ) : null}
                {deviceUnlock.available ? (
                  <SettingsRow
                    label={deviceUnlock.label}
                    value={
                      quickBusy === "bio" ? "Waiting…" : quick?.bio ? "On" : "Off"
                    }
                    onPress={() => void toggleDeviceUnlock()}
                  />
                ) : null}
              </RowList>
              {deviceUnlock.available ? null : (
                <AppText variant="micro" color={colors.moss}>
                  Set a screen lock (PIN, pattern, fingerprint or face) to use device
                  unlock. The quick PIN works without one.
                </AppText>
              )}
              {quickError && !quickSheetOpen ? (
                <AppText
                  variant="micro"
                  color={colors.danger}
                  accessibilityLiveRegion="polite"
                >
                  {quickError}
                </AppText>
              ) : null}
            </View>
          ) : null}
        </Section>

        <Rule />

        <Section title="Chats">
          <RowList>
            <SettingsRow
              label="WhatsApp"
              value={
                realtime.whatsapp?.phone_number
                  ? formatPhone(realtime.whatsapp.phone_number)
                  : "Not linked"
              }
              onPress={() => router.push("/(app)/connect")}
            />
            <SettingsRow
              label={t("chat.allAccounts")}
              value={accounts.length === 0 ? "None" : `${accounts.length} linked`}
              onPress={() => router.push("/(app)/accounts")}
            />
            <SettingsRow
              label="Sync"
              value={syncWord(realtime.phase)}
              onPress={() => void realtime.syncNow()}
            />
          </RowList>
          <AppText variant="meta">
            {lastSynced
              ? `Last sync ${formatFullTimestamp(lastSynced)}`
              : "No sync recorded on this device yet."}
          </AppText>
          {accounts
            .filter((account) => account.last_error)
            .map((account) => (
              <AppText key={account.id} variant="micro" color={colors.danger}>
                {account.display_name}: {account.last_error}
              </AppText>
            ))}
        </Section>

        <Rule />

        <Section title="Appearance">
          <RowList>
            <SettingsRow
              label="Appearance mode"
              value={appearanceById(readAppearanceMode()).name}
              onPress={() => setAppearanceOpen(true)}
            />
            {appearanceOverridesPalette(readAppearanceMode()) ? null : (
              <SettingsRow
                label="Colour palette"
                value={paletteById(paletteId).name}
                onPress={() => setPaletteOpen(true)}
              />
            )}
          </RowList>
          {appearanceOverridesPalette(readAppearanceMode()) ? (
            <AppText variant="micro" color={colors.moss}>
              This mode brings its own colours. Switch to ppipac to pick a
              palette.
            </AppText>
          ) : null}
        </Section>

        {preferencesUnavailable ? null : (
          <>
            <Rule />

            <Section title={t("prefs.group.notifications")}>
              {preferences ? (
                renderPreferenceGroup("notifications", false)
              ) : (
                <AppText variant="meta">…</AppText>
              )}
            </Section>

            <Rule />

            <Section title={t("settings.preferences.title")}>
              {preferences ? (
                <>
                  {renderPreferenceGroup("privacy")}
                  {renderPreferenceGroup("archive")}
                  {renderPreferenceGroup("media")}
                  {renderPreferenceGroup("messaging")}
                </>
              ) : (
                <AppText variant="meta">…</AppText>
              )}

              {preferencesError ? (
                <AppText
                  variant="micro"
                  color={colors.danger}
                  accessibilityLiveRegion="polite"
                >
                  {t("settings.preferences.saveFailed")}
                </AppText>
              ) : null}
            </Section>
          </>
        )}

        <Rule />

        <Section title="Automation">
          <RowList>
            <SettingsRow label="Rules" onPress={() => router.push("/(app)/rules")} />
            <SettingsRow
              label="Saved messages"
              onPress={() => router.push("/(app)/saved")}
            />
            <SettingsRow
              label="Scheduled messages"
              onPress={() => router.push("/(app)/scheduled")}
            />
            <SettingsRow
              label="Reminders"
              onPress={() => router.push("/(app)/reminders")}
            />
          </RowList>
        </Section>

        <Rule />

        <Section title="Backup">
          <AppText variant="micro" color={colors.moss}>
            Plaintext JSON, including deleted messages. Attachment bytes are left
            out and there is no import yet.
          </AppText>
          {exportError ? (
            <AppText
              variant="micro"
              color={colors.danger}
              accessibilityLiveRegion="polite"
            >
              {exportError}
            </AppText>
          ) : null}
          <Button
            variant="outline"
            onPress={() => void exportBackup()}
            loading={exporting}
          >
            {exporting ? "Preparing the backup…" : "Download backup"}
          </Button>
        </Section>

        <Rule />

        <Section title="This device">
          <View style={styles.preferenceGroup}>
            <AppText variant="label">{t("settings.language")}</AppText>
            <LanguagePicker />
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
            <RowList>
              <SettingsRow
                label="Check for updates"
                value={checkingUpdate ? "Checking…" : undefined}
                onPress={() => void checkUpdates()}
              />
              <SettingsRow
                label="Download page"
                onPress={() => void openDownloads()}
              />
            </RowList>
            <AppText variant="meta">
              {build > 0 ? `ppipac ${version} (build ${build})` : `ppipac ${version}`}
            </AppText>
            <AppText variant="meta">{otaStateLine(otaFacts())}</AppText>
            {updateError ? (
              <AppText
                variant="micro"
                color={isOfflineNotice(updateError) ? colors.moss : colors.danger}
              >
                {updateError}
              </AppText>
            ) : null}
          </View>

          {preferencesUnavailable ? null : renderPreferenceGroup("system")}
        </Section>

        <Rule />

        <Section title={t("settings.dangerTitle")}>
          <AppText variant="meta">
            {t("settings.dangerBody")}
          </AppText>
          <Button variant="danger" onPress={confirmSignOut} loading={busy}>
            {t("settings.logOut")}
          </Button>
        </Section>

        <Rule />

        <View style={styles.footer}>
          <AppText variant="micro" color={colors.moss}>
            ppipac {version} · mobile
          </AppText>
        </View>
      </ScrollView>

      <Sheet
        visible={quickSheetOpen}
        onClose={() => {
          if (quickBusy) return;
          setQuickSheetOpen(false);
        }}
      >
        <AppText variant="section">Quick PIN</AppText>
        <AppText variant="meta">
          4 to 12 digits. It seals the vault key on this device, so you do not
          type the account password after every lock. Choose a PIN you do not
          use for the phone itself.
        </AppText>
        <Field
          label="New quick PIN"
          value={quickPin}
          onChangeText={setQuickPin}
          secureTextEntry
          keyboardType="number-pad"
          maxLength={12}
          autoFocus
          editable={quickBusy === null}
        />
        <Field
          label="Confirm quick PIN"
          value={quickPinConfirm}
          onChangeText={setQuickPinConfirm}
          secureTextEntry
          keyboardType="number-pad"
          maxLength={12}
          editable={quickBusy === null}
          returnKeyType="done"
          onSubmitEditing={() => void saveQuickPin()}
          error={quickError}
        />
        <Button
          variant="signal"
          onPress={() => void saveQuickPin()}
          loading={quickBusy === "pin"}
        >
          Save quick PIN
        </Button>
        <TextButton
          color={colors.moss}
          disabled={quickBusy !== null}
          onPress={() => setQuickSheetOpen(false)}
        >
          Cancel
        </TextButton>
      </Sheet>

      <AppearancePickerSheet
        visible={appearanceOpen}
        onClose={() => setAppearanceOpen(false)}
      />

      <Sheet visible={paletteOpen} onClose={() => setPaletteOpen(false)}>
        <AppText variant="section">Colour palette</AppText>
        <AppText variant="micro" color={colors.moss}>
          The app restarts once to repaint every screen.
        </AppText>
        <View style={styles.paletteList}>
          {PALETTES.map((palette) => {
            const active = palette.id === paletteId;
            return (
              <Pressable
                key={palette.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${palette.name}. ${palette.note}`}
                onPress={() => {
                  setPaletteId(palette.id);
                  setPaletteOpen(false);
                  applyPalette(palette.id);
                }}
                style={({ pressed }) => [
                  styles.paletteOption,
                  active ? { borderColor: palette.colors.accent } : null,
                  pressed ? styles.pressed : null,
                ]}
              >
                <View style={styles.paletteSwatches} accessibilityElementsHidden>
                  {[
                    palette.colors.ground,
                    palette.colors.raised,
                    palette.colors.accent,
                    palette.colors.text,
                  ].map((swatch) => (
                    <View
                      key={swatch}
                      style={[styles.paletteSwatch, { backgroundColor: swatch }]}
                    />
                  ))}
                </View>
                <View style={styles.preferenceCopy}>
                  <AppText variant="body">{palette.name}</AppText>
                  <AppText variant="micro" color={colors.moss}>
                    {palette.note}
                  </AppText>
                </View>
                {active ? (
                  <AppText variant="micro" color={palette.colors.accent}>
                    Now
                  </AppText>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  section: { gap: 7 },
  sectionBody: { gap: 7 },
  preferenceGroup: { gap: 10, paddingTop: 4 },
  preference: { gap: 6 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    minHeight: layout.touch,
    paddingVertical: 4,
  },
  rowAside: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 8,
    flexShrink: 1,
  },
  rowValue: { color: colors.moss, textAlign: "right", flexShrink: 1 },
  hairline: { height: rules.line },
  paletteList: { gap: 6, paddingTop: 6 },
  paletteOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: colors.rule,
  },
  paletteSwatches: { flexDirection: "row", gap: 3 },
  paletteSwatch: { width: 12, height: 28, borderRadius: 2 },
  preferenceRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  preferenceCopy: { flex: 1, gap: 2 },
  preferenceLabelRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
  },
  stepperButton: {
    minWidth: 40,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.edge,
  },
  stepperInput: {
    minWidth: 64,
    minHeight: 40,
    textAlign: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    color: colors.ink,
    fontFamily: fonts.ui,
    fontSize: 15,
  },
  pressed: { opacity: 0.7 },
  dimmed: { opacity: 0.4 },
  username: { fontFamily: fonts.uiSemibold, fontSize: 18, lineHeight: 24 },
  footer: { gap: 4, paddingTop: 6 },
});
