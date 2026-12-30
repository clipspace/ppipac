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
  startWhatsAppSession,
  stopWhatsAppSession,
} from "@/components/whatsapp-session";
import { ApiError, api } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import { useI18n } from "@/lib/i18n";
import {
  WHATSAPP_COUNTRIES,
  WHATSAPP_DEVICE_NAME_NOTE,
  WHATSAPP_RECONNECTING_BODY,
  countryForRegion,
  flagEmoji,
  isWhatsAppConnected,
  isWhatsAppLinked,
  isWhatsAppPairing,
  isWhatsAppReconnecting,
  pairingCountdown,
  pairingFailureCopy,
  pairingView,
  preferredPhoneRegion,
  shouldRefreshPairing,
  toInternationalDigits,
  whatsappReconnectingCopy,
  whatsappStatusWord,
  whatsappUiState,
  type WhatsAppCountry,
  type WhatsAppPairingCode,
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
  const { bridgeStatus, setBridgeStatus, qr, clearQr, subscribe } = useRealtime();
  const { t, locale } = useI18n();

  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const [showQr, setShowQr] = useState(false);
  const [pairingCode, setPairingCode] = useState<WhatsAppPairingCode | null>(null);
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

  const refreshedKey = useRef<string | null>(null);
  const phoneAttempt = useRef(false);
  const latestStatus = useRef(bridgeStatus);
  latestStatus.current = bridgeStatus;
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const copiedTimer = useRef<number | null>(null);

  useEffect(() => {
    setCountry(countryForRegion(browserRegion()));
  }, []);

  const uiState = whatsappUiState(bridgeStatus);
  const connected = isWhatsAppConnected(bridgeStatus);
  const reconnecting = isWhatsAppReconnecting(bridgeStatus);
  const pairing = isWhatsAppPairing(bridgeStatus);
  const linked = isWhatsAppLinked(bridgeStatus);
  const failure = useMemo(
    () => pairingFailureCopy(bridgeStatus, locale),
    [bridgeStatus, locale],
  );

  const codeView = useMemo(
    () => pairingView(pairingCode, now),
    [pairingCode, now],
  );
  const liveCode = codeView && !codeView.expired ? codeView.code : null;

  const qrSeconds = useMemo(() => {
    if (!qr) return 0;
    const target = Date.parse(qr.expires_at);
    if (!Number.isFinite(target)) return 0;
    return Math.max(0, Math.ceil((target - now) / 1000));
  }, [qr, now]);
  const qrExpired = Boolean(qr) && qrSeconds === 0;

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

  if (connected && phoneAttempt.current) phoneAttempt.current = false;

  /* --------------------------------------------------------------- status */

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .whatsappStatus()
      .then((status) => {
        if (cancelled) return;
        setBridgeStatus(status);
        setUnavailable(false);
      })
      .catch((cause: unknown) => {
        if (cancelled) return;
        if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
          setUnavailable(true);
        } else {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not read the bridge status.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, setBridgeStatus]);

  /* ------------------------------------------- pairing code WS + timer */

  useEffect(() => {
    if (!open) return;
    return subscribe((event) => {
      const record = event as { type?: string; data?: unknown };
      if (record.type !== "whatsapp.pairing_code") return;
      const data = record.data as Partial<WhatsAppPairingCode> | null;
      if (!data || typeof data.code !== "string" || !data.code.trim()) return;
      if (typeof data.phone_number !== "string" || !data.phone_number) return;
      if (typeof data.expires_at !== "string" || !data.expires_at) return;
      setPairingCode({
        code: data.code.trim(),
        phone_number: data.phone_number,
        expires_at: data.expires_at,
      });
    });
  }, [open, subscribe]);

  useEffect(() => {
    if (!qr && !pairingCode) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [qr, pairingCode]);

  // A failed/connected/stopped attempt leaves no usable code on screen.
  useEffect(() => {
    if (uiState === "connected" || uiState === "disconnected" || uiState === "error") {
      setPairingCode(null);
      refreshedKey.current = null;
    }
  }, [bridgeStatus, uiState]);

  useEffect(() => {
    if (!open) return;
    return () => {
      setPairingCode(null);
      setCodeCopied(false);
      setOpenNote(null);
      setCountryOpen(false);
      setShowQr(false);
      setPhoneError(null);
      refreshedKey.current = null;
      if (phoneAttempt.current) {
        phoneAttempt.current = false;
        const status = latestStatus.current;
        if (!status?.connected && status?.state !== "reconnecting") {
          void stopWhatsAppSession(tokenRef.current).catch(() => {});
        }
      }
      clearQr();
    };
  }, [open, clearQr]);

  /* ------------------------------------------------------------- actions */

  const startSession = useCallback(
    async (request?: { phoneNumber?: string; restart?: boolean }) => {
      setStarting(true);
      setError(null);
      clearQr();
      setPairingCode(null);
      phoneAttempt.current = request?.phoneNumber !== undefined;
      if (request?.phoneNumber !== undefined) setShowQr(false);
      try {
        const status = await startWhatsAppSession(tokenRef.current, request);
        setBridgeStatus(status);
        setUnavailable(false);
      } catch (cause) {
        if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
          setUnavailable(true);
        } else {
          setError(
            cause instanceof Error ? cause.message : "Could not start pairing.",
          );
        }
      } finally {
        setStarting(false);
      }
    },
    [clearQr, setBridgeStatus],
  );

  const cancelAttempt = useCallback(() => {
    phoneAttempt.current = false;
    setPairingCode(null);
    refreshedKey.current = null;
    void stopWhatsAppSession(tokenRef.current)
      .then((status) => setBridgeStatus(status))
      .catch(() => {
        // The attempt dies with the next start either way.
      });
  }, [setBridgeStatus]);

  const requestCodeFor = useCallback(
    async (digits: string) => {
      setPhoneBusy(true);
      setPhoneError(null);
      refreshedKey.current = null;
      setPairingCode(null);
      await startSession({ phoneNumber: digits });
      setPhoneBusy(false);
    },
    [startSession],
  );

  function requestCode() {
    if (resolved.length < 8 || resolved.length > 15) {
      setPhoneError(t("connect.phoneTooShort", { dialCode }));
      return;
    }
    setLastPhone(phone.trim());
    void requestCodeFor(resolved);
  }

  function requestQr() {
    setShowQr(true);
    void startSession({ restart: true });
  }

  // Ask for the next code while this one still works, and once more if it
  // already ran out. A dead code is never left on screen as usable.
  useEffect(() => {
    if (codeView === null) return;
    if (!shouldRefreshPairing(codeView, refreshedKey.current)) return;
    if (starting || refreshing) return;
    refreshedKey.current = codeView.refreshKey;
    setRefreshing(true);
    void startSession({
      phoneNumber: codeView.phoneNumber.replace(/\D/g, ""),
    }).finally(() => setRefreshing(false));
  }, [codeView, starting, refreshing, startSession]);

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
      cancelAttempt();
      setPhone(lastPhone ?? "");
      setShowQr(false);
      return;
    }
    if (failure.action === "qr") {
      requestQr();
      return;
    }
    const known =
      codeView?.phoneNumber ??
      bridgeStatus?.phone_number ??
      lastPhone ??
      (resolved === "" ? "" : `+${resolved}`);
    const digits = known.replace(/\D/g, "");
    if (digits.length < 8) {
      cancelAttempt();
      setPhone(lastPhone ?? "");
      setShowQr(false);
      return;
    }
    void requestCodeFor(digits);
  };

  async function unlink() {
    setUnlinking(true);
    setError(null);
    try {
      await api.logoutWhatsApp();
      setPairingCode(null);
      setShowQr(false);
      clearQr();
      setUnavailable(false);
      phoneAttempt.current = false;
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
        setError(
          cause instanceof Error ? cause.message : "Could not unlink WhatsApp.",
        );
      }
    } finally {
      setUnlinking(false);
    }
  }

  const statement = connected
    ? t("connect.connected")
    : reconnecting
      ? whatsappReconnectingCopy(bridgeStatus) ?? WHATSAPP_RECONNECTING_BODY
      : failure
        ? t("common.tryAgain")
        : codeView && !codeView.expired
          ? t("connect.enterCode")
          : showQr
            ? t("connect.scanFromPhone")
            : t("connect.linkDevice");

  const steps = [
    t("pairing.stepOpenWeb"),
    t("pairing.stepIosLinked"),
    t("pairing.stepLinkDevice"),
    t("pairing.stepPhoneInstead"),
    t("pairing.stepTypeCode"),
  ];

  const statusDotClass = connected
    ? "border-ink bg-ink"
    : pairing
      ? "border-signal bg-signal"
      : uiState === "error"
        ? "border-danger bg-danger"
        : "border-moss bg-transparent";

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
              <span className="yord-body">{whatsappStatusWord(bridgeStatus)}</span>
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
                The bridge is not reachable
              </p>
              <p className="yord-meta">
                Start the WhatsApp bridge service, then try again. ppipac can
                still show stored conversations while it is down.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void startSession()}
                disabled={starting}
              >
                <RetryIcon className="h-4 w-4" />
                {starting ? "Trying…" : "Try again"}
              </Button>
            </div>
          ) : null}

          <div className="yord-divider" aria-hidden="true" />

          {!unavailable && connected ? (
            <div className="space-y-4">
              <p className="yord-body">{t("connect.newMessagesHere")}</p>
              <p className="yord-meta">
                This server is linked to WhatsApp. New messages arrive in the
                workspace while the vault is unlocked. If the vault locks, the
                bridge stops and WhatsApp holds new messages until you unlock.
              </p>
              <div className="space-y-1 border-t border-rule pt-3">
                <p className="yord-label">Linked device</p>
                <p className="yord-meta">{WHATSAPP_DEVICE_NAME_NOTE}</p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  onClick={() => void startSession()}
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

          {!unavailable && !connected && reconnecting ? (
            <div className="space-y-4">
              <p className="yord-body" aria-live="polite">
                {whatsappReconnectingCopy(bridgeStatus) ??
                  WHATSAPP_RECONNECTING_BODY}
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Button
                  variant="secondary"
                  onClick={() => void startSession()}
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

          {!unavailable && !connected && !reconnecting ? (
            countryOpen ? (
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
                        <span
                          className={`yord-meta ${selected ? "text-ink" : ""}`}
                        >
                          +{item.dial}
                          {selected ? " ✓" : ""}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : failure ? (
              <div className="space-y-3">
                <h3 className="yord-section">{failure.title}</h3>
                <p className="yord-meta">{failure.body}</p>
                <button
                  type="button"
                  className={SIGNAL_BUTTON}
                  onClick={tryAgain}
                  disabled={phoneBusy || starting}
                >
                  {failure.action === "qr"
                    ? t("connect.showQr")
                    : t("common.tryAgain")}
                </button>
                {failure.action === "qr" ? null : (
                  <button
                    type="button"
                    className={`${TEXT_BUTTON} w-full`}
                    onClick={requestQr}
                  >
                    {t("connect.scanQrInstead")}
                  </button>
                )}
              </div>
            ) : codeView && !codeView.expired ? (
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
                    {codeCopied ? t("connect.copied") : "Click to copy again"}
                  </span>
                </button>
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
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="yord-meta" aria-live="polite">
                    {codeView.expiring
                      ? t("connect.newCodeIn", {
                          time: pairingCountdown(codeView.secondsLeft),
                        })
                      : t("connect.expiresIn", {
                          time: pairingCountdown(codeView.secondsLeft),
                        })}
                  </p>
                  <button
                    type="button"
                    className={TEXT_BUTTON}
                    onClick={() =>
                      void requestCodeFor(
                        codeView.phoneNumber.replace(/\D/g, ""),
                      )
                    }
                    disabled={phoneBusy || starting}
                  >
                    {t("connect.newCode")}
                  </button>
                </div>
                <ol className="space-y-1">
                  {steps.map((step, index) => (
                    <li key={step} className="yord-meta">
                      {index + 1}. {step}
                    </li>
                  ))}
                </ol>
                <p className="yord-meta">{t("connect.codeWorksOnce")}</p>
                <p className="yord-meta">{formatPhone(codeView.phoneNumber)}</p>
                <button
                  type="button"
                  className={`${TEXT_BUTTON} w-full`}
                  onClick={() => {
                    cancelAttempt();
                    setPhone(lastPhone ?? "");
                    setShowQr(false);
                  }}
                >
                  {t("connect.useAnotherNumber")}
                </button>
              </div>
            ) : codeView ? (
              <div className="space-y-3">
                <h3 className="yord-section">{t("connect.codeExpiredTitle")}</h3>
                <p className="yord-meta">
                  {refreshing || starting
                    ? t("connect.askingForNewCode")
                    : t("connect.codeExpiredBody")}
                </p>
                <button
                  type="button"
                  className={SIGNAL_BUTTON}
                  onClick={() =>
                    void requestCodeFor(codeView.phoneNumber.replace(/\D/g, ""))
                  }
                  disabled={phoneBusy || starting}
                >
                  {t("connect.getNewCode")}
                </button>
                <button
                  type="button"
                  className={`${TEXT_BUTTON} w-full`}
                  onClick={requestQr}
                >
                  {t("connect.scanQrInstead")}
                </button>
              </div>
            ) : showQr ? (
              qr && !qrExpired ? (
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
                    <p className="yord-meta" aria-live="polite">
                      {t("connect.expiresIn", {
                        time: pairingCountdown(qrSeconds),
                      })}
                    </p>
                    <button
                      type="button"
                      className={TEXT_BUTTON}
                      onClick={() => void startSession({ restart: true })}
                      disabled={starting}
                    >
                      {t("connect.newCode")}
                    </button>
                  </div>
                  <p className="yord-meta">{t("connect.qrSteps")}</p>
                  <p className="yord-micro">
                    This code is a credential. Do not share a screenshot.
                  </p>
                  <button
                    type="button"
                    className={`${TEXT_BUTTON} w-full`}
                    onClick={() => setShowQr(false)}
                  >
                    {t("connect.usePhoneNumberInstead")}
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {qrExpired ? (
                    <p className="yord-notice yord-notice-warn">
                      {t("connect.codeExpiredShowNew")}
                    </p>
                  ) : null}
                  <p className="yord-meta">{t("connect.preparingQr")}</p>
                  <button
                    type="button"
                    className={SIGNAL_BUTTON}
                    onClick={() => void startSession({ restart: true })}
                    disabled={starting}
                  >
                    {starting ? "Requesting…" : t("connect.newCode")}
                  </button>
                  <button
                    type="button"
                    className={`${TEXT_BUTTON} w-full`}
                    onClick={() => setShowQr(false)}
                  >
                    {t("connect.usePhoneNumberInstead")}
                  </button>
                </div>
              )
            ) : (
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
                      disabled={phoneBusy || loading}
                      aria-invalid={phoneError ? true : undefined}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          requestCode();
                        }
                      }}
                    />
                  </div>
                </Field>
                <button
                  type="button"
                  className={SIGNAL_BUTTON}
                  onClick={requestCode}
                  disabled={phoneBusy || starting || loading}
                >
                  {phoneBusy || starting
                    ? t("connect.preparingCode")
                    : t("connect.showCode")}
                </button>
                {pairing ? (
                  <p className="yord-meta" aria-live="polite">
                    {t("connect.preparingCode")}
                  </p>
                ) : null}
                <button
                  type="button"
                  className={`${TEXT_BUTTON} w-full`}
                  onClick={requestQr}
                >
                  {t("connect.scanQrInstead")}
                </button>
                <p className="border-t border-rule pt-3 yord-micro">
                  {WHATSAPP_DEVICE_NAME_NOTE}
                </p>
              </div>
            )
          ) : null}

          {!unavailable &&
          bridgeStatus?.last_error &&
          uiState === "error" &&
          !failure ? (
            <p className="yord-notice yord-notice-danger">{bridgeStatus.last_error}</p>
          ) : null}

          {error ? (
            <p role="alert" className="yord-notice yord-notice-danger">
              {error}
            </p>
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
    </>
  );
}
