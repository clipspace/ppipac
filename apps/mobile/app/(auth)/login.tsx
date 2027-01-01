import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import { isApiError } from "@ppipac/client-core";

import { AuthShell } from "@/components/auth-shell";
import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { ProgressBar } from "@/components/ui/progress-bar";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { pendingShareNotice } from "@/lib/share-intent";
import { useShareIntentValue } from "@/lib/share-intent-native";
import {
  signInErrorDetails,
  signInStepProgress,
  type SignInStep,
} from "@/lib/sign-in";
import { isLegacyStorageError } from "@/lib/storage-mode";
import { colors } from "@/lib/theme";

export default function LoginScreen() {
  const auth = useAuth();
  const { t } = useI18n();
  const router = useRouter();
  const shareIntent = useShareIntentValue();
  const shareNotice = shareIntent.hasShareIntent
    ? pendingShareNotice(auth.status)
    : null;
  const [username, setUsername] = useState(auth.user?.username ?? "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [details, setDetails] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [step, setStep] = useState<SignInStep | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (busy) return;
    if (!username.trim() || !password) {
      setError(t("auth.missingCredentials"));
      return;
    }
    setBusy(true);
    setError(null);
    setDetails(null);
    setDetailsOpen(false);
    setStep("signing_in");
    try {
      await auth.signIn(username, password, setStep);
    } catch (cause) {
      if (isApiError(cause) && cause.status === 401) {
        setError(t("auth.badCredentials"));
      } else if (isApiError(cause) && cause.status === 409) {
        setError(t("auth.accountUnavailable"));
      } else if (isLegacyStorageError(cause)) {
        setError(t("auth.plainMigrationRequired"));
      } else {
        setError(
          cause instanceof Error
            ? cause.message
            : t("auth.serverNoAnswer"),
        );
      }
      setDetails(signInErrorDetails(cause));
    } finally {
      setBusy(false);
      setStep(null);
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
      {shareNotice ? <Notice tone="plain">{shareNotice}</Notice> : null}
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
        placeholder={t("auth.yourPassword")}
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
      {details ? (
        <View style={styles.details}>
          <TextButton
            onPress={() => setDetailsOpen((open) => !open)}
            color={colors.moss}
            accessibilityLabel={
              detailsOpen ? t("auth.hideDetails") : t("auth.showDetails")
            }
          >
            {detailsOpen ? t("auth.hideDetails") : t("auth.details")}
          </TextButton>
          {detailsOpen ? (
            <AppText variant="micro" selectable>
              {details}
            </AppText>
          ) : null}
        </View>
      ) : null}

      <Button variant="signal" onPress={() => void submit()} loading={busy}>
        {busy ? t("auth.signingIn") : t("auth.signIn")}
      </Button>
      {busy ? (
        <View style={styles.progress}>
          <AppText variant="meta" color={colors.moss}>
            {step === "opening_vault"
              ? t("auth.stepOpeningVault")
              : step === "unlocking_server"
                ? t("auth.stepUnlockingServer")
                : t("auth.stepSigningIn")}
          </AppText>
          <ProgressBar value={signInStepProgress(step)} height={3} live />
        </View>
      ) : null}
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  aside: { gap: 4 },
  inline: { flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" },
  details: { gap: 2, marginTop: -12 },
  progress: { gap: 6 },
});
