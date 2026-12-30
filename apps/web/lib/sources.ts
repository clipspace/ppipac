import {
  isSourceId,
  type Capabilities,
  type ChatSource,
  type CredentialField,
  type CredentialOption,
  type SourceDefinition,
  type SourceId,
} from "@/lib/beta";
import { FALLBACK_CAPABILITIES, SOURCE_LABELS } from "@/lib/capabilities";

/**
 * Local source metadata used when `GET /sources` is absent (phase-1 server) or
 * cannot be reached. A live server always wins; these fields exist so the
 * connect flow is still legible and honest about what each bridge needs.
 */
export const FALLBACK_SOURCES: SourceDefinition[] = [
  {
    id: "whatsapp",
    label: SOURCE_LABELS.whatsapp,
    description:
      "Links this server as a WhatsApp device by QR code. Your existing chats sync into ppipac.",
    docs_url: "https://github.com/ppipac/ppipac",
    credentials: [],
    capabilities: FALLBACK_CAPABILITIES.whatsapp,
  },
  {
    id: "telegram",
    label: SOURCE_LABELS.telegram,
    description:
      "Connects a Telegram bot, or signs in as your own account with a login code like Beeper.",
    docs_url: "https://core.telegram.org/bots/tutorial",
    credentials: [
      {
        name: "mode",
        label: "Sign-in mode",
        type: "text",
        required: false,
        when: null,
        help: "`user` signs in as your own account (like Beeper). `bot` uses a bot or external API token. Defaults to `bot`.",
      },
      {
        name: "bot_token",
        label: "Bot token",
        type: "password",
        required: true,
        secret: true,
        when: "bot",
        placeholder: "123456:ABC…",
        help: "Token from @BotFather. Use a bot that is a member of the chats.",
      },
      {
        name: "phone",
        label: "Phone number",
        type: "text",
        required: true,
        when: "user",
        placeholder: "+420123456789",
        help: "International format, for example +420123456789. Telegram sends a login code to this account.",
      },
      {
        name: "api_id",
        label: "API id",
        type: "text",
        required: true,
        when: "user",
        help: "MTProto api_id from my.telegram.org. Register your own app so the rate limits and the account are yours.",
      },
      {
        name: "api_hash",
        label: "API hash",
        type: "password",
        required: true,
        secret: true,
        when: "user",
        help: "MTProto api_hash from my.telegram.org. Stored encrypted together with the session key.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.telegram,
  },
  {
    id: "discord",
    label: SOURCE_LABELS.discord,
    description:
      "Signs in to your own Discord account with a QR code, your username and password, or a token.",
    docs_url: "https://discord.com/developers/docs/getting-started",
    credentials: [
      {
        name: "username",
        label: "Username or email",
        type: "text",
        required: false,
        when: "user",
        placeholder: "yourname",
        help: "Used once to sign in. Only the session token is kept.",
      },
      {
        name: "password",
        label: "Password",
        type: "password",
        required: false,
        secret: true,
        when: "user",
        help: "Used once to sign in and never stored. Discord may ask for a two-factor code.",
      },
      {
        name: "user_token",
        label: "Account token (optional)",
        type: "password",
        required: false,
        secret: true,
        when: "user",
        help: "Only if you already have one from a sign-in.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.discord,
  },
  {
    id: "slack",
    label: SOURCE_LABELS.slack,
    description:
      "Connects a Slack app with bot tokens, or signs in with your own web session. The user-session path is unofficial.",
    docs_url: "https://api.slack.com/start",
    credentials: [
      {
        name: "mode",
        label: "Sign-in mode",
        type: "text",
        required: false,
        when: null,
        help: "`user` signs in as your own account (like Beeper). `bot` uses a Slack app. Defaults to `bot`.",
      },
      {
        name: "bot_token",
        label: "Bot token",
        type: "password",
        required: true,
        secret: true,
        when: "bot",
        placeholder: "xoxb-…",
        help: "xoxb- token with chat:write and channels:history.",
      },
      {
        name: "app_token",
        label: "App-level token",
        type: "password",
        required: false,
        secret: true,
        when: "bot",
        placeholder: "xapp-…",
        help: "xapp- token for Socket Mode, if used.",
      },
      {
        name: "signing_secret",
        label: "Signing secret",
        type: "password",
        required: false,
        secret: true,
        when: "bot",
        help: "Only needed for HTTP event subscriptions.",
      },
      {
        name: "user_token",
        label: "Session token (xoxc-)",
        type: "password",
        required: true,
        secret: true,
        when: "user",
        placeholder: "xoxc-…",
        help: "The xoxc- token from your own Slack web session. Acts as you, like Beeper.",
      },
      {
        name: "cookie",
        label: "Session cookie (d=)",
        type: "password",
        required: true,
        secret: true,
        when: "user",
        help: "The `d` cookie value from the same Slack web session.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.slack,
  },
  {
    id: "matrix",
    label: SOURCE_LABELS.matrix,
    description:
      "Connects to a Matrix homeserver with a bot access token, or signs in with your own username and password.",
    docs_url: "https://spec.matrix.org/latest/client-server-api/",
    credentials: [
      {
        name: "mode",
        label: "Sign-in mode",
        type: "text",
        required: false,
        when: null,
        help: "`user` signs in as your own account (like Beeper). `bot` uses an access token. Defaults to `bot`.",
      },
      {
        name: "homeserver_url",
        label: "Homeserver URL",
        type: "url",
        required: true,
        when: null,
        placeholder: "https://matrix.example.org",
        help: "For example https://matrix.org",
      },
      {
        name: "access_token",
        label: "Access token",
        type: "password",
        required: true,
        secret: true,
        when: "bot",
        help: "An access token for the bridge account. It can be revoked from the homeserver at any time.",
      },
      {
        name: "user_id",
        label: "User id",
        type: "text",
        required: false,
        when: "bot",
        placeholder: "@bridge:example.org",
        help: "Optional @user:server id for a dedicated bot account.",
      },
      {
        name: "username",
        label: "Username",
        type: "text",
        required: true,
        when: "user",
        placeholder: "@you:example.org",
        help: "Matrix localpart or @user:server, signed in with your password.",
      },
      {
        name: "password",
        label: "Password",
        type: "password",
        required: true,
        secret: true,
        when: "user",
        help: "Only used once to obtain an access token; never stored in plaintext.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.matrix,
  },
  {
    id: "instagram",
    label: SOURCE_LABELS.instagram,
    description:
      "Signs in as your own Instagram account like the phone app, or connects a professional account through the Meta Graph API.",
    docs_url: "https://developers.facebook.com/docs/instagram-platform",
    credentials: [
      {
        name: "mode",
        label: "Sign-in mode",
        type: "text",
        required: false,
        when: null,
        help: "`user` signs in as your own account (like Beeper). `bot` uses a Meta Graph API token. Defaults to `bot`.",
      },
      {
        name: "username",
        label: "Instagram username",
        type: "text",
        required: true,
        when: "user",
        placeholder: "yourhandle",
        help: "Your own account. The password is stored encrypted on your server only.",
      },
      {
        name: "password",
        label: "Password",
        type: "password",
        required: true,
        secret: true,
        when: "user",
        help: "Used for the private mobile sign-in and for re-login after a restart. Instagram may ask for a two-factor code once.",
      },
      {
        name: "access_token",
        label: "Access token",
        type: "password",
        required: true,
        secret: true,
        when: "bot",
        help: "A long-lived token with the messaging permissions your app has been approved for.",
      },
      {
        name: "ig_user_id",
        label: "Instagram user id",
        type: "text",
        required: true,
        when: "bot",
        placeholder: "1784…",
        help: "Graph API path id for a professional account.",
      },
      {
        name: "app_secret",
        label: "Meta app secret",
        type: "password",
        required: true,
        secret: true,
        when: "bot",
        help: "Used by the bridge only to verify webhook deliveries. Never returned by the API.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.instagram,
  },
  {
    id: "facebook",
    label: SOURCE_LABELS.facebook,
    description:
      "Connects a Facebook Page through the Meta Graph API. Each page needs its own token and app permissions. Signing in as your own account is not available yet.",
    docs_url: "https://developers.facebook.com/docs/messenger-platform",
    credentials: [
      {
        name: "app_id",
        label: "Meta app id",
        type: "text",
        required: true,
      },
      {
        name: "app_secret",
        label: "Meta app secret",
        type: "password",
        required: true,
        secret: true,
      },
      {
        name: "page_id",
        label: "Page id",
        type: "text",
        required: true,
      },
      {
        name: "page_access_token",
        label: "Page access token",
        type: "password",
        required: true,
        secret: true,
        help: "A page token with messaging permissions. Meta app review is required beyond development.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.facebook,
  },
  {
    id: "snapchat",
    label: SOURCE_LABELS.snapchat,
    description:
      "Signs in to Snapchat Web through its website. Text, media and replies sync; reactions, edits, polls and read receipts are not available.",
    docs_url: "https://ppipac.dev/docs/bridges#snapchat",
    credentials: [
      {
        name: "cookies",
        label: "Cookies",
        type: "password",
        required: false,
        secret: true,
        when: "user",
        help: "Cookies from a signed-in Snapchat web session; normally harvested by the mobile app's in-app browser.",
      },
      {
        name: "user_agent",
        label: "Browser user agent",
        type: "text",
        required: false,
        when: "user",
        help: "User agent of the browser that produced the cookies.",
      },
      {
        name: "storage_state",
        label: "Browser storage state",
        type: "password",
        required: false,
        secret: true,
        when: "user",
        help: "Optional saved browser storage state for the bridge.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.snapchat,
  },
  {
    id: "sms",
    label: SOURCE_LABELS.sms,
    description:
      "Text-only SMS chats handled by your server's phone gateway. Pair a phone in the mobile app.",
    docs_url: null,
    credentials: [],
    capabilities: FALLBACK_CAPABILITIES.sms,
  },
];

export function fallbackSource(source: SourceId): SourceDefinition {
  return (
    FALLBACK_SOURCES.find((entry) => entry.id === source) ?? FALLBACK_SOURCES[0]!
  );
}

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" ? (value as UnknownRecord) : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function normalizeCredentialType(
  value: unknown,
  secret: boolean,
): CredentialField["type"] {
  switch (value) {
    case "password":
    case "secret":
      return "password";
    case "url":
      return "url";
    case "textarea":
      return "textarea";
    case "number":
      return "number";
    case "select":
      return "select";
    case "text":
    case "string":
      return secret ? "password" : "text";
    default:
      return secret ? "password" : "text";
  }
}

function normalizeCredentialOptions(value: unknown): CredentialOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const options: CredentialOption[] = [];
  for (const item of value) {
    const record = asRecord(item);
    if (!record) continue;
    const optionValue = asString(record.value);
    const label = asString(record.label);
    if (!optionValue || !label) continue;
    options.push({ value: optionValue, label });
  }
  return options.length > 0 ? options : undefined;
}

function normalizeCredentialField(
  value: unknown,
  fallback: CredentialField | undefined,
): CredentialField | null {
  const record = asRecord(value);
  if (!record) return fallback ?? null;
  const name = asString(record.name) ?? fallback?.name;
  if (!name) return null;
  const secret = record.secret === true || fallback?.secret === true;
  const type = normalizeCredentialType(record.type ?? record.kind, secret);
  const label = asString(record.label) ?? fallback?.label ?? name;
  const placeholder = asString(record.placeholder) ?? fallback?.placeholder;
  const help = asString(record.help) ?? fallback?.help;
  const options = normalizeCredentialOptions(record.options) ?? fallback?.options;
  const required =
    typeof record.required === "boolean" ? record.required : fallback?.required;
  const rawWhen =
    Object.prototype.hasOwnProperty.call(record, "when")
      ? record.when
      : fallback?.when;
  const when =
    rawWhen === "bot" || rawWhen === "user" || rawWhen === null
      ? rawWhen
      : undefined;
  return {
    name,
    label,
    type,
    ...(required === undefined ? {} : { required }),
    ...(placeholder ? { placeholder } : {}),
    ...(help ? { help } : {}),
    ...(secret ? { secret: true } : {}),
    ...(options ? { options } : {}),
    ...(when === undefined ? {} : { when }),
  };
}

function normalizeCredentials(
  value: unknown,
  fallback: CredentialField[],
): CredentialField[] {
  if (!Array.isArray(value)) return fallback;
  const normalized: CredentialField[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    const fallbackField =
      fallback.find((field) => {
        const record = asRecord(item);
        return record?.name === field.name;
      }) ?? fallback[index];
    const field = normalizeCredentialField(item, fallbackField);
    if (field) normalized.push(field);
  }
  // If the server returned an empty list, keep fallback only for sources that
  // actually need credentials; WhatsApp legitimately has none.
  if (normalized.length === 0) return fallback;
  return normalized;
}

function normalizeCapabilities(
  value: unknown,
): Partial<Capabilities> | undefined {
  const record = asRecord(value);
  if (!record) return undefined;
  const out: Partial<Capabilities> = {};
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry === "boolean") {
      (out as Record<string, boolean>)[key] = entry;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeSourceDefinition(
  value: unknown,
  fallback: SourceDefinition,
): SourceDefinition {
  const record = asRecord(value);
  if (!record) return fallback;
  const description =
    asString(record.description) ?? fallback.description;
  const docsUrl =
    typeof record.docs_url === "string"
      ? record.docs_url
      : record.docs_url === null
        ? null
        : fallback.docs_url;
  const label = asString(record.label) ?? fallback.label;
  // A live server older than the rename sends `credential_fields`; accept
  // both names and let a non-empty list win over an empty legacy placeholder.
  const rawCredentials =
    Array.isArray(record.credentials) && record.credentials.length > 0
      ? record.credentials
      : record.credential_fields ?? record.credentials ?? fallback.credentials;
  return {
    ...fallback,
    ...record,
    id: fallback.id,
    label,
    description,
    docs_url: docsUrl,
    credentials: normalizeCredentials(rawCredentials, fallback.credentials),
    capabilities: {
      ...fallback.capabilities,
      ...(normalizeCapabilities(record.capabilities) ?? {}),
    },
  };
}

export function mergeSourceDefinitions(
  remote: SourceDefinition[] | null,
): SourceDefinition[] {
  if (!remote || remote.length === 0) return FALLBACK_SOURCES;
  const byId = new Map<SourceId, SourceDefinition>();
  for (const entry of FALLBACK_SOURCES) byId.set(entry.id, entry);

  const merged: SourceDefinition[] = [];
  const seen = new Set<SourceId>();
  for (const entry of remote as unknown[]) {
    const record = asRecord(entry);
    const id = record?.id;
    if (!isSourceId(id) || seen.has(id)) continue;
    const fallback = byId.get(id);
    if (!fallback) continue;
    seen.add(id);
    merged.push(normalizeSourceDefinition(entry, fallback));
  }

  if (merged.length === 0) return FALLBACK_SOURCES;
  // Server-owned sources (SMS) are not connectable bridges, so `GET /sources`
  // may omit them. Keep their fallback definition so chats still have
  // metadata and capabilities once the phone gateway is connected.
  for (const entry of FALLBACK_SOURCES) {
    if (entry.id === "sms" && !merged.some((existing) => existing.id === "sms")) {
      merged.push(entry);
    }
  }
  return merged.sort((a, b) => sourceOrder(a.id) - sourceOrder(b.id));
}

/** Local rooms sort after bridge sources; unknown ids sort last. */
export function sourceOrder(source: ChatSource): number {
  if (source === "local") return FALLBACK_SOURCES.length;
  const index = FALLBACK_SOURCES.findIndex((entry) => entry.id === source);
  return index === -1 ? FALLBACK_SOURCES.length : index;
}
