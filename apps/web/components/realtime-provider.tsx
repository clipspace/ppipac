"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { WhatsAppStatus } from "@ppipac/contracts";

import {
  isStaleWhatsAppStatus,
  isWhatsAppReconnecting,
  mergeWhatsAppPairingState,
  pairingCodeFromState,
  pairingStateFromEvent,
  pairingStateFromStatus,
  whatsappDeviceName,
  type WhatsAppPairingCode,
  type WhatsAppPairingState,
} from "@/lib/whatsapp-status";

import { useAuth } from "@/components/providers";
import { useToast } from "@/components/ui/toast";
import {
  buildWebSocketUrl,
  isPairingCodeEvent,
  isPairingStateEvent,
  parseRealtimeEvent,
  reconnectDelay,
  type RealtimeConnection,
  type RealtimeEvent,
} from "@/lib/ws";

interface PairingQr {
  qr: string;
  expires_at: string;
}

interface RealtimeContextValue {
  connection: RealtimeConnection;
  ready: boolean;
  readyCount: number;
  /** Browser connectivity (`navigator.onLine`); optimistic before hydration. */
  online: boolean;
  /** Socket is down and backing off. */
  reconnecting: boolean;
  /** Vault lock state — outbox/paused copy needs this. */
  locked: boolean;
  bridgeStatus: WhatsAppStatus | null;
  /** WhatsApp bridge is briefly reconnecting (stale statuses already ignored). */
  bridgeReconnecting: boolean;
  qr: PairingQr | null;
  pairingCode: WhatsAppPairingCode | null;
  pairingState: WhatsAppPairingState | null;
  setBridgeStatus: (status: WhatsAppStatus | null) => void;
  setPairingState: (state: WhatsAppPairingState | null) => void;
  clearQr: () => void;
  clearPairingCode: () => void;
  subscribe: (handler: (event: RealtimeEvent) => void) => () => void;
  retryNow: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function useRealtime(): RealtimeContextValue {
  const value = useContext(RealtimeContext);
  if (!value) throw new Error("useRealtime must be used inside RealtimeProvider");
  return value;
}

const PING_INTERVAL_MS = 20_000;
const ACTIVITY_TIMEOUT_MS = 55_000;

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { token, status, locked, serverLocked, serverUnlocked, userUpdated } =
    useAuth();
  const { pushToast } = useToast();
  const enabled = status === "unlocked";

  const [connection, setConnection] = useState<RealtimeConnection>("idle");
  const [ready, setReady] = useState(false);
  const [readyCount, setReadyCount] = useState(0);
  const [online, setOnline] = useState(true);
  const [bridgeStatus, setBridgeStatusState] = useState<WhatsAppStatus | null>(null);
  const bridgeStatusRef = useRef<WhatsAppStatus | null>(null);
  const [qr, setQr] = useState<PairingQr | null>(null);
  const [pairingCode, setPairingCode] = useState<WhatsAppPairingCode | null>(null);
  const [pairingState, setPairingStateState] = useState<WhatsAppPairingState | null>(null);
  const pairingStateRef = useRef<WhatsAppPairingState | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const handlersRef = useRef(new Set<(event: RealtimeEvent) => void>());
  const lastErrorRef = useRef<string | null>(null);

  const subscribe = useCallback((handler: (event: RealtimeEvent) => void) => {
    handlersRef.current.add(handler);
    return () => {
      handlersRef.current.delete(handler);
    };
  }, []);

  const setBridgeStatus = useCallback((status: WhatsAppStatus | null) => {
    if (!status) {
      bridgeStatusRef.current = null;
      setBridgeStatusState(null);
      return;
    }
    if (isStaleWhatsAppStatus(bridgeStatusRef.current, status)) return;
    if (bridgeStatusRef.current === status) return;
    bridgeStatusRef.current = status;
    setBridgeStatusState(status);
  }, []);
  const clearQr = useCallback(() => setQr(null), []);
  const clearPairingCode = useCallback(() => {
    pairingStateRef.current = null;
    setPairingStateState(null);
    setPairingCode(null);
  }, []);
  const setPairingState = useCallback((incoming: WhatsAppPairingState | null) => {
    if (!incoming) {
      pairingStateRef.current = null;
      setPairingStateState(null);
      setPairingCode(null);
      return;
    }
    const merged = mergeWhatsAppPairingState(pairingStateRef.current, incoming);
    if (!merged) return;
    if (merged === pairingStateRef.current) return;
    pairingStateRef.current = merged;
    setPairingStateState(merged);
    const code = pairingCodeFromState(merged);
    if (code) {
      setPairingCode(code);
    } else if (merged.code === null) {
      setPairingCode(null);
    }
  }, []);
  const retryNow = useCallback(() => setRetryNonce((value) => value + 1), []);

  useEffect(() => {
    const update = () =>
      setOnline(typeof navigator === "undefined" ? true : navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  useEffect(() => {
    if (!token || !enabled) {
      setConnection("idle");
      setReady(false);
      pairingStateRef.current = null;
      setPairingStateState(null);
      setPairingCode(null);
      return;
    }

    let disposed = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;
    let lastActivity = Date.now();

    const clearTimers = () => {
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed) return;
      attempt += 1;
      setConnection("reconnecting");
      setReady(false);
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, reconnectDelay(attempt));
    };

    const dispatch = (event: RealtimeEvent) => {
      lastActivity = Date.now();
      if (event.type === "ready") {
        setReady(true);
        setConnection("open");
        attempt = 0;
        setReadyCount((value) => value + 1);
      } else if (event.type === "vault.locked") {
        pairingStateRef.current = null;
        setPairingStateState(null);
        setPairingCode(null);
        serverLocked();
      } else if (event.type === "vault.unlocked") {
        serverUnlocked();
      } else if (event.type === "user.updated") {
        userUpdated(event.data);
      } else if (event.type === "whatsapp.status") {
        const next = event.data;
        if (isStaleWhatsAppStatus(bridgeStatusRef.current, next)) return;
        setBridgeStatus(next);
        if (next.state === "connected" || next.state === "disconnected") {
          setQr(null);
        }
        const extended = pairingStateFromStatus(next);
        if (extended) setPairingState(extended);
        if (next.state === "connected") {
          const prev = pairingStateRef.current;
          setPairingState({
            phase: "linked",
            status: next.state,
            code: null,
            phoneNumber: next.phone_number ?? prev?.phoneNumber ?? null,
            expiresAt: null,
            error: null,
            errorCode: null,
            deviceName: whatsappDeviceName(next) ?? prev?.deviceName ?? null,
            updatedAt:
              typeof next.updated_at === "string"
                ? next.updated_at
                : prev?.updatedAt ?? null,
            sequence: next.sequence ?? prev?.sequence ?? null,
            explicit: extended !== null,
          });
        } else if (next.state === "error") {
          const prev = pairingStateRef.current;
          setPairingState({
            phase: "error",
            status: next.state,
            code: null,
            phoneNumber: next.phone_number ?? prev?.phoneNumber ?? null,
            expiresAt: null,
            error: next.last_error ?? prev?.error ?? null,
            errorCode: next.last_error_code ?? prev?.errorCode ?? null,
            deviceName: whatsappDeviceName(next) ?? prev?.deviceName ?? null,
            updatedAt:
              typeof next.updated_at === "string"
                ? next.updated_at
                : prev?.updatedAt ?? null,
            sequence: next.sequence ?? prev?.sequence ?? null,
            explicit: extended !== null,
          });
        } else if (next.state === "disconnected") {
          const prev = pairingStateRef.current;
          if (
            prev &&
            (prev.phase === "waiting" ||
              prev.phase === "requesting" ||
              prev.phase === "expired")
          ) {
            setPairingState({
              ...prev,
              phase: "stopped",
              status: next.state,
              code: null,
              expiresAt: null,
              error: next.last_error ?? null,
              errorCode: next.last_error_code ?? null,
              updatedAt:
                typeof next.updated_at === "string"
                  ? next.updated_at
                  : prev.updatedAt,
              sequence: next.sequence ?? prev.sequence,
              explicit: false,
            });
          } else if (prev && prev.phase !== "idle" && prev.phase !== "stopped") {
            setPairingState({
              ...prev,
              phase: "idle",
              status: next.state,
              code: null,
              expiresAt: null,
              error: null,
              errorCode: null,
              updatedAt:
                typeof next.updated_at === "string"
                  ? next.updated_at
                  : prev.updatedAt,
              sequence: next.sequence ?? prev.sequence,
              explicit: false,
            });
          } else {
            setPairingCode(null);
          }
        }
      } else if (event.type === "whatsapp.qr") {
        setQr({ qr: event.data.qr, expires_at: event.data.expires_at });
      } else if (isPairingCodeEvent(event)) {
        const state = pairingStateFromEvent("whatsapp.pairing_code", event.data);
        if (state) setPairingState(state);
      } else if (isPairingStateEvent(event)) {
        const state = pairingStateFromEvent("whatsapp.pairing_state", event.data);
        if (state) setPairingState(state);
      } else if (event.type === "error") {
        if (event.data.message && event.data.message !== lastErrorRef.current) {
          lastErrorRef.current = event.data.message;
          pushToast({ message: event.data.message, tone: "error" });
        }
      }

      for (const handler of handlersRef.current) {
        try {
          handler(event);
        } catch (error) {
          console.error("ppipac realtime handler failed", error);
        }
      }
    };

    const connect = () => {
      if (disposed) return;
      setConnection(attempt === 0 ? "connecting" : "reconnecting");
      setReady(false);

      let next: WebSocket;
      try {
        next = new WebSocket(buildWebSocketUrl(token));
      } catch {
        scheduleReconnect();
        return;
      }
      socket = next;

      next.addEventListener("open", () => {
        if (disposed) return;
        lastActivity = Date.now();
        setConnection("connecting");
        pingTimer = window.setInterval(() => {
          if (Date.now() - lastActivity > ACTIVITY_TIMEOUT_MS) {
            next.close();
            return;
          }
          try {
            next.send(JSON.stringify({ type: "ping" }));
          } catch {
            next.close();
          }
        }, PING_INTERVAL_MS);
      });

      next.addEventListener("message", (message) => {
        if (disposed) return;
        if (typeof message.data !== "string") return;
        const event = parseRealtimeEvent(message.data);
        if (!event) return;
        if ((event.type as string) === "pong") {
          lastActivity = Date.now();
          return;
        }
        dispatch(event);
      });

      next.addEventListener("error", () => {
        if (disposed) return;
        try {
          next.close();
        } catch {
          // Already closed.
        }
      });

      next.addEventListener("close", () => {
        if (disposed) return;
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        socket = null;
        setReady(false);
        scheduleReconnect();
      });
    };

    connect();

    return () => {
      disposed = true;
      clearTimers();
      if (socket) {
        socket.close(1000, "client closing");
        socket = null;
      }
    };
  }, [
    token,
    enabled,
    retryNonce,
    pushToast,
    serverLocked,
    serverUnlocked,
    userUpdated,
    setBridgeStatus,
    setPairingState,
  ]);

  const reconnecting = connection === "reconnecting";
  const bridgeReconnecting = isWhatsAppReconnecting(bridgeStatus);
  const value = useMemo<RealtimeContextValue>(
    () => ({
      connection,
      ready,
      readyCount,
      online,
      reconnecting,
      locked,
      bridgeStatus,
      bridgeReconnecting,
      qr,
      pairingCode,
      pairingState,
      setBridgeStatus,
      setPairingState,
      clearQr,
      clearPairingCode,
      subscribe,
      retryNow,
    }),
    [
      connection,
      ready,
      readyCount,
      online,
      reconnecting,
      locked,
      bridgeStatus,
      bridgeReconnecting,
      qr,
      pairingCode,
      pairingState,
      setBridgeStatus,
      setPairingState,
      clearQr,
      clearPairingCode,
      subscribe,
      retryNow,
    ],
  );

  return (
    <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>
  );
}
