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
  type WhatsAppPairingCode,
} from "@/lib/whatsapp-status";

import { useAuth } from "@/components/providers";
import { useToast } from "@/components/ui/toast";
import {
  buildWebSocketUrl,
  isPairingCodeEvent,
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
  setBridgeStatus: (status: WhatsAppStatus | null) => void;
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
  const clearPairingCode = useCallback(() => setPairingCode(null), []);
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
        if (
          next.state === "connected" ||
          next.state === "disconnected" ||
          next.state === "error"
        ) {
          setPairingCode(null);
        }
      } else if (event.type === "whatsapp.qr") {
        setQr({ qr: event.data.qr, expires_at: event.data.expires_at });
      } else if (isPairingCodeEvent(event)) {
        const data = event.data;
        const code = typeof data?.code === "string" ? data.code.trim() : "";
        if (
          code &&
          typeof data?.phone_number === "string" &&
          data.phone_number &&
          typeof data?.expires_at === "string" &&
          data.expires_at
        ) {
          setPairingCode({
            code,
            phone_number: data.phone_number,
            expires_at: data.expires_at,
          });
        }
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
      setBridgeStatus,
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
      setBridgeStatus,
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
