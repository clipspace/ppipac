import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Platform,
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
import { useDialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Rule } from "@/components/ui/rule";
import { Screen } from "@/components/ui/screen";
import { Sheet } from "@/components/ui/sheet";
import { api, describeError } from "@/lib/api";
import { formatCountdown, formatPhone } from "@/lib/format";
import { useI18n, type I18nValue } from "@/lib/i18n";
import {
  pairingCountdown,
  pairingFailureCopy,
  pairingView,
  shouldRefreshPairing,
} from "@/lib/pairing";
import { openWhatsApp } from "@/lib/pairing-deeplink";
import {
  dismissPairingNotice,
  pairingNoticeCode,
  pairingNoticeEffect,
  pairingPlatform,
  pairingSteps,
  postPairingNotice,
  readPairingNoticePermission,
} from "@/lib/pairing-notice";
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
import {
  isWhatsAppConnected,
  isWhatsAppPairing,
  whatsappUiState,
} from "@/lib/whatsapp-status";
import { colors, fonts } from "@/lib/theme";
import { useKeyboardInset } from "@/lib/use-keyboard";

/** No mono face ships with the app; the platform's is enough for 8 digits. */
const MONO = Platform.select({ ios: "Menlo", default: "monospace" });

function statusWord(status: WhatsAppStatus | null, t: I18nValue["t"]): string {
  switch (whatsappUiState(status)) {
    case "connected":
      return t("connect.statusConnected");
    case "reconnecting":
      return t("connect.statusReconnecting");
    case "pairing":
      return t("connect.statusPairing");
    case "error":
      return t("connect.statusError");
    default:
      return t("connect.statusOff");
  }
}

export default function ConnectScreen() {
  const router = useRouter();
  const { t } = useI18n();
  const dialog = useDialog();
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
  /** False when the code cannot live in the shade; the screen then says so. */
  const [notifyReady, setNotifyReady] = useState(false);
  const [openNote, setOpenNote] = useState<string | null>(null);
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
  const codeView = pairingView(pairingCode, now);
  /** The code only while WhatsApp still accepts it; dead codes never go to the shade. */
  const liveCode = codeView && !codeView.expired ? codeView.code : null;
  const failure = pairingFailureCopy(whatsapp);
  const qrSize = Math.min(240, width - 140);
  const platform = pairingPlatform(Platform.OS);

  /** One automatic refresh per code; set before the request so it cannot loop. */
  const refreshedKey = useRef<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  /** The code the shade is showing, so a refresh replaces it instead of stacking. */
  const postedCode = useRef<string | null>(null);
  /**
   * A phone-number attempt was started and has not linked yet. Leaving the
   * screen with this set tells the bridge to stop, so it does not keep a
   * socket in "attempting registration".
   */
  const phoneAttempt = useRef(false);
  const latestStatus = useRef(whatsapp);
  latestStatus.current = whatsapp;
  if (isWhatsAppConnected(whatsapp)) phoneAttempt.current = false;

  const start = useCallback(
    async (request?: { phoneNumber?: string; restart?: boolean }) => {
      setStarting(true);
      setError(null);
      clearQr();
      clearPairingCode();
      // A phone number starts a pairing attempt; a QR request does not.
      phoneAttempt.current = request?.phoneNumber !== undefined;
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

  async function requestCodeFor(digits: string) {
    setPhoneBusy(true);
    setPhoneError(null);
    refreshedKey.current = null;
    // The old code is dead the moment the next socket opens.
    clearPairingCode();
    await start({ phoneNumber: digits });
    setPhoneBusy(false);
  }

  async function requestCode() {
    if (resolved.length < 8 || resolved.length > 15) {
      setPhoneError(t("connect.phoneTooShort", { dialCode }));
      return;
    }
    setLastPhone(phone.trim());
    await requestCodeFor(resolved);
  }

  /**
   * Abandon the attempt: drop the code from the screen first (it is dead the
   * moment a new socket opens) and tell the bridge to stop, so it does not sit
   * in "attempting registration" until the socket times out.
   */
  const cancelAttempt = useCallback(() => {
    phoneAttempt.current = false;
    clearPairingCode();
    refreshedKey.current = null;
    void api
      .stopWhatsApp()
      .then((status) => setWhatsapp(status))
      .catch(() => {
        // The attempt dies with the next start either way.
      });
  }, [clearPairingCode, setWhatsapp]);

  // Ask for the next code while this one still works, and once more if it
  // already ran out. A dead code is never left on screen.
  useEffect(() => {
    if (codeView === null) return;
    if (!shouldRefreshPairing(codeView, refreshedKey.current)) return;
    if (starting || refreshing) return;
    refreshedKey.current = codeView.refreshKey;
    setRefreshing(true);
    void start({ phoneNumber: codeView.phoneNumber.replace(/\D/g, "") }).finally(
      () => setRefreshing(false),
    );
  }, [codeView, start, starting, refreshing]);

  // Leaving the screen with a code nobody typed leaves the bridge waiting; stop
  // it. A connected account is untouched (`/whatsapp/stop` refuses to unlink).
  // The notice goes with it: nothing on screen means nothing to read on top of
  // WhatsApp.
  useEffect(() => {
    return () => {
      void dismissPairingNotice();
      if (!phoneAttempt.current) return;
      if (latestStatus.current?.state === "connected") return;
      void api.stopWhatsApp().catch(() => {});
    };
  }, []);

  /** Redraw the "Copied" line; one timer, so a refresh does not stack them. */
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyCode = useCallback((code: string) => {
    void Clipboard.setStringAsync(code)
      .then(() => {
        setCodeCopied(true);
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCodeCopied(false), 1_600);
      })
      .catch(() => {
        // No clipboard (web permission denied): the code is still on screen.
      });
  }, []);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );

  // No long-press, no "tap to copy": every code — the first one and each
  // refresh — is on the clipboard before the user looks for it.
  useEffect(() => {
    if (liveCode) copyCode(liveCode);
  }, [liveCode, copyCode]);

  // Keep the shade in step with the screen. The permission is only read, never
  // requested: `registerPushToken()` already asked when the app unlocked, and a
  // system prompt here would land in the middle of the flow.
  useEffect(() => {
    let active = true;
    const connected = isWhatsAppConnected(whatsapp);
    const code = pairingNoticeCode({
      liveCode,
      requesting: starting || refreshing,
      shownCode: postedCode.current,
    });
    void (async () => {
      const permission = await readPairingNoticePermission();
      if (!active) return;
      setNotifyReady(permission === "granted");
      const effect = pairingNoticeEffect({
        code,
        platform,
        permission,
        connected,
        shownCode: postedCode.current,
      });
      if (effect.kind === "post") {
        const posted = await postPairingNotice(effect.content);
        // Only claim the shade holds this code if it really does.
        if (posted && active) postedCode.current = effect.content.code;
      } else if (effect.kind === "dismiss") {
        postedCode.current = null;
        await dismissPairingNotice();
      }
    })();
    return () => {
      active = false;
    };
  }, [liveCode, whatsapp?.state, platform, starting, refreshing]);

  // The bridge reports the link; nothing left to do here. Drop the notice, drop
  // the code and land in the inbox — the tap in WhatsApp was the last one.
  const wasLinking = useRef(false);
  const leftForInbox = useRef(false);
  useEffect(() => {
    if (isWhatsAppPairing(whatsapp) || pairingCode !== null) wasLinking.current = true;
    if (!isWhatsAppConnected(whatsapp)) return;
    if (!wasLinking.current || leftForInbox.current) return;
    wasLinking.current = false;
    leftForInbox.current = true;
    postedCode.current = null;
    void dismissPairingNotice();
    clearPairingCode();
    router.replace("/(app)");
  }, [whatsapp?.state, pairingCode, clearPairingCode, router]);

  async function tryAgain() {
    if (failure === null) return;
    if (failure.action === "edit_number") {
      cancelAttempt();
      setPhone(lastPhone ?? "");
      return;
    }
    if (failure.action === "qr") {
      await requestQr();
      return;
    }
    const known =
      codeView?.phoneNumber ??
      whatsapp?.phone_number ??
      lastPhone ??
      (resolved === "" ? "" : `+${resolved}`);
    const digits = known.replace(/\D/g, "");
    if (digits.length < 8) {
      cancelAttempt();
      setPhone(lastPhone ?? "");
      return;
    }
    await requestCodeFor(digits);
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

  /**
   * Open WhatsApp where the code is being typed. There is no URI for "Linked
   * devices" or the code screen, so this is only "open the app"; the steps are
   * in the notification and right below the button.
   */
  async function openWhatsAppForPairing() {
    const result = await openWhatsApp(Platform.OS);
    if (result === "app") {
      setOpenNote(null);
      return;
    }
    if (result === "store") {
      setOpenNote(t("connect.whatsappNotInstalled"));
      return;
    }
    if (result === "web") {
      setOpenNote(
        Platform.OS === "web"
          ? t("connect.openedWhatsAppWeb")
          : t("connect.openedWhatsAppSite"),
      );
      return;
    }
    setOpenNote(t("connect.couldNotOpenWhatsApp"));
  }

  const unlink = useCallback(() => {
    dialog.show({
      title: t("connect.unlinkTitle"),
      message: t("connect.unlinkMessage"),
      actions: [
        { label: t("common.cancel"), cancel: true },
        {
          label: t("connect.unlink"),
          destructive: true,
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
    });
  }, [clearPairingCode, clearQr, dialog, setWhatsapp, t]);

  const whatsappUi = whatsappUiState(whatsapp);
  const connected = whatsappUi === "connected";
  const pairing = isWhatsAppPairing(whatsapp);
  const reconnecting = whatsappUi === "reconnecting";
  const phoneHint =
    resolved.length >= 8
      ? t("connect.willUseNumber", { phone: formatPhone(`+${resolved}`) })
      : t("connect.addDialCode", { dialCode });

  return (
    <Screen edges={["top", "bottom"]}>
      <View style={styles.header}>
        <IconButton
          icon="close"
          label={t("connect.closePairing")}
          onPress={() => {
            if (router.canGoBack()) router.back();
            else router.replace("/(app)");
          }}
        />
        <AppText variant="section">{t("accounts.whatsapp")}</AppText>
        <View style={styles.headerSpacer} />
        <TextButton
          onPress={() => router.push("/(app)/accounts")}
          color={colors.moss}
        >
          {t("connect.otherApps")}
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
                        : reconnecting
                          ? colors.moss
                          : colors.transparent,
                  borderColor: connected ? colors.ink : colors.moss,
                },
              ]}
            />
            <AppText variant="body">{statusWord(whatsapp, t)}</AppText>
            {whatsapp?.phone_number ? (
              <AppText variant="meta">{formatPhone(whatsapp.phone_number)}</AppText>
            ) : null}
          </View>
          <AppText variant="statement" style={styles.statement}>
            {connected
              ? t("connect.connected")
              : reconnecting
                ? t("status.whatsappReconnectingBody")
                : failure
                  ? t("common.tryAgain")
                  : codeView && !codeView.expired
                    ? t("connect.enterCode")
                    : showQr
                      ? t("connect.scanFromPhone")
                      : t("connect.linkDevice")}
          </AppText>
        </View>

        {error ? <Notice tone="danger">{error}</Notice> : null}
        {whatsapp?.last_error &&
        whatsappUi === "error" &&
        failure === null ? (
          <Notice tone="danger">{whatsapp.last_error}</Notice>
        ) : null}

        <Rule />

        {connected ? (
          <View style={styles.panel}>
            <AppText variant="body">{t("connect.newMessagesHere")}</AppText>
            <Button variant="outline" onPress={() => void start()} loading={starting}>
              {t("connect.reconnect")}
            </Button>
            <Button
              variant="danger"
              onPress={unlink}
              loading={unlinking}
              accessibilityLabel={t("connect.unlinkAccessibility")}
            >
              {t("connect.unlinkWhatsApp")}
            </Button>
          </View>
        ) : failure !== null ? (
          <View style={styles.panel}>
            <AppText variant="section" style={styles.failureTitle}>
              {failure.title}
            </AppText>
            <AppText variant="meta" style={styles.steps}>
              {failure.body}
            </AppText>
            <Button
              variant="signal"
              onPress={() => void tryAgain()}
              loading={phoneBusy || starting}
            >
              {failure.action === "qr" ? t("connect.showQr") : t("common.tryAgain")}
            </Button>
            {failure.action === "qr" ? null : (
              <TextButton onPress={() => void requestQr()} color={colors.moss}>
                {t("connect.scanQrInstead")}
              </TextButton>
            )}
          </View>
        ) : codeView && !codeView.expired ? (
          <View style={styles.panel}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("connect.copyCodeAgain")}
              onPress={() => copyCode(codeView.code)}
              style={({ pressed }) => [
                styles.codeFrame,
                pressed ? { opacity: 0.7 } : null,
              ]}
            >
              <AppText variant="statement" style={styles.code}>
                {codeView.shownCode}
              </AppText>
              <AppText
                variant="micro"
                color={colors.moss}
                accessibilityLiveRegion="polite"
              >
                {codeCopied ? t("connect.copied") : t("connect.tapToCopyAgain")}
              </AppText>
            </Pressable>
            <Button
              variant="signal"
              onPress={() => void openWhatsAppForPairing()}
            >
              {t("connect.openWhatsApp")}
            </Button>
            {openNote ? <Notice tone="plain">{openNote}</Notice> : null}
            {notifyReady ? null : (
              <Notice tone="offline">
                {platform === "web"
                  ? t("connect.codeInClipboardWeb")
                  : t("connect.codeInClipboardNoNotify")}
              </Notice>
            )}
            <View style={styles.countdown}>
              <AppText variant="meta" accessibilityLiveRegion="polite">
                {codeView.expiring
                  ? t("connect.newCodeIn", { time: pairingCountdown(codeView) })
                  : t("connect.expiresIn", { time: pairingCountdown(codeView) })}
              </AppText>
              <TextButton
                onPress={() =>
                  void requestCodeFor(codeView.phoneNumber.replace(/\D/g, ""))
                }
                color={colors.moss}
              >
                {t("connect.newCode")}
              </TextButton>
            </View>
            <View style={styles.stepsList}>
              {pairingSteps(platform).map((step, index) => (
                <AppText key={step} variant="meta">
                  {index + 1}. {step}
                </AppText>
              ))}
            </View>
            <AppText variant="meta" color={colors.moss}>
              {t("connect.codeWorksOnce")}
            </AppText>
            <AppText variant="meta" color={colors.moss}>
              {formatPhone(codeView.phoneNumber)}
            </AppText>
            <TextButton
              onPress={() => {
                cancelAttempt();
                setPhone(lastPhone ?? "");
              }}
              color={colors.moss}
            >
              {t("connect.useAnotherNumber")}
            </TextButton>
          </View>
        ) : codeView ? (
          // The code is dead; never show it as something to type. The refresh
          // above is already asking for the next one, so "Try again" here is
          // only the escape hatch if that request fails.
          <View style={styles.panel}>
            <AppText variant="section" style={styles.failureTitle}>
              {t("connect.codeExpiredTitle")}
            </AppText>
            <AppText variant="meta" style={styles.steps}>
              {refreshing || starting
                ? t("connect.askingForNewCode")
                : t("connect.codeExpiredBody")}
            </AppText>
            <Button
              variant="signal"
              onPress={() => void requestCodeFor(codeView.phoneNumber.replace(/\D/g, ""))}
              loading={phoneBusy || starting}
            >
              {t("connect.getNewCode")}
            </Button>
            <TextButton onPress={() => void requestQr()} color={colors.moss}>
              {t("connect.scanQrInstead")}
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
                {t("connect.expiresIn", { time: formatCountdown(secondsLeft) })}
              </AppText>
              <TextButton
                onPress={() => void start({ restart: true })}
                color={colors.moss}
              >
                {t("connect.newCode")}
              </TextButton>
            </View>
            <AppText variant="meta" style={styles.steps}>
              {t("connect.qrSteps")}
            </AppText>
            <TextButton onPress={() => setShowQr(false)} color={colors.moss}>
              {t("connect.usePhoneNumberInstead")}
            </TextButton>
          </Animated.View>
        ) : showQr ? (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">{t("connect.codeExpiredRequestNew")}</Notice>
            ) : null}
            <AppText variant="meta" color={colors.moss}>
              {t("connect.preparingQr")}
            </AppText>
            <TextButton
              onPress={() => void start({ restart: true })}
              color={colors.moss}
            >
              {t("connect.newCode")}
            </TextButton>
            <TextButton onPress={() => setShowQr(false)} color={colors.moss}>
              {t("connect.usePhoneNumberInstead")}
            </TextButton>
          </View>
        ) : (
          <View style={styles.panel}>
            {expired ? (
              <Notice tone="warn">{t("connect.codeExpiredShowNew")}</Notice>
            ) : null}
            <Field
              label={t("connect.phoneNumber")}
              value={phone}
              onChangeText={(text) => {
                setPhone(text);
                if (phoneError) setPhoneError(null);
              }}
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              placeholder={country.region === "CZ" ? "777 123 456" : t("connect.yourNumber")}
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
                  accessibilityLabel={t("connect.countryAccessibility", { country: country.name, dial: country.dial })}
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
              {t("connect.showCode")}
            </Button>
            {pairing ? (
              <AppText variant="meta" color={colors.moss}>
                {t("connect.preparingCode")}
              </AppText>
            ) : null}
            <TextButton onPress={() => void requestQr()} color={colors.moss}>
              {t("connect.scanQrInstead")}
            </TextButton>
          </View>
        )}

      </ScrollView>

      <Sheet
        visible={countrySheet}
        onClose={() => setCountrySheet(false)}
        maxHeightRatio={0.8}
      >
        <AppText variant="section">{t("connect.country")}</AppText>
        <Field
          label={t("connect.search")}
          value={countryQuery}
          onChangeText={setCountryQuery}
          placeholder={t("connect.searchPlaceholder")}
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
              accessibilityLabel={t("connect.countryOption", { country: item.name, dial: item.dial })}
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
  stepsList: { gap: 4 },
  codeFrame: {
    alignItems: "center",
    borderWidth: 1,
    borderColor: colors.edge,
    paddingVertical: 26,
    paddingHorizontal: 16,
  },
  code: {
    fontFamily: MONO,
    fontSize: 34,
    lineHeight: 42,
    letterSpacing: 4,
  },
  failureTitle: { fontSize: 20, lineHeight: 26 },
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
