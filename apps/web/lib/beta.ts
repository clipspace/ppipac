import type {
  Chat,
  ChatParticipant,
  Message,
  Reaction,
} from "@ppipac/contracts";

import { translate, type Locale, type TranslationKey } from "@/lib/i18n/locales";

/**
 * Beta multi-source shapes.
 *
 * The foundation agent is adding these to `@ppipac/contracts` in parallel.
 * Until that lands, the web client keeps the additive shapes here and reads
 * them defensively so a phase-1 server (WhatsApp only) keeps working.
 */

export const SOURCE_IDS = [
  "whatsapp",
  "telegram",
  "discord",
  "slack",
  "matrix",
  "instagram",
  "facebook",
  "snapchat",
  "sms",
] as const;

export type SourceId = (typeof SOURCE_IDS)[number];

/** A bridge source, or a server-local ppipac room. */
export type ChatSource = SourceId | "local";

export const ACCOUNT_STATUSES = [
  "disconnected",
  "connecting",
  "reconnecting",
  "connected",
  "error",
] as const;

export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const NOTIFICATION_LEVELS = ["all", "mentions", "none"] as const;

export interface Capabilities {
  text: boolean;
  media: boolean;
  attachments: boolean;
  reactions: boolean;
  replies: boolean;
  threads: boolean;
  edits: boolean;
  deletes: boolean;
  native_polls: boolean;
  /**
   * Whether the network accepts creating a native poll. Absent on older
   * servers; clients then fall back to `native_polls`. Instagram user sessions
   * can read/vote in native polls but return false here.
   */
  native_poll_create?: boolean;
  local_polls: boolean;
  /**
   * Whether media and text travel in one message. `false` (Instagram user
   * sessions) means the server splits a caption into a linked text row.
   * Absent from older servers is treated as true.
   */
  media_captions?: boolean;
  read_receipts: boolean;
  typing: boolean;
  presence: boolean;
  voice: boolean;
  stickers: boolean;
  mentions: boolean;
  /** Open a 1:1 direct chat with a group message's sender (WhatsApp only). */
  private_reply: boolean;
  /** Pin a message to the top of a chat with a timed expiry (WhatsApp only). */
  pin: boolean;
}

export type CapabilityKey =
  | "text"
  | "media"
  | "attachments"
  | "reactions"
  | "replies"
  | "threads"
  | "edits"
  | "deletes"
  | "native_polls"
  | "local_polls"
  | "read_receipts"
  | "typing"
  | "presence"
  | "voice"
  | "stickers"
  | "mentions"
  | "private_reply"
  | "pin";

export interface CredentialOption {
  value: string;
  label: string;
}

/** How a bridge signs in: as a bot/integration, or as the person's account. */
export type SignInMode = "bot" | "user";

export interface CredentialField {
  name: string;
  label: string;
  type: "text" | "password" | "url" | "textarea" | "number" | "select";
  required?: boolean;
  placeholder?: string;
  help?: string;
  /** The server should never return a value here, only the field shape. */
  secret?: boolean;
  options?: CredentialOption[];
  /** `null`/absent means the field applies to both sign-in modes. */
  when?: SignInMode | null;
}

export interface SourceDefinition {
  id: SourceId;
  label: string;
  description: string;
  docs_url: string | null;
  credentials: CredentialField[];
  capabilities: Partial<Capabilities>;
  /** Present when the server exposes mock mode for this source. */
  mock_supported?: boolean;
}

export interface BridgeAccount {
  id: string;
  source: SourceId;
  display_name: string;
  remote_account_id: string | null;
  status: AccountStatus;
  last_error: string | null;
  capabilities: Partial<Capabilities> | null;
  created_at: string;
  updated_at: string;
  /** Stable machine reason for `last_error` when the bridge names one. */
  last_error_code?: string | null;
  /** Monotonic status sequence on connection events, when the server sends it. */
  sequence?: number;
  /** Servers may label simulated bridges explicitly. Never hide it. */
  mock?: boolean;
  mode?: string | null;
}

export interface SourcesResponse {
  sources: SourceDefinition[];
}

export interface AccountsResponse {
  accounts: BridgeAccount[];
}

export const ACCOUNT_LOGIN_STATES = [
  "code_sent",
  "password_required",
  "browser_required",
  "connected",
  "code_invalid",
  "error",
] as const;

export type AccountLoginState = (typeof ACCOUNT_LOGIN_STATES)[number];

/** Interactive login step response from `/accounts/{id}/login/*`. */
export interface AccountLoginResult {
  state: AccountLoginState;
  detail: string | null;
  /** Browser sign-in URL while `state == "browser_required"` (Snapchat). */
  login_url?: string;
  /** User agent the WebView should present while signing in. */
  user_agent?: string;
  /** Cookie domains the WebView should harvest after sign-in. */
  cookie_domains?: string[];
}

export interface AccountLoginVerifyRequest {
  code?: string;
  password?: string;
  /** Snapchat: Cookie header string, cookie map/array, or a storage state. */
  cookies?: unknown;
  /** Snapchat: user agent of the browser that produced the cookies. */
  user_agent?: string;
  /** Snapchat: optional Playwright-style browser storage state. */
  storage_state?: Record<string, unknown>;
}

/** State of a QR sign-in from `POST|GET /accounts/{id}/login/qr`. */
export const ACCOUNT_LOGIN_QR_STATES = [
  "pending",
  "connected",
  "expired",
  "error",
] as const;

export type AccountLoginQrState = (typeof ACCOUNT_LOGIN_QR_STATES)[number];

/** `POST .../login/qr` response: the ticket URL the platform's app can scan. */
export interface AccountLoginQrStart {
  state: AccountLoginQrState;
  qr: string | null;
  /** Seconds the ticket stays valid; `null` when the server omits it. */
  expires_in: number | null;
}

/** `GET .../login/qr` response: poll this until it stops being `pending`. */
export interface AccountLoginQrStatus {
  state: AccountLoginQrState;
  detail: string | null;
}

export interface CreateAccountRequest {
  source: SourceId;
  display_name: string;
  credentials: Record<string, string>;
}

export interface UpdateAccountRequest {
  display_name?: string;
}

export interface PollOption {
  id: string;
  text: string;
}

export interface PollVote {
  option_id: string;
  voter_id: string;
  voter_name?: string | null;
  at: string;
}

export interface PollTotal {
  option_id: string;
  count: number;
}

/**
 * One person's ballot on a native poll. `id` is a network id (a WhatsApp JID),
 * not a ppipac user id; `name` may be missing when nothing knows the voter.
 * Anonymous polls carry these too, and the UI decides how to label them.
 */
export interface PollVoter {
  id: string;
  name?: string | null;
  options: string[];
}

export interface Poll {
  id: string;
  question: string;
  options: PollOption[];
  multiple: boolean;
  anonymous: boolean;
  expires_at: string | null;
  closed: boolean;
  native: boolean;
  /**
   * Native polls only: true when the tallies only cover ballots this instance
   * saw. Votes that arrived while the bridge was offline cannot be recovered,
   * so the counts are a lower bound, not the network's current total.
   */
  counts_partial?: boolean;
  votes?: PollVote[];
  /** Who voted for what, named when the bridge or server knows a name. */
  voters?: PollVoter[];
  totals?: PollTotal[];
}

export interface PollCreateRequest {
  question: string;
  options: string[];
  multiple: boolean;
  anonymous: boolean;
  expires_at?: string;
}

export interface ChatActionPatch {
  archived?: boolean;
  pinned?: boolean;
  muted?: boolean;
  notification_level?: import("@ppipac/contracts").NotificationLevel;
  starred?: boolean;
  labels?: string[];
}

export interface VoteRequest {
  option_ids: string[];
}

/** One reader of an outgoing group message (mobile `MessageRead`}). */
export interface MessageRead {
  /** Network id of the reader (`...@s.whatsapp.net` or `...@lid`). */
  remote_id: string;
  /** Resolved display name; never show the raw id. */
  name?: string | null;
  read_at: string;
}

/** Message additions. `kind` can be "poll" at runtime; the base union is old. */
export type BetaMessage = Message & {
  kind: Message["kind"] | "poll";
  poll?: Poll | null;
  thread_id?: string | null;
  thread_reply_count?: number | null;
  source?: ChatSource;
  account_id?: string | null;
  /** Network id when the server exposes it; absent on pending/dispatched rows. */
  remote_id?: string | null;
  /** Optional speech-to-text supplied by a bridge or the server. */
  transcript?: string | null;
  /** Disappearing-message / ephemeral metadata, when the source exposes it. */
  ephemeral?: boolean;
  expires_at?: string | null;
  /** Readers of an outgoing group message, newest last. */
  reads?: MessageRead[];
  pending_mentions?: string[];
  pending_mention_all?: boolean;
  pending_media_id?: string | null;
  /** Source group message id for a native private reply send. */
  private_reply_message_id?: string | null;
};

export type BetaMessageCreate = {
  client_id?: string;
  text?: string;
  media_ids?: string[];
  reply_to?: string;
  /** Source group message id; the server validates the DM peer client-side. */
  private_reply_message_id?: string;
  view_once?: boolean;
  thread_id?: string | null;
  poll?: PollCreateRequest;
  mentions?: string[];
  mention_all?: boolean;
};

export type BetaChat = Chat & {
  account_id?: string | null;
  pinned?: boolean | null;
  starred?: boolean | null;
  labels?: string[] | null;
};

/* -------------------------------------------------------------------------- */
/* Group administration                                                       */
/* -------------------------------------------------------------------------- */

export type GroupMemberAction = "promote" | "demote" | "remove";
export type GroupParticipantAction = "add" | GroupMemberAction;

export interface ChatGroupSettingsPatch {
  announcement?: boolean;
  locked?: boolean;
  approval_required?: boolean;
}

export interface ChatGroupState {
  remote_id: string;
  subject: string | null;
  description: string | null;
  announce: boolean;
  locked: boolean;
  approval_required: boolean;
  participants: ChatParticipant[];
  viewer_admin?: ChatParticipant["admin"];
}

export function chatFlags(chat: Chat): {
  pinned: boolean;
  starred: boolean;
  labels: string[];
} {
  const extra = chat as BetaChat;
  return {
    pinned: extra.pinned === true,
    starred: extra.starred === true,
    labels: Array.isArray(extra.labels)
      ? extra.labels.filter((label): label is string => typeof label === "string")
      : [],
  };
}

export type BetaReaction = Reaction & {
  sender_name?: string | null;
};

export function isSourceId(value: unknown): value is SourceId {
  return (
    typeof value === "string" &&
    (SOURCE_IDS as readonly string[]).includes(value)
  );
}

/**
 * Only HTTPS pages under snapchat.com are ever rendered as a sign-in link.
 * The server currently returns accounts.snapchat.com; the guard also protects
 * against a misconfigured or hostile server sending another URL.
 */
export function trustedSnapchatLoginUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host !== "snapchat.com" && !host.endsWith(".snapchat.com")) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

export function isChatSource(value: unknown): value is ChatSource {
  return value === "local" || isSourceId(value);
}

export function isAccountStatus(value: unknown): value is AccountStatus {
  return (
    typeof value === "string" &&
    (ACCOUNT_STATUSES as readonly string[]).includes(value)
  );
}

/**
 * Read the source from a chat without forcing old chats to be upgraded.
 *
 * Chats created before the multi-source model have no source. The server
 * labels server-local rooms `local`; everything else unknown is treated as the
 * legacy WhatsApp chat so it keeps working.
 */
export function chatSourceId(chat: Chat): ChatSource {
  const raw = (chat as BetaChat & { source?: unknown }).source;
  return isChatSource(raw) ? raw : "whatsapp";
}

export function chatAccountId(chat: Chat): string | null {
  const raw = (chat as BetaChat).account_id;
  return typeof raw === "string" && raw.trim() ? raw : null;
}

export function messageSource(message: Message): ChatSource | null {
  const raw = (message as BetaMessage).source;
  return isChatSource(raw) ? raw : null;
}

export function messageAccountId(message: Message): string | null {
  const raw = (message as BetaMessage).account_id;
  return typeof raw === "string" && raw.trim() ? raw : null;
}

export function messageThreadId(message: Message): string | null {
  const raw = (message as BetaMessage).thread_id;
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? trimmed : null;
}

export function messagePoll(message: Message): Poll | null {
  const poll = (message as BetaMessage).poll;
  return poll && typeof poll === "object" ? poll : null;
}

export function isMockAccount(account: BridgeAccount | null | undefined): boolean {
  if (!account) return false;
  if (account.mock === true) return true;
  const mode = account.mode?.toLowerCase().trim();
  return mode === "mock" || mode === "simulated" || mode === "simulation";
}

export function isPollMessage(message: Message): boolean {
  return messagePoll(message) !== null || (message.kind as string) === "poll";
}

/** Tolerate either `{ accounts }` or a bare array from an early server. */
export function unwrapAccounts(value: unknown): BridgeAccount[] | null {
  if (Array.isArray(value)) return value as BridgeAccount[];
  if (value && typeof value === "object" && Array.isArray((value as AccountsResponse).accounts)) {
    return (value as AccountsResponse).accounts;
  }
  return null;
}

export function unwrapSources(value: unknown): SourceDefinition[] | null {
  if (Array.isArray(value)) return value as SourceDefinition[];
  if (value && typeof value === "object" && Array.isArray((value as SourcesResponse).sources)) {
    return (value as SourcesResponse).sources;
  }
  return null;
}

export function unwrapAccount(value: unknown): BridgeAccount | null {
  if (!value || typeof value !== "object") return null;
  if (typeof (value as BridgeAccount).id === "string") {
    return value as BridgeAccount;
  }
  const nested = (value as { account?: unknown }).account;
  if (nested && typeof nested === "object" && typeof (nested as BridgeAccount).id === "string") {
    return nested as BridgeAccount;
  }
  return null;
}

export function unwrapMessage(value: unknown): BetaMessage | null {
  if (!value || typeof value !== "object") return null;
  if (typeof (value as BetaMessage).id === "string") {
    return value as BetaMessage;
  }
  const nested = (value as { message?: unknown }).message;
  if (nested && typeof nested === "object" && typeof (nested as BetaMessage).id === "string") {
    return nested as BetaMessage;
  }
  return null;
}

export function unwrapPoll(value: unknown): Poll | null {
  if (!value || typeof value !== "object") return null;
  if (Array.isArray((value as Poll).options)) return value as Poll;
  const nested = (value as { poll?: unknown }).poll;
  if (nested && typeof nested === "object" && Array.isArray((nested as Poll).options)) {
    return nested as Poll;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/* Account and group normalization                                            */
/* -------------------------------------------------------------------------- */

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/**
 * Defensive bridge account normalizer. Keeps the reconnecting state separate
 * from disconnected, preserves the monotonic sequence / updated_at used to
 * drop stale connection events, and tolerates camelCase early-server fields.
 */
export function normalizeAccount(input: unknown): BridgeAccount | null {
  const record = asRecord(input);
  if (!record) return null;
  const id = nonEmptyString(record.id);
  if (!id || !isSourceId(record.source)) return null;
  const source = record.source;
  const rawStatus = record.status;
  const status: AccountStatus = isAccountStatus(rawStatus)
    ? rawStatus
    : rawStatus === true
      ? "connected"
      : rawStatus === false
        ? "disconnected"
        : "disconnected";
  const now = new Date().toISOString();
  const capabilities =
    record.capabilities && typeof record.capabilities === "object"
      ? (record.capabilities as Partial<Capabilities>)
      : null;
  const sequence =
    typeof record.sequence === "number" && Number.isFinite(record.sequence)
      ? record.sequence
      : typeof record.seq === "number" && Number.isFinite(record.seq)
        ? record.seq
        : undefined;
  const displayName =
    nonEmptyString(record.display_name) ??
    nonEmptyString(record.displayName) ??
    nonEmptyString(record.remote_account_id) ??
    nonEmptyString(record.remoteAccountId) ??
    source;
  return {
    ...(record as unknown as BridgeAccount),
    id,
    source,
    display_name: displayName,
    remote_account_id:
      nonEmptyString(record.remote_account_id) ??
      nonEmptyString(record.remoteAccountId),
    status,
    last_error:
      nonEmptyString(record.last_error) ?? nonEmptyString(record.lastError),
    last_error_code:
      nonEmptyString(record.last_error_code) ??
      nonEmptyString(record.lastErrorCode),
    ...(sequence === undefined ? {} : { sequence }),
    capabilities,
    created_at:
      nonEmptyString(record.created_at) ?? nonEmptyString(record.createdAt) ?? now,
    updated_at:
      nonEmptyString(record.updated_at) ?? nonEmptyString(record.updatedAt) ?? now,
    mode: nonEmptyString(record.mode),
  };
}

function groupAdminValue(value: unknown): ChatParticipant["admin"] {
  return value === "admin" || value === "superadmin" ? value : null;
}

function normalizeGroupParticipants(value: unknown): ChatParticipant[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const row = asRecord(entry);
    const id = nonEmptyString(row?.id);
    if (!row || !id) return [];
    return [
      {
        id,
        name: nonEmptyString(row.name),
        phone_number: nonEmptyString(row.phone_number),
        admin: groupAdminValue(row.admin),
      } satisfies ChatParticipant,
    ];
  });
}

/**
 * Normalize either the flat `GET /chats/{id}/group` response or the
 * `{ chat, group }` envelope returned by group mutations.
 */
export function normalizeChatGroupState(input: unknown): ChatGroupState | null {
  const outer = asRecord(input);
  if (!outer) return null;
  const source = asRecord(outer.group) ?? outer;
  return {
    remote_id: nonEmptyString(source.remote_id) ?? "",
    subject: nonEmptyString(source.subject),
    description: nonEmptyString(source.description),
    announce: source.announce === true,
    locked: source.locked === true,
    approval_required: source.approval_required === true,
    participants: normalizeGroupParticipants(source.participants),
    viewer_admin: groupAdminValue(source.viewer_admin),
  };
}

/* -------------------------------------------------------------------------- */
/* Missing media placeholders (parity with mobile lib/beta.ts)                */
/* -------------------------------------------------------------------------- */

const MEDIA_PLACEHOLDER_KIND_LABELS: Record<string, TranslationKey> = {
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

/**
 * True when a view-once row is really an unavailable stub that must render the
 * neutral "View-once media" card instead of a generic system notice.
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
  const raw = asRecord(message.raw_metadata) ?? {};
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
  return message.kind !== "system";
}

export interface MediaUnavailableText {
  title: string;
  detail: string;
  /** The withheld item may be photo or video; draw a neutral icon. */
  genericViewOnce?: boolean;
}

/**
 * What the placeholder for an unarchived media message says. Mirrors the
 * mobile helper so `raw_metadata.media_unavailable_reason` is not collapsed
 * into one generic line.
 */
export function mediaUnavailableText(
  kind: string,
  rawMetadata: Record<string, unknown> | null | undefined,
  options: { viewOnce?: boolean; locale?: Locale } = {},
): MediaUnavailableText | null {
  const raw = rawMetadata ?? {};
  const locale = options.locale ?? "en";
  const t = (key: TranslationKey, params?: Record<string, string | number>) =>
    translate(locale, key, params);
  const rawReason =
    typeof raw.media_unavailable_reason === "string"
      ? raw.media_unavailable_reason
      : null;
  const parsed = rawReason === null ? null : parseMediaReason(rawReason);
  const contentType =
    typeof raw.content_type === "string"
      ? raw.content_type.trim().toLowerCase()
      : "";
  const kindLabelKey = MEDIA_PLACEHOLDER_KIND_LABELS[kind];
  const viewOnceMessage = options.viewOnce === true;
  const viewOnceUnavailable =
    parsed?.reason === "view_once_unavailable" ||
    contentType === "view_once_unavailable" ||
    (viewOnceMessage && (parsed === null || kindLabelKey === undefined));
  if (kindLabelKey === undefined && !viewOnceUnavailable) return null;
  if (viewOnceUnavailable) {
    return {
      title: t("beta.mediaUnavailableTitle", {
        label: t("format.viewOnceGeneric"),
      }),
      detail: t("media.viewOnceOpenFailed"),
      genericViewOnce: true,
    };
  }
  if (kindLabelKey === undefined) return null;
  const label = t(kindLabelKey);
  const rawSize =
    typeof raw.media_unavailable_size === "number"
      ? raw.media_unavailable_size
      : null;
  const size = rawSize === null ? null : formatMediaSize(rawSize);
  const subject = size === null ? label : `${label} (${size})`;
  if (parsed === null) {
    return {
      title: t("beta.mediaUnavailableTitle", { label }),
      detail: t("beta.mediaUnavailableDetail"),
    };
  }
  const { reason, status } = parsed;
  switch (reason) {
    case "history_skipped":
      return { title: subject, detail: t("beta.mediaHistorySkipped") };
    case "upload_failed":
      if (status === 413) {
        return { title: subject, detail: t("beta.mediaTooLarge") };
      }
      if (status === 423) {
        return { title: subject, detail: t("beta.mediaVaultLocked") };
      }
      return {
        title: subject,
        detail:
          status === null
            ? t("beta.mediaRejected")
            : t("beta.mediaRejectedStatus", { status }),
      };
    case "fetch_failed":
      if (status === 403 || status === 404 || status === 410) {
        return { title: subject, detail: t("beta.mediaExpired") };
      }
      return { title: subject, detail: t("beta.mediaNotProvided") };
    case "no_media_url":
    case "no_media_key":
      return { title: subject, detail: t("beta.mediaNotProvided") };
    case "unreadable":
      return { title: subject, detail: t("beta.mediaUnreadable") };
    default:
      return { title: subject, detail: t("beta.mediaUnavailableDetail") };
  }
}

/* -------------------------------------------------------------------------- */
/* Delivery and dispatch-uncertain helpers                                    */
/* -------------------------------------------------------------------------- */

/** sent/delivered/read are settled delivery states for outgoing rows. */
export function isSettledDeliveryStatus(status: Message["status"]): boolean {
  return status === "sent" || status === "delivered" || status === "read";
}

/**
 * Whether an outgoing row is explicitly marked dispatch-uncertain by the
 * server (`dispatch_uncertain: true`), including the raw_metadata/send_error
 * aliases older payloads used. Keep the outbox entry queued and retry the same
 * `client_id`.
 */
export function isDispatchUncertain(
  message: Pick<Message, "dispatch_uncertain" | "raw_metadata">,
): boolean {
  if (message.dispatch_uncertain === true) return true;
  const raw = asRecord(message.raw_metadata);
  if (!raw) return false;
  if (raw.dispatch_uncertain === true) return true;
  const sendError = asRecord(raw.send_error);
  return sendError?.dispatch_uncertain === true;
}
