import { useCallback, useEffect, useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useRouter } from "expo-router";
import { useReducedMotion } from "react-native-reanimated";
import Animated, { FadeIn, ZoomIn } from "react-native-reanimated";
import QRCode from "react-native-qrcode-svg";
import type { WhatsAppStatus } from "@ppipac/contracts";

import { AppText } from "@/components/ui/app-text";
import { Button, IconButton, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { api, describeError } from "@/lib/api";
import { formatCountdown, formatPhone } from "@/lib/format";
import { readWhatsAppStatusOnce, useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";

function statusWord(status: WhatsAppStatus | null): string {
  switch (status?.state) {
    case "connected":
      return "Connected";
    case "pairing":
      return "Waiting for pairing";
    case "error":
      return "Bridge error";
    default:
      return "Disconnected";
  }
}

export default function ConnectScreen() {
  const router = useRouter();
  const realtime = useRealtime();
  const reduced = useReducedMotion();
  const { width } = useWindowDimensions();
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const { whatsapp, qr, setWhatsapp, clearQr } = realtime;

  useEffect(() => {
    let active = true;
    setLoading(true);
    readWhatsAppStatusOnce()
      .then((status) => {
        if (!active) return;
        setWhatsapp(status);
        setError(null);
      })
      .catch((cause: unknown) => {
        if (active) setError(describeError(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setWhatsapp]);

  useEffect(() => {
    if (!qr) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [qr]);

  useEffect(() => {
    return () => clearQr();
  }, [clearQr]);

  const secondsLeft = qr
    ? Math.max(0, Math.ceil((new Date(qr.expires_at).getTime() - now) / 1_000))
    : 0;
  const expired = Boolean(qr) && secondsLeft === 0;
  const qrSize = Math.min(240, width - 140);

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    clearQr();
    try {
      const status = await api.startWhatsApp();
      setWhatsapp(status);
    } catch (cause) {
      setError(describeError(cause));
    } finally {
      setStarting(false);
    }
  }, [clearQr, setWhatsapp]);

  const unlink = useCallback(() => {
    Alert.alert(
      "Unlink WhatsApp?",
      "This removes the WhatsApp credentials from your server. Chats and messages already stored here stay.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: () => {
            setUnlinking(true);
            setError(null);
            void api
              .logoutWhatsApp()
              .then((status) => {
                setWhatsapp(status);
                clearQr();
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setUnlinking(false));
          },
        },
      ],
    );
  }, [clearQr, setWhatsapp]);

  const connected = whatsapp?.state === "connected";
  const pairing = whatsapp?.state === "pairing";

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.header}>
        <IconButton
          icon="close"
          label="Close pairing"
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">WhatsApp</AppText>
        <View style={styles.headerSpacer} />
        <TextButton
          onPress={() => router.push("/(app)/accounts")}
          color={colors.moss}
        >
          All sources
        </TextButton>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.intro}>
          <View style={styles.statusRow}>
            <View
              style={[
                styles.dot,
                {
                  backgroundColor:
                    connected
                      ? colors.ink
                      : pairing
                        ? colors.signal
                        : colors.transparent,
                  borderColor: connected ? colors.ink : colors.moss,
                },
              ]}
            />
            <AppText variant="body">{statusWord(whatsapp)}</AppText>
            {whatsapp?.phone_number ? (
              <AppText variant="meta">{formatPhone(whatsapp.phone_number)}</AppText>
            ) : null}
          </View>
          <AppText variant="statement" style={styles.statement}>
            {connected
              ? "Your WhatsApp line is connected to this server."
              : "Pair this server with WhatsApp by scanning a code from your phone."}
          </AppText>
          <AppText variant="meta" color={colors.moss}>
            Your messages travel through your own bridge. WhatsApp still encrypts its
            own transport; ppipac encrypts stored content when the vault is encrypted.
          </AppText>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {whatsapp?.last_error && whatsapp.state === "error" ? (
          <Notice tone="danger">{whatsapp.last_error}</Notice>
        ) : null}

        <Rule />

        {connected ? (
          <View style={styles.panel}>
            <AppText variant="body">
              New messages arrive here automatically. If messages stop, check the bridge
              on the server and reconnect.
            </AppText>
            <Button variant="outline" onPress={() => void start()} loading={starting}>
              Reconnect
            </Button>
            <Button
              variant="danger"
              onPress={unlink}
              loading={unlinking}
              accessibilityLabel="Unlink WhatsApp from this server"
            >
              Unlink WhatsApp
            </Button>
          </View>
        ) : qr && !expired ? (
          <Animated.View
            entering={reduced ? undefined : FadeIn.duration(220)}
            style={styles.qrPanel}
          >
            <Animated.View
              entering={reduced ? undefined : ZoomIn.duration(220).delay(40)}
              style={styles.qrFrame}
            >
              <QRCode
                value={qr.qr}
                size={qrSize}
                color={colors.ink}
                backgroundColor={colors.paper}
                ecl="M"
              />
            </Animated.View>
            <View style={styles.countdown}>
              <AppText variant="meta" accessibilityLiveRegion="polite">
                Code expires in {formatCountdown(secondsLeft)}
              </AppText>
              <TextButton onPress={() => void start()} color={colors.moss}>
                New code
              </TextButton>
            </View>
            <AppText variant="meta" style={styles.steps}>
              On your phone: WhatsApp → Linked devices → Link a device, then scan this
              code. The code passes through your own server.
            </AppText>
          </Animated.View>
        ) : (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">That code expired. Request a new one.</Notice>
            ) : null}
            {pairing && !qr ? (
              <AppText variant="meta" color={colors.moss}>
                The bridge is starting. A code will appear here as soon as it is ready.
              </AppText>
            ) : null}
            <AppText variant="body">
              Pairing starts a WhatsApp session on your bridge. Your phone remains the
              device; ppipac receives a copy of the conversation you link.
            </AppText>
            <Button
              variant="signal"
              onPress={() => void start()}
              loading={starting || loading}
              icon="qr"
            >
              {expired ? "Request a new code" : pairing ? "Restart pairing" : "Start pairing"}
            </Button>
          </View>
        )}

        <Rule />

        <View style={styles.panel}>
          <AppText variant="label">Bridge</AppText>
          <AppText variant="meta" style={styles.mono}>
            {realtime.whatsapp?.updated_at
              ? `Last changed ${new Date(realtime.whatsapp.updated_at).toLocaleString()}`
              : "No bridge event yet."}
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
    gap: 4,
    paddingHorizontal: 6,
    minHeight: 54,
  },
  headerSpacer: { flex: 1 },
  content: { paddingHorizontal: 20, paddingTop: 22, paddingBottom: 32, gap: 20 },
  intro: { gap: 10 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1 },
  statement: { fontSize: 20, lineHeight: 29 },
  panel: { gap: 14 },
  qrPanel: { alignItems: "center", gap: 16 },
  qrFrame: {
    padding: 18,
    borderWidth: 1,
    borderColor: colors.rule,
    backgroundColor: colors.paper,
  },
  countdown: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  steps: { maxWidth: 320, textAlign: "center" },
  mono: { fontFamily: fonts.ui },
});
