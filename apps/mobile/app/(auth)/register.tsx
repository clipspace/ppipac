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
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

export default function RegisterScreen() {
  useThemeVersion();
  const auth = useAuth();
  const { t } = useI18n();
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
      setError(t("auth.usernameTooShort"));
      return;
    }
    if (password.length < 8) {
      setError(t("auth.passwordMinError"));
      return;
    }
    if (password !== confirm) {
      setError(t("auth.passwordsDontMatch"));
      return;
    }
    setBusy(true);
    try {
      // Ask first. Deriving the vault key costs a long, deliberate Argon2 run
      // on the device, so a name that cannot be registered must be refused
      // before that work starts.
      const check = await api.checkUsername({ username: username.trim() });
      if (!check.registration_open) {
        setError(t("auth.registrationClosedLede"));
        return;
      }
      if (!check.available) {
        setError(t("auth.usernameTaken"));
        return;
      }
      await auth.registerAccount({ username, password, mode });
    } catch (cause) {
      if (isApiError(cause) && cause.status === 409) {
        setError(t("auth.usernameTaken"));
      } else if (isApiError(cause) && cause.status === 403 && cause.code === "registration_closed") {
        setError(t("auth.registrationClosedLede"));
      } else if (isApiError(cause) && cause.status === 0) {
        setError(t("auth.serverUnreachableShort"));
      } else {
        setError(cause instanceof Error ? cause.message : t("auth.accountNotCreated"));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title={t("auth.createAccount")}
      lede={t("auth.registerLede")}
      aside={
        <View style={styles.inline}>
          <AppText variant="body" color={colors.moss}>
            {t("auth.alreadyHaveAccount")}
          </AppText>
          <TextButton onPress={() => router.replace("/(auth)/login")}>{t("auth.signIn")}</TextButton>
        </View>
      }
    >
      <Field
        label={t("auth.username")}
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
        label={t("auth.password")}
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoComplete="new-password"
        textContentType="newPassword"
        placeholder={t("auth.passwordPlaceholder")}
        editable={!busy}
        accessory={
          <TextButton
            onPress={() => setShowPassword((value) => !value)}
            color={colors.moss}
            accessibilityLabel={showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
          >
            {showPassword ? t("common.hide") : t("common.show")}
          </TextButton>
        }
      />
      <Field
        label={t("auth.confirmPassword")}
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
          {t("auth.storageHeading")}
        </AppText>
        <AppText variant="meta" color={colors.moss}>
          {mode === "encrypted"
            ? t("auth.registerEncryptedNote")
            : t("auth.registerPlainNote")}
        </AppText>
        <Segmented
          label={t("auth.storageModeLabel")}
          value={mode}
          onChange={(next) => {
            setMode(next);
            setError(null);
          }}
          options={[
            { value: "encrypted", label: t("auth.encrypted") },
            { value: "plain", label: t("auth.plain") },
          ]}
        />
      </View>

      {mode === "plain" ? (
        <Notice tone="warn">{t("auth.noEncryptionAtRest")}</Notice>
      ) : (
        <AppText variant="micro">{t("auth.noRecovery")}</AppText>
      )}

      {error ? <Notice tone="danger">{error}</Notice> : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        {t("auth.createAccount")}
      </Button>
      <AppText variant="micro">{t("auth.keyDerivedOnDevice")}</AppText>
    </AuthShell>
  );
}

const styles = createStyles(() => ({
  inline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  modeBlock: { gap: 10, marginTop: 4 },
  modeTitle: { marginTop: 4 },
  strength: { flexDirection: "row", alignItems: "center", gap: 10 },
  meter: { flexDirection: "row", gap: 3, flex: 1 },
  meterPart: { flex: 1, height: 4 },
}));
