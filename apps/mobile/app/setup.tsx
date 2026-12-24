//Co-created by ai DeepSeek V4.1 Flash 1017
import { useState } from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { KeyboardAvoider } from "@/components/ui/keyboard-avoiding";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { Rule } from "@/components/ui/rule";
import { api, describeError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useI18n } from "@/lib/i18n";
import { DEFAULT_SERVER_URL, normalizeServerUrl } from "@/lib/settings";
import { pendingShareNotice } from "@/lib/share-intent";
import { useShareIntentValue } from "@/lib/share-intent-native";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";

type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok"; version: string }
  | { kind: "error"; message: string };

export default function SetupScreen() {
  useThemeVersion();
  const auth = useAuth();
  const router = useRouter();
  const { t } = useI18n();
  const [url, setUrl] = useState(auth.serverUrl ?? DEFAULT_SERVER_URL);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  /** Android IME height; see lib/use-keyboard.ts. */
  const keyboardInset = useKeyboardInset();
  const shareIntent = useShareIntentValue();
  const shareNotice = shareIntent.hasShareIntent
    ? pendingShareNotice(auth.status)
    : null;

  function normalized(): string | null {
    try {
      return normalizeServerUrl(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("setup.invalid"));
      return null;
    }
  }

  async function testConnection() {
    setError(null);
    const target = normalized();
    if (!target) return;
    setTest({ kind: "testing" });
    try {
      const health = await api.health(target);
      setTest({ kind: "ok", version: health.version });
    } catch (cause) {
      setTest({ kind: "error", message: describeError(cause) });
    }
  }

  async function save() {
    if (saving) return;
    setError(null);
    const target = normalized();
    if (!target) return;
    if (auth.serverUrl === target) {
      if (router.canGoBack()) router.back();
      else router.replace("/(auth)/login");
      return;
    }
    setSaving(true);
    try {
      await auth.changeServer(target);
      router.replace("/(auth)/login");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("setup.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <KeyboardAvoider
        style={[
          styles.flex,
          Platform.OS === "android" && keyboardInset > 0
            ? { paddingBottom: keyboardInset }
            : null,
        ]}
        behavior="padding"
      >
        <ScrollView
          contentContainerStyle={[
            styles.content,
            Platform.OS === "android" && keyboardInset > 0
              ? { paddingBottom: 30 + keyboardInset }
              : null,
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View>
            <View style={styles.headRow}>
              <AppText variant="display" style={styles.wordmark}>
                ppipac
              </AppText>
              {auth.serverUrl ? (
                <TextButton onPress={() => router.back()} color={colors.moss}>
                  {t("common.back")}
                </TextButton>
              ) : null}
            </View>
            <AppText variant="statement" style={styles.statement}>
              {t("setup.lede")}
            </AppText>
          </View>

          <View style={styles.form}>
            <Rule />
            <View style={styles.formInner}>
              <AppText variant="title">{t("setup.server")}</AppText>
              <AppText variant="body" color={colors.moss}>
                {t("setup.serverHint")}
              </AppText>
              {shareNotice ? <Notice tone="plain">{shareNotice}</Notice> : null}

              <Field
                label={t("setup.address")}
                value={url}
                onChangeText={(next) => {
                  setUrl(next);
                  setTest({ kind: "idle" });
                  setError(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder={DEFAULT_SERVER_URL}
                editable={!saving}
              />

              <View style={styles.actions}>
                <Button
                  variant="signal"
                  onPress={() => void save()}
                  loading={saving}
                  disabled={test.kind === "testing"}
                >
                  {t("setup.continue")}
                </Button>
                <Button
                  variant="outline"
                  onPress={() => void testConnection()}
                  loading={test.kind === "testing"}
                >
                  {t("setup.test")}
                </Button>
              </View>

              {test.kind === "ok" ? (
                <Notice tone="plain">
                  {t("setup.reachable", { version: test.version })}
                </Notice>
              ) : test.kind === "error" ? (
                <Notice tone="danger">{test.message}</Notice>
              ) : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}

              {auth.user ? (
                <Notice tone="warn">
                  {t("setup.switchWarning", { username: auth.user.username })}
                </Notice>
              ) : null}
            </View>
          </View>

          <View style={styles.footer}>
            <TextButton
              onPress={() => setAdvanced((value) => !value)}
              color={colors.moss}
            >
              {advanced ? t("setup.hideAdvanced") : t("setup.advanced")}
            </TextButton>
            {advanced ? (
              <View style={styles.advanced}>
                <AppText variant="micro" color={colors.moss}>
                  {t("setup.advancedHint")}
                </AppText>
                <AppText variant="micro" color={colors.moss}>
                  {t("setup.emulatorHint")}
                </AppText>
              </View>
            ) : null}
            <AppText variant="micro" color={colors.moss}>
              {t("setup.footer")}
            </AppText>
          </View>
        </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

const styles = createStyles(() => ({
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 30,
    gap: 30,
  },
  headRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  statement: { marginTop: 14, maxWidth: 300 },
  form: { gap: 20 },
  formInner: { gap: 16, marginTop: 6 },
  actions: { gap: 10, marginTop: 4 },
  footer: { gap: 8 },
  advanced: { gap: 8, marginTop: 2 },
}));
