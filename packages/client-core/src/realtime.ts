/**
 * Minimal realtime client. Works with the browser WebSocket and React Native's
 * WebSocket implementation, and accepts a fake implementation for tests.
 */

export type RealtimeStatus = "connecting" | "open" | "closed" | "error";

export interface RealtimeEvent {
  type: string;
  data: unknown;
}

export interface RealtimeOptions {
  baseUrl: string;
  getToken: () => string | null | undefined;
  onEvent: (event: RealtimeEvent) => void;
  onStatus?: (status: RealtimeStatus) => void;
  WebSocketImpl?: typeof WebSocket;
  /** Reconnect automatically after an unexpected close. Defaults to true. */
  reconnect?: boolean;
}

export const HEARTBEAT_INTERVAL_MS = 25_000;
export const RECONNECT_MIN_MS = 500;
export const RECONNECT_MAX_MS = 30_000;

export function deriveWebSocketUrl(
  baseUrl: string,
  token?: string | null,
): string {
  let base = baseUrl.replace(/\/+$/, "");
  if (/^https:\/\//i.test(base)) {
    base = base.replace(/^https:\/\//i, "wss://");
  } else if (/^http:\/\//i.test(base)) {
    base = base.replace(/^http:\/\//i, "ws://");
  }
  if (!/^wss?:\/\//i.test(base)) {
    throw new Error("baseUrl must be an http(s) or ws(s) URL");
  }
  const url = `${base}/api/v1/ws`;
  return token ? `${url}?token=${encodeURIComponent(token)}` : url;
}

/** Exponential backoff with jitter, clamped to 500ms..30s. */
export function nextReconnectDelay(attempt: number): number {
  const exponential = RECONNECT_MIN_MS * 2 ** Math.max(0, attempt);
  const jittered = exponential * (0.8 + Math.random() * 0.4);
  return Math.min(RECONNECT_MAX_MS, Math.max(RECONNECT_MIN_MS, Math.round(jittered)));
}

export class RealtimeClient {
  private readonly baseUrl: string;
  private readonly getToken: () => string | null | undefined;
  private readonly onEvent: (event: RealtimeEvent) => void;
  private readonly onStatus: ((status: RealtimeStatus) => void) | undefined;
  private readonly WebSocketImpl: typeof WebSocket;
  private readonly reconnect: boolean;

  private socket: WebSocket | undefined;
  private status: RealtimeStatus = "closed";
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  private attempts = 0;
  private closedByUser = true;

  constructor(options: RealtimeOptions) {
    this.baseUrl = options.baseUrl;
    this.getToken = options.getToken;
    this.onEvent = options.onEvent;
    this.onStatus = options.onStatus;
    this.reconnect = options.reconnect ?? true;

    const impl = options.WebSocketImpl ?? globalThis.WebSocket;
    if (typeof impl !== "function") {
      throw new Error("No WebSocket implementation available");
    }
    this.WebSocketImpl = impl;
  }

  connect(): void {
    this.closedByUser = false;
    if (this.status === "connecting" || this.status === "open") return;
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
    this.attempts = 0;
    this.openSocket();
  }

  close(): void {
    this.closedByUser = true;
    this.clearReconnect();
    this.stopHeartbeat();

    const socket = this.socket;
    this.socket = undefined;
    if (socket) {
      try {
        socket.close(1000, "client close");
      } catch {
        // Ignore; some RN implementations throw when the socket is CONNECTING.
      }
    }
    this.setStatus("closed");
  }

  isOpen(): boolean {
    return this.status === "open";
  }

  getStatus(): RealtimeStatus {
    return this.status;
  }

  private openSocket(): void {
    this.setStatus("connecting");

    let url: string;
    try {
      url = deriveWebSocketUrl(this.baseUrl, this.getToken());
    } catch {
      this.setStatus("error");
      return;
    }

    let socket: WebSocket;
    try {
      socket = new this.WebSocketImpl(url) as WebSocket;
    } catch {
      this.setStatus("error");
      this.scheduleReconnect();
      return;
    }
    this.socket = socket;

    addListener(socket, "open", () => {
      if (this.socket !== socket) return;
      this.attempts = 0;
      this.setStatus("open");
      this.startHeartbeat();
    });

    addListener(socket, "message", (event: MessageEvent) => {
      if (this.socket !== socket) return;
      this.handleMessage(event.data);
    });

    addListener(socket, "error", () => {
      if (this.socket !== socket) return;
      this.setStatus("error");
    });

    addListener(socket, "close", () => {
      if (this.socket !== socket) return;
      this.socket = undefined;
      this.stopHeartbeat();
      if (this.closedByUser) {
        this.setStatus("closed");
        return;
      }
      this.scheduleReconnect();
    });
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== "string") return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") return;
    const frame = parsed as { type?: unknown; data?: unknown };
    if (typeof frame.type !== "string") return;
    if (frame.type === "pong") return;

    try {
      this.onEvent({ type: frame.type, data: frame.data });
    } catch {
      // Callbacks must never break the socket loop.
    }
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || !this.reconnect) {
      this.setStatus("closed");
      return;
    }
    if (this.reconnectTimer !== undefined) return;

    const delay = nextReconnectDelay(this.attempts);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = undefined;
      if (!this.closedByUser) this.openSocket();
    }, delay);
  }

  private startHeartbeat(): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => {
      if (this.status !== "open" || !this.socket) return;
      try {
        this.socket.send(JSON.stringify({ type: "ping" }));
      } catch {
        // A failed ping is reported by the subsequent close/error event.
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer !== undefined) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = undefined;
    }
  }

  private clearReconnect(): void {
    if (this.reconnectTimer !== undefined) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = undefined;
    }
  }

  private setStatus(status: RealtimeStatus): void {
    if (this.status === status) return;
    this.status = status;
    try {
      this.onStatus?.(status);
    } catch {
      // Status callbacks must never break the socket loop.
    }
  }
}

type WebSocketEventType = "open" | "message" | "error" | "close";
type WebSocketListener = (event: never) => void;

function addListener(
  socket: WebSocket,
  type: WebSocketEventType,
  handler: WebSocketListener,
): void {
  if (typeof socket.addEventListener === "function") {
    socket.addEventListener(type, handler as EventListener);
  } else {
    // React Native's WebSocket predates addEventListener in some versions.
    (socket as unknown as Record<string, unknown>)[`on${type}`] = handler;
  }
}
