import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { isApiError } from "@ppipac/client-core";
import type { StorageMode } from "@ppipac/contracts";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function RegisterScreen() {
  const auth = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    setError(null);
    if (username.trim().length < 3) {
      setError("Username: at least 3 characters.");
      return;
    }
    if (password.length < 8) {
      setError("Password: at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      // Ask first. Deriving the vault key costs a long, deliberate Argon2 run
      // on the device, so a name that cannot be registered must be refused
      // before that work starts.
      const check = await api.checkUsername({ username: username.trim() });
      if (!check.registration_open) {
        setError("This server is not taking new accounts.");
        return;
      }
      if (!check.available) {
        setError("Username taken.");
        return;
      }
      await auth.registerAccount({ username, password, mode });
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) {
        setError("Username taken.");
      } else if (isApiError(cause) && cause.status === 403 && cause.code === "registration_closed") {
        setError("This server is not taking new accounts.");
      } else if (isApiError(cause) && cause.status === 0) {
        setError("Server unreachable.");
      } else {
        setError(cause instanceof Error ? cause.message : "Account not created.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create account"
      lede="One password for sign-in and the vault."
      aside={
        <View style={styles.inline}>
          <AppText variant="body" color={colors.moss}>
            Already have one?
          </AppText>
          <TextButton onPress={() => router.replace("/(auth)/login")}>Sign in</TextButton>
        </View>
      }
    >
      <Field
        label="Username"
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username-new"
        textContentType="username"
        placeholder="alice"
        editable={!busy}
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        placeholder="8+ characters"
        editable={!busy}
        accessory={
          <TextButton
            onPress={() => setShowPassword((value) => !value)}
            color={colors.moss}
            accessibilityLabel={showPassword ? "Hide password" : "Show password"}
          >
            {showPassword ? "Hide" : "Show"}
          </TextButton>
        }
      />
      <Field
        label="Confirm password"
        value={confirm}
        onChangeText={setConfirm}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        editable={!busy}
      />

      <View style={styles.modeBlock}>
        <Rule />
        <AppText variant="body" style={styles.modeTitle}>
          Storage
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {mode === "encrypted"
            ? "Encrypted on your server. The password unlocks it."
            : "Unencrypted. Anyone with the server files can read it."}
        </AppText>
        <Segmented
          label="Storage mode"
          value={mode}
          onChange={(next) => {
            setMode(next);
            setError(null);
          }}
          options={[
            { value: "encrypted", label: "Encrypted" },
            { value: "plain", label: "Plain" },
          ]}
        />
      </View>

      {mode === "plain" ? (
        <Notice tone="warn">No encryption at rest.</Notice>
      ) : (
        <AppText variant="micro">No recovery if the password is lost.</AppText>
      )}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        Create account
      </Button>
      <AppText variant="micro">The key is derived on this device.</AppText>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  inline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  modeBlock: { gap: 10, marginTop: 4 },
  modeTitle: { marginTop: 4 },
  strength: { flexDirection: "row", alignItems: "center", gap: 10 },
  meter: { flexDirection: "row", gap: 3, flex: 1 },
  meterPart: { flex: 1, height: 4 },
});
