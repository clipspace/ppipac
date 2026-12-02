import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { isApiError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { useAuth } from "@/lib/auth";
import { colors } from "@/lib/theme";

export default function LoginScreen() {
  const auth = useAuth();
  const router = useRouter();
  const [username, setUsername] = useState(auth.user?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(username, password);
    } catch (cause) {
      if (isApiError(cause) && cause.status === 401) {
        setError("That username and password did not match.");
      } else if (isApiError(cause) && cause.status === 409) {
        setError("That account cannot be opened right now.");
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : "The server did not answer. Check the address and try again.",
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Sign in"
      lede="Use the account on your ppipac server. Nothing is sent anywhere else."
      aside={
        <View style={styles.aside}>
          <View style={styles.inline}>
            <AppText variant="body" color={colors.moss}>
              New here?
            </AppText>
            <TextButton onPress={() => router.push("/(auth)/register")}>
              Create an account
            </TextButton>
          </View>
          <TextButton
            onPress={() => router.push("/setup")}
            color={colors.moss}
            accessibilityLabel="Change server address"
          >
            Change server address
          </TextButton>
        </View>
      }
    >
      <Field
        label="Username"
        value={username}
        onChangeText={setUsername}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="username"
        textContentType="username"
        returnKeyType="next"
        placeholder="alice"
        editable={!busy}
      />
      <Field
        label="Password"
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="current-password"
        textContentType="password"
        returnKeyType="go"
        onSubmitEditing={() => void submit()}
        placeholder="Your password"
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

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        Sign in
      </Button>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  aside: { gap: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
});
