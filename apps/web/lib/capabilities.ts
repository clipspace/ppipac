import type {
  BridgeAccount,
  Capabilities,
  CapabilityKey,
  ChatSource,
  SourceDefinition,
  SourceId,
} from "@/lib/beta";

/**
 * The beta contract's capability matrix as a client fallback. `partial` rows
 * are treated as available, because the bridge advertises what it can actually
 * do; the honest limit is spelled out in the source notes.
 */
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
  "private_reply",
  "pin",
];

export const CAPABILITY_LABELS: Record<CapabilityKey, string> = {
  text: "Text",
  media: "Media",
  attachments: "Attachments",
  reactions: "Reactions",
  replies: "Replies",
  threads: "Threads",
  edits: "Edits",
  deletes: "Deletes",
  native_polls: "Native polls",
  local_polls: "Local polls",
  read_receipts: "Read receipts",
  typing: "Typing",
  presence: "Presence",
  voice: "Voice notes",
  stickers: "Stickers",
  mentions: "Mentions",
  private_reply: "Private replies",
  pin: "Pin messages",
};

const ALL: Capabilities = {
  text: true,
  media: true,
  attachments: true,
  reactions: true,
  replies: true,
  threads: true,
  edits: true,
  deletes: true,
  native_polls: true,
  native_poll_create: true,
  local_polls: true,
  media_captions: true,
  read_receipts: true,
  typing: true,
  presence: true,
  voice: true,
  stickers: true,
  mentions: true,
  private_reply: true,
  pin: true,
};

const OPTIONAL_CAPABILITY_KEYS = [
  "native_poll_create",
  "media_captions",
] as const;

function capabilities(
  overrides: Partial<Capabilities> = {},
): Capabilities {
  return { ...ALL, ...overrides };
}

export const FALLBACK_CAPABILITIES: Record<SourceId, Capabilities> = {
  whatsapp: capabilities({ threads: false }),
  telegram: capabilities({
    threads: false,
    native_polls: true,
    read_receipts: false,
    presence: false,
    private_reply: false,
    pin: false,
  }),
  discord: capabilities({ private_reply: false, pin: false }),
  slack: capabilities({
    native_polls: false,
    native_poll_create: false,
    stickers: false,
    typing: false,
    private_reply: false,
    pin: false,
  }),
  matrix: capabilities({ private_reply: false, pin: false }),
  instagram: capabilities({
    threads: false,
    edits: false,
    native_polls: false,
    native_poll_create: false,
    presence: false,
    stickers: false,
    private_reply: false,
    pin: false,
  }),
  facebook: capabilities({
    threads: false,
    edits: false,
    native_polls: false,
    native_poll_create: false,
    presence: false,
    stickers: false,
    private_reply: false,
    pin: false,
  }),
  snapchat: capabilities({
    attachments: false,
    reactions: false,
    threads: false,
    edits: false,
    deletes: false,
    native_polls: false,
    native_poll_create: false,
    local_polls: false,
    read_receipts: false,
    typing: false,
    presence: false,
    voice: false,
    stickers: false,
    mentions: false,
    private_reply: false,
    pin: false,
  }),
  // SMS chats are relayed by the server's phone gateway and are text-only.
  sms: {
    ...emptyCapabilities(),
    text: true,
  },
};

/**
 * Only WhatsApp and Instagram are stable in 1.0. Every other network works but
 * is marked experimental wherever it is listed or connected. Local ppipac rooms
 * are not a network, so they are never marked.
 */
export function isExperimentalSource(source: ChatSource): boolean {
  return source !== "whatsapp" && source !== "instagram" && source !== "local";
}

export const SOURCE_LABELS: Record<ChatSource, string> = {
  whatsapp: "WhatsApp",
  telegram: "Telegram",
  discord: "Discord",
  slack: "Slack",
  matrix: "Matrix",
  instagram: "Instagram",
  facebook: "Facebook",
  snapchat: "Snapchat",
  sms: "SMS",
  local: "ppipac",
};

/** Real brand marks available to source badges; SMS/local use monograms. */
export type SourceBrand =
  | "whatsapp"
  | "telegram"
  | "discord"
  | "slack"
  | "matrix"
  | "instagram"
  | "facebook"
  | "snapchat";

const SOURCE_BRANDS: Partial<Record<ChatSource, SourceBrand>> = {
  whatsapp: "whatsapp",
  telegram: "telegram",
  discord: "discord",
  slack: "slack",
  matrix: "matrix",
  instagram: "instagram",
  facebook: "facebook",
  snapchat: "snapchat",
};

/** Fallback letters for source tags where no brand mark is drawn. */
const SOURCE_MONOGRAMS: Record<ChatSource, string> = {
  whatsapp: "WA",
  telegram: "TG",
  discord: "DC",
  slack: "SL",
  matrix: "MX",
  instagram: "IG",
  facebook: "FB",
  snapchat: "SC",
  sms: "SMS",
  local: "PP",
};

export function sourceBrandName(source: ChatSource): SourceBrand | null {
  return SOURCE_BRANDS[source] ?? null;
}

export function sourceMonogram(source: ChatSource): string {
  return SOURCE_MONOGRAMS[source] ?? "PP";
}

/**
 * The shared server-local lobby is text-only. Attachments arrive as an
 * `[attachment]` placeholder and reactions/replies/edits/receipts do not fan
 * out, so those flags stay false until the server grows that support.
 */
export const LOCAL_CAPABILITIES: Capabilities = {
  ...emptyCapabilities(),
  text: true,
};

/**
 * A 1:1 ppipac room has a single peer, so the server mirrors receipts, edits,
 * deletes, reactions, typing, mentions and photos into the other account's
 * vault.
 */
export const LOCAL_DIRECT_CAPABILITIES: Capabilities = {
  ...LOCAL_CAPABILITIES,
  read_receipts: true,
  edits: true,
  deletes: true,
  reactions: true,
  typing: true,
  media: true,
  attachments: true,
  mentions: true,
};

export function emptyCapabilities(): Capabilities {
  return {
    ...(Object.fromEntries(
      CAPABILITY_KEYS.map((key) => [key, false]),
    ) as unknown as Capabilities),
    native_poll_create: false,
    media_captions: false,
  };
}

function mergeCapabilities(
  base: Capabilities,
  override: Partial<Capabilities> | null | undefined,
): Capabilities {
  if (!override) return { ...base };
  const next = { ...base };
  for (const key of CAPABILITY_KEYS) {
    const value = override[key];
    if (typeof value === "boolean") next[key] = value;
  }
  for (const key of OPTIONAL_CAPABILITY_KEYS) {
    const value = override[key];
    if (typeof value === "boolean") next[key] = value;
  }
  return next;
}

/**
 * Account capabilities win over source metadata, which wins over the contract
 * matrix. An account created by a bridge owns the truth for that account.
 */
export function resolveCapabilities(
  source: SourceId,
  account?: BridgeAccount | null,
  sourceDefinition?: SourceDefinition | null,
): Capabilities {
  const base = mergeCapabilities(
    FALLBACK_CAPABILITIES[source],
    sourceDefinition?.capabilities ?? null,
  );
  return mergeCapabilities(base, account?.capabilities ?? null);
}

/**
 * Composer/action capabilities for a chat source. Local rooms have no bridge
 * account and must not inherit WhatsApp or any other network's capabilities.
 */
export function resolveChatCapabilities(
  source: ChatSource,
  account?: BridgeAccount | null,
  sourceDefinition?: SourceDefinition | null,
  chatKind?: string | null,
): Capabilities {
  if (source === "local") {
    // A 1:1 local room mirrors photos/receipts/edits/reactions; the shared
    // lobby has no single peer and stays text-only.
    return chatKind === "direct"
      ? { ...LOCAL_DIRECT_CAPABILITIES }
      : { ...LOCAL_CAPABILITIES };
  }
  return resolveCapabilities(source, account, sourceDefinition);
}

export function supports(
  capabilities: Capabilities,
  key: CapabilityKey,
): boolean {
  return capabilities[key] === true;
}

export function supportsPolls(capabilities: Capabilities): boolean {
  return capabilities.native_polls || capabilities.local_polls;
}

/**
 * Whether a native poll can be voted from this device. Mirrors the server's
 * vote gate: WhatsApp's linked device is the account owner's own client, and
 * an account-backed Instagram user session with `native_polls` can cast the
 * ballot through its bridge. Other bot sources stay read-only here.
 */
export function supportsNativePollVoting(
  source: ChatSource | null | undefined,
  capabilities?: Capabilities | null,
  accountBacked: boolean = false,
): boolean {
  if (source === "whatsapp") return true;
  return (
    source === "instagram" &&
    capabilities?.native_polls === true &&
    accountBacked
  );
}

/** Whether the composer may create a poll on this chat. */
export function canCreatePollInChat(
  capabilities: Capabilities | null | undefined,
  nativePolls: boolean | null | undefined,
  source?: ChatSource | null,
): boolean {
  if (!capabilities) return false;
  if (capabilities.local_polls) return true;
  if (!capabilities.native_polls || capabilities.native_poll_create === false) {
    return false;
  }
  if (nativePolls === false) return false;
  if (nativePolls === true) return true;
  return source === "whatsapp";
}

/** True when the source can only read/vote in existing native polls. */
export function pollCreationReadOnly(
  capabilities: Capabilities | null | undefined,
): boolean {
  return Boolean(
    capabilities?.native_polls &&
      capabilities.native_poll_create === false &&
      !capabilities.local_polls,
  );
}

export function capabilityLimitations(capabilities: Capabilities): string[] {
  return CAPABILITY_KEYS.filter(
    (key) => !capabilities[key] && key !== "text",
  ).map((key) => CAPABILITY_LABELS[key]);
}

/** A compact, honest list of what is missing on this source. */
export function capabilityNotice(
  capabilities: Capabilities,
  source: ChatSource,
): string | null {
  if (source === "local") {
    if (capabilities.media) {
      return "Server-local 1:1 rooms mirror read receipts, edits, deletes, reactions, typing and mentions between their two accounts. Photos are copied to the other account's vault. Replies and polls do not fan out.";
    }
    return "Server-local rooms copy text only. Attachments, replies and polls are not copied. A 1:1 room mirrors read receipts, edits, deletes and reactions between its two accounts; the shared lobby has no single peer.";
  }
  if (source === "sms") {
    return "SMS chats are text only. Media, reactions, replies, edits, deletes, typing and polls are not available.";
  }
  if (source === "snapchat") {
    return "Snapchat supports text, media and replies. Attachments, reactions, edits, polls, read receipts, typing and stickers are not available.";
  }
  if (capabilities.threads) return null;
  if (source === "discord" || source === "slack" || source === "matrix") {
    return null;
  }
  return "Threads are not available on this source.";
}

export function pollKindCopy(
  capabilities: Capabilities,
  source: ChatSource,
): { native: boolean; label: string; detail: string } {
  const label = SOURCE_LABELS[source];
  if (capabilities.native_polls) {
    return {
      native: true,
      label: "Native poll",
      detail: `The poll lives on ${label}. Votes are cast through the network and counted there.`,
    };
  }
  return {
    native: false,
    label: "Local poll",
    detail:
      "This source has no poll API. ppipac stores the poll and posts a readable summary; votes are counted here.",
  };
}

export function capabilitySummary(capabilities: Capabilities): string {
  const available = CAPABILITY_KEYS.filter((key) => capabilities[key]);
  if (available.length === CAPABILITY_KEYS.length) return "All advertised actions";
  if (available.length === 0) return "No actions advertised";
  return available.map((key) => CAPABILITY_LABELS[key]).join(", ");
}
