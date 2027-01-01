/**
 * Phone-number pairing: how long a code lives and what we can honestly say when
 * an attempt ends.
 *
 * ## The lifetime
 *
 * Baileys does not document a lifetime for the 8-character code, and WhatsApp
 * does not send one: `requestPairingCode` only returns the code. What *is*
 * bounded is the socket that carries the attempt. Baileys opens the login
 * socket with one 60 s QR reference and five 20 s ones
 * (`node_modules/baileys/lib/Socket/socket.js`, `genPairQR`), then closes it
 * with `QR refs attempts ended` — 160 s after the first `qr` update, whatever
 * the person is doing on the phone. whatsmeow records the same window and says
 * the code's exact expiry is unknown, bounded by that socket
 * (`pair_code.go`, "Exact code expiry: unknown … bounded by the ~160 s
 * socket").
 *
 * WhatsApp's own linking screen tells the person the code is valid for "about
 * a minute", and every client built on Baileys (and Baileys' own docs) repeats
 * that. A code that is only advertised for about a minute cannot be trusted
 * for 160 s, so the conservative value is the minute: the app refreshes at
 * 45 s and the attempt is never longer than the code it shows.
 *
 * `PAIRING_CODE_TTL_MS` is the single constant. Changing it changes what the
 * app counts down, so nothing else may hard-code the number.
 */
export const PAIRING_CODE_TTL_MS = 60_000;

/**
 * Stable machine reason for `last_error`. The app maps these to its own copy,
 * so the wording can change without breaking the screen; a reason that is not
 * here must never be invented by the app.
 */
export type WhatsAppErrorCode =
  | "pairing_expired"
  | "pairing_rejected"
  | "pairing_wrong_number"
  | "pairing_rate_limited"
  | "pairing_unavailable"
  | "device_removed"
  | "logged_out"
  | "network";

export interface StatusFailure {
  code: WhatsAppErrorCode;
  /** Complete sentence with the next step; also shown when no app is open. */
  message: string;
}

/** WhatsApp's `DisconnectReason.restartRequired`: paired, reconnect now. */
const STREAM_RESTART_REQUIRED = 515;
/** WhatsApp's `DisconnectReason.loggedOut`: the device is gone or rejected. */
const STREAM_LOGGED_OUT = 401;

export interface CloseContext {
  /** `lastDisconnect.error.output.statusCode`, when there is one. */
  statusCode?: number | undefined;
  /** The stored credentials already belong to a linked account. */
  registered: boolean;
  /** The person asked for a phone-number code, not a QR scan. */
  phoneAttempt: boolean;
  /** WhatsApp answered `conflict type="device_removed"`. */
  deviceRemoved: boolean;
  /** The attempt already reported a specific failure (a refused code). */
  previousFailure?: boolean | undefined;
}

export interface CloseOutcome {
  /** No error: WhatsApp asked for a reconnect after a successful pairing. */
  quiet: boolean;
  /** Delete credentials so no half-paired identity survives. */
  wipe: boolean;
  /** Do not reconnect; the attempt is over and needs a new code. */
  stop: boolean;
  /** `null` with `stop` set means "keep the reason already on screen". */
  failure: StatusFailure | null;
}

/**
 * Decide what one socket close means.
 *
 * A code is tied to the socket that asked for it, so a phone-number attempt
 * that loses its socket is over: reconnecting would sit in "attempting
 * registration" with an identity WhatsApp will reject (the 401 in
 * `.run/bridge.log` at 10:37:53). A *registered* account that drops keeps
 * reconnecting; a QR attempt keeps its old behaviour.
 */
export function pairingCloseOutcome(context: CloseContext): CloseOutcome {
  const quiet = { quiet: true, wipe: false, stop: false, failure: null };

  if (context.statusCode === STREAM_RESTART_REQUIRED) return quiet;

  if (context.deviceRemoved) {
    return {
      quiet: false,
      wipe: true,
      stop: true,
      failure: {
        code: "device_removed",
        message:
          "WhatsApp removed this device from another phone. Link it again to reconnect.",
      },
    };
  }

  if (context.statusCode === STREAM_LOGGED_OUT) {
    if (context.phoneAttempt && !context.registered) {
      return {
        quiet: false,
        wipe: true,
        stop: true,
        failure: context.previousFailure === true
          ? null
          : {
              code: "pairing_expired",
              message:
                "WhatsApp dropped this attempt before the code was confirmed. Get a new code and type it straight away.",
            },
      };
    }
    return {
      quiet: false,
      wipe: true,
      stop: true,
      failure: {
        code: "logged_out",
        message: "WhatsApp logged this device out. Link it again.",
      },
    };
  }

  if (context.phoneAttempt && !context.registered) {
    // Socket lost (a 160 s timeout, a dropped uplink, a phone that never
    // answered). The code on screen died with it. A failure already shown —
    // a refused request, a rate limit — is more specific than "expired", so it
    // stays on screen until the person asks again.
    return {
      quiet: false,
      wipe: true,
      stop: true,
      failure: context.previousFailure === true
        ? null
        : {
            code: "pairing_expired",
            message:
              "The linking attempt ended before WhatsApp confirmed the code. Get a new code and type it straight away.",
          },
    };
  }

  return {
    quiet: false,
    wipe: false,
    stop: false,
    failure: {
      code: "network",
      message: "The connection to WhatsApp dropped. Reconnecting…",
    },
  };
}

/**
 * Why WhatsApp refused to hand out a code, as far as the answer can tell us.
 * An IQ failure carries only a status code, so anything unknown stays
 * `pairing_unavailable` rather than pretending to know more.
 */
export function pairingRequestFailure(statusCode?: number): StatusFailure {
  if (statusCode === 429) {
    return {
      code: "pairing_rate_limited",
      message:
        "WhatsApp is limiting pairing right now. Wait a few minutes, or scan the QR code.",
    };
  }
  if (statusCode === 400) {
    return {
      code: "pairing_wrong_number",
      message:
        "WhatsApp did not accept this number. Check that it has WhatsApp and includes the country code, or scan the QR code.",
    };
  }
  if (statusCode === 401 || statusCode === 403) {
    return {
      code: "pairing_rejected",
      message:
        "WhatsApp refused the pairing request. Try again in a few minutes, or scan the QR code.",
    };
  }
  return {
    code: "pairing_unavailable",
    message: "WhatsApp did not return a pairing code. Scan the QR code instead.",
  };
}

/** The socket closed before the handshake could even ask for a code. */
export function pairingHandshakeTimeout(): StatusFailure {
  return {
    code: "pairing_unavailable",
    message:
      "WhatsApp did not return a pairing code in time. Scan the QR code instead.",
  };
}

/**
 * Lifecycle of the current pairing attempt. `code_ready` carries a live 8-char
 * code until `expires_at`; a stable socket may keep the attempt open past that
 * so an explicit refresh can issue a new code without reconnecting.
 */
export type PairingPhase =
  | "idle"
  | "handshake"
  | "code_pending"
  | "code_ready"
  | "qr_ready"
  | "expired"
  | "failed";

/**
 * Per-user pairing snapshot served by `GET /sessions/:userId/pairing` and
 * `SessionManager.getPairingState`. `code` is only present while
 * `phase === "code_ready"` and `expires_at` is in the future; it is never
 * logged.
 */
export interface PairingState {
  phase: PairingPhase;
  code: string | null;
  phone_number: string | null;
  issued_at: string | null;
  expires_at: string | null;
  last_error: string | null;
  last_error_code: WhatsAppErrorCode | null;
  /** True when a live pairing socket can issue a fresh code on refresh. */
  can_refresh: boolean;
  updated_at: string;
}

/** Digits-only phone helper shared by pairing state comparisons. */
export function digitsOnlyPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  return digits === "" ? null : digits;
}

export function samePairingPhone(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean {
  const a = digitsOnlyPhone(left);
  const b = digitsOnlyPhone(right);
  return a !== null && b !== null && a === b;
}

export function idlePairingState(
  nowMs: number = Date.now(),
): PairingState {
  return {
    phase: "idle",
    code: null,
    phone_number: null,
    issued_at: null,
    expires_at: null,
    last_error: null,
    last_error_code: null,
    can_refresh: false,
    updated_at: new Date(nowMs).toISOString(),
  };
}

/** The code's advertised minute elapsed while the pairing socket stayed open. */
export function pairingCodeExpired(): StatusFailure {
  return {
    code: "pairing_expired",
    message: "The pairing code expired. Request a new code to link this device.",
  };
}

/**
 * Read-time view of a snapshot: if the code TTL passed before the expiry timer
 * ran (suspended event loop, fake clocks), report it expired and withhold the
 * dead code so callers can never replay it.
 */
export function effectivePairingState(
  state: PairingState,
  nowMs: number = Date.now(),
): PairingState {
  if (state.phase !== "code_ready" || state.expires_at === null) return state;
  const expires = Date.parse(state.expires_at);
  if (!Number.isFinite(expires) || expires > nowMs) return state;
  return {
    ...state,
    phase: "expired",
    code: null,
    last_error: state.last_error ?? pairingCodeExpired().message,
    last_error_code: state.last_error_code ?? "pairing_expired",
    updated_at: new Date(nowMs).toISOString(),
  };
}
