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
import { useI18n } from "@/lib/i18n";
import { colors } from "@/lib/theme";

export default function LoginScreen() {
  const auth = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const [username, setUsername] = useState(auth.user?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    if (!username.trim() || !password) {
      setError(t("auth.missingCredentials"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await auth.signIn(username, password);
    } catch (cause) {
      if (isApiError(cause) && cause.status === 401) {
        setError(t("auth.badCredentials"));
      } else if (isApiError(cause) && cause.status === 409) {
        setError(t("auth.accountUnavailable"));
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : t("auth.serverNoAnswer"),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title={t("auth.signIn")}
      lede={t("auth.signInLede")}
      aside={
        <View style={styles.aside}>
          <View style={styles.inline}>
            <AppText variant="body" color={colors.moss}>
              {t("auth.newHere")}
            </AppText>
            <TextButton onPress={() => router.push("/(auth)/register")}>
              {t("auth.createAccount")}
            </TextButton>
          </View>
          <TextButton
            onPress={() => router.push("/setup")}
            color={colors.moss}
            accessibilityLabel={t("auth.changeServer")}
          >
            {t("auth.changeServer")}
          </TextButton>
        </View>
      }
    >
      <Field
        label={t("auth.username")}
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
        label={t("auth.password")}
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
            accessibilityLabel={
              showPassword ? t("common.hide") : t("common.show")
            }
          >
            {showPassword ? t("common.hide") : t("common.show")}
          </TextButton>
        }
      />

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        {busy ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      {busy ? (
        <AppText variant="meta" color={colors.moss}>
          The vault key is derived on this device. After this, the phone opens
          without asking.
        </AppText>
      ) : null}
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  aside: { gap: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
});
