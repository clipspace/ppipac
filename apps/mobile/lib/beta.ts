/**
 * Beta multi-source helpers.
 *
 * Everything here is pure: capability gating, poll maths, account/chat
 * normalisation and thread collection. Keeping the rules out of components
 * makes the behaviour testable without a React renderer and means the UI
 * cannot accidentally offer an action a source does not advertise.
 */

import type { Chat, Message, Reaction } from "@ppipac/contracts";

import type {
  AccountLoginVerifyRequest,
  AccountStatus,
  BetaChat,
  BetaMessage,
  BridgeAccount,
  Capabilities,
  CapabilityKey,
  ChatSource,
  CredentialField,
  Poll,
  PollOption,
  PollTotal,
  PollVote,
  Source,
  SourceInfo,
  SourceMeta,
  SignInMode,
} from "./types";

export const SOURCE_IDS: Source[] = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
];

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
  local_polls: false,
  read_receipts: false,
  typing: false,
  presence: false,
  voice: false,
  stickers: false,
  mentions: false,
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
  "local_polls",
  "read_receipts",
  "typing",
  "presence",
  "voice",
  "stickers",
  "mentions",
];

/**
 * Instance-local ppipac rooms copy text only. The server turns an attachment
 * into an `[attachment]` placeholder and does not fan replies or polls out to
 * other accounts. `capabilitiesForChat` adds receipts, edits, deletes and
 * reactions for a 1:1 room; the shared lobby has no single peer.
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

const MODE_FIELD: CredentialField = field("mode", "Sign-in mode", "text", {
  required: false,
  help: "`user` signs in as your own account (like Beeper). `bot` uses a bot or external API token. Defaults to `bot`.",
});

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
      MODE_FIELD,
      field("bot_token", "Bot token", "password", {
        when: "bot",
        placeholder: "123456:ABC…",
        help: "Token from @BotFather. Use a bot that is a member of the chats.",
      }),
      field("phone", "Phone number", "text", {
        when: "user",
        placeholder: "+420123456789",
        help: "International format. Telegram sends a login code to this account.",
      }),
      field("api_id", "API id", "text", {
        when: "user",
        help: "MTProto api_id from my.telegram.org. Register your own app so the rate limits and account are yours.",
      }),
      field("api_hash", "API hash", "password", {
        when: "user",
        help: "MTProto api_hash from my.telegram.org. Stored encrypted with the session key.",
      }),
    ],
    docs_url: null,
    limit:
      "A bot cannot vote in native polls and cannot read messages from other bots. User mode sees everything your account sees.",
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
      MODE_FIELD,
      field("bot_token", "Bot token", "password", {
        when: "bot",
        placeholder: "Bot …",
        help: "Bot token from the Discord developer portal. Invite the bot to the servers you want to read.",
      }),
      field("user_token", "Account token", "password", {
        when: "user",
        help: "Your own Discord token, used as a self-bot. This is not an official API and can get the account banned.",
      }),
    ],
    docs_url: null,
    limit:
      "A bot only sees channels it has been invited to. User mode is an unofficial self-bot and can get the account banned.",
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
      MODE_FIELD,
      field("bot_token", "Bot token", "password", {
        when: "bot",
        placeholder: "xoxb-…",
        help: "xoxb- token with chat:write and channels:history.",
      }),
      field("app_token", "App-level token", "password", {
        when: "bot",
        required: false,
        placeholder: "xapp-…",
        help: "xapp- token for Socket Mode, if used.",
      }),
      field("signing_secret", "Signing secret", "password", {
        when: "bot",
        required: false,
        help: "Only needed for HTTP event subscriptions.",
      }),
      field("user_token", "Session token (xoxc-)", "password", {
        when: "user",
        placeholder: "xoxc-…",
        help: "The xoxc- token from your own Slack web session. Acts as you, like Beeper.",
      }),
      field("cookie", "Session cookie (d=)", "password", {
        when: "user",
        help: "The `d` cookie value from the same Slack web session.",
      }),
    ],
    docs_url: null,
    limit:
      "Slack has no public poll API and no typing indicator. User mode uses the unofficial web session, which can break without notice.",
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
      MODE_FIELD,
      field("homeserver_url", "Homeserver URL", "url", {
        placeholder: "https://matrix.example.org",
        help: "For example https://matrix.org. Stored encrypted on your server.",
      }),
      field("access_token", "Access token", "password", {
        when: "bot",
        placeholder: "syt_…",
        help: "An access token for the bridge account. It can be revoked from the homeserver.",
      }),
      field("user_id", "User ID", "text", {
        when: "bot",
        required: false,
        placeholder: "@ppipac:example.org",
        help: "Optional when the token already identifies the account.",
      }),
      field("username", "Username", "text", {
        when: "user",
        placeholder: "@you:example.org",
        help: "Matrix localpart or @user:server, signed in with your password.",
      }),
      field("password", "Password", "password", {
        when: "user",
        help: "Only used once to obtain an access token; never stored in plaintext.",
      }),
    ],
    docs_url: null,
    limit:
      "Native polls use MSC3381 and may not render on older homeservers. Password login obtains a normal access token.",
    partial: [],
  },
  instagram: {
    id: "instagram",
    label: "Instagram",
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
      MODE_FIELD,
      field("access_token", "Access token", "password", {
        when: "bot",
        placeholder: "EAAG…",
        help: "Meta Graph API token with instagram_manage_messages.",
      }),
      field("ig_user_id", "Professional account ID", "text", {
        when: "bot",
        placeholder: "1784…",
        help: "The Instagram professional account linked to your Meta app.",
      }),
      field("app_secret", "App secret", "password", {
        when: "bot",
        help: "Used to verify webhook payloads.",
      }),
      field("username", "Instagram username", "text", {
        when: "user",
        help: "Your own account, like signing in on a phone. No password leaves your server.",
      }),
      field("password", "Password", "password", {
        when: "user",
        help: "Stored encrypted; used to sign in again after a restart. Instagram may ask for a two-factor code once.",
      }),
    ],
    docs_url: null,
    limit:
      "User mode signs in as your own account through Instagram's private mobile API: text, media, voice notes, deletes and read receipts work, but edits, reactions, typing, polls and threads do not. It is unofficial and can get the account limited or banned. Bot mode needs a Meta app and app review.",
    partial: ["reactions", "replies", "deletes", "attachments", "voice", "mentions"],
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
      field("page_id", "Page ID", "text", {
        placeholder: "104…",
        help: "The Facebook Page whose Messenger inbox you want to read.",
      }),
      field("access_token", "Page access token", "password", {
        placeholder: "EAAG…",
        help: "Needs pages_messaging and pages_read_engagement.",
      }),
      field("app_secret", "App secret", "password", {
        required: false,
        help: "Optional, for webhook signature verification.",
      }),
    ],
    docs_url: null,
    limit:
      "Messenger requires a Meta app, a Page, permissions and app review. Threads, edits and native polls are not exposed by the API. Signing in as your own account is not available yet.",
    partial: ["replies", "deletes", "attachments", "voice", "mentions"],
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
/* Sign-in modes and interactive login                                        */
/* -------------------------------------------------------------------------- */

export const DEFAULT_SIGN_IN_MODE: SignInMode = "bot";

/** Sources whose `user` mode is an unofficial self-bot/session. */
const UNOFFICIAL_USER_SOURCES: ReadonlySet<Source> = new Set<Source>([
  "slack",
  "discord",
  "instagram",
]);

/**
 * Sources whose `user` mode finishes with a code or password conversation:
 * Telegram (login code + 2FA) and Instagram (password + 2FA/challenge).
 */
const INTERACTIVE_LOGIN_SOURCES: ReadonlySet<Source> = new Set<Source>([
  "telegram",
  "instagram",
]);

export function supportsInteractiveLogin(source: Source): boolean {
  return INTERACTIVE_LOGIN_SOURCES.has(source);
}

/** True when the source advertises at least one user-mode credential field. */
export function supportsUserMode(fields: CredentialField[]): boolean {
  return fields.some((field) => field.when === "user");
}

/**
 * Credential fields for one sign-in mode. Fields without `when` apply to both
 * modes. The synthetic `mode` field is owned by the selector and never shown.
 */
export function fieldsForMode(
  fields: CredentialField[],
  mode: SignInMode,
): CredentialField[] {
  return fields.filter(
    (field) =>
      field.name !== "mode" &&
      (!field.when || field.when === mode),
  );
}

/** Trimmed, non-empty credential values plus the explicit `mode` tag. */
export function buildAccountCredentials(
  fields: CredentialField[],
  values: Record<string, string>,
  mode: SignInMode,
): Record<string, string> {
  const credentials: Record<string, string> = {};
  for (const field of fieldsForMode(fields, mode)) {
    const value = (values[field.name] ?? "").trim();
    if (value) credentials[field.name] = value;
  }
  credentials.mode = mode;
  return credentials;
}

export function requiresRiskAcknowledgement(
  source: Source,
  mode: SignInMode,
): boolean {
  return mode === "user" && UNOFFICIAL_USER_SOURCES.has(source);
}

export const ACCOUNT_LOGIN_STATES = [
  "code_sent",
  "password_required",
  "connected",
  "code_invalid",
  "error",
] as const;

export type AccountLoginState = (typeof ACCOUNT_LOGIN_STATES)[number];

export type AccountLoginPhase =
  | "start"
  | "code"
  | "password"
  | "connected"
  | "error";

export interface AccountLoginFlow {
  phase: AccountLoginPhase;
  detail: string | null;
  error: string | null;
}

export const EMPTY_LOGIN_FLOW: AccountLoginFlow = {
  phase: "start",
  detail: null,
  error: null,
};

export function loginPhaseFor(state: string): AccountLoginPhase {
  switch (state) {
    case "code_sent":
      return "code";
    case "password_required":
      return "password";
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
  result: { state: string; detail?: string | null },
): AccountLoginFlow {
  const detail = result.detail?.trim() || null;
  if (result.state === "code_invalid") {
    return { phase: "code", detail, error: detail ?? flow.error };
  }
  if (result.state === "error") {
    return { phase: "error", detail, error: detail };
  }
  return { phase: loginPhaseFor(result.state), detail, error: null };
}

export function loginAcceptsInput(flow: AccountLoginFlow): boolean {
  return flow.phase === "code" || flow.phase === "password";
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
    return "This source signs in directly and has no login code. Connect it again with the right credentials.";
  }
  if (status === 409) {
    return message && message !== code
      ? message
      : "This source does not support an interactive login.";
  }
  return null;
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
  const chat = record as unknown as Chat;
  return {
    ...chat,
    source: normalizeSource(record.source),
    account_id: stringOrNull(record.account_id),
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
    votes,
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
  const raw =
    record.raw_metadata && typeof record.raw_metadata === "object"
      ? (record.raw_metadata as Record<string, unknown>)
      : {};
  return {
    ...message,
    poll: record.poll ? normalizePoll(record.poll) : null,
    thread_id: stringOrNull(record.thread_id),
    source: record.source ? normalizeSource(record.source) : undefined,
    account_id: stringOrNull(record.account_id),
    transcript: stringOrNull(record.transcript) ?? stringOrNull(raw.transcript),
    ephemeral:
      record.ephemeral === true ||
      raw.ephemeral === true ||
      Boolean(stringOrNull(record.expires_at) ?? stringOrNull(raw.expires_at)),
    expires_at: stringOrNull(record.expires_at) ?? stringOrNull(raw.expires_at),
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
  if (source === "all" || source === "local") {
    return source === "local" ? [] : accounts;
  }
  return accounts.filter((account) => account.source === source);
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
  // A 1:1 ppipac room mirrors receipts, edits, deletes and reactions into the
  // other account's own vault; the lobby has no single peer and stays text-only.
  if (chat.source === "local" && chat.kind === "direct") {
    return {
      ...LOCAL_CAPABILITIES,
      read_receipts: true,
      edits: true,
      deletes: true,
      reactions: true,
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
  return Boolean(capabilities?.native_polls || capabilities?.local_polls);
}

export function pollKind(
  capabilities: Capabilities | null | undefined,
): "native" | "local" | null {
  if (capabilities?.native_polls) return "native";
  if (capabilities?.local_polls) return "local";
  return null;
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

export function ephemeralLabel(
  message: BetaMessage,
  now = Date.now(),
): string | null {
  if (!message.ephemeral && !message.expires_at) return null;
  if (!message.expires_at) return "Disappearing";
  const expires = new Date(message.expires_at).getTime();
  if (!Number.isFinite(expires)) return "Disappearing";
  if (expires <= now) return "Expired";
  const minutes = Math.max(1, Math.round((expires - now) / 60_000));
  if (minutes < 60) return `Disappears in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Disappears in ${hours} h`;
  return `Disappears ${new Date(expires).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  })}`;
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

export function pollVoteCount(poll: Poll): number {
  if (poll.votes.length > 0) {
    if (poll.multiple) {
      return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
    }
    return new Set(poll.votes.map((vote) => vote.voter_id)).size;
  }
  // Native polls may only expose totals, not individual votes.
  return pollTotals(poll).reduce((sum, total) => sum + total.count, 0);
}

export function pollPercent(count: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((count / total) * 100);
}

export function pollExpired(poll: Poll, now = Date.now()): boolean {
  if (!poll.expires_at) return false;
  const expires = new Date(poll.expires_at).getTime();
  return Number.isFinite(expires) && expires <= now;
}

export function pollIsOpen(poll: Poll, now = Date.now()): boolean {
  return !poll.closed && !pollExpired(poll, now);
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
 * Local polls are voted in ppipac. Native polls receive votes on the network;
 * a bot cannot vote as a human, so the UI hides those controls instead of
 * sending requests that would return 409 or impersonate the user.
 */
export function canVoteInPoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  now = Date.now(),
): boolean {
  if (poll.native) return false;
  if (!supports(capabilities, "local_polls")) return false;
  return pollIsOpen(poll, now);
}

/**
 * The beta server records one vote per user and rejects later votes with
 * `already_voted`; it does not implement vote changes. The UI must therefore
 * stop offering a second vote instead of pretending it can replace the first.
 */
export function canCastPollVote(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  voterId: string,
  now = Date.now(),
): boolean {
  return canVoteInPoll(poll, capabilities, now) && !hasVotedInPoll(poll, voterId);
}

/** Native polls need a bridge account as well as the capability. */
export function canCreateNativePoll(
  capabilities: Capabilities | null | undefined,
  account: BridgeAccount | null | undefined,
): boolean {
  return supports(capabilities, "native_polls") && Boolean(account);
}

export function canClosePoll(
  poll: Poll,
  capabilities: Capabilities | null | undefined,
  isMine: boolean,
  now = Date.now(),
): boolean {
  if (!isMine || !pollIsOpen(poll, now)) return false;
  return poll.native
    ? supports(capabilities, "native_polls")
    : supports(capabilities, "local_polls");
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

export function votersForOption(poll: Poll, optionId: string): PollVote[] {
  if (poll.anonymous) return [];
  return poll.votes.filter((vote) => vote.option_id === optionId && vote.voter_name);
}

export function pollExpiryLabel(poll: Poll, now = Date.now()): string {
  if (poll.closed) return "Closed";
  if (!poll.expires_at) return "No expiry";
  if (pollExpired(poll, now)) return "Expired";
  const remaining = new Date(poll.expires_at).getTime() - now;
  const minutes = Math.max(1, Math.round(remaining / 60_000));
  if (minutes < 60) return `Closes in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Closes in ${hours} h`;
  return `Closes ${new Date(poll.expires_at).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  })}`;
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
  if (question.length === 0) return { ok: false, error: "A poll needs a question." };
  if (question.length > 500) {
    return { ok: false, error: "Keep the question under 500 characters." };
  }
  const options = draft.options.map((option) => option.trim()).filter(Boolean);
  if (options.length < 2) return { ok: false, error: "Add at least two options." };
  if (options.length > 10) return { ok: false, error: "A poll can have at most ten options." };
  const seen = new Set<string>();
  for (const option of options) {
    const key = option.toLowerCase();
    if (seen.has(key)) return { ok: false, error: "Each option must be different." };
    seen.add(key);
    if (option.length > 200) {
      return { ok: false, error: "Keep each option under 200 characters." };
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
 * Toggle one emoji for one user. Used for optimistic reaction updates; the
 * server response replaces the optimistic list afterwards.
 */
export function toggleReaction(
  reactions: Reaction[],
  emoji: string,
  userId: string,
  at = new Date().toISOString(),
): Reaction[] {
  const mine = reactions.find(
    (reaction) => reaction.sender_id === userId && reaction.emoji === emoji,
  );
  if (mine) {
    return reactions.filter(
      (reaction) => !(reaction.sender_id === userId && reaction.emoji === emoji),
    );
  }
  return [...reactions, { emoji, sender_id: userId, timestamp: at }];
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
  const groups = new Map<string, ReactionGroup>();
  for (const reaction of reactions) {
    const group = groups.get(reaction.emoji) ?? {
      emoji: reaction.emoji,
      count: 0,
      mine: false,
      names: [],
    };
    group.count += 1;
    if (userId && reaction.sender_id === userId) group.mine = true;
    const name = names[reaction.sender_id];
    if (name && group.names.length < 4) group.names.push(name);
    groups.set(reaction.emoji, group);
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
      return "Connected";
    case "connecting":
      return "Connecting";
    case "error":
      return "Error";
    default:
      return "Disconnected";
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
