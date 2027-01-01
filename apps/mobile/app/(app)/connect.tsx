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
  pairingAttemptIsActive,
  pairingCountdown,
  pairingDeviceLabel as readDeviceLabel,
  pairingFailureCopy,
  pairingFlowPhase,
  pairingInputDigits,
  pairingPhoneLabel,
  pairingQrView,
  pairingRequestFailure,
  pairingScreenBranch,
  pairingView,
  type PairingFailureCopy,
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
  /** Localized copy for a failed start/refresh request. */
  const [requestFailure, setRequestFailure] = useState<PairingFailureCopy | null>(
    null,
  );
  /** Explicit Stop/Cancel was pressed; show the stopped state, not a form. */
  const [stopped, setStopped] = useState(false);
  /** Android edge-to-edge does not resize for the IME; see `useKeyboardInset`. */
  const keyboardInset = useKeyboardInset();

  const {
    whatsapp,
    qr,
    setWhatsapp,
    clearQr,
    pairingCode,
    clearPairingCode,
    pairingDeviceLabel: reportedDeviceLabel,
    pairingPhase,
    pairingPhoneNumber,
    applyPairing,
    syncPairing,
  } = realtime;

  useEffect(() => {
    let active = true;
    setLoading(true);
    void Promise.allSettled([readWhatsAppStatusOnce(), syncPairing()])
      .then(([statusResult]) => {
        if (!active) return;
        if (statusResult.status === "fulfilled") {
          setWhatsapp(statusResult.value);
          setError(null);
        } else {
          setError(describeError(statusResult.reason));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [setWhatsapp, syncPairing]);

  useEffect(() => {
    if (!qr && !pairingCode) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [qr, pairingCode]);

  useEffect(() => {
    return () => {
      clearQr();
      clearPairingCode();
    };
  }, [clearPairingCode, clearQr]);

  // Recover the phone number from a restarted/reloaded pairing code or server
  // pairing phase so the input survives a refresh or app reload.
  useEffect(() => {
    const raw =
      pairingCode?.phone_number?.trim() || pairingPhoneNumber?.trim();
    if (!raw) return;
    const digits = raw.replace(/\D/g, "");
    const restored =
      raw.startsWith("+") || digits.length < 8 ? raw : `+${digits}`;
    setLastPhone((current) => current ?? restored);
    setPhone((current) =>
      current.trim() === "" ? restored : current,
    );
  }, [pairingCode?.phone_number, pairingPhoneNumber]);

  // On reload the server can hand back a live QR or abandoned phase; reflect
  // it without overriding a later manual switch to the phone form.
  const qrHidden = useRef(false);
  const ignoreAbandoned = useRef(false);
  const seenQrKey = useRef<string | null>(null);
  useEffect(() => {
    if (!qr) return;
    const key = `${qr.qr}:${qr.expires_at}`;
    if (seenQrKey.current === key) return;
    seenQrKey.current = key;
    if (!showQr && !qrHidden.current && !pairingCode) setShowQr(true);
  }, [pairingCode, qr, showQr]);

  useEffect(() => {
    if (pairingPhase === "abandoned") {
      if (!ignoreAbandoned.current) setStopped(true);
    } else if (
      pairingPhase === "starting" ||
      pairingPhase === "code_ready" ||
      pairingPhase === "linked"
    ) {
      ignoreAbandoned.current = false;
      setStopped(false);
    }
    if (pairingPhase === "qr" && !showQr && !pairingCode && !stopped) {
      setShowQr(true);
    }
    // Only react to a server phase change, not to the user hiding the QR.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pairingPhase]);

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

  const codeView = pairingView(pairingCode, now);
  const qrView = pairingQrView(qr, now);
  /** The code only while WhatsApp still accepts it; dead codes never go to the shade. */
  const liveCode = codeView && !codeView.expired ? codeView.code : null;
  const connected = isWhatsAppConnected(whatsapp);
  const statusFailure = pairingFailureCopy(whatsapp);
  const failure = connected ? null : requestFailure ?? statusFailure;
  const busy = starting || phoneBusy;
  const flowInput = {
    status: whatsapp,
    codeView,
    qrView,
    showQr,
    starting: busy,
    stopped,
    failure,
  };
  const phase = pairingFlowPhase(flowInput);
  const branch = pairingScreenBranch(flowInput);
  const deviceLabel = reportedDeviceLabel ?? readDeviceLabel(whatsapp);
  const linkedDeviceLabel =
    deviceLabel ??
    pairingPhoneLabel(whatsapp?.phone_number);
  const qrSize = Math.min(240, width - 140);
  const platform = pairingPlatform(Platform.OS);

  /** The code the shade is showing, so a refresh replaces it instead of stacking. */
  const postedCode = useRef<string | null>(null);
  /**
   * A pairing attempt (phone or QR) was started and has not linked yet.
   * Leaving the screen with this set tells the bridge to stop, so it does not
   * keep a socket open until timeout.
   */
  const pairingAttempt = useRef(false);
  /** Ignore late responses from a request the user already cancelled. */
  const attemptSeq = useRef(0);
  const latestStatus = useRef(whatsapp);
  latestStatus.current = whatsapp;
  if (connected) pairingAttempt.current = false;

  // A pairing recovered on mount/resume/WS replay is still an active attempt:
  // leaving the screen must abandon it just like a locally started one.
  useEffect(() => {
    const active = pairingAttemptIsActive({
      connected,
      stopped,
      phase: pairingPhase,
      hasCode: pairingCode !== null,
      hasQr: qr !== null,
    });
    if (active) {
      pairingAttempt.current = true;
    } else if (
      connected ||
      stopped ||
      pairingPhase === "failed" ||
      pairingPhase === "expired" ||
      pairingPhase === "abandoned" ||
      pairingPhase === "linked"
    ) {
      pairingAttempt.current = false;
    }
  }, [connected, stopped, pairingPhase, pairingCode, qr]);

  useEffect(() => {
    if (!connected) return;
    setRequestFailure(null);
    setStopped(false);
    setShowQr(false);
  }, [connected]);

  const start = useCallback(
    async (request?: {
      phoneNumber?: string;
      restart?: boolean;
      replace?: boolean;
    }) => {
      const seq = ++attemptSeq.current;
      ignoreAbandoned.current = false;
      setStarting(true);
      setError(null);
      setRequestFailure(null);
      setStopped(false);
      clearQr();
      clearPairingCode();
      // A phone number or an explicit QR restart starts a pairing attempt.
      pairingAttempt.current = Boolean(
        request?.phoneNumber !== undefined || request?.restart,
      );
      if (request?.phoneNumber || request?.restart) {
        setShowQr(request?.restart === true && request?.phoneNumber === undefined);
        qrHidden.current = false;
      }
      try {
        let nextStatus: WhatsAppStatus | null = null;
        let applied = false;
        if (request?.phoneNumber !== undefined) {
          const snapshot = await api.refreshWhatsAppPairing({
            phoneNumber: request.phoneNumber,
            ...(request.replace ? { replace: true } : {}),
          });
          if (seq !== attemptSeq.current) return;
          // Apply the code/status from the refresh response immediately; a
          // missed WS event or failing follow-up GET cannot lose it.
          applyPairing(snapshot);
          applied = true;
          nextStatus = snapshot.status;
        } else {
          nextStatus = await api.startWhatsApp(request);
          if (seq !== attemptSeq.current) return;
        }
        if (nextStatus && !applied) setWhatsapp(nextStatus);
        // Reconcile and ask for a WS replay in the background.
        void syncPairing();
      } catch (cause) {
        if (seq !== attemptSeq.current) return;
        setRequestFailure(pairingRequestFailure(cause));
      } finally {
        if (seq === attemptSeq.current) setStarting(false);
      }
    },
    [applyPairing, clearPairingCode, clearQr, setWhatsapp, syncPairing],
  );

  async function requestCodeFor(digits: string) {
    setPhoneBusy(true);
    setPhoneError(null);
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
   * Abandon the attempt: drop the code/QR from the screen first (it is dead
   * the moment the socket stops) and tell the bridge to stop, so it does not
   * sit in "attempting registration" until the socket times out.
   */
  const cancelAttempt = useCallback(() => {
    attemptSeq.current += 1;
    pairingAttempt.current = false;
    setStarting(false);
    setPhoneBusy(false);
    setStopped(true);
    setRequestFailure(null);
    setError(null);
    setShowQr(false);
    qrHidden.current = true;
    clearPairingCode();
    clearQr();
    void api
      .stopWhatsApp()
      .then((status) => setWhatsapp(status))
      .catch(() => {
        // The attempt dies with the next start either way.
      });
  }, [clearPairingCode, clearQr, setWhatsapp]);

  // Leaving the screen with a pairing attempt still open leaves the bridge
  // waiting; stop it. A connected/reconnecting account is untouched
  // (`/whatsapp/stop` refuses to unlink). The notice goes with it.
  useEffect(() => {
    return () => {
      void dismissPairingNotice();
      if (!pairingAttempt.current) return;
      if (
        latestStatus.current?.state === "connected" ||
        latestStatus.current?.state === "reconnecting"
      ) {
        return;
      }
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
    const code = pairingNoticeCode({
      liveCode,
      requesting: busy,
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
  }, [busy, liveCode, whatsapp?.state, platform]);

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
    void syncPairing();
    void dismissPairingNotice();
    clearPairingCode();
    router.replace("/(app)");
  }, [whatsapp?.state, pairingCode, clearPairingCode, router, syncPairing]);

  async function tryAgain() {
    if (failure === null) return;
    if (failure.action === "edit_number") {
      editNumber();
      return;
    }
    if (failure.action === "qr") {
      await requestQr();
      return;
    }
    const known = codeView?.phoneNumber ?? whatsapp?.phone_number ?? null;
    const digits = known
      ? digitsOf(known)
      : phoneInputDigits(lastPhone) || resolved;
    if (digits.length < 8) {
      showPhoneForm();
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
    qrHidden.current = false;
    setShowQr(true);
    setStopped(false);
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
              .then((snapshot) => {
                applyPairing(snapshot);
                clearQr();
                clearPairingCode();
                setShowQr(false);
                setStopped(false);
                setRequestFailure(null);
                qrHidden.current = false;
              })
              .catch((cause: unknown) => setError(describeError(cause)))
              .finally(() => setUnlinking(false));
          },
        },
      ],
    });
  }, [applyPairing, clearPairingCode, clearQr, dialog, t]);

  const whatsappUi = whatsappUiState(whatsapp);
  const pairing = isWhatsAppPairing(whatsapp);
  const reconnecting = whatsappUi === "reconnecting";
  const phoneHint =
    resolved.length >= 8
      ? t("connect.willUseNumber", { phone: formatPhone(`+${resolved}`) })
      : t("connect.addDialCode", { dialCode });

  function digitsOf(raw: string | null | undefined): string {
    return (raw ?? "").replace(/\D/g, "");
  }

  /** Resolve a typed national/local number with the selected country code. */
  function phoneInputDigits(raw: string | null | undefined): string {
    return pairingInputDigits(raw, country.region);
  }

  /** Digits from the server-normalized number, then the typed input. */
  function knownPhoneDigits(): string {
    return (
      digitsOf(codeView?.phoneNumber) ||
      digitsOf(whatsapp?.phone_number) ||
      digitsOf(pairingPhoneNumber) ||
      phoneInputDigits(lastPhone) ||
      resolved
    );
  }

  /** Explicit New code: never called by a timer, never silently. */
  async function refreshCode(raw?: string | null) {
    const digits = digitsOf(raw) || knownPhoneDigits();
    if (digits.length >= 8 && digits.length <= 15) {
      await requestCodeFor(digits);
      return;
    }
    showPhoneForm();
  }

  function showPhoneForm() {
    // The stop request may answer with an `abandoned` phase later; the person
    // explicitly asked to edit the number, so do not flip back to stopped.
    ignoreAbandoned.current = true;
    cancelAttempt();
    setStopped(false);
    setShowQr(false);
    qrHidden.current = true;
    setPhone((current) => current.trim() || lastPhone || "");
  }

  function editNumber() {
    showPhoneForm();
    setPhone(lastPhone ?? "");
  }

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
              <AppText variant="meta">
                {pairingPhoneLabel(whatsapp.phone_number) ??
                  whatsapp.phone_number}
              </AppText>
            ) : null}
          </View>
          <AppText variant="statement" style={styles.statement}>
            {connected
              ? t("connect.connected")
              : reconnecting
                ? t("status.whatsappReconnectingBody")
                : phase === "failed"
                  ? t("common.tryAgain")
                  : phase === "waiting_approval"
                    ? codeView && !codeView.expired
                      ? t("connect.enterCode")
                      : t("connect.scanFromPhone")
                    : phase === "expired"
                      ? t("connect.codeExpiredTitle")
                      : phase === "stopped"
                        ? t("connect.pairingStoppedTitle")
                        : phase === "requesting"
                          ? t("connect.requestingCode")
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

        {branch === "connected" ? (
          <View style={styles.panel}>
            <AppText variant="body">{t("connect.newMessagesHere")}</AppText>
            {linkedDeviceLabel ? (
              <AppText variant="meta" color={colors.moss}>
                {t("connect.linkedDevice", { device: linkedDeviceLabel })}
              </AppText>
            ) : null}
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
        ) : branch === "failure" && failure !== null ? (
          <View style={styles.panel}>
            <AppText
              variant="section"
              style={styles.failureTitle}
              accessibilityLiveRegion="polite"
            >
              {failure.title}
            </AppText>
            <AppText variant="meta" style={styles.steps}>
              {failure.body}
            </AppText>
            <Button
              variant={failure.action === "unlink" ? "danger" : "signal"}
              onPress={() => {
                if (failure.action === "unlink") {
                  unlink();
                  return;
                }
                void tryAgain();
              }}
              loading={
                failure.action === "unlink"
                  ? unlinking
                  : phoneBusy || starting
              }
            >
              {failure.action === "qr"
                ? t("connect.showQr")
                : failure.action === "edit_number"
                  ? t("connect.useAnotherNumber")
                  : failure.action === "unlink"
                    ? t("connect.unlinkWhatsApp")
                    : t("common.tryAgain")}
            </Button>
            {failure.action === "qr" || failure.action === "unlink" ? null : (
              <TextButton
                onPress={() => void requestQr()}
                color={colors.moss}
                disabled={busy}
              >
                {t("connect.scanQrInstead")}
              </TextButton>
            )}
          </View>
        ) : branch === "code" && codeView !== null ? (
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
            <AppText
              variant="meta"
              color={colors.moss}
              accessibilityLiveRegion="polite"
            >
              {t("connect.waitingForApproval")}
            </AppText>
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
              <AppText
                variant="meta"
                accessibilityLabel={t("connect.expiresIn", {
                  time: pairingCountdown(codeView),
                })}
              >
                {t("connect.expiresIn", { time: pairingCountdown(codeView) })}
              </AppText>
              <TextButton
                onPress={() => void refreshCode(codeView.phoneNumber)}
                color={colors.moss}
                disabled={busy}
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
            {codeView.phoneNumber ? (
              <AppText variant="meta" color={colors.moss}>
                {pairingPhoneLabel(codeView.phoneNumber) ??
                  codeView.phoneNumber}
              </AppText>
            ) : null}
            <Button variant="outline" onPress={cancelAttempt}>
              {t("connect.stopPairing")}
            </Button>
            <TextButton onPress={editNumber} color={colors.moss}>
              {t("connect.useAnotherNumber")}
            </TextButton>
          </View>
        ) : branch === "code_expired" && codeView !== null ? (
          // The code is dead; never show it as something to type and never
          // request another one behind the user's back.
          <View style={styles.panel}>
            <AppText
              variant="section"
              style={styles.failureTitle}
              accessibilityLiveRegion="polite"
            >
              {t("connect.codeExpiredTitle")}
            </AppText>
            <AppText variant="meta" style={styles.steps}>
              {t("connect.codeExpiredBody")}
            </AppText>
            <Button
              variant="signal"
              onPress={() => void refreshCode(codeView.phoneNumber)}
              loading={phoneBusy || starting}
            >
              {t("connect.getNewCode")}
            </Button>
            <TextButton onPress={() => void requestQr()} color={colors.moss}>
              {t("connect.scanQrInstead")}
            </TextButton>
            <TextButton onPress={editNumber} color={colors.moss}>
              {t("connect.useAnotherNumber")}
            </TextButton>
          </View>
        ) : branch === "stopped" ? (
          <View style={styles.panel}>
            <AppText
              variant="section"
              style={styles.failureTitle}
              accessibilityLiveRegion="polite"
            >
              {t("connect.pairingStoppedTitle")}
            </AppText>
            <AppText variant="meta" style={styles.steps}>
              {t("connect.pairingStoppedBody")}
            </AppText>
            {knownPhoneDigits().length >= 8 ? (
              <Button
                variant="signal"
                onPress={() => void refreshCode()}
                loading={phoneBusy || starting}
              >
                {t("connect.getNewCode")}
              </Button>
            ) : null}
            <Button variant="outline" onPress={editNumber}>
              {t("connect.useAnotherNumber")}
            </Button>
            <TextButton onPress={() => void requestQr()} color={colors.moss}>
              {t("connect.scanQrInstead")}
            </TextButton>
          </View>
        ) : branch === "qr" && qrView !== null ? (
          <Animated.View
            entering={reduced ? undefined : FadeIn.duration(220)}
            style={styles.qrPanel}
          >
            <Animated.View
              entering={reduced ? undefined : ZoomIn.duration(220).delay(40)}
              style={styles.qrFrame}
            >
              <View
                accessible
                accessibilityRole="image"
                accessibilityLabel={t("connect.qrAccessibility")}
              >
                <QRCode
                  value={qrView.qr}
                  size={qrSize}
                  color={colors.paper}
                  backgroundColor={colors.ink}
                  ecl="M"
                />
              </View>
            </Animated.View>
            <View style={styles.countdown}>
              {qrView.expiresAt !== null ? (
                <AppText
                  variant="meta"
                  accessibilityLabel={t("connect.expiresIn", {
                    time: formatCountdown(qrView.secondsLeft),
                  })}
                >
                  {t("connect.expiresIn", {
                    time: formatCountdown(qrView.secondsLeft),
                  })}
                </AppText>
              ) : null}
              <TextButton
                onPress={() => void requestQr()}
                color={colors.moss}
                disabled={busy}
              >
                {t("connect.refreshQr")}
              </TextButton>
            </View>
            <AppText variant="meta" style={styles.steps}>
              {t("connect.qrSteps")}
            </AppText>
            <Button variant="outline" onPress={cancelAttempt}>
              {t("connect.stopPairing")}
            </Button>
            <TextButton
              onPress={showPhoneForm}
              color={colors.moss}
            >
              {t("connect.usePhoneNumberInstead")}
            </TextButton>
          </Animated.View>
        ) : branch === "qr_expired" ? (
          <View style={styles.panel}>
            <Notice tone="warn">{t("connect.codeExpiredRequestNew")}</Notice>
            <Button
              variant="signal"
              onPress={() => void requestQr()}
              loading={busy}
            >
              {t("connect.refreshQr")}
            </Button>
            <Button variant="outline" onPress={showPhoneForm}>
              {t("connect.usePhoneNumberInstead")}
            </Button>
          </View>
        ) : branch === "requesting" ? (
          <View style={styles.panel}>
            <AppText variant="meta" color={colors.moss} accessibilityLiveRegion="polite">
              {showQr
                ? t("connect.preparingQr")
                : starting
                  ? t("connect.requestingCode")
                  : t("connect.preparingCode")}
            </AppText>
            <Button variant="outline" onPress={cancelAttempt}>
              {t("connect.stopPairing")}
            </Button>
            {showQr ? (
              <>
                <Button
                  variant="signal"
                  onPress={() => void requestQr()}
                  loading={busy}
                >
                  {t("connect.refreshQr")}
                </Button>
                <TextButton
                  onPress={showPhoneForm}
                  color={colors.moss}
                >
                  {t("connect.usePhoneNumberInstead")}
                </TextButton>
              </>
            ) : null}
          </View>
        ) : (
          <View style={styles.panel}>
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
