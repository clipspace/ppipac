import { useMemo, useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { isApiError, pinStrength } from "@ppipac/client-core";
import type { StorageMode } from "@ppipac/contracts";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field, Segmented } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function RegisterScreen() {
  const auth = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [mode, setMode] = useState<StorageMode>("encrypted");
  const [pin, setPin] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const strength = useMemo(() => pinStrength(pin), [pin]);

  async function submit() {
    if (busy) return;
    setError(null);
    if (username.trim().length < 3) {
      setError("Choose a username with at least 3 characters.");
      return;
    }
    if (password.length < 8) {
      setError("Use a password with at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The passwords do not match.");
      return;
    }
    if (mode === "encrypted") {
      if (pin.length < 6) {
        setError("The vault PIN needs at least 6 characters.");
        return;
      }
      if (pin !== pinConfirm) {
        setError("The vault PINs do not match.");
        return;
      }
    }

    setBusy(true);
    try {
      await auth.registerAccount({
        username,
        password,
        mode,
        ...(mode === "encrypted" ? { pin } : {}),
      });
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) {
        setError("That username is already taken on this server.");
      } else if (isApiError(cause) && cause.status === 0) {
        setError("The server cannot be reached. Check the address and try again.");
      } else {
        setError(cause instanceof Error ? cause.message : "The account was not created.");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create an account"
      lede="This account lives only on your ppipac server. The password protects the session; the vault PIN protects stored messages."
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
        placeholder="At least 8 characters"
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
            ? "Messages are encrypted at rest on your server. You unlock them with a vault PIN after every launch. The server can read messages while the vault is unlocked."
            : "Messages are stored without encryption. Anyone who can read the server files can read them. You can still sign in with a password, but there is no vault PIN."}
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

      {mode === "encrypted" ? (
        <>
          <Field
            label="Vault PIN"
            value={pin}
            onChangeText={setPin}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            placeholder="At least 6 characters"
            editable={!busy}
            hint="Words are stronger than four digits. The PIN never leaves this device."
          />
          <View style={styles.strength} accessibilityLabel={`PIN strength: ${strength.label}`}>
            <View style={styles.meter}>
              {[1, 2, 3, 4].map((level) => (
                <View
                  key={level}
                  style={[
                    styles.meterPart,
                    {
                      backgroundColor:
                        strength.score >= level ? colors.signal : colors.rule,
                    },
                  ]}
                />
              ))}
            </View>
            <AppText variant="micro">{strength.label}</AppText>
          </View>
          <Field
            label="Confirm vault PIN"
            value={pinConfirm}
            onChangeText={setPinConfirm}
            secureTextEntry
            autoCapitalize="none"
            autoComplete="new-password"
            textContentType="newPassword"
            editable={!busy}
          />
        </>
      ) : (
        <Notice tone="warn">
          Plain mode is a deliberate choice. Messages are unencrypted on disk; the vault
          lock does not protect them.
        </Notice>
      )}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        Create account
      </Button>
      <AppText variant="micro">
        Registration happens on this device. The PIN derives the key; the server stores
        the wrapped key, never the PIN.
      </AppText>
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
