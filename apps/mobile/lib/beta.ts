/**
 * Beta multi-source helpers.
 *
 * Everything here is pure: capability gating, poll maths, account/chat
 * normalisation and thread collection. Keeping the rules out of components
 * makes the behaviour testable without a React renderer and means the UI
 * cannot accidentally offer an action a source does not advertise.
 */

import type { Chat, ChatParticipant, Message, Reaction } from "@ppipac/contracts";

import { normalizeCaptchaChallenge } from "./captcha";
import { translateCurrent, type TranslationKey } from "./i18n/locales";
import { trimRawMetadata } from "./raw-metadata";
import { replyPreviewForMessage } from "./reply-quote";
import {
  normalizeWaveformPeaks,
  waveformPeaksToBars,
} from "./recording";
import { isNotificationLevel } from "./notification-level";
import {
  ownReactionEmoji,
  reactionEmojiKey,
  sameReactionEmoji,
} from "./reaction-emoji";
import type {
  AccountLoginCaptcha,
  AccountLoginVerifyRequest,
  AccountQrStart,
  AccountQrStatus,
  AccountStatus,
  BetaChat,
  BetaMessage,
  BridgeAccount,
  Capabilities,
  CapabilityKey,
  ChatSource,
  CredentialField,
  MessageTranscription,
  Poll,
  PollOption,
  PollTotal,
  PollVote,
  PollVoter,
  Source,
  SourceInfo,
  SourceMeta,
  SignInMode,
  TranscriptionStatus,
} from "./types";

export const SOURCE_IDS: Source[] = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
  "sms",
];

/** A route param is a string (or a repeated string); keep it only when it
 * names a source the screen actually has. */
export function sourceFromRouteParam(
  value: string | string[] | undefined,
  sources: readonly Source[] = SOURCE_IDS,
): Source | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  return sources.find((source) => source === raw) ?? null;
}

const CAPABILITY_DEFAULTS: Capabilities = {
  text: true,
  media: false,
  attachments: false,
  reactions: false,
  replies: false,
  threads: false,
  edits: false,
  deletes: false,
  native_polls: false,
  native_poll_create: true,
  local_polls: false,
  // Older servers omit this; media and text travel together by default.
  media_captions: true,
  read_receipts: false,
  typing: false,
  presence: false,
  voice: false,
  stickers: false,
  mentions: false,
  private_reply: false,
  pin: false,
};

export const CAPABILITY_KEYS: CapabilityKey[] = [
  "text",
  "media",
  "attachments",
  "reactions",
  "replies",
  "threads",
  "edits",
  "deletes",
  "native_polls",
  "native_poll_create",
  "local_polls",
  "media_captions",
  "read_receipts",
  "typing",
  "presence",
  "voice",
  "stickers",
  "mentions",
  "private_reply",
  "pin",
];

/**
 * The shared server-local lobby is text-only: the server turns an attachment
 * into an `[attachment]` placeholder and does not fan replies or polls out to
 * other accounts. A 1:1 ppipac room has a single peer, so `capabilitiesForChat`
 * adds receipts, edits, deletes, reactions, mentions, typing and photos.
 */
export const LOCAL_CAPABILITIES: Capabilities = {
  ...CAPABILITY_DEFAULTS,
  text: true,
};

function caps(overrides: Partial<Capabilities>): Capabilities {
  return { ...CAPABILITY_DEFAULTS, ...overrides };
}

function field(
  name: string,
  label: string,
  type: CredentialField["type"],
  options: Partial<CredentialField> = {},
): CredentialField {
  return {
    name,
    label,
    type,
    required: options.required ?? true,
    placeholder: options.placeholder ?? null,
    help: options.help ?? null,
    options: options.options ?? null,
    when: options.when ?? null,
  };
}

/**
 * Static fallback metadata copied from docs/BETA-CONTRACT.md. The server's
 * `/sources` response wins when it exists; this keeps the app useful against
 * an older server (and makes the connect form visible before the first fetch).
 */
export const SOURCE_META: Record<Source, SourceMeta> = {
  whatsapp: {
    id: "whatsapp",
    label: "WhatsApp",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      edits: true,
      deletes: true,
      native_polls: true,
      local_polls: true,
      read_receipts: true,
      typing: true,
      presence: true,
      voice: true,
      stickers: true,
      mentions: true,
      private_reply: true,
      pin: true,
    }),
    credential_fields: [],
    docs_url: null,
    limit:
      "The original bridge. Pairing is one number per account; threads are not available.",
    partial: ["presence"],
  },
  telegram: {
    id: "telegram",
    label: "Telegram",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      edits: true,
      deletes: true,
      native_polls: true,
      local_polls: true,
      typing: true,
      voice: true,
      stickers: true,
      mentions: true,
    }),
    credential_fields: [
      field("phone", "Phone number", "text", {
        placeholder: "+420701123456",
        help: "With the country code.",
      }),
      field("api_id", "API id", "text", {
        help: "From my.telegram.org, API development tools.",
      }),
      field("api_hash", "API hash", "password", {
        help: "From the same page as the API id.",
      }),
    ],
    docs_url: null,
    limit: "Signs in as you. Telegram sends a code to your phone.",
    partial: ["reactions"],
  },
  discord: {
    id: "discord",
    label: "Discord",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      threads: true,
      edits: true,
      deletes: true,
      native_polls: true,
      local_polls: true,
      read_receipts: true,
      typing: true,
      presence: true,
      voice: true,
      stickers: true,
      mentions: true,
    }),
    credential_fields: [
      // The app signs in as the person, like the Discord app itself. Discord
      // then asks for the 6-digit 2FA code; a QR scan skips the password.
      field("username", "Username", "text", {
        when: "user",
        placeholder: "yourname",
        help: "The account you are signed in to in the Discord app.",
      }),
      field("password", "Password", "password", {
        when: "user",
        help: "Used once to sign in; the session is kept encrypted instead.",
      }),
    ],
    docs_url: null,
    limit:
      "Signs in as you over Discord's unofficial API. Self-bots can get the account banned.",
    partial: ["read_receipts", "voice"],
  },
  slack: {
    id: "slack",
    label: "Slack",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      threads: true,
      edits: true,
      deletes: true,
      local_polls: true,
      read_receipts: true,
      presence: true,
      voice: true,
      mentions: true,
    }),
    credential_fields: [
      field("user_token", "Session token", "password", {
        placeholder: "xoxc-…",
        help: "The xoxc- token from your Slack web session.",
      }),
      field("cookie", "Session cookie", "password", {
        help: "The d= cookie from the same browser session.",
      }),
    ],
    docs_url: null,
    limit: "Uses your Slack web session, which can break without notice.",
    partial: ["read_receipts", "voice"],
  },
  matrix: {
    id: "matrix",
    label: "Matrix",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      threads: true,
      edits: true,
      deletes: true,
      native_polls: true,
      local_polls: true,
      read_receipts: true,
      typing: true,
      presence: true,
      voice: true,
      stickers: true,
      mentions: true,
    }),
    credential_fields: [
      field("homeserver_url", "Homeserver", "url", {
        placeholder: "https://matrix.org",
      }),
      field("username", "Username", "text", {
        placeholder: "@you:example.org",
        help: "Your Matrix id or localpart.",
      }),
      field("password", "Password", "password", {
        help: "Used once to get a token; never stored in plaintext.",
      }),
    ],
    docs_url: null,
    limit: "Native polls may not render on older homeservers.",
    partial: [],
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
    // Matches the server's Instagram user-session capabilities: native polls
    // are readable/votable but not creatable, local polls are off, and
    // media+captions split into two linked rows on the private API.
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      deletes: true,
      native_polls: true,
      native_poll_create: false,
      local_polls: false,
      media_captions: false,
      read_receipts: true,
      typing: false,
      voice: true,
    }),
    credential_fields: [
      // The app signs in as the person, like the Instagram app itself.
      field("username", "Instagram username", "text", {
        when: "user",
        placeholder: "yourname",
        help: "The account you are signed in to in the Instagram app.",
      }),
      field("password", "Password", "password", {
        when: "user",
        help: "Used once to sign in; the session is kept encrypted instead.",
      }),
      field("ig_user_id", "Instagram user id", "text", {
        when: "bot",
        placeholder: "1784…",
        help: "Meta app → Instagram API → your professional account id.",
      }),
      field("access_token", "Access token", "password", {
        when: "bot",
        placeholder: "EAAG…",
        help: "Token with instagram_manage_messages.",
      }),
    ],
    docs_url: null,
    limit:
      "Password sign-in no longer works. Sign in to Instagram in the in-app browser with your password; the session is imported from there.",
    partial: ["reactions", "replies", "edits", "typing", "polls"],
  },
  facebook: {
    id: "facebook",
    label: "Facebook",
    capabilities: caps({
      media: true,
      attachments: true,
      reactions: true,
      replies: true,
      deletes: true,
      local_polls: true,
      read_receipts: true,
      typing: true,
      voice: true,
      mentions: true,
    }),
    credential_fields: [
      field("page_id", "Page id", "text", {
        placeholder: "104…",
        help: "The Page whose Messenger inbox you want to read.",
      }),
      field("page_access_token", "Page access token", "password", {
        placeholder: "EAAG…",
        help: "Needs pages_messaging and pages_read_engagement.",
      }),
      field("app_secret", "App secret", "password", {
        required: false,
        help: "Optional, for webhook signature verification.",
      }),
    ],
    docs_url: null,
    limit: "Needs a Meta app and a Page token.",
    partial: ["replies", "deletes", "attachments", "voice", "mentions"],
  },
  snapchat: {
    id: "snapchat",
    label: "Snapchat",
    // Matches the Snapchat bridge: text, media and replies work; reactions,
    // edits, polls, read receipts, typing, presence and attachments do not.
    capabilities: caps({
      media: true,
      replies: true,
    }),
    credential_fields: [],
    docs_url: null,
    limit:
      "Sign in through Snapchat Web in the app browser. Text, photos and videos are supported; reactions, edits and polls are not.",
    partial: ["reactions", "edits", "polls"],
  },
  /**
   * SMS has no bridge account: this Android phone is the gateway and the
   * server just queues commands for it. Text only - a plain SMS cannot carry
   * media, reactions or replies. No read receipts either; delivery ticks come
   * from the message status, and the chat screen marks SMS read locally.
   */
  sms: {
    id: "sms",
    label: "SMS",
    capabilities: caps({}),
    credential_fields: [],
    docs_url: "https://ppipac.dev/docs/sms",
    limit:
      "Uses this Android phone as the gateway. Plain SMS only: no MMS, RCS, media or reactions.",
    partial: [],
  },
};

export const DEFAULT_SOURCES: SourceInfo[] = SOURCE_IDS.map((id) => {
  const meta = SOURCE_META[id];
  return {
    id,
    label: meta.label,
    capabilities: meta.capabilities,
    credential_fields: meta.credential_fields,
    docs_url: meta.docs_url,
  };
});

/* -------------------------------------------------------------------------- */
/* Connections and interactive login                                         */
/* -------------------------------------------------------------------------- */

/**
 * The bridge's sign-in mode. Instagram can technically still be driven through
 * Meta's official Graph API, but the app does not push it: Jachym asked for the
 * personal path only. `chosen` stays for callers that deliberately pick a mode.
 */
export function signInModeFor(
  source: Source,
  chosen?: SignInMode | null,
): SignInMode {
  // Facebook has no vetted password client, so it stays on the Graph token.
  if (source === "facebook") return "bot";
  if (source === "instagram") return chosen ?? "user";
  return "user";
}

/** Sources whose sign-in can run interactively in the app (code/password or
 * an in-app browser conversation). */
const INTERACTIVE_LOGIN_SOURCES: ReadonlySet<Source> = new Set<Source>([
  "telegram",
  "instagram",
  "discord",
  "slack",
  "snapchat",
]);

/** Sources whose sign-in can start from a scanned QR instead of a password. */
const QR_LOGIN_SOURCES: ReadonlySet<Source> = new Set<Source>(["discord"]);

export function supportsInteractiveLogin(source: Source): boolean {
  return INTERACTIVE_LOGIN_SOURCES.has(source);
}

export function supportsQrLogin(source: Source): boolean {
  return QR_LOGIN_SOURCES.has(source);
}

/** Credential fields to show; the legacy `mode` field is never rendered, and
 * fields tagged with `when` only appear for that sign-in mode. */
export function credentialFields(
  fields: CredentialField[],
  mode?: SignInMode,
): CredentialField[] {
  return fields.filter(
    (field) =>
      field.name !== "mode" &&
      (mode === undefined || !field.when || field.when === mode),
  );
}

/**
 * Fields the main credential form renders. A `session` field is never shown:
 * the app does not offer importing one, even when the server still accepts it.
 * Discord's `user_token` is hidden too: existing accounts keep their stored
 * session, but new sign-ins only ask for username/email and password (or QR).
 */
export function loginFormFields(
  fields: CredentialField[],
  source?: Source,
  options?: { includeDiscordToken?: boolean },
): CredentialField[] {
  return fields.filter((field) => {
    if (field.name === "session") return false;
    if (
      source === "discord" &&
      field.name === "user_token" &&
      !options?.includeDiscordToken
    ) {
      return false;
    }
    return true;
  });
}

/** Trimmed, non-empty credential values plus the sign-in mode tag. */
export function buildAccountCredentials(
  fields: CredentialField[],
  values: Record<string, string>,
  mode: SignInMode,
): Record<string, string> {
  const credentials: Record<string, string> = {};
  for (const field of credentialFields(fields, mode)) {
    const value = (values[field.name] ?? "").trim();
    if (value) credentials[field.name] = value;
  }
  credentials.mode = mode;
  return credentials;
}

/**
 * The first required field still empty, or null when the form can be sent.
 * The server still accepts a stored/pasted Discord `user_token` in place of
 * the username and password pair; keep that fallback even though the mobile
 * form no longer offers the field.
 */
export function firstMissingCredential(
  fields: CredentialField[],
  values: Record<string, string>,
): CredentialField | null {
  const token = (values.user_token ?? "").trim();
  return (
    fields.find((candidate) => {
      if (!candidate.required) return false;
      if ((values[candidate.name] ?? "").trim()) return false;
      const replacedByToken =
        token.length > 0 &&
        (candidate.name === "username" || candidate.name === "password");
      return !replacedByToken;
    }) ?? null
  );
}

export const ACCOUNT_LOGIN_STATES = [
  "code_sent",
  "password_required",
  "captcha_required",
  "connected",
  "code_invalid",
  "error",
] as const;

export type AccountLoginState = (typeof ACCOUNT_LOGIN_STATES)[number];

export type AccountLoginPhase =
  | "start"
  | "code"
  | "password"
  | "captcha"
  | "connected"
  | "error";

/** The captcha challenge shape, re-exported so login callers use one module. */
export type { AccountLoginCaptcha };

export interface AccountLoginFlow {
  phase: AccountLoginPhase;
  detail: string | null;
  error: string | null;
  /** The hCaptcha challenge to render while `phase` is `captcha`. */
  captcha?: AccountLoginCaptcha | null;
  /** How/where the next code is delivered, when the network says. */
  method?: AccountLoginMethod | null;
  /** Masked delivery target (e.g. `j***@gmail.com`), never a full address. */
  destination?: string | null;
}

export const ACCOUNT_LOGIN_METHODS = [
  "email",
  "sms",
  "totp",
  "backup",
  "webauthn",
  "unknown",
] as const;

export type AccountLoginMethod = (typeof ACCOUNT_LOGIN_METHODS)[number];

/** Accept only the known delivery methods from the server/bridge. */
export function normalizeLoginMethod(raw: unknown): AccountLoginMethod | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return (ACCOUNT_LOGIN_METHODS as readonly string[]).includes(value)
    ? (value as AccountLoginMethod)
    : null;
}

export const EMPTY_LOGIN_FLOW: AccountLoginFlow = {
  phase: "start",
  detail: null,
  error: null,
  method: null,
  destination: null,
};

export function loginPhaseFor(state: string): AccountLoginPhase {
  switch (state) {
    case "code_sent":
      return "code";
    case "password_required":
      return "password";
    case "captcha_required":
      return "captcha";
    case "connected":
      return "connected";
    case "code_invalid":
      return "code";
    case "error":
      return "error";
    default:
      return "error";
  }
}

export function applyLoginResult(
  flow: AccountLoginFlow,
  result: {
    state: string;
    detail?: string | null;
    captcha?: AccountLoginCaptcha | null;
    method?: string | null;
    destination?: string | null;
  },
): AccountLoginFlow {
  const detail = result.detail?.trim() || null;
  const method = normalizeLoginMethod(result.method);
  const destination = result.destination?.trim().slice(0, 120) || null;
  if (result.state === "captcha_required") {
    // A challenge is not a failure: keep the previous one if this answer is
    // missing or malformed, so the sheet can still be opened or retried.
    return {
      phase: "captcha",
      detail,
      error: null,
      captcha: normalizeCaptchaChallenge(result.captcha) ?? flow.captcha ?? null,
      method: null,
      destination: null,
    };
  }
  if (result.state === "code_invalid") {
    // A rejected code keeps the same destination hint on screen.
    return {
      phase: "code",
      detail,
      error: detail ?? flow.error,
      captcha: null,
      method: method ?? flow.method ?? null,
      destination: destination ?? flow.destination ?? null,
    };
  }
  if (result.state === "error") {
    return {
      phase: "error",
      detail,
      error: detail,
      captcha: null,
      method: null,
      destination: null,
    };
  }
  return {
    phase: loginPhaseFor(result.state),
    detail,
    error: null,
    captcha: null,
    method,
    destination,
  };
}

export function loginAcceptsInput(flow: AccountLoginFlow): boolean {
  return flow.phase === "code" || flow.phase === "password";
}

/**
 * The captcha step is interactive, but only through its own browser: there is
 * nothing to type, and the button exists only when the challenge is renderable.
 */
export function loginWaitsForCaptcha(flow: AccountLoginFlow): boolean {
  return flow.phase === "captcha" && flow.captcha != null;
}

/** What the login panel offers for the current phase. */
export interface LoginPanel {
  /** Heading above the input; `failed` replaces the code prompt on error. */
  heading: "code" | "password" | "failed" | null;
  /** Which input the phase accepts, if any. */
  input: "code" | "password" | null;
  /** Offer sending (or resending) a code. */
  resend: boolean;
}

/**
 * A terminal `error` can never send a code (Instagram's password login answers
 * 404), so a retry would repeat the same failure: the failed panel has no
 * input and no resend button.
 */
export function loginPanelFor(flow: AccountLoginFlow): LoginPanel {
  switch (flow.phase) {
    case "code":
      return { heading: "code", input: "code", resend: false };
    case "password":
      return { heading: "password", input: "password", resend: false };
    case "error":
      return { heading: "failed", input: null, resend: false };
    // The captcha has its own browser, not a text input.
    case "captcha":
      return { heading: null, input: null, resend: false };
    case "start":
      return { heading: null, input: null, resend: true };
    default:
      return { heading: null, input: null, resend: false };
  }
}

/**
 * The honest one-liner under a failed sign-in. The shared failed panel used to
 * print Instagram's story for every source, so a Discord captcha failure
 * blamed Instagram. Each source gets its own sentence, or none when the error
 * bar already says everything.
 */
export function loginFailureNote(source: Source): string | null {
  switch (source) {
    case "instagram":
      return translateCurrent("beta.loginInstagram");
    case "discord":
      return translateCurrent("beta.loginDiscord");
    default:
      return null;
  }
}

/** Build the `login/verify` body, or null when the step has no usable input. */
export function loginRequestFor(
  flow: AccountLoginFlow,
  code: string,
  password: string,
): AccountLoginVerifyRequest | null {
  if (flow.phase === "code") {
    const value = code.trim();
    return value ? { code: value } : null;
  }
  if (flow.phase === "password") {
    return password ? { password } : null;
  }
  return null;
}

/** Readable text for a login endpoint failure, or null to use the generic one. */
export function loginErrorText(
  code: string,
  status: number,
  message: string,
): string | null {
  if (code === "login_not_supported") {
    return translateCurrent("err.loginNotSupported");
  }
  if (status === 409) {
    return message && message !== code
      ? message
      : translateCurrent("err.loginUnsupported");
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* QR login (Discord remote auth)                                             */
/* -------------------------------------------------------------------------- */

/**
 * Discord's remote-auth flow has nothing to type: the server mints a ticket,
 * the app shows `https://discord.com/ra/<ticket>` as a QR, and the person
 * approves the sign-in from the Discord app. The screen therefore polls
 * instead of asking for a code, and only these four states matter.
 */
export const ACCOUNT_QR_STATES = [
  "pending",
  "connected",
  "expired",
  "error",
] as const;

export type AccountQrPhase = (typeof ACCOUNT_QR_STATES)[number];

export interface AccountQrFlow {
  phase: AccountQrPhase;
  /** The URL the QR encodes while the ticket is still good. */
  qr: string | null;
  detail: string | null;
  /** When the ticket stops working, as epoch ms; null before the first start. */
  expires_at: number | null;
}

/** How often the QR screen asks the server whether the scan landed. */
export const QR_POLL_MS = 2_000;

/** An unknown state is a broken answer, not a pending scan. */
export function qrPhaseFor(state: string): AccountQrPhase {
  return (ACCOUNT_QR_STATES as readonly string[]).includes(state)
    ? (state as AccountQrPhase)
    : "error";
}

/**
 * A fresh flow from `POST /login/qr`. A start without a code is an error with
 * the server's reason, not an empty QR to scan.
 */
export function startedQrFlow(
  start: AccountQrStart,
  now = Date.now(),
): AccountQrFlow {
  const detail = start.detail?.trim() || null;
  if (!start.qr) {
    return {
      phase: "error",
      qr: null,
      detail: detail ?? translateCurrent("beta.qrNoCode"),
      expires_at: null,
    };
  }
  const phase = qrPhaseFor(start.state);
  if (phase !== "pending") {
    return { phase, qr: null, detail, expires_at: null };
  }
  return {
    phase: "pending",
    qr: start.qr,
    detail,
    expires_at: start.expires_in > 0 ? now + start.expires_in * 1_000 : null,
  };
}

/**
 * Fold one poll answer into the flow. `connected` and `expired` drop the QR
 * because the ticket can no longer be scanned; a `pending` answer keeps it.
 */
export function applyQrResult(
  flow: AccountQrFlow,
  result: AccountQrStatus,
): AccountQrFlow {
  const phase = qrPhaseFor(result.state);
  const detail = result.detail?.trim() || null;
  if (phase === "pending") {
    return { ...flow, phase, detail: detail ?? flow.detail };
  }
  return { phase, qr: null, detail, expires_at: flow.expires_at };
}

/** Seconds left on the ticket; 0 when it never had an expiry or ran out. */
export function qrSecondsLeft(
  flow: AccountQrFlow | null,
  now = Date.now(),
): number {
  if (!flow?.expires_at) return 0;
  return Math.max(0, Math.ceil((flow.expires_at - now) / 1_000));
}

/** Whether the QR belongs on screen: pending, present and not timed out. */
export function qrAcceptsScan(
  flow: AccountQrFlow | null,
  now = Date.now(),
): boolean {
  if (flow?.phase !== "pending" || !flow.qr) return false;
  return flow.expires_at === null || flow.expires_at > now;
}

/* -------------------------------------------------------------------------- */
/* Normalisation                                                              */
/* -------------------------------------------------------------------------- */

export function normalizeSource(value: unknown): ChatSource {
  if (typeof value === "string" && (SOURCE_IDS as string[]).includes(value)) {
    return value as Source;
  }
  if (value === "local") return "local";
  return "local";
}

export function sourceMeta(source: ChatSource): SourceMeta {
  if (source === "local") {
    return {
      id: "local",
      label: "ppipac",
      capabilities: LOCAL_CAPABILITIES,
      credential_fields: [],
      docs_url: null,
      limit:
        "A server-local room. Messages never leave this instance and every account on it can read them. Text only: attachments are not copied.",
      partial: [],
    };
  }
  return SOURCE_META[source];
}

export function sourceLabel(source: ChatSource): string {
  return sourceMeta(source).label;
}

export function normalizeCapabilities(input: unknown, fallback: Capabilities): Capabilities {
  if (!input || typeof input !== "object") return fallback;
  const record = input as Record<string, unknown>;
  const next = { ...fallback };
  for (const key of CAPABILITY_KEYS) {
    const value = record[key];
    if (typeof value === "boolean") next[key] = value;
  }
  // Newer server fields: an older server omits them, which means the old
  // behaviour (captions inline, native poll creation allowed when advertised).
  if (typeof record.native_poll_create !== "boolean") {
    next.native_poll_create = true;
  }
  if (typeof record.media_captions !== "boolean") {
    next.media_captions = true;
  }
  return next;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function normalizeCredentialFields(input: unknown): CredentialField[] {
  if (!Array.isArray(input)) return [];
  const fields: CredentialField[] = [];
  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const name = stringOrNull(item.name) ?? stringOrNull(item.key);
    if (!name) continue;
    // The server's SourceMetadata uses `kind` (`string`, `secret`, `url`) and
    // a `secret` flag. Older clients and the local fallback use `type`.
    const kind = stringOrNull(item.type) ?? stringOrNull(item.kind);
    const validType: CredentialField["type"] =
      item.secret === true || kind === "secret" || kind === "password"
        ? "password"
        : kind === "textarea" || kind === "url" || kind === "number" || kind === "select"
          ? kind
          : "text";
    const options = Array.isArray(item.options)
      ? item.options.flatMap((option) => {
          if (!option || typeof option !== "object") return [];
          const record = option as Record<string, unknown>;
          const value = stringOrNull(record.value);
          if (!value) return [];
          return [{ value, label: stringOrNull(record.label) ?? value }];
        })
      : null;
    fields.push({
      name,
      label: stringOrNull(item.label) ?? name,
      type: validType,
      required: item.required !== false,
      placeholder: stringOrNull(item.placeholder),
      help: stringOrNull(item.help) ?? stringOrNull(item.description),
      options,
      when: item.when === "bot" || item.when === "user" ? item.when : null,
    });
  }
  return fields;
}

export function normalizeSourceInfo(input: unknown): SourceInfo | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const rawId = stringOrNull(record.id) ?? stringOrNull(record.source);
  if (!rawId || !(SOURCE_IDS as string[]).includes(rawId)) return null;
  const id = rawId as Source;
  const meta = SOURCE_META[id];
  const label = stringOrNull(record.label) ?? meta.label;
  const docs = stringOrNull(record.docs_url) ?? stringOrNull(record.docsUrl);
  // Servers from before sign-in modes do not send `when`. Backfill it from the
  // matching fallback field so the mode selector still works.
  const credentialFields = normalizeCredentialFields(
    record.credential_fields ?? record.credentialFields,
  ).map((field) => {
    if (field.when) return field;
    const fallbackWhen = meta.credential_fields.find(
      (candidate) => candidate.name === field.name,
    )?.when;
    return fallbackWhen ? { ...field, when: fallbackWhen } : field;
  });
  return {
    id,
    label,
    capabilities: normalizeCapabilities(record.capabilities, meta.capabilities),
    credential_fields: credentialFields,
    docs_url: docs,
  };
}

export function normalizeSources(input: unknown): SourceInfo[] {
  const raw = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { sources?: unknown }).sources)
      ? (input as { sources: unknown[] }).sources
      : [];
  const bySource = new Map<Source, SourceInfo>();
  for (const entry of raw) {
    const info = normalizeSourceInfo(entry);
    if (info) bySource.set(info.id, info);
  }
  // Keep the fallback for sources the server did not describe.
  for (const fallback of DEFAULT_SOURCES) {
    if (!bySource.has(fallback.id)) bySource.set(fallback.id, fallback);
  }
  return SOURCE_IDS.flatMap((id) => {
    const info = bySource.get(id);
    return info ? [info] : [];
  });
}

const ACCOUNT_STATUSES: AccountStatus[] = [
  "disconnected",
  "connecting",
  "reconnecting",
  "connected",
  "error",
];

export function normalizeAccount(input: unknown): BridgeAccount | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const id = stringOrNull(record.id);
  const sourceValue = stringOrNull(record.source);
  if (!id || !sourceValue || !(SOURCE_IDS as string[]).includes(sourceValue)) {
    return null;
  }
  const source = sourceValue as Source;
  const statusValue = stringOrNull(record.status);
  const status: AccountStatus = ACCOUNT_STATUSES.includes(statusValue as AccountStatus)
    ? (statusValue as AccountStatus)
    : "disconnected";
  const now = new Date().toISOString();
  return {
    id,
    source,
    display_name:
      stringOrNull(record.display_name) ??
      stringOrNull(record.displayName) ??
      stringOrNull(record.remote_account_id) ??
      SOURCE_META[source].label,
    remote_account_id:
      stringOrNull(record.remote_account_id) ?? stringOrNull(record.remoteAccountId),
    status,
    last_error: stringOrNull(record.last_error) ?? stringOrNull(record.lastError),
    capabilities: normalizeCapabilities(
      record.capabilities,
      SOURCE_META[source].capabilities,
    ),
    created_at: stringOrNull(record.created_at) ?? now,
    updated_at: stringOrNull(record.updated_at) ?? now,
    mode: record.mode === "bot" || record.mode === "user" ? record.mode : null,
  };
}

export function normalizeAccounts(input: unknown): BridgeAccount[] {
  const raw = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { accounts?: unknown }).accounts)
      ? (input as { accounts: unknown[] }).accounts
      : [];
  return raw.flatMap((entry) => {
    const account = normalizeAccount(entry);
    return account ? [account] : [];
  });
}

export function normalizeChat(input: unknown): BetaChat | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.title !== "string") return null;
  // PATCH responses flatten `mute_result` next to the chat fields. Keep every
  // unknown chat field forward-compatible, but do not let the transport-only
  // result leak into the cached chat object.
  const { mute_result: _muteResult, ...fields } = record;
  const chat = fields as unknown as Chat;
  // Older servers omit `notification_level`; derive the level from the
  // effective mute boolean they still send so mentions/mute semantics survive.
  const notification_level = isNotificationLevel(fields.notification_level)
    ? fields.notification_level
    : fields.muted === true
      ? "none"
      : "all";
  return {
    ...chat,
    source: normalizeSource(record.source),
    account_id: stringOrNull(record.account_id),
    notification_level,
  };
}

function normalizePollOptions(input: unknown): PollOption[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((option, index) => {
    if (typeof option === "string") {
      return [{ id: `option-${index + 1}`, text: option }];
    }
    if (!option || typeof option !== "object") return [];
    const record = option as Record<string, unknown>;
    const text = stringOrNull(record.text);
    if (!text) return [];
    return [{ id: stringOrNull(record.id) ?? `option-${index + 1}`, text }];
  });
}

function normalizeVotes(input: unknown): PollVote[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((vote) => {
    if (!vote || typeof vote !== "object") return [];
    const record = vote as Record<string, unknown>;
    const optionId = stringOrNull(record.option_id) ?? stringOrNull(record.optionId);
    if (!optionId) return [];
    return [
      {
        option_id: optionId,
        voter_id: stringOrNull(record.voter_id) ?? stringOrNull(record.voterId) ?? "unknown",
        voter_name: stringOrNull(record.voter_name) ?? stringOrNull(record.voterName),
        at: stringOrNull(record.at) ?? new Date().toISOString(),
      },
    ];
  });
}

function normalizeVoters(input: unknown, options: PollOption[]): PollVoter[] {
  if (!Array.isArray(input)) return [];
  const valid = new Set(options.map((option) => option.id));
  return input.flatMap((voter) => {
    if (!voter || typeof voter !== "object") return [];
    const record = voter as Record<string, unknown>;
    const id =
      stringOrNull(record.id) ??
      stringOrNull(record.voter_id) ??
      stringOrNull(record.voterId);
    if (!id) return [];
    const selected = Array.isArray(record.options)
      ? record.options.filter(
          (option): option is string =>
            typeof option === "string" && valid.has(option),
        )
      : [];
    return [
      {
        id,
        name:
          stringOrNull(record.name) ??
          stringOrNull(record.voter_name) ??
          stringOrNull(record.voterName) ??
          undefined,
        options: selected,
      },
    ];
  });
}

function normalizeTotals(input: unknown, options: PollOption[]): PollTotal[] {
  if (Array.isArray(input)) {
    const totals = input.flatMap((entry) => {
      if (!entry || typeof entry !== "object") return [];
      const record = entry as Record<string, unknown>;
      const optionId = stringOrNull(record.option_id) ?? stringOrNull(record.optionId);
      if (!optionId) return [];
      return [{ option_id: optionId, count: numberOrZero(record.count) }];
    });
    if (totals.length > 0) return totals;
  } else if (input && typeof input === "object") {
    return Object.entries(input as Record<string, unknown>).map(([optionId, count]) => ({
      option_id: optionId,
      count: numberOrZero(count),
    }));
  }
  return options.map((option) => ({ option_id: option.id, count: 0 }));
}

export function normalizePoll(input: unknown): Poll | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  const question = stringOrNull(record.question);
  if (!question) return null;
  const options = normalizePollOptions(record.options);
  if (options.length === 0) return null;
  const votes = normalizeVotes(record.votes);
  return {
    id: stringOrNull(record.id) ?? "poll",
    question,
    options,
    multiple: Boolean(record.multiple),
    anonymous: Boolean(record.anonymous),
    expires_at: stringOrNull(record.expires_at) ?? stringOrNull(record.expiresAt),
    closed: Boolean(record.closed),
    native: Boolean(record.native),
    counts_partial: record.counts_partial === true,
    votes,
    voters: normalizeVoters(record.voters, options),
    totals: normalizeTotals(record.totals, options),
  };
}

/**
 * The poll endpoints return the Poll directly; message endpoints may wrap it.
 * Accept both shapes so a server that starts wrapping responses still works.
 */
export function pollFromResponse(input: unknown): Poll | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  return normalizePoll("poll" in record ? record.poll : record);
}

export function normalizeMessage(input: unknown): BetaMessage | null {
  if (!input || typeof input !== "object") return null;
  const record = input as Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.chat_id !== "string") return null;
  const message = record as unknown as BetaMessage;
  const raw_metadata = trimRawMetadata(record.raw_metadata);
  const raw = raw_metadata ?? {};
  const media = normalizeMessageMedia(message.media);
  const mediaTranscript = media ? transcriptionText(media.transcription) : null;
  const topTranscript = transcriptionText(record.transcript);
  const legacyTranscript = transcriptionText(raw.transcript);
  const transcript = mediaTranscript ?? topTranscript ?? legacyTranscript;
  const transcript_language =
    transcriptionText(
      media && "transcription_language" in (media as unknown as Record<string, unknown>)
        ? (media as unknown as Record<string, unknown>).transcription_language
        : null,
    ) ??
    transcriptionText(record.transcript_language) ??
    transcriptionText(raw.transcript_language);
  return {
    ...message,
    ...(media !== undefined ? { media } : {}),
    raw_metadata,
    // Prefer the server-hydrated preview; cross-chat private replies fall
    // back to their source snapshot, and older servers/cached rows may only
    // carry the bridge's quoted_snapshot in raw_metadata.
    reply: replyPreviewForMessage({
      ...record,
      raw_metadata: raw_metadata ?? null,
    }),
    poll: record.poll ? normalizePoll(record.poll) : null,
    thread_id: stringOrNull(record.thread_id),
    source: record.source ? normalizeSource(record.source) : undefined,
    account_id: stringOrNull(record.account_id),
    transcript,
    ...(transcript_language ? { transcript_language } : {}),
    ephemeral:
      record.ephemeral === true ||
      raw.ephemeral === true ||
      Boolean(stringOrNull(record.expires_at) ?? stringOrNull(raw.expires_at)),
    expires_at: stringOrNull(record.expires_at) ?? stringOrNull(raw.expires_at),
  };
}

function transcriptionText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Map server/bridge aliases onto the five transcription states. */
export function normalizeTranscriptionStatus(
  value: unknown,
): TranscriptionStatus | null {
  if (typeof value !== "string") return null;
  switch (value.trim().toLowerCase()) {
    case "none":
      return "none";
    case "pending":
    case "processing":
    case "transcribing":
    case "queued":
      return "pending";
    case "ready":
    case "done":
    case "complete":
    case "completed":
      return "ready";
    case "failed":
    case "error":
      return "failed";
    case "unavailable":
    case "unsupported":
      return "unavailable";
    default:
      return null;
  }
}

function normalizeMessageMedia(
  input: BetaMessage["media"],
): BetaMessage["media"] {
  if (!input) return input;
  const record = input as unknown as Record<string, unknown>;
  const hasWaveform = "waveform" in record;
  const hasTranscription =
    "transcription" in record ||
    "transcription_status" in record ||
    "transcription_language" in record;
  if (!hasWaveform && !hasTranscription) return input;
  const next: Record<string, unknown> = { ...record };
  if (hasWaveform) {
    next.waveform = Array.isArray(record.waveform)
      ? normalizeWaveformPeaks(record.waveform, 64)
      : record.waveform;
  }
  if ("transcription" in record) {
    next.transcription = transcriptionText(record.transcription);
  }
  if ("transcription_language" in record) {
    next.transcription_language = transcriptionText(record.transcription_language);
  }
  if ("transcription_status" in record) {
    const status = normalizeTranscriptionStatus(record.transcription_status);
    const rawStatus = transcriptionText(record.transcription_status);
    next.transcription_status = status ?? rawStatus;
  } else if (transcriptionText(next.transcription)) {
    next.transcription_status = "ready";
  }
  return next as unknown as BetaMessage["media"];
}

/** Text of a message's transcript, preferring hydrated media over legacy fields. */
export function messageTranscript(
  message: Pick<BetaMessage, "transcript" | "media"> | null | undefined,
): string | null {
  if (!message) return null;
  return (
    transcriptionText(message.media?.transcription) ??
    transcriptionText(message.transcript)
  );
}

/**
 * Effective transcription state for a message. Text always wins (a legacy
 * transcript is ready even when the media row predates the status field).
 */
export function messageTranscriptionStatus(
  message: Pick<BetaMessage, "transcript" | "media"> | null | undefined,
): TranscriptionStatus {
  if (!message) return "none";
  if (messageTranscript(message)) return "ready";
  return (
    normalizeTranscriptionStatus(message.media?.transcription_status) ?? "none"
  );
}

/**
 * Merge media rows for the same message without dropping a transcript that
 * an older/compact echo omitted. A ready transcript wins over a stale pending
 * echo; a new incoming text always applies.
 */
export function mergeMediaTranscription(
  existing: BetaMessage["media"] | null | undefined,
  incoming: BetaMessage["media"] | null | undefined,
): BetaMessage["media"] | null {
  if (!existing) return incoming ?? null;
  if (!incoming) return existing;
  if (existing.id && incoming.id && existing.id !== incoming.id) return incoming;
  const existingRecord = existing as unknown as Record<string, unknown>;
  const incomingRecord = incoming as unknown as Record<string, unknown>;
  const existingHas =
    "transcription" in existingRecord ||
    "transcription_status" in existingRecord ||
    "transcription_language" in existingRecord;
  const incomingHas =
    "transcription" in incomingRecord ||
    "transcription_status" in incomingRecord ||
    "transcription_language" in incomingRecord;
  if (!existingHas && !incomingHas) return incoming;

  const existingText = transcriptionText(existing.transcription);
  const incomingText = transcriptionText(incoming.transcription);
  const existingStatus = normalizeTranscriptionStatus(existing.transcription_status);
  const incomingStatus = normalizeTranscriptionStatus(incoming.transcription_status);
  let transcription = incomingText ?? existingText;
  let status: TranscriptionStatus | null =
    incomingStatus ?? existingStatus;
  if (incomingText) {
    transcription = incomingText;
    status =
      incomingStatus && incomingStatus !== "none" ? incomingStatus : "ready";
  } else if (existingText) {
    transcription = existingText;
    status = "ready";
  } else if (!("transcription_status" in incomingRecord)) {
    status = existingStatus;
  }
  const merged: Record<string, unknown> = {
    ...incoming,
    ...(transcription !== null || "transcription" in incomingRecord
      ? { transcription }
      : {}),
    ...(status !== null ? { transcription_status: status } : {}),
  };
  if (
    "transcription_language" in existingRecord &&
    !("transcription_language" in incomingRecord)
  ) {
    merged.transcription_language = existingRecord.transcription_language;
  }
  return merged as unknown as BetaMessage["media"];
}

/** Parse POST /transcribe and GET /transcript responses. */
export function normalizeTranscriptResponse(
  input: unknown,
): MessageTranscription | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const outer = input as Record<string, unknown>;
  const wrapped =
    outer.transcript && typeof outer.transcript === "object" && !Array.isArray(outer.transcript)
      ? (outer.transcript as Record<string, unknown>)
      : outer.result && typeof outer.result === "object" && !Array.isArray(outer.result)
        ? (outer.result as Record<string, unknown>)
        : null;
  const record = wrapped ?? outer;
  const rawStatus =
    typeof record.status === "string"
      ? record.status
      : typeof record.transcription_status === "string"
        ? record.transcription_status
        : null;
  const text =
    transcriptionText(record.text) ?? transcriptionText(record.transcription);
  const language = transcriptionText(record.language);
  const errorValue = record.error;
  let error: string | null = null;
  if (typeof errorValue === "string") {
    error = transcriptionText(errorValue);
  } else if (errorValue && typeof errorValue === "object" && !Array.isArray(errorValue)) {
    const errorRecord = errorValue as Record<string, unknown>;
    error =
      transcriptionText(errorRecord.code) ??
      transcriptionText(errorRecord.message);
  }
  if (!error) error = transcriptionText(record.detail);
  const message_id =
    transcriptionText(record.message_id) ?? transcriptionText(record.id);
  let status = normalizeTranscriptionStatus(rawStatus);
  if (!status) {
    if (rawStatus !== null) return null;
    if (text) status = "ready";
    else if (error) status = "failed";
    else if (message_id && ("text" in record || "error" in record || "status" in record)) {
      status = "pending";
    }
  }
  if (!status) return null;
  return {
    message_id,
    status,
    text,
    language,
    error,
  };
}

export function normalizeMessages(input: unknown): BetaMessage[] {
  const raw = Array.isArray(input)
    ? input
    : input && typeof input === "object" && Array.isArray((input as { messages?: unknown }).messages)
      ? (input as { messages: unknown[] }).messages
      : [];
  return raw.flatMap((entry) => {
    const message = normalizeMessage(entry);
    return message ? [message] : [];
  });
}

/* -------------------------------------------------------------------------- */
/* Accounts and capabilities                                                  */
/* -------------------------------------------------------------------------- */

export function accountForChat(
  chat: BetaChat | null | undefined,
  accounts: BridgeAccount[],
): BridgeAccount | null {
  if (!chat?.account_id) return null;
  return accounts.find((account) => account.id === chat.account_id) ?? null;
}

export function accountsForSource(
  accounts: BridgeAccount[],
  source: ChatSource | "all",
): BridgeAccount[] {
  // `local` and `sms` have no bridge account: the server itself and this
  // phone are the transport.
  if (source === "all" || source === "local" || source === "sms") {
    return source === "all" ? accounts : [];
  }
  return accounts.filter((account) => account.source === source);
}

/**
 * Whether Reconnect must open a sign-in instead of restarting the stored
 * session. A Discord user account's blob is a session token: once Discord
 * rejects it, starting the account again replays the same dead token forever.
 * Signing in again (the QR flow) mints a fresh one. Every other source can
 * meaningfully retry what it has stored.
 */
export function reconnectNeedsLogin(
  account: Pick<BridgeAccount, "source" | "mode">,
): boolean {
  // Slack's personal path stores the browser's xoxc token + d cookie; replaying
  // an expired pair never helps, so reconnect opens the browser sign-in again.
  if (account.source === "slack") return account.mode !== "bot";
  // Snapchat stores WebView cookies; refresh them through the browser flow.
  if (account.source === "snapchat") return true;
  return account.source === "discord" && account.mode !== "bot";
}

/**
 * Capabilities for a chat: the account's advertised set first, then the
 * source metadata (server-provided or the contract fallback). Pre-beta
 * WhatsApp chats have `account_id: null` and still get WhatsApp capabilities.
 */
export function capabilitiesForChat(
  chat: BetaChat | null | undefined,
  accounts: BridgeAccount[] = [],
  sources: SourceInfo[] = DEFAULT_SOURCES,
): Capabilities {
  if (!chat) return LOCAL_CAPABILITIES;
  const account = accountForChat(chat, accounts);
  if (account) return account.capabilities;
  // A 1:1 ppipac room mirrors receipts, edits, deletes, reactions and photos
  // into the other account's own vault; the lobby has no single peer and
  // stays text-only.
  if (chat.source === "local" && chat.kind === "direct") {
    return {
      ...LOCAL_CAPABILITIES,
      read_receipts: true,
      edits: true,
      deletes: true,
      reactions: true,
      mentions: true,
      typing: true,
      media: true,
      attachments: true,
    };
  }
  const info =
    sources.find((entry) => entry.id === chat.source) ??
    (chat.source === "local" ? null : SOURCE_META[chat.source]);
  if (info) return info.capabilities;
  return LOCAL_CAPABILITIES;
}

export function supports(
  capabilities: Capabilities | null | undefined,
  key: CapabilityKey,
): boolean {
  return Boolean(capabilities?.[key]);
}

export function canCreatePoll(capabilities: Capabilities | null | undefined): boolean {
  return Boolean(
    (capabilities?.native_polls && capabilities?.native_poll_create !== false) ||
      capabilities?.local_polls,
  );
}

export function pollKind(
  capabilities: Capabilities | null | undefined,
): "native" | "local" | null {
  if (capabilities?.native_polls && capabilities?.native_poll_create !== false) {
    return "native";
  }
  if (capabilities?.local_polls) return "local";
  return null;
}

/**
 * Whether the chat's composer may create a poll. A local poll only needs
 * `local_polls`. Native creation needs `native_polls` + `native_poll_create`
 * and the server-resolved `chat.native_polls` must not say false; when that
 * flag is true the server has already verified an owning account or a
 * connected legacy WhatsApp session, so an account-less legacy WhatsApp chat
 * can still create one. `source` keeps the pre-flag WhatsApp fallback for
 * older servers. Instagram user sessions advertise `native_polls: true` with
 * `native_poll_create: false` and `local_polls: false`, so they can vote in
 * existing polls but cannot create one.
 */
export function canCreatePollInChat(
  capabilities: Capabilities | null | undefined,
  account: BridgeAccount | null | undefined,
  nativePolls: boolean | null | undefined,
  source?: ChatSource | null,
): boolean {
  if (!capabilities) return false;
  if (capabilities.local_polls) return true;
  if (
    !supports(capabilities, "native_polls") ||
    capabilities.native_poll_create === false
  ) {
    return false;
  }
  if (nativePolls === false) return false;
  // The server's chat.native_polls=true covers a connected legacy WhatsApp
  // session that has no account row on the client.
  if (nativePolls === true) return true;
  if (canCreateNativePoll(capabilities, account)) return true;
  // Older servers omit chat.native_polls; legacy WhatsApp still sends through
  // the user's paired bridge session, so keep the pre-flag behavior.
  return source === "whatsapp";
}

/**
 * Whether a source can only read/vote in polls (for the composer's honest
 * "polls are read-only here" explanation when creation is unavailable).
 */
export function pollCreationReadOnly(
  capabilities: Capabilities | null | undefined,
): boolean {
  return Boolean(
    capabilities?.native_polls &&
      capabilities?.native_poll_create === false &&
      !capabilities?.local_polls,
  );
}

/* -------------------------------------------------------------------------- */
/* Voice, ephemeral and local-only preferences                                */
/* -------------------------------------------------------------------------- */

/**
 * A stable pseudo-waveform from a media id. It is deliberately derived from
 * the id, not from audio samples: the app has no audio decoder, so the bars
 * are a visual rhythm, not a claim about the waveform. The real duration and
 * transcript come from the server.
 */
export function waveformBars(seed: string, count = 30): number[] {
  let hash = 2_166_136_261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  const bars: number[] = [];
  let state = hash >>> 0;
  for (let index = 0; index < count; index += 1) {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    const value = (state % 1_000) / 1_000;
    bars.push(0.18 + value * 0.82);
  }
  return bars;
}

/**
 * Bars for a voice-note bubble: real server peaks when present, otherwise the
 * deterministic media-id fallback used for older notes without a waveform.
 */
export function voiceNoteBars(
  waveform: readonly number[] | null | undefined,
  seed: string,
  count = 24,
): number[] {
  const real = waveformPeaksToBars(waveform, count);
  if (real) return real;
  return waveformBars(seed, count);
}

export function ephemeralLabel(
  message: BetaMessage,
  now = Date.now(),
): string | null {
  if (!message.ephemeral && !message.expires_at) return null;
  if (!message.expires_at) return translateCurrent("beta.ephemeralDisappearing");
  const expires = new Date(message.expires_at).getTime();
  if (!Number.isFinite(expires)) {
    return translateCurrent("beta.ephemeralDisappearing");
  }
  if (expires <= now) return translateCurrent("beta.ephemeralExpired");
  const minutes = Math.max(1, Math.round((expires - now) / 60_000));
  if (minutes < 60) {
    return translateCurrent("beta.ephemeralMinutes", { minutes });
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) return translateCurrent("beta.ephemeralHours", { hours });
  const date = new Date(expires).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
  return translateCurrent("beta.ephemeralDate", { date });
}

/* -------------------------------------------------------------------------- */
/* Polls                                                                      */
/* -------------------------------------------------------------------------- */

export function pollTotals(poll: Poll): PollTotal[] {
  const counts = new Map<string, number>();
  for (const option of poll.options) counts.set(option.id, 0);
  for (const total of poll.totals) {
    if (counts.has(total.option_id)) {
      counts.set(total.option_id, (counts.get(total.option_id) ?? 0) + total.count);
    }
  }
  // A local server may return votes without totals; prefer the counted votes.
  // Native polls can expose totals without individual votes, so trust totals.
  if (!poll.native && poll.votes.length > 0) {
    const fromVotes = new Map<string, number>();
    for (const option of poll.options) fromVotes.set(option.id, 0);
    for (const vote of poll.votes) {
      if (fromVotes.has(vote.option_id)) {
        fromVotes.set(vote.option_id, (fromVotes.get(vote.option_id) ?? 0) + 1);
      }
    }
    let differs = false;
    for (const [id, count] of fromVotes) {
      if ((counts.get(id) ?? 0) !== count) differs = true;
    }
    if (differs) return poll.options.map((option) => ({
      option_id: option.id,
      count: fromVotes.get(option.id) ?? 0,
    }));
  }
  return poll.options.map((option) => ({
    option_id: option.id,
    count: counts.get(option.id) ?? 0,
  }));
}

/**
 * Merge this instance's own ballot into the network's per-option totals.
 *
 * A native poll carries two different tallies: `totals` is what the bridge
 * counted on the wire, while `votes` only ever holds this instance's own
 * ballot (other people's ballots arrive in `voters`, anonymous polls
 * included). The network total is the count, so it is never replaced; the
 * local ballot only fills an option the network clearly never saw (a zero). A
 * total that already counts the option is left alone, so a ballot the bridge
 * decrypted is not counted twice.
 */
export function mergePollTotals(poll: Poll): PollTotal[] {
  const totals = pollTotals(poll);
  if (!poll.native || poll.votes.length === 0) return totals;
  const own = new Map<string, number>();
  for (const vote of poll.votes) {
    own.set(vote.option_id, (own.get(vote.option_id) ?? 0) + 1);
  }
  return totals.map((total) => {
    const mine = own.get(total.option_id) ?? 0;
    return mine > total.count ? { ...total, count: mine } : total;
  });
}

export function pollVoteCount(poll: Poll): number {
  // A native tally belongs to the network: counting the local ballot instead
  // would replace a real tally with one vote. The merge only fills options the
  // network left at zero.
  if (poll.native) {
    return mergePollTotals(poll).reduce((sum, total) => sum + total.count, 0);
  }
  if (poll.votes.length > 0) {
    if (poll.multiple) {
      return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
    }
    return new Set(poll.votes.map((vote) => vote.voter_id)).size;
  }
  return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
}

/**
 * Fold a `poll_update` into the poll on screen.
 *
 * A native poll's update is authoritative only when it is a complete snapshot:
 * not marked `counts_partial` and carrying a tally row for every option. Such
 * a snapshot may lower counts or drop voters (a real unvote). A partial or
 * sparse update is merged monotonically instead — per-option counts never
 * decrease, voters are unioned by identity, and the result stays marked
 * `counts_partial` as a lower bound. This instance's own ballot is never in
 * the network update, so `votes` is always kept. The `anonymous` flag is kept
 * as data, but never hides voters: whoever the bridge can name is shown.
 */
export function mergePollUpdate(current: Poll, incoming: Poll): Poll {
  if (!current.native || !incoming.native) return incoming;
  const currentVoters = current.voters ?? [];
  const incomingVoters = incoming.voters ?? [];
  const optionIds = [
    ...new Set([
      ...current.options.map((option) => option.id),
      ...incoming.options.map((option) => option.id),
    ]),
  ];
  const incomingCountFor = (optionId: string): number | undefined =>
    incoming.totals.find((total) => total.option_id === optionId)?.count;
  const completeSnapshot =
    incoming.counts_partial !== true &&
    incoming.totals.length > 0 &&
    incoming.options.length > 0 &&
    optionIds.length > 0 &&
    optionIds.every((optionId) => incomingCountFor(optionId) !== undefined);

  // Keep the known options/ids, appending any genuinely new incoming option.
  const options = current.options.map((option) => ({ ...option }));
  for (const option of incoming.options) {
    if (!options.some((known) => known.id === option.id)) {
      options.push({ ...option });
    }
  }
  const incomingById = new Map(
    incoming.totals.map((total) => [total.option_id, total.count]),
  );
  const totals = options.map((option) => {
    const currentCount =
      current.totals.find((total) => total.option_id === option.id)?.count ?? 0;
    const incomingCount = incomingById.get(option.id);
    const count = completeSnapshot
      ? (incomingCount ?? currentCount)
      : incomingCount === undefined
        ? currentCount
        : Math.max(currentCount, incomingCount);
    return { option_id: option.id, count };
  });

  const preserveNames = (voter: PollVoter): PollVoter => {
    if (voter.name && voter.name.trim() !== "") return voter;
    const oldName = currentVoters
      .find((old) => old.id === voter.id)
      ?.name?.trim();
    return oldName ? { ...voter, name: oldName } : voter;
  };

  let voters: PollVoter[];
  if (completeSnapshot) {
    const positive = totals.some((total) => total.count > 0);
    // A snapshot with positive counts but no voter list is an older bridge
    // that reported totals only — keep the identities already shown.
    voters =
      incomingVoters.length === 0 && positive && currentVoters.length > 0
        ? currentVoters
        : incomingVoters.map(preserveNames);
  } else {
    voters = currentVoters.map((voter) => ({
      ...voter,
      options: [...voter.options],
    }));
    for (const voter of incomingVoters) {
      const position = voters.findIndex((old) => old.id === voter.id);
      if (position >= 0) {
        const previous = voters[position]!;
        const oldName = previous.name?.trim();
        const incomingName =
          voter.name && voter.name.trim() !== "" ? voter.name : oldName;
        voters[position] = {
          ...voter,
          options: [...voter.options],
          ...(incomingName ? { name: incomingName } : {}),
        };
      } else {
        voters.push(preserveNames({ ...voter, options: [...voter.options] }));
      }
    }
  }
  return {
    ...incoming,
    options,
    anonymous: current.anonymous || incoming.anonymous,
    totals,
    votes: current.votes,
    voters,
    counts_partial: !completeSnapshot,
  };
}

export function pollPercent(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count / total) * 100);
}

/**
 * What a poll's own lifecycle fields mean for a source. WhatsApp native polls
 * cannot be closed or expired by anyone, so any stale `closed` / `expires_at`
 * cached from an older bridge is ignored and the poll stays open and votable.
 * Sources whose providers genuinely finalize or expire polls keep those flags;
 * Matrix has no expiry but can be closed, and Discord only finalizes on its
 * own schedule (no early close from ppipac). Local polls always honour both.
 */
export interface PollStateRules {
  /** The provider can genuinely close/finalize the poll; `closed` is real. */
  honoursClosed: boolean;
  /** The source supports poll expiry; `expires_at` is real. */
  honoursExpiry: boolean;
  /** This account may close a native poll from ppipac on this source. */
  canCloseNative: boolean;
}

function optionalCapabilityBoolean(
  capabilities: Capabilities | null | undefined,
  keys: readonly string[],
): boolean | undefined {
  if (!capabilities) return undefined;
  const record = capabilities as unknown as Record<string, unknown>;
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "boolean") return value;
  }
  return undefined;
}

export function pollStateRules(
  poll: Pick<Poll, "native">,
  source: ChatSource | null | undefined,
  capabilities?: Capabilities | null,
): PollStateRules {
  if (!poll.native) {
    return { honoursClosed: true, honoursExpiry: true, canCloseNative: false };
  }
  // Hard override even if an older server still advertises stale capabilities.
  if (source === "whatsapp") {
    return { honoursClosed: false, honoursExpiry: false, canCloseNative: false };
  }
  if ((source as string | null | undefined) === "mock") {
    return { honoursClosed: true, honoursExpiry: true, canCloseNative: true };
  }
  const declaredClose = optionalCapabilityBoolean(capabilities, [
    "native_poll_close",
    "poll_close",
  ]);
  const declaredExpiry = optionalCapabilityBoolean(capabilities, [
    "native_poll_expiry",
    "poll_expiry",
  ]);
  const nativeSupported = supports(capabilities, "native_polls");
  const close = (fallback: boolean): boolean =>
    nativeSupported && (declaredClose ?? fallback);
  switch (source) {
    case "matrix":
      // Matrix polls can be closed from ppipac, but have no server expiry.
      return {
        honoursClosed: true,
        // Respect an explicit capability if a future server adds expiry.
        honoursExpiry: declaredExpiry ?? false,
        canCloseNative: close(true),
      };
    case "instagram":
      // Instagram user sessions cannot close polls; the provider can end one.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
    case "discord":
      // Discord polls finalize on their own duration; there is no early close.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
    case "telegram":
      // Telegram bot polls can close; user sessions cannot (they also cannot
      // create native polls). Respect an explicit close capability when sent.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(capabilities?.native_poll_create !== false),
      };
    case "slack":
      // Slack native polls are normally disabled; bridge-created native polls
      // can still be closed when the account advertises native_polls.
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(true),
      };
    default:
      return {
        honoursClosed: true,
        honoursExpiry: declaredExpiry ?? true,
        canCloseNative: close(false),
      };
  }
}

export function pollExpired(
  poll: Poll,
  now = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  if (!pollStateRules(poll, source, capabilities).honoursExpiry) return false;
  if (!poll.expires_at) return false;
  const expires = new Date(poll.expires_at).getTime();
  return Number.isFinite(expires) && expires <= now;
}

export function pollIsOpen(
  poll: Poll,
  now = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): boolean {
  const rules = pollStateRules(poll, source, capabilities);
  const closed = rules.honoursClosed && poll.closed;
  return !closed && !pollExpired(poll, now, source, capabilities);
}

export function selectedPollOptions(poll: Poll, voterId: string): string[] {
  return poll.votes
    .filter((vote) => vote.voter_id === voterId)
    .map((vote) => vote.option_id);
}

export function hasVotedInPoll(poll: Poll, voterId: string): boolean {
  return poll.votes.some((vote) => vote.voter_id === voterId);
}

/**
 * Where the bridge may cast a ballot on a native poll. Mirrors the server's
 * vote gate: WhatsApp's linked device (account-backed or the legacy paired
 * session), or an account-backed Instagram user session whose capabilities
 * advertise `native_polls`. Telegram, Discord, Matrix and other bot sources
 * advertise `native_polls` for display/history but have no vote transport, so
 * offering a tap there would always end in a 409.
 */
export function supportsNativePollVoting(
  source: ChatSource | null | undefined,
  capabilities?: Capabilities | null,
  account?: Pick<BridgeAccount, "id"> | boolean | null,
): boolean {
  if (source === "whatsapp") return true;
  return (
    source === "instagram" &&
    Boolean(capabilities?.native_polls) &&
    Boolean(account)
  );
}

/**
 * Local polls are voted in ppipac. A native poll is voted through the bridge
 * only where the server can route the ballot as this deployment's own account:
 * WhatsApp, or an account-backed Instagram user session. Closed polls accept
 * nothing, and any other source keeps the ballot read-only instead of sending
 * a request that 409s.
 */
export function canVoteInPoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  source: ChatSource | null | undefined,
  now = Date.now(),
  account?: Pick<BridgeAccount, "id"> | boolean | null,
): boolean {
  if (!pollIsOpen(poll, now, source, capabilities)) return false;
  if (poll.native) {
    return (
      supports(capabilities, "native_polls") &&
      supportsNativePollVoting(source, capabilities, account)
    );
  }
  return supports(capabilities, "local_polls");
}

/**
 * This account may cast a ballot. WhatsApp keeps one ballot per voter and lets
 * it move or be taken back, so a past vote is not a lock: the server replaces
 * the stored ballot instead of refusing a second one. `voterId` is kept in the
 * signature so callers do not have to know which identity the server keys a
 * ballot by.
 */
export function canCastPollVote(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  source: ChatSource | null | undefined,
  now = Date.now(),
  account?: Pick<BridgeAccount, "id"> | boolean | null,
): boolean {
  void voterId;
  return canVoteInPoll(poll, capabilities, source, now, account);
}

/** Native polls need a bridge account and network creation as well as the capability. */
export function canCreateNativePoll(
  capabilities: Capabilities | null | undefined,
  account: BridgeAccount | null | undefined,
): boolean {
  return (
    supports(capabilities, "native_polls") &&
    capabilities?.native_poll_create !== false &&
    Boolean(account)
  );
}

/**
 * Close is offered for local ppipac polls where the account supports them, or
 * for a native poll only when the source itself can close one (Matrix, Telegram
 * bots, and Slack's bridge-created polls). WhatsApp and Instagram native polls
 * cannot be closed by the user, and Discord only finalizes by expiry.
 */
export function canClosePoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  isMine: boolean,
  now = Date.now(),
  source?: ChatSource | null,
): boolean {
  if (!isMine || !pollIsOpen(poll, now, source, capabilities)) return false;
  if (poll.native) {
    return pollStateRules(poll, source, capabilities).canCloseNative;
  }
  return supports(capabilities, "local_polls");
}

export function applyPollVote(
  poll: Poll,
  optionIds: string[],
  voter: { id: string; name?: string | null },
  now = new Date().toISOString(),
): Poll {
  const allowed = new Set(poll.options.map((option) => option.id));
  const wanted = poll.multiple
    ? Array.from(new Set(optionIds.filter((id) => allowed.has(id))))
    : optionIds.filter((id) => allowed.has(id)).slice(0, 1);
  const votes = poll.votes.filter((vote) => vote.voter_id !== voter.id);
  for (const optionId of wanted) {
    votes.push({
      option_id: optionId,
      voter_id: voter.id,
      voter_name: voter.name ?? null,
      at: now,
    });
  }
  return { ...poll, votes, totals: pollTotals({ ...poll, votes }) };
}

/**
 * The people a poll shows as having picked one option.
 *
 * A native poll carries `voters` as far as the bridge could see them —
 * anonymous polls included; a local poll, or a server that predates the field,
 * keeps identities on `votes` instead. A voter the server never named is still
 * returned with their id and no name rather than dropped. `poll.anonymous` is
 * display-only here: it never filters this list.
 */
export function votersForOption(poll: Poll, optionId: string): PollVoter[] {
  const voters = poll.voters ?? [];
  if (voters.length > 0) {
    return voters.filter((voter) => voter.options.includes(optionId));
  }
  const fromVotes = new Map<string, PollVoter>();
  for (const vote of poll.votes) {
    if (vote.option_id !== optionId) continue;
    const entry = fromVotes.get(vote.voter_id);
    if (entry) {
      const incomingName = vote.voter_name?.trim();
      if (!entry.name && incomingName) entry.name = incomingName;
      continue;
    }
    fromVotes.set(vote.voter_id, {
      id: vote.voter_id,
      name: vote.voter_name?.trim() || undefined,
      options: [optionId],
    });
  }
  return [...fromVotes.values()];
}

export function pollExpiryLabel(
  poll: Poll,
  now = Date.now(),
  source?: ChatSource | null,
  capabilities?: Capabilities | null,
): string {
  const rules = pollStateRules(poll, source, capabilities);
  if (rules.honoursClosed && poll.closed) {
    return translateCurrent("beta.pollClosed");
  }
  if (!poll.expires_at || !rules.honoursExpiry) {
    return translateCurrent("beta.pollNoExpiry");
  }
  if (pollExpired(poll, now, source, capabilities)) {
    return translateCurrent("beta.pollExpired");
  }
  const remaining = new Date(poll.expires_at).getTime() - now;
  const minutes = Math.max(1, Math.round(remaining / 60_000));
  if (minutes < 60) {
    return translateCurrent("beta.pollClosesMinutes", { minutes });
  }
  const hours = Math.round(minutes / 60);
  if (hours < 48) return translateCurrent("beta.pollClosesHours", { hours });
  const date = new Date(poll.expires_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
  return translateCurrent("beta.pollClosesDate", { date });
}

export const POLL_EXPIRY_CHOICES = [
  { value: "none", label: "No expiry", ms: 0 },
  { value: "1h", label: "1 hour", ms: 60 * 60 * 1000 },
  { value: "1d", label: "1 day", ms: 24 * 60 * 60 * 1000 },
  { value: "3d", label: "3 days", ms: 3 * 24 * 60 * 60 * 1000 },
  { value: "7d", label: "1 week", ms: 7 * 24 * 60 * 60 * 1000 },
] as const;

export type PollExpiryChoice = (typeof POLL_EXPIRY_CHOICES)[number]["value"];

export function expiryIso(choice: PollExpiryChoice, now = Date.now()): string | null {
  const entry = POLL_EXPIRY_CHOICES.find((option) => option.value === choice);
  if (!entry || entry.ms === 0) return null;
  return new Date(now + entry.ms).toISOString();
}

export interface PollDraft {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  expires: PollExpiryChoice;
}

export function validatePollDraft(draft: PollDraft): { ok: true; question: string; options: string[] } | { ok: false; error: string } {
  const question = draft.question.trim();
  if (question.length === 0) {
    return { ok: false, error: translateCurrent("poll.errorQuestionRequired") };
  }
  if (question.length > 500) {
    return { ok: false, error: translateCurrent("poll.errorQuestionTooLong") };
  }
  const options = draft.options.map((option) => option.trim()).filter(Boolean);
  if (options.length < 2) {
    return { ok: false, error: translateCurrent("poll.errorMinOptions") };
  }
  if (options.length > 10) {
    return { ok: false, error: translateCurrent("poll.errorMaxOptions") };
  }
  const seen = new Set<string>();
  for (const option of options) {
    const key = option.toLowerCase();
    if (seen.has(key)) {
      return { ok: false, error: translateCurrent("poll.errorDuplicateOptions") };
    }
    seen.add(key);
    if (option.length > 200) {
      return { ok: false, error: translateCurrent("poll.errorOptionTooLong") };
    }
  }
  return { ok: true, question, options };
}

/* -------------------------------------------------------------------------- */
/* Threads and reactions                                                      */
/* -------------------------------------------------------------------------- */

/**
 * Replies inside one thread, oldest first. The thread id is the explicit id
 * of the message the replies hang off (the `thread_id` a reply carries); it is
 * never synthesised from a root message id, and only messages that actually
 * belong to that thread are collected.
 */
export function threadReplies(messages: BetaMessage[], threadId: string): BetaMessage[] {
  const replies = messages.filter(
    (message) => message.thread_id === threadId && message.id !== threadId,
  );
  return [...replies].sort((a, b) => {
    const aTime = new Date(a.timestamp).getTime();
    const bTime = new Date(b.timestamp).getTime();
    return (Number.isNaN(aTime) ? 0 : aTime) - (Number.isNaN(bTime) ? 0 : bTime);
  });
}

/**
 * Toggle one emoji for one user. WhatsApp keeps a single reaction per person,
 * so a new emoji replaces the previous one; the server response replaces the
 * optimistic list afterwards.
 */
export function toggleReaction(
  reactions: Reaction[],
  emoji: string,
  userId: string,
  at = new Date().toISOString(),
): Reaction[] {
  const own = ownReactionEmoji(reactions, userId);
  if (own && sameReactionEmoji(own, emoji)) {
    return reactions.filter((reaction) => reaction.sender_id !== userId);
  }
  return [
    ...reactions.filter((reaction) => reaction.sender_id !== userId),
    { emoji, sender_id: userId, timestamp: at },
  ];
}

export interface ReactionGroup {
  emoji: string;
  count: number;
  mine: boolean;
  names: string[];
}

export function groupReactions(
  reactions: Reaction[],
  userId?: string | null,
  names: Record<string, string> = {},
): ReactionGroup[] {
  // One reaction per person; a cached row written before that rule may still
  // carry several emojis from the same sender, so keep their newest one.
  const latest = new Map<string, Reaction>();
  for (const reaction of reactions) {
    const previous = latest.get(reaction.sender_id);
    if (!previous || reaction.timestamp >= previous.timestamp) {
      latest.set(reaction.sender_id, reaction);
    }
  }
  const groups = new Map<string, ReactionGroup>();
  for (const reaction of latest.values()) {
    // Legacy rows may store `❤` while another sender's row has `❤️`; group
    // those variation-selector forms under one chip (first stored glyph wins).
    // Different skin tones stay separate so the chip glyph matches its count
    // and tapping it toggles the exact variant stored for that person.
    const key = reactionEmojiKey(reaction.emoji);
    const group = groups.get(key) ?? {
      emoji: reaction.emoji,
      count: 0,
      mine: false,
      names: [],
    };
    group.count += 1;
    if (userId && reaction.sender_id === userId) group.mine = true;
    const name = names[reaction.sender_id];
    if (name && group.names.length < 4) group.names.push(name);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/* -------------------------------------------------------------------------- */
/* Chat list filters                                                          */
/* -------------------------------------------------------------------------- */

export function chatMatchesFilters(
  chat: BetaChat,
  filters: { source: ChatSource | "all"; accountId: string | "all" },
): boolean {
  if (filters.source !== "all" && chat.source !== filters.source) return false;
  if (filters.accountId !== "all" && chat.account_id !== filters.accountId) return false;
  return true;
}

export function accountStatusLabel(status: AccountStatus): string {
  switch (status) {
    case "connected":
      return translateCurrent("beta.statusConnected");
    case "connecting":
      return translateCurrent("beta.statusConnecting");
    case "reconnecting":
      return translateCurrent("status.stateReconnecting");
    case "error":
      return translateCurrent("beta.statusError");
    default:
      return translateCurrent("beta.statusDisconnected");
  }
}

/** A chat may carry a denormalised source; messages may not. */
export function messageSource(
  message: Message | BetaMessage | null | undefined,
  chat: BetaChat | null | undefined,
): ChatSource {
  const value = (message as BetaMessage | null | undefined)?.source;
  if (value) return normalizeSource(value);
  return chat?.source ?? "local";
}

/* -------------------------------------------------------------------------- */
/* Group administration                                                       */
/* -------------------------------------------------------------------------- */

/** What a group admin may do to one member from the member list. */
export type GroupMemberAction = "promote" | "demote" | "remove";

/** The membership change sent to the server. `add` joins someone new. */
export type GroupParticipantAction = "add" | GroupMemberAction;

/** The group state the server returns for an admin of the group. */
export interface ChatGroupState {
  remote_id: string;
  subject: string | null;
  description: string | null;
  announce: boolean;
  locked: boolean;
  approval_required: boolean;
  participants: ChatParticipant[];
  /**
   * The server's own verdict on the caller's role. The sheet trusts the stored
   * participant row first; this covers a row that predates the admin column.
   */
  viewer_admin?: ChatParticipant["admin"];
}

/** Only these booleans are ever sent; absent keys are left as they are. */
export interface ChatGroupSettingsPatch {
  announcement?: boolean;
  locked?: boolean;
  approval_required?: boolean;
}

function digitsOnly(raw: string): string {
  return raw.replace(/\D/g, "");
}

/**
 * Network ids the signed-in account can appear as inside a group.
 *
 * The bridge stores members by JID; the account is known by its phone number,
 * so both spellings are candidates. An empty list means "cannot tell", and the
 * caller must not offer admin actions on a guess.
 */
export function groupSelfIds(
  phoneNumber: string | null | undefined,
): string[] {
  const digits = digitsOnly(phoneNumber ?? "");
  if (digits.length === 0) return [];
  return [`${digits}@s.whatsapp.net`, digits];
}

function participantMatchesSelf(
  participant: ChatParticipant,
  selfIds: string[],
): boolean {
  const idDigits = digitsOnly(participant.id.split("@")[0] ?? "");
  const phoneDigits = participant.phone_number
    ? digitsOnly(participant.phone_number)
    : null;
  return selfIds.some((candidate) => {
    if (candidate === participant.id) return true;
    if (candidate === idDigits) return true;
    return phoneDigits !== null && candidate === phoneDigits;
  });
}

/** The stored role of the signed-in account, or null for an ordinary member. */
export function groupAdminRole(
  participants: ChatParticipant[],
  selfIds: string[],
): ChatParticipant["admin"] {
  if (selfIds.length === 0) return null;
  const self = participants.find((participant) =>
    participantMatchesSelf(participant, selfIds),
  );
  return self?.admin ?? null;
}

export function isGroupAdminRole(role: ChatParticipant["admin"]): boolean {
  return role === "admin" || role === "superadmin";
}

/**
 * The menu offered on one member row. The owner (superadmin) is never acted on
 * from here: only the owner can demote themselves, and the app cannot prove
 * that the viewer is the owner. Acting on yourself is refused too.
 */
export function groupMemberActions(input: {
  participant: ChatParticipant;
  selfIds: string[];
  selfRole: ChatParticipant["admin"];
}): GroupMemberAction[] {
  const { participant, selfIds, selfRole } = input;
  if (!isGroupAdminRole(selfRole)) return [];
  if (participantMatchesSelf(participant, selfIds)) return [];
  if (participant.admin === "superadmin") return [];
  return participant.admin === "admin"
    ? ["demote", "remove"]
    : ["promote", "remove"];
}

export function groupMemberActionLabel(action: GroupMemberAction): string {
  switch (action) {
    case "promote":
      return translateCurrent("beta.actionPromote");
    case "demote":
      return translateCurrent("beta.actionDemote");
    case "remove":
      return translateCurrent("beta.actionRemove");
  }
}

/* -------------------------------------------------------------------------- */
/* Missing media                                                              */
/* -------------------------------------------------------------------------- */

const MEDIA_KIND_LABELS: Record<string, TranslationKey> = {
  image: "media.kind.photo",
  sticker: "media.kind.sticker",
  video: "media.kind.video",
  audio: "media.kind.audio",
  voice: "media.kind.audio",
  document: "media.kind.document",
};

/** Human size for a media placeholder, e.g. `12 MB` or `640 KB`. */
export function formatMediaSize(bytes: number): string | null {
  if (!Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  // Same rule as `formatBytes`: one decimal below 10, none above.
  if (kb < 1024) return `${kb.toFixed(kb >= 10 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

/** `upload_failed(413)` → `{ reason: "upload_failed", status: 413 }`. */
function parseMediaReason(value: string): {
  reason: string;
  status: number | null;
} {
  const match = /^([a-z_]+)(?:\((\d+)\))?$/.exec(value.trim());
  if (match === null) return { reason: value.trim(), status: null };
  return {
    reason: match[1] ?? value.trim(),
    status: match[2] === undefined ? null : Number(match[2]),
  };
}

/** Kinds that normally carry a media attachment and can show a placeholder. */
const MEDIA_BEARING_KINDS: ReadonlySet<string> = new Set([
  "image",
  "sticker",
  "video",
  "audio",
  "voice",
  "document",
]);

/**
 * True when a rendered message should show the missing-media placeholder: it
 * names a media kind (or is view-once) but has no attachment, and is not a
 * deleted tombstone or an in-flight optimistic send.
 */
/**
 * True when a view-once row is really an unavailable stub that must render the
 * neutral "View-once media" card instead of a generic system notice.
 *
 * The bridge stores a withheld view-once item as `kind: "system"` with
 * `view_once: true`, neutral text, and `raw_metadata.content_type:
 * "view_once_unavailable"` / `media_unavailable: true`. Real system notices
 * never carry those markers, so they stay `SystemNotice` rows.
 */
export function isUnavailableViewOnceStub(
  message: Pick<
    BetaMessage,
    "media" | "deleted" | "status" | "kind" | "view_once" | "raw_metadata"
  >,
): boolean {
  if (message.deleted || message.status === "pending" || message.media) {
    return false;
  }
  if (!message.view_once) return false;
  const raw = message.raw_metadata ?? {};
  const contentType =
    typeof raw.content_type === "string"
      ? raw.content_type.trim().toLowerCase()
      : "";
  const rawReason =
    typeof raw.media_unavailable_reason === "string"
      ? raw.media_unavailable_reason
      : null;
  const reason = rawReason === null ? null : parseMediaReason(rawReason).reason;
  const marked =
    raw.media_unavailable === true ||
    contentType === "view_once_unavailable" ||
    reason === "view_once_unavailable";
  if (marked) return true;
  // A non-system view-once row with no attachment is the legacy stub shape;
  // system rows only qualify when explicitly marked above.
  return message.kind !== "system";
}

export function messageMissingMedia(
  message: Pick<
    BetaMessage,
    "media" | "deleted" | "status" | "kind" | "view_once"
  >,
): boolean {
  if (message.media || message.deleted || message.status === "pending") {
    return false;
  }
  return Boolean(message.view_once) || MEDIA_BEARING_KINDS.has(message.kind);
}

export interface MediaUnavailableText {
  title: string;
  detail: string;
  /**
   * The bridge withheld a view-once item without revealing whether it was a
   * photo or a video; draw a neutral icon instead of a photo glyph.
   */
  genericViewOnce?: boolean;
}

/**
 * What the placeholder for an unarchived media message says.
 *
 * The bridge stores why it failed (`media_unavailable_reason`) and the stanza
 * size when it knows them; older rows only carry the boolean. The app must not
 * collapse every case into "not archived" when the reason is right there.
 */
export function mediaUnavailableText(
  kind: string,
  rawMetadata: Record<string, unknown> | null | undefined,
  options?: { viewOnce?: boolean },
): MediaUnavailableText | null {
  const raw = rawMetadata ?? {};
  const rawReason =
    typeof raw.media_unavailable_reason === "string"
      ? raw.media_unavailable_reason
      : null;
  const parsed = rawReason === null ? null : parseMediaReason(rawReason);
  const contentType =
    typeof raw.content_type === "string"
      ? raw.content_type.trim().toLowerCase()
      : "";
  const kindLabelKey = MEDIA_KIND_LABELS[kind];
  const viewOnceMessage = options?.viewOnce === true;
  const viewOnceUnavailable =
    parsed?.reason === "view_once_unavailable" ||
    contentType === "view_once_unavailable" ||
    (viewOnceMessage && (parsed === null || kindLabelKey === undefined));
  if (kindLabelKey === undefined && !viewOnceUnavailable) return null;
  if (viewOnceUnavailable) {
    // The bridge can withhold a view-once item (especially video) before its
    // media type is known: a stub labelled "photo" would be a lie. Always use
    // the neutral view-once label here, regardless of the placeholder kind.
    return {
      title: translateCurrent("beta.mediaUnavailableTitle", {
        label: translateCurrent("format.viewOnceGeneric"),
      }),
      detail: translateCurrent("media.viewOnceOpenFailed"),
      genericViewOnce: true,
    };
  }
  if (kindLabelKey === undefined) return null;
  const label = translateCurrent(kindLabelKey);
  const rawSize =
    typeof raw.media_unavailable_size === "number"
      ? raw.media_unavailable_size
      : null;
  const size = rawSize === null ? null : formatMediaSize(rawSize);
  const subject = size === null ? label : `${label} (${size})`;
  if (parsed === null) {
    return {
      title: translateCurrent("beta.mediaUnavailableTitle", { label }),
      detail: translateCurrent("beta.mediaUnavailableDetail"),
    };
  }
  const { reason, status } = parsed;
  switch (reason) {
    case "history_skipped":
      return {
        title: subject,
        detail: translateCurrent("beta.mediaHistorySkipped"),
      };
    case "upload_failed":
      if (status === 413) {
        return { title: subject, detail: translateCurrent("beta.mediaTooLarge") };
      }
      if (status === 423) {
        return {
          title: subject,
          detail: translateCurrent("beta.mediaVaultLocked"),
        };
      }
      return {
        title: subject,
        detail:
          status === null
            ? translateCurrent("beta.mediaRejected")
            : translateCurrent("beta.mediaRejectedStatus", { status }),
      };
    case "fetch_failed":
      if (status === 403 || status === 404 || status === 410) {
        return { title: subject, detail: translateCurrent("beta.mediaExpired") };
      }
      return { title: subject, detail: translateCurrent("beta.mediaNotProvided") };
    case "no_media_url":
    case "no_media_key":
      return { title: subject, detail: translateCurrent("beta.mediaNotProvided") };
    case "unreadable":
      return { title: subject, detail: translateCurrent("beta.mediaUnreadable") };
    default:
      return {
        title: subject,
        detail: translateCurrent("beta.mediaUnavailableDetail"),
      };
  }
}
