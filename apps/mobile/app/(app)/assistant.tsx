import { useCallback, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";

import { AddApps } from "@/components/add-apps";
import { DirectSheet } from "@/components/direct-sheet";
import { AppText } from "@/components/ui/app-text";
import { IconButton, TextButton } from "@/components/ui/button";
import { Icon } from "@/components/ui/icons";
import { Notice } from "@/components/ui/notice";
import { PressableScale } from "@/components/ui/pressable-scale";
import { Reveal } from "@/components/ui/reveal";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api } from "@/lib/api";
import { normalizeChat } from "@/lib/beta";
import { queryClient, queryKeys, useCachedData } from "@/lib/query";
import { colors } from "@/lib/theme";
import type { Source } from "@/lib/types";
import type { WhatsAppStatus } from "@ppipac/contracts";
import { useAccounts } from "@/lib/use-beta";

/**
 * clip pal lives here.
 *
 * The slot is real, the actions are real (message someone, add an app), and
 * the thinking part is deliberately not faked: until the server has an
 * assistant model configured, this screen says so instead of pretending to
 * answer.
 */
export default function AssistantScreen() {
  const router = useRouter();
  const { accounts } = useAccounts();
  const whatsapp = useCachedData<WhatsAppStatus>(queryKeys.whatsapp);
  const [directOpen, setDirectOpen] = useState(false);
  const [addAppsOpen, setAddAppsOpen] = useState(false);

  const openDirect = useCallback(
    async (username: string) => {
      const chat = normalizeChat(await api.openDirectChat(username));
      if (!chat) throw new Error("The server returned an unreadable chat.");
      await queryClient.invalidateQueries({ queryKey: queryKeys.chats });
      router.push({ pathname: "/(app)/chat/[id]", params: { id: chat.id } });
    },
    [router],
  );

  const openSource = useCallback(
    (source: Source) => {
      router.push(source === "whatsapp" ? "/(app)/connect" : "/(app)/accounts");
    },
    [router],
  );

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton icon="back" label="Back" onPress={() => router.back()} />
        <View style={styles.headerCopy}>
          <AppText variant="section">clip pal</AppText>
          <AppText variant="micro" color={colors.moss}>
            Your ppipac assistant
          </AppText>
        </View>
      </View>
      <Rule />

      <ScrollView contentContainerStyle={styles.content}>
        <Reveal style={styles.palCard} distance={6}>
          <View style={styles.palMark}>
            <Icon name="attach" size={26} color={colors.signal} />
          </View>
          <View style={styles.palCopy}>
            <AppText variant="body">
              I can start a message and add an app. Thinking through a longer
              request needs a model on the server.
            </AppText>
            <AppText variant="micro" color={colors.moss}>
              Not set up yet — no assistant model is configured.
            </AppText>
          </View>
        </Reveal>

        <AppText variant="label">What works now</AppText>
        <PressableScale
          accessibilityRole="button"
          onPress={() => setDirectOpen(true)}
          containerStyle={styles.actionWrap}
          style={({ pressed }) => [styles.action, pressed ? { opacity: 0.7 } : null]}
        >
          <Icon name="chat" size={18} color={colors.ink} />
          <View style={styles.actionCopy}>
            <AppText variant="body">New message</AppText>
            <AppText variant="micro" color={colors.moss}>
              Open a 1:1 ppipac room by username.
            </AppText>
          </View>
          <Icon name="chevronRight" size={16} color={colors.moss} />
        </PressableScale>
        <PressableScale
          accessibilityRole="button"
          onPress={() => setAddAppsOpen(true)}
          containerStyle={styles.actionWrap}
          style={({ pressed }) => [styles.action, pressed ? { opacity: 0.7 } : null]}
        >
          <Icon name="server" size={18} color={colors.ink} />
          <View style={styles.actionCopy}>
            <AppText variant="body">Add apps</AppText>
            <AppText variant="micro" color={colors.moss}>
              WhatsApp, Telegram, Discord, Slack, Matrix, Instagram.
            </AppText>
          </View>
          <Icon name="chevronRight" size={16} color={colors.moss} />
        </PressableScale>

        <Notice tone="warn">
          The assistant needs ASSISTANT_BASE_URL, ASSISTANT_API_KEY and
          ASSISTANT_MODEL on the server. Until then it stays quiet instead of
          guessing.
        </Notice>

        <TextButton onPress={() => router.back()} color={colors.moss}>
          Close
        </TextButton>
      </ScrollView>

      <DirectSheet
        visible={directOpen}
        onClose={() => setDirectOpen(false)}
        onOpen={openDirect}
      />

      <Sheet visible={addAppsOpen} onClose={() => setAddAppsOpen(false)} maxHeightRatio={0.72}>
        <AppText variant="section">Add apps</AppText>
        <AddApps
          accounts={accounts}
          whatsappConnected={whatsapp?.state === "connected"}
          onOpen={(source) => {
            setAddAppsOpen(false);
            openSource(source);
          }}
        />
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    paddingRight: 12,
    minHeight: 54,
  },
  headerCopy: { flex: 1, gap: 1 },
  content: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 40, gap: 14 },
  palCard: { flexDirection: "row", gap: 14, alignItems: "flex-start" },
  palMark: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.paperSunk,
    alignItems: "center",
    justifyContent: "center",
  },
  palCopy: { flex: 1, gap: 6 },
  actionWrap: { alignSelf: "stretch" },
  action: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 56,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.rule,
  },
  actionCopy: { flex: 1, gap: 2 },
});
