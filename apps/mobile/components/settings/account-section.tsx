import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { RowList, SettingsRow } from "@/components/ui/settings-row";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { useAuth } from "@/lib/auth";
import { formatFullTimestamp } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  QUICK_PIN_PATTERN,
  deviceUnlock as readDeviceUnlock,
  type DeviceUnlock,
} from "@/lib/quick-unlock";
import { colors, fonts } from "@/lib/theme";

export function AccountSection() {
  const auth = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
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
      ? "Checking this device…"
      : quick.auto
        ? quick.device
          ? "The vault key is saved on this device."
          : "The vault key is saved after your next unlock."
        : "The account password is needed after every lock.";

  return (
    <View style={styles.body}>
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
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: 7 },
  preferenceGroup: { gap: 10, paddingTop: 4 },
  username: { fontFamily: fonts.uiSemibold, fontSize: 18, lineHeight: 24 },
});
