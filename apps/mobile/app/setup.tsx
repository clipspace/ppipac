import { useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Screen } from "@/components/ui/screen";
import { Rule } from "@/components/ui/rule";
import { api, describeError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { DEFAULT_SERVER_URL, normalizeServerUrl } from "@/lib/settings";
import { colors } from "@/lib/theme";

type TestState =
  | { kind: "idle" }
  | { kind: "testing" }
  | { kind: "ok"; version: string }
  | { kind: "error"; message: string };

export default function SetupScreen() {
  const auth = useAuth();
  const router = useRouter();
  const [url, setUrl] = useState(auth.serverUrl ?? DEFAULT_SERVER_URL);
  const [test, setTest] = useState<TestState>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function normalized(): string | null {
    try {
      return normalizeServerUrl(url);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "That address is not valid.");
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
      setError(cause instanceof Error ? cause.message : "The address was not saved.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen edges={["top", "bottom"]}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.content}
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
                  Back
                </TextButton>
              ) : null}
            </View>
            <AppText variant="statement" style={styles.statement}>
              Your messages live on a machine you control. Point this app at it.
            </AppText>
          </View>

          <View style={styles.form}>
            <Rule />
            <View style={styles.formInner}>
              <AppText variant="title">Server address</AppText>
              <AppText variant="body" color={colors.moss}>
                The address your phone can reach. On a home network that is the
                computer&apos;s LAN address; away from home, use Tailscale or a
                reverse proxy with HTTPS.
              </AppText>

              <Field
                label="Base URL"
                value={url}
                onChangeText={(next) => {
                  setUrl(next);
                  setTest({ kind: "idle" });
                  setError(null);
                }}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="http://192.168.1.20:8080"
                hint={`Android emulator: ${DEFAULT_SERVER_URL}. A physical phone cannot use localhost.`}
                editable={!saving}
              />

              <View style={styles.actions}>
                <Button
                  variant="outline"
                  onPress={() => void testConnection()}
                  loading={test.kind === "testing"}
                >
                  Test connection
                </Button>
                <Button
                  variant="signal"
                  onPress={() => void save()}
                  loading={saving}
                  disabled={test.kind === "testing"}
                >
                  Save and continue
                </Button>
              </View>

              {test.kind === "ok" ? (
                <Notice tone="plain">
                  ppipac {test.version} answered. Save the address to sign in.
                </Notice>
              ) : test.kind === "error" ? (
                <Notice tone="danger">{test.message}</Notice>
              ) : null}
              {error ? <Notice tone="danger">{error}</Notice> : null}

              {auth.user ? (
                <Notice tone="warn">
                  Saving a different server signs you out of {auth.user.username} on this
                  device. The old server keeps its data.
                </Notice>
              ) : null}
            </View>
          </View>

          <View style={styles.footer}>
            <AppText variant="micro" color={colors.moss}>
              Use HTTPS when the server is not on a trusted local network. The session
              token travels with each request.
            </AppText>
            <AppText variant="micro" color={colors.moss}>
              Running the server yourself? Bind it to 0.0.0.0 so the phone can reach it,
              and keep the vault locked when you are away.
            </AppText>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 30,
    gap: 30,
  },
  headRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between" },
  wordmark: { fontSize: 34, lineHeight: 36, letterSpacing: -1.5 },
  statement: { marginTop: 14, maxWidth: 300 },
  form: { gap: 20 },
  formInner: { gap: 16, marginTop: 6 },
  actions: { gap: 10, marginTop: 4 },
  footer: { gap: 8 },
});
