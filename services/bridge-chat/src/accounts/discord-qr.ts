//Co-created by ai DeepSeek V4.1 Flash 1017
import { createHash, randomBytes } from "node:crypto";

import sodium from "libsodium-wrappers";
import WebSocket, { type RawData } from "ws";

import type { LoggerLike } from "../events.js";
import { num, str } from "../util.js";

const REMOTE_AUTH_URL = "https://discord.com/api/v9/users/@me/remote-auth";
/** The handshake the desktop client uses for "log in with QR code". */
const REMOTE_AUTH_GATEWAY = "wss://remote-auth-gateway.discord.gg/?v=1";
const DISCORD_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const QR_CONTENT_PREFIX = "https://discord.com/ra/";
/** Discord keeps a remote-auth ticket usable for about two minutes. */
const QR_TTL_SECONDS = 120;

export type QrLoginState = "pending" | "connected" | "expired" | "error";

export interface QrLoginStartResult {
  state: QrLoginState;
  /** Exact string to render as the QR code; present while `pending`. */
  qr?: string;
  expires_in?: number;
  /** Why a start failed; the UI shows it when `state` is `error`. */
  detail?: string;
}

export interface QrLoginStatusResult {
  state: QrLoginState;
  detail: string;
  /** Only present once Discord delivered the user token. */
  credentials?: Record<string, unknown>;
}

export interface DiscordKeypair {
  publicKey: Uint8Array;
  privateKey: Uint8Array;
}

export interface DiscordQrLoginOptions {
  logger: LoggerLike;
  /** Test seam; defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** Test seam for the sealed-box keypair; defaults to libsodium. */
  createKeypair?: () => Promise<DiscordKeypair>;
  /** Clock used for the QR lifetime; tests advance it to reach `expired`. */
  now?: () => number;
}

interface PendingQr {
  socket: WebSocket | null;
  keypair: DiscordKeypair;
  state: QrLoginState;
  detail: string;
  expiresAt: number;
  expiryTimer: ReturnType<typeof setTimeout> | null;
  /** Set only on `pending_finish`; wiped when the QR window closes. */
  token: string | null;
}

/**
 * QR sign-in: the bridge registers a sealed-box fingerprint with Discord, shows
 * the returned `https://discord.com/ra/<ticket>` code, and decrypts the user
 * token the phone app sends once the person confirms. Nothing is written to
 * disk and the token is dropped when the account stops or the window closes.
 */
export class DiscordQrLoginManager {
  private readonly pending = new Map<string, PendingQr>();
  private readonly fetchImpl: typeof fetch;
  private readonly createKeypair: (() => Promise<DiscordKeypair>) | null;
  private readonly clock: () => number;
  private readonly logger: LoggerLike;
  private shuttingDown = false;

  constructor(options: DiscordQrLoginOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.createKeypair = options.createKeypair ?? null;
    this.clock = options.now ?? Date.now;
    this.logger = options.logger;
  }

  async start(accountId: string): Promise<QrLoginStartResult> {
    if (this.shuttingDown) return { state: "error", detail: "bridge is shutting down" };
    this.clear(accountId);
    await sodium.ready;

    const keypair = await this.keypair();
    const fingerprint = encodeFingerprint(keypair.publicKey);

    let response: Response;
    try {
      response = await this.fetchImpl(REMOTE_AUTH_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": DISCORD_USER_AGENT,
        },
        body: JSON.stringify({ fingerprint }),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return { state: "error", detail: "Discord did not answer the QR sign-in request" };
    }

    let raw = "";
    try {
      raw = await response.text();
    } catch {
      raw = "";
    }
    let payload: unknown = null;
    if (raw !== "") {
      try {
        payload = JSON.parse(raw);
      } catch {
        payload = null;
      }
    }
    const ticket = response.ok ? str(payload, "ticket") : null;
    if (ticket === null || ticket === "") {
      this.logger.warn(
        {
          accountId,
          source: "discord",
          status: response.status,
          body: truncateBody(raw),
        },
        "discord qr sign-in request rejected",
      );
      return {
        state: "error",
        detail:
          "Discord refused QR sign-in — sign in with email and password instead",
      };
    }

    const apiExpiry = num(payload, "expires_in");
    const expiresIn =
      apiExpiry !== null && apiExpiry > 0 ? Math.round(apiExpiry) : QR_TTL_SECONDS;
    const pending: PendingQr = {
      socket: null,
      keypair,
      state: "pending",
      detail: "open the QR code in the Discord phone app to confirm",
      expiresAt: this.clock() + expiresIn * 1_000,
      expiryTimer: null,
      token: null,
    };
    this.pending.set(accountId, pending);
    this.armExpiry(accountId, pending, expiresIn);
    this.openSocket(accountId, pending, fingerprint);

    this.logger.info(
      { accountId, source: "discord", state: "pending" },
      "discord qr sign-in started",
    );
    return {
      state: "pending",
      qr: `${QR_CONTENT_PREFIX}${ticket}`,
      expires_in: expiresIn,
    };
  }

  status(accountId: string): QrLoginStatusResult {
    const pending = this.pending.get(accountId);
    if (pending === undefined) {
      return { state: "error", detail: "no QR sign-in is in progress" };
    }
    // The timer normally enforces the deadline; this guards against a stalled
    // event loop without keeping an expired token readable.
    if (this.clock() >= pending.expiresAt) this.expire(accountId, pending);
    if (pending.state === "connected" && pending.token !== null) {
      return {
        state: "connected",
        detail: pending.detail,
        credentials: { mode: "user", user_token: pending.token },
      };
    }
    return { state: pending.state, detail: pending.detail };
  }

  /** Drop the socket, timer, keypair and any token for an account. */
  clear(accountId: string): void {
    const pending = this.pending.get(accountId);
    if (pending === undefined) return;
    this.pending.delete(accountId);
    pending.token = null;
    this.closeSocket(pending);
    this.disarmExpiry(pending);
  }

  shutdown(): void {
    this.shuttingDown = true;
    for (const accountId of [...this.pending.keys()]) this.clear(accountId);
  }

  private async keypair(): Promise<DiscordKeypair> {
    if (this.createKeypair !== null) return this.createKeypair();
    const pair = sodium.crypto_box_keypair();
    return { publicKey: pair.publicKey, privateKey: pair.privateKey };
  }

  private armExpiry(accountId: string, pending: PendingQr, seconds: number): void {
    const timer = setTimeout(() => this.expire(accountId, pending), seconds * 1_000);
    timer.unref?.();
    pending.expiryTimer = timer;
  }

  private disarmExpiry(pending: PendingQr): void {
    if (pending.expiryTimer !== null) clearTimeout(pending.expiryTimer);
    pending.expiryTimer = null;
  }

  /** Close the QR window: the ticket is dead, so the token goes with it. */
  private expire(accountId: string, pending: PendingQr): void {
    if (pending.state === "expired") return;
    pending.state = "expired";
    pending.detail = "the QR code expired; start again";
    pending.token = null;
    this.closeSocket(pending);
    this.disarmExpiry(pending);
    this.logger.info(
      { accountId, source: "discord", state: "expired" },
      "discord qr sign-in window closed",
    );
  }

  private openSocket(accountId: string, pending: PendingQr, fingerprint: string): void {
    let socket: WebSocket;
    try {
      socket = new WebSocket(REMOTE_AUTH_GATEWAY);
    } catch {
      pending.state = "error";
      pending.detail = "Discord's sign-in gateway is unreachable";
      return;
    }
    pending.socket = socket;

    socket.on("open", () => {
      socket.send(JSON.stringify({ op: "init", encoded_fingerprint: fingerprint }));
    });
    socket.on("message", (data: RawData) => {
      this.handleMessage(accountId, pending, data);
    });
    socket.on("error", () => {
      this.fail(accountId, pending, "Discord closed the sign-in connection; start again");
    });
    socket.on("close", () => {
      if (pending.socket === socket) pending.socket = null;
      // A clean close after `pending_finish` is expected; anything else means
      // the handshake died before the token arrived.
      this.fail(accountId, pending, "Discord closed the sign-in connection; start again");
    });
  }

  private handleMessage(accountId: string, pending: PendingQr, data: RawData): void {
    // A late message from a socket we already dropped must not resurrect state.
    if (this.pending.get(accountId) !== pending) return;
    let payload: unknown;
    try {
      payload = JSON.parse(data.toString());
    } catch {
      return;
    }

    switch (str(payload, "op")) {
      case "pending_remote_init": {
        // A fresh random value per handshake; it only proves this socket is
        // the one that registered the fingerprint.
        this.send(pending, {
          op: "fingerprint",
          fingerprint: randomBytes(32).toString("base64"),
        });
        return;
      }
      case "pending_login": {
        // The phone app scanned and confirmed; hand Discord the ticket so it
        // seals the user payload to our public key.
        const ticket = str(payload, "ticket") ?? "";
        if (ticket === "") {
          this.fail(accountId, pending, "Discord did not return a sign-in ticket");
          return;
        }
        this.send(pending, { op: "login", ticket });
        return;
      }
      case "pending_finish": {
        const token = this.unseal(str(payload, "encrypted_user_payload"), pending.keypair);
        if (token === null) {
          this.fail(accountId, pending, "Discord's sign-in payload could not be read");
          return;
        }
        pending.state = "connected";
        pending.detail = "Signed in to Discord";
        pending.token = token;
        this.closeSocket(pending);
        this.disarmExpiry(pending);
        // The window is over, but the token stays readable until the server
        // collects it and starts the session.
        this.armExpiry(accountId, pending, QR_TTL_SECONDS);
        this.logger.info(
          { accountId, source: "discord", state: "connected" },
          "discord qr sign-in completed",
        );
        return;
      }
      case "cancel":
        pending.state = "expired";
        pending.detail = "the Discord app cancelled the sign-in; start again";
        pending.token = null;
        this.closeSocket(pending);
        this.disarmExpiry(pending);
        return;
      default:
        // `pending_ticket` carries the scanned user's partial profile, which
        // this bridge does not need.
        return;
    }
  }

  private fail(accountId: string, pending: PendingQr, detail: string): void {
    if (this.pending.get(accountId) !== pending) return;
    if (pending.state !== "pending") return;
    pending.state = "error";
    pending.detail = detail;
    this.closeSocket(pending);
    this.disarmExpiry(pending);
  }

  private send(pending: PendingQr, payload: Record<string, unknown>): void {
    const socket = pending.socket;
    if (socket === null || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(payload));
  }

  private closeSocket(pending: PendingQr): void {
    const socket = pending.socket;
    pending.socket = null;
    if (socket === null) return;
    try {
      socket.close();
    } catch {
      // Closing an already closed socket is not an error worth reporting.
    }
  }

  /** Open the sealed box Discord sends on `pending_finish`. */
  private unseal(encoded: string | null, keypair: DiscordKeypair): string | null {
    if (encoded === null || encoded === "") return null;
    try {
      // Discord's payload is unpadded base64; libsodium wants the padding.
      const padded = encoded.padEnd(Math.ceil(encoded.length / 4) * 4, "=");
      const sealed = sodium.from_base64(padded, sodium.base64_variants.ORIGINAL);
      const plain = sodium.crypto_box_seal_open(
        sealed,
        keypair.publicKey,
        keypair.privateKey,
      );
      const payload = JSON.parse(Buffer.from(plain).toString("utf8")) as unknown;
      const token = (str(payload, "token") ?? "").trim();
      return token === "" ? null : token;
    } catch {
      return null;
    }
  }
}

const BODY_SNIPPET_LIMIT = 200;

/** Short, single-line response body for diagnostics; never logged verbatim. */
function truncateBody(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  return collapsed.length > BODY_SNIPPET_LIMIT
    ? `${collapsed.slice(0, BODY_SNIPPET_LIMIT)}…`
    : collapsed;
}

/**
 * Discord identifies a remote-auth client by `base64(sha256(public key))`, not
 * by the key itself.
 */
function encodeFingerprint(publicKey: Uint8Array): string {
  return createHash("sha256").update(publicKey).digest("base64");
}
