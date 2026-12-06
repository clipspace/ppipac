import { useEffect, useState, type ReactNode } from "react";
import { Alert, ScrollView, StyleSheet, View } from "react-native";
import { useRouter } from "expo-router";
import Constants from "expo-constants";
import type { WhatsAppStatus } from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { LanguagePicker } from "@/components/language-picker";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { TranslationFeedback } from "@/components/translation-feedback";
import { useAuth } from "@/lib/auth";
import { accountStatusLabel } from "@/lib/beta";
import { formatFullTimestamp, formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import { useRealtime } from "@/lib/realtime";
import { readLastSyncedAt } from "@/lib/settings";
import { useAccounts } from "@/lib/use-beta";
import { colors, fonts } from "@/lib/theme";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="label">{title}</AppText>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

function whatsappWord(status: WhatsAppStatus | null): string {
  if (!status) return "Unknown";
  switch (status.state) {
    case "connected":
      return "Connected";
    case "pairing":
      return "Pairing";
    case "error":
      return "Bridge error";
    default:
      return "Disconnected";
  }
}

function syncWord(phase: string): string {
  switch (phase) {
    case "live":
      return "Live over the WebSocket";
    case "syncing":
      return "Catching up";
    case "offline":
      return "Offline — using the local cache";
    default:
      return "Idle";
  }
}

export default function SettingsScreen() {
  const auth = useAuth();
  const realtime = useRealtime();
  const { t } = useI18n();
  const router = useRouter();
  const { accounts } = useAccounts();
  const [lastSynced, setLastSynced] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void readLastSyncedAt().then((value) => {
      if (active) setLastSynced(value);
    });
    return () => {
      active = false;
    };
  }, [realtime.phase]);

  const version = Constants.expoConfig?.version ?? "0.1.0";
  const plain = auth.storageMode === "plain";

  function confirmSignOut() {
    Alert.alert(
      t("settings.logoutTitle"),
      t("settings.logoutDetail"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("settings.logOut"),
          style: "destructive",
          onPress: () => {
            setBusy(true);
            void auth.logout().finally(() => setBusy(false));
          },
        },
      ],
    );
  }

  async function lockNow() {
    setBusy(true);
    try {
      await auth.lock();
      router.replace("/(auth)/unlock");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Screen edges={["top"]}>
      <View style={styles.header}>
        <IconButton
          icon="back"
          label="Back"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("settings.title")}</AppText>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Section title={t("settings.account")}>
          <AppText variant="body" style={styles.username}>
            {auth.user?.username ?? "—"}
          </AppText>
          <AppText variant="meta">
            {auth.user?.created_at
              ? `Created ${formatFullTimestamp(auth.user.created_at)}`
              : "Account details are not available."}
          </AppText>
          <AppText variant="meta">Signed in on this device.</AppText>
        </Section>

        <Rule />

        <Section title={t("auth.storageHeading")}>
          <AppText variant="body">
            {plain ? "Plain storage" : "Encrypted at rest"}
          </AppText>
          <AppText variant="meta">
            {plain
              ? "Messages are stored without encryption. Anyone who can read the server files can read them."
              : "Messages are encrypted on the server. The server can read them while the vault is unlocked; it cannot while locked."}
          </AppText>
          {plain ? (
            <Notice tone="warn">
              Plain mode is a deliberate choice. Moving to encrypted storage is not
              offered in this build.
            </Notice>
          ) : (
            <>
              <AppText variant="meta">
                Vault: {auth.status === "unlocked" ? "unlocked" : "locked"} · the PIN
                never leaves this device.
              </AppText>
              {auth.status === "unlocked" ? (
                <Button variant="outline" onPress={() => void lockNow()} loading={busy}>
                  Lock now
                </Button>
              ) : null}
            </>
          )}
        </Section>

        <Rule />

        <Section title={t("settings.language")}>
          <AppText variant="meta" color={colors.moss}>
            {t("settings.languageLede")}
          </AppText>
          <LanguagePicker />
          <AppText variant="micro" color={colors.moss}>
            {t("settings.languageHint")}
          </AppText>
          <TranslationFeedback translationKey="settings.title" />
        </Section>

        <Rule />

        <Section title={t("auth.serverSection")}>
          <AppText variant="body" style={styles.server} selectable>
            {auth.serverUrl ?? "No server configured"}
          </AppText>
          <AppText variant="meta">
            Change this if the phone moves to a different network or you rename the
            machine. Changing servers signs you out here.
          </AppText>
          <TextButton onPress={() => router.push("/setup")}>Change server address</TextButton>
        </Section>

        <Rule />

        <Section title="WhatsApp">
          <AppText variant="body">
            {whatsappWord(realtime.whatsapp)}
            {realtime.whatsapp?.phone_number
              ? ` · ${formatPhone(realtime.whatsapp.phone_number)}`
              : ""}
          </AppText>
          <AppText variant="meta">
            {realtime.whatsapp?.state === "connected"
              ? "Messages arrive through your own bridge."
              : "Messages sync when the bridge reconnects."}
          </AppText>
          <TextButton onPress={() => router.push("/(app)/connect")}>
            {realtime.whatsapp?.state === "connected"
              ? "Manage WhatsApp"
              : "Connect WhatsApp"}
          </TextButton>
        </Section>

        <Rule />

        <Section title={t("chat.allAccounts")}>
          <AppText variant="body">
            {accounts.length === 0
              ? "No bridge accounts"
              : `${accounts.filter((account) => account.status === "connected").length} of ${accounts.length} connected`}
          </AppText>
          {accounts.map((account) => (
            <AppText key={account.id} variant="meta">
              {account.display_name} · {accountStatusLabel(account.status)}
              {account.last_error ? ` · ${account.last_error}` : ""}
            </AppText>
          ))}
          <AppText variant="meta">
            Each source keeps its own capabilities. The app only shows actions a
            source advertises.
          </AppText>
          <TextButton onPress={() => router.push("/(app)/accounts")}>
            Manage accounts &amp; sources
          </TextButton>
        </Section>

        <Rule />

        <Section title="Automation">
          <AppText variant="body">Rules</AppText>
          <AppText variant="meta">
            Label, archive, mute, forward, or call a signed webhook when a
            message matches. Rules run on your server, even while this phone is
            offline.
          </AppText>
          <TextButton onPress={() => router.push("/(app)/rules")}>
            Manage rules
          </TextButton>
        </Section>

        <Section title={t("nav.later")}>
          <AppText variant="body">Scheduled messages and reminders</AppText>
          <AppText variant="meta">
            Queued messages stay encrypted on the server until they are sent.
            Snoozed conversations return to the inbox when they are due.
          </AppText>
          <TextButton onPress={() => router.push("/(app)/scheduled")}>
            Scheduled messages
          </TextButton>
          <TextButton onPress={() => router.push("/(app)/reminders")}>
            Reminders
          </TextButton>
        </Section>

        <Rule />

        <Section title="Sync">
          <AppText variant="body">{syncWord(realtime.phase)}</AppText>
          <AppText variant="meta">
            {lastSynced
              ? `Last sync ${formatFullTimestamp(lastSynced)}`
              : "No sync recorded on this device yet."}
          </AppText>
          <AppText variant="meta">
            Cached conversations are stored on this device so the list opens instantly.
            Locking removes message bodies from that cache.
          </AppText>
          <TextButton onPress={() => void realtime.syncNow()}>Sync now</TextButton>
        </Section>

        <Rule />

        <Section title={t("settings.dangerTitle")}>
          <AppText variant="meta">
            {t("settings.dangerBody")}
          </AppText>
          <Button variant="danger" onPress={confirmSignOut} loading={busy}>
            {t("settings.logOut")}
          </Button>
        </Section>

        <Rule />

        <View style={styles.footer}>
          <AppText variant="micro" color={colors.moss}>
            ppipac {version} · mobile
          </AppText>
          <AppText variant="micro" color={colors.moss}>
            Encryption at rest, not end-to-end. WhatsApp encrypts its own transport.
          </AppText>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 4,
    minHeight: 54,
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 40,
    gap: 18,
  },
  section: { gap: 7 },
  sectionBody: { gap: 7 },
  username: { fontFamily: fonts.uiSemibold, fontSize: 18, lineHeight: 24 },
  server: { fontFamily: fonts.uiMedium },
  footer: { gap: 4, paddingTop: 6 },
});
