import { createHash, randomBytes } from "node:crypto";

import makeWASocket, {
  BufferJSON,
  delay,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getContentType,
  getKeyAuthor,
  getMessageSecret,
  initAuthCreds,
  isJidGroup,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  proto,
  type AnyMessageContent,
  type AuthenticationCreds,
  type AuthenticationState,
  type Chat,
  type ConnectionState,
  type Contact,
  type GroupMetadata,
  type MessageUserReceiptUpdate,
  type MiscMessageGenerationOptions,
  type SignalDataTypeMap,
  type SignalDataSet,
  type SignalKeyStore,
  type SocketConfig,
  type WACallEvent,
  type WAMessage,
  type WAMessageKey,
  type WAMessageUpdate,
  type WASocket,
} from "baileys";

import type { LoggerLike } from "../events.js";
import {
  BadRequestError,
  BridgeUnavailableError,
  ForbiddenError,
  InvalidRequestError,
  NotFoundError,
  PollSecretUnavailableError,
  PollTooOldError,
  RateLimitedError,
  UnauthorizedError,
  UnsupportedCapabilityError,
  safeErrorMessage,
} from "../errors.js";
import { SlidingWindowRateLimiter } from "../rate-limit.js";
import { SendIdempotency } from "../send-idempotency.js";
import {
  storedPlatformIsBusiness,
  storedPlatformLooksAndroid,
  storedPlatformLooksWeb,
  whatsAppBrowserTuple,
} from "./browser.js";
import {
  applyDecryptedBallot,
  normalizePollInput,
  emptyPoll,
  optionIdsFromHashes,
  pollWithBallots,
  withCountsPartial,
  withKnownOptionIds,
  withVoterNames,
} from "../polls.js";
import { chunk } from "../validation.js";
import type {
  BridgeEventPayload,
  BridgeMessage,
  BridgePoll,
  CallEventData,
  ChatEventData,
  ContactEventData,
  DeleteRequest,
  DirectChatRequest,
  DirectChatResult,
  DirectoryContact,
  EditRequest,
  GroupDescriptionRequest,
  GroupEventData,
  GroupLeaveRequest,
  GroupParticipantData,
  GroupParticipantsRequest,
  GroupSettingsRequest,
  GroupSubjectRequest,
  KnownContactNameState,
  MediaRef,
  MessageEventData,
  MuteRequest,
  MuteResult,
  NewsletterEventData,
  PinRequest,
  PollCloseRequest,
  QrEventData,
  ReactRequest,
  ReadRequest,
  SendRequest,
  SendResult,
  TypingRequest,
  VoteRequest,
  WhatsAppStatus,
} from "../types.js";
import type {
  AdapterCallbacks,
  RefreshPairingOptions,
  SessionContext,
  StartSessionOptions,
  WhatsAppAdapter,
  WhatsAppSession,
} from "./adapter.js";
import { fetchOutgoingMedia, uploadIncomingMedia } from "./media.js";
import {
  BackfillStateStore,
  runMediaBackfill,
  type BackfillCursor,
  type BackfillOutcome,
  type BackfillReport,
  type BackfillSummary,
  type BackfillTarget,
} from "./media-backfill.js";
import {
  MediaFailureError,
  classifyMediaFailure,
  describeMediaFailure,
  isRetriableMediaFailure,
  mediaSource,
  type MediaFailure,
} from "./media-failure.js";
import { muteEndTimestamp, planMute } from "./mute.js";
import {
  PAIRING_CODE_TTL_MS,
  digitsOnlyPhone,
  effectivePairingState,
  idlePairingState,
  pairingCloseOutcome,
  pairingCodeExpired,
  pairingHandshakeTimeout,
  pairingRequestFailure,
  type PairingState,
} from "./pairing.js";
import {
  PROFILE_PICTURE_TIMEOUT_MS,
  normalizeProfilePictureUrl,
  profilePictureError,
  withProfilePictureTimeout,
} from "./profile-picture.js";
import {
  derivePollStateKey,
  pollStateFilePath,
  mergePollStates,
  PollStateFileStore,
  parsePersistedPollState,
  serializePollState,
  type PollSessionState,
} from "./poll-state.js";
import {
  buildPollVoteMessage,
  decryptHistoryVotes,
  openPollVote,
} from "./poll-vote.js";
import {
  callEvent,
  chatExtras,
  contactEvent,
  groupEvent,
  groupParticipant,
  reactionEvent,
  receiptEntryFromBaileys,
  receiptEvent,
  receiptEvents,
  type ReceiptEntry,
} from "./extras.js";
import {
  canonicalUserId,
  chatKindFromJid,
  chatTitleFallback,
  detectViewOnce,
  extractEphemeralInfo,
  extractMediaInfo,
  extractMessageAssociation,
  extractPinInfo,
  extractPoll,
  extractPollSecret,
  extractPollUpdate,
  extractPollVoteHashes,
  extractProtocolInfo,
  extractQuotedSnapshot,
  extractReplyTo,
  extractText,
  isLidJid,
  isMediaDualUploadChild,
  isNewsletterJid,
  isReactionContent,
  isStatusBroadcast,
  isUnavailableViewOnceStub,
  isWhatsAppPlaceholder,
  lidLookupJid,
  mapMessageStatus,
  mapReceiptStatus,
  messageKindFromContent,
  normalizeContent,
  normalizeUserJid,
  nowRfc3339,
  pnJidFromPhone,
  resolveChatId,
  resolveChatIdForKey,
  resolveMessageSender,
  timestampToMs,
  timestampToRfc3339,
  toE164,
  validContactName,
  type ExtractedPinInfo,
  type LidResolver,
  type ResolvedChatId,
  type SelfIdentity,
} from "./normalize.js";
import {
  VIEW_ONCE_PLACEHOLDER_TEXT,
  buildCrossChatContextInfo,
  buildQuotedMessagePayload,
  normalizeQuoteJid,
  normalizeQuoteParticipant,
  normalizeQuoteStanzaId,
  normalizeReplySnapshot,
  readRequestReplyContext,
  type NormalizedReplySnapshot,
} from "./quote-context.js";

const QR_TTL_MS = 60_000;
const MESSAGE_CACHE_LIMIT = 2_000;
const SEEN_PIN_EVENTS_LIMIT = 2_000;
const DEFAULT_PIN_DURATION_SECONDS = 604800;

/**
 * App-state collections that carry the address book (`contactAction`). A
 * decryption failure here leaves the bridge with push names only; recover by
 * clearing that collection's sync version and asking for a fresh snapshot.
 */
const CONTACT_APP_STATE_COLLECTIONS: readonly string[] = ["critical_unblock_low"];
const APP_STATE_RECOVERY_BASE_MS = 2_000;
const APP_STATE_RECOVERY_MAX_MS = 60_000;
const APP_STATE_RECOVERY_MAX_ATTEMPTS = 5;

function contactNamePriority(source: string | undefined): number {
  switch (source) {
    case "saved":
      return 4;
    case "verified":
      return 3;
    case "notify":
      return 2;
    default:
      return 0;
  }
}

function appStateFailureReason(error: unknown): string {
  if (error === null || error === undefined) return "";
  if (typeof error === "string") return error;
  if (typeof error === "object") {
    const record = error as {
      message?: unknown;
      name?: unknown;
      data?: { isMissingKey?: unknown };
    };
    if (record.data?.isMissingKey === true) return "missing app-state sync key";
    const parts = [record.name, record.message]
      .filter((part): part is string => typeof part === "string" && part !== "")
      .join(": ");
    return parts;
  }
  return String(error);
}

function shouldRecoverContactAppState(
  collection: string,
  reason: string,
): boolean {
  if (!CONTACT_APP_STATE_COLLECTIONS.includes(collection)) return false;
  return /decrypt|AppStateProcessingError|LTHash|app.?state|sync key|missing/i.test(
    reason,
  );
}

/** Pure classifier used by the recovery tests. */
export function isContactAppStateFailure(
  collection: string,
  reason: string,
): boolean {
  return shouldRecoverContactAppState(collection, reason);
}

/**
 * Poll creation message fields that can carry `hideParticipantName`.
 *
 * Baileys' own `poll` helper never sets that field (it sends the proto default,
 * i.e. a public poll). We patch it onto the outgoing message ourselves for the
 * explicit-anonymous case; see `withHiddenPollParticipants`.
 */
const POLL_CREATION_KEYS = [
  "pollCreationMessage",
  "pollCreationMessageV2",
  "pollCreationMessageV3",
  "pollCreationMessageV5",
  "pollCreationMessageV6",
] as const;

/** Mark every poll creation body in `message` as hiding participant names. */
export function withHiddenPollParticipants(
  message: proto.IMessage,
): proto.IMessage {
  let next: proto.IMessage | null = null;
  for (const key of POLL_CREATION_KEYS) {
    const body = message[key];
    if (body === undefined || body === null) continue;
    next ??= { ...message };
    next[key] = { ...body, hideParticipantName: true };
  }
  return next ?? message;
}
const POLL_STATE_LIMIT = 1_000;
/**
 * Bucket in the auth key-value store that keeps poll state across restarts.
 * The store is the same opaque JSON blob the WhatsApp credentials live in, so
 * no new file or endpoint is needed.
 */
const POLL_STATE_BUCKET = "ppipac:poll-state";
/**
 * Polls kept in the persisted bucket. The credentials blob is capped at 2 MiB
 * by the server, so the durable copy is deliberately smaller than the
 * in-memory cache; the oldest poll simply falls back to `PollTooOldError`.
 */
const POLL_PERSIST_LIMIT = 100;
/**
 * Byte budget for the persisted poll bucket. The credentials blob is capped at
 * 2 MiB by the server and JSON-encoded, so a count limit alone cannot bound it:
 * a busy poll with hundreds of ballots serializes to tens of kilobytes, and
 * once the blob crosses the cap every `saveCreds` fails and a restart falls
 * back to stale Signal keys. 192 KiB leaves the keys the bulk of the blob.
 */
export const POLL_PERSIST_MAX_BYTES = 192 * 1024;
/** Media whose first upload failed; retried while the bridge stays connected. */
const PENDING_MEDIA_LIMIT = 24;
const PENDING_MEDIA_RETRY_MS = 20_000;
const PENDING_MEDIA_MAX_ATTEMPTS = 30;
/** How long the phone may take to answer a media retry / placeholder resend. */
const MEDIA_REFRESH_TIMEOUT_MS = 20_000;
const BACKFILL_MESSAGE_TIMEOUT_MS = 15_000;
/** One automatic backfill pass never runs longer than this. */
const BACKFILL_MAX_DURATION_MS = 15 * 60_000;
const BACKFILL_PAGE_SIZE = 10;
/** Log a running media summary every N archive attempts. */
const MEDIA_SUMMARY_EVERY = 25;

interface MediaStats {
  downloaded: number;
  recovered: number;
  skippedHistory: number;
  failed: number;
  /** Reason → count, so a "no file" complaint can name the cause. */
  reasons: Map<string, number>;
}

interface BackfillWaiter {
  resolve(outcome: BackfillOutcome): void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingMedia {
  message: WAMessage;
  chatId: string;
  messageId: string;
  mediaInfo: NonNullable<ReturnType<typeof extractMediaInfo>>;
  viewOnce: boolean;
  attempts: number;
  nextAttemptAt: number;
}

interface SerializedAuthState {
  creds: AuthenticationCreds;
  keys: Record<string, Record<string, unknown>>;
}

type PendingPollBallot =
  | { kind: "hashes"; voterJid: string; hashes: string[] }
  | {
      kind: "encrypted";
      message: WAMessage;
      update: NonNullable<ReturnType<typeof extractPollUpdate>>;
    };

class MemoryKeyStore implements SignalKeyStore {
  constructor(
    private data: Record<string, Record<string, unknown>>,
    private readonly onChange: () => void,
  ) {}

  async get<T extends keyof SignalDataTypeMap>(
    type: T,
    ids: string[],
  ): Promise<{ [id: string]: SignalDataTypeMap[T] }> {
    const bucket = this.data[type] ?? {};
    const result: Record<string, unknown> = {};
    for (const id of ids) {
      if (Object.prototype.hasOwnProperty.call(bucket, id)) {
        result[id] = bucket[id];
      }
    }
    return result as { [id: string]: SignalDataTypeMap[T] };
  }

  async set(data: SignalDataSet): Promise<void> {
    for (const type of Object.keys(data) as Array<keyof SignalDataTypeMap>) {
      const entries = data[type];
      if (entries === undefined) continue;
      let bucket = this.data[type];
      if (bucket === undefined) {
        bucket = {};
        this.data[type] = bucket;
      }
      for (const [id, value] of Object.entries(entries)) {
        if (value === null || value === undefined) {
          delete bucket[id];
        } else {
          bucket[id] = value;
        }
      }
    }
    this.onChange();
  }

  async clear(): Promise<void> {
    this.data = {};
    this.onChange();
  }

  snapshot(): Record<string, Record<string, unknown>> {
    return this.data;
  }

  /** Read a non-Signal bucket (poll state) kept in the same persisted blob. */
  readState(name: string): unknown {
    return this.data[name];
  }

  /** Write or delete a non-Signal bucket and schedule a credentials save. */
  writeState(name: string, value: unknown | null): void {
    if (value === null || value === undefined) {
      delete this.data[name];
    } else {
      this.data[name] = value as Record<string, unknown>;
    }
    this.onChange();
  }
}

export class BaileysWhatsAppAdapter implements WhatsAppAdapter {
  readonly name = "baileys";

  createSession(context: SessionContext): WhatsAppSession {
    return new BaileysSession(context);
  }
}

export { BaileysWhatsAppAdapter as BaileysAdapter };

interface DirectoryCacheEntry {
  remote_id: string;
  title: string;
  /** Source priority of `title`; a lower-priority update cannot overwrite it. */
  title_priority?: number;
  username?: string;
  phone?: string;
  avatar_url?: string;
  lastActivityMs: number;
  existingChat: boolean;
}

function directoryContact(entry: DirectoryCacheEntry): DirectoryContact {
  return {
    remote_id: entry.remote_id,
    user_id: entry.remote_id,
    title: entry.title,
    ...(entry.username === undefined ? {} : { username: entry.username }),
    ...(entry.phone === undefined ? {} : { phone: entry.phone }),
    ...(entry.avatar_url === undefined ? {} : { avatar_url: entry.avatar_url }),
    ...(entry.existingChat ? { existing_chat: true } : {}),
  };
}

/** Normalize a contact/chat id into a valid direct WhatsApp JID or null. */
function sanitizeDirectoryId(raw: string): string | null {
  const trimmed = raw.trim();
  const at = trimmed.indexOf("@");
  if (at < 0) return null;
  const userRaw = trimmed.slice(0, at).split(":")[0] ?? "";
  const user = userRaw.startsWith("+") ? userRaw.slice(1) : userRaw;
  let domain = trimmed.slice(at + 1).toLowerCase();
  if (domain === "c.us") domain = "s.whatsapp.net";
  if (
    !["s.whatsapp.net", "lid", "hosted.lid", "hosted"].includes(domain) ||
    !/^\d+$/.test(user) ||
    user.length > 32
  ) {
    return null;
  }
  return `${user}@${domain}`;
}

function foldSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function isFallbackTitle(title: string, remoteId: string): boolean {
  const normalizedTitle = title.trim().toLowerCase();
  const id = normalizeUserJid(remoteId);
  const lidUser = id.split("@")[0]?.split(":")[0]?.toLowerCase() ?? "";
  return (
    normalizedTitle === id.toLowerCase() ||
    normalizedTitle === (toE164(id) ?? "").toLowerCase() ||
    (lidUser !== "" && normalizedTitle === lidUser)
  );
}

function parseDirectRemoteId(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  if (trimmed.includes("@")) {
    const lower = trimmed.toLowerCase();
    const normalized = lower.endsWith("@c.us")
      ? `${trimmed.slice(0, -"@c.us".length)}@c.us`
      : trimmed;
    return sanitizeDirectoryId(normalized);
  }
  if (!/^[+\d\s().-]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return `${digits}@s.whatsapp.net`;
}

class BaileysSession implements WhatsAppSession {
  private readonly logger: LoggerLike;
  private readonly contactNames = new Map<string, string>();
  private readonly contactNamePriorities = new Map<string, number>();
  /** Known name sources per contact id/twin; saved names never downgrade. */
  private readonly contactNameStates = new Map<
    string,
    KnownContactNameState
  >();
  private pendingAppStateRecovery = new Map<
    string,
    { reason: string; failedVersion?: number; attempts: number }
  >();
  private appStateRecoveryTimer: ReturnType<typeof setTimeout> | null = null;
  private appStateRecoveryBusy = false;
  private readonly chatTitles = new Map<string, string>();
  private readonly groupSubjects = new Map<string, string>();
  /**
   * Cached direct-chat directory. Keyed by canonical remote id; every entry
   * is a person (groups, broadcasts and channels are never added). Filled
   * from contacts events, chats events and history sync. The WhatsApp socket
   * no longer keeps a contact store in Baileys v7, so the bridge owns this
   * bounded view of who the user can message.
   */
  private readonly directory = new Map<string, DirectoryCacheEntry>();
  /** Alternate spellings (LID twin / phone) -> canonical directory key. */
  private readonly directoryAliases = new Map<string, string>();
  /** Direct phone lookups hit WhatsApp's USync endpoint; keep them bounded. */
  private readonly lookupLimiter = new SlidingWindowRateLimiter({
    limit: 10,
    windowMs: 60_000,
  });
  /** Group JIDs we are currently asking WhatsApp about, so one fetch per group. */
  private readonly groupSubjectRequests = new Set<string>();
  private readonly messageCache = new Map<string, WAMessage>();
  /** Pin addon message ids already emitted, so redelivery does not duplicate. */
  private readonly seenPinEvents = new Set<string>();
  private readonly sendIdempotency = new SendIdempotency();
  private readonly polls = new Map<string, PollSessionState>();
  private pollFileStore: PollStateFileStore | null = null;
  private pollStateKey: Uint8Array | null = null;
  private pollFileTimer: ReturnType<typeof setTimeout> | null = null;
  private pollFileDirty = false;
  private pollFileRetryDelayMs = 0;
  /** Ballots that arrived before their poll creation message was known. */
  private readonly pendingPollBallots = new Map<string, PendingPollBallot[]>();
  /** Poll ids we already asked WhatsApp to resend from history. */
  private readonly pollHistoryRequests = new Map<string, number>();
  /**
   * Message secrets of polls sent with explicit `anonymous: true`. Baileys'
   * poll helper cannot emit `hideParticipantName`, so `patchMessageBeforeSending`
   * looks the outgoing poll up by its unique secret and adds the field. The
   * secret is removed as soon as the send settles.
   */
  private readonly anonymousPollSecrets = new Set<string>();
  /**
   * Media that could not be uploaded at first (usually because the vault was
   * locked). The message itself is already on the server, so a successful
   * retry only needs to attach the media and broadcast an update.
   */
  private readonly pendingMedia = new Map<string, PendingMedia>();
  private mediaRetryTimer: ReturnType<typeof setInterval> | null = null;
  private mediaRetryBusy = false;
  /** Running counters for the media archive, summarized in the log. */
  private readonly mediaStats: MediaStats = {
    downloaded: 0,
    recovered: 0,
    skippedHistory: 0,
    failed: 0,
    reasons: new Map(),
  };
  /** Backfill requests waiting for the phone to resend a message. */
  private readonly backfillWaiters = new Map<string, BackfillWaiter>();
  private backfillStore: BackfillStateStore | null = null;
  private backfillRunning = false;
  private backfillAborted = false;

  private sock: WASocket | null = null;
  private authState: AuthenticationState | null = null;
  private keyStore: MemoryKeyStore | null = null;
  /**
   * Ballots decrypted from the history batch currently being imported, keyed
   * by poll message id. Set only for the duration of `handleHistory`, because a
   * history batch is the one place where votes arrive without Baileys having
   * decrypted them already.
   */
  private historyBallots: Map<string, Map<string, string[]>> | null = null;
  private statusValue: WhatsAppStatus = {
    state: "disconnected",
    connected: false,
    phone_number: null,
    last_error: null,
    last_error_code: null,
    updated_at: nowRfc3339(),
  };
  private manualStop = false;
  /** Monotonic status sequence so the server can discard out-of-order events. */
  private statusSequence = 0;
  /** Phone number waiting for a pairing code; cleared on connect/close. */
  private pairingPhone: string | null = null;
  private pairingRequested = false;
  private pairingTimer: ReturnType<typeof setTimeout> | null = null;
  private pairingExpiryTimer: ReturnType<typeof setTimeout> | null = null;
  private pairingStateValue: PairingState = idlePairingState();
  private disposed = false;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private saveFailures = 0;

  constructor(private readonly context: SessionContext) {
    this.logger =
      context.logger.child?.({ module: "baileys" }) ?? context.logger;
    // Losing history media is invisible until a bubble renders empty, so say it
    // out loud at startup instead of dropping every file quietly.
    if (!context.config.downloadHistoryMedia) {
      this.logger.warn(
        { env: "DOWNLOAD_HISTORY_MEDIA" },
        "history media download is disabled: images, videos and documents from history sync will have no file; set DOWNLOAD_HISTORY_MEDIA=1 to archive them",
      );
    } else {
      this.logger.info(
        { env: "DOWNLOAD_HISTORY_MEDIA" },
        "history media download is enabled",
      );
    }
  }

  status(): WhatsAppStatus {
    return { ...this.statusValue };
  }

  pairingState(): PairingState {
    return effectivePairingState({ ...this.pairingStateValue });
  }

  private isRegisteredCreds(): boolean {
    return (
      this.authState?.creds.registered === true ||
      this.authState?.creds.account !== undefined
    );
  }

  private canRefreshPairing(): boolean {
    const phone =
      digitsOnlyPhone(this.pairingPhone) ??
      digitsOnlyPhone(this.pairingStateValue.phone_number);
    return this.sock !== null && !this.isRegisteredCreds() && phone !== null;
  }

  private updatePairingState(next: PairingState): void {
    this.pairingStateValue = { ...next };
    try {
      this.context.callbacks.onPairingState?.({ ...next });
    } catch (error) {
      this.logger.debug(
        { error: safeErrorMessage(error) },
        "failed to emit pairing state",
      );
    }
  }

  private clearPairingExpiryTimer(): void {
    if (this.pairingExpiryTimer === null) return;
    clearTimeout(this.pairingExpiryTimer);
    this.pairingExpiryTimer = null;
  }

  private schedulePairingExpiry(expiresAt: string): void {
    this.clearPairingExpiryTimer();
    const expiresMs = Date.parse(expiresAt);
    const delayMs = Number.isFinite(expiresMs)
      ? Math.max(0, expiresMs - Date.now())
      : PAIRING_CODE_TTL_MS;
    const timer = setTimeout(() => {
      if (this.pairingExpiryTimer === timer) this.pairingExpiryTimer = null;
      const current = this.pairingStateValue;
      if (current.phase !== "code_ready" || current.expires_at !== expiresAt) {
        return;
      }
      const failure = pairingCodeExpired();
      this.updatePairingState({
        ...current,
        phase: "expired",
        code: null,
        last_error: failure.message,
        last_error_code: failure.code,
        can_refresh: this.canRefreshPairing(),
        updated_at: nowRfc3339(),
      });
      if (!this.manualStop && this.sock !== null) {
        this.setStatus({
          state: "pairing",
          last_error: failure.message,
          last_error_code: failure.code,
        });
      }
    }, delayMs);
    timer.unref?.();
    this.pairingExpiryTimer = timer;
  }

  async refreshPairing(
    options: RefreshPairingOptions = {},
  ): Promise<PairingState> {
    if (this.sock === null) {
      throw new BridgeUnavailableError(
        "WhatsApp pairing socket is not active",
        503,
      );
    }
    if (this.isRegisteredCreds()) {
      throw new BadRequestError(
        "This WhatsApp account is already linked. Unlink it or request replacement pairing to link a new phone.",
      );
    }
    const phone =
      digitsOnlyPhone(options.phoneNumber) ??
      digitsOnlyPhone(this.pairingPhone) ??
      digitsOnlyPhone(this.pairingStateValue.phone_number);
    if (phone === null) {
      throw new BadRequestError(
        "no phone number is waiting for a pairing code",
      );
    }
    this.pairingPhone = phone;
    this.pairingRequested = true;
    this.clearPairingTimer();
    await this.issuePairingCode(phone, true);
    return this.pairingState();
  }

  async start(options: StartSessionOptions = {}): Promise<void> {
    if (this.sock !== null) return;
    this.manualStop = false;
    this.clearPairingTimer();
    this.clearPairingExpiryTimer();
    this.pairingPhone = null;
    this.pairingRequested = false;
    this.updatePairingState(idlePairingState());
    let auth = await this.ensureAuthState();
    if (this.sock !== null) return;

    const storedRegistered =
      auth.creds.registered || auth.creds.account !== undefined;
    if (storedRegistered && options.replace === true) {
      // Explicit user pairing action (QR refresh or phone-number link): the
      // old linked identity cannot issue a pairing code/QR, so drop it and
      // start from a fresh unregistered identity. Automatic reconnects never
      // pass `replace`.
      this.logger.info(
        { explicitPhonePairing: options.phoneNumber !== undefined },
        "replacing existing WhatsApp credentials for a fresh pairing",
      );
      await this.wipeCreds();
      auth = await this.ensureAuthState();
      if (this.sock !== null) return;
    } else if (storedRegistered && options.phoneNumber !== undefined) {
      throw new BadRequestError(
        "This WhatsApp account is already linked. Unlink it or request replacement pairing to link a new phone.",
      );
    }

    const registered =
      auth.creds.registered || auth.creds.account !== undefined;
    const version = await fetchLatestBaileysVersion()
      .then((result) => result.version)
      .catch(() => undefined);
    const { whatsappBrowser, whatsappAndroidVersion, whatsappDeviceName } =
      this.context.config;
    const browser = whatsAppBrowserTuple(
      whatsappBrowser,
      whatsappAndroidVersion,
      whatsappDeviceName,
    );
    if (whatsappBrowser === "android") {
      this.logger.warn(
        {
          env: "WA_BROWSER",
          androidVersion: whatsappAndroidVersion,
          deviceName: whatsappDeviceName,
        },
        "pairing as an experimental Android companion: view-once media may be delivered, but WhatsApp Business accounts reject this identity and an already-paired session keeps its old identity until it is unlinked and paired again",
      );
    }
    this.logStoredBrowserHint(auth.creds);

    const sock = makeWASocket({
      auth,
      printQRInTerminal: false,
      // Companion identity: Web Chrome by default; the experimental Android
      // companion (`WA_BROWSER=android`) is the only identity that still
      // receives view-once media. Built in `whatsapp/browser.ts`; the service
      // Baileys patch keeps pairing-code `companion_platform_id` at Chrome (1)
      // while presenting the Android (`WA_DEVICE_NAME`) display label.
      browser,
      syncFullHistory: true,
      markOnlineOnConnect: false,
      generateHighQualityLinkPreview: false,
      ...(version === undefined ? {} : { version }),
      logger: this.socketLogger() as unknown as SocketConfig["logger"],
      patchMessageBeforeSending: (message: proto.IMessage) =>
        this.patchOutgoingPoll(message),
      getMessage: async (key: WAMessageKey) => {
        if (key.id === undefined || key.id === null) return undefined;
        // A poll creation message can fall out of the message cache long
        // before its poll stops accepting votes. The bridge still holds the
        // poll's secret, which is all Baileys' addon decryptor reads from the
        // parent, so hand it a stand-in instead of failing the vote.
        const poll = this.polls.get(key.id);
        const secret =
          poll?.encKey ??
          (key.id === undefined || key.id === null
            ? null
            : this.storedPollSecret(key.id)) ??
          null;
        const cached = this.messageCache.get(key.id);
        if (cached !== undefined) {
          const message = cached.message;
          // A cached parent without its secret must not hide the one the
          // bridge already holds: merge it in instead of returning as-is.
          if (secret === null || getMessageSecret(message) !== undefined) {
            return message ?? undefined;
          }
          return {
            ...(message ?? {}),
            messageContextInfo: {
              ...(message?.messageContextInfo ?? {}),
              messageSecret: secret,
            },
          };
        }
        if (secret === null) return undefined;
        return { messageContextInfo: { messageSecret: secret } };
      },
      // No `cachedGroupMetadata` here on purpose. Baileys treats the answer as
      // authoritative: whenever the callback returns metadata with a
      // `participants` array, `relayMessage` skips `groupMetadata(jid)` and
      // encrypts the group message only for the devices it was handed
      // (`lib/Socket/messages-send.js`, the `isGroupOrStatus` branch). This
      // bridge caches group *subjects* for the inbox, not participant devices,
      // so answering with `participants: []` made every group send skip both
      // the sender-key distribution nodes and the per-device `<participants>`
      // list: the stanza carried a lone `<enc type="skmsg">` that nobody —
      // members, and even our own phone — could decrypt, which is exactly the
      // "Waiting for this message" placeholder. Without the callback Baileys
      // fetches real metadata (one IQ per group send) and distributes the SKDM.
    });

    this.sock = sock;
    this.attach(sock);
    // A linked account reconnecting is not a pairing attempt; only an
    // unregistered identity is waiting for a QR or pairing code.
    this.setStatus({
      state: registered ? "reconnecting" : "pairing",
      last_error: registered ? undefined : null,
    });

    // An unregistered device normally waits for a QR. Keep the number instead:
    // Baileys can only send a pairing request once the handshake is done, and
    // the first `qr` update is the earliest guaranteed sign of that. Calling
    // `requestPairingCode` right after `makeWASocket` fails with
    // "Connection Closed" on a server uplink.
    this.pairingPhone =
      registered
        ? null
        : (options.phoneNumber?.replace(/\D/g, "") ?? "");
    this.pairingRequested = false;
    if (this.pairingPhone === "") this.pairingPhone = null;

    if (this.pairingPhone !== null) {
      this.updatePairingState({
        ...idlePairingState(),
        phase: "handshake",
        phone_number:
          toE164(this.pairingPhone) ?? this.pairingPhone,
        can_refresh: false,
      });
    } else if (!registered) {
      this.updatePairingState({
        ...idlePairingState(),
        phase: "handshake",
        can_refresh: false,
      });
    }

    // If the handshake never reaches the QR stage, say so instead of leaving
    // the screen on "Preparing code…" forever.
    if (this.pairingPhone !== null) {
      const phone = this.pairingPhone;
      this.pairingTimer = setTimeout(() => {
        this.pairingTimer = null;
        if (this.sock !== sock || this.pairingRequested) return;
        const failure = pairingHandshakeTimeout();
        this.updatePairingState({
          ...idlePairingState(),
          phase: "failed",
          phone_number: toE164(phone) ?? phone,
          last_error: failure.message,
          last_error_code: failure.code,
          can_refresh: this.canRefreshPairing(),
        });
        this.setStatus({
          state: "pairing",
          last_error: failure.message,
          last_error_code: failure.code,
        });
      }, 30_000);
      this.pairingTimer.unref?.();
    }

    this.startPendingMediaRetry();
  }

  /**
   * The companion identity is fixed by the initial pairing; changing
   * `WA_BROWSER` afterwards does not migrate an existing linked device (and
   * never wipes it). Say so when the stored platform makes the mismatch clear.
   */
  private logStoredBrowserHint(creds: AuthenticationCreds): void {
    if (!creds.registered && creds.account === undefined) return;
    const configured = this.context.config.whatsappBrowser;
    const storedPlatform = creds.platform;
    if (configured === "android") {
      if (storedPlatformIsBusiness(storedPlatform)) {
        this.logger.warn(
          { storedPlatform: storedPlatform ?? null, env: "WA_BROWSER" },
          "this WhatsApp Business pairing usually cannot link as an Android companion; keep WA_BROWSER=web for Business accounts",
        );
        return;
      }
      if (storedPlatformLooksAndroid(storedPlatform)) return;
      if (storedPlatformLooksWeb(storedPlatform)) {
        this.logger.warn(
          { storedPlatform: storedPlatform ?? null, env: "WA_BROWSER" },
          "stored WhatsApp pairing was linked as a web companion; WA_BROWSER=android only takes effect on a fresh pairing — unlink and pair again to receive view-once media",
        );
      } else {
        this.logger.info(
          { storedPlatform: storedPlatform ?? null, env: "WA_BROWSER" },
          "stored WhatsApp pairing keeps its original companion identity; unlink and pair again to apply WA_BROWSER=android",
        );
      }
    } else if (storedPlatformLooksAndroid(storedPlatform)) {
      this.logger.info(
        { storedPlatform: storedPlatform ?? null, env: "WA_BROWSER" },
        "stored WhatsApp pairing is an Android companion; WA_BROWSER=web only applies to future pairings",
      );
    }
  }

  /**
   * Wrap the session logger for the Baileys socket so app-state sync failures
   * (which Baileys only logs) can trigger a snapshot resync of the address
   * book collection. `app-state-sync-key` records are never deleted; only the
   * failed collection's sync version is cleared when recovery runs.
   */
  private socketLogger(): LoggerLike {
    const make = (base: LoggerLike): LoggerLike => {
      const forward = (
        level: "debug" | "info" | "warn" | "error",
        obj: Record<string, unknown>,
        message?: string,
      ) => {
        this.observeAppStateLog(obj, message);
        const fn = base[level];
        if (typeof fn === "function") fn.call(base, obj, message);
      };
      const passthrough = (name: string) => {
        const fn = (base as unknown as Record<string, unknown>)[name];
        if (typeof fn === "function") {
          return (...args: unknown[]) =>
            (fn as (...args: unknown[]) => unknown).apply(base, args);
        }
        return () => {};
      };
      const liftedLevel = base.level;
      const fallbackLevel =
        typeof liftedLevel === "string" && liftedLevel !== ""
          ? liftedLevel
          : "info";
      const wrapped = {
        get level(): string {
          const current = base.level;
          return typeof current === "string" && current !== ""
            ? current
            : fallbackLevel;
        },
        debug: (obj: Record<string, unknown>, message?: string) =>
          forward("debug", obj, message),
        info: (obj: Record<string, unknown>, message?: string) =>
          forward("info", obj, message),
        warn: (obj: Record<string, unknown>, message?: string) =>
          forward("warn", obj, message),
        error: (obj: Record<string, unknown>, message?: string) =>
          forward("error", obj, message),
        trace: passthrough("trace"),
        fatal: passthrough("fatal"),
        child: (bindings: Record<string, unknown>) =>
          make(base.child === undefined ? base : base.child(bindings)),
      };
      return wrapped as unknown as LoggerLike;
    };
    return make(this.logger);
  }

  private observeAppStateLog(
    obj: Record<string, unknown>,
    message?: string,
  ): void {
    if (message !== "app-state page failed" || obj === null) return;
    const collection = typeof obj.name === "string" ? obj.name : "";
    if (collection === "") return;
    const reason = appStateFailureReason(obj.err ?? obj.error ?? obj);
    if (!shouldRecoverContactAppState(collection, reason)) return;
    const failedVersion =
      typeof obj.version === "number" && Number.isFinite(obj.version)
        ? obj.version
        : undefined;
    const existing = this.pendingAppStateRecovery.get(collection);
    if (existing === undefined) {
      this.pendingAppStateRecovery.set(collection, {
        reason,
        ...(failedVersion === undefined ? {} : { failedVersion }),
        attempts: 0,
      });
    } else {
      existing.reason = reason;
      if (failedVersion !== undefined) existing.failedVersion = failedVersion;
    }
    this.logger.warn(
      { collection, reason, attempts: existing?.attempts ?? 0 },
      "contact app-state sync failed; scheduling snapshot recovery",
    );
    this.scheduleAppStateRecovery();
  }

  private scheduleAppStateRecovery(
    overrideDelayMs?: number,
    replaceExisting = false,
  ): void {
    if (this.disposed || this.pendingAppStateRecovery.size === 0) return;
    if (this.appStateRecoveryTimer !== null) {
      if (!replaceExisting) return;
      clearTimeout(this.appStateRecoveryTimer);
      this.appStateRecoveryTimer = null;
    }
    if (overrideDelayMs === undefined && this.appStateRecoveryTimer !== null) {
      return;
    }
    let maxAttempts = 0;
    for (const info of this.pendingAppStateRecovery.values()) {
      maxAttempts = Math.max(maxAttempts, info.attempts);
    }
    const delay =
      overrideDelayMs ??
      Math.min(
        APP_STATE_RECOVERY_MAX_MS,
        APP_STATE_RECOVERY_BASE_MS * 2 ** Math.min(maxAttempts, 6),
      );
    this.appStateRecoveryTimer = setTimeout(() => {
      this.appStateRecoveryTimer = null;
      void this.runAppStateRecovery().catch((error) => {
        this.logger.warn(
          { error: safeErrorMessage(error) },
          "contact app-state recovery failed",
        );
      });
    }, delay);
    this.appStateRecoveryTimer.unref?.();
  }

  private appStateVersion(
    collection: string,
  ): number | undefined {
    const bucket = this.keyStore?.snapshot()["app-state-sync-version"] as
      | Record<string, unknown>
      | undefined;
    const state = bucket?.[collection] as { version?: unknown } | undefined;
    return typeof state?.version === "number" && Number.isFinite(state.version)
      ? state.version
      : undefined;
  }

  private async runAppStateRecovery(): Promise<void> {
    if (
      this.appStateRecoveryBusy ||
      this.disposed ||
      this.authState === null ||
      this.pendingAppStateRecovery.size === 0
    ) {
      return;
    }
    const sock = this.sock;
    if (sock === null || this.statusValue.state !== "connected") {
      // The pending collections retry when the next connection opens.
      return;
    }
    this.appStateRecoveryBusy = true;
    try {
      for (const [collection, info] of [
        ...this.pendingAppStateRecovery.entries(),
      ]) {
        const currentVersion = this.appStateVersion(collection);
        if (
          info.failedVersion !== undefined &&
          currentVersion !== undefined &&
          currentVersion > info.failedVersion
        ) {
          this.pendingAppStateRecovery.delete(collection);
          this.logger.info(
            { collection, version: currentVersion },
            "contact app-state sync recovered without a version reset",
          );
          continue;
        }
        if (info.attempts >= APP_STATE_RECOVERY_MAX_ATTEMPTS) {
          this.pendingAppStateRecovery.delete(collection);
          this.logger.error(
            { collection, reason: info.reason },
            "contact app-state sync recovery exhausted for this connection; it will retry on the next connection (a fresh pairing may be required if the sync keys stay invalid)",
          );
          continue;
        }
        info.attempts += 1;
        const resync = (
          sock as unknown as {
            resyncAppState?: (
              collections: readonly string[],
              initial: boolean,
            ) => Promise<void>;
          }
        ).resyncAppState;
        if (typeof resync !== "function") {
          this.logger.warn(
            { collection },
            "Baileys socket does not expose resyncAppState; cannot recover contact app-state sync",
          );
          this.pendingAppStateRecovery.delete(collection);
          continue;
        }
        try {
          this.logger.warn(
            {
              collection,
              attempt: info.attempts,
              reason: info.reason,
            },
            "clearing contact app-state sync version and requesting a fresh snapshot",
          );
          // Clear through the cacheable key store so both the cache tombstone
          // and the persisted blob drop the stale LTHash version. Keys stay.
          await this.authState.keys.set({
            "app-state-sync-version": { [collection]: null },
          });
          await resync.call(sock, [collection], false);
          const afterVersion = this.appStateVersion(collection);
          if (afterVersion !== undefined && afterVersion > 0) {
            this.pendingAppStateRecovery.delete(collection);
            this.logger.info(
              { collection, version: afterVersion },
              "contact app-state snapshot resync succeeded",
            );
          } else {
            this.logger.warn(
              {
                collection,
                attempt: info.attempts,
                reason: info.reason,
              },
              "contact app-state resync still failing; retrying with backoff",
            );
          }
        } catch (error) {
          this.logger.warn(
            {
              collection,
              attempt: info.attempts,
              error: safeErrorMessage(error),
            },
            "contact app-state resync attempt failed; retrying with backoff",
          );
        }
      }
    } finally {
      this.appStateRecoveryBusy = false;
      if (this.pendingAppStateRecovery.size > 0) {
        this.scheduleAppStateRecovery();
      }
    }
  }

  async stop(): Promise<void> {
    this.manualStop = true;
    this.backfillAborted = true;
    this.stopPendingMediaRetry();
    this.clearPairingTimer();
    this.clearPairingExpiryTimer();
    if (this.appStateRecoveryTimer !== null) {
      clearTimeout(this.appStateRecoveryTimer);
      this.appStateRecoveryTimer = null;
    }
    this.pairingPhone = null;
    this.pairingRequested = false;
    const sock = this.sock;
    this.sock = null;
    if (sock !== null) {
      try {
        await sock.end(undefined);
      } catch (error) {
        this.logger.debug(
          { error: safeErrorMessage(error) },
          "error while closing WhatsApp socket",
        );
      }
    }
    this.resetUnpairedIdentity();
    this.updatePairingState(idlePairingState());
    await this.flushCreds();
    await this.flushPollStateFile();
    this.setStatus({ state: "disconnected", last_error: null });
  }

  async logout(): Promise<void> {
    this.manualStop = true;
    this.disposed = true;
    this.clearPairingTimer();
    this.clearPairingExpiryTimer();
    this.pairingPhone = null;
    this.pairingRequested = false;
    this.stopPendingMediaRetry();
    this.pendingAppStateRecovery.clear();
    if (this.appStateRecoveryTimer !== null) {
      clearTimeout(this.appStateRecoveryTimer);
      this.appStateRecoveryTimer = null;
    }
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.pollFileTimer !== null) {
      clearTimeout(this.pollFileTimer);
      this.pollFileTimer = null;
    }
    this.pollFileDirty = false;
    this.polls.clear();
    this.pendingPollBallots.clear();
    const sock = this.sock;
    this.sock = null;
    if (sock !== null) {
      try {
        await sock.logout();
      } catch (error) {
        this.logger.debug(
          { error: safeErrorMessage(error) },
          "error while logging out of WhatsApp",
        );
        try {
          await sock.end(undefined);
        } catch {
          // Best effort; the manager still deletes server-side credentials.
        }
      }
    }
    this.updatePairingState(idlePairingState());
    await this.pollStateStore()?.clear();
    this.pollFileStore = null;
    this.pollStateKey = null;
    this.setStatus({ state: "disconnected", last_error: null });
  }

  async send(request: SendRequest): Promise<SendResult> {
    return this.sendIdempotency.run(
      request.remote_id,
      request.client_id ?? null,
      () => this.performSend(request),
    );
  }

  private async performSend(request: SendRequest): Promise<SendResult> {
    const sock = this.requireSocket();
    // Address the phone-number twin when the LID mapping knows it; an unknown
    // LID stays a LID (never invent a PN).
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    // Explicit cross-chat quote (private reply to a group/status message) is
    // built from the caller's snapshot/cached payload; normal replies never
    // get a cross-chat quote from an accidental cache id collision.
    const crossContext = await this.crossChatContextInfo(jid, request);

    if (request.poll !== null) {
      return this.sendPoll(sock, jid, request, crossContext);
    }

    let content: AnyMessageContent;
    const mentions = request.mentions ?? [];
    if (request.media !== null) {
      const fetched = await fetchOutgoingMedia(
        this.context.server,
        this.context.internalBaseUrl,
        this.context.userId,
        request.media.id,
        request.media.mime_type,
      );
      const caption =
        request.text !== null && request.text !== "" ? request.text : undefined;
      // The message flag is authoritative: a gallery photo can be sent as
      // view-once without having been uploaded with `view_once`, and a normal
      // forward of kept view-once media must not stay view-once on the wire.
      const viewOnce = request.view_once;
      content = buildMediaContent(
        request.media.kind,
        fetched.buffer,
        fetched.mimeType,
        request.media.file_name,
        caption,
        viewOnce,
        request.media.voice_note === true,
        request.media.duration_ms ?? null,
        mentions,
        request.mention_all === true,
      );
    } else {
      if (request.text === null || request.text === "") {
        throw new BadRequestError("text or media is required");
      }
      content = {
        text: request.text,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(request.mention_all === true ? { mentionAll: true } : {}),
      };
    }

    const options: MiscMessageGenerationOptions = {};
    if (crossContext !== null) {
      content = {
        ...(content as Record<string, unknown>),
        contextInfo: crossContext,
      } as AnyMessageContent;
    } else if (request.reply_to_remote_id !== null) {
      options.quoted = await this.quotedMessage(jid, request.reply_to_remote_id);
    }

    const sent = await sock.sendMessage(jid, content, options);
    if (sent === undefined || sent.key.id === undefined || sent.key.id === null) {
      throw new BridgeUnavailableError("WhatsApp did not return a message id", 502);
    }
    this.cacheMessage(sent);
    return {
      remote_message_id: sent.key.id,
      timestamp: timestampToRfc3339(sent.messageTimestamp),
    };
  }

  /**
   * Add `hideParticipantName` to an outgoing poll sent with explicit
   * `anonymous: true`. Every send gets its own message secret, so concurrent
   * sends cannot be confused with each other.
   */
  private patchOutgoingPoll(message: proto.IMessage): proto.IMessage {
    const secret = message.messageContextInfo?.messageSecret;
    if (secret === undefined || secret === null) return message;
    const key = Buffer.from(secret).toString("hex");
    if (!this.anonymousPollSecrets.has(key)) return message;
    return withHiddenPollParticipants(message);
  }

  /**
   * Create a native WhatsApp poll.
   *
   * WhatsApp has no poll copyright/expiry field on the message: `expires_at`
   * is kept in the returned payload for the server but the wire poll never
   * carries it (documented limit). Single-choice polls use the V3 message
   * (selectableCount 1); anything else uses the multi-choice message.
   */
  private async sendPoll(
    sock: WASocket,
    jid: string,
    request: SendRequest,
    crossContext: proto.IContextInfo | null = null,
  ): Promise<SendResult> {
    if (request.media !== null) {
      throw new BadRequestError("poll and media cannot be combined");
    }
    if (request.poll === null) {
      throw new BadRequestError("poll is required");
    }

    const input = normalizePollInput(request.poll, `poll-${Date.now()}`);
    // WhatsApp's wire default is public (hideParticipantName unset), which is
    // also what Baileys' `poll` helper emits. Only an explicit request for an
    // anonymous poll needs the proto field patched in on the outgoing message.
    const messageSecret = input.anonymous ? randomBytes(32) : null;
    const anonymousKey =
      messageSecret === null ? null : Buffer.from(messageSecret).toString("hex");
    if (anonymousKey !== null) this.anonymousPollSecrets.add(anonymousKey);
    const options: MiscMessageGenerationOptions = {};
    if (crossContext !== null) {
      // Baileys' poll content builder drops a top-level `contextInfo` when it
      // also creates `messageContextInfo` for the poll secret, so carry the
      // explicit cross-chat quote through the synthetic quoted key instead.
      options.quoted = this.quotedMessageFromContextInfo(crossContext);
    } else if (request.reply_to_remote_id !== null) {
      options.quoted = await this.quotedMessage(jid, request.reply_to_remote_id);
    }

    let sent: WAMessage | undefined;
    try {
      sent = await sock.sendMessage(
        jid,
        {
          poll: {
            name: input.question,
            values: input.options.map((option) => option.text),
            selectableCount: input.multiple ? input.options.length : 1,
            ...(messageSecret === null ? {} : { messageSecret }),
          },
        },
        options,
      );
    } finally {
      if (anonymousKey !== null) this.anonymousPollSecrets.delete(anonymousKey);
    }
    if (sent === undefined || sent.key.id === undefined || sent.key.id === null) {
      throw new BridgeUnavailableError("WhatsApp did not return a message id", 502);
    }

    const poll = emptyPoll(input, { id: input.id, native: true });
    this.registerPoll({
      poll,
      messageId: sent.key.id,
      chatId: jid,
      creatorJid: this.meId(),
      key: sent.key,
      encKey: getMessageSecret(sent.message) ?? null,
      // Every ballot this poll ever gets reaches this connected device.
      partial: false,
      createdAtMs: timestampToMs(sent.messageTimestamp),
      ballots: new Map(),
    });
    this.cacheMessage(sent);

    return {
      remote_message_id: sent.key.id,
      timestamp: timestampToRfc3339(sent.messageTimestamp),
      poll,
    };
  }

  async react(request: ReactRequest): Promise<void> {
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    await sock.sendMessage(jid, {
      react: {
        // WhatsApp removes a reaction when the text is empty.
        text: request.remove === true ? "" : request.emoji,
        key: this.messageKey(jid, request.message_remote_id),
      },
    });
  }

  async pin(request: PinRequest): Promise<void> {
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    const key = await this.pinMessageKey(jid, request);
    const type = request.pinned
      ? proto.PinInChat.Type.PIN_FOR_ALL
      : proto.PinInChat.Type.UNPIN_FOR_ALL;
    try {
      if (request.pinned) {
        await sock.sendMessage(jid, {
          pin: key,
          type,
          time: request.duration_seconds ?? DEFAULT_PIN_DURATION_SECONDS,
        });
      } else {
        // Baileys derives messageAddOnDurationInSecs from the type: 0 for
        // UNPIN_FOR_ALL, so an unpin must not carry a duration.
        await sock.sendMessage(jid, { pin: key, type });
      }
    } catch (error) {
      throw mapPinError(error);
    }
  }

  /**
   * Target key for a pin addon. WhatsApp pins a specific message key; in a
   * group an incoming target also needs its sender as `participant`, and
   * `from_me` decides whether `participant` is omitted. Explicit request
   * fields win over the cached message key (the cache may not hold old
   * messages after a restart).
   */
  private async pinMessageKey(
    jid: string,
    request: PinRequest,
  ): Promise<WAMessageKey> {
    const cached = this.messageCache.get(request.message_remote_id);
    const fromMe = request.from_me ?? cached?.key.fromMe ?? false;
    const isGroup = isGroupJid(jid);
    const rawParticipant =
      request.sender_remote_id ??
      (isGroup ? (cached?.key.participant ?? undefined) : undefined);
    let participant: string | undefined;
    if (
      isGroup &&
      !fromMe &&
      typeof rawParticipant === "string" &&
      rawParticipant.trim() !== ""
    ) {
      const resolved = await this.resolveChat(rawParticipant);
      participant = resolved.remoteId;
    }
    return {
      remoteJid: jid,
      fromMe,
      id: request.message_remote_id,
      ...(participant === undefined ? {} : { participant }),
    };
  }

  /**
   * Cast a ballot on a native WhatsApp poll as the linked account.
   *
   * WhatsApp exposes no "vote" RPC: a ballot is an ordinary message carrying an
   * encrypted `pollUpdateMessage` (see `poll-vote.ts`). Baileys ships the
   * crypto and the decryptor but no send path, so the envelope is relayed
   * directly — `sendMessage` cannot generate an addon message.
   *
   * `option_ids` is the voter's *full* new selection: WhatsApp moves a ballot
   * when a device sends a different set, and takes it back when it sends an
   * empty one (the same shape WA Web uses when you tap your chosen option
   * again), so a re-vote and a removal are both plain ballots.
   */
  async vote(request: VoteRequest): Promise<void> {
    const sock = this.requireSocket();
    let state = this.polls.get(request.message_remote_id);
    if (state === undefined) {
      state = await this.recoverPollStateFromCache(request.message_remote_id);
    }
    if (state === undefined) {
      // The poll cache is bounded (and a poll from before persistence has no
      // state file). Try the same on-demand history path as an incoming vote
      // before refusing, anchoring at the poll message's timestamp/key when the
      // server or cache knows it so the first attempt reaches the old poll
      // instead of only the newest messages around `now`.
      const cached = this.messageCache.get(request.message_remote_id);
      const pollKey = cached?.key ?? {
        id: request.message_remote_id,
        remoteJid: request.remote_id,
        fromMe: false,
      };
      const anchorTimestampMs =
        typeof request.poll_timestamp_ms === "number" &&
        Number.isFinite(request.poll_timestamp_ms) &&
        request.poll_timestamp_ms > 0
          ? request.poll_timestamp_ms
          : cached !== undefined
            ? timestampToMs(cached.messageTimestamp)
            : Date.now();
      await this.requestPollHistory(
        request.message_remote_id,
        pollKey,
        anchorTimestampMs,
        cached?.key ?? pollKey,
      );
      throw new PollTooOldError();
    }
    if (state.encKey === null) {
      // Baileys saves message secrets of sent/received messages even when the
      // poll state file is older; try that store and the cached creation
      // message before saying WhatsApp never shared it.
      const secret =
        this.storedPollSecret(state.messageId) ??
        (await this.secretFromCachedPollMessage(state.messageId));
      if (secret !== null) {
        state.encKey = secret;
        this.persistPoll(state);
      }
    }
    if (state.encKey === null) {
      await this.requestPollHistory(
        state.messageId,
        state.key,
        state.createdAtMs ?? Date.now(),
      );
      throw new PollSecretUnavailableError();
    }

    const optionIds = [...new Set(request.option_ids)];
    const optionTexts: string[] = [];
    const localOptionIds: string[] = [];
    for (const optionId of optionIds) {
      const index = request.option_ids.indexOf(optionId);
      const requestedText = request.option_texts?.[index];
      const option =
        state.poll.options.find((candidate) => candidate.id === optionId) ??
        (requestedText === undefined
          ? undefined
          : state.poll.options.find(
              (candidate) => candidate.text === requestedText,
            ));
      if (option === undefined) {
        throw new BadRequestError("unknown poll option");
      }
      optionTexts.push(option.text);
      localOptionIds.push(option.id);
    }
    if (!state.poll.multiple && optionTexts.length > 1) {
      throw new BadRequestError("this poll accepts a single option");
    }

    const voterJid = this.meId();
    if (voterJid === "") {
      throw new BridgeUnavailableError(
        "WhatsApp session has no account identity",
        503,
      );
    }

    await sock.relayMessage(
      state.chatId,
      buildPollVoteMessage({
        optionTexts,
        pollMessageId: state.messageId,
        pollCreatorJid: state.creatorJid,
        // Both identities must use one addressing form: in a LID group the
        // others open the ballot with our LID, not with our phone number.
        voterJid:
          state.creatorJid.endsWith("@lid") && sock.user?.lid
            ? jidNormalizedUser(sock.user.lid)
            : voterJid,
        messageSecret: state.encKey,
        pollKey: state.key,
      }),
      {},
    );

    // WhatsApp keeps one ballot per voter. Mirror that: the ballot this account
    // cast replaces the previous one and the published totals follow.
    this.applyBallot(state, voterJid, localOptionIds);
  }

  async closePoll(_request: PollCloseRequest): Promise<void> {
    throw new UnsupportedCapabilityError(
      "WhatsApp does not expose closing a native poll to linked devices",
    );
  }

  async profilePicture(remoteId: string): Promise<string | null> {
    try {
      const sock = this.requireSocket();
      const url = await withProfilePictureTimeout(
        sock.profilePictureUrl(remoteId, "image", PROFILE_PICTURE_TIMEOUT_MS),
        PROFILE_PICTURE_TIMEOUT_MS,
      );
      return normalizeProfilePictureUrl(url);
    } catch (error) {
      const mapped = profilePictureError(error);
      if (mapped === null) {
        this.logger.debug(
          { error: safeErrorMessage(error) },
          "profile picture unavailable",
        );
        return null;
      }
      this.logger.debug(
        {
          error: safeErrorMessage(error),
          code: mapped.code,
          statusCode: mapped.statusCode,
        },
        "profile picture lookup failed",
      );
      throw mapped;
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Directory search and direct chat resolution                             */
  /* ----------------------------------------------------------------------- */

  async searchDirectory(
    query: string,
    limit: number,
  ): Promise<DirectoryContact[]> {
    const bounded = Math.min(Math.max(Math.trunc(limit), 1), 50);
    const rawNeedle = query.trim();
    const needle = foldSearch(rawNeedle);
    const entries = [...this.directory.values()].filter(
      (entry) => chatKindFromJid(entry.remote_id) === "direct",
    );
    if (needle === "") {
      return [...entries]
        .sort((left, right) => right.lastActivityMs - left.lastActivityMs)
        .slice(0, bounded)
        .map(directoryContact);
    }
    const bareNeedle = needle.startsWith("@") ? needle.slice(1) : needle;
    if (bareNeedle === "") return [];
    const digits = rawNeedle.replace(/\D/g, "");
    const phoneQuery =
      digits.length >= 2 && /^[+\d\s().-]+$/.test(rawNeedle);
    const aliasesByKey = new Map<string, string[]>();
    for (const [alias, target] of this.directoryAliases) {
      const list = aliasesByKey.get(target) ?? [];
      list.push(alias);
      aliasesByKey.set(target, list);
    }
    const matches = entries.filter((entry) => {
      const title = foldSearch(entry.title);
      const username = foldSearch(entry.username ?? "");
      const remoteId = entry.remote_id.toLowerCase();
      const localPart = remoteId.split("@")[0] ?? "";
      if (
        title.includes(needle) ||
        (username !== "" && username.includes(bareNeedle)) ||
        remoteId.includes(needle) ||
        localPart.includes(bareNeedle)
      ) {
        return true;
      }
      const aliases = aliasesByKey.get(entry.remote_id) ?? [];
      if (
        aliases.some((alias) => {
          const lower = alias.toLowerCase();
          const aliasLocal = lower.split("@")[0] ?? "";
          return (
            lower.includes(needle) ||
            aliasLocal.includes(bareNeedle) ||
            (phoneQuery && aliasLocal.includes(digits))
          );
        })
      ) {
        return true;
      }
      if (!phoneQuery) return false;
      const phoneDigits = (entry.phone ?? "").replace(/\D/g, "");
      if (phoneDigits.includes(digits)) return true;
      if (isLidJid(entry.remote_id)) return false;
      const idDigits = localPart.replace(/\D/g, "");
      return idDigits.includes(digits);
    });
    return [...matches]
      .sort((left, right) => right.lastActivityMs - left.lastActivityMs)
      .slice(0, bounded)
      .map(directoryContact);
  }

  async resolveDirectChat(
    request: DirectChatRequest,
  ): Promise<DirectChatResult> {
    const rawRemoteId =
      request.remote_id?.trim() ?? request.user_id?.trim() ?? "";
    const rawPhone = request.phone?.trim() ?? "";
    const rawUsername = request.username?.trim() ?? "";
    const fallbackTitle = request.title?.trim() ?? "";

    if (rawRemoteId !== "") {
      const jid = parseDirectRemoteId(rawRemoteId);
      if (jid === null) {
        throw new InvalidRequestError(
          "remote_id/user_id must be a direct WhatsApp JID or phone number",
        );
      }
      let entry = await this.findDirectoryEntry(jid);
      let remoteId = entry?.remote_id ?? jid;
      let lidAlias: string | undefined = isLidJid(jid) ? jid : undefined;
      if (entry === undefined) {
        const resolved = await this.resolveChat(jid);
        remoteId = resolved.remoteId;
        if (resolved.lidRemoteId !== undefined) {
          lidAlias = resolved.lidRemoteId;
        } else if (remoteId !== jid && isLidJid(jid)) {
          lidAlias = jid;
        }
        entry = await this.findDirectoryEntry(remoteId);
        if (entry !== undefined) remoteId = entry.remote_id;
      }
      const phone = entry?.phone ?? toE164(remoteId) ?? undefined;
      const title =
        entry?.title ??
        (fallbackTitle !== ""
          ? fallbackTitle
          : chatTitleFallback(remoteId, "direct"));
      if (entry === undefined) {
        this.rememberDirectoryEntry({
          remote_id: remoteId,
          ...(fallbackTitle !== "" ? { title: fallbackTitle } : {}),
          ...(phone === undefined ? {} : { phone }),
          ...(lidAlias === undefined ? {} : { lid_remote_id: lidAlias }),
        });
        entry = this.directory.get(remoteId);
      }
      return {
        chat: {
          remote_id: remoteId,
          title,
          ...(entry?.username === undefined
            ? {}
            : { username: entry.username }),
          ...(phone === undefined ? {} : { phone }),
          ...(entry?.avatar_url === undefined
            ? {}
            : { avatar_url: entry.avatar_url }),
        },
        created: !(entry?.existingChat ?? false),
      };
    }

    if (rawPhone !== "") {
      if (!/^[+\d\s().-]+$/.test(rawPhone)) {
        throw new InvalidRequestError(
          "phone must contain only phone-number characters",
        );
      }
      const digits = rawPhone.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) {
        throw new InvalidRequestError(
          "phone must be a full international number, 7-15 digits",
        );
      }
      const sock = this.requireSocket();
      if (!this.lookupLimiter.tryAcquire()) {
        throw new RateLimitedError(
          "WhatsApp contact lookups are rate limited; try again shortly",
        );
      }
      const lookup = (sock as unknown as {
        onWhatsApp?: (
          ...phoneNumber: string[]
        ) => Promise<Array<{ jid?: unknown; lid?: unknown; exists?: unknown }> | undefined>;
      }).onWhatsApp;
      if (typeof lookup !== "function") {
        throw new BridgeUnavailableError(
          "WhatsApp contact lookup is unavailable",
          502,
        );
      }
      let results: Array<{ jid?: unknown; lid?: unknown; exists?: unknown }> | undefined;
      try {
        results = await lookup.call(sock, digits);
      } catch (error) {
        this.logger.debug(
          { error: safeErrorMessage(error) },
          "WhatsApp onWhatsApp lookup failed",
        );
        throw new BridgeUnavailableError(
          "WhatsApp contact lookup failed",
          502,
        );
      }
      if (!Array.isArray(results)) {
        this.logger.debug(
          { lookup: results === undefined ? "undefined" : typeof results },
          "WhatsApp onWhatsApp lookup returned no array",
        );
        throw new BridgeUnavailableError(
          "WhatsApp contact lookup failed",
          502,
        );
      }
      const found =
        results.find((entry) => entry?.exists === true) ??
        results.find((entry) => entry?.exists !== false && entry?.jid !== undefined);
      if (found === undefined) {
        throw new NotFoundError("WhatsApp user not found");
      }
      const returnedJid =
        typeof found.jid === "string" && found.jid !== ""
          ? found.jid
          : typeof found.lid === "string" && found.lid !== ""
            ? found.lid
            : `${digits}@s.whatsapp.net`;
      const jid = sanitizeDirectoryId(returnedJid) ?? `${digits}@s.whatsapp.net`;
      const resolved = await this.resolveChat(jid);
      const entry =
        (await this.findDirectoryEntry(jid)) ??
        (await this.findDirectoryEntry(resolved.remoteId));
      const remoteId = entry?.remote_id ?? resolved.remoteId ?? jid;
      const phone = entry?.phone ?? `+${digits}`;
      const title =
        entry?.title ??
        (fallbackTitle !== "" ? fallbackTitle : chatTitleFallback(remoteId, "direct"));
      const created = !(entry?.existingChat ?? false);
      const resultLid =
        typeof found.lid === "string" && found.lid !== ""
          ? sanitizeDirectoryId(found.lid) ?? undefined
          : undefined;
      // Always write the verified phone (and LID twin) back onto the cached
      // contact; a LID-only contact had no phone before this lookup.
      this.rememberDirectoryEntry({
        remote_id: remoteId,
        title,
        phone,
        ...(resolved.lidRemoteId === undefined
          ? {}
          : { lid_remote_id: resolved.lidRemoteId }),
        ...(resolved.lidRemoteId === undefined && resultLid !== undefined
          ? { lid_remote_id: resultLid }
          : {}),
      });
      const updated = this.directory.get(remoteId) ?? entry;
      return {
        chat: {
          remote_id: remoteId,
          title: updated?.title ?? title,
          ...(updated?.username === undefined
            ? {}
            : { username: updated.username }),
          phone,
          ...(updated?.avatar_url === undefined
            ? {}
            : { avatar_url: updated.avatar_url }),
        },
        created,
      };
    }

    if (rawUsername !== "") {
      const target = rawUsername.replace(/^@/, "").trim().toLowerCase();
      if (target === "") {
        throw new InvalidRequestError("username must not be empty");
      }
      const entry = [...this.directory.values()].find(
        (candidate) =>
          candidate.username !== undefined &&
          candidate.username !== "" &&
          candidate.username.toLowerCase() === target,
      );
      if (entry === undefined) {
        throw new NotFoundError("WhatsApp username not found in contacts");
      }
      return {
        chat: {
          remote_id: entry.remote_id,
          title: entry.title,
          ...(entry.username === undefined
            ? {}
            : { username: entry.username }),
          ...(entry.phone === undefined ? {} : { phone: entry.phone }),
          ...(entry.avatar_url === undefined
            ? {}
            : { avatar_url: entry.avatar_url }),
        },
        created: !entry.existingChat,
      };
    }

    throw new InvalidRequestError(
      "one of remote_id, user_id, username, or phone is required",
    );
  }

  private async findDirectoryEntry(
    rawId: string,
  ): Promise<DirectoryCacheEntry | undefined> {
    const normalized = sanitizeDirectoryId(rawId) ?? normalizeUserJid(rawId);
    const direct =
      this.directory.get(normalized) ??
      this.directory.get(this.directoryAliases.get(normalized) ?? "");
    if (direct !== undefined) return direct;
    const resolved = await this.resolveChat(normalized);
    for (const candidate of [
      resolved.remoteId,
      resolved.lidRemoteId ?? "",
    ]) {
      if (candidate === "") continue;
      const entry =
        this.directory.get(candidate) ??
        this.directory.get(this.directoryAliases.get(candidate) ?? "");
      if (entry !== undefined) return entry;
    }
    return undefined;
  }

  private rememberDirectoryEntry(input: {
    remote_id: string;
    title?: string;
    title_priority?: number;
    username?: string;
    phone?: string;
    avatar_url?: string;
    lid_remote_id?: string;
    lastActivityMs?: number;
    existing_chat?: boolean;
  }): void {
    const id = sanitizeDirectoryId(input.remote_id);
    if (id === null) return;
    const rawAlias =
      typeof input.lid_remote_id === "string"
        ? sanitizeDirectoryId(input.lid_remote_id)
        : null;
    const aliasId = rawAlias !== null && rawAlias !== id ? rawAlias : null;
    let key = this.directoryAliases.get(id) ?? id;
    if (!this.directory.has(key)) {
      this.directoryAliases.delete(id);
      key = id;
    }
    const existing = this.directory.get(key);
    const fallback = chatTitleFallback(key, "direct");
    const incomingTitle =
      typeof input.title === "string" && input.title.trim() !== ""
        ? input.title.trim()
        : undefined;
    const incomingPriority = input.title_priority ?? 1;
    const existingTitleIsFallback =
      existing === undefined || isFallbackTitle(existing.title, key);
    let nextTitle: string;
    let nextTitlePriority: number;
    if (existing === undefined) {
      nextTitle = incomingTitle ?? fallback;
      nextTitlePriority =
        incomingTitle === undefined || isFallbackTitle(nextTitle, key)
          ? 0
          : incomingPriority;
    } else if (incomingTitle === undefined) {
      nextTitle = existing.title;
      nextTitlePriority = existing.title_priority ?? 0;
    } else if (
      isFallbackTitle(incomingTitle, key) &&
      !existingTitleIsFallback
    ) {
      nextTitle = existing.title;
      nextTitlePriority = existing.title_priority ?? 0;
    } else if (
      !isFallbackTitle(incomingTitle, key) &&
      !existingTitleIsFallback &&
      incomingPriority < (existing.title_priority ?? 0)
    ) {
      // A push/chat title never downgrades a saved or verified contact name.
      nextTitle = existing.title;
      nextTitlePriority = existing.title_priority ?? 0;
    } else {
      nextTitle = incomingTitle;
      nextTitlePriority = isFallbackTitle(nextTitle, key)
        ? 0
        : incomingPriority;
    }
    const phone =
      input.phone !== undefined && input.phone !== ""
        ? input.phone
        : existing?.phone ??
          (isLidJid(key) ? undefined : toE164(key) ?? undefined);
    const next: DirectoryCacheEntry = {
      remote_id: key,
      title: nextTitle,
      title_priority: nextTitlePriority,
      ...(input.username !== undefined && input.username !== ""
        ? { username: input.username }
        : existing?.username === undefined
          ? {}
          : { username: existing.username }),
      ...(phone === undefined ? {} : { phone }),
      ...(input.avatar_url !== undefined && input.avatar_url !== ""
        ? { avatar_url: input.avatar_url }
        : existing?.avatar_url === undefined
          ? {}
          : { avatar_url: existing.avatar_url }),
      lastActivityMs: Math.max(
        existing?.lastActivityMs ?? 0,
        input.lastActivityMs ?? 0,
      ),
      existingChat:
        (existing?.existingChat ?? false) || input.existing_chat === true,
    };
    // Re-insert so actively updated entries move to the end of the eviction
    // order instead of being dropped while stale entries survive.
    this.directory.delete(key);
    this.directory.set(key, next);
    if (aliasId !== null && aliasId !== key) {
      const oldAliasEntry = this.directory.get(aliasId);
      if (oldAliasEntry !== undefined && oldAliasEntry !== next) {
        this.directory.delete(aliasId);
        const oldIsFallback =
          isFallbackTitle(oldAliasEntry.title, key) ||
          isFallbackTitle(oldAliasEntry.title, aliasId);
        const nextIsFallback = isFallbackTitle(next.title, key);
        const oldPriority = oldAliasEntry.title_priority ?? 0;
        const takeOldTitle =
          (nextIsFallback && !oldIsFallback) ||
          (!nextIsFallback &&
            !oldIsFallback &&
            oldPriority > nextTitlePriority);
        const merged: DirectoryCacheEntry = {
          ...next,
          title: takeOldTitle ? oldAliasEntry.title : next.title,
          title_priority: takeOldTitle ? oldPriority : nextTitlePriority,
          ...(next.username === undefined && oldAliasEntry.username !== undefined
            ? { username: oldAliasEntry.username }
            : {}),
          ...(next.phone === undefined && oldAliasEntry.phone !== undefined
            ? { phone: oldAliasEntry.phone }
            : {}),
          ...(next.avatar_url === undefined &&
          oldAliasEntry.avatar_url !== undefined
            ? { avatar_url: oldAliasEntry.avatar_url }
            : {}),
          existingChat: next.existingChat || oldAliasEntry.existingChat,
          lastActivityMs: Math.max(
            next.lastActivityMs,
            oldAliasEntry.lastActivityMs,
          ),
        };
        this.directory.delete(key);
        this.directory.set(key, merged);
        for (const [alias, target] of this.directoryAliases) {
          if (target === aliasId) this.directoryAliases.set(alias, key);
        }
      }
      this.directoryAliases.set(aliasId, key);
    }
    if (this.directory.size > 5_000) {
      const evicted = new Set(
        [...this.directory.keys()].slice(0, 1_000),
      );
      for (const oldKey of evicted) this.directory.delete(oldKey);
      for (const [alias, target] of this.directoryAliases) {
        if (evicted.has(target) || evicted.has(alias)) {
          this.directoryAliases.delete(alias);
        }
      }
    }
  }

  async edit(request: EditRequest): Promise<void> {
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    await sock.sendMessage(jid, {
      text: request.text,
      edit: {
        remoteJid: jid,
        fromMe: true,
        id: request.message_remote_id,
      },
    });
  }

  async delete(request: DeleteRequest): Promise<void> {
    if (!request.for_everyone) return;
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    await sock.sendMessage(jid, {
      delete: {
        remoteJid: jid,
        fromMe: true,
        id: request.message_remote_id,
      },
    });
  }

  async read(request: ReadRequest): Promise<void> {
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    await sock.readMessages(
      request.message_remote_ids.map((id) => ({
        remoteJid: jid,
        id,
      })),
    );
  }

  async typing(request: TypingRequest): Promise<void> {
    const sock = this.requireSocket();
    const { remoteId: jid } = await this.resolveChat(request.remote_id);
    await sock.sendPresenceUpdate(
      request.is_typing ? "composing" : "paused",
      jid,
    );
  }

  /**
   * Mute or unmute a chat as the linked account. See
   * `muteEndTimestamp` in `./mute.js` for the units and the "indefinite"
   * caveat.
   */
  async mute(request: MuteRequest): Promise<MuteResult> {
    const plan = planMute(request);
    if (!plan.applied) {
      return { applied: false, reason: plan.reason };
    }
    const sock = this.requireSocket();
    await sock.chatModify(
      { mute: muteEndTimestamp(plan.muted, request.seconds, Date.now()) },
      request.chat_id,
    );
    return { applied: true, platform_mode: plan.platform_mode };
  }

  /* ----------------------------------------------------------------------- */
  /* Group administration                                                    */
  /* ----------------------------------------------------------------------- */

  async groupMetadata(groupId: string): Promise<GroupEventData> {
    return this.groupMetadataPayload(groupId);
  }

  async updateGroupSubject(
    request: GroupSubjectRequest,
  ): Promise<GroupEventData> {
    const sock = this.requireSocket();
    await sock.groupUpdateSubject(request.group_id, request.subject);
    return this.groupMetadataPayload(request.group_id);
  }

  async updateGroupDescription(
    request: GroupDescriptionRequest,
  ): Promise<GroupEventData> {
    const sock = this.requireSocket();
    await sock.groupUpdateDescription(request.group_id, request.description);
    return this.groupMetadataPayload(request.group_id);
  }

  async updateGroupParticipants(
    request: GroupParticipantsRequest,
  ): Promise<GroupEventData> {
    const sock = this.requireSocket();
    const participants = request.participants.map(groupParticipantJid);
    const results = await sock.groupParticipantsUpdate(
      request.group_id,
      participants,
      request.action,
    );
    const failed = results.filter((result) => result.status !== "200");
    if (failed.length > 0) {
      throw new BadRequestError(
        `WhatsApp rejected the ${request.action} for ${failed.length} participant(s): ` +
          failed
            .map((result) => `${result.jid} (${result.status})`)
            .join(", "),
      );
    }
    return this.groupMetadataPayload(request.group_id);
  }

  async updateGroupSettings(
    request: GroupSettingsRequest,
  ): Promise<GroupEventData> {
    const sock = this.requireSocket();
    if (request.announcement !== undefined) {
      await sock.groupSettingUpdate(
        request.group_id,
        request.announcement ? "announcement" : "not_announcement",
      );
    }
    if (request.locked !== undefined) {
      await sock.groupSettingUpdate(
        request.group_id,
        request.locked ? "locked" : "unlocked",
      );
    }
    if (request.approval_required !== undefined) {
      await sock.groupJoinApprovalMode(
        request.group_id,
        request.approval_required ? "on" : "off",
      );
    }
    return this.groupMetadataPayload(request.group_id);
  }

  async leaveGroup(request: GroupLeaveRequest): Promise<void> {
    const jid = request.group_id.trim();
    if (!isGroupJid(jid)) {
      throw new BadRequestError("This chat is not a WhatsApp group.");
    }
    try {
      await this.requireSocket().groupLeave(jid);
    } catch (error) {
      const detail = groupLeaveErrorText(error).toLowerCase();
      if (
        /not[-\s]?(a[-\s])?(participant|member)|not[-\s]?authorized|forbidden|403/.test(
          detail,
        )
      ) {
        throw new BadRequestError(
          "You are not a participant in this group.",
        );
      }
      if (/not[-\s]?(a[-\s])?group|item[-\s]?not[-\s]?found|404/.test(detail)) {
        throw new BadRequestError("This chat is not a WhatsApp group.");
      }
      throw new BadRequestError("WhatsApp refused to leave the group.");
    }
  }

  /** Fetch metadata and shape it like the group events the server stores. */
  private async groupMetadataPayload(jid: string): Promise<GroupEventData> {
    const group = await this.requireSocket().groupMetadata(jid);
    return this.withKnownParticipantNames(
      groupEvent(group, this.chatTitles.get(jid)),
    );
  }

  /* ----------------------------------------------------------------------- */
  /* Auth state                                                              */
  /* ----------------------------------------------------------------------- */

  private async ensureAuthState(): Promise<AuthenticationState> {
    if (this.authState !== null) return this.authState;

    const stored = await this.context.server.getCreds(
      this.context.internalBaseUrl,
      this.context.userId,
    );
    const parsed = parseStoredAuthState(stored);
    // `requestPairingCode` writes `me` and `pairingCode` into the creds before
    // it sends the node. An attempt that died mid-way therefore leaves a
    // half-paired identity on disk, and the next start "logs in" as that
    // number; WhatsApp answers with a failure and the session ends up
    // permanently "logged out". An unregistered device cannot have a usable
    // identity, so drop it while loading.
    const repaired = clearUnregisteredIdentity(parsed.creds);
    this.pollStateKey = derivePollStateKey(parsed.creds);
    this.pollFileStore = null;
    this.keyStore = new MemoryKeyStore(parsed.keys, () => this.scheduleSave());
    this.loadPersistedPolls();
    await this.loadPersistedPollFile();
    this.authState = {
      creds: parsed.creds,
      keys: makeCacheableSignalKeyStore(
        this.keyStore,
        this.socketLogger() as unknown as SocketConfig["logger"],
      ),
    };
    if (stored === null || repaired) this.scheduleSave();
    return this.authState;
  }

  private scheduleSave(): void {
    if (this.disposed) return;
    this.dirty = true;
    if (this.saveTimer !== null) return;
    const delay =
      this.saveFailures > 0
        ? credentialSaveRetryDelay(
            this.saveFailures,
            this.context.config.credentialSaveDebounceMs,
          )
        : this.context.config.credentialSaveDebounceMs;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.persistNow();
    }, delay);
    this.saveTimer.unref?.();
  }

  private async flushCreds(): Promise<void> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.persistNow();
  }

  private async persistNow(): Promise<void> {
    if (this.disposed || !this.dirty || this.authState === null) return;
    this.dirty = false;
    const payload = this.serializeAuthState();
    if (payload === null) return;
    try {
      await this.context.server.saveCreds(
        this.context.internalBaseUrl,
        this.context.userId,
        payload,
      );
      if (this.saveFailures > 0) {
        this.logger.info(
          { attempts: this.saveFailures + 1 },
          "WhatsApp credentials persisted again after a failure",
        );
      }
      this.saveFailures = 0;
    } catch (error) {
      this.dirty = true;
      this.saveFailures += 1;
      // Log once per failure streak (not every retry): a credential blob over
      // the server cap used to log a warning every ~1.3 s indefinitely.
      if (this.saveFailures === 1) {
        this.logger.warn(
          { error: safeErrorMessage(error) },
          "failed to persist WhatsApp credentials; retrying with backoff",
        );
      }
      const delay = credentialSaveRetryDelay(
        this.saveFailures,
        this.context.config.credentialSaveDebounceMs,
      );
      if (!this.disposed && this.saveTimer === null) {
        this.saveTimer = setTimeout(() => {
          this.saveTimer = null;
          void this.persistNow();
        }, delay);
        this.saveTimer.unref?.();
      }
    }
  }

  private serializeAuthState(): SerializedAuthState | null {
    if (this.authState === null || this.keyStore === null) return null;
    const keys = this.keyStore.snapshot();
    compactCredsForSave(this.authState.creds, keys);
    const value = {
      creds: this.authState.creds,
      keys,
    };
    return JSON.parse(
      JSON.stringify(value, BufferJSON.replacer),
    ) as SerializedAuthState;
  }

  /* ----------------------------------------------------------------------- */
  /* Socket events                                                           */
  /* ----------------------------------------------------------------------- */

  private attach(sock: WASocket): void {
    sock.ev.on("connection.update", (update) => {
      // A delayed close from a socket that has already been replaced/stopped
      // must never mark the live socket disconnected.
      if (sock !== this.sock) return;
      void this.handleConnectionUpdate(update, sock).catch((error) =>
        this.logHandlerError("connection.update", error),
      );
    });
    sock.ev.on("creds.update", (update) => {
      if (this.authState === null) return;
      Object.assign(this.authState.creds, update);
      this.scheduleSave();
    });
    sock.ev.on("messages.upsert", (event) => {
      void this.handleMessagesUpsert(event).catch((error) =>
        this.logHandlerError("messages.upsert", error),
      );
    });
    this.attachViewOnceUnavailableListener(sock);
    sock.ev.on("messages.update", (updates) => {
      void this.handleMessagesUpdate(updates).catch((error) =>
        this.logHandlerError("messages.update", error),
      );
    });
    sock.ev.on("messages.reaction", (reactions) => {
      void this.handleReactions(reactions).catch((error) =>
        this.logHandlerError("messages.reaction", error),
      );
    });
    sock.ev.on("message-receipt.update", (receipts) => {
      void this.handleReceipts(receipts).catch((error) =>
        this.logHandlerError("message-receipt.update", error),
      );
    });
    sock.ev.on("presence.update", (presence) => {
      void this.handlePresence(presence).catch((error) =>
        this.logHandlerError("presence.update", error),
      );
    });
    sock.ev.on("contacts.upsert", (contacts) => {
      void this.handleContacts(contacts).catch((error) =>
        this.logHandlerError("contacts.upsert", error),
      );
    });
    sock.ev.on("contacts.update", (contacts) => {
      void this.handleContacts(contacts).catch((error) =>
        this.logHandlerError("contacts.update", error),
      );
    });
    sock.ev.on("chats.upsert", (chats) => {
      void this.handleChats(chats).catch((error) =>
        this.logHandlerError("chats.upsert", error),
      );
    });
    sock.ev.on("chats.update", (chats) => {
      void this.handleChats(chats).catch((error) =>
        this.logHandlerError("chats.update", error),
      );
    });
    sock.ev.on("groups.upsert", (groups) => {
      try {
        this.handleGroups(groups);
      } catch (error) {
        this.logHandlerError("groups.upsert", error);
      }
    });
    sock.ev.on("groups.update", (groups) => {
      try {
        this.handleGroups(groups);
      } catch (error) {
        this.logHandlerError("groups.update", error);
      }
    });
    sock.ev.on("group-participants.update", (update) => {
      try {
        this.handleGroupParticipants(update);
      } catch (error) {
        this.logHandlerError("group-participants.update", error);
      }
    });
    sock.ev.on("group.join-request", (request) => {
      try {
        this.handleGroupJoinRequest(request);
      } catch (error) {
        this.logHandlerError("group.join-request", error);
      }
    });
    sock.ev.on("call", (calls) => {
      try {
        this.handleCalls(calls);
      } catch (error) {
        this.logHandlerError("call", error);
      }
    });
    sock.ev.on("newsletter.reaction", (event) => {
      try {
        this.handleNewsletterReaction(event);
      } catch (error) {
        this.logHandlerError("newsletter.reaction", error);
      }
    });
    sock.ev.on("newsletter.view", (event) => {
      try {
        this.emit({
          type: "newsletter",
          data: {
            remote_id: event.id,
            event: "view",
            count: event.count,
          },
        });
      } catch (error) {
        this.logHandlerError("newsletter.view", error);
      }
    });
    sock.ev.on("newsletter-participants.update", (event) => {
      try {
        this.emit({
          type: "newsletter",
          data: {
            remote_id: event.id,
            event: "participants",
            user_remote_id: event.user,
            new_role: event.new_role,
            action: event.action,
          },
        });
      } catch (error) {
        this.logHandlerError("newsletter-participants.update", error);
      }
    });
    sock.ev.on("newsletter-settings.update", (event) => {
      try {
        this.emit({
          type: "newsletter",
          data: {
            remote_id: event.id,
            event: "settings",
            settings: event.update as Record<string, unknown>,
          },
        });
      } catch (error) {
        this.logHandlerError("newsletter-settings.update", error);
      }
    });
    sock.ev.on("messaging-history.set", (history) => {
      void this.handleHistory(history).catch((error) =>
        this.logHandlerError("messaging-history.set", error),
      );
    });
  }

  /**
   * Baileys drops a `view_once_unavailable_fanout` companion stanza before it
   * reaches `messages.upsert` (it is excluded from the placeholder-resend
   * path and has no ciphertext). Listen on the raw socket only for that exact
   * stanza with no decryptable payload so a view-once message still surfaces
   * as an honest placeholder instead of vanishing. Ordinary `view_once` stubs
   * carry `key.isViewOnce` and do reach `messages.upsert`, so they are left to
   * the normal path and cannot be emitted twice here.
   */
  private attachViewOnceUnavailableListener(sock: WASocket): void {
    const ws = (sock as unknown as {
      ws?: { on?: (event: string, handler: (node: unknown) => void) => void };
    }).ws;
    if (typeof ws?.on !== "function") return;
    ws.on("CB:message", (node) => {
      try {
        const synthetic = unavailableViewOnceMessageFromNode(
          node,
          this.selfIdentity(),
        );
        if (synthetic === null) return;
        this.logger.warn(
          {
            messageId: synthetic.key.id,
            chatId: synthetic.key.remoteJid,
            unavailableType: "view_once_unavailable_fanout",
          },
          "surfacing WhatsApp view-once unavailable stanza as a placeholder",
        );
        void this.handleMessagesUpsert({
          messages: [synthetic],
          type: "notify",
        }).catch((error) =>
          this.logHandlerError("view-once unavailable stanza", error),
        );
      } catch (error) {
        this.logHandlerError("view-once unavailable stanza", error);
      }
    });
  }

  /**
   * Drop the identity left by an unfinished pairing, in memory and on disk, so
   * the socket reconnect starts as a fresh unregistered client.
   */
  private resetUnpairedIdentity(): void {
    const creds = this.authState?.creds;
    if (creds === undefined || creds.registered) return;
    if (!clearUnregisteredIdentity(creds)) return;
    this.scheduleSave();
  }

  /**
   * WhatsApp revoked the device (or rejected a half-paired identity). Deleting
   * both copies is the only way back: the next start can pair again.
   */
  private async wipeCreds(): Promise<void> {
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.pollFileTimer !== null) {
      clearTimeout(this.pollFileTimer);
      this.pollFileTimer = null;
    }
    this.dirty = false;
    this.pollFileDirty = false;
    const pollStore = this.pollStateStore();
    this.authState = null;
    this.keyStore = null;
    // A revoked/removed device starts over as a different identity: poll
    // secrets and ballots from the old session must not survive a re-pair.
    this.polls.clear();
    this.pendingPollBallots.clear();
    this.pollHistoryRequests.clear();
    try {
      await this.context.server.deleteCreds(
        this.context.internalBaseUrl,
        this.context.userId,
      );
    } catch (error) {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "failed to delete WhatsApp credentials",
      );
    }
    await pollStore?.clear();
    this.pollFileStore = null;
    this.pollStateKey = null;
  }

  private clearPairingTimer(): void {
    if (this.pairingTimer === null) return;
    clearTimeout(this.pairingTimer);
    this.pairingTimer = null;
  }

  private async handleConnectionUpdate(
    update: Partial<ConnectionState>,
    sock: WASocket,
  ): Promise<void> {
    if (sock !== this.sock) return;
    if (update.qr !== undefined && update.qr !== "") {
      if (this.pairingPhone !== null) {
        // Trade the QR for a pairing code; the person asked for the phone flow.
        // QR refs rotate every ~20 s, so only the first one starts the request.
        if (!this.pairingRequested) {
          this.pairingRequested = true;
          const phone = this.pairingPhone;
          this.updatePairingState({
            ...idlePairingState(),
            phase: "code_pending",
            phone_number: toE164(phone) ?? phone,
            can_refresh: false,
          });
          void this.requestPairingCode(phone).catch((error) =>
            this.logHandlerError("requestPairingCode", error),
          );
        }
        return;
      }
      this.setStatus({ state: "pairing", last_error: null });
      const qr: QrEventData = {
        qr: update.qr,
        expires_at: new Date(Date.now() + QR_TTL_MS).toISOString(),
      };
      this.updatePairingState({
        ...idlePairingState(),
        phase: "qr_ready",
        expires_at: qr.expires_at,
        can_refresh: false,
      });
      this.context.callbacks.onQr(qr);
    }

    if (update.connection === "connecting") {
      const registered = this.isRegisteredCreds();
      if (
        registered &&
        this.statusValue.state !== "connected" &&
        this.statusValue.state !== "reconnecting"
      ) {
        this.setStatus({ state: "reconnecting" });
      }
    }

    if (update.connection === "open") {
      if (sock !== this.sock) return;
      this.clearPairingTimer();
      this.clearPairingExpiryTimer();
      this.pairingPhone = null;
      this.pairingRequested = false;
      this.updatePairingState(idlePairingState());
      const phone = toE164(this.sock?.user?.id);
      this.setStatus({
        state: "connected",
        phone_number: phone,
        last_error: null,
      });
      // Names normally come from the app-state sync; fetch them directly once
      // per connection so a stale sync does not leave the inbox full of JIDs.
      void this.refreshGroupNames();
      // Store our own LID↔PN pair and warm the mapping cache for LIDs this
      // session already saw. Unknown pairs stay unknown.
      void this.seedLidMappings().catch((error) =>
        this.logHandlerError("seedLidMappings", error),
      );
      // A contact app-state failure from an earlier connection (or while the
      // socket was down) retries now that the socket is open.
      if (this.pendingAppStateRecovery.size > 0) {
        this.scheduleAppStateRecovery(500, true);
      }
      this.maybeStartInitialBackfill();
    }

    if (update.connection === "close") {
      if (sock !== this.sock) return;
      this.clearPairingTimer();
      this.clearPairingExpiryTimer();
      // Capture before the resets below: whether this socket was asking for a
      // phone number decides what the close means (`pairingCloseOutcome`).
      const phoneAttempt = this.pairingPhone !== null || this.pairingRequested;
      const previousPairing = this.pairingStateValue;
      const registered = this.isRegisteredCreds();
      this.pairingPhone = null;
      this.pairingRequested = false;
      // A code only exists for the socket that asked for it; a reopened socket
      // must start from a clean, unregistered identity.
      this.resetUnpairedIdentity();
      const error = update.lastDisconnect?.error;
      const statusCode = disconnectStatusCode(error);
      const outcome = pairingCloseOutcome({
        statusCode,
        registered,
        phoneAttempt,
        deviceRemoved: isDeviceRemoved(error),
        previousFailure:
          this.statusValue.state !== "connected" &&
          this.statusValue.last_error_code !== null,
      });
      // 515 is WhatsApp saying "you are paired, reconnect with the new
      // credentials". Treating it as an error would make a successful pairing
      // look like a failure and leave the phone on "Couldn't link device".
      const loggedOut = outcome.stop;
      this.sock = null;
      // Any reconnection gap means this device may have missed ballots that
      // WhatsApp will never resend; mark every cached tally as a lower bound
      // so the UI stops presenting it as the poll's real result.
      this.markPollTalliesPartial();
      if (this.manualStop) return;
      if (outcome.wipe) await this.wipeCreds();
      const keptErrorCode =
        outcome.stop && outcome.failure === null
          ? previousPairing.last_error_code
          : (outcome.failure?.code ?? null);
      const keptError =
        outcome.stop && outcome.failure === null
          ? (previousPairing.last_error ?? this.statusValue.last_error)
          : (outcome.failure?.message ?? null);
      this.updatePairingState({
        ...idlePairingState(),
        phase: outcome.stop ? "failed" : "idle",
        phone_number: phoneAttempt ? previousPairing.phone_number : null,
        last_error: outcome.quiet ? null : keptError,
        last_error_code: outcome.quiet ? null : keptErrorCode,
        can_refresh: false,
      });
      // Terminal outcomes surface as `error`; a retryable linked-account drop
      // is `reconnecting` (never a false `disconnected`); an unregistered
      // non-terminal drop stays in the pairing flow until its retry starts.
      const nextState = outcome.stop
        ? "error"
        : registered
          ? "reconnecting"
          : "pairing";
      this.setStatus({
        state: nextState,
        // `failure: null` on a stop means a more specific reason is already on
        // screen (a refused request); leave it there.
        last_error: outcome.quiet
          ? null
          : outcome.failure === null
            ? undefined
            : outcome.failure.message,
        last_error_code: outcome.failure === null ? undefined : outcome.failure.code,
      });
      this.context.callbacks.onDisconnect({
        loggedOut,
        error:
          outcome.failure?.message ??
          this.statusValue.last_error ??
          disconnectMessage(error),
      });
    }
  }

  /**
   * Ask WhatsApp for an 8-character code, the flow Baileys documents for
   * "Link with phone number". Called from the first `qr` update because that
   * is the first moment the socket can carry a node. `requestPairingCode` now
   * waits for WhatsApp's answer, so a refusal is a real error instead of a
   * code that was never registered.
   */
  private async requestPairingCode(phone: string): Promise<void> {
    await this.issuePairingCode(phone, false);
  }

  private async issuePairingCode(
    phone: string,
    refresh: boolean,
  ): Promise<boolean> {
    const sock = this.sock;
    if (sock === null) return false;
    if (this.pairingTimer !== null) {
      clearTimeout(this.pairingTimer);
      this.pairingTimer = null;
    }
    const previous = this.pairingStateValue;
    const phoneDigits = digitsOnlyPhone(phone) ?? phone;
    const phoneE164 = toE164(phoneDigits) ?? phoneDigits;
    this.updatePairingState({
      ...idlePairingState(),
      phase: "code_pending",
      phone_number: phoneE164,
      can_refresh: false,
    });
    let code: string | null = null;
    let failure: unknown = null;
    for (let attempt = 0; attempt < 3 && code === null; attempt += 1) {
      if (this.sock !== sock) return false;
      try {
        code = await sock.requestPairingCode(phoneDigits);
      } catch (error) {
        failure = error;
        // Rate limits and bad requests get worse with retries; only a dropped
        // frame is worth another try.
        if (!isRetryablePairingError(error)) break;
        await delay(1_500);
      }
    }
    if (code !== null) {
      // The code itself must never reach the log; the phone number and the
      // fact that WhatsApp answered are enough to debug a pairing attempt.
      this.logger.info(
        { phone: phoneE164 },
        "pairing code issued",
      );
      const issuedAtMs = Date.now();
      const issuedAt = new Date(issuedAtMs).toISOString();
      const expiresAt = new Date(issuedAtMs + PAIRING_CODE_TTL_MS).toISOString();
      this.pairingPhone = phoneDigits;
      this.pairingRequested = true;
      this.updatePairingState({
        ...idlePairingState(issuedAtMs),
        phase: "code_ready",
        code,
        phone_number: phoneE164,
        issued_at: issuedAt,
        expires_at: expiresAt,
        can_refresh: true,
      });
      this.schedulePairingExpiry(expiresAt);
      try {
        this.context.callbacks.onPairingCode({
          code,
          phone_number: phoneE164,
          expires_at: expiresAt,
          issued_at: issuedAt,
        });
      } catch (error) {
        this.logger.warn(
          { error: safeErrorMessage(error) },
          "failed to emit pairing code",
        );
      }
      this.setStatus({
        state: "pairing",
        phone_number: phoneE164,
        last_error: null,
      });
      return true;
    }
    const statusCode = errorStatusCode(failure);
    const refusal = pairingRequestFailure(statusCode);
    this.logger.warn(
      { error: safeErrorMessage(failure), statusCode, reason: refusal.code },
      "pairing code request failed",
    );
    const previousStillValid =
      refresh &&
      previous.phase === "code_ready" &&
      previous.code !== null &&
      previous.expires_at !== null &&
      Date.parse(previous.expires_at) > Date.now();
    if (previousStillValid) {
      this.updatePairingState({
        ...previous,
        last_error: refusal.message,
        last_error_code: refusal.code,
        can_refresh: this.canRefreshPairing(),
        updated_at: nowRfc3339(),
      });
    } else {
      this.updatePairingState({
        ...idlePairingState(),
        phase: "failed",
        phone_number: phoneE164,
        last_error: refusal.message,
        last_error_code: refusal.code,
        can_refresh: this.canRefreshPairing(),
      });
    }
    this.setStatus({
      state: "pairing",
      phone_number: phoneE164,
      last_error: refusal.message,
      last_error_code: refusal.code,
    });
    return false;
  }

  private async handleMessagesUpsert(event: {
    messages: WAMessage[];
    type: "append" | "notify";
  }): Promise<void> {
    for (const message of event.messages) {
      try {
        if (this.skipMediaDualUploadCompanion(message)) continue;
        this.cacheMessage(message);
        const { remoteId: chatId } = await this.resolveChatForKey(message.key);
        if (chatId === "") continue;

        const content = normalizeMessageContent(message.message);

        if (isStatusBroadcast(chatId)) {
          await this.handleStatusMessage(message, content);
          continue;
        }

        const pollUpdate = extractPollUpdate(content);
        if (pollUpdate !== null) {
          await this.handlePollVote(message, pollUpdate);
          continue;
        }

        const pin = extractPinInfo(message.message, message.key);
        if (pin !== null) {
          this.handlePinMessage(chatId, message, pin);
          continue;
        }

        const protocol = extractProtocolInfo(content);
        if (protocol !== null) {
          this.handleProtocol(chatId, protocol);
          continue;
        }

        const data = await this.buildMessageEvent(message, {
          historical: event.type === "append",
        });
        if (data !== null) {
          this.emit({ type: "message", data });
        }
      } catch (error) {
        this.logHandlerError("messages.upsert[message]", error);
      }
    }
  }

  /**
   * Live status/story update. Emitted as `status` rather than `message` so it
   * never pollutes the normal chat inbox; media is archived immediately
   * because the status disappears after 24 hours.
   */
  private async handleStatusMessage(
    message: WAMessage,
    content: ReturnType<typeof normalizeMessageContent>,
  ): Promise<void> {
    const pollUpdate = extractPollUpdate(content);
    if (pollUpdate !== null) {
      // Status polls are rare; ignore their votes rather than emitting an
      // event against a message the server never received.
      return;
    }
    const data = await this.buildMessageEvent(message, {
      historical: false,
      forceMedia: true,
    });
    if (data === null) return;
    this.emit({
      type: "status",
      data: {
        chat: {
          remote_id: data.chat.remote_id,
          title: "Status",
          kind: data.chat.kind,
        },
        message: data.message,
      },
    });
  }

  /** Decrypt and apply one native poll vote. */
  private async handlePollVote(
    message: WAMessage,
    update: NonNullable<ReturnType<typeof extractPollUpdate>>,
  ): Promise<void> {
    let state = this.polls.get(update.pollMessageId);
    if (state === undefined) {
      state = await this.recoverPollStateFromCache(update.pollMessageId);
    }
    if (state === undefined) {
      // The creation message may have arrived before this session, or its
      // state file was lost. Keep the sealed ballot and ask the phone to
      // resend the poll from history; when the creation message lands it is
      // registered and the pending ballot is replayed.
      this.stashPendingPollBallot(update.pollMessageId, {
        kind: "encrypted",
        message,
        update,
      });
      await this.requestPollHistory(
        update.pollMessageId,
        this.pollHistoryKey(update, message),
        update.timestampMs ?? timestampToMs(message.messageTimestamp),
        message.key,
      );
      this.logger.debug(
        { pollMessageId: update.pollMessageId },
        "poll vote for an unknown poll; requested poll history",
      );
      return;
    }

    if (this.applyEncryptedPollBallot(state, message, update)) return;
    // The ballot is sealed for one concrete PN/LID pair, and the keys often
    // carry only one form. Ask the LID store for the counterparts and retry.
    const aliases = await this.pollJidAliases([
      state.creatorJid,
      ...this.jidAlternates(state.key, state.creatorJid),
      ...this.jidAlternates(message.key, getKeyAuthor(message.key, this.meId())),
    ]);
    if (!this.applyEncryptedPollBallot(state, message, update, aliases)) {
      // The poll body is known but its secret is not (yet). Keep the ballot
      // and ask the phone for the creation message so a later history replay
      // can recover the secret and replay it.
      this.stashPendingPollBallot(update.pollMessageId, {
        kind: "encrypted",
        message,
        update,
      });
      await this.requestPollHistory(
        update.pollMessageId,
        this.pollHistoryKey(update, message),
        update.timestampMs ?? timestampToMs(message.messageTimestamp),
        message.key,
      );
      this.logger.warn(
        { pollMessageId: update.pollMessageId },
        "failed to decrypt poll vote: no JID form or secret opened the ballot",
      );
    }
  }

  /**
   * Open and apply one sealed ballot against a known poll. Returns false when
   * no secret or JID form opened it, so the caller can log/retry honestly.
   */
  private applyEncryptedPollBallot(
    state: PollSessionState,
    message: WAMessage,
    update: NonNullable<ReturnType<typeof extractPollUpdate>>,
    aliases: ReadonlyMap<string, string> = new Map(),
  ): boolean {
    const meId = this.meId();
    const voterJid = getKeyAuthor(message.key, meId);
    if (voterJid === "") {
      this.logger.debug(
        { pollMessageId: update.pollMessageId },
        "poll vote without a voter; ignoring",
      );
      return false;
    }

    // Try the secret this session holds first, then the one WA repeats on the
    // ballot envelope, then the secret Baileys saved in its message-secret
    // store. A poll imported from history may arrive without its secret, and
    // WhatsApp never resends the creation message.
    const secrets: Uint8Array[] = [];
    const addSecret = (
      secret: Uint8Array | null | undefined,
    ): void => {
      if (
        secret !== null &&
        secret !== undefined &&
        secret.length > 0 &&
        !secrets.some((candidate) => bytesEqual(candidate, secret))
      ) {
        secrets.push(secret);
      }
    };
    addSecret(state.encKey);
    addSecret(getMessageSecret(message.message));
    addSecret(extractPollSecret(message.message));
    addSecret(this.storedPollSecret(update.pollMessageId));
    if (secrets.length === 0) {
      // Best effort: with no secret the tally cannot be counted, so it stays a
      // lower bound (the poll's `counts_partial` flag) instead of a guess.
      this.logger.warn(
        { pollMessageId: update.pollMessageId },
        "poll vote cannot be decrypted without the poll message secret",
      );
      return false;
    }

    // The creator and voter can be stored in different JID forms (PN vs LID);
    // the alternates on the keys are the bridge's only mapping between them.
    const withAliases = (jids: string[]): string[] =>
      jids.flatMap((jid) => {
        const alias = aliases.get(normalizeUserJid(jid));
        return alias === undefined ? [jid] : [jid, alias];
      });
    const creatorJids = withAliases([
      state.creatorJid,
      ...this.jidAlternates(state.key, state.creatorJid),
    ]);
    const voterJids = withAliases([
      voterJid,
      ...this.jidAlternates(message.key, voterJid),
    ]);
    for (const secret of secrets) {
      const hashes = openPollVote(update.vote, {
        pollMessageId: update.pollMessageId,
        pollCreatorJid: state.creatorJid,
        voterJid,
        messageSecret: secret,
        creatorJids,
        voterJids,
      });
      if (hashes === null) continue;
      if (state.encKey === null || !bytesEqual(state.encKey, secret)) {
        state.encKey = secret;
        this.persistPoll(state);
        this.logger.debug(
          { pollMessageId: update.pollMessageId },
          "recovered the poll message secret from a ballot",
        );
      }
      // The ballot carries the voter's own profile name; keep it before the
      // ballot is published so the voter list can show a person, not a JID.
      this.rememberVoterName(state, voterJid, message.pushName);
      this.applyBallotHashes(state, voterJid, hashes);
      return true;
    }
    return false;
  }

  /** LID↔PN counterparts of poll authors and voters, in both directions. */
  private async pollJidAliases(
    jids: ReadonlyArray<string | null | undefined>,
  ): Promise<Map<string, string>> {
    const known = [
      ...new Set(
        jids
          .filter((jid): jid is string => typeof jid === "string" && jid !== "")
          .map((jid) => normalizeUserJid(jid)),
      ),
    ];
    const aliases = new Map<string, string>();
    const link = (lid: string, pn: string): void => {
      aliases.set(lid, pn);
      aliases.set(pn, lid);
    };
    const me = this.sock?.user;
    if (me?.id !== undefined && me.lid !== undefined && me.lid !== "") {
      link(normalizeUserJid(me.lid), normalizeUserJid(me.id));
    }
    for (const [lid, pn] of await this.pnsForLids(known)) link(lid, pn);
    const mapping = this.lidMapping();
    const pns = known.filter(
      (jid) => jid.endsWith("@s.whatsapp.net") && !aliases.has(jid),
    );
    if (pns.length > 0 && typeof mapping?.getLIDsForPNs === "function") {
      try {
        for (const pair of (await mapping.getLIDsForPNs(pns)) ?? []) {
          link(normalizeUserJid(pair.lid), normalizeUserJid(pair.pn));
        }
      } catch (error) {
        this.logger.debug(
          { count: pns.length, error: safeErrorMessage(error) },
          "poll LID lookup failed",
        );
      }
    }
    return aliases;
  }

  /** Key JIDs of one author: stored form, alternates, and our own LID. */
  private jidAlternates(key: WAMessageKey, jid: string): string[] {
    const candidates: Array<string | null | undefined> = [
      key.participant,
      key.participantAlt,
      key.remoteJid,
      key.remoteJidAlt,
    ];
    const me = this.sock?.user;
    if (
      me !== undefined &&
      (jid === this.meId() ||
        (me.id !== undefined && jid === jidNormalizedUser(me.id)))
    ) {
      candidates.push(me.lid);
    }
    return candidates.filter(
      (candidate): candidate is string =>
        typeof candidate === "string" && candidate !== "",
    );
  }

  /** Apply poll updates delivered through `messages.update`. */
  private async applyPollUpdates(
    pollMessageId: string,
    updates: proto.IPollUpdate[],
    pollKey?: WAMessageKey,
  ): Promise<void> {
    let state = this.polls.get(pollMessageId);
    if (state === undefined) {
      state = await this.recoverPollStateFromCache(pollMessageId);
    }
    if (state === undefined) {
      // Baileys already decrypted the ballot, but without the poll body its
      // hashes cannot be mapped to option ids. Keep the decoded ballot and
      // ask the phone for the creation message from history.
      for (const update of updates) {
        if (update.vote === undefined || update.vote === null) continue;
        const voter = getKeyAuthor(update.pollUpdateMessageKey, this.meId());
        if (voter === "") continue;
        this.stashPendingPollBallot(pollMessageId, {
          kind: "hashes",
          voterJid: voter,
          hashes: extractPollVoteHashes({
            selectedOptions: update.vote.selectedOptions ?? [],
          }),
        });
      }
      if (pollKey !== undefined) {
        await this.requestPollHistory(
          pollMessageId,
          pollKey,
          Number(updates[0]?.senderTimestampMs ?? Date.now()),
          updates[0]?.pollUpdateMessageKey ?? null,
        );
      }
      this.logger.debug(
        { pollMessageId, count: updates.length },
        "poll update for an unknown poll; requested poll history",
      );
      return;
    }

    for (const update of updates) {
      if (update.vote === undefined || update.vote === null) continue;
      const voter = getKeyAuthor(update.pollUpdateMessageKey, this.meId());
      if (voter === "") continue;
      this.applyBallotHashes(
        state,
        voter,
        extractPollVoteHashes({
          selectedOptions: update.vote.selectedOptions ?? [],
        }),
      );
    }
  }

  /**
   * Recover a poll's state from the message cache (or a cached history copy)
   * before giving up. Returns the live state after registering it.
   */
  private async recoverPollStateFromCache(
    messageId: string,
  ): Promise<PollSessionState | undefined> {
    const existing = this.polls.get(messageId);
    if (existing !== undefined) return existing;
    const cached = this.messageCache.get(messageId);
    if (cached === undefined) return undefined;
    const content = normalizeMessageContent(cached.message);
    const extracted = extractPoll(content, messageId);
    if (extracted === null) return undefined;
    const { remoteId } = await this.resolveChatForKey(cached.key);
    const chatId =
      remoteId !== "" ? remoteId : normalizeUserJid(cached.key.remoteJid ?? "");
    if (chatId === "") return undefined;
    const secret =
      getMessageSecret(cached.message) ??
      extractPollSecret(cached.message) ??
      this.storedPollSecret(messageId) ??
      null;
    const partial = true;
    this.registerPoll({
      poll: withCountsPartial(extracted, partial),
      messageId,
      chatId,
      creatorJid: getKeyAuthor(cached.key, this.meId()) || this.meId(),
      key: cached.key,
      encKey: secret,
      partial,
      createdAtMs: timestampToMs(cached.messageTimestamp),
      ballots: new Map(),
      updatedAtMs: 0,
    });
    return this.polls.get(messageId);
  }

  /** Build a poll-history lookup key from a vote envelope. */
  private pollHistoryKey(
    update: NonNullable<ReturnType<typeof extractPollUpdate>>,
    message: WAMessage,
  ): WAMessageKey | null {
    const pollHistoryKey = update.pollKey;
    const remoteJid = pollHistoryKey?.remoteJid ?? message.key.remoteJid ?? undefined;
    if (remoteJid === undefined || remoteJid === "") return null;
    const remoteJidAlt =
      pollHistoryKey?.remoteJidAlt ?? message.key.remoteJidAlt ?? undefined;
    return {
      id: update.pollMessageId,
      remoteJid,
      fromMe: pollHistoryKey?.fromMe ?? false,
      ...(pollHistoryKey?.participant !== undefined
        ? { participant: pollHistoryKey.participant }
        : {}),
      ...(pollHistoryKey?.participantAlt !== undefined
        ? { participantAlt: pollHistoryKey.participantAlt }
        : {}),
      ...(remoteJidAlt !== undefined && remoteJidAlt !== ""
        ? { remoteJidAlt }
        : {}),
    };
  }

  /**
   * Ask the phone for an old poll creation message. Placeholder resend targets
   * the exact poll message; on-demand history is anchored at the newest known
   * message (the ballot) so the older poll message is inside its window.
   * Deduplicated per poll id so a burst of ballots does not spam requests.
   */
  private async requestPollHistory(
    pollMessageId: string,
    key: WAMessageKey | null,
    timestampMs: number | null,
    anchorKey: WAMessageKey | null = null,
  ): Promise<void> {
    const sock = this.sock;
    if (sock === null || key === null) return;
    if (key.remoteJid === undefined || key.remoteJid === null || key.remoteJid === "") {
      return;
    }
    const now = Date.now();
    const last = this.pollHistoryRequests.get(pollMessageId);
    if (last !== undefined && now - last < 60_000) return;
    this.pollHistoryRequests.set(pollMessageId, now);
    if (this.pollHistoryRequests.size > 200) {
      const oldest = this.pollHistoryRequests.keys().next();
      if (!oldest.done) this.pollHistoryRequests.delete(oldest.value);
    }
    if (typeof sock.requestPlaceholderResend === "function") {
      try {
        await sock.requestPlaceholderResend(key);
      } catch (error) {
        this.logger.debug(
          { pollMessageId, error: safeErrorMessage(error) },
          "poll placeholder resend request failed",
        );
      }
    }
    if (typeof sock.fetchMessageHistory !== "function") return;
    try {
      await sock.fetchMessageHistory(
        50,
        anchorKey ?? key,
        timestampMs !== null && Number.isFinite(timestampMs)
          ? timestampMs
          : now,
      );
    } catch (error) {
      this.logger.debug(
        { pollMessageId, error: safeErrorMessage(error) },
        "on-demand poll history request failed",
      );
    }
  }

  /** Remember a ballot until its poll creation message is recovered. */
  private stashPendingPollBallot(
    pollMessageId: string,
    ballot: PendingPollBallot,
  ): void {
    let list = this.pendingPollBallots.get(pollMessageId);
    if (list === undefined) {
      if (this.pendingPollBallots.size >= 200) {
        const oldest = this.pendingPollBallots.keys().next();
        if (!oldest.done) this.pendingPollBallots.delete(oldest.value);
      }
      list = [];
      this.pendingPollBallots.set(pollMessageId, list);
    }
    if (list.length < 50) list.push(ballot);
  }

  /** Replay ballots that arrived before their poll creation message. */
  private flushPendingPollBallots(state: PollSessionState): void {
    const pending = this.pendingPollBallots.get(state.messageId);
    if (pending === undefined) return;
    this.pendingPollBallots.delete(state.messageId);
    const failed: PendingPollBallot[] = [];
    for (const ballot of pending) {
      if (ballot.kind === "hashes") {
        this.applyBallotHashes(state, ballot.voterJid, ballot.hashes);
        continue;
      }
      // If the recovered creation message still has no secret, keep the
      // sealed ballot for a later replay instead of losing the vote.
      if (!this.applyEncryptedPollBallot(state, ballot.message, ballot.update)) {
        failed.push(ballot);
      }
    }
    if (failed.length > 0) {
      this.pendingPollBallots.set(state.messageId, failed.slice(0, 50));
    }
  }

  /** Read the secret straight from a cached poll creation message, if any. */
  private async secretFromCachedPollMessage(
    messageId: string,
  ): Promise<Uint8Array | null> {
    const cached = this.messageCache.get(messageId);
    if (cached === undefined) return null;
    return (
      getMessageSecret(cached.message) ??
      extractPollSecret(cached.message) ??
      null
    );
  }

  /**
   * Read a poll secret Baileys itself saved in the auth key store under
   * `message-secret`. The bucket id ends with the escaped message id.
   */
  private storedPollSecret(messageId: string): Uint8Array | null {
    const bucket = this.keyStore?.readState("message-secret");
    if (!isRecord(bucket)) return null;
    const suffix = `_${escapeMessageSecretKeyPart(messageId)}`;
    for (const [id, value] of Object.entries(bucket)) {
      if (!id.endsWith(suffix)) continue;
      if (!isRecord(value)) continue;
      if (
        typeof value["expiresAtS"] === "number" &&
        value["expiresAtS"] <= Date.now() / 1000
      ) {
        continue;
      }
      const secret = decodeStoredSecretValue(value["secret"]);
      if (secret !== null && secret.length === 32) return secret;
    }
    return null;
  }

  /** One decrypted ballot: replace the voter's selection, or take it back. */
  private applyBallotHashes(
    state: PollSessionState,
    voterJid: string,
    hashes: string[],
  ): void {
    if (voterJid === "") return;
    if (
      hashes.length > 0 &&
      state.poll.options.length > 0 &&
      optionIdsFromHashes(state.poll.options, hashes).length === 0
    ) {
      // Decryption succeeded but the option hashes resolved to nothing: that
      // is a protocol mismatch, not a retraction, and would silently leave
      // the tally at zero.
      this.logger.warn(
        { pollMessageId: state.messageId, hashCount: hashes.length },
        "decrypted poll ballot matched no known poll option",
      );
    }
    this.publishBallots(
      state,
      applyDecryptedBallot(state.poll.options, state.ballots, voterJid, hashes),
    );
  }

  private applyBallot(
    state: PollSessionState,
    voterJid: string,
    optionIds: string[],
  ): void {
    if (voterJid === "") return;
    // Our own ballot: the linked account's profile name is the best label.
    this.rememberVoterName(state, voterJid, this.sock?.user?.name);
    const ballots = new Map(state.ballots);
    if (optionIds.length === 0) {
      ballots.delete(voterJid);
    } else {
      ballots.set(voterJid, optionIds);
    }
    this.publishBallots(state, ballots);
  }

  private publishBallots(
    state: PollSessionState,
    ballots: Map<string, string[]>,
  ): void {
    state.ballots = ballots;
    const poll = withVoterNames(
      pollWithBallots(state.poll, ballots),
      (voterId) => this.voterName(state, voterId),
    );
    state.poll = poll;
    this.persistPoll(state);
    this.emit({
      type: "poll_update",
      data: {
        chat_remote_id: state.chatId,
        message_remote_id: state.messageId,
        poll,
      },
    });
  }

  /** Remember a voter's display name; false when there was nothing new. */
  private rememberVoterName(
    state: PollSessionState,
    voterJid: string,
    name: string | null | undefined,
  ): boolean {
    const cleaned = sanitizeVoterName(name);
    if (voterJid === "" || cleaned === undefined) return false;
    const names = (state.voterNames ??= new Map<string, string>());
    if (names.get(voterJid) === cleaned) return false;
    names.set(voterJid, cleaned);
    return true;
  }

  /**
   * Best display name for a voter this session can produce.
   *
   * Contact names under the JID and its normalized form first (a saved contact
   * is more trustworthy than a self-asserted push name), then our own profile
   * name for our ballot (matched by both PN and LID), then a direct chat's
   * title, which is the peer's name, and finally the ballot's stored push
   * name. A group title is never a voter name, a raw JID is never returned,
   * and every name is trimmed/sanitized.
   */
  private voterName(
    state: PollSessionState,
    voterJid: string,
  ): string | undefined {
    const normalized = jidNormalizedUser(voterJid);
    const contact =
      sanitizeVoterName(this.contactNames.get(voterJid)) ??
      sanitizeVoterName(this.contactNames.get(normalized));
    if (contact !== undefined) return contact;

    const user = this.sock?.user;
    const normalizedVoter = normalized === "" ? voterJid : normalized;
    const selfIds = [user?.id, user?.lid, this.meId()]
      .filter((id): id is string => typeof id === "string" && id !== "")
      .map((id) => jidNormalizedUser(id));
    const isSelf =
      voterJid === this.meId() || selfIds.includes(normalizedVoter);
    if (isSelf) {
      // Our own ballot: the profile name wins over any push name, and never
      // fall through to the chat title, which names the peer in a direct chat.
      const own = sanitizeVoterName(user?.name);
      if (own !== undefined) return own;
      return sanitizeVoterName(state.voterNames?.get(voterJid));
    }

    if (chatKindFromJid(state.chatId) === "direct") {
      const title = sanitizeVoterName(this.chatTitles.get(state.chatId));
      if (title !== undefined) return title;
    }
    return sanitizeVoterName(state.voterNames?.get(voterJid));
  }

  private registerPoll(state: PollSessionState): void {
    const existing = this.polls.get(state.messageId);
    // The same poll can be registered twice: WhatsApp echoes a poll this
    // account created, history replays it, and a reconnect re-imports it. Keep
    // the ballots seen so far and the first secret instead of resetting them,
    // and never downgrade a "complete so far" tally back to a partial one.
    const ballots =
      existing === undefined
        ? new Map(state.ballots)
        : new Map([...state.ballots, ...existing.ballots]);
    const partial = state.partial || existing?.partial === true;
    // `pollWithBallots` rebuilds the voter list from ballots and drops names,
    // so fold every copy's names into one map first: the incoming copy wins,
    // the existing one fills gaps.
    const voterNames = new Map<string, string>();
    for (const voter of existing?.poll.voters ?? []) {
      const name = voter.name?.trim();
      if (name !== undefined && name !== "") voterNames.set(voter.id, name);
    }
    for (const [id, name] of existing?.voterNames ?? []) {
      const trimmed = name.trim();
      if (trimmed !== "") voterNames.set(id, trimmed);
    }
    for (const voter of state.poll.voters) {
      const name = voter.name?.trim();
      if (name !== undefined && name !== "") voterNames.set(voter.id, name);
    }
    for (const [id, name] of state.voterNames ?? []) {
      const trimmed = name.trim();
      if (trimmed !== "") voterNames.set(id, trimmed);
    }
    const merged: PollSessionState =
      existing === undefined
        ? { ...state, voterNames }
        : {
            ...state,
            poll: {
              ...withKnownOptionIds(state.poll, existing.poll.options),
              id: existing.poll.id,
            },
            encKey: state.encKey ?? existing.encKey,
            partial,
            ballots,
            voterNames,
          };
    merged.poll = withCountsPartial(
      withVoterNames(
        pollWithBallots(merged.poll, merged.ballots),
        (voterId) => this.voterName(merged, voterId),
      ),
      partial,
    );
    this.polls.set(state.messageId, merged);
    this.persistPoll(merged);
    if (this.polls.size > POLL_STATE_LIMIT) {
      const oldest = this.polls.keys().next();
      if (!oldest.done) {
        this.polls.delete(oldest.value);
        this.forgetPersistedPoll(oldest.value);
      }
    }
    if (this.pendingPollBallots.has(state.messageId)) {
      // Let the caller emit the message/history event first so the server has
      // the poll row before the recovered ballot's poll_update arrives.
      const timer = setTimeout(() => {
        const current = this.polls.get(state.messageId);
        if (current !== undefined) this.flushPendingPollBallots(current);
      }, 0);
      timer.unref?.();
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Poll persistence                                                        */
  /* ----------------------------------------------------------------------- */

  /**
   * Poll state lives in three places, all derived from the same session:
   * - in memory (`this.polls`) for live ballots,
   * - the auth key-value bucket (`ppipac:poll-state`) so it travels with the
   *   existing credentials copy,
   * - a dedicated per-user JSON file (`pollStateDir`, default `.run`), written
   *   atomically and debounced, so a credentials blob rotation/overflow cannot
   *   wipe poll secrets.
   *
   * Only the fields required to seal a ballot and rebuild the tally are stored.
   */
  private persistPoll(state: PollSessionState): void {
    state.updatedAtMs = Date.now();
    const polls = this.persistedPolls();
    if (polls === null) {
      this.schedulePollStateFileSave();
      return;
    }
    // Re-insert so the map's insertion order is least-recently-used first.
    delete polls[state.messageId];
    polls[state.messageId] = serializePollState(state);
    const ids = Object.keys(polls);
    for (const id of ids.slice(0, Math.max(0, ids.length - POLL_PERSIST_LIMIT))) {
      delete polls[id];
    }
    // The count cap does not bound the bytes: evict the oldest until the
    // encoded bucket fits, but always keep the poll just stored.
    let kept = Object.keys(polls);
    while (
      kept.length > 1 &&
      Buffer.byteLength(JSON.stringify({ polls }), "utf8") >
        POLL_PERSIST_MAX_BYTES
    ) {
      const oldest = kept[0]!;
      delete polls[oldest];
      kept = kept.slice(1);
    }
    this.keyStore?.writeState(POLL_STATE_BUCKET, { polls });
    this.schedulePollStateFileSave();
  }

  private forgetPersistedPoll(messageId: string): void {
    const polls = this.persistedPolls();
    if (polls === null || !(messageId in polls)) {
      this.schedulePollStateFileSave();
      return;
    }
    delete polls[messageId];
    this.keyStore?.writeState(POLL_STATE_BUCKET, { polls });
    this.schedulePollStateFileSave();
  }

  private persistedPolls(): Record<string, unknown> | null {
    const store = this.keyStore;
    if (store === null) return null;
    const bucket = store.readState(POLL_STATE_BUCKET);
    if (isRecord(bucket) && isRecord(bucket["polls"])) return bucket["polls"];
    return {};
  }

  private loadPersistedPolls(): void {
    const store = this.keyStore;
    if (store === null) return;
    const bucket = store.readState(POLL_STATE_BUCKET);
    if (!isRecord(bucket) || !isRecord(bucket["polls"])) return;
    for (const [messageId, value] of Object.entries(bucket["polls"])) {
      const state = parsePersistedPollState(messageId, value);
      if (state === null) {
        this.logger.debug(
          { pollMessageId: messageId },
          "discarding unreadable persisted poll state",
        );
        continue;
      }
      this.polls.set(
        messageId,
        mergePollStates(
          this.polls.get(messageId),
          this.restoredPollPartial(state),
        ),
      );
    }
  }

  /** Load the dedicated poll state file once per session start. */
  private async loadPersistedPollFile(): Promise<void> {
    const store = this.pollStateStore();
    if (store === null) return;
    const states = await store.load();
    for (const [messageId, state] of states) {
      this.polls.set(
        messageId,
        mergePollStates(
          this.polls.get(messageId),
          this.restoredPollPartial(state),
        ),
      );
    }
    if (states.size > 0) {
      this.logger.debug({ count: states.size }, "loaded persisted poll state");
    }
  }

  /**
   * Ballots that arrived while the bridge was down are never resent, so a
   * poll restored from persistence can never carry a complete tally.
   */
  private restoredPollPartial(state: PollSessionState): PollSessionState {
    return {
      ...state,
      partial: true,
      poll: withCountsPartial(state.poll, true),
    };
  }

  private pollStateStore(): PollStateFileStore | null {
    if (this.pollFileStore !== null) return this.pollFileStore;
    const path = pollStateFilePath(
      this.context.config.pollStateDir,
      this.context.userId,
    );
    if (path === null) return null;
    const key =
      this.pollStateKey ??
      (this.authState !== null
        ? derivePollStateKey(this.authState.creds)
        : null);
    if (key === null) return null;
    this.pollStateKey = key;
    this.pollFileStore = new PollStateFileStore(path, this.logger, key);
    return this.pollFileStore;
  }

  private schedulePollStateFileSave(): void {
    if (this.disposed) return;
    if (this.pollStateStore() === null) return;
    this.pollFileDirty = true;
    if (this.pollFileTimer !== null) return;
    const delay = Math.max(
      50,
      Math.min(this.context.config.credentialSaveDebounceMs, 2_000),
    );
    this.pollFileTimer = setTimeout(() => {
      this.pollFileTimer = null;
      void this.flushPollStateFile();
    }, delay);
    this.pollFileTimer.unref?.();
  }

  private async flushPollStateFile(): Promise<void> {
    if (this.pollFileTimer !== null) {
      clearTimeout(this.pollFileTimer);
      this.pollFileTimer = null;
    }
    if (!this.pollFileDirty) return;
    const store = this.pollStateStore();
    if (store === null) return;
    this.pollFileDirty = false;
    try {
      await store.save(this.polls);
      this.pollFileRetryDelayMs = 0;
    } catch (error) {
      this.pollFileDirty = true;
      const base = Math.max(1_000, this.context.config.credentialSaveDebounceMs);
      const delay = Math.min(
        60_000,
        this.pollFileRetryDelayMs === 0 ? base : this.pollFileRetryDelayMs * 2,
      );
      this.pollFileRetryDelayMs = delay;
      this.logger.warn(
        { error: safeErrorMessage(error), retryInMs: delay },
        "failed to persist poll state",
      );
      // Retry like credentials do: losing poll secrets is not recoverable.
      // Back off so an unwritable directory cannot flood the log every second.
      if (
        !this.disposed &&
        this.pollFileTimer === null &&
        this.pollStateStore() !== null
      ) {
        this.pollFileTimer = setTimeout(() => {
          this.pollFileTimer = null;
          void this.flushPollStateFile();
        }, delay);
        this.pollFileTimer.unref?.();
      }
    }
  }

  /**
   * A link that dropped cannot trust the tallies it holds: WhatsApp delivers
   * each ballot once, to the devices connected at that moment, and never
   * resends it. Flip the cached polls to "lower bound" without spamming an
   * event per poll — the next history import or ballot publishes the flag.
   */
  private markPollTalliesPartial(): void {
    for (const state of this.polls.values()) {
      if (state.partial) continue;
      state.partial = true;
      state.poll = withCountsPartial(state.poll, true);
      // Persist like any other mutation so a restart cannot restore a stale
      // confident tally from the sidecar file or credentials bucket.
      this.persistPoll(state);
    }
  }

  private meId(): string {
    return jidNormalizedUser(this.sock?.user?.id ?? "");
  }
  private async handleMessagesUpdate(updates: WAMessageUpdate[]): Promise<void> {
    for (const update of updates) {
      const { remoteId: chatId } = await this.resolveChatForKey(update.key);
      const messageId = update.key.id;
      if (chatId === "" || messageId === undefined || messageId === null) {
        continue;
      }

      const changed = update.update;
      // WhatsApp rejected a stanza this device sent. Baileys reports that as
      // `WAMessageStatus.ERROR` with the server code in `messageStubParameters`;
      // 479 (`smax-invalid`, "stanza rejected by server") is what the group
      // send without sender-key distribution got. The receipt mapper only knows
      // sent/delivered/read, so without this branch the update is dropped and
      // the bubble keeps the tick from the earlier ack — a silent loss.
      if (changed.status === proto.WebMessageInfo.Status.ERROR) {
        const code = Array.isArray(changed.messageStubParameters)
          ? (changed.messageStubParameters[0] ?? null)
          : null;
        this.logger.warn(
          { chatId, messageId, error: code },
          "WhatsApp rejected a message this device sent",
        );
        this.emit({
          type: "receipt",
          data: receiptEvent(
            chatId,
            [messageId],
            "failed",
            timestampToRfc3339(changed.messageTimestamp ?? Date.now()),
          ),
        });
        continue;
      }
      if (changed.messageStubType === proto.WebMessageInfo.StubType.REVOKE) {
        this.emit({
          type: "message_delete",
          data: {
            chat_remote_id: chatId,
            message_remote_id: messageId,
            deleted_at: timestampToRfc3339(
              changed.messageTimestamp ?? Date.now(),
            ),
            reason: "revoked",
          },
        });
      }

      const content = normalizeMessageContent(changed.message);
      const protocol = extractProtocolInfo(content);
      if (protocol !== null) {
        this.handleProtocol(chatId, protocol);
      }

      if (
        Array.isArray(changed.pollUpdates) &&
        changed.pollUpdates.length > 0
      ) {
        await this.applyPollUpdates(messageId, changed.pollUpdates, update.key);
      }

      const editedWrapper = changed.message?.editedMessage;
      if (editedWrapper !== undefined && editedWrapper !== null) {
        const edited = normalizeMessageContent(editedWrapper.message);
        const text = extractText(edited);
        this.emit({
          type: "message_update",
          data: {
            chat_remote_id: chatId,
            message_remote_id: messageId,
            ...(text !== null ? { text } : {}),
            edited_at: timestampToRfc3339(
              changed.messageTimestamp ?? Date.now(),
            ),
          },
        });
      }

      if (changed.status !== undefined && changed.status !== null) {
        const status = mapReceiptStatus(changed.status);
        if (status !== null) {
          this.emit({
            type: "receipt",
            data: receiptEvent(
              chatId,
              [messageId],
              status,
              timestampToRfc3339(
                changed.messageTimestamp ?? Date.now(),
              ),
            ),
          });
        }
      }
    }
  }

  private handleProtocol(
    fallbackChatId: string,
    protocol: ReturnType<typeof extractProtocolInfo>,
  ): void {
    if (protocol === null) return;
    const targetId = protocol.targetId;
    if (targetId === null) return;

    if (protocol.type === proto.Message.ProtocolMessage.Type.REVOKE) {
      this.emit({
        type: "message_delete",
        data: {
          chat_remote_id: fallbackChatId,
          message_remote_id: targetId,
          deleted_at: nowRfc3339(),
          reason: "revoked",
        },
      });
      return;
    }

    if (
      protocol.type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT ||
      protocol.editedMessage !== null
    ) {
      const text = extractText(protocol.editedMessage);
      this.emit({
        type: "message_update",
        data: {
          chat_remote_id: fallbackChatId,
          message_remote_id: targetId,
          ...(text !== null ? { text } : {}),
          edited_at:
            protocol.timestampMs === null
              ? nowRfc3339()
              : timestampToRfc3339(protocol.timestampMs),
        },
      });
    }
  }

  private handlePinMessage(
    chatId: string,
    message: WAMessage,
    pin: ExtractedPinInfo,
  ): void {
    const dedupeKey =
      typeof message.key.id === "string" && message.key.id !== ""
        ? `${message.key.id}:${pin.targetId}:${pin.type}`
        : `${pin.targetId}:${pin.type}:${pin.senderTimestampMs ?? ""}`;
    if (!this.rememberPinEvent(dedupeKey)) return;

    const sender = resolveMessageSender({
      chatId,
      participant: message.participant ?? message.key.participant,
      participantAlt: message.key.participantAlt,
      pushName: message.pushName,
      nameFor: (id) => this.contactNames.get(id),
    });
    const pinnedAt = timestampToRfc3339(pin.senderTimestampMs ?? Date.now());
    const durationSeconds =
      pin.pinned && pin.durationSeconds !== null && pin.durationSeconds > 0
        ? pin.durationSeconds
        : undefined;
    const expiresAt =
      pin.pinned && durationSeconds !== undefined
        ? new Date(Date.parse(pinnedAt) + durationSeconds * 1000).toISOString()
        : null;
    this.emit({
      type: "message_pin",
      data: {
        chat_remote_id: chatId,
        message_remote_id: pin.targetId,
        pinned: pin.pinned,
        pinned_at: pinnedAt,
        ...(durationSeconds === undefined
          ? {}
          : { duration_seconds: durationSeconds }),
        expires_at: expiresAt,
        ...(sender.id === "" ? {} : { actor_remote_id: sender.id }),
        ...(sender.name === "" ? {} : { actor_name: sender.name }),
        from_me: message.key.fromMe === true,
      },
    });
  }

  private rememberPinEvent(key: string): boolean {
    if (this.seenPinEvents.has(key)) return false;
    this.seenPinEvents.add(key);
    if (this.seenPinEvents.size > SEEN_PIN_EVENTS_LIMIT) {
      const oldest = this.seenPinEvents.values().next();
      if (!oldest.done) this.seenPinEvents.delete(oldest.value);
    }
    return true;
  }

  private async handleReactions(
    reactions: Array<{ key: WAMessageKey; reaction: proto.IReaction }>,
  ): Promise<void> {
    for (const entry of reactions) {
      // No `remoteJidAlt` here: the key belongs to the *target* message, so its
      // alt is the target sender's twin, not the chat's.
      const { remoteId: chatId } = await this.resolveChat(
        entry.key.remoteJid ?? "",
      );
      const targetId = entry.key.id;
      if (chatId === "" || targetId === undefined || targetId === null) {
        continue;
      }
      const reaction = entry.reaction;
      this.emit({
        type: "reaction",
        data: reactionEvent(chatId, targetId, reaction),
      });
    }
  }

  private async handleReceipts(
    receipts: MessageUserReceiptUpdate[],
  ): Promise<void> {
    const entries: ReceiptEntry[] = [];

    for (const entry of receipts) {
      const { remoteId: chatId } = await this.resolveChat(
        entry.key.remoteJid ?? "",
      );
      const messageId = entry.key.id;
      if (chatId === "" || messageId === undefined || messageId === null) {
        continue;
      }
      // Group read receipts carry the participant who read the message. It is
      // the same LID/PN identity the server resolves for senders; a 1:1 ack
      // names the recipient, which the server ignores because reads are only
      // shown on group messages. Delivery/played receipts never name a reader.
      const mapped = receiptEntryFromBaileys(
        chatId,
        messageId,
        entry.receipt,
      );
      if (mapped === null) continue;
      entries.push(mapped);
    }

    for (const data of receiptEvents(entries)) {
      this.emit({ type: "receipt", data });
    }
  }

  private async handlePresence(presence: {
    id: string;
    presences: Record<
      string,
      { lastKnownPresence: string; lastSeen?: number }
    >;
  }): Promise<void> {
    const { remoteId: chatId } = await this.resolveChat(presence.id);
    for (const [participant, data] of Object.entries(presence.presences)) {
      const timestamp = timestampToRfc3339(data.lastSeen ?? Date.now());
      const senderId = canonicalUserId(participant);
      switch (data.lastKnownPresence) {
        case "composing":
        case "recording":
          this.emit({
            type: "typing",
            data: {
              chat_remote_id: chatId,
              sender_remote_id: senderId,
              is_typing: true,
              timestamp,
            },
          });
          break;
        case "paused":
          this.emit({
            type: "typing",
            data: {
              chat_remote_id: chatId,
              sender_remote_id: senderId,
              is_typing: false,
              timestamp,
            },
          });
          break;
        case "available":
        case "unavailable":
          this.emit({
            type: "presence",
            data: {
              chat_remote_id: chatId,
              sender_remote_id: senderId,
              status:
                data.lastKnownPresence === "available" ? "online" : "offline",
              timestamp,
            },
          });
          break;
        default:
          break;
      }
    }
  }

  private async handleContacts(
    contacts: Array<Partial<Contact>>,
  ): Promise<void> {
    const events = await this.mapContacts(contacts);
    for (const batch of chunk(events, 100)) {
      this.emit({ type: "contacts", data: { contacts: batch } });
    }
  }

  private async mapContacts(
    contacts: Array<Partial<Contact>>,
  ): Promise<ContactEventData[]> {
    // WhatsApp often states the LID/PN twin on a contact; keep it in the
    // socket's own store so later events can be canonicalised offline.
    await this.storeLidMappings(
      contacts.flatMap((contact) => {
        if (typeof contact.id !== "string" || contact.id === "") return [];
        const id = normalizeUserJid(contact.id);
        const pn =
          pnJidFromPhone(contact.phoneNumber) ??
          (id.endsWith("@s.whatsapp.net") ? id : null);
        const lid = isLidJid(id)
          ? id
          : typeof contact.lid === "string" && isLidJid(contact.lid)
            ? normalizeUserJid(contact.lid)
            : null;
        return lid === null || pn === null ? [] : [{ lid, pn }];
      }),
    );

    const lidIds = contacts
      .map((contact) => contact.id)
      .filter(
        (id): id is string => typeof id === "string" && isLidJid(id),
      );
    const pns = await this.pnsForLids(lidIds);

    const events: ContactEventData[] = [];
    for (const contact of contacts) {
      const rawId =
        typeof contact.id === "string" && contact.id !== ""
          ? normalizeUserJid(contact.id)
          : "";
      const lid =
        rawId !== "" && isLidJid(rawId)
          ? rawId
          : null;
      const lidTwin =
        typeof contact.lid === "string" && isLidJid(contact.lid)
          ? normalizeUserJid(contact.lid)
          : null;
      const pnForLid = lid === null ? null : (pns.get(lid) ?? null);
      const known = this.knownContactNameState([
        rawId,
        lidTwin ?? "",
        pnForLid ?? "",
      ]);
      const data = contactEvent(contact, pnForLid, known);
      if (data === null) continue;
      this.rememberContactNameState(
        [rawId, data.remote_id, data.lid_remote_id ?? "", pnForLid ?? ""],
        data,
      );
      const namePriority = contactNamePriority(data.name_source);
      this.rememberDirectoryEntry({
        remote_id: data.remote_id,
        ...(data.name === undefined ? {} : { title: data.name }),
        ...(data.name === undefined ? {} : { title_priority: namePriority }),
        ...(typeof contact.username === "string" && contact.username !== ""
          ? { username: contact.username }
          : {}),
        ...(data.phone_number === undefined ? {} : { phone: data.phone_number }),
        ...(typeof data.avatar_url === "string" && data.avatar_url !== ""
          ? { avatar_url: data.avatar_url }
          : {}),
        ...(data.lid_remote_id === undefined
          ? {}
          : { lid_remote_id: data.lid_remote_id }),
      });
      // A group or channel is a chat, not a person. A history sync lists every
      // conversation under `contacts`, so without this filter a group subject
      // would land in the name map a group message looks its sender up in.
      if (
        chatKindFromJid(data.remote_id) === "direct" &&
        data.name !== undefined
      ) {
        const ids = [
          data.remote_id,
          data.lid_remote_id ?? "",
          rawId,
          lidTwin ?? "",
        ];
        for (const id of ids) {
          if (id === "") continue;
          this.setContactName(id, data.name, namePriority);
        }
      }
      events.push(data);
    }
    return events;
  }

  private knownContactNameState(
    ids: readonly string[],
  ): KnownContactNameState | undefined {
    let state: KnownContactNameState | undefined;
    for (const id of ids) {
      if (id === "") continue;
      const found = this.contactNameStates.get(id);
      if (found === undefined) continue;
      state ??= {};
      if (state.saved_name === undefined && found.saved_name !== undefined) {
        state.saved_name = found.saved_name;
      }
      if (
        state.verified_name === undefined &&
        found.verified_name !== undefined
      ) {
        state.verified_name = found.verified_name;
      }
      if (state.notify_name === undefined && found.notify_name !== undefined) {
        state.notify_name = found.notify_name;
      }
    }
    return state;
  }

  private rememberContactNameState(
    ids: readonly string[],
    data: ContactEventData,
  ): void {
    for (const id of ids) {
      if (id === "") continue;
      const existing = this.contactNameStates.get(id) ?? {};
      const next: KnownContactNameState = {
        ...existing,
        ...(data.saved_name === undefined
          ? {}
          : { saved_name: data.saved_name }),
        ...(data.verified_name === undefined
          ? {}
          : { verified_name: data.verified_name }),
        ...(data.notify_name === undefined
          ? {}
          : { notify_name: data.notify_name }),
      };
      this.contactNameStates.set(id, next);
    }
  }

  private setContactName(id: string, name: string, priority: number): void {
    const existingPriority = this.contactNamePriorities.get(id) ?? -1;
    if (priority < existingPriority) return;
    this.contactNames.set(id, name);
    this.contactNamePriorities.set(id, priority);
  }

  private async handleChats(chats: Array<Partial<Chat>>): Promise<void> {
    for (const chat of chats) {
      const data = await this.chatEventFromConversation(chat);
      if (data !== null) this.emit({ type: "chat", data });
    }
  }

  private handleGroups(groups: Array<Partial<GroupMetadata>>): void {
    for (const group of groups) {
      const id = group.id;
      if (id === undefined || id === null || id === "") continue;
      const title = group.subject ?? this.chatTitles.get(id) ?? id;
      if (group.subject !== undefined && group.subject !== "") {
        this.groupSubjects.set(id, group.subject);
      }
      this.emit({
        type: "chat",
        data: {
          remote_id: id,
          title,
          kind: "group",
          ...(group.ephemeralDuration !== undefined &&
          group.ephemeralDuration !== null
            ? { ephemeral_seconds: group.ephemeralDuration }
            : {}),
        },
      });
      this.emit({
        type: "group",
        data: this.withKnownParticipantNames(groupEvent(group, this.chatTitles.get(id))),
      });
    }
  }

  /**
   * Group metadata often arrives without display names. Fill them from the
   * contact cache so the composer can offer `@Anna` instead of a bare JID.
   */
  private withKnownParticipantNames(data: GroupEventData): GroupEventData {
    if (data.participants === undefined) return data;
    return {
      ...data,
      participants: data.participants.map((participant) => {
        if (participant.name !== undefined) return participant;
        const name = this.contactNames.get(participant.remote_id);
        return name === undefined ? participant : { ...participant, name };
      }),
    };
  }

  private handleGroupParticipants(update: {
    id: string;
    author: string;
    participants: Array<Partial<GroupMetadata["participants"][number]>>;
    action: "add" | "remove" | "promote" | "demote" | "modify";
  }): void {
    const participants = update.participants
      .map((participant) => groupParticipant(participant))
      .filter((participant): participant is GroupParticipantData => participant !== null)
      .map((participant) => {
        if (participant.name !== undefined) return participant;
        const name = this.contactNames.get(participant.remote_id);
        return name === undefined ? participant : { ...participant, name };
      });
    const subject = this.groupSubjects.get(update.id);
    this.emit({
      type: "group",
      data: {
        remote_id: update.id,
        ...(subject !== undefined ? { subject } : {}),
        action: update.action,
        author_remote_id: update.author,
        ...(participants.length > 0 ? { participants } : {}),
      },
    });
  }

  private handleGroupJoinRequest(request: {
    id: string;
    author: string;
    participant: string;
    action: "created" | "revoked" | "rejected";
  }): void {
    this.emit({
      type: "group",
      data: {
        remote_id: request.id,
        action: "join_request",
        author_remote_id: request.author,
        participants: [
          {
            remote_id: request.participant,
            admin: null,
          },
        ],
      },
    });
  }

  private handleCalls(calls: WACallEvent[]): void {
    for (const call of calls) {
      // Call signalling only. Baileys is a linked device and cannot carry call
      // audio or place/answer calls.
      this.emit({ type: "call", data: callEvent(call) });
    }
  }

  private handleNewsletterReaction(event: {
    id: string;
    server_id: string;
    reaction: { code?: string; count?: number; removed?: boolean };
  }): void {
    this.emit({
      type: "newsletter",
      data: {
        remote_id: event.id,
        event: "reaction",
        message_remote_id: event.server_id,
        ...(event.reaction.code !== undefined
          ? { reaction_code: event.reaction.code }
          : {}),
        ...(event.reaction.count !== undefined
          ? { count: event.reaction.count }
          : {}),
        ...(event.reaction.removed !== undefined
          ? { reaction_removed: event.reaction.removed }
          : {}),
      },
    });
  }

  private async handleHistory(history: {
    chats: Chat[];
    contacts: Contact[];
    messages: WAMessage[];
  }): Promise<void> {
    const contacts = await this.mapContacts(history.contacts ?? []);
    for (const batch of chunk(contacts, 100)) {
      this.emit({ type: "contacts", data: { contacts: batch } });
    }

    const chats: ChatEventData[] = [];
    for (const conversation of history.chats ?? []) {
      const snapshot = await this.chatEventFromConversation(conversation);
      if (snapshot === null) continue;
      // Mark it: a history snapshot may be minutes old, and its unread count
      // must not clear unread the server raised after it was taken.
      const data: ChatEventData = { ...snapshot, historical: true };
      chats.push(data);
      this.emit({ type: "chat", data });
    }

    const messages: MessageEventData[] = [];
    if (this.context.config.importHistoryMessages) {
      // History arrives as stored `WAMessage`s: Baileys does not run its addon
      // decryptor over them, so every pending ballot is still sealed. Open the
      // ones this batch can open first, then emit each poll with the recovered
      // tally instead of a confident zero.
      this.historyBallots = null;
      try {
        const pollMessages = (history.messages ?? []).filter((message) => {
          const content = normalizeMessageContent(message.message);
          return (
            extractPollUpdate(content) !== null ||
            extractPoll(content, message.key.id ?? "") !== null
          );
        });
        const aliases = await this.pollJidAliases(
          pollMessages.flatMap((message) => {
            const pollId = extractPollUpdate(
              normalizeMessageContent(message.message),
            )?.pollMessageId;
            return [
              getKeyAuthor(message.key, this.meId()),
              ...this.jidAlternates(message.key, ""),
              pollId === undefined ? null : this.polls.get(pollId)?.creatorJid,
            ].filter((jid) => typeof jid === "string" && !jid.endsWith("@g.us"));
          }),
        );
        const recovered = decryptHistoryVotes(
          history.messages ?? [],
          this.meId(),
          (pollMessageId) => {
            const state = this.polls.get(pollMessageId);
            return state === undefined
              ? undefined
              : {
                  creatorJid: state.creatorJid,
                  messageSecret: state.encKey,
                };
          },
          (jid) => {
            const alias = aliases.get(normalizeUserJid(jid));
            return alias === undefined ? [] : [alias];
          },
        );
        this.historyBallots = recovered.ballots;
        if (recovered.undecrypted > 0) {
          this.logger.debug(
            { count: recovered.undecrypted },
            "history holds poll votes this bridge cannot decrypt",
          );
        }
        let mediaFailures = 0;
        let pauseHistoryMedia = false;
        for (const message of history.messages ?? []) {
          try {
            if (this.skipMediaDualUploadCompanion(message)) continue;
            this.cacheMessage(message);
            const { remoteId: chatId } = await this.resolveChatForKey(
              message.key,
            );
            if (chatId === "") continue;
            if (isStatusBroadcast(chatId)) continue;
            const content = normalizeMessageContent(message.message);
            if (content === undefined || content === null) continue;
            if (messageKindFromContent(content) === "system") continue;
            const data = await this.buildMessageEvent(message, {
              historical: true,
              ...(pauseHistoryMedia ? { skipMediaDownload: true } : {}),
            });
            const reason = data?.raw_metadata?.["media_unavailable_reason"];
            if (
              !pauseHistoryMedia &&
              typeof reason === "string" &&
              reason !== "history_skipped" &&
              reason !== "history_archive_paused"
            ) {
              mediaFailures += 1;
              if (mediaFailures >= 25) {
                pauseHistoryMedia = true;
                this.logger.warn(
                  { mediaFailures },
                  "pausing history media downloads after repeated failures",
                );
              }
            }
            if (data !== null) {
              // Do not emit one event per historical message: a 7k-message
              // re-pair flooded the dispatcher queue and the server's sync
              // delta. Chunk them into a small number of bulk events below.
              messages.push(data);
            }
          } catch (error) {
            this.logHandlerError("messaging-history.set[message]", error);
          }
        }
      } finally {
        this.historyBallots = null;
      }
    }

    // One history event (or a chunk of them) instead of per-message events.
    // The server ingests each chunk in one transaction and emits one update
    // per affected chat. Event ids are deterministic for the message content
    // so a retried/replayed identical chunk dedupes on the server.
    const batchSize = Math.max(
      1,
      this.context.config.historyMessageBatchSize,
    );
    const batches = messages.length === 0 ? [[]] : chunk(messages, batchSize);
    for (const [index, batch] of batches.entries()) {
      const data = {
        chats: index === 0 ? chats : [],
        contacts: index === 0 ? contacts : [],
        messages: batch,
      };
      const eventId =
        batch.length === 0
          ? undefined
          : `hist-${createHash("sha256")
              .update(
                batch
                  .map(
                    (entry) =>
                      `${entry.chat.remote_id}:${entry.message.remote_id}`,
                  )
                  .join("|"),
              )
              .digest("hex")
              .slice(0, 40)}`;
      this.emit({ type: "history", data }, eventId);
    }
  }

  /* ----------------------------------------------------------------------- */
  /* Normalization                                                           */
  /* ----------------------------------------------------------------------- */

  /**
   * Skip the second message WhatsApp uploads for HD/original media. It shares
   * the parent's caption and carries `messageContextInfo.messageAssociation`;
   * storing it makes every HD photo/video appear twice. Log only identifiers,
   * never content.
   */
  private skipMediaDualUploadCompanion(message: WAMessage): boolean {
    if (!isMediaDualUploadChild(message.message)) return false;
    const association = extractMessageAssociation(message.message);
    this.logger.debug(
      {
        messageId: message.key.id ?? null,
        associationType: association?.associationType ?? null,
        parentKey: association?.parentMessageId ?? null,
      },
      "skipping media dual-upload companion message",
    );
    return true;
  }

  /**
   * A view-once message whose media was withheld arrives as an unavailable
   * stub, not as content. Emit an honest placeholder row tied to the stanza
   * key instead of dropping it: no bytes were archived, the sender/group
   * attribution is the normal one, and the reason is kept for the app.
   */
  private async buildViewOnceUnavailableEvent(
    message: WAMessage,
    chatId: string,
    lidRemoteId: string | undefined,
    messageId: string,
  ): Promise<MessageEventData> {
    const sender = resolveMessageSender({
      chatId,
      participant: message.participant ?? message.key.participant,
      participantAlt: message.key.participantAlt,
      pushName: message.pushName,
      nameFor: (id) => this.contactNames.get(id),
    });
    const chat = this.chatRef(
      chatId,
      message.key.fromMe === true ? null : (message.pushName ?? null),
      lidRemoteId,
    );
    const stubParameters = Array.isArray(message.messageStubParameters)
      ? message.messageStubParameters.filter(
          (value): value is string => typeof value === "string",
        )
      : [];
    const stubType =
      typeof message.messageStubType === "number"
        ? message.messageStubType
        : null;
    return {
      chat,
      message: {
        remote_id: messageId,
        sender_remote_id: sender.id,
        sender_name: sender.name,
        timestamp: timestampToRfc3339(message.messageTimestamp),
        direction: message.key.fromMe === true ? "outgoing" : "incoming",
        // A withheld view-once item may be a photo or a video; claim neither.
        kind: "system",
        view_once: true,
        text: VIEW_ONCE_PLACEHOLDER_TEXT,
      },
      raw_metadata: {
        source: "baileys",
        content_type: "view_once_unavailable",
        media_unavailable: true,
        media_unavailable_reason: "view_once_unavailable",
        ...(stubType !== null ? { stub_type: stubType } : {}),
        ...(stubParameters.length > 0
          ? { stub_parameters: stubParameters }
          : {}),
      },
    };
  }

  private async buildMessageEvent(
    message: WAMessage,
    options: {
      historical: boolean;
      forceMedia?: boolean;
      /** History batch gave up archiving after too many media failures. */
      skipMediaDownload?: boolean;
    },
  ): Promise<MessageEventData | null> {
    const { remoteId: chatId, lidRemoteId } = await this.resolveChatForKey(
      message.key,
    );
    const messageId = message.key.id;
    if (chatId === "" || messageId === undefined || messageId === null) {
      return null;
    }

    const rawContent = message.message;
    if (this.skipMediaDualUploadCompanion(message)) return null;
    const viewOnceStub = isUnavailableViewOnceStub(message);
    const stubType =
      typeof message.messageStubType === "number"
        ? message.messageStubType
        : null;
    const stubParameters = Array.isArray(message.messageStubParameters)
      ? message.messageStubParameters.filter(
          (value): value is string => typeof value === "string",
        )
      : [];
    if (rawContent === undefined || rawContent === null) {
      if (viewOnceStub) {
        this.logger.warn(
          {
            chatId,
            messageId,
            isViewOnce: message.key.isViewOnce === true,
            stubType,
            stubParameters,
          },
          "emitting a placeholder for an unavailable view-once stub",
        );
        return this.buildViewOnceUnavailableEvent(
          message,
          chatId,
          lidRemoteId,
          messageId,
        );
      }
      if (stubType !== null || stubParameters.length > 0) {
        this.logger.warn(
          {
            chatId,
            messageId,
            isViewOnce: message.key.isViewOnce === true,
            stubType,
            stubParameters,
          },
          "dropping a WhatsApp stub with no content",
        );
      }
      return null;
    }

    const viewOnce =
      detectViewOnce(rawContent) || message.key.isViewOnce === true;
    const ephemeral = extractEphemeralInfo(
      rawContent,
      typeof message.ephemeralDuration === "number"
        ? message.ephemeralDuration
        : null,
    );
    const content = normalizeMessageContent(rawContent);
    if (content === undefined || content === null) {
      if (viewOnceStub) {
        this.logger.warn(
          {
            chatId,
            messageId,
            isViewOnce: message.key.isViewOnce === true,
            stubType,
            stubParameters,
          },
          "emitting a placeholder for an unavailable view-once stub",
        );
        return this.buildViewOnceUnavailableEvent(
          message,
          chatId,
          lidRemoteId,
          messageId,
        );
      }
      return null;
    }
    const contentType = getContentType(content);
    if (
      contentType === undefined ||
      contentType === "protocolMessage" ||
      isReactionContent(rawContent)
    ) {
      if (contentType === undefined && viewOnceStub) {
        return this.buildViewOnceUnavailableEvent(
          message,
          chatId,
          lidRemoteId,
          messageId,
        );
      }
      return null;
    }

    const kind = messageKindFromContent(content);
    // Anything the bridge cannot render (encrypted reactions, edits and
    // comments, poll votes, sender-key envelopes) still arrives in
    // `messages.upsert` before Baileys decodes the add-on. Storing it leaves an
    // empty "System notice" bubble, so skip it here; the history importer has
    // always done the same.
    if (kind === "system") return null;
    const text = extractText(content);
    const replyTo = extractReplyTo(content);
    const quotedSnapshot = extractQuotedSnapshot(content, {
      senderNameFor: (id) => this.contactNames.get(id) ?? null,
    });
    const mediaInfo = extractMediaInfo(content);
    // A WhatsApp placeholder is not a message: it stands in for content that
    // never arrived, and the real stanza carries the same id later. Storing it
    // turns the wait into a green bubble the app then refuses to replace.
    if (mediaInfo === null && isWhatsAppPlaceholder(text)) {
      this.logger.debug(
        { chatId, messageId },
        "skipping WhatsApp placeholder for a message that has not arrived",
      );
      return null;
    }
    let media: MediaRef | undefined;
    /** The stanza carries media but this bridge has no file for it. */
    let mediaUnavailable = false;
    /** Why it is missing, kept for the app's honest placeholder. */
    let mediaUnavailableReason: string | null = null;
    /** Size in bytes when the stanza or the download knows it. */
    let mediaUnavailableSize: number | null = null;

    if (mediaInfo !== null) {
      // A backfill target must archive its media even when the message came
      // from history sync and the flag would otherwise skip it.
      const backfillTarget = this.backfillWaiters.has(messageId);
      const shouldDownload =
        options.skipMediaDownload !== true &&
        (backfillTarget ||
          // Stickers are tiny and look broken as a file card, so archive them
          // even when the history import is told to skip media.
          mediaInfo.kind === "sticker" ||
          !options.historical ||
          viewOnce ||
          ephemeral.ephemeral ||
          options.forceMedia === true ||
          this.context.config.downloadHistoryMedia);
      if (!shouldDownload) {
        // Never a silent drop: count it, and say which flag would fix it.
        mediaUnavailable = true;
        mediaUnavailableReason =
          options.skipMediaDownload === true
            ? "history_archive_paused"
            : "history_skipped";
        mediaUnavailableSize = mediaInfo.fileLength ?? null;
        this.noteMediaSkippedHistory();
        this.logger.debug(
          { chatId, messageId, mediaKind: mediaInfo.kind },
          options.skipMediaDownload === true
            ? "skipping history media; archive paused after repeated failures"
            : "skipping history media; DOWNLOAD_HISTORY_MEDIA is not enabled",
        );
      } else {
        let buffer: Buffer | null = null;
        try {
          buffer = await this.downloadMediaBuffer(message);
          media = await uploadIncomingMedia(
            this.context.server,
            this.context.internalBaseUrl,
            this.context.userId,
            {
              buffer,
              info: mediaInfo,
              viewOnce,
            },
          );
          this.noteMediaDownloaded();
        } catch (error) {
          mediaUnavailable = true;
          const failure =
            error instanceof MediaFailureError
              ? error.failure
              : classifyMediaFailure(error);
          mediaUnavailableReason = describeMediaFailure(failure);
          mediaUnavailableSize =
            buffer?.length ?? mediaInfo.fileLength ?? null;
          this.noteMediaFailed(failure);
          this.logger.warn(
            {
              chatId,
              messageId,
              mediaKind: mediaInfo.kind,
              status: failure.status,
              reason: describeMediaFailure(failure),
              size: mediaUnavailableSize,
              historical: options.historical,
              error: safeErrorMessage(error),
            },
            "failed to archive WhatsApp media",
          );
          // Live media is often lost only because the vault is locked and the
          // server cannot encrypt the upload yet. Keep the message in memory
          // and retry after the owner unlocks, instead of leaving an empty
          // bubble forever. A stanza with no mediaKey can never work, and a
          // hard rejection (too large, bad MIME) will not fix itself.
          if (
            !options.historical &&
            failure.reason !== "no_media_key" &&
            !(failure.reason === "upload_failed" &&
              !isRetriableMediaFailure(failure))
          ) {
            this.enqueuePendingMedia(
              message,
              chatId,
              messageId,
              mediaInfo,
              viewOnce,
            );
          }
        }
      }
      this.resolveBackfillWaiter(
        messageId,
        media !== undefined ? "attached" : "failed",
      );
    }

    const extractedPoll = extractPoll(content, messageId);
    let pollState: BridgePoll | undefined;
    if (extractedPoll !== null) {
      // A poll this account created comes back as a device echo. WhatsApp ids
      // options by position while the server may have sent its own ids (UUIDs)
      // at creation, so keep the ids ppipac already knows.
      const known = this.polls.get(messageId);
      const poll =
        known === undefined
          ? extractedPoll
          : {
              ...withKnownOptionIds(extractedPoll, known.poll.options),
              // Keep the poll's server-facing UUID: a creation message echo
              // re-derives an id from the WhatsApp message id, which would
              // make later poll updates look like a different poll.
              id: known.poll.id,
            };
      // The secret WhatsApp seals every ballot of this poll with. Capture it
      // here, before any ballot can arrive: without it a vote can never be
      // opened.
      const secret =
        getMessageSecret(message.message) ??
        extractPollSecret(message.message) ??
        known?.encKey ??
        this.storedPollSecret(messageId) ??
        null;
      // Ballots are one-per-voter. Start from what this session already
      // counted, then fold in the updates riding on this message and the
      // votes decrypted from the history batch being imported.
      let ballots =
        known === undefined
          ? new Map<string, string[]>()
          : new Map(known.ballots);
      for (const [voter, optionIds] of this.ballotsFromPollUpdates(
        poll,
        message.pollUpdates ?? [],
      )) {
        ballots.set(voter, optionIds);
      }
      const history = this.historyBallots?.get(messageId);
      if (history !== undefined) {
        for (const [voter, hashes] of history) {
          ballots = applyDecryptedBallot(poll.options, ballots, voter, hashes);
        }
      }
      // WhatsApp never hands a device a tally it did not count itself. Only a
      // poll this account created via `sendPoll` (registered with
      // `partial: false`) starts complete; a poll first seen here, live or in
      // history, may already carry votes this bridge never received, and with
      // no secret not even the next ballot can be counted. Incoming polls are
      // therefore always a lower bound, never a confident zero.
      const pollCreatedAtMs = timestampToMs(message.messageTimestamp);
      const partial =
        options.historical ||
        known?.partial === true ||
        secret === null ||
        known === undefined;
      pollState = withCountsPartial(
        pollWithBallots(poll, ballots),
        partial,
      );
      this.registerPoll({
        poll: pollState,
        messageId,
        chatId,
        creatorJid: getKeyAuthor(message.key, this.meId()) || this.meId(),
        key: message.key,
        encKey: secret,
        // A replayed poll may predate votes this device never received.
        partial,
        createdAtMs: pollCreatedAtMs,
        ballots,
      });
    }

    const sender = resolveMessageSender({
      chatId,
      participant: message.participant ?? message.key.participant,
      participantAlt: message.key.participantAlt,
      pushName: message.pushName,
      nameFor: (id) => this.contactNames.get(id),
    });
    const chat = this.chatRef(
      chatId,
      message.key.fromMe === true ? null : (message.pushName ?? null),
      lidRemoteId,
    );

    const messageTimestampMs = timestampToMs(message.messageTimestamp);
    const expiresAt =
      ephemeral.durationSeconds !== null
        ? new Date(
            messageTimestampMs + ephemeral.durationSeconds * 1000,
          ).toISOString()
        : undefined;
    const status = mapMessageStatus(message.status);
    const echoedClientId =
      message.key.fromMe === true
        ? this.sendIdempotency.clientIdForRemote(messageId)
        : undefined;
    const bridgeMessage: BridgeMessage = {
      remote_id: messageId,
      sender_remote_id: sender.id,
      sender_name: sender.name,
      timestamp: timestampToRfc3339(message.messageTimestamp),
      direction: message.key.fromMe === true ? "outgoing" : "incoming",
      kind,
      view_once: viewOnce,
      ...(text !== null ? { text } : {}),
      ...(media !== undefined ? { media } : {}),
      ...(pollState !== undefined ? { poll: pollState } : {}),
      ...(replyTo !== null ? { reply_to_remote_id: replyTo } : {}),
      ...(quotedSnapshot !== null ? { quoted_snapshot: quotedSnapshot } : {}),
      ...(status !== undefined ? { status } : {}),
      ...(options.historical ? { historical: true } : {}),
      ...(ephemeral.ephemeral ? { ephemeral: true } : {}),
      ...(expiresAt !== undefined ? { expires_at: expiresAt } : {}),
      ...(message.starred === true ? { starred: true } : {}),
      ...(echoedClientId !== undefined ? { client_id: echoedClientId } : {}),
    };

    return {
      chat,
      message: bridgeMessage,
      raw_metadata: {
        source: "baileys",
        content_type: contentType,
        ...(echoedClientId !== undefined ? { client_id: echoedClientId } : {}),
        ...(mediaUnavailable ? { media_unavailable: true } : {}),
        ...(mediaUnavailableReason !== null
          ? { media_unavailable_reason: mediaUnavailableReason }
          : {}),
        ...(mediaUnavailableSize !== null
          ? { media_unavailable_size: mediaUnavailableSize }
          : {}),
        ...(ephemeral.durationSeconds !== null
          ? { ephemeral_seconds: ephemeral.durationSeconds }
          : {}),
      },
    };
  }

  private ballotsFromPollUpdates(
    poll: BridgePoll,
    updates: proto.IPollUpdate[],
  ): Map<string, string[]> {
    let ballots = new Map<string, string[]>();
    for (const update of updates) {
      const voter = getKeyAuthor(update.pollUpdateMessageKey, this.meId());
      if (voter === "") continue;
      ballots = applyDecryptedBallot(
        poll.options,
        ballots,
        voter,
        extractPollVoteHashes({
          selectedOptions: update.vote?.selectedOptions ?? [],
        }),
      );
    }
    return ballots;
  }

  private chatRef(
    chatId: string,
    pushName: string | null,
    lidRemoteId?: string,
  ): {
    remote_id: string;
    title: string;
    kind: "direct" | "group" | "channel" | "unknown";
    lid_remote_id?: string;
  } {
    const kind = chatKindFromJid(chatId);
    let title: string | undefined;
    if (kind === "group") {
      title = this.groupSubjects.get(chatId) ?? this.chatTitles.get(chatId);
      if (title === undefined) this.refreshGroupSubject(chatId);
    } else if (kind === "channel" || isNewsletterJid(chatId)) {
      title = this.chatTitles.get(chatId);
    } else {
      title =
        validContactName(this.contactNames.get(chatId)) ??
        validContactName(this.chatTitles.get(chatId)) ??
        validContactName(pushName) ??
        undefined;
    }
    return {
      remote_id: chatId,
      title: title === undefined || title === "" ? chatTitleFallback(chatId, kind) : title,
      kind,
      ...(lidRemoteId === undefined ? {} : { lid_remote_id: lidRemoteId }),
    };
  }

  /**
   * Fetch every participating group's subject in one go.
   *
   * The app-state sync carries group names, but it can fail to decrypt after a
   * long outage; this lookup does not depend on it, so the inbox recovers the
   * real names on the next connect instead of showing `+120363…`.
   */
  private async refreshGroupNames(): Promise<void> {
    const sock = this.sock;
    if (sock === null) return;
    try {
      const groups = await sock.groupFetchAllParticipating();
      for (const [jid, group] of Object.entries(groups)) {
        const subject = group.subject;
        if (typeof subject !== "string" || subject === "") continue;
        if (this.groupSubjects.get(jid) === subject) continue;
        this.groupSubjects.set(jid, subject);
        this.emit({
          type: "chat",
          data: { remote_id: jid, title: subject, kind: "group" },
        });
      }
    } catch (error) {
      this.logger.debug(
        { error: safeErrorMessage(error) },
        "could not fetch the participating group list",
      );
    }
  }

  /**
   * Ask WhatsApp for a group subject.
   *
   * Group names normally arrive through the app-state sync, which can be stale
   * or fail to decrypt (then every group shows up as a JID). A direct metadata
   * lookup works without app state, so the inbox gets the real name back.
   */
  private refreshGroupSubject(jid: string): void {
    if (this.groupSubjects.has(jid) || this.groupSubjectRequests.has(jid)) return;
    const sock = this.sock;
    if (sock === null) return;
    this.groupSubjectRequests.add(jid);
    void sock
      .groupMetadata(jid)
      .then((group) => {
        const subject = group.subject;
        if (typeof subject !== "string" || subject === "") return;
        if (this.groupSubjects.get(jid) === subject) return;
        this.groupSubjects.set(jid, subject);
        this.emit({
          type: "chat",
          data: { remote_id: jid, title: subject, kind: "group" },
        });
      })
      .catch((error: unknown) => {
        this.logger.debug(
          { chatId: jid, error: safeErrorMessage(error) },
          "could not fetch group subject",
        );
      })
      .finally(() => {
        this.groupSubjectRequests.delete(jid);
      });
  }

  private async chatEventFromConversation(
    chat: Partial<Chat>,
  ): Promise<ChatEventData | null> {
    const rawId = chat.id;
    if (rawId === undefined || rawId === null || rawId === "") return null;
    const { remoteId: id, lidRemoteId } = await this.resolveChat(rawId);
    if (id === "") return null;
    const kind = chatKindFromJid(id);
    const rawName = chat.name ?? undefined;
    const name =
      kind === "direct" ? validContactName(rawName) : rawName?.trim() || undefined;
    if (name !== undefined) this.chatTitles.set(id, name);
    const known =
      name ??
      (kind === "direct" ? validContactName(this.contactNames.get(id)) : undefined) ??
      (kind === "direct" ? validContactName(this.chatTitles.get(id)) : undefined) ??
      this.groupSubjects.get(id);
    const title = chatTitleFallback(id, kind, known);
    if (kind === "group" && title === "") this.refreshGroupSubject(id);
    const lastTimestamp =
      chat.conversationTimestamp ??
      (chat as Chat & { lastMessageRecvTimestamp?: number | null })
        .lastMessageRecvTimestamp;
    if (kind === "direct" && !isStatusBroadcast(id)) {
      const phone = toE164(id);
      this.rememberDirectoryEntry({
        remote_id: id,
        ...(title === "" ? {} : { title }),
        ...(lidRemoteId === undefined ? {} : { lid_remote_id: lidRemoteId }),
        ...(phone === null ? {} : { phone }),
        existing_chat: true,
        lastActivityMs:
          lastTimestamp !== undefined && lastTimestamp !== null
            ? timestampToMs(lastTimestamp)
            : 0,
      });
    }
    return {
      remote_id: id,
      title,
      kind,
      ...(lidRemoteId === undefined ? {} : { lid_remote_id: lidRemoteId }),
      ...(typeof chat.unreadCount === "number"
        ? { unread_count: chat.unreadCount }
        : {}),
      ...(lastTimestamp !== undefined && lastTimestamp !== null
        ? { last_message_at: timestampToRfc3339(lastTimestamp) }
        : {}),
      ...chatExtras(chat),
    };
  }

  /* ----------------------------------------------------------------------- */
  /* Helpers                                                                 */
  /* ----------------------------------------------------------------------- */

  /** Our own identity, both forms, straight from the socket (no lookup). */
  private selfIdentity(): SelfIdentity | null {
    const user = this.sock?.user;
    if (user === undefined) return null;
    return {
      lid: typeof user.lid === "string" && user.lid !== "" ? user.lid : null,
      pn: typeof user.id === "string" && user.id !== "" ? user.id : null,
    };
  }

  private lidMapping(): WASocket["signalRepository"]["lidMapping"] | null {
    return this.sock?.signalRepository?.lidMapping ?? null;
  }

  /**
   * LID → PN lookups against the socket's own store.
   *
   * `getPNForLID` never hits the network (unlike `getLIDForPN`, which does a
   * USync round-trip on a miss), so it is safe per message. A failure is a
   * miss, never an error: the event must still be emitted under its LID.
   */
  private lidResolver(): LidResolver {
    return async (lid) => {
      const mapping = this.lidMapping();
      if (mapping === null) return null;
      try {
        return await mapping.getPNForLID(lid);
      } catch (error) {
        this.logger.debug(
          { lid, error: safeErrorMessage(error) },
          "LID mapping lookup failed",
        );
        return null;
      }
    };
  }

  private async resolveChat(
    jid: string,
    alt?: string | null,
  ): Promise<ResolvedChatId> {
    return resolveChatId(jid, alt, this.lidResolver(), this.selfIdentity());
  }

  private async resolveChatForKey(key: WAMessageKey): Promise<ResolvedChatId> {
    return resolveChatIdForKey(key, this.lidResolver(), this.selfIdentity());
  }

  /** Write LID↔PN pairs Baileys already told us into its persistent store. */
  private async storeLidMappings(
    pairs: Array<{ lid: string; pn: string }>,
  ): Promise<void> {
    const mapping = this.lidMapping();
    if (mapping === null || pairs.length === 0) return;
    const seen = new Set<string>();
    const valid: Array<{ lid: string; pn: string }> = [];
    for (const pair of pairs) {
      const lid = lidLookupJid(pair.lid);
      const pn = normalizeUserJid(pair.pn);
      if (!lid.endsWith("@lid") || !pn.endsWith("@s.whatsapp.net")) continue;
      const key = `${lid}|${pn}`;
      if (seen.has(key)) continue;
      seen.add(key);
      valid.push({ lid, pn });
    }
    if (valid.length === 0) return;
    try {
      await mapping.storeLIDPNMappings(valid);
    } catch (error) {
      this.logger.debug(
        { count: valid.length, error: safeErrorMessage(error) },
        "could not persist LID mappings",
      );
    }
  }

  /**
   * Resolve a batch of LIDs from the store (cache → persisted keys, no
   * network). Returns normalized LID → normalized PN.
   */
  private async pnsForLids(lids: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    const mapping = this.lidMapping();
    if (mapping === null) return result;
    const unique = [
      ...new Set(
        lids.filter((lid) => isLidJid(lid)).map((lid) => normalizeUserJid(lid)),
      ),
    ];
    if (unique.length === 0) return result;
    try {
      const pairs = await mapping.getPNsForLIDs(unique.map(lidLookupJid));
      for (const pair of pairs ?? []) {
        const lid = normalizeUserJid(pair.lid);
        const pn = normalizeUserJid(pair.pn);
        if (!isLidJid(lid) || !pn.endsWith("@s.whatsapp.net")) continue;
        result.set(lid, pn);
      }
    } catch (error) {
      this.logger.debug(
        { count: unique.length, error: safeErrorMessage(error) },
        "batch LID lookup failed",
      );
    }
    return result;
  }

  /**
   * On connect: make sure our own LID↔PN pair is stored and warm the mapping
   * cache for the LIDs this session already knows about. Nothing here invents
   * a mapping; unknown LIDs stay unknown.
   */
  private async seedLidMappings(): Promise<void> {
    const user = this.sock?.user;
    if (user === undefined) return;
    if (
      typeof user.lid === "string" &&
      user.lid !== "" &&
      typeof user.id === "string" &&
      user.id !== ""
    ) {
      await this.storeLidMappings([{ lid: user.lid, pn: user.id }]);
    }
    await this.pnsForLids([
      ...this.chatTitles.keys(),
      ...this.contactNames.keys(),
    ]);
  }

  private setStatus(next: {
    state: WhatsAppStatus["state"];
    phone_number?: string | null;
    last_error?: string | null | undefined;
    last_error_code?: WhatsAppStatus["last_error_code"] | undefined;
  }): void {
    // A new human message without an explicit reason clears the old reason, so
    // a stale "pairing_expired" cannot outlive the error it described.
    const errorCode =
      next.last_error_code !== undefined
        ? next.last_error_code
        : next.last_error !== undefined
          ? null
          : this.statusValue.last_error_code;
    this.statusSequence += 1;
    const status: WhatsAppStatus = {
      state: next.state,
      connected: next.state === "connected",
      phone_number:
        next.phone_number !== undefined
          ? next.phone_number
          : this.statusValue.phone_number,
      last_error:
        next.last_error !== undefined ? next.last_error : this.statusValue.last_error,
      last_error_code: errorCode,
      updated_at: nowRfc3339(),
      sequence: this.statusSequence,
    };
    this.statusValue = status;
    this.context.callbacks.onStatus({ ...status });
  }

  private emit(event: BridgeEventPayload, eventId?: string): void {
    this.context.callbacks.onEvent(event, eventId);
  }

  /**
   * Download one media message, with the WhatsApp recovery step that used to
   * be missing here.
   *
   * A signed media URL expires, and history sync frequently ships a stanza
   * with `mediaKey` but no `url`/`directPath` at all. In both cases the bytes
   * are still on the paired phone: a media retry receipt makes it re-encrypt
   * and re-upload them, handing back a fresh `directPath`. Only when that
   * fails (or the stanza has no `mediaKey`) is the file genuinely gone, and
   * the failure is then reported with its exact reason.
   */
  private async downloadMediaBuffer(message: WAMessage): Promise<Buffer> {
    const source = mediaSource(message.message);
    if (source.mediaKey === null) {
      throw new MediaFailureError({
        reason: "no_media_key",
        status: null,
        retriable: false,
        detail: "media message without a mediaKey; the file cannot be decrypted",
      });
    }
    const messageId = message.key.id ?? "";
    if (!source.hasUrl && !source.hasDirectPath) {
      // History sync ships `mediaKey` with the link stripped. Baileys treats
      // that stanza as "not a media message", so ask the phone for a fresh
      // URL first instead of failing the download.
      const failure: MediaFailure = {
        reason: "no_media_url",
        status: null,
        retriable: true,
        detail: "media message carries no url or directPath",
      };
      const refreshed = await this.refreshMediaUrl(message, messageId, failure);
      if (refreshed === null) throw new MediaFailureError(failure);
      try {
        const buffer = await this.fetchMediaBuffer(refreshed);
        this.noteMediaRecovered();
        return buffer;
      } catch (error) {
        throw new MediaFailureError(classifyMediaFailure(error));
      }
    }
    try {
      return await this.fetchMediaBuffer(message);
    } catch (error) {
      const failure = classifyMediaFailure(error);
      if (!isRetriableMediaFailure(failure)) throw new MediaFailureError(failure);
      const refreshed = await this.refreshMediaUrl(message, messageId, failure);
      if (refreshed === null) throw new MediaFailureError(failure);
      try {
        const buffer = await this.fetchMediaBuffer(refreshed);
        this.noteMediaRecovered();
        return buffer;
      } catch (retryError) {
        throw new MediaFailureError(classifyMediaFailure(retryError));
      }
    }
  }

  private async fetchMediaBuffer(message: WAMessage): Promise<Buffer> {
    const buffer = await downloadMediaMessage(
      message,
      "buffer",
      {},
      {
        logger: this.logger as unknown as SocketConfig["logger"],
        reuploadRequest: async (failed) => {
          if (this.sock === null) return failed;
          return this.sock.updateMediaMessage(failed);
        },
      },
    );
    return Buffer.from(buffer);
  }

  /**
   * Ask the phone to re-upload one media message and return the stanza with a
   * fresh `directPath`. Returns null when the phone refuses or is silent.
   */
  private async refreshMediaUrl(
    message: WAMessage,
    messageId: string,
    failure: MediaFailure,
  ): Promise<WAMessage | null> {
    const sock = this.sock;
    if (sock === null) return null;
    try {
      this.logger.info(
        { messageId, reason: describeMediaFailure(failure) },
        "requesting a fresh media URL from the phone",
      );
      const updated = await withTimeout(
        sock.updateMediaMessage(message),
        MEDIA_REFRESH_TIMEOUT_MS,
        "media retry",
      );
      const source = mediaSource(updated.message);
      if (!source.hasUrl && !source.hasDirectPath) {
        this.logger.warn(
          { messageId, reason: describeMediaFailure(failure) },
          "phone answered the media retry without a usable URL",
        );
        return null;
      }
      return updated;
    } catch (error) {
      this.logger.warn(
        {
          messageId,
          reason: describeMediaFailure(failure),
          error: safeErrorMessage(error),
        },
        "phone could not re-upload the media",
      );
      return null;
    }
  }

  /* ---------------------------- media counters --------------------------- */

  private noteMediaDownloaded(): void {
    this.mediaStats.downloaded += 1;
    this.maybeLogMediaSummary();
  }

  private noteMediaRecovered(): void {
    this.mediaStats.recovered += 1;
    this.maybeLogMediaSummary();
  }

  private noteMediaFailed(failure: MediaFailure): void {
    this.mediaStats.failed += 1;
    const key = describeMediaFailure(failure);
    this.mediaStats.reasons.set(key, (this.mediaStats.reasons.get(key) ?? 0) + 1);
    this.maybeLogMediaSummary();
  }

  private noteMediaSkippedHistory(): void {
    this.mediaStats.skippedHistory += 1;
    this.maybeLogMediaSummary();
  }

  private maybeLogMediaSummary(force = false): void {
    const total =
      this.mediaStats.downloaded +
      this.mediaStats.recovered +
      this.mediaStats.skippedHistory +
      this.mediaStats.failed;
    if (!force && total % MEDIA_SUMMARY_EVERY !== 0) return;
    this.logger.info(
      {
        downloaded: this.mediaStats.downloaded,
        recovered: this.mediaStats.recovered,
        skipped_history: this.mediaStats.skippedHistory,
        failed: this.mediaStats.failed,
        reasons: Object.fromEntries(this.mediaStats.reasons),
        history_media_enabled: this.context.config.downloadHistoryMedia,
      },
      "WhatsApp media archive summary",
    );
  }

  private startPendingMediaRetry(): void {
    if (this.mediaRetryTimer !== null) return;
    this.mediaRetryTimer = setInterval(() => {
      void this.retryPendingMedia();
    }, PENDING_MEDIA_RETRY_MS);
    this.mediaRetryTimer.unref?.();
  }

  private stopPendingMediaRetry(): void {
    if (this.mediaRetryTimer !== null) {
      clearInterval(this.mediaRetryTimer);
      this.mediaRetryTimer = null;
    }
  }

  private enqueuePendingMedia(
    message: WAMessage,
    chatId: string,
    messageId: string,
    mediaInfo: NonNullable<ReturnType<typeof extractMediaInfo>>,
    viewOnce: boolean,
  ): void {
    if (this.pendingMedia.has(messageId)) return;
    if (this.pendingMedia.size >= PENDING_MEDIA_LIMIT) {
      const oldest = this.pendingMedia.keys().next();
      if (!oldest.done) this.pendingMedia.delete(oldest.value);
    }
    this.pendingMedia.set(messageId, {
      message,
      chatId,
      messageId,
      mediaInfo,
      viewOnce,
      attempts: 0,
      nextAttemptAt: Date.now() + 5_000,
    });
  }

  /**
   * Retry media the server could not store while the vault was locked. Each
   * success attaches the media to the existing message; the server broadcasts
   * `message.updated`, so the empty placeholder is replaced without a reload.
   */
  private async retryPendingMedia(): Promise<void> {
    if (
      this.mediaRetryBusy ||
      this.pendingMedia.size === 0 ||
      this.sock === null ||
      this.manualStop
    ) {
      return;
    }
    this.mediaRetryBusy = true;
    try {
      const now = Date.now();
      for (const pending of [...this.pendingMedia.values()]) {
        if (pending.nextAttemptAt > now) continue;
        try {
          const buffer = await this.downloadMediaBuffer(pending.message);
          const media = await uploadIncomingMedia(
            this.context.server,
            this.context.internalBaseUrl,
            this.context.userId,
            {
              buffer,
              info: pending.mediaInfo,
              viewOnce: pending.viewOnce,
            },
          );
          this.pendingMedia.delete(pending.messageId);
          this.emit({
            type: "message_media",
            data: {
              chat_remote_id: pending.chatId,
              message_remote_id: pending.messageId,
              media_id: media.id,
            },
          });
          this.logger.info(
            { chatId: pending.chatId, messageId: pending.messageId },
            "attached retried WhatsApp media",
          );
        } catch (error) {
          pending.attempts += 1;
          if (pending.attempts >= PENDING_MEDIA_MAX_ATTEMPTS) {
            this.pendingMedia.delete(pending.messageId);
            const failure =
              error instanceof MediaFailureError
                ? error.failure
                : classifyMediaFailure(error);
            this.logger.warn(
              {
                chatId: pending.chatId,
                messageId: pending.messageId,
                mediaKind: pending.mediaInfo.kind,
                status: failure.status,
                reason: describeMediaFailure(failure),
                size: pending.mediaInfo.fileLength ?? null,
                error: safeErrorMessage(error),
              },
              "giving up on retried WhatsApp media",
            );
            continue;
          }
          pending.nextAttemptAt =
            Date.now() + Math.min(5 * 60_000, 10_000 * 2 ** pending.attempts);
        }
      }
    } finally {
      this.mediaRetryBusy = false;
    }
  }

  /* ---------------------------- media backfill ---------------------------- */

  /**
   * One bounded, throttled pass over messages the server stored without media
   * bytes. Safe to restart: the cursor in the state file skips what this pass
   * already attempted, and nothing is re-downloaded when a file already exists
   * (the server only returns media-less rows).
   *
   * It never runs while the socket is closed: the loop checks the connection
   * before every message and stops cleanly when WhatsApp disconnects.
   */
  async backfillMedia(options: { limit?: number } = {}): Promise<BackfillReport> {
    if (this.sock === null || this.manualStop) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    if (this.backfillRunning) {
      throw new BadRequestError("a media backfill is already running");
    }
    const limit = clampBackfillLimit(
      options.limit,
      this.context.config.mediaBackfillLimit,
    );
    this.backfillRunning = true;
    this.backfillAborted = false;
    const store = this.backfillStateStore();
    try {
      const state = await store.load();
      const summary = await runMediaBackfill(
        {
          limit,
          pageSize: BACKFILL_PAGE_SIZE,
          delayMs: this.context.config.mediaBackfillDelayMs,
          maxDurationMs: BACKFILL_MAX_DURATION_MS,
          logEvery: 5,
        },
        {
          fetchPage: (cursor, pageSize) => this.fetchBackfillPage(cursor, pageSize),
          process: (target) => this.processBackfillTarget(target),
          isConnected: () => this.sock !== null && !this.manualStop && !this.backfillAborted,
          sleep: (ms) => delay(ms),
          log: (level, event, fields) => this.logger[level](fields, event),
          save: (next) => store.save(next),
        },
        state,
      );
      this.maybeLogMediaSummary(true);
      return {
        processed: summary.processed,
        attached: summary.attached,
        requested: summary.requested,
        failed: summary.failed,
        skipped: summary.skipped,
        stopped: summary.stopped,
        error: summary.error,
        totals: {
          processed: summary.state.processed,
          attached: summary.state.attached,
          failed: summary.state.failed,
        },
      };
    } finally {
      this.backfillRunning = false;
      this.backfillAborted = false;
    }
  }

  private backfillStateStore(): BackfillStateStore {
    if (this.backfillStore === null) {
      this.backfillStore = new BackfillStateStore(
        this.context.config.mediaBackfillStatePath,
        this.logger,
      );
    }
    return this.backfillStore;
  }

  private async fetchBackfillPage(
    cursor: BackfillCursor | null,
    limit: number,
  ): Promise<BackfillTarget[]> {
    const items = await this.context.server.listMissingMedia(
      this.context.internalBaseUrl,
      this.context.userId,
      limit,
      cursor === null
        ? null
        : { timestampMs: cursor.timestamp_ms, remoteId: cursor.remote_id },
    );
    return items.map((item) => ({
      chat_remote_id: item.chat_remote_id,
      message_remote_id: item.message_remote_id,
      kind: item.kind,
      timestamp_ms: item.timestamp_ms,
      from_me: item.from_me,
    }));
  }

  /** Re-archive one message; never throws, always reports an outcome. */
  private async processBackfillTarget(
    target: BackfillTarget,
  ): Promise<BackfillOutcome> {
    if (this.sock === null || this.manualStop) return "skipped";
    const cached = this.messageCache.get(target.message_remote_id);
    if (cached !== undefined) {
      try {
        const data = await this.buildMessageEvent(cached, {
          historical: false,
          forceMedia: true,
        });
        if (data !== null) this.emit({ type: "message", data });
        if (data !== null && data.message.media !== undefined) return "attached";
      } catch (error) {
        this.logger.warn(
          { messageId: target.message_remote_id, error: safeErrorMessage(error) },
          "media backfill could not archive a cached message",
        );
      }
    }
    return this.requestBackfillResend(target);
  }

  /**
   * Ask the phone to resend a message this bridge no longer holds in memory.
   * The resend arrives as a normal upsert, so the regular media path archives
   * it and the server upgrades the existing (empty) message row.
   */
  private async requestBackfillResend(
    target: BackfillTarget,
  ): Promise<BackfillOutcome> {
    const sock = this.sock;
    if (sock === null || this.manualStop) return "skipped";
    const id = target.message_remote_id;
    const arrival = this.expectBackfillMessage(id);
    try {
      await withTimeout(
        sock.requestPlaceholderResend({
          remoteJid: target.chat_remote_id,
          fromMe: target.from_me,
          id,
        }),
        MEDIA_REFRESH_TIMEOUT_MS,
        "placeholder resend",
      );
    } catch (error) {
      this.resolveBackfillWaiter(id, "failed");
      this.logger.warn(
        {
          messageId: id,
          chatId: target.chat_remote_id,
          error: safeErrorMessage(error),
        },
        "media backfill could not ask the phone for a resend",
      );
    }
    return arrival;
  }

  private expectBackfillMessage(id: string): Promise<BackfillOutcome> {
    return new Promise<BackfillOutcome>((resolve) => {
      const previous = this.backfillWaiters.get(id);
      if (previous !== undefined) {
        clearTimeout(previous.timer);
        this.backfillWaiters.delete(id);
      }
      const timer = setTimeout(() => {
        this.backfillWaiters.delete(id);
        resolve("requested");
      }, BACKFILL_MESSAGE_TIMEOUT_MS);
      timer.unref?.();
      this.backfillWaiters.set(id, {
        resolve: (outcome) => resolve(outcome),
        timer,
      });
    });
  }

  private resolveBackfillWaiter(id: string, outcome: BackfillOutcome): void {
    const waiter = this.backfillWaiters.get(id);
    if (waiter === undefined) return;
    this.backfillWaiters.delete(id);
    clearTimeout(waiter.timer);
    waiter.resolve(outcome);
  }

  /** Start the configured backfill once the session is actually connected. */
  private maybeStartInitialBackfill(): void {
    const config = this.context.config;
    if (!config.mediaBackfillOnStart || this.backfillRunning) return;
    if (!config.downloadHistoryMedia) {
      this.logger.warn(
        { env: "MEDIA_BACKFILL_ON_START" },
        "media backfill is enabled but DOWNLOAD_HISTORY_MEDIA is not; the pass still runs and downloads what it touches, but new history syncs keep skipping media",
      );
    }
    this.logger.info(
      { limit: config.mediaBackfillLimit },
      "starting the configured media backfill",
    );
    void this.backfillMedia({}).catch((error: unknown) => {
      this.logger.warn(
        { error: safeErrorMessage(error) },
        "configured media backfill did not finish",
      );
    });
  }

  private cacheMessage(message: WAMessage): void {
    const id = message.key.id;
    if (id === undefined || id === null) return;
    this.messageCache.set(id, message);
    if (this.messageCache.size > MESSAGE_CACHE_LIMIT) {
      const oldest = this.messageCache.keys().next();
      if (!oldest.done) this.messageCache.delete(oldest.value);
    }
  }

  private async quotedMessage(jid: string, id: string): Promise<WAMessage> {
    const cached = this.messageCache.get(id);
    if (
      cached === undefined ||
      !(await this.messageBelongsToChat(cached, jid))
    ) {
      return {
        key: { remoteJid: jid, fromMe: false, id },
        message: { conversation: "" },
      };
    }
    const normalized = normalizeMessageContent(cached.message);
    const contentType =
      normalized === undefined || normalized === null
        ? undefined
        : getContentType(normalized);
    // A cached entry can be a content-less WhatsApp stub (unavailable
    // view-once placeholder, stub with `message: undefined`/null/empty
    // wrapper). Handing that to Baileys crashes `generateWAMessageFromContent`
    // synchronously at `getContentType(normalizeMessageContent(quoted.message))`
    // before anything hits the network. Keep the original key and quote a safe
    // synthetic conversation instead.
    const hasUsableContent =
      normalized !== undefined &&
      normalized !== null &&
      contentType !== undefined &&
      (normalized as Record<string, unknown>)[contentType] !== undefined &&
      (normalized as Record<string, unknown>)[contentType] !== null;
    // Quoting a live view-once photo/video must NEVER forward its inner media
    // or caption as `quotedMessage`: WhatsApp clients show the quoted content,
    // which would leak the one-time media to the recipient (and to every
    // device/backup). Replace every view-once cached entry with a content-less
    // placeholder that keeps only the key/type indicator.
    const viewOnce =
      cached.key.isViewOnce === true ||
      detectViewOnce(cached.message) ||
      isUnavailableViewOnceStub(cached);
    if (viewOnce || !hasUsableContent) {
      const key: WAMessageKey & { isViewOnce?: boolean } = {
        ...cached.key,
        // Same-chat replies must never carry another chat as remoteJid; the
        // id may be cached under a LID/PN alias twin of the target chat.
        remoteJid: jid,
        fromMe: cached.key.fromMe ?? false,
        id:
          cached.key.id === undefined || cached.key.id === null
            ? id
            : cached.key.id,
        ...(viewOnce ? { isViewOnce: true } : {}),
      };
      return {
        key,
        message: {
          conversation: viewOnce ? VIEW_ONCE_PLACEHOLDER_TEXT : "",
        },
      };
    }
    if ((cached.key.remoteJid ?? "") !== jid) {
      // Device suffix / LID-PN alias of the same chat: normalize the quoted
      // chat to the target JID so Baileys does not emit cross-chat remoteJid.
      return {
        ...cached,
        key: { ...cached.key, remoteJid: jid },
      };
    }
    return cached;
  }

  /**
   * Build the explicit contextInfo for a private reply that quotes a message
   * from another chat. Returns null for normal replies and same-chat replies
   * (those keep the unchanged Baileys `options.quoted` path).
   */
  private async crossChatContextInfo(
    jid: string,
    request: SendRequest,
  ): Promise<proto.IContextInfo | null> {
    const replyContext = readRequestReplyContext(request);
    if (
      request.reply_to_remote_id === null ||
      replyContext.chatRemoteId === null
    ) {
      return null;
    }
    const sourceJid = normalizeQuoteJid(replyContext.chatRemoteId);
    if (sourceJid === null) {
      throw new BadRequestError(
        "reply_to_chat_remote_id is not a valid WhatsApp JID",
      );
    }
    const source = await this.resolveChat(sourceJid);
    if (
      source.remoteId === jid ||
      (await this.chatsEquivalent(sourceJid, jid))
    ) {
      // Explicit context that names the target chat itself is a same-chat
      // reply; keep the existing cache/fallback behaviour.
      return null;
    }
    if (isNewsletterJid(sourceJid) || isNewsletterJid(jid)) {
      throw new BadRequestError("channels cannot quote another chat");
    }
    const stanzaId = normalizeQuoteStanzaId(request.reply_to_remote_id);
    if (stanzaId === null) {
      throw new BadRequestError("reply_to_remote_id is not a valid stanza id");
    }
    const snapshot = normalizeReplySnapshot(replyContext.snapshot);
    const cachedCandidate =
      this.messageCache.get(stanzaId) ??
      this.messageCache.get(request.reply_to_remote_id);
    const cached =
      cachedCandidate !== undefined &&
      (await this.messageBelongsToChat(cachedCandidate, sourceJid))
        ? cachedCandidate
        : undefined;
    const fromMe =
      typeof cached?.key.fromMe === "boolean"
        ? cached.key.fromMe
        : (replyContext.fromMe ?? snapshot?.from_me ?? false);
    let participant: string | null = null;
    if (fromMe) {
      participant =
        normalizeQuoteParticipant(this.selfIdentity()?.pn) ??
        normalizeQuoteParticipant(this.meId());
    }
    if (participant === null && cached !== undefined && !fromMe) {
      participant = await this.resolveQuoteParticipant(
        cached.key.participant ??
          cached.participant ??
          cached.key.participantAlt ??
          null,
      );
    }
    if (participant === null) {
      participant = await this.resolveQuoteParticipant(
        replyContext.participant ?? snapshot?.sender_remote_id ?? null,
      );
    }
    // Baileys falls back to the quoted chat JID when an incoming participant
    // is unknown; keep that safe fallback instead of dropping the quote.
    if (participant === null) participant = source.remoteId;

    let quotedMessage: Record<string, unknown>;
    if (snapshot !== null && (snapshot.deleted || snapshot.view_once)) {
      // Revoked/view-once snapshots win over a stale cached original.
      quotedMessage = buildQuotedMessagePayload(snapshot);
    } else if (cached !== undefined) {
      const cachedPayload = this.cachedQuotedPayload(cached);
      // Prefer the sanitized real cached message; only a content-less stub
      // falls back to the sanitized snapshot. View-once entries stay
      // placeholders.
      quotedMessage =
        cachedPayload.state === "usable" ||
        cachedPayload.state === "view_once" ||
        snapshot === null
          ? cachedPayload.payload
          : buildQuotedMessagePayload(snapshot);
    } else {
      quotedMessage = buildQuotedMessagePayload(snapshot);
    }
    this.logger.debug(
      {
        crossChatQuote: true,
        cacheHit: cached !== undefined,
        hasSnapshot: snapshot !== null,
      },
      "attaching explicit cross-chat quote context",
    );
    return buildCrossChatContextInfo({
      sourceChatJid: source.remoteId,
      stanzaId,
      participant,
      quotedMessage,
    }) as proto.IContextInfo;
  }

  /** Safe wire quoted payload from a cached WAMessage (privacy placeholders). */
  private cachedQuotedPayload(cached: WAMessage): {
    payload: Record<string, unknown>;
    state: "usable" | "view_once" | "empty";
  } {
    const normalized = normalizeMessageContent(cached.message);
    const contentType =
      normalized === undefined || normalized === null
        ? undefined
        : getContentType(normalized);
    const hasUsableContent =
      normalized !== undefined &&
      normalized !== null &&
      contentType !== undefined &&
      (normalized as Record<string, unknown>)[contentType] !== undefined &&
      (normalized as Record<string, unknown>)[contentType] !== null;
    const viewOnce =
      cached.key.isViewOnce === true ||
      detectViewOnce(cached.message) ||
      isUnavailableViewOnceStub(cached);
    if (viewOnce) {
      return {
        payload: { conversation: VIEW_ONCE_PLACEHOLDER_TEXT },
        state: "view_once",
      };
    }
    if (!hasUsableContent || contentType === undefined) {
      return { payload: { conversation: "" }, state: "empty" };
    }
    // Run the cached content through the same sanitizer as snapshots: media
    // becomes a metadata-only placeholder (no URL/mediaKey/hashes/thumbnail/
    // filename/bytes) and text is bounded. Arbitrary message types never
    // copy verbatim into contextInfo.
    const kind = messageKindFromContent(normalized);
    const mediaInfo = extractMediaInfo(normalized);
    const snapshot = normalizeReplySnapshot({
      kind,
      text: extractText(normalized),
      ...(mediaInfo === null
        ? {}
        : {
            media_kind: mediaInfo.kind,
            media_mime_type: mediaInfo.mimeType,
          }),
    });
    const payload = buildQuotedMessagePayload(snapshot);
    const contentTypeKey = Object.keys(payload)[0];
    const contentValue = contentTypeKey
      ? payload[contentTypeKey]
      : undefined;
    const empty =
      contentTypeKey === "conversation" &&
      (contentValue === undefined || contentValue === "");
    return {
      payload,
      state: empty ? "empty" : "usable",
    };
  }

  /**
   * Synthetic WAMessage for sending paths that only accept `options.quoted`
   * (poll creation). Built from our explicit cross-chat contextInfo so
   * Baileys emits the same remoteJid/participant/stanzaId/quotedMessage.
   */
  private quotedMessageFromContextInfo(
    contextInfo: proto.IContextInfo,
  ): WAMessage {
    const remoteJid = contextInfo.remoteJid ?? "";
    const stanzaId = contextInfo.stanzaId ?? "";
    const participant = contextInfo.participant ?? remoteJid;
    return {
      key: {
        remoteJid,
        fromMe: false,
        id: stanzaId,
        ...(participant === "" ? {} : { participant }),
      },
      message: (contextInfo.quotedMessage ?? {
        conversation: "",
      }) as proto.IMessage,
    };
  }

  private async resolveQuoteParticipant(
    raw: string | null | undefined,
  ): Promise<string | null> {
    const normalized = normalizeQuoteParticipant(raw);
    if (normalized === null) return null;
    const resolved = await this.resolveChat(normalized);
    return normalizeQuoteParticipant(resolved.remoteId);
  }

  /** True when a cached message key belongs to `chatJid` (LID/PN aware). */
  private async messageBelongsToChat(
    cached: WAMessage,
    chatJid: string,
  ): Promise<boolean> {
    const candidates: Array<string | null | undefined> = [
      cached.key.remoteJid,
    ];
    // On outgoing stanzas Baileys fills remoteJidAlt from senderAlt (our own
    // JID), so it is only the chat's twin for incoming messages.
    if (cached.key.fromMe === false) candidates.push(cached.key.remoteJidAlt);
    for (const candidate of candidates) {
      if (
        typeof candidate === "string" &&
        candidate !== "" &&
        (await this.chatsEquivalent(candidate, chatJid))
      ) {
        return true;
      }
    }
    return false;
  }

  /** Compare two chat JIDs, resolving LID/PN aliases through the store. */
  private async chatsEquivalent(a: string, b: string): Promise<boolean> {
    const na = normalizeQuoteJid(a);
    const nb = normalizeQuoteJid(b);
    if (na === null || nb === null) return false;
    if (na === nb) return true;
    const [ra, rb] = await Promise.all([
      this.resolveChat(na),
      this.resolveChat(nb),
    ]);
    return ra.remoteId === rb.remoteId;
  }

  private requireSocket(): WASocket {
    if (this.sock === null || this.manualStop) {
      throw new BridgeUnavailableError("WhatsApp session is not connected", 503);
    }
    return this.sock;
  }

  private messageKey(remoteId: string, messageId: string): WAMessageKey {
    const cached = this.messageCache.get(messageId);
    if (cached !== undefined) return cached.key;
    return { remoteJid: remoteId, fromMe: false, id: messageId };
  }

  private logHandlerError(handler: string, error: unknown): void {
    this.logger.warn(
      { handler, error: safeErrorMessage(error) },
      "WhatsApp event handler failed",
    );
  }
}

/* ------------------------------------------------------------------------- */
/* Module helpers                                                            */
/* ------------------------------------------------------------------------- */

const VOTER_NAME_MAX_CHARS = 100;
// `VIEW_ONCE_PLACEHOLDER_TEXT` is shared with the cross-chat quote helper.

/**
 * Clean a voter label: strip control characters, trim, reject empty strings
 * and keep it within a bounded length so a malicious or broken push name
 * cannot smuggle control codes into the UI.
 */
function sanitizeVoterName(
  value: string | null | undefined,
): string | undefined {
  if (typeof value !== "string") return undefined;
  const cleaned = value.replace(/\p{Cc}/gu, "").trim();
  if (cleaned === "") return undefined;
  const chars = Array.from(cleaned);
  const limited =
    chars.length > VOTER_NAME_MAX_CHARS
      ? chars.slice(0, VOTER_NAME_MAX_CHARS).join("").trim()
      : cleaned;
  return limited === "" ? undefined : limited;
}

function rawRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function rawString(
  record: Record<string, unknown> | null,
  key: string,
): string | null {
  const value = record?.[key];
  return typeof value === "string" && value !== "" ? value : null;
}

/**
 * Reconstruct the minimal WAMessage Baileys would have upserted for a
 * `view_once_unavailable_fanout` stanza it drops before message handling.
 * Only the unavailable marker with no decryptable payload qualifies, so a
 * message Baileys can decrypt is never replaced by a placeholder.
 */
function unavailableViewOnceMessageFromNode(
  node: unknown,
  self: SelfIdentity | null,
): WAMessage | null {
  const record = rawRecord(node);
  if (record === null) return null;
  if (record["tag"] !== undefined && record["tag"] !== "message") return null;
  const attrs = rawRecord(record["attrs"]);
  const id = rawString(attrs, "id");
  const from = rawString(attrs, "from");
  if (id === null || from === null) return null;
  const children = Array.isArray(record["content"])
    ? record["content"]
        .map(rawRecord)
        .filter((child): child is Record<string, unknown> => child !== null)
    : [];
  const unavailable = children.find((child) => child["tag"] === "unavailable");
  if (unavailable === undefined) return null;
  const unavailableAttrs = rawRecord(unavailable["attrs"]);
  const unavailableType = rawString(unavailableAttrs, "type")?.toLowerCase();
  if (unavailableType !== "view_once_unavailable_fanout") return null;
  if (children.some((child) => child["tag"] === "enc" || child["tag"] === "plaintext")) {
    return null;
  }

  const selfIds = [self?.pn, self?.lid].filter(
    (value): value is string => typeof value === "string" && value !== "",
  );
  const userPart = (jid: string): string =>
    normalizeUserJid(jid).split("@")[0] ?? "";
  const isMe = (jid: string): boolean => {
    const user = userPart(jid);
    return user !== "" && selfIds.some((candidate) => userPart(candidate) === user);
  };

  const participant = rawString(attrs, "participant") ?? undefined;
  const recipient = rawString(attrs, "recipient") ?? undefined;
  let remoteJid = from;
  let fromMe = false;
  const isGroupish =
    from.endsWith("@g.us") ||
    from.endsWith("@broadcast") ||
    from.endsWith("@newsletter");
  if (isGroupish) {
    if (!from.endsWith("@newsletter") && participant === undefined) return null;
    fromMe = participant === undefined ? false : isMe(participant);
  } else if (isMe(from)) {
    fromMe = true;
    remoteJid = recipient !== undefined && !recipient.endsWith("@bot")
      ? recipient
      : from;
  }

  const addressingTarget = participant ?? from;
  const addressingMode =
    rawString(attrs, "addressing_mode") ??
    (addressingTarget.endsWith("@lid") ? "lid" : "pn");
  const alt =
    addressingMode === "lid"
      ? rawString(attrs, "participant_pn") ??
        rawString(attrs, "sender_pn") ??
        rawString(attrs, "peer_recipient_pn")
      : rawString(attrs, "participant_lid") ??
        rawString(attrs, "sender_lid") ??
        rawString(attrs, "peer_recipient_lid");
  const timestampValue = Number(rawString(attrs, "t") ?? "");
  const key: WAMessageKey & { isViewOnce?: boolean } = {
    remoteJid,
    fromMe,
    id,
    ...(participant === undefined ? {} : { participant }),
    ...(participant !== undefined && alt !== null ? { participantAlt: alt } : {}),
    ...(participant === undefined && alt !== null ? { remoteJidAlt: alt } : {}),
    isViewOnce: true,
  };
  const pushName = rawString(attrs, "notify");
  const synthetic = {
    key,
    messageTimestamp:
      Number.isFinite(timestampValue) && timestampValue > 0
        ? timestampValue
        : undefined,
    ...(pushName === null ? {} : { pushName }),
    messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT,
    messageStubParameters: ["Message absent from node", unavailableType],
  };
  return synthetic as unknown as WAMessage;
}

function buildMediaContent(
  kind: SendRequest["media"] extends null ? never : NonNullable<SendRequest["media"]>["kind"],
  buffer: Buffer,
  mimeType: string,
  fileName: string | null,
  caption: string | undefined,
  viewOnce: boolean,
  voiceNote: boolean,
  durationMs: number | null,
  mentions: string[] = [],
  mentionAll = false,
): AnyMessageContent {
  const captionPart = caption === undefined ? {} : { caption };
  const viewOncePart = viewOnce ? { viewOnce: true } : {};
  const mentionPart = {
    ...(mentions.length > 0 ? { mentions } : {}),
    ...(mentionAll ? { mentionAll: true } : {}),
  };

  switch (kind) {
    case "image":
      return {
        image: buffer,
        mimetype: mimeType,
        ...captionPart,
        ...viewOncePart,
        ...mentionPart,
      };
    case "video":
      return {
        video: buffer,
        mimetype: mimeType,
        ...captionPart,
        ...viewOncePart,
        ...mentionPart,
      };
    case "audio": {
      const seconds =
        durationMs === null ? undefined : Math.max(0, Math.round(durationMs / 1000));
      return {
        audio: buffer,
        mimetype: mimeType,
        ptt: voiceNote,
        ...(seconds !== undefined ? { seconds } : {}),
        ...viewOncePart,
      };
    }
    case "document":
      return {
        document: buffer,
        mimetype: mimeType,
        fileName: fileName ?? "file",
        ...captionPart,
        ...mentionPart,
      };
    case "sticker":
      return {
        sticker: buffer,
        mimetype: mimeType,
      };
  }
}

/**
 * `me` and `pairingCode` exist only between a pairing request and the moment
 * the phone accepts the code. Without a completed pairing they are leftovers
 * that would be sent as a login.
 *
 * Baileys sets `registered` only for the pairing-code flow; a device paired by
 * QR has `me` and `account` but `registered: false`. Deleting `me` there would
 * throw away a working session on every restart, so `account` is the marker of
 * a completed pairing.
 */
export function clearUnregisteredIdentity(creds: AuthenticationCreds): boolean {
  if (creds.registered || creds.account !== undefined) return false;
  let changed = false;
  if (creds.me !== undefined) {
    delete creds.me;
    changed = true;
  }
  if (creds.pairingCode !== undefined) {
    creds.pairingCode = undefined;
    changed = true;
  }
  return changed;
}

/** Keep only recent history-sync markers in the persisted creds blob. */
export const MAX_PROCESSED_HISTORY_MESSAGES = 200;
/** Keep only recent message-secret records (each can be ~100-200 bytes). */
export const MAX_STORED_MESSAGE_SECRETS = 1000;

/** Exponential credential save retry delay, capped at 60 s. */
export function credentialSaveRetryDelay(
  failures: number,
  debounceMs: number,
): number {
  const base = Math.max(1_000, debounceMs);
  const exponent = Math.min(Math.max(failures - 1, 0), 6);
  return Math.min(60_000, base * 2 ** exponent);
}

/**
 * Trim the two structures history sync inflates unconditionally:
 * `creds.processedHistoryMessages` (one marker per synced message) and the
 * key store's `message-secret` bucket (one record per message with a secret).
 * Without this, a large history import pushes creds past the server limit and
 * every save fails.
 */
export function compactCredsForSave(
  creds: unknown,
  keys: Record<string, Record<string, unknown>>,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): { trimmedHistoryMessages: number; trimmedMessageSecrets: number } {
  let trimmedHistoryMessages = 0;
  let trimmedMessageSecrets = 0;
  if (isRecord(creds)) {
    const processed = creds["processedHistoryMessages"];
    if (Array.isArray(processed) && processed.length > MAX_PROCESSED_HISTORY_MESSAGES) {
      trimmedHistoryMessages = processed.length - MAX_PROCESSED_HISTORY_MESSAGES;
      processed.splice(0, trimmedHistoryMessages);
    }
  }
  const secrets = keys["message-secret"];
  if (isRecord(secrets)) {
    const entries = Object.entries(secrets);
    if (entries.length > MAX_STORED_MESSAGE_SECRETS) {
      const keepIds = new Set<string>();
      const withTimestamp: Array<[string, unknown, number]> = [];
      for (const [id, record] of entries) {
        const rec = isRecord(record) ? record : {};
        const expiresAt = typeof rec["expiresAtS"] === "number" ? rec["expiresAtS"] : null;
        if (expiresAt !== null && expiresAt > nowSeconds) {
          keepIds.add(id);
          continue;
        }
        const timestamp = typeof rec["timestampS"] === "number" ? rec["timestampS"] : 0;
        withTimestamp.push([id, record, timestamp]);
      }
      const remaining = Math.max(0, MAX_STORED_MESSAGE_SECRETS - keepIds.size);
      withTimestamp.sort((left, right) => right[2] - left[2]);
      for (const [id] of withTimestamp.slice(0, remaining)) keepIds.add(id);
      const next: Record<string, unknown> = {};
      for (const [id, record] of entries) {
        if (keepIds.has(id)) next[id] = record;
      }
      trimmedMessageSecrets = entries.length - Object.keys(next).length;
      keys["message-secret"] = next;
    }
  }
  return { trimmedHistoryMessages, trimmedMessageSecrets };
}

function parseStoredAuthState(value: unknown): SerializedAuthState {
  const revived = reviveJson(value);
  if (isRecord(revived)) {
    const credsCandidate = isRecord(revived["creds"])
      ? revived["creds"]
      : revived;
    const keysCandidate = isRecord(revived["keys"]) ? revived["keys"] : {};
    if (looksLikeCreds(credsCandidate)) {
      return {
        creds: credsCandidate as unknown as AuthenticationCreds,
        keys: keysCandidate as Record<string, Record<string, unknown>>,
      };
    }
  }
  return { creds: initAuthCreds(), keys: {} };
}

/**
 * Reject a promise that does not settle in time. Baileys waits forever for a
 * media retry answer, so a dead phone would otherwise stall the backfill.
 */
async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${what} timed out after ${ms} ms`));
    }, ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** Backfill batch size: explicit request wins, otherwise the configured one. */
function clampBackfillLimit(
  requested: number | undefined,
  configured: number,
): number {
  const value = requested === undefined ? configured : requested;
  if (!Number.isFinite(value)) return configured;
  return Math.min(Math.max(Math.trunc(value), 1), 500);
}

function reviveJson(value: unknown): unknown {
  let parsed = value;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed) as unknown;
    } catch {
      return null;
    }
  }
  try {
    return JSON.parse(JSON.stringify(parsed), BufferJSON.reviver) as unknown;
  } catch {
    return null;
  }
}

function looksLikeCreds(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (
    isRecord(value["signedIdentityKey"]) ||
    isRecord(value["noiseKey"]) ||
    typeof value["registrationId"] === "number"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Escape an id part the way Baileys' MessageSecretStore does. */
function escapeMessageSecretKeyPart(part: string): string {
  return part.replace(/[%_:/\\<>"|?*\u0000-\u001f]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).padStart(2, "0")}`,
  );
}

function decodeStoredSecretValue(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (isRecord(value)) {
    if (value["type"] === "Buffer" && Array.isArray(value["data"])) {
      const bytes = value["data"].filter(
        (entry): entry is number => typeof entry === "number",
      );
      return bytes.length === value["data"].length
        ? new Uint8Array(bytes)
        : null;
    }
    return null;
  }
  if (typeof value === "string" && value !== "") {
    const bytes = Buffer.from(value, "base64");
    return bytes.length === 0 ? null : new Uint8Array(bytes);
  }
  return null;
}

function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function disconnectStatusCode(error: unknown): number | undefined {
  if (isRecord(error)) {
    const output = error["output"];
    if (isRecord(output) && typeof output["statusCode"] === "number") {
      return output["statusCode"];
    }
    if (typeof error["statusCode"] === "number") return error["statusCode"];
  }
  return undefined;
}

function disconnectMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return "WhatsApp connection closed";
}

/**
 * WhatsApp answered `stream:error` with `<conflict type="device_removed"/>`:
 * the account was unlinked on another phone. Baileys attaches that reason node
 * as `output.data`, so the 401 alone cannot tell the two cases apart.
 */
function isDeviceRemoved(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const output = error["output"];
  const data = isRecord(output) ? output["data"] : undefined;
  if (!isRecord(data)) return false;
  const attrs = data["attrs"];
  if (isRecord(attrs) && attrs["type"] === "device_removed") return true;
  return data["type"] === "device_removed";
}

/** Status code of an IQ/Boom failure, e.g. 400 or 429 from pairing. */
function errorStatusCode(error: unknown): number | undefined {
  return disconnectStatusCode(error);
}

/** Text from a Baileys/Boom error, for mapping honest group-leave failures. */
function groupLeaveErrorText(error: unknown): string {
  const parts: string[] = [];
  if (error instanceof Error && error.message !== "") parts.push(error.message);
  if (isRecord(error)) {
    if (typeof error["message"] === "string") parts.push(error["message"]);
    const output = isRecord(error["output"]) ? error["output"] : null;
    if (output !== null) {
      if (typeof output["statusCode"] === "number") {
        parts.push(String(output["statusCode"]));
      }
      for (const key of ["payload", "data"]) {
        const nested = isRecord(output[key]) ? output[key] : null;
        if (nested === null) continue;
        if (typeof nested["message"] === "string") parts.push(nested["message"]);
        const attrs = isRecord(nested["attrs"]) ? nested["attrs"] : null;
        if (attrs !== null && typeof attrs["error"] === "string") {
          parts.push(attrs["error"]);
        }
      }
    }
  }
  return parts.join(" ");
}

/** Map a WhatsApp pin refusal onto an honest 4xx bridge error. */
function mapPinError(error: unknown): unknown {
  if (
    error instanceof BadRequestError ||
    error instanceof ForbiddenError ||
    error instanceof UnauthorizedError ||
    error instanceof NotFoundError ||
    error instanceof BridgeUnavailableError
  ) {
    return error;
  }
  const status = errorStatusCode(error);
  const detail = groupLeaveErrorText(error).toLowerCase();
  if (status === 401 || /unauthori[sz]ed|unauthenticated/.test(detail)) {
    return new UnauthorizedError(
      "WhatsApp rejected the session while pinning this message.",
    );
  }
  if (
    status === 403 ||
    /forbidden|permission|not[-\s]?(a[-\s])?(participant|member|admin)|not[-\s]?authorized|admin[-\s]?required|only.*admin/.test(
      detail,
    )
  ) {
    return new ForbiddenError(
      "Only group admins can pin messages in this group.",
    );
  }
  if (
    status === 404 ||
    /not[-\s]?found|item[-\s]?not[-\s]?found|404/.test(detail)
  ) {
    return new NotFoundError("WhatsApp could not find that message.");
  }
  if (status === 400 || /bad[-\s]?request|invalid|400/.test(detail)) {
    return new BadRequestError("WhatsApp refused to pin this message.");
  }
  return error;
}

/**
 * A dropped frame or a server hiccup is worth retrying; a 4xx is WhatsApp
 * saying no, and repeating it only burns the rate limit.
 */
function isRetryablePairingError(error: unknown): boolean {
  const status = errorStatusCode(error);
  if (status === undefined) return true;
  return status === 408 || status === 428 || status >= 500;
}

// Keep the import meaningful for adapters that want normalized user ids.
export function normalizeJid(jid: string): string {
  return jidNormalizedUser(jid);
}

export function isGroupJid(jid: string): boolean {
  return isJidGroup(jid) === true;
}

/**
 * Baileys wants a JID. The app may send one (`…@s.whatsapp.net`) or a plain
 * phone number typed by a person, so a bare number becomes the personal JID.
 */
function groupParticipantJid(raw: string): string {
  const value = raw.trim();
  if (value.includes("@")) return value;
  const digits = value.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) {
    throw new BadRequestError(
      "participant must be a WhatsApp JID or a full international phone number",
    );
  }
  return `${digits}@s.whatsapp.net`;
}
