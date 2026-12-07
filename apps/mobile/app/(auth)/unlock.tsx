import { useEffect, useRef, useState, type ComponentRef } from "react";
import { Alert, StyleSheet, TextInput, View } from "react-native";
import { VaultUnlockError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { useAuth } from "@/lib/auth";
import {
  QuickUnlockError,
  deviceUnlock,
  QUICK_PIN_PATTERN,
} from "@/lib/quick-unlock";
import { colors } from "@/lib/theme";

type Mode = "quick" | "vault";

export default function UnlockScreen() {
  const auth = useAuth();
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

  const inQuickMode = mode === "quick" && quickReady;
  const secretLabel = inQuickMode
    ? "Quick PIN"
    : usesPassword
      ? "Account password"
      : "Vault PIN";

  async function submit() {
    if (busy) return;
    if (!secret) {
      setError(
        inQuickMode
          ? "Enter your quick PIN."
          : usesPassword
            ? "Enter your account password."
            : "Enter your vault PIN.",
      );
      return;
    }
    if (inQuickMode && !QUICK_PIN_PATTERN.test(secret)) {
      setError("The quick PIN is 6 to 12 digits.");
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
    Alert.alert(
      "Sign out instead?",
      "You will need your username and password to sign in again. The vault stays encrypted on the server, and any PIN or fingerprint saved on this device is forgotten.",
      [
        { text: "Stay", style: "cancel" },
        {
          text: "Sign out",
          style: "destructive",
          onPress: () => void auth.logout(),
        },
      ],
    );
  }

  return (
    <AuthShell
      title="Locked"
      lede="Unlock to read and send messages."
      letterhead={false}
      aside={
        <View style={styles.aside}>
          <View style={styles.userRow}>
            <AppText variant="body">{auth.user?.username ?? "Your account"}</AppText>
            <AppText variant="micro">
              {auth.storageMode === "encrypted" ? "Encrypted at rest" : "Plain storage"}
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
            ? "Use your fingerprint, face or device PIN, or the quick PIN you set in ppipac."
            : quick?.bio
              ? "The vault key is held by this device's lock screen. Nothing is sent to the server until you unlock."
              : "A short PIN opens the vault key that is already saved on this device. The account password still works and is never stored."}
        </AppText>
      ) : (
        <AppText variant="micro" color={colors.moss}>
          {usesPassword
            ? "Your account password never leaves this device. It derives the key that protects your messages, so unlocking takes a moment."
            : "Your PIN never leaves this device. It derives the key that protects your messages. Unlocking takes a moment because the key is derived here."}
        </AppText>
      )}

      {inQuickMode && quick?.bio ? (
        <Button
          variant="signal"
          onPress={() => void unlockWithDevice()}
          loading={bioBusy}
          disabled={busy}
        >
          Unlock with {deviceLabel.toLowerCase()}
        </Button>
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
            editable={!busy && !bioBusy}
            error={error}
          />
          <Button
            variant={quick?.bio ? "outline" : "signal"}
            onPress={() => void submit()}
            loading={busy}
            disabled={bioBusy}
          >
            Unlock with PIN
          </Button>
          {typeof quick?.attemptsLeft === "number" && quick.attemptsLeft < 5 ? (
            <AppText variant="micro" color={colors.signal}>
              {quick.attemptsLeft === 1
                ? "One more wrong try removes the quick PIN."
                : `${quick.attemptsLeft} tries left before the quick PIN is removed.`}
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
          editable={!busy}
          error={error}
        />
      ) : null}

      {!inQuickMode ? (
        <Button variant="signal" onPress={() => void submit()} loading={busy}>
          Unlock
        </Button>
      ) : null}

      {busy ? (
        <AppText variant="meta" color={colors.moss}>
          Deriving the key on this device. Argon2id takes a few seconds.
        </AppText>
      ) : hintVisible && error ? (
        <Notice tone="plain">
          Locking is the normal resting state. If{" "}
          {inQuickMode ? "the quick PIN" : usesPassword ? "the password" : "the PIN"} keeps
          failing, switch to the account password or sign out and sign in again to fetch
          the vault.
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
        ? "That quick PIN is not right."
        : `That quick PIN is not right. ${cause.attemptsLeft} ${
            cause.attemptsLeft === 1 ? "try" : "tries"
          } left.`;
    }
    return cause.message;
  }
  if (cause instanceof VaultUnlockError) {
    if (cause.code === "wrong_pin" || cause.code === "verifier_mismatch") {
      return quickMode
        ? "That quick PIN did not unlock the vault. Try again."
        : usesPassword
          ? "That password did not unlock the vault. Try again."
          : "That PIN did not unlock the vault. Try again.";
    }
    return "This vault cannot be read on this device. Sign in again to restore it.";
  }
  return cause instanceof Error
    ? cause.message
    : "The server did not answer. Check the connection and try again.";
}

const styles = StyleSheet.create({
  aside: { gap: 6 },
  userRow: { gap: 2 },
});
