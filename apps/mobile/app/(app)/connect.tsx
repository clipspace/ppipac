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
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api, describeError } from "@/lib/api";
import { formatCountdown, formatPhone } from "@/lib/format";
import { readWhatsAppStatusOnce, useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";

function statusWord(status: WhatsAppStatus | null): string {
  switch (status?.state) {
    case "connected":
      return "Connected";
    case "pairing":
      return "Pairing";
    case "error":
      return "Error";
    default:
      return "Off";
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
  const [phoneSheet, setPhoneSheet] = useState(false);
  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [lastPhone, setLastPhone] = useState<string | null>(null);

  const {
    whatsapp,
    qr,
    setWhatsapp,
    clearQr,
    pairingCode,
    clearPairingCode,
  } = realtime;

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
    if (!qr && !pairingCode) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [qr, pairingCode]);

  useEffect(() => {
    return () => clearQr();
  }, [clearQr]);

  const secondsLeft = qr
    ? Math.max(0, Math.ceil((new Date(qr.expires_at).getTime() - now) / 1_000))
    : 0;
  const expired = Boolean(qr) && secondsLeft === 0;
  const codeSecondsLeft = pairingCode
    ? Math.max(
        0,
        Math.ceil((new Date(pairingCode.expires_at).getTime() - now) / 1_000),
      )
    : 0;
  const codeExpired = Boolean(pairingCode) && codeSecondsLeft === 0;
  const shownCode = pairingCode
    ? pairingCode.code.length === 8
      ? `${pairingCode.code.slice(0, 4)}-${pairingCode.code.slice(4)}`
      : pairingCode.code
    : "";
  const qrSize = Math.min(240, width - 140);

  const start = useCallback(
    async (phoneNumber?: string) => {
      setStarting(true);
      setError(null);
      clearQr();
      clearPairingCode();
      try {
        const status = await api.startWhatsApp(phoneNumber);
        setWhatsapp(status);
        if (phoneNumber) setLastPhone(phoneNumber);
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setStarting(false);
      }
    },
    [clearPairingCode, clearQr, setWhatsapp],
  );

  async function requestPhoneCode() {
    const digits = phone.replace(/\D/g, "");
    if (digits.length < 8 || digits.length > 15) {
      setPhoneError("Use the country code, e.g. 420777123456.");
      return;
    }
    setPhoneBusy(true);
    setPhoneError(null);
    await start(digits);
    setPhoneBusy(false);
    setPhoneSheet(false);
  }

  const unlink = useCallback(() => {
    Alert.alert(
      "Unlink WhatsApp?",
      "Removes WhatsApp credentials from your server. Stored chats stay.",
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
              ? "Signed in."
              : pairingCode && !codeExpired
                ? "Enter this code."
                : "Scan this QR code."}
          </AppText>
          <AppText variant="meta" color={colors.moss}>
            WhatsApp transport stays encrypted.
          </AppText>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {whatsapp?.last_error && whatsapp.state === "error" ? (
          <Notice tone="danger">{whatsapp.last_error}</Notice>
        ) : null}

        <Rule />

        {connected ? (
          <View style={styles.panel}>
            <AppText variant="body">New messages arrive here.</AppText>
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
        ) : pairingCode ? (
          <View style={styles.panel}>
            <AppText variant="meta">
              On the phone: WhatsApp → Linked devices → Link with phone number.
            </AppText>
            <View style={styles.codeFrame}>
              <AppText variant="statement" style={styles.code}>
                {shownCode}
              </AppText>
            </View>
            <View style={styles.countdown}>
              <AppText variant="meta" accessibilityLiveRegion="polite">
                {codeExpired
                  ? "Code expired."
                  : `Expires in ${formatCountdown(codeSecondsLeft)}`}
              </AppText>
              <TextButton
                onPress={() => void start(pairingCode.phone_number.replace(/\D/g, ""))}
                color={colors.moss}
              >
                New code
              </TextButton>
            </View>
            <AppText variant="meta" color={colors.moss}>
              {formatPhone(pairingCode.phone_number)}
            </AppText>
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
                color={colors.paper}
                backgroundColor={colors.ink}
                ecl="M"
              />
            </Animated.View>
            <View style={styles.countdown}>
              <AppText variant="meta" accessibilityLiveRegion="polite">
                Expires in {formatCountdown(secondsLeft)}
              </AppText>
              <TextButton onPress={() => void start()} color={colors.moss}>
                New code
              </TextButton>
            </View>
            <AppText variant="meta" style={styles.steps}>
              WhatsApp → Linked devices → Link a device.
            </AppText>
          </Animated.View>
        ) : (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">Code expired. Request a new one.</Notice>
            ) : null}
            {pairing && !qr ? (
              <AppText variant="meta" color={colors.moss}>
                Preparing code…
              </AppText>
            ) : null}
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

        {!connected ? (
          <TextButton
            onPress={() => {
              setPhoneError(null);
              setPhone(pairingCode?.phone_number.replace(/\D/g, "") ?? lastPhone ?? "");
              setPhoneSheet(true);
            }}
            color={colors.moss}
          >
            Link with phone number
          </TextButton>
        ) : null}

        <Rule />

        <View style={styles.panel}>
          <AppText variant="label">Bridge</AppText>
          <AppText variant="meta" style={styles.mono}>
            {realtime.whatsapp?.updated_at
              ? `Last changed ${new Date(realtime.whatsapp.updated_at).toLocaleString()}`
              : "No event yet."}
          </AppText>
        </View>
      </ScrollView>

      <Sheet
        visible={phoneSheet}
        onClose={() => {
          if (!phoneBusy) setPhoneSheet(false);
        }}
      >
        <AppText variant="section">Link with phone number</AppText>
        <AppText variant="meta">
          Enter the number WhatsApp uses, with the country code. The code that
          appears here is typed on the phone, so no camera is needed.
        </AppText>
        <Field
          label="Phone number"
          value={phone}
          onChangeText={setPhone}
          keyboardType="phone-pad"
          autoComplete="tel"
          textContentType="telephoneNumber"
          placeholder="420777123456"
          autoFocus
          editable={!phoneBusy}
          error={phoneError}
          onSubmitEditing={() => void requestPhoneCode()}
        />
        <Button
          variant="signal"
          onPress={() => void requestPhoneCode()}
          loading={phoneBusy}
        >
          Show code
        </Button>
      </Sheet>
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
    borderColor: colors.edge,
    backgroundColor: colors.ink,
  },
  countdown: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  steps: { maxWidth: 320, textAlign: "center" },
  codeFrame: {
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    paddingVertical: 22,
    paddingHorizontal: 16,
  },
  code: {
    fontFamily: fonts.uiSemibold,
    fontSize: 34,
    lineHeight: 42,
    letterSpacing: 4,
  },
  mono: { fontFamily: fonts.ui },
});
