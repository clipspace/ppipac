"use client";

import QRCode from "react-qr-code";
import { useEffect, useMemo, useState } from "react";

import { useM3Theme } from "@/components/m3-theme-provider";
import { useRealtime } from "@/components/realtime-provider";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm";
import { Modal } from "@/components/ui/dialog";
import { AlertIcon, RetryIcon } from "@/components/ui/icons";
import { ApiError, api } from "@/lib/api";
import { formatPhone } from "@/lib/format";
import { M3_COLORS } from "@/lib/m3";

interface WhatsAppPanelProps {
  open: boolean;
  onClose: () => void;
}

function statusLabel(state: string): string {
  switch (state) {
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
  const { resolvedScheme } = useM3Theme();
  const qrColors = M3_COLORS[resolvedScheme];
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
  const connected = bridgeStatus?.connected ?? false;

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
          <div className="flex items-center justify-between gap-4 border-b border-outline-variant pb-4">
            <div>
              <p className="text-title-small text-on-surface">{statusLabel(state)}</p>
              <p className="mt-0.5 text-body-small text-on-surface-variant">
                {connected && bridgeStatus?.phone_number
                  ? formatPhone(bridgeStatus.phone_number)
                  : "Baileys bridge · phase 1"}
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-sm border px-3 py-1 text-label-medium ${
                state === "error"
                  ? "border-error text-error"
                  : state === "connected"
                    ? "border-primary-container bg-primary-container text-on-primary-container"
                    : "border-outline text-on-surface-variant"
              }`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${
                  state === "connected"
                    ? "bg-primary"
                    : state === "error"
                      ? "bg-error"
                      : "border border-current"
                }`}
              />
              {statusLabel(state)}
            </span>
          </div>

          {loading ? (
            <p className="text-body-medium text-on-surface-variant" aria-live="polite">
              Reading bridge status…
            </p>
          ) : null}

          {unavailable ? (
            <div className="rounded-md bg-tertiary-container px-4 py-3 text-on-tertiary-container">
              <p className="flex items-center gap-2 text-title-small">
                <AlertIcon className="h-4 w-4" />
                The bridge is not reachable
              </p>
              <p className="mt-1 text-body-medium">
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
              <p className="text-body-medium text-on-surface-variant">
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

          {!unavailable && !connected ? (
            <div className="space-y-4">
              {qr && !qrExpired ? (
                <div className="space-y-3">
                  <div className="flex justify-center">
                    <div className="qr-frame w-full max-w-[17rem]">
                      <QRCode
                        value={qr.qr}
                        size={256}
                        bgColor={qrColors.surfaceContainerLowest}
                        fgColor={qrColors.onSurface}
                        style={{ width: "100%", height: "auto" }}
                        aria-label="WhatsApp pairing QR code"
                      />
                    </div>
                  </div>
                  <p className="text-center text-body-medium text-on-surface-variant" aria-live="polite">
                    Scan in WhatsApp under Linked devices. Code expires in{" "}
                    <span className="tabular-nums text-on-surface">{countdown(expiresIn)}</span>.
                  </p>
                  <p className="text-center text-label-small text-on-surface-variant">
                    This code is a credential. Do not share a screenshot.
                  </p>
                </div>
              ) : null}

              {qrExpired ? (
                <div className="rounded-md border border-outline-variant bg-surface-container-low px-4 py-4 text-center">
                  <p className="text-title-small text-on-surface">The code expired</p>
                  <p className="mt-1 text-body-small text-on-surface-variant">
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
                  <p className="text-body-medium text-on-surface-variant">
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
                <p className="text-body-small text-on-surface-variant" aria-live="polite">
                  Asking the bridge for a pairing code…
                </p>
              ) : null}
            </div>
          ) : null}

          {bridgeStatus?.last_error && state === "error" ? (
            <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-small text-on-error-container">
              {bridgeStatus.last_error}
            </p>
          ) : null}

          {error ? (
            <p role="alert" className="rounded-md bg-error-container px-4 py-3 text-body-medium text-on-error-container">
              {error}
            </p>
          ) : null}

          <p className="border-t border-outline-variant pt-4 text-label-small text-on-surface-variant">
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
        <p className="text-body-medium text-on-surface-variant">
          Existing conversations stay in your archive. New messages will not
          arrive until you pair again with a QR code. You can relink at any
          time.
        </p>
      </ConfirmDialog>
    </>
  );
}
