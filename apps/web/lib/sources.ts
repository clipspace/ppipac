import {
  isSourceId,
  type Capabilities,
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
      "Connects a Telegram bot. The bot only sees chats that message it or add it to a group.",
    docs_url: "https://core.telegram.org/bots/tutorial",
    credentials: [
      {
        name: "bot_token",
        label: "Bot token",
        type: "password",
        required: true,
        secret: true,
        placeholder: "123456:ABC…",
        help: "Create a bot with @BotFather, then copy its token. Telegram shows the token once.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.telegram,
  },
  {
    id: "discord",
    label: SOURCE_LABELS.discord,
    description:
      "Connects a Discord bot. It can read channels and threads it has been given access to.",
    docs_url: "https://discord.com/developers/docs/getting-started",
    credentials: [
      {
        name: "bot_token",
        label: "Bot token",
        type: "password",
        required: true,
        secret: true,
        help: "From the Discord developer portal. Enable the message content intent for readable messages.",
      },
      {
        name: "guild_id",
        label: "Server id",
        type: "text",
        required: false,
        placeholder: "Optional",
        help: "Limit the bridge to one Discord server. Leave blank to use every server the bot joins.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.discord,
  },
  {
    id: "slack",
    label: SOURCE_LABELS.slack,
    description:
      "Connects a Slack app with bot and socket-mode tokens. The app only sees channels it joins.",
    docs_url: "https://api.slack.com/start",
    credentials: [
      {
        name: "bot_token",
        label: "Bot token",
        type: "password",
        required: true,
        secret: true,
        placeholder: "xoxb-…",
        help: "Install the app to your workspace and copy the bot OAuth token.",
      },
      {
        name: "app_token",
        label: "App token",
        type: "password",
        required: false,
        secret: true,
        placeholder: "xapp-…",
        help: "Socket mode needs an app-level token with connections:write.",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.slack,
  },
  {
    id: "matrix",
    label: SOURCE_LABELS.matrix,
    description:
      "Connects to a Matrix homeserver with an access token. Rooms the account can read become conversations.",
    docs_url: "https://spec.matrix.org/latest/client-server-api/",
    credentials: [
      {
        name: "homeserver_url",
        label: "Homeserver URL",
        type: "url",
        required: true,
        placeholder: "https://matrix.example.org",
      },
      {
        name: "access_token",
        label: "Access token",
        type: "password",
        required: true,
        secret: true,
        help: "An access token for the bridge account. It can be revoked from the homeserver at any time.",
      },
      {
        name: "user_id",
        label: "User id",
        type: "text",
        required: false,
        placeholder: "@bridge:example.org",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.matrix,
  },
  {
    id: "instagram",
    label: SOURCE_LABELS.instagram,
    description:
      "Connects a professional Instagram account through the Meta Graph API. Meta app review is required for production use.",
    docs_url: "https://developers.facebook.com/docs/instagram-platform",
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
        help: "Used by the bridge only to verify webhook deliveries. Never returned by the API.",
      },
      {
        name: "access_token",
        label: "Access token",
        type: "password",
        required: true,
        secret: true,
        help: "A long-lived token with the messaging permissions your app has been approved for.",
      },
      {
        name: "ig_user_id",
        label: "Instagram user id",
        type: "text",
        required: false,
        placeholder: "Optional if the token has one account",
      },
    ],
    capabilities: FALLBACK_CAPABILITIES.instagram,
  },
  {
    id: "facebook",
    label: SOURCE_LABELS.facebook,
    description:
      "Connects a Facebook Page through the Meta Graph API. Each page needs its own token and app permissions.",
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
  return {
    name,
    label,
    type,
    ...(required === undefined ? {} : { required }),
    ...(placeholder ? { placeholder } : {}),
    ...(help ? { help } : {}),
    ...(secret ? { secret: true } : {}),
    ...(options ? { options } : {}),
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
  const rawCredentials =
    record.credentials ?? record.credential_fields ?? fallback.credentials;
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
  for (const entry of remote as unknown[]) {
    const record = asRecord(entry);
    const id = record?.id;
    if (!isSourceId(id)) continue;
    const fallback = byId.get(id);
    if (!fallback) continue;
    merged.push(normalizeSourceDefinition(entry, fallback));
  }

  if (merged.length === 0) return FALLBACK_SOURCES;
  return merged.sort((a, b) => sourceOrder(a.id) - sourceOrder(b.id));
}

export function sourceOrder(source: SourceId): number {
  const index = FALLBACK_SOURCES.findIndex((entry) => entry.id === source);
  return index === -1 ? FALLBACK_SOURCES.length : index;
}
