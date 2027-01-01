"use client";

import QRCode from "react-qr-code";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useAuth } from "@/components/providers";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { Field, inputClass } from "@/components/ui/field";
import { AlertIcon, ExternalIcon, RetryIcon } from "@/components/ui/icons";
import {
  refreshWhatsAppPairing,
  startWhatsAppSessionWithPairing,
  stopWhatsAppSessionWithPairing,
  subscribeWhatsAppPairing,
  type WhatsAppPairingSnapshot,
} from "@/components/whatsapp-session";
import { ApiError, api } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  pairingPhoneForRefresh,
  pairingScreenModel,
} from "@/lib/whatsapp-pairing";
import {
  WHATSAPP_COUNTRIES,
  WHATSAPP_RECONNECTING_BODY,
  countryForRegion,
  flagEmoji,
  isWhatsAppConnected,
  isWhatsAppLinked,
  isWhatsAppPairing,
  isWhatsAppReconnecting,
  pairingCountdown,
  pairingStateFromStatus,
  preferredPhoneRegion,
  toInternationalDigits,
  whatsappActionErrorMessage,
  whatsappReconnectingCopy,
  whatsappUiState,
  type WhatsAppCountry,
  type WhatsAppPairingState,
} from "@/lib/whatsapp-status";

interface WhatsAppPanelProps {
  open: boolean;
  onClose: () => void;
}

const SIGNAL_BUTTON =
  "yord-button yord-button-signal w-full transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed";
const TEXT_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl px-3 text-[15px] font-medium text-moss transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:cursor-not-allowed disabled:opacity-45";
const COUNTRY_BUTTON =
  "inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl border border-edge bg-paper-raised px-3 text-[15px] text-ink transition-colors focus-visible:border-signal focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal/35 disabled:opacity-45";

function browserRegion(): string {
  const locale =
    typeof navigator !== "undefined" ? navigator.language : undefined;
  let timeZone: string | undefined;
  try {
    timeZone =
      typeof Intl !== "undefined"
        ? Intl.DateTimeFormat().resolvedOptions().timeZone
        : undefined;
  } catch {
    timeZone = undefined;
  }
  return preferredPhoneRegion(locale, timeZone);
}

export function WhatsAppPanel({ open, onClose }: WhatsAppPanelProps) {
  const { token } = useAuth();
  const {
    readyCount,
    bridgeStatus,
    setBridgeStatus,
    qr,
    clearQr,
    pairingCode,
    pairingState,
    setPairingState,
    clearPairingCode,
  } = useRealtime();
  const { t, locale } = useI18n();

  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [confirmRefresh, setConfirmRefresh] = useState(false);
  const [pendingRefreshDigits, setPendingRefreshDigits] = useState<string | null>(
    null,
  );

  const [showQr, setShowQr] = useState(false);
  const [editNumber, setEditNumber] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [codeCopied, setCodeCopied] = useState(false);
  const [openNote, setOpenNote] = useState<string | null>(null);

  const [phone, setPhone] = useState("");
  const [phoneBusy, setPhoneBusy] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [lastPhone, setLastPhone] = useState<string | null>(null);
  const [country, setCountry] = useState<WhatsAppCountry>(() =>
    countryForRegion("CZ"),
  );
  const [countryOpen, setCountryOpen] = useState(false);
  const [countryQuery, setCountryQuery] = useState("");

  const tokenRef = useRef(token);
  tokenRef.current = token;
  const copiedTimer = useRef<number | null>(null);
  const recoveryRef = useRef({ inFlight: false, lastAt: 0 });

  useEffect(() => {
    setCountry(countryForRegion(browserRegion()));
  }, []);

  const uiState = whatsappUiState(bridgeStatus);
  const connected = isWhatsAppConnected(bridgeStatus);
  const reconnecting = isWhatsAppReconnecting(bridgeStatus);
  const pairing = isWhatsAppPairing(bridgeStatus);
  const linked = isWhatsAppLinked(bridgeStatus);
  const busy = starting || refreshing || phoneBusy;
  const busyButton = busy || stopping;

  const model = useMemo(
    () =>
      pairingScreenModel({
        status: bridgeStatus,
        pairingState,
        pairingCode,
        now,
        locale,
        starting,
        refreshing,
        unavailable,
        showQr,
        qr,
        editNumber,
      }),
    [
      bridgeStatus,
      pairingState,
      pairingCode,
      now,
      locale,
      starting,
      refreshing,
      unavailable,
      showQr,
      qr,
      editNumber,
    ],
  );
  const codeView = model.codeView;
  const failure = model.failure;

  const dialCode = country.dial;
  const resolved = toInternationalDigits(phone, country.region);
  const filteredCountries = useMemo(() => {
    const query = countryQuery.trim().toLowerCase().replace(/^\+/, "");
    if (query === "") return WHATSAPP_COUNTRIES;
    return WHATSAPP_COUNTRIES.filter(
      (item) =>
        item.name.toLowerCase().includes(query) ||
        item.dial.startsWith(query),
    );
  }, [countryQuery]);

  const applySnapshot = useCallback(
    (snapshot: WhatsAppPairingSnapshot | null) => {
      if (!snapshot) return;
      if (snapshot.status) setBridgeStatus(snapshot.status);
      if (snapshot.pairing) {
        setPairingState(snapshot.pairing);
        if (snapshot.pairing.phoneNumber) {
          setLastPhone((current) => current ?? snapshot.pairing?.phoneNumber ?? null);
        }
      } else if (snapshot.deviceName) {
        const statusPhase = isWhatsAppConnected(snapshot.status)
          ? "linked"
          : isWhatsAppPairing(snapshot.status)
            ? "requesting"
            : "idle";
        setPairingState({
          phase: statusPhase,
          status: snapshot.status?.state ?? null,
          code: null,
          phoneNumber: snapshot.status?.phone_number ?? null,
          expiresAt: null,
          error: snapshot.status?.last_error ?? null,
          errorCode: snapshot.status?.last_error_code ?? null,
          deviceName: snapshot.deviceName,
          updatedAt: snapshot.status?.updated_at ?? null,
          sequence: snapshot.status?.sequence ?? null,
          explicit: true,
        });
      }
    },
    [setBridgeStatus, setPairingState],
  );

  const recoverPairing = useCallback(async () => {
    if (!open) return;
    const nowMs = Date.now();
    if (
      recoveryRef.current.inFlight ||
      nowMs - recoveryRef.current.lastAt < 350
    ) {
      return;
    }
    recoveryRef.current.inFlight = true;
    recoveryRef.current.lastAt = nowMs;
    try {
      const snapshot = await subscribeWhatsAppPairing(tokenRef.current);
      if (snapshot) applySnapshot(snapshot);
    } catch {
      // Recovery is best-effort: status polling and WS replay still work.
    } finally {
      recoveryRef.current.inFlight = false;
    }
  }, [open, applySnapshot]);

  /* --------------------------------------------------------------- status */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api
      .whatsappStatus()
      .then((status) => {
        if (cancelled) return;
        setBridgeStatus(status);
        setUnavailable(false);
        const extended = pairingStateFromStatus(status);
        if (extended) setPairingState(extended);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
          setUnavailable(true);
        } else {
          setError(
            whatsappActionErrorMessage(cause, locale, "start"),
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    subscribeWhatsAppPairing(tokenRef.current, controller.signal)
      .then((snapshot) => {
        if (cancelled || !snapshot) return;
        applySnapshot(snapshot);
      })
      .catch(() => {
        // The pairing endpoints may be unavailable on older servers.
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    open,
    setBridgeStatus,
    setPairingState,
    applySnapshot,
    locale,
  ]);

  // WS reconnect/replay: recover the authoritative pairing state over REST.
  useEffect(() => {
    if (!open || readyCount === 0) return;
    void recoverPairing();
  }, [open, readyCount, recoverPairing]);

  // Tab focus, visibility resume and network return recover code/expiry.
  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onFocus = () => void recoverPairing();
    const onVisibility = () => {
      if (typeof document === "undefined" || document.visibilityState !== "hidden") {
        void recoverPairing();
      }
    };
    const onOnline = () => void recoverPairing();
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [open, recoverPairing]);

  /* ------------------------------------------- pairing code timer */

  useEffect(() => {
    if (!qr && !pairingCode && !pairingState?.expiresAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [qr, pairingCode, pairingState?.expiresAt]);

  useEffect(() => {
    if (connected) {
      setShowQr(false);
      setEditNumber(false);
      setConfirmRefresh(false);
      setPendingRefreshDigits(null);
    }
  }, [connected]);

  // Closing the modal keeps the server-side code alive so reopening recovers
  // it; the explicit Stop pairing / Use another number actions call stop.
  useEffect(() => {
    if (!open) return;
    return () => {
      setCodeCopied(false);
      setOpenNote(null);
      setCountryOpen(false);
      setShowQr(false);
      setEditNumber(false);
      setPhoneError(null);
      setConfirmRefresh(false);
      setPendingRefreshDigits(null);
      clearQr();
    };
  }, [open, clearQr]);

  /* ------------------------------------------------------------- actions */

  async function requestCode() {
    if (resolved.length < 8 || resolved.length > 15) {
      setPhoneError(t("connect.phoneTooShort", { dialCode }));
      return;
    }
    setLastPhone(phone.trim());
    setEditNumber(false);
    setShowQr(false);
    setStarting(true);
    setPhoneBusy(true);
    setError(null);
    setPhoneError(null);
    try {
      const snapshot = await startWhatsAppSessionWithPairing(tokenRef.current, {
        phoneNumber: resolved,
      });
      applySnapshot(snapshot);
      if (snapshot.pairing?.phoneNumber) {
        setLastPhone((current) => current ?? snapshot.pairing?.phoneNumber ?? null);
      }
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "start"));
      }
    } finally {
      setStarting(false);
      setPhoneBusy(false);
    }
  }

  async function requestCodeFor(digits: string) {
    setRefreshing(true);
    setPhoneBusy(true);
    setError(null);
    setPhoneError(null);
    setEditNumber(false);
    try {
      const snapshot = await refreshWhatsAppPairing(tokenRef.current, {
        phoneNumber: digits,
      });
      applySnapshot(snapshot);
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "refresh"));
      }
    } finally {
      setRefreshing(false);
      setPhoneBusy(false);
    }
  }

  async function requestQr() {
    setShowQr(true);
    setEditNumber(false);
    setStarting(true);
    setError(null);
    clearQr();
    clearPairingCode();
    try {
      const snapshot = await startWhatsAppSessionWithPairing(tokenRef.current, {
        restart: true,
      });
      applySnapshot(snapshot);
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "start"));
      }
    } finally {
      setStarting(false);
    }
  }

  async function reconnectSession() {
    setStarting(true);
    setError(null);
    try {
      const snapshot = await startWhatsAppSessionWithPairing(tokenRef.current);
      applySnapshot(snapshot);
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "start"));
      }
    } finally {
      setStarting(false);
    }
  }

  async function stopPairing(options?: { editNumber?: boolean }) {
    setStopping(true);
    setError(null);
    const previousPairing = pairingState;
    const digits = pairingPhoneForRefresh({
      codeView,
      pairingState,
      status: bridgeStatus,
      lastPhone,
      resolved,
    });
    try {
      const snapshot = await stopWhatsAppSessionWithPairing(tokenRef.current);
      if (snapshot.status) setBridgeStatus(snapshot.status);
      const stillLinked =
        snapshot.status?.state === "connected" ||
        snapshot.status?.state === "reconnecting" ||
        snapshot.pairing?.phase === "linked";
      if (stillLinked) {
        if (snapshot.pairing) setPairingState(snapshot.pairing);
        else if (snapshot.status) {
          setPairingState({
            phase: "linked",
            status: snapshot.status.state,
            code: null,
            phoneNumber: previousPairing?.phoneNumber ?? snapshot.status.phone_number,
            expiresAt: null,
            error: snapshot.status.last_error,
            errorCode: snapshot.status.last_error_code ?? null,
            deviceName:
              snapshot.deviceName ?? previousPairing?.deviceName ?? null,
            updatedAt: snapshot.status.updated_at,
            sequence: snapshot.status.sequence ?? previousPairing?.sequence ?? null,
            explicit: false,
          });
        }
        setShowQr(false);
        setEditNumber(false);
        setConfirmRefresh(false);
        setPendingRefreshDigits(null);
        return;
      }
      const stoppedState: WhatsAppPairingState = {
        phase: "stopped",
        status: "stopped",
        code: null,
        phoneNumber:
          previousPairing?.phoneNumber ??
          snapshot.pairing?.phoneNumber ??
          (digits ? `+${digits}` : null),
        expiresAt: null,
        error: null,
        errorCode: null,
        deviceName:
          snapshot.deviceName ?? previousPairing?.deviceName ?? null,
        updatedAt: snapshot.status?.updated_at ?? new Date().toISOString(),
        sequence: snapshot.status?.sequence ?? previousPairing?.sequence ?? null,
        explicit: true,
      };
      setPairingState(stoppedState);
      setShowQr(false);
      clearQr();
      setConfirmRefresh(false);
      setPendingRefreshDigits(null);
      if (options?.editNumber) {
        setEditNumber(true);
        setPhone(lastPhone ?? "");
      } else {
        setEditNumber(false);
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "stop"));
      }
    } finally {
      setStopping(false);
    }
  }

  function requestNewCode() {
    const digits = pairingPhoneForRefresh({
      codeView,
      pairingState,
      status: bridgeStatus,
      lastPhone,
      resolved,
    });
    if (!digits) {
      setEditNumber(true);
      setShowQr(false);
      return;
    }
    if (model.screen === "code") {
      setPendingRefreshDigits(digits);
      setConfirmRefresh(true);
      return;
    }
    void requestCodeFor(digits);
  }

  const copyCode = useCallback((code: string) => {
    if (typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      return;
    }
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCodeCopied(true);
        if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCodeCopied(false), 1_600);
      })
      .catch(() => {
        // Clipboard permission denied: the code is still on screen.
      });
  }, []);

  const liveCode = codeView && !codeView.expired ? codeView.code : null;

  useEffect(() => {
    if (liveCode) copyCode(liveCode);
  }, [liveCode, copyCode]);

  useEffect(
    () => () => {
      if (copiedTimer.current) window.clearTimeout(copiedTimer.current);
    },
    [],
  );

  function pickCountry(next: WhatsAppCountry) {
    setCountry(next);
    setCountryOpen(false);
    setCountryQuery("");
    setPhoneError(null);
  }

  function tryAgain() {
    if (!failure) return;
    if (failure.action === "edit_number") {
      void stopPairing({ editNumber: true });
      return;
    }
    if (failure.action === "qr") {
      void requestQr();
      return;
    }
    const digits = pairingPhoneForRefresh({
      codeView,
      pairingState,
      status: bridgeStatus,
      lastPhone,
      resolved,
    });
    if (!digits) {
      void stopPairing({ editNumber: true });
      return;
    }
    void requestCodeFor(digits);
  }

  async function unlink() {
    setUnlinking(true);
    setError(null);
    try {
      await api.logoutWhatsApp();
      clearPairingCode();
      setShowQr(false);
      setEditNumber(false);
      setConfirmRefresh(false);
      clearQr();
      setUnavailable(false);
      try {
        const next = await api.whatsappStatus();
        setBridgeStatus(next);
      } catch {
        setBridgeStatus({
          state: "disconnected",
          connected: false,
          phone_number: null,
          last_error: null,
          last_error_code: "logged_out",
          updated_at: new Date().toISOString(),
        });
      }
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(whatsappActionErrorMessage(cause, locale, "unlink"));
      }
    } finally {
      setUnlinking(false);
    }
  }

  const statement =
    failure && model.screen === "failure"
      ? failure.title
      : t(model.statementKey);

  const steps = [
    t("pairing.stepOpenWeb"),
    t("pairing.stepIosLinked"),
    t("pairing.stepLinkDevice"),
    t("pairing.stepPhoneInstead"),
    t("pairing.stepTypeCode"),
  ];

  const statusDotClass = connected
    ? "border-ink bg-ink"
    : pairing || model.phase === "waiting" || model.phase === "requesting"
      ? "border-signal bg-signal"
      : uiState === "error" || model.phase === "error"
        ? "border-danger bg-danger"
        : "border-moss bg-transparent";

  function renderNonConnected() {
    if (countryOpen) {
      return (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="yord-section">{t("connect.country")}</h3>
            <button
              type="button"
              className={TEXT_BUTTON}
              onClick={() => setCountryOpen(false)}
            >
              {t("common.cancel")}
            </button>
          </div>
          <Field label={t("connect.search")} htmlFor="whatsapp-country-search">
            <input
              id="whatsapp-country-search"
              className={inputClass}
              value={countryQuery}
              onChange={(event) => setCountryQuery(event.target.value)}
              placeholder={t("connect.searchPlaceholder")}
              autoFocus
              autoCorrect="off"
              autoCapitalize="none"
            />
          </Field>
          <div className="yord-row-list divide-y divide-rule">
            {filteredCountries.map((item) => {
              const selected = item.region === country.region;
              return (
                <button
                  key={item.region}
                  type="button"
                  onClick={() => pickCountry(item)}
                  aria-pressed={selected}
                  aria-label={t("connect.countryOption", {
                    country: item.name,
                    dial: item.dial,
                  })}
                  className="yord-row min-h-11 w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
                >
                  <span className="yord-body">
                    {flagEmoji(item.region)} {item.name}
                  </span>
                  <span className={`yord-meta ${selected ? "text-ink" : ""}`}>
                    +{item.dial}
                    {selected ? " ✓" : ""}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      );
    }

    if (model.screen === "requesting") {
      return (
        <div className="space-y-3">
          <p className="yord-meta" aria-live="polite">
            {t("connect.preparingCode")}
          </p>
          <button
            type="button"
            className={SIGNAL_BUTTON}
            onClick={requestNewCode}
            disabled={busyButton}
          >
            {busy ? t("connect.askingForNewCode") : t("connect.getNewCode")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void stopPairing()}
            disabled={stopping}
          >
            {t("connect.stopPairing")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void stopPairing({ editNumber: true })}
            disabled={stopping}
          >
            {t("connect.useAnotherNumber")}
          </button>
        </div>
      );
    }

    if (model.screen === "waiting") {
      return (
        <div className="space-y-3">
          <p className="yord-meta" aria-live="polite">
            {t("connect.waitingForApproval")}
          </p>
          {model.phoneNumber ? (
            <p className="yord-meta">{formatPhone(model.phoneNumber)}</p>
          ) : null}
          <button
            type="button"
            className={SIGNAL_BUTTON}
            onClick={requestNewCode}
            disabled={busyButton}
          >
            {busy ? t("connect.askingForNewCode") : t("connect.getNewCode")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void stopPairing()}
            disabled={stopping}
          >
            {t("connect.stopPairing")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void requestQr()}
            disabled={starting}
          >
            {t("connect.scanQrInstead")}
          </button>
        </div>
      );
    }

    if (model.screen === "stopped") {
      return (
        <div className="space-y-3">
          <p className="yord-meta">{t("connect.pairingStoppedBody")}</p>
          <button
            type="button"
            className={SIGNAL_BUTTON}
            onClick={requestNewCode}
            disabled={busyButton}
          >
            {busy ? t("connect.askingForNewCode") : t("connect.getNewCode")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void requestQr()}
            disabled={starting}
          >
            {t("connect.scanQrInstead")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => {
              setEditNumber(true);
              setPhone(lastPhone ?? "");
            }}
          >
            {t("connect.useAnotherNumber")}
          </button>
        </div>
      );
    }

    if (model.screen === "code" && codeView && !codeView.expired) {
      return (
        <div className="space-y-4">
          <button
            type="button"
            onClick={() => copyCode(codeView.code)}
            aria-label={t("connect.copyCodeAgain")}
            className="w-full border border-edge bg-transparent px-4 py-6 text-center transition-opacity active:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:ring-offset-2 focus-visible:ring-offset-paper"
          >
            <span className="block font-sans text-[2.125rem] leading-[2.625rem] font-semibold tracking-[0.18em] text-ink tabular-nums">
              {codeView.shownCode}
            </span>
            <span className="yord-micro mt-2 block" aria-live="polite">
              {codeCopied ? t("connect.copied") : t("connect.copyCode")}
            </span>
          </button>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="yord-meta" aria-live="off">
                {t(codeView.expiring ? "connect.expiresSoon" : "connect.expiresIn", {
                  time: pairingCountdown(codeView.secondsLeft),
                })}
              </p>
              <button
                type="button"
                className={TEXT_BUTTON}
                onClick={requestNewCode}
                disabled={busyButton}
              >
                {refreshing || starting
                  ? t("connect.askingForNewCode")
                  : t(model.refreshLabelKey)}
              </button>
            </div>
            <div
              role="progressbar"
              aria-label={t("connect.codeExpiryProgress")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={model.progressPercent}
              aria-valuetext={pairingCountdown(codeView.secondsLeft)}
              className="h-1.5 w-full overflow-hidden rounded-full bg-rule"
            >
              <div
                className={`h-full rounded-full ${
                  codeView.expiring ? "bg-signal" : "bg-ink"
                } transition-[width] duration-1000 ease-linear motion-reduce:transition-none`}
                style={{ width: `${model.progressPercent}%` }}
              />
            </div>
          </div>
          <a
            href="https://web.whatsapp.com"
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setOpenNote(t("connect.openedWhatsAppWeb"))}
            className={SIGNAL_BUTTON}
          >
            {t("connect.openWhatsApp")}
            <ExternalIcon className="h-4 w-4" />
          </a>
          {openNote ? (
            <p className="yord-notice yord-notice-plain">{openNote}</p>
          ) : null}
          <p className="yord-notice yord-notice-plain">
            {t("connect.codeInClipboardWeb")}
          </p>
          <ol className="space-y-1">
            {steps.map((step, index) => (
              <li key={step} className="yord-meta">
                {index + 1}. {step}
              </li>
            ))}
          </ol>
          <p className="yord-meta">{t("connect.codeWorksOnce")}</p>
          <p className="yord-meta">{formatPhone(codeView.phoneNumber)}</p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button
              type="button"
              className={`${TEXT_BUTTON} w-full sm:flex-1`}
              onClick={() => void stopPairing({ editNumber: true })}
              disabled={busyButton}
            >
              {t("connect.useAnotherNumber")}
            </button>
            <button
              type="button"
              className={`${TEXT_BUTTON} w-full sm:flex-1`}
              onClick={() => void stopPairing()}
              disabled={busyButton}
            >
              {t("connect.stopPairing")}
            </button>
          </div>
        </div>
      );
    }

    if (model.screen === "expired") {
      return (
        <div className="space-y-3">
          <p className="yord-meta">{t("connect.codeExpiredNotice")}</p>
          <p className="yord-meta">{t("connect.codeExpiredBody")}</p>
          {refreshing || starting ? (
            <p className="yord-meta" aria-live="polite">
              {t("connect.askingForNewCode")}
            </p>
          ) : null}
          {model.phoneNumber ? (
            <p className="yord-meta">{formatPhone(model.phoneNumber)}</p>
          ) : null}
          <button
            type="button"
            className={SIGNAL_BUTTON}
            onClick={requestNewCode}
            disabled={busyButton}
          >
            {busy ? t("connect.askingForNewCode") : t("connect.getNewCode")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void requestQr()}
            disabled={starting}
          >
            {t("connect.scanQrInstead")}
          </button>
          <button
            type="button"
            className={`${TEXT_BUTTON} w-full`}
            onClick={() => void stopPairing({ editNumber: true })}
            disabled={stopping}
          >
            {t("connect.useAnotherNumber")}
          </button>
        </div>
      );
    }

    if (model.screen === "failure" && failure) {
      if (failure.kind === "already_linked") {
        return (
          <div className="space-y-3">
            <h3 className="yord-section">{failure.title}</h3>
            <p className="yord-meta">{failure.body}</p>
            <Button
              variant="danger"
              onClick={() => setConfirmLogout(true)}
              disabled={unlinking}
              aria-label={t("connect.unlinkAccessibility")}
              className="w-full"
            >
              {unlinking ? t("common.working") : t("connect.unlinkWhatsApp")}
            </Button>
            <button
              type="button"
              className={`${TEXT_BUTTON} w-full`}
              onClick={() => {
                setEditNumber(true);
                setShowQr(false);
              }}
              disabled={busyButton}
            >
              {t("connect.useAnotherNumber")}
            </button>
          </div>
        );
      }
      return (
        <div className="space-y-3">
          <h3 className="yord-section">{failure.title}</h3>
          <p className="yord-meta">{failure.body}</p>
          <button
            type="button"
            className={SIGNAL_BUTTON}
            onClick={tryAgain}
            disabled={busyButton}
          >
            {failure.action === "qr"
              ? t("connect.showQr")
              : t("common.tryAgain")}
          </button>
          {failure.action === "qr" ? null : (
            <button
              type="button"
              className={`${TEXT_BUTTON} w-full`}
              onClick={() => void requestQr()}
              disabled={starting}
            >
              {t("connect.scanQrInstead")}
            </button>
          )}
        </div>
      );
    }

    if (model.screen === "qr" || model.screen === "qrExpired") {
      return (
        <>
          <span className="sr-only" role="status" aria-live="polite">
            {model.qrExpired ? t("connect.codeExpiredShowNew") : ""}
          </span>
          {qr && !model.qrExpired ? (
            <div className="space-y-4">
              <div className="flex justify-center">
                <div className="qr-frame mx-auto w-full max-w-[17rem] p-4">
                  <QRCode
                    value={qr.qr}
                    size={256}
                    level="M"
                    bgColor="var(--color-ink)"
                    fgColor="var(--color-paper)"
                    style={{ width: "100%", height: "auto" }}
                    aria-label="WhatsApp pairing QR code"
                  />
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="yord-meta" aria-live="off">
                  {t("connect.expiresIn", {
                    time: pairingCountdown(model.qrSeconds),
                  })}
                </p>
                <button
                  type="button"
                  className={TEXT_BUTTON}
                  onClick={() => void requestQr()}
                  disabled={starting}
                >
                  {t("connect.newCode")}
                </button>
              </div>
              <p className="yord-meta">{t("connect.qrSteps")}</p>
              <p className="yord-micro">
                This code is a credential. Do not share a screenshot.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  className={`${TEXT_BUTTON} w-full sm:flex-1`}
                  onClick={() => void stopPairing({ editNumber: true })}
                  disabled={stopping}
                >
                  {t("connect.usePhoneNumberInstead")}
                </button>
                <button
                  type="button"
                  className={`${TEXT_BUTTON} w-full sm:flex-1`}
                  onClick={() => void stopPairing()}
                  disabled={stopping}
                >
                  {t("connect.stopPairing")}
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {model.qrExpired ? (
                <p className="yord-notice yord-notice-warn">
                  {t("connect.codeExpiredShowNew")}
                </p>
              ) : null}
              <p className="yord-meta">{t("connect.preparingQr")}</p>
              <button
                type="button"
                className={SIGNAL_BUTTON}
                onClick={() => void requestQr()}
                disabled={starting}
              >
                {starting ? "Requesting…" : t("connect.newCode")}
              </button>
              <button
                type="button"
                className={`${TEXT_BUTTON} w-full`}
                onClick={() => void stopPairing({ editNumber: true })}
                disabled={stopping}
              >
                {t("connect.usePhoneNumberInstead")}
              </button>
            </div>
          )}
        </>
      );
    }

    return (
      <div className="space-y-4">
        <Field
          label={t("connect.phoneNumber")}
          htmlFor="whatsapp-phone"
          hint={
            resolved.length >= 8
              ? t("connect.willUseNumber", {
                  phone: formatPhone(`+${resolved}`),
                })
              : t("connect.addDialCode", { dialCode })
          }
          error={phoneError}
        >
          <div className="flex items-stretch gap-2">
            <button
              type="button"
              onClick={() => {
                setCountryQuery("");
                setCountryOpen(true);
              }}
              aria-label={t("connect.countryAccessibility", {
                country: country.name,
                dial: country.dial,
              })}
              className={COUNTRY_BUTTON}
            >
              <span aria-hidden="true">{flagEmoji(country.region)}</span>
              <span>+{country.dial}</span>
              <span aria-hidden="true" className="text-moss">
                ▾
              </span>
            </button>
            <input
              id="whatsapp-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              className={`${inputClass} min-w-0 flex-1`}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                if (phoneError) setPhoneError(null);
              }}
              placeholder={
                country.region === "CZ"
                  ? "777 123 456"
                  : t("connect.yourNumber")
              }
              disabled={busy || loading}
              aria-invalid={phoneError ? true : undefined}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void requestCode();
                }
              }}
            />
          </div>
        </Field>
        <button
          type="button"
          className={SIGNAL_BUTTON}
          onClick={() => void requestCode()}
          disabled={busyButton || loading}
        >
          {busy ? t("connect.preparingCode") : t("connect.showCode")}
        </button>
        {pairing ? (
          <p className="yord-meta" aria-live="polite">
            {t("connect.requestingCode")}
          </p>
        ) : null}
        <button
          type="button"
          className={`${TEXT_BUTTON} w-full`}
          onClick={() => void requestQr()}
          disabled={starting}
        >
          {t("connect.scanQrInstead")}
        </button>
        <p className="border-t border-rule pt-3 yord-micro">
          {t("connect.deviceLabelNote", { device: model.deviceName })}
        </p>
      </div>
    );
  }

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="WhatsApp"
        description="Pairing links this server as a WhatsApp device. Messages sync into ppipac while the vault is unlocked."
        width="md"
      >
        <div className="space-y-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span
                aria-hidden="true"
                className={`h-2 w-2 shrink-0 rounded-full border ${statusDotClass}`}
              />
              <span className="yord-body">{t(model.statusKey)}</span>
              {linked && bridgeStatus?.phone_number ? (
                <span className="yord-meta">
                  {formatPhone(bridgeStatus.phone_number)}
                </span>
              ) : null}
            </div>
            <h3 className="yord-section" aria-live="polite">
              {statement}
            </h3>
          </div>

          {loading ? (
            <p className="yord-meta" aria-live="polite">
              Reading bridge status…
            </p>
          ) : null}

          {unavailable ? (
            <div className="yord-notice yord-notice-warn space-y-2">
              <p className="flex items-center gap-2 text-[15px] font-medium text-ink">
                <AlertIcon className="h-4 w-4 shrink-0" />
                {t("connect.errors.unavailable")}
              </p>
              <p className="yord-meta">
                Start the WhatsApp bridge service, then try again. ppipac can
                still show stored conversations while it is down.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void reconnectSession()}
                disabled={starting}
              >
                <RetryIcon className="h-4 w-4" />
                {starting ? "Trying…" : t("common.tryAgain")}
              </Button>
            </div>
          ) : null}

          {error ? (
            <p role="alert" className="yord-notice yord-notice-danger">
              {error}
            </p>
          ) : null}

          <div className="yord-divider" aria-hidden="true" />

          {!unavailable && model.screen === "connected" ? (
            <div className="space-y-4">
              <p className="yord-body">{t("connect.newMessagesHere")}</p>
              <p className="yord-meta">
                This server is linked to WhatsApp. New messages arrive in the
                workspace while the vault is unlocked. If the vault locks, the
                bridge stops and WhatsApp holds new messages until you unlock.
              </p>
              <div className="space-y-1 border-t border-rule pt-3">
                <p className="yord-label">{t("connect.linkedDeviceTitle")}</p>
                <p className="yord-body">
                  {t("connect.linkedDeviceValue", { device: model.deviceName })}
                </p>
                <p className="yord-meta">
                  {t("connect.deviceLabelNote", { device: model.deviceName })}
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  onClick={() => void reconnectSession()}
                  disabled={starting}
                  className="sm:flex-1"
                >
                  {starting ? "Reconnecting…" : t("connect.reconnect")}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => setConfirmLogout(true)}
                  disabled={unlinking}
                  aria-label={t("connect.unlinkAccessibility")}
                  className="sm:flex-1"
                >
                  {unlinking ? t("common.working") : t("connect.unlinkWhatsApp")}
                </Button>
              </div>
            </div>
          ) : null}

          {!unavailable && model.screen === "reconnecting" ? (
            <div className="space-y-4">
              <p className="yord-body" aria-live="polite">
                {whatsappReconnectingCopy(bridgeStatus) ??
                  WHATSAPP_RECONNECTING_BODY}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  onClick={() => void reconnectSession()}
                  disabled={starting}
                  className="sm:flex-1"
                >
                  {starting ? "Reconnecting…" : t("connect.reconnect")}
                </Button>
                <Button
                  variant="danger"
                  onClick={() => setConfirmLogout(true)}
                  disabled={unlinking}
                  aria-label={t("connect.unlinkAccessibility")}
                  className="sm:flex-1"
                >
                  {unlinking ? t("common.working") : t("connect.unlinkWhatsApp")}
                </Button>
              </div>
            </div>
          ) : null}

          {!unavailable &&
          model.screen !== "connected" &&
          model.screen !== "reconnecting" ? (
            renderNonConnected()
          ) : null}

          {!unavailable &&
          bridgeStatus?.last_error &&
          uiState === "error" &&
          !failure ? (
            <p className="yord-notice yord-notice-danger">{bridgeStatus.last_error}</p>
          ) : null}

          <p className="border-t border-rule pt-4 yord-micro">
            WhatsApp is a transport you do not control. ppipac stores the
            messages on your server, but Meta still sees them as a linked
            device. Account bans are possible with unofficial clients.
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmLogout}
        onClose={() => setConfirmLogout(false)}
        title={t("connect.unlinkTitle")}
        description="The bridge stops and ppipac deletes the stored WhatsApp credentials."
        confirmLabel={t("connect.unlinkWhatsApp")}
        onConfirm={unlink}
      >
        <p className="yord-meta">
          Existing conversations stay in your archive. New messages will not
          arrive until you pair again with a code or QR code. Re-pairing
          replaces the old linked-device credentials on WhatsApp. You can
          relink at any time.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmRefresh}
        onClose={() => {
          setConfirmRefresh(false);
          setPendingRefreshDigits(null);
        }}
        title={t("connect.refreshConfirmTitle")}
        description={t("connect.refreshConfirmBody")}
        confirmLabel={t("connect.refreshConfirmAction")}
        tone="default"
        onConfirm={async () => {
          const digits = pendingRefreshDigits;
          setConfirmRefresh(false);
          setPendingRefreshDigits(null);
          if (digits) await requestCodeFor(digits);
        }}
      >
        <p className="yord-meta">{t("connect.codeWorksOnce")}</p>
      </ConfirmDialog>
    </>
  );
}
