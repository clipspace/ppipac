import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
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
import {
  COUNTRIES,
  countryForRegion,
  flagEmoji,
  preferredRegion,
  rememberRegion,
  toInternationalDigits,
  type Country,
} from "@/lib/phone";
import { readWhatsAppStatusOnce, useRealtime } from "@/lib/realtime";
import { colors, fonts } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";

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
  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [lastPhone, setLastPhone] = useState<string | null>(null);
  const [country, setCountry] = useState<Country>(() =>
    countryForRegion(preferredRegion()),
  );
  const [countrySheet, setCountrySheet] = useState(false);
  const [countryQuery, setCountryQuery] = useState("");
  // The QR is a fallback, like "forgot password": hidden until asked for.
  const [showQr, setShowQr] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();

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

  const dialCode = country.dial;
  const resolved = toInternationalDigits(phone, country.region);
  const filteredCountries = useMemo(() => {
    const query = countryQuery.trim().toLowerCase().replace(/^\+/, "");
    if (query === "") return COUNTRIES;
    return COUNTRIES.filter(
      (item) =>
        item.name.toLowerCase().includes(query) || item.dial.startsWith(query),
    );
  }, [countryQuery]);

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
    async (request?: { phoneNumber?: string; restart?: boolean }) => {
      setStarting(true);
      setError(null);
      clearQr();
      clearPairingCode();
      if (request?.phoneNumber) setShowQr(false);
      try {
        const status = await api.startWhatsApp(request);
        setWhatsapp(status);
      } catch (cause) {
        setError(describeError(cause));
      } finally {
        setStarting(false);
      }
    },
    [clearPairingCode, clearQr, setWhatsapp],
  );

  async function requestCode() {
    if (resolved.length < 8 || resolved.length > 15) {
      setPhoneError(`That number looks short. Add the country code, e.g. ${dialCode} 777 123 456.`);
      return;
    }
    setPhoneBusy(true);
    setPhoneError(null);
    await start({ phoneNumber: resolved });
    setLastPhone(phone.trim());
    setPhoneBusy(false);
  }

  function pickCountry(next: Country) {
    rememberRegion(next.region);
    setCountry(next);
    setCountrySheet(false);
    setCountryQuery("");
    setPhoneError(null);
  }

  async function requestQr() {
    setShowQr(true);
    await start({ restart: true });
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
                clearPairingCode();
                setShowQr(false);
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setUnlinking(false));
          },
        },
      ],
    );
  }, [clearPairingCode, clearQr, setWhatsapp]);

  const connected = whatsapp?.state === "connected";
  const pairing = whatsapp?.state === "pairing";
  const phoneHint =
    resolved.length >= 8
      ? `Will use ${formatPhone(`+${resolved}`)}`
      : `We add +${dialCode}. Type + for another country.`;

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
          Other apps
        </TextButton>
      </View>
      <Rule />

      <ScrollView
        contentContainerStyle={[
          styles.content,
          // The phone field and "Show code" sit at the bottom of the form; with
          // the keyboard up a plain ScrollView still ends under the keys.
          { paddingBottom: styles.content.paddingBottom + keyboardInset },
        ]}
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
              ? "Connected."
              : pairingCode && !codeExpired
                ? "Enter this code."
                : showQr
                  ? "Scan from your phone."
                  : "Link a device."}
          </AppText>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {whatsapp?.last_error && !connected ? (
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Copy this WhatsApp pairing code"
              onPress={() => {
                void Clipboard.setStringAsync(pairingCode.code).then(() => {
                  setCodeCopied(true);
                  setTimeout(() => setCodeCopied(false), 1600);
                });
              }}
              style={({ pressed }) => [
                styles.codeFrame,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="statement" style={styles.code}>
                {shownCode}
              </AppText>
              <AppText variant="micro" color={colors.moss}>
                {codeCopied ? "Copied" : "Tap to copy"}
              </AppText>
            </Pressable>
            <AppText variant="meta" style={styles.steps}>
              On the phone: WhatsApp → Linked devices → Link with phone number,
              then type the code.
            </AppText>
            <View style={styles.countdown}>
              <AppText variant="meta" accessibilityLiveRegion="polite">
                {codeExpired
                  ? "Code expired."
                  : `Expires in ${formatCountdown(codeSecondsLeft)}`}
              </AppText>
              <TextButton
                onPress={() =>
                  void start({
                    phoneNumber: pairingCode.phone_number.replace(/\D/g, ""),
                  })
                }
                color={colors.moss}
              >
                New code
              </TextButton>
            </View>
            <AppText variant="meta" color={colors.moss}>
              {formatPhone(pairingCode.phone_number)}
            </AppText>
            <TextButton
              onPress={() => {
                clearPairingCode();
                setPhone(lastPhone ?? "");
              }}
              color={colors.moss}
            >
              Use another number
            </TextButton>
          </View>
        ) : showQr && qr && !expired ? (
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
              <TextButton
                onPress={() => void start({ restart: true })}
                color={colors.moss}
              >
                New code
              </TextButton>
            </View>
            <AppText variant="meta" style={styles.steps}>
              WhatsApp → Linked devices → Link a device.
            </AppText>
            <TextButton onPress={() => setShowQr(false)} color={colors.moss}>
              Use the phone number instead
            </TextButton>
          </Animated.View>
        ) : showQr ? (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">Code expired. Request a new one.</Notice>
            ) : null}
            <AppText variant="meta" color={colors.moss}>
              Preparing QR code…
            </AppText>
            <TextButton
              onPress={() => void start({ restart: true })}
              color={colors.moss}
            >
              New code
            </TextButton>
            <TextButton onPress={() => setShowQr(false)} color={colors.moss}>
              Use the phone number instead
            </TextButton>
          </View>
        ) : (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">The code expired. Show a new one.</Notice>
            ) : null}
            <Field
              label="Phone number"
              value={phone}
              onChangeText={(text) => {
                setPhone(text);
                if (phoneError) setPhoneError(null);
              }}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              placeholder={country.region === "CZ" ? "777 123 456" : "Your number"}
              returnKeyType="go"
              editable={!phoneBusy && !loading}
              error={phoneError}
              hint={phoneHint}
              onSubmitEditing={() => void requestCode()}
              leading={
                <Pressable
                  onPress={() => {
                    setCountryQuery("");
                    setCountrySheet(true);
                  }}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Country: ${country.name}, plus ${country.dial}`}
                  style={({ pressed }) => [
                    styles.countryButton,
                    pressed ? { opacity: 0.6 } : null,
                  ]}
                >
                  <AppText variant="body">
                    {flagEmoji(country.region)} +{country.dial}
                  </AppText>
                  <AppText variant="meta" color={colors.moss}>
                    ▾
                  </AppText>
                </Pressable>
              }
            />
            <Button
              variant="signal"
              onPress={() => void requestCode()}
              loading={phoneBusy || starting}
            >
              Show code
            </Button>
            {pairing ? (
              <AppText variant="meta" color={colors.moss}>
                Preparing code…
              </AppText>
            ) : null}
            <TextButton onPress={() => void requestQr()} color={colors.moss}>
              Scan a QR code instead
            </TextButton>
          </View>
        )}

      </ScrollView>

      <Sheet
        visible={countrySheet}
        onClose={() => setCountrySheet(false)}
        maxHeightRatio={0.8}
      >
        <AppText variant="section">Country</AppText>
        <Field
          label="Search"
          value={countryQuery}
          onChangeText={setCountryQuery}
          placeholder="Country or code"
          autoFocus
          autoCorrect={false}
          autoCapitalize="none"
        />
        {filteredCountries.map((item) => {
          const selected = item.region === country.region;
          return (
            <Pressable
              key={item.region}
              onPress={() => pickCountry(item)}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${item.name}, plus ${item.dial}`}
              style={({ pressed }) => [
                styles.countryRow,
                pressed ? { opacity: 0.6 } : null,
              ]}
            >
              <AppText variant="body">
                {flagEmoji(item.region)}  {item.name}
              </AppText>
              <AppText variant="meta" color={selected ? colors.ink : colors.moss}>
                +{item.dial}
                {selected ? "  ✓" : ""}
              </AppText>
            </Pressable>
          );
        })}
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
  steps: { maxWidth: 340 },
  codeFrame: {
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    paddingVertical: 26,
    paddingHorizontal: 16,
  },
  code: {
    fontFamily: fonts.uiSemibold,
    fontSize: 34,
    lineHeight: 42,
    letterSpacing: 4,
  },
  mono: { fontFamily: fonts.ui },
  countryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingVertical: 10,
  },
  countryRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
    paddingVertical: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.edge,
  },
});
