//Co-created by ai DeepSeek V4.1 Flash 1017
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, View, useWindowDimensions } from "react-native";
import QRCode from "react-native-qrcode-svg";
import Animated, {
  FadeIn,
  ZoomIn,
  useReducedMotion,
} from "react-native-reanimated";

import { AppText } from "@/components/ui/app-text";
import { Button, TextButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Sheet } from "@/components/ui/sheet";
import { qrFailureCopy } from "@/lib/accounts-copy";
import { api, describeError } from "@/lib/api";
import {
  qrAfterStatus,
  qrShouldPoll,
  qrStartErrorCopy,
} from "@/lib/account-qr";
import { useI18n } from "@/lib/i18n";
import {
  QR_POLL_MS,
  qrAcceptsScan,
  qrSecondsLeft,
  startedQrFlow,
  type AccountQrFlow,
} from "@/lib/beta";
import { formatCountdown } from "@/lib/format";
import { colors } from "@/lib/theme";
import type { BridgeAccount } from "@/lib/types";

/**
 * A QR sign-in for a network that approves the login from its own app
 * (Discord's remote auth). There is nothing to type, so the sheet holds the
 * code and asks the server every couple of seconds whether the scan landed.
 *
 * The account already exists by the time this opens; `onCancel` is expected to
 * delete that half-created account, the same way a cancelled code login is
 * thrown away. `dismissible` stays off so a stray swipe cannot leave the
 * account behind without a decision.
 */
export function AccountQrSheet({
  account,
  onConnected,
  onCancel,
  onPassword,
}: {
  /** The account created for this sign-in; null keeps the sheet closed. */
  account: BridgeAccount | null;
  onConnected: () => void;
  onCancel: () => void;
  /** Switch away from the refused QR path to Discord's email + password flow. */
  onPassword?: () => void;
}) {
  const reduced = useReducedMotion();
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const [flow, setFlow] = useState<AccountQrFlow | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Bumped on foreground so a pending poll runs immediately. */
  const [foregroundNonce, setForegroundNonce] = useState(0);
  const immediatePoll = useRef(false);
  /** A scan that landed must not be deleted when the sheet goes away. */
  const reported = useRef(false);
  const flowRef = useRef<AccountQrFlow | null>(null);
  flowRef.current = flow;

  const id = account?.id ?? null;

  const start = useCallback(async (accountId: string) => {
    setStarting(true);
    setError(null);
    try {
      const answer = await api.startAccountLoginQr(accountId);
      setFlow(startedQrFlow(answer));
      setNow(Date.now());
    } catch (cause) {
      setFlow(null);
      setError(
        qrStartErrorCopy(cause, qrFailureCopy(describeError(cause))),
      );
    } finally {
      setStarting(false);
    }
  }, []);

  // A new account (or reopening the sheet) always starts from a fresh ticket.
  useEffect(() => {
    reported.current = false;
    setFlow(null);
    setError(null);
    if (id) void start(id);
  }, [id, start]);

  // Resume the countdown and poll immediately when the sheet returns to the
  // foreground; an expired ticket is never refreshed automatically.
  useEffect(() => {
    if (!account) return;
    const subscription = AppState.addEventListener("change", (next) => {
      if (next !== "active") return;
      setNow(Date.now());
      if (qrShouldPoll(flowRef.current, Date.now())) {
        immediatePoll.current = true;
        setForegroundNonce((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, [account]);

  // Poll while the ticket is pending; connected/expired end the wait. A failed
  // poll keeps the QR on screen and retries unless the code ran out.
  useEffect(() => {
    if (!id || flow?.phase !== "pending") return;
    if (!qrShouldPoll(flow, Date.now())) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let current = flow;
    const poll = async () => {
      if (!qrShouldPoll(current, Date.now())) return;
      try {
        const status = await api.accountLoginQr(id);
        if (!live) return;
        setError(null);
        const next = qrAfterStatus(current, status, Date.now());
        current = next.flow;
        setFlow(current);
        setNow(Date.now());
        if (next.pollAgain) {
          timer = setTimeout(() => void poll(), QR_POLL_MS);
        }
      } catch (cause) {
        // A failed poll is not a failed sign-in: keep the code on screen and
        // let the person ask for it again; retry while the code is still good.
        if (!live) return;
        setError(qrFailureCopy(describeError(cause)));
        if (qrShouldPoll(current, Date.now())) {
          timer = setTimeout(() => void poll(), QR_POLL_MS);
        }
      }
    };
    const delay = immediatePoll.current ? 0 : QR_POLL_MS;
    immediatePoll.current = false;
    timer = setTimeout(() => void poll(), delay);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
    // `qr` is in the deps so asking for a new ticket after a failed poll starts
    // a fresh poll chain even though the phase stayed `pending`.
  }, [id, flow?.phase, flow?.qr, foregroundNonce]);

  useEffect(() => {
    if (flow?.phase !== "connected" || reported.current) return;
    reported.current = true;
    onConnected();
  }, [flow?.phase, onConnected]);

  // The countdown only needs to tick while the code is on screen.
  useEffect(() => {
    if (!account || flow?.phase !== "pending") return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [account, flow?.phase]);

  const secondsLeft = qrSecondsLeft(flow, now);
  const scannable = qrAcceptsScan(flow, now);
  const expired =
    flow?.phase === "expired" || (flow?.phase === "pending" && !scannable);
  const failed = flow?.phase === "error";
  const qrSize = Math.min(220, width - 140);

  return (
    <Sheet
      visible={account !== null}
      onClose={onCancel}
      dismissible={false}
      maxHeightRatio={0.9}
    >
      <View style={styles.panel}>
        <AppText variant="section">{t("accounts.scanTitle")}</AppText>
        <Notice tone="warn">{t("accounts.discordQrRefused")}</Notice>
        {scannable ? null : (
          <AppText variant="meta">{t("accounts.scanPhoneBody")}</AppText>
        )}

        {scannable && flow?.qr ? (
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
                accessibilityLabel={t("accounts.scanQrLabel")}
              >
                <QRCode
                  value={flow.qr}
                  size={qrSize}
                  color={colors.paper}
                  backgroundColor={colors.ink}
                  ecl="M"
                />
              </View>
            </Animated.View>
            {flow.expires_at ? (
              <AppText
                variant="meta"
                accessibilityLabel={t("accounts.expiresIn", {
                  time: formatCountdown(secondsLeft),
                })}
              >
                {t("accounts.expiresIn", { time: formatCountdown(secondsLeft) })}
              </AppText>
            ) : null}
            <AppText variant="meta" style={styles.steps}>
              {flow.detail ?? t("accounts.scanSteps")}
            </AppText>
          </Animated.View>
        ) : flow === null && !error ? (
          <AppText variant="meta" color={colors.moss}>
            {t("accounts.preparingQr")}
          </AppText>
        ) : null}

        {expired ? (
          <Notice tone="warn">
            <AppText variant="meta" accessibilityLiveRegion="polite">
              {t("accounts.codeExpiredShowNew")}
            </AppText>
          </Notice>
        ) : null}
        {failed ? (
          <Notice tone="danger">
            {qrFailureCopy(flow?.detail ?? t("accounts.discordFinishFailed"))}
          </Notice>
        ) : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        {onPassword && (expired || failed || error) ? (
          <Button variant="signal" onPress={onPassword}>
            <AppText variant="button" color={colors.accentInk}>
              {t("accounts.signInWithEmail")}
            </AppText>
          </Button>
        ) : null}

        {expired || failed || error ? (
          <Button
            variant="outline"
            onPress={() => {
              if (id) void start(id);
            }}
            loading={starting}
          >
            {t("accounts.newQr")}
          </Button>
        ) : null}

        <TextButton onPress={onCancel} color={colors.danger}>
          {t("common.cancel")}
        </TextButton>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  panel: { gap: 14, paddingTop: 4 },
  qrPanel: { alignItems: "center", gap: 12 },
  qrFrame: {
    padding: 16,
    borderWidth: 1,
    borderColor: colors.edge,
    backgroundColor: colors.ink,
  },
  steps: { maxWidth: 320 },
});
