import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";
import { VaultUnlockError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { useDialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icons";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { getConnectivity } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { offlineCopy } from "@/lib/offline";
import {
  QuickUnlockError,
  deviceUnlock,
  QUICK_PIN_PATTERN,
} from "@/lib/quick-unlock";
import { colors } from "@/lib/theme";
import { useOffline } from "@/lib/use-offline";

type Mode = "quick" | "vault";

export default function UnlockScreen() {
  const auth = useAuth();
  const dialog = useDialog();
  const { offline } = useOffline();
  const [secret, setSecret] = useState("");
  const [mode, setMode] = useState<Mode>("vault");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [bioBusy, setBioBusy] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const [deviceLabel, setDeviceLabel] = useState("Device unlock");
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);

  const quick = auth.quickUnlock;
  const quickReady = Boolean(quick?.pin || quick?.bio);
  const usesPassword = auth.kekSource === "password";

  useEffect(() => {
    void deviceUnlock().then((result) => {
      if (result.available) setDeviceLabel(result.label);
    });
  }, []);

  // Prefer the saved device unlock, but never hide the vault secret entirely.
  useEffect(() => {
    if (quick?.pin || quick?.bio) setMode("quick");
    else if (mode === "quick") setMode("vault");
  }, [quick?.pin, quick?.bio, mode]);

  // Ask the OS for the fingerprint as soon as the unlock screen is up. The
  // prompt is deliberately one-shot: backing out must leave the PIN form
  // usable instead of popping the sensor again on every render.
  const autoPrompted = useRef(false);
  useEffect(() => {
    if (offline || autoPrompted.current || mode !== "quick" || !quick?.bio) return;
    autoPrompted.current = true;
    const timer = setTimeout(() => void unlockWithDevice(), 450);
    return () => clearTimeout(timer);
    // `unlockWithDevice` reads the latest auth state and is stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, quick?.bio, offline]);

  const inQuickMode = mode === "quick" && quickReady;
  const secretLabel = inQuickMode
    ? "Quick PIN"
    : usesPassword
      ? "Account password"
      : "Vault PIN";

  async function submit() {
    if (busy) return;
    if (getConnectivity().state === "offline") {
      setError(offlineCopy("unlock"));
      return;
    }
    if (!secret) {
      setError(
        inQuickMode
          ? "Enter PIN."
          : usesPassword
            ? "Enter password."
            : "Enter PIN.",
      );
      return;
    }
    if (inQuickMode && !QUICK_PIN_PATTERN.test(secret)) {
      setError("4–12 digits.");
      return;
    }

    setBusy(true);
    setError(null);
    setHintVisible(false);
    try {
      if (inQuickMode) await auth.unlockWithQuickPin(secret);
      else await auth.unlock(secret);
      setSecret("");
    } catch (cause) {
      setError(describeUnlockError(cause, inQuickMode, usesPassword));
      setHintVisible(true);
    } finally {
      setBusy(false);
    }
  }

  async function unlockWithDevice() {
    if (bioBusy || busy) return;
    if (getConnectivity().state === "offline") {
      setError(offlineCopy("unlock"));
      return;
    }
    setBioBusy(true);
    setError(null);
    setHintVisible(false);
    try {
      await auth.unlockWithQuickBio();
      setSecret("");
    } catch (cause) {
      if (cause instanceof QuickUnlockError && cause.code === "canceled") {
        // Backing out of the OS prompt is not an error worth a red line.
        return;
      }
      setError(describeUnlockError(cause, true, usesPassword));
      setHintVisible(true);
    } finally {
      setBioBusy(false);
    }
  }

  function confirmSignOut() {
    dialog.show({
      title: "Sign out?",
      message: "You need your username and password again. The vault stays encrypted.",
      actions: [
        { label: "Stay", cancel: true },
        {
          label: "Sign out",
          destructive: true,
          onPress: () => void auth.logout(),
        },
      ],
    });
  }

  return (
    <AuthShell
      title={
        inQuickMode
          ? quick?.bio
            ? "Unlock"
            : "Enter quick PIN"
          : usesPassword
            ? "Enter password"
            : "Enter vault PIN"
      }
      letterhead={false}
      aside={
        <View style={styles.aside}>
          <View style={styles.userRow}>
            <AppText variant="body">{auth.user?.username ?? "Your account"}</AppText>
            <AppText variant="micro">
              {auth.storageMode === "encrypted" ? "Encrypted" : "Plain"}
            </AppText>
          </View>
          <TextButton onPress={confirmSignOut} color={colors.moss}>
            Sign out instead
          </TextButton>
        </View>
      }
    >
      {inQuickMode ? (
        <AppText variant="meta" color={colors.moss}>
          {quick?.bio && quick?.pin
            ? "Fingerprint, face or device PIN — or the quick PIN."
            : quick?.bio
              ? "Uses this device's lock screen."
              : "PIN unlocks the key saved on this device."}
        </AppText>
      ) : (
        <AppText variant="micro" color={colors.moss}>
          {usesPassword
            ? quick?.auto
              ? "The key is derived on this device, then kept here so launches skip this screen. The password still recovers the vault."
              : "The key is derived on this device."
            : "The key is derived on this device."}
        </AppText>
      )}

      {inQuickMode && quick?.bio ? (
        <Pressable
          onPress={() => void unlockWithDevice()}
          disabled={busy || bioBusy || offline}
          accessibilityRole="button"
          accessibilityLabel={`Unlock with ${deviceLabel.toLowerCase()}`}
          accessibilityHint="Opens this device's fingerprint or face prompt"
          style={({ pressed }) => [
            styles.bio,
            pressed ? { opacity: 0.72 } : null,
            busy || bioBusy || offline ? { opacity: 0.6 } : null,
          ]}
        >
          <View style={styles.bioRing}>
            <Icon name="fingerprint" size={46} color={colors.signal} strokeWidth={1.4} />
          </View>
          <AppText variant="meta" color={colors.moss}>
            {bioBusy ? "Waiting for device…" : "Tap the fingerprint to unlock"}
          </AppText>
        </Pressable>
      ) : null}

      {inQuickMode && quick?.bio && !quick?.pin && error ? (
        <AppText
          variant="micro"
          color={colors.danger}
          accessibilityLiveRegion="polite"
        >
          {error}
        </AppText>
      ) : null}

      {inQuickMode && quick?.pin ? (
        <>
          <Field
            ref={inputRef}
            label={secretLabel}
            value={secret}
            onChangeText={setSecret}
            secureTextEntry
            keyboardType="number-pad"
            autoFocus={!quick?.bio}
            maxLength={12}
            autoComplete="off"
            textContentType="none"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            editable={!busy && !bioBusy && !offline}
            error={error}
          />
          <Button
            variant={quick?.bio ? "outline" : "signal"}
            onPress={() => void submit()}
            loading={busy}
            disabled={bioBusy || offline}
          >
            Unlock with PIN
          </Button>
          {typeof quick?.attemptsLeft === "number" && quick.attemptsLeft < 5 ? (
            <AppText variant="micro" color={colors.signal}>
              {quick.attemptsLeft === 1
                ? "1 try left, then the PIN resets."
                : `${quick.attemptsLeft} tries left, then the PIN resets.`}
            </AppText>
          ) : null}
        </>
      ) : null}

      {!inQuickMode ? (
        <Field
          ref={inputRef}
          label={secretLabel}
          value={secret}
          onChangeText={setSecret}
          secureTextEntry
          autoFocus
          autoCapitalize="none"
          autoComplete="current-password"
          textContentType="password"
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
          editable={!busy && !offline}
          error={error}
        />
      ) : null}

      {!inQuickMode ? (
        <Button
          variant="signal"
          onPress={() => void submit()}
          loading={busy}
          disabled={offline}
        >
          Unlock
        </Button>
      ) : null}

      {offline ? (
        <Notice tone="plain">{offlineCopy("unlock")}</Notice>
      ) : busy ? (
        <AppText variant="meta" color={colors.moss}>
          Unlocking…
        </AppText>
      ) : hintVisible && error ? (
        <Notice tone="plain">
          Locking is normal. If it keeps failing, sign out and sign in again.
        </Notice>
      ) : null}

      {quickReady ? (
        <TextButton
          onPress={() => {
            setMode(inQuickMode ? "vault" : "quick");
            setSecret("");
            setError(null);
            setHintVisible(false);
          }}
          color={colors.moss}
        >
          {inQuickMode
            ? usesPassword
              ? "Use account password instead"
              : "Use vault PIN instead"
            : "Use quick unlock"}
        </TextButton>
      ) : null}
    </AuthShell>
  );
}

function describeUnlockError(
  cause: unknown,
  quickMode: boolean,
  usesPassword: boolean,
): string {
  if (cause instanceof QuickUnlockError) {
    if (cause.code === "wiped") return cause.message;
    if (cause.code === "stale") return cause.message;
    if (cause.code === "missing") return cause.message;
    if (cause.code === "wrong_pin") {
      return cause.attemptsLeft === null || cause.attemptsLeft === undefined
        ? "Wrong PIN."
        : `Wrong PIN. ${cause.attemptsLeft} ${
            cause.attemptsLeft === 1 ? "try" : "tries"
          } left.`;
    }
    return cause.message;
  }
  if (cause instanceof VaultUnlockError) {
    if (cause.code === "wrong_pin" || cause.code === "verifier_mismatch") {
      return quickMode
        ? "Wrong PIN."
        : usesPassword
          ? "Wrong password."
          : "Wrong PIN.";
    }
    return "Vault unreadable. Sign in again.";
  }
  return cause instanceof Error
    ? cause.message
    : "Server did not answer.";
}

const styles = StyleSheet.create({
  aside: { gap: 6 },
  userRow: { gap: 2 },
  bio: {
    alignItems: "center",
    gap: 10,
    paddingVertical: 10,
  },
  bioRing: {
    width: 84,
    height: 84,
    borderRadius: 42,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.signal,
    backgroundColor: colors.highlight,
  },
});
