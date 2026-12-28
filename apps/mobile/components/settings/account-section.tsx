import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { DisplayNameField } from "@/components/settings/display-name-field";
import { SecretSheet } from "@/components/settings/secret-sheet";
import { useAuth } from "@/lib/auth";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  QUICK_PIN_PATTERN,
  deviceUnlock as readDeviceUnlock,
  type DeviceUnlock,
} from "@/lib/quick-unlock";
import { shownName, supportsDisplayName } from "@/lib/profile-name";
import type { SecretKind } from "@/lib/secret-change";
import { colors, fonts } from "@/lib/theme";

export function AccountSection() {
  const auth = useAuth();
  const { t } = useI18n();

  /** The native helper names the enrolled lock in English; map it to copy. */
  function deviceUnlockLabel(raw: string): string {
    switch (raw) {
      case "Fingerprint unlock":
        return t("settings.account.fingerprintUnlock");
      case "Face unlock":
        return t("settings.account.faceUnlock");
      case "Device PIN":
        return t("settings.account.devicePin");
      case "device unlock":
      case "Device unlock":
        return t("settings.account.deviceUnlock");
      default:
        return raw;
    }
  }
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [deviceUnlock, setDeviceUnlock] = useState<DeviceUnlock>({
    available: false,
    label: t("settings.account.deviceUnlock"),
  });
  const [quickSheetOpen, setQuickSheetOpen] = useState(false);
  const [secretKind, setSecretKind] = useState<SecretKind | null>(null);
  const [secretChanged, setSecretChanged] = useState(false);
  const [quickPin, setQuickPin] = useState("");
  const [quickPinConfirm, setQuickPinConfirm] = useState("");
  const [quickError, setQuickError] = useState<string | null>(null);
  const [quickBusy, setQuickBusy] = useState<
    "pin" | "bio" | "device" | null
  >(null);

  useEffect(() => {
    void readDeviceUnlock().then(setDeviceUnlock);
  }, []);

  const quick = auth.quickUnlock;
  const plain = auth.storageMode === "plain";

  function openQuickPinSheet() {
    setQuickError(null);
    setQuickPin("");
    setQuickPinConfirm("");
    setQuickSheetOpen(true);
  }

  async function saveQuickPin() {
    if (quickBusy) return;
    if (!QUICK_PIN_PATTERN.test(quickPin)) {
      setQuickError(t("settings.account.pinLengthError"));
      return;
    }
    if (quickPin !== quickPinConfirm) {
      setQuickError(t("settings.account.pinMismatch"));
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
        cause instanceof Error ? cause.message : t("settings.account.pinSaveFailed"),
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
          : t("settings.account.autoUnlockChangeFailed"),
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
        cause instanceof Error
          ? cause.message
          : t("settings.account.deviceUnlockSetupFailed"),
      );
    } finally {
      setQuickBusy(null);
    }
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

  /** One line under the quick-unlock rows; only says what is not obvious. */
  const quickStatus =
    quick === null
      ? t("settings.account.quickChecking")
      : quick.auto
        ? quick.device
          ? t("settings.account.quickSavedDevice")
          : t("settings.account.quickSavedAfterUnlock")
        : t("settings.account.quickPasswordEveryLock");

  return (
    <View style={styles.body}>
      <AppText variant="body" style={styles.username}>
        {auth.user ? shownName(auth.user) : "—"}
      </AppText>
      {auth.user && supportsDisplayName(auth.user) ? (
        <AppText variant="meta">
          {t("settings.account.loginName", { username: auth.user.username })}
        </AppText>
      ) : null}
      <AppText variant="meta">
        {auth.user?.created_at
          ? t("settings.account.created", {
              time: formatFullTimestamp(auth.user.created_at),
            })
          : t("settings.account.detailsUnavailable")}
      </AppText>
      {auth.user ? <DisplayNameField /> : null}

      <View style={styles.preferenceGroup}>
        <AppText variant="label">{t("auth.storageHeading")}</AppText>
        {plain ? (
          <>
            <AppText variant="body">{t("settings.value.plainStorage")}</AppText>
            <AppText variant="meta">
              {t("settings.account.plainWarning")}
            </AppText>
            <Notice tone="warn">
              {t("settings.account.plainNotice")}
            </Notice>
          </>
        ) : auth.status === "unlocked" ? (
          <RowList>
            <SettingsRow
              label={t("settings.account.lockNow")}
              onPress={() => void lockNow()}
            />
          </RowList>
        ) : (
          <AppText variant="body">
            {t("settings.account.lockedNote")}
          </AppText>
        )}
      </View>

      {plain || auth.status === "unlocked" ? (
        <View style={styles.preferenceGroup}>
          <AppText variant="label">{t("secret.title")}</AppText>
          <RowList>
            <SettingsRow
              label={t("secret.pwRow")}
              onPress={() => {
                setSecretChanged(false);
                setSecretKind("password");
              }}
            />
            {auth.kekSource === "pin" ? (
              <SettingsRow
                label={t("secret.pinRow")}
                onPress={() => {
                  setSecretChanged(false);
                  setSecretKind("pin");
                }}
              />
            ) : null}
          </RowList>
          {secretChanged ? (
            <AppText variant="micro" accessibilityLiveRegion="polite">
              {t("secret.done")}
            </AppText>
          ) : null}
        </View>
      ) : null}
      {secretKind ? (
        <SecretSheet
          kind={secretKind}
          onClose={() => setSecretKind(null)}
          onChanged={() => {
            setSecretKind(null);
            setSecretChanged(true);
          }}
        />
      ) : null}

      {auth.storageMode === "encrypted" ? (
        <View style={styles.preferenceGroup}>
          <AppText variant="label">{t("settings.account.quickUnlock")}</AppText>
          <AppText variant="micro" color={colors.moss}>
            {quickStatus}
          </AppText>
          <RowList>
            <SettingsRow
              label={t("settings.account.automaticUnlock")}
              value={
                quickBusy === "device"
                  ? t("settings.value.saving")
                  : quick === null
                    ? undefined
                    : quick.auto
                      ? t("settings.value.on")
                      : t("settings.value.off")
              }
              onPress={() => void toggleAutomaticUnlock()}
            />
            <SettingsRow
              label={t("settings.account.quickPin")}
              value={
                quick?.pin ? t("settings.value.on") : t("settings.value.off")
              }
              onPress={openQuickPinSheet}
            />
            {quick?.pin ? (
              <SettingsRow
                label={t("settings.account.turnOffQuickPin")}
                danger
                onPress={() => {
                  if (quickBusy) return;
                  setQuickError(null);
                  void auth.disableQuickUnlock("pin").catch((cause: unknown) => {
                    setQuickError(
                      cause instanceof Error
                        ? cause.message
                        : t("settings.account.removePinFailed"),
                    );
                  });
                }}
              />
            ) : null}
            {deviceUnlock.available ? (
              <SettingsRow
                label={deviceUnlockLabel(deviceUnlock.label)}
                value={
                  quickBusy === "bio"
                    ? t("settings.value.waiting")
                    : quick?.bio
                      ? t("settings.value.on")
                      : t("settings.value.off")
                }
                onPress={() => void toggleDeviceUnlock()}
              />
            ) : null}
          </RowList>
          {deviceUnlock.available ? null : (
            <AppText variant="micro" color={colors.moss}>
              {t("settings.account.deviceUnlockHint")}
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

      <Sheet
        visible={quickSheetOpen}
        onClose={() => {
          if (quickBusy) return;
          setQuickSheetOpen(false);
        }}
      >
        <AppText variant="section">{t("settings.account.quickPin")}</AppText>
        <AppText variant="meta">
          {t("settings.account.quickPinSheetBody")}
        </AppText>
        <Field
          label={t("settings.account.newQuickPin")}
          value={quickPin}
          onChangeText={setQuickPin}
          secureTextEntry
          keyboardType="number-pad"
          maxLength={12}
          autoFocus
          editable={quickBusy === null}
        />
        <Field
          label={t("settings.account.confirmQuickPin")}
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
          {t("settings.account.saveQuickPin")}
        </Button>
        <TextButton
          color={colors.moss}
          disabled={quickBusy !== null}
          onPress={() => setQuickSheetOpen(false)}
        >
          {t("common.cancel")}
        </TextButton>
      </Sheet>
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  preferenceGroup: { gap: 10, paddingTop: 4 },
  username: { fontFamily: fonts.uiSemibold, fontSize: 18, lineHeight: 24 },
});
