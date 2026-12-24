import { useCallback, useRef, useState } from "react";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useFocusEffect, useRouter } from "expo-router";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { describeError } from "@/lib/api";
import { openAssistantChat } from "@/lib/assistant";
import { dismissToChat } from "@/lib/chat-nav";
import { useI18n } from "@/lib/i18n";
import { createStyles, useThemeVersion, colors } from "@/lib/theme";

/**
 * clip pal is not a feature page any more, it is a ppipac account.
 *
 * Opening it means opening a normal 1:1 chat, and the inbox is where people
 * start conversations, so the assistant bubble in the inbox goes straight to
 * the room. This route survives for deep links (and older builds that still
 * point at it): it opens the conversation and replaces itself, so there is no
 * extra screen between the user and clip pal.
 */
export default function AssistantScreen() {
  useThemeVersion();
  const router = useRouter();
  const { t } = useI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  /** The modal is focused: a late request result may still navigate. */
  const focused = useRef(false);

  const open = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const id = await openAssistantChat();
      // The modal can be closed while the request is in flight: a late
      // dismissTo would navigate away from an unrelated screen.
      if (!focused.current) return;
      // This route is a modal over the workspace: pop back to the clip pal
      // conversation if it is already below, otherwise replace this screen.
      dismissToChat(router, id);
    } catch (cause) {
      if (!focused.current) return;
      setError(cause instanceof Error ? cause.message : describeError(cause));
      setBusy(false);
    }
  }, [router]);

  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      void open();
      return () => {
        focused.current = false;
      };
    }, [open]),
  );

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton icon="back" label={t("common.back")} onPress={() => router.back()} />
        <View style={styles.headerCopy}>
          <AppText variant="section">clip pal</AppText>
          <AppText variant="micro" color={colors.moss}>
            {error ? t("assistant.failed") : t("assistant.opening")}
          </AppText>
        </View>
      </View>
      <Rule />

      <View style={styles.content}>
        {busy ? <ActivityIndicator size="small" color={colors.moss} /> : null}
        {error ? (
          <>
            <Notice tone="danger">{error}</Notice>
            <Button variant="signal" onPress={() => void open()}>
              {t("common.tryAgain")}
            </Button>
          </>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = createStyles(() => ({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingRight: 12,
    minHeight: 54,
  },
  headerCopy: { flex: 1, gap: 1 },
  content: { paddingHorizontal: 20, paddingTop: 24, gap: 14 },
}));
