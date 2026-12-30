"use client";

import QRCode from "react-qr-code";
import { useEffect, useMemo, useState } from "react";

import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { AlertIcon, RetryIcon } from "@/components/ui/icons";
import { ApiError, api } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import {
  isWhatsAppConnected,
  isWhatsAppLinked,
  isWhatsAppReconnecting,
  whatsappUiState,
} from "@/lib/whatsapp-status";

interface WhatsAppPanelProps {
  open: boolean;
  onClose: () => void;
}

function statusLabel(state: string): string {
  switch (state) {
    case "connected":
      return "Connected";
    case "reconnecting":
    case "connecting":
      return "Reconnecting…";
    case "pairing":
      return "Pairing";
    case "error":
      return "Bridge error";
    default:
      return "Disconnected";
  }
}

function useExpiry(expiresAt: string | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [expiresAt]);

  return useMemo(() => {
    if (!expiresAt) return 0;
    const target = new Date(expiresAt).getTime();
    if (Number.isNaN(target)) return 0;
    return Math.max(0, Math.ceil((target - now) / 1000));
  }, [expiresAt, now]);
}

function countdown(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function WhatsAppPanel({ open, onClose }: WhatsAppPanelProps) {
  const {
    bridgeStatus,
    setBridgeStatus,
    qr,
    clearQr,
  } = useRealtime();
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);

  const expiresIn = useExpiry(qr?.expires_at);
  const qrExpired = Boolean(qr) && expiresIn === 0;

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
          setError(cause instanceof Error ? cause.message : "Could not read the bridge status.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, setBridgeStatus]);

  async function startPairing() {
    setStarting(true);
    setError(null);
    clearQr();
    try {
      const status = await api.startWhatsApp();
      setBridgeStatus(status);
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not start pairing.");
      }
    } finally {
      setStarting(false);
    }
  }

  async function unlink() {
    setError(null);
    try {
      const status = await api.logoutWhatsApp();
      setBridgeStatus(status);
      clearQr();
      setUnavailable(false);
    } catch (cause) {
      if (cause instanceof ApiError && cause.kind === "bridge_unavailable") {
        setUnavailable(true);
      } else {
        setError(cause instanceof Error ? cause.message : "Could not unlink WhatsApp.");
      }
    }
  }

  const state = bridgeStatus?.state ?? "disconnected";
  const uiState = whatsappUiState(bridgeStatus);
  const connected = isWhatsAppConnected(bridgeStatus);
  const reconnecting = isWhatsAppReconnecting(bridgeStatus);
  const linked = isWhatsAppLinked(bridgeStatus);

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="WhatsApp"
        description="Pairing links this server as a WhatsApp device. Messages sync into ppipac while the vault is unlocked."
        width="md"
      >
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-4 border-b border-rule pb-4">
            <div>
              <p className="text-sm font-medium text-ink">{statusLabel(state)}</p>
              <p className="mt-0.5 text-xs text-moss">
                {linked && bridgeStatus?.phone_number
                  ? formatPhone(bridgeStatus.phone_number)
                  : reconnecting
                    ? "Reconnecting to WhatsApp…"
                    : "Baileys bridge · phase 1"}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 border px-2 py-1 text-2xs ${
                uiState === "error"
                  ? "border-danger text-danger"
                  : uiState === "connected"
                    ? "border-edge text-ink"
                    : "border-rule text-moss"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 ${
                  uiState === "connected"
                    ? "bg-ink"
                    : uiState === "error"
                      ? "bg-danger"
                      : "border border-current"
                }`}
              />
              {statusLabel(state)}
            </span>
          </div>

          {loading ? (
            <p className="text-sm text-moss" aria-live="polite">
              Reading bridge status…
            </p>
          ) : null}

          {unavailable ? (
            <div className="border-l-2 border-signal pl-3">
              <p className="flex items-center gap-2 text-sm font-medium text-ink">
                <AlertIcon className="h-4 w-4" />
                The bridge is not reachable
              </p>
              <p className="mt-1 text-sm leading-6 text-moss">
                Start the WhatsApp bridge service, then try again. ppipac can
                still show stored conversations while it is down.
              </p>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={startPairing}
                disabled={starting}
              >
                <RetryIcon className="h-4 w-4" />
                {starting ? "Trying…" : "Try again"}
              </Button>
            </div>
          ) : null}

          {!unavailable && connected ? (
            <div className="space-y-4">
              <p className="text-sm leading-6 text-moss">
                This server is linked to WhatsApp. New messages arrive in the
                workspace while the vault is unlocked. If the vault locks, the
                bridge stops and WhatsApp holds new messages until you unlock.
              </p>
              <Button
                variant="secondary"
                onClick={() => setConfirmLogout(true)}
                className="w-full sm:w-auto"
              >
                Unlink WhatsApp
              </Button>
            </div>
          ) : null}

          {!unavailable && !connected && reconnecting ? (
            <div className="space-y-4">
              <p className="text-sm leading-6 text-moss" aria-live="polite">
                WhatsApp is reconnecting. Messages will sync again when the
                link is back.
              </p>
              <Button
                variant="secondary"
                onClick={() => setConfirmLogout(true)}
                className="w-full sm:w-auto"
              >
                Unlink WhatsApp
              </Button>
            </div>
          ) : null}

          {!unavailable && !connected && !reconnecting ? (
            <div className="space-y-4">
              {qr && !qrExpired ? (
                <div className="space-y-3">
                  <div className="flex justify-center">
                    <div className="qr-frame w-full max-w-[17rem]">
                      <QRCode
                        value={qr.qr}
                        size={256}
                        bgColor="#f2ede0"
                        fgColor="#131f1a"
                        style={{ width: "100%", height: "auto" }}
                        aria-label="WhatsApp pairing QR code"
                      />
                    </div>
                  </div>
                  <p className="text-center text-sm text-moss" aria-live="polite">
                    Scan in WhatsApp under Linked devices. Code expires in{" "}
                    <span className="tabular-nums text-ink">{countdown(expiresIn)}</span>.
                  </p>
                  <p className="text-center text-2xs leading-5 text-moss">
                    This code is a credential. Do not share a screenshot.
                  </p>
                </div>
              ) : null}

              {qrExpired ? (
                <div className="border border-rule bg-paper px-4 py-4 text-center">
                  <p className="text-sm font-medium text-ink">The code expired</p>
                  <p className="mt-1 text-xs leading-5 text-moss">
                    Pairing codes are short-lived. Get a fresh code to continue.
                  </p>
                  <Button
                    variant="primary"
                    size="sm"
                    className="mt-3"
                    onClick={startPairing}
                    disabled={starting}
                  >
                    {starting ? "Requesting…" : "Get a new code"}
                  </Button>
                </div>
              ) : null}

              {!qr && !starting ? (
                <div className="space-y-3">
                  <p className="text-sm leading-6 text-moss">
                    {state === "pairing"
                      ? "Pairing is open. Waiting for the bridge to send a QR code…"
                      : "Connect your WhatsApp account to bring conversations into ppipac. This server appears as a linked device."}
                  </p>
                  <Button
                    variant="primary"
                    onClick={startPairing}
                    disabled={starting || loading}
                  >
                    {starting
                      ? "Starting pairing…"
                      : state === "pairing"
                        ? "Restart pairing"
                        : "Connect WhatsApp"}
                  </Button>
                </div>
              ) : null}

              {starting && !qr ? (
                <p className="text-xs text-moss" aria-live="polite">
                  Asking the bridge for a pairing code…
                </p>
              ) : null}
            </div>
          ) : null}

          {bridgeStatus?.last_error && uiState === "error" ? (
            <p className="border-l-2 border-danger pl-3 text-xs leading-5 text-danger">
              {bridgeStatus.last_error}
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="border-l-2 border-danger pl-3 text-sm leading-6 text-danger">
              {error}
            </p>
          ) : null}

          <p className="border-t border-rule pt-4 text-2xs leading-5 text-moss">
            WhatsApp is a transport you do not control. ppipac stores the
            messages on your server, but Meta still sees them as a linked
            device. Account bans are possible with unofficial clients.
          </p>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmLogout}
        onClose={() => setConfirmLogout(false)}
        title="Unlink WhatsApp?"
        description="The bridge stops and ppipac deletes the stored WhatsApp credentials."
        confirmLabel="Unlink WhatsApp"
        onConfirm={unlink}
      >
        <p className="text-sm leading-6 text-moss">
          Existing conversations stay in your archive. New messages will not
          arrive until you pair again with a QR code. You can relink at any
          time.
        </p>
      </ConfirmDialog>
    </>
  );
}
