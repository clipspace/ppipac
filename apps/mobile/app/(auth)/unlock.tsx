import { useRef, useState, type ComponentRef } from "react";
import { Alert, StyleSheet, TextInput, View } from "react-native";
import { VaultUnlockError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function UnlockScreen() {
  const auth = useAuth();
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hintVisible, setHintVisible] = useState(false);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const usesPassword = auth.kekSource === "password";
  const secretLabel = usesPassword ? "Account password" : "Vault PIN";

  async function submit() {
    if (busy) return;
    if (!pin) {
      setError(usesPassword ? "Enter your account password." : "Enter your vault PIN.");
      return;
    }
    setBusy(true);
    setError(null);
    setHintVisible(false);
    try {
      await auth.unlock(pin);
      setPin("");
    } catch (cause) {
      if (cause instanceof VaultUnlockError) {
        if (cause.code === "wrong_pin" || cause.code === "verifier_mismatch") {
          setError(
            usesPassword
              ? "That password did not unlock the vault. Try again."
              : "That PIN did not unlock the vault. Try again.",
          );
        } else {
          setError("This vault cannot be read on this device. Sign in again to restore it.");
        }
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "The server did not answer. Check the connection and try again.",
        );
      }
      setHintVisible(true);
    } finally {
      setBusy(false);
    }
  }

  function confirmSignOut() {
    Alert.alert(
      "Sign out instead?",
      "You will need your username and password to sign in again. The vault stays encrypted on the server.",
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
      <AppText variant="micro" color={colors.moss}>
        {usesPassword
          ? "Your account password never leaves this device. It derives the key that protects your messages, so unlocking takes a moment."
          : "Your PIN never leaves this device. It derives the key that protects your messages. Unlocking takes a moment because the key is derived here."}
      </AppText>

      <Field
        ref={inputRef}
        label={secretLabel}
        value={pin}
        onChangeText={setPin}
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

      {busy ? (
        <AppText variant="meta" color={colors.moss}>
          Deriving the key on this device. Argon2id takes a few seconds.
        </AppText>
      ) : hintVisible ? (
        <Notice tone="plain">
          Locking is the normal resting state. If{" "}
          {usesPassword ? "the password" : "the PIN"} keeps failing, sign out and sign in
          again to fetch the vault.
        </Notice>
      ) : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        Unlock
      </Button>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  aside: { gap: 6 },
  userRow: { gap: 2 },
});
